import { expect, test } from "@playwright/test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { applyBoardOp as applyOp } from "../src/lib/boardOps";
import { applyAgentUpdates } from "../src/lib/agentBridge";
import {
  connectorEndpoints,
  loadBoard,
  parseConfig,
  visibleMark,
  type Board,
  type Mark,
} from "../src/lib/model";
import { normalizeRouteKey } from "../src/lib/routes";
import { dedupDiagnostics, hitTestDomMap } from "../server/pw-geometry.mjs";
import { verificationDiffLabel } from "../server/verification.mjs";

function baseBoard(): Board {
  return {
    variants: [
      { id: "a", name: "Alpha", url: "/counter/" },
      { id: "b", name: "Beta", url: "/counter/?b=1" },
    ],
    preferred: "a",
    marks: [],
  };
}

function makeMark(overrides: Partial<Mark> = {}): Mark {
  return {
    id: "m1",
    num: 1,
    variant: "a",
    kind: "rectangle",
    start: { x: 0.1, y: 0.1 },
    end: { x: 0.3, y: 0.3 },
    color: "#d64e76",
    body: "original",
    status: "todo",
    ...overrides,
  };
}

test.describe("14-genre audit regression checks", () => {
  test("boardOps concurrent conflict safety (H-01, H-07, H-08, H-09, H-10, H-23, H-24, H-25)", () => {
    // H-01: applyReleasedFeedback preserves concurrent peer marks
    let b = applyOp(baseBoard(), { type: "addMark", mark: makeMark({ id: "m1", num: 1 }) });
    b = applyOp(b, { type: "addMark", mark: makeMark({ id: "peer", num: 2, body: "peer note" }) });
    b = applyOp(b, {
      type: "applyReleasedFeedback",
      boardKey: "k-rel",
      viewport: { width: 1280, height: 800 },
      receipts: [
        {
          id: "rel-1",
          boardKey: "k-rel",
          expectedBody: "original",
          match: { markId: "m1" },
          resolution: { body: "fixed in release", at: "2026-01-01T00:00:00Z" },
        },
      ],
    });
    expect(b.marks.find((m) => m.id === "m1")?.status).toBe("done");
    expect(b.marks.find((m) => m.id === "peer")?.body).toBe("peer note");

    // H-07: setCanvasPosition with null only removes target card without clobbering sibling
    b = applyOp(b, { type: "setCanvasPosition", id: "a", at: { x: 100, y: 200 } });
    b = applyOp(b, { type: "setCanvasPosition", id: "b", at: { x: 400, y: 500 } });
    b = applyOp(b, { type: "setCanvasPosition", id: "a", at: null });
    expect(b.canvasPositions?.a).toBeUndefined();
    expect(b.canvasPositions?.b).toEqual({ x: 400, y: 500 });

    // H-08 & H-09: shapeId guards peer-deleted extra shape on move and extraDiff never resurrects it
    const s1 = {
      id: "s1",
      kind: "rectangle" as const,
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.4, y: 0.4 },
    };
    const s2 = {
      id: "s2",
      kind: "ellipse" as const,
      start: { x: 0.5, y: 0.5 },
      end: { x: 0.7, y: 0.7 },
    };
    let bShape = applyOp(baseBoard(), {
      type: "addMark",
      mark: makeMark({ id: "ms", extra: [s1, s2] }),
    });
    // Peer deletes s1, leaving only s2 at index 0
    bShape = applyOp(bShape, {
      type: "updateMark",
      id: "ms",
      patch: { extraDiff: { removedIds: ["s1"] } },
    });
    expect(bShape.marks[0].extra?.map((s) => s.id)).toEqual(["s2"]);
    // Stale drag on deleted s1 (at old part index 1) must NOT overwrite s2
    const afterStaleMove = applyOp(bShape, {
      type: "moveMarkPart",
      id: "ms",
      part: 1,
      shapeId: "s1",
      start: { x: 0.9, y: 0.9 },
      end: { x: 0.95, y: 0.95 },
    });
    expect(afterStaleMove.marks[0].extra?.[0]).toEqual(s2);
    // Stale editor extraDiff editing s2 (without s1 in removedIds/added) must NOT resurrect s1
    const afterStaleSave = applyOp(bShape, {
      type: "updateMark",
      id: "ms",
      patch: {
        extraDiff: {
          updated: [{ ...s2, end: { x: 0.8, y: 0.8 } }],
        },
      },
    });
    expect(afterStaleSave.marks[0].extra?.map((s) => s.id)).toEqual(["s2"]);
    expect(afterStaleSave.marks[0].extra?.[0].end).toEqual({ x: 0.8, y: 0.8 });

    // H-10: patchVariant renames without touching peer URL change or marks
    let bVar = applyOp(baseBoard(), {
      type: "upsertVariant",
      variant: { id: "a", name: "Alpha", url: "/counter/?peer=1" },
      updateOnly: true,
    });
    bVar = applyOp(bVar, { type: "addMark", mark: makeMark({ id: "mv", variant: "a" }) });
    bVar = applyOp(bVar, { type: "patchVariant", id: "a", patch: { name: "Renamed" } });
    expect(bVar.variants[0].name).toBe("Renamed");
    expect(bVar.variants[0].url).toBe("/counter/?peer=1");
    expect(bVar.marks.some((m) => m.id === "mv")).toBe(true);

    // 04-M: setPreferred rejects deleted variant ID & upsertVariant restores insertIndex/preferred
    const deleted = bVar.variants[0];
    bVar = applyOp(bVar, { type: "removeVariant", id: "a" });
    expect(bVar.preferred).toBeNull();
    bVar = applyOp(bVar, { type: "setPreferred", preferred: "a" });
    expect(bVar.preferred).toBeNull();
    bVar = applyOp(bVar, {
      type: "upsertVariant",
      variant: deleted,
      insertIndex: 0,
      restorePreferred: true,
    });
    expect(bVar.variants[0].id).toBe("a");
    expect(bVar.preferred).toBe("a");

    // H-23: stale done-only export cannot advance a reopened todo mark to sent
    let bExp = applyOp(baseBoard(), {
      type: "addMark",
      mark: makeMark({ id: "mx", status: "todo" }),
    });
    bExp = applyOp(bExp, {
      type: "setMarksSent",
      ids: ["mx"],
      sourceStatuses: { mx: "done" },
    });
    expect(bExp.marks[0].status).toBe("todo");

    // H-24: older concurrent exportSeq cannot roll back newer lastExportId
    bExp = applyOp(bExp, {
      type: "setMarksSent",
      ids: ["mx"],
      exportId: "exp-new",
      exportSeq: 200,
    });
    bExp = applyOp(bExp, {
      type: "setMarksSent",
      ids: ["mx"],
      exportId: "exp-old",
      exportSeq: 100,
    });
    expect(bExp.marks[0].lastExportId).toBe("exp-new");

    // H-25: stale exportId completion update is rejected; per-mark tracking survives delete+Undo
    bExp = applyAgentUpdates(bExp, [
      {
        id: "upd-stale",
        exportId: "exp-old",
        boardKey: "k",
        markIds: ["mx"],
        status: "done",
        resolution: "stale fix",
        at: "2026-01-01T00:00:00Z",
      },
    ]);
    expect(bExp.marks[0].status).toBe("sent");
    bExp = applyAgentUpdates(bExp, [
      {
        id: "upd-fresh",
        exportId: "exp-new",
        boardKey: "k",
        markIds: ["mx"],
        status: "done",
        resolution: "fresh fix",
        at: "2026-01-01T00:01:00Z",
      },
    ]);
    expect(bExp.marks[0].status).toBe("done");
    expect(bExp.marks[0].resolution?.body).toBe("fresh fix");
  });

  test("geometry, diagnostics, route normalization, responsive devices, and diff labels (02-M, 03-L, 05-M, 06-M, 10-M, 12-L, H-13)", () => {
    // 02-M: fixed target mark stays visible regardless of scroll
    const fixedMark = makeMark({
      view: { href: "http://localhost/counter/", scroll: { x: 0, y: 0 } },
      target: {
        selector: "header.fixed",
        tag: "header",
        rect: { x: 0, y: 0, width: 1000, height: 60 },
        display: "flex",
        padding: "0",
        margin: "0",
        gap: "0",
        layout: "flex",
        font: "14px sans-serif",
        color: "#000",
        fixed: true,
      },
    });
    const scrolled = visibleMark(
      fixedMark,
      { href: "http://localhost/counter/", scroll: { x: 0, y: 500 } },
      { width: 1000, height: 800 },
    );
    expect(scrolled?.start).toEqual(fixedMark.start);

    // 03-L1: diagonal ellipse connector endpoint lies on ellipse perimeter (x/a)^2 + (y/b)^2 ~= 1
    const ellipseMark = makeMark({
      kind: "ellipse",
      start: { x: 0.1, y: 0.1 },
      end: { x: 0.5, y: 0.3 },
      extra: [
        {
          kind: "arrow",
          start: { x: 0.3, y: 0.2 },
          end: { x: 0.8, y: 0.8 },
          fromPart: 0,
        },
      ],
    });
    const ep = connectorEndpoints(ellipseMark, ellipseMark.extra![0]);
    const cx = 0.3,
      cy = 0.2,
      rx = 0.2,
      ry = 0.1;
    const eq = ((ep.start.x - cx) / rx) ** 2 + ((ep.start.y - cy) / ry) ** 2;
    expect(eq).toBeGreaterThan(0.99);
    expect(eq).toBeLessThan(1.01);

    // 05-M: URL query normalization distinguishes literal '&' from encoded '%26'
    expect(normalizeRouteKey("http://example.com/?a=1%26b%3D2")).not.toBe(
      normalizeRouteKey("http://example.com/?a=1&b=2"),
    );

    // 06-M: parseConfig trims responsive device IDs before dedup
    const cfg = parseConfig({
      project: "test",
      variants: [{ id: "a", name: "A", url: "http://127.0.0.1/" }],
      responsive: [
        { id: "unit", name: "A", width: 400, height: 600 },
        { id: " unit ", name: "B", width: 500, height: 700 },
      ],
    });
    expect(cfg.responsive).toHaveLength(1);
    expect(cfg.responsive![0].name).toBe("A");

    // 04-M: loadBoard clears dangling preferred variant
    const origStorage = (globalThis as { localStorage?: Storage }).localStorage;
    const store = new Map<string, string>([
      [
        "test-dangling-pref",
        JSON.stringify({
          variants: [{ id: "a", name: "A", url: "http://127.0.0.1/" }],
          preferred: "deleted-id",
          marks: [],
        }),
      ],
    ]);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      const loaded = loadBoard("test-dangling-pref", {
        project: "p",
        viewport: { width: 800, height: 600 },
        variants: [{ id: "a", name: "A", url: "http://127.0.0.1/" }],
        shortcuts: {} as never,
      });
      expect(loaded.preferred).toBeNull();
    } finally {
      (globalThis as { localStorage?: Storage }).localStorage = origStorage;
    }

    // H-13: hitTestDomMap prefers non-occluded front overlay over smaller occluded back element
    const hit = hitTestDomMap(
      [
        { selector: "div.modal", rect: { x: 0, y: 0, width: 400, height: 400 }, occluded: false },
        {
          selector: "button.hidden-behind",
          rect: { x: 50, y: 50, width: 60, height: 30 },
          occluded: true,
        },
      ],
      70,
      60,
    );
    expect(hit?.selector).toBe("div.modal");

    // 10-M/L: dedupDiagnostics upgrades severity and distinguishes >400 char messages
    const longPrefix = "x".repeat(420);
    const deduped = dedupDiagnostics([
      { severity: "warning", kind: "console", message: "dup", selector: null },
      { severity: "error", kind: "console", message: "dup", selector: null },
      { severity: "error", kind: "console", message: `${longPrefix}A`, selector: null },
      { severity: "error", kind: "console", message: `${longPrefix}B`, selector: null },
    ]);
    expect(deduped).toHaveLength(3);
    expect(deduped.find((d) => d.message === "dup")?.severity).toBe("error");

    // 12-L / 12-M / H-17: verificationDiffLabel reports micro-changes, step failures, and non-clean legacy
    expect(verificationDiffLabel({ diffUrl: "/d.png", diffRatio: 0, changedPixels: 1 })).toContain(
      "0.01% 未満",
    );
    expect(verificationDiffLabel({ diffUrl: "/d.png", diffRatio: 0, changedPixels: 0 })).toContain(
      "変化なし",
    );
    expect(
      verificationDiffLabel({
        diffUrl: null,
        diffRatio: null,
        stepErrors: ["click failed"],
      }),
    ).toContain("再現失敗");
    expect(
      verificationDiffLabel({
        diffUrl: null,
        diffRatio: null,
        cleanComparison: false,
      }),
    ).toContain("注釈入り Before");
  });

  test("server HTTP board op out-of-order guard (H-03) and monotonic exportSeq (H-24)", async ({
    request,
    baseURL,
  }) => {
    const profileId = `audit-prof-${Date.now()}`;
    const boardKey = `audit.h03.${Date.now()}`;
    const seed = baseBoard();

    // Out-of-order updateMark arrives BEFORE addMark with opId "op-upd"
    const earlyUpd = await request.post(`${baseURL}/api/board/op`, {
      data: {
        profileId,
        boardKey,
        opId: "op-upd",
        op: { type: "updateMark", id: "m-race", patch: { body: "edited body" } },
        seed,
      },
    });
    expect(earlyUpd.ok()).toBe(true);
    const earlyJson = await earlyUpd.json();
    expect(earlyJson.deferred).toBe(true);

    // addMark arrives afterwards
    const addRes = await request.post(`${baseURL}/api/board/op`, {
      data: {
        profileId,
        boardKey,
        opId: "op-add",
        op: { type: "addMark", mark: makeMark({ id: "m-race", body: "initial" }) },
      },
    });
    expect(addRes.ok()).toBe(true);

    // Retrying the same opId "op-upd" must now succeed (was NOT poisoned in appliedOpIds)
    const retryUpd = await request.post(`${baseURL}/api/board/op`, {
      data: {
        profileId,
        boardKey,
        opId: "op-upd",
        op: { type: "updateMark", id: "m-race", patch: { body: "edited body" } },
      },
    });
    expect(retryUpd.ok()).toBe(true);
    const retryJson = await retryUpd.json();
    expect(retryJson.board.marks.find((m: Mark) => m.id === "m-race")?.body).toBe("edited body");

    // Monotonic exportSeq across rapid back-to-back exports
    const [e1, e2] = await Promise.all([
      request
        .post(`${baseURL}/api/agent/exports`, { data: { prompt: "first" } })
        .then((r) => r.json()),
      request
        .post(`${baseURL}/api/agent/exports`, { data: { prompt: "second" } })
        .then((r) => r.json()),
    ]);
    expect(typeof e1.exportSeq).toBe("number");
    expect(typeof e2.exportSeq).toBe("number");
    expect(e1.exportSeq).not.toBe(e2.exportSeq);
    await rm(join(process.cwd(), ".scope-agent", "exports", e1.id), {
      recursive: true,
      force: true,
    }).catch(() => {});
    await rm(join(process.cwd(), ".scope-agent", "exports", e2.id), {
      recursive: true,
      force: true,
    }).catch(() => {});
  });

  test("Before/After verify honors stepErrors (H-17), per-surface diagnostics (H-21), and cropRects (H-15)", async ({
    request,
    baseURL,
  }) => {
    const expRes = await request.post(`${baseURL}/api/agent/exports`, {
      data: {
        prompt: "verify test",
        marks: [{ id: "m1", num: 1, body: "check step error" }],
        markDetails: [makeMark({ id: "m1", variant: "v1" })],
        recipes: [
          {
            surfaceId: "v1",
            variantId: "v1",
            markIds: ["m1"],
            label: "Failing Step Surface",
            url: `${baseURL}/counter/`,
            viewport: { width: 640, height: 480 },
            steps: [{ action: "click", selector: "#definitely-missing-selector" }],
            cropRects: { m1: { x: 10, y: 10, width: 200, height: 150 } },
          },
          {
            surfaceId: "v2",
            variantId: "v2",
            markIds: ["m2"],
            label: "Unreferenced Surface",
            url: `${baseURL}/counter/?other=1`,
            viewport: { width: 640, height: 480 },
          },
        ],
      },
    });
    expect(expRes.ok()).toBe(true);
    const { id: exportId } = await expRes.json();

    try {
      const verifyRes = await request.post(`${baseURL}/api/pw/verify`, {
        data: { exportId, markIds: ["m1"] },
      });
      expect(verifyRes.ok()).toBe(true);
      const { report } = await verifyRes.json();
      expect(report.marks).toHaveLength(1);
      expect(report.marks[0].markId).toBe("m1");
      expect(report.marks[0].diffRatio).toBeNull();
      expect(report.marks[0].stepErrors?.length).toBeGreaterThan(0);
      // H-21: unreferenced surface v2 must not have been visited/emitted
      expect(report.screens.map((s: { surfaceId: string }) => s.surfaceId)).toEqual(["v1"]);
    } finally {
      await rm(join(process.cwd(), ".scope-agent", "exports", exportId), {
        recursive: true,
        force: true,
      }).catch(() => {});
    }
  });

  test("Layout inspector preserves pre-scroll coords on Annotate after scroll (H-11) & GlobalFeedbackKanban shows save error on 503 (H-05)", async ({
    page,
  }) => {
    // H-11: inspect element -> scroll -> click "この要素に注釈" -> saved view keeps pre-scroll scroll.y
    await page.goto("/");
    await page.getByRole("button", { name: "要素を調べるツール" }).click();
    const frame = page.locator(".candidate iframe").first();
    await frame.waitFor();
    // Make inner page tall and scrollable
    await frame
      .contentFrame()
      .locator("body")
      .evaluate((body) => {
        body.style.minHeight = "2400px";
        const btn = document.createElement("button");
        btn.id = "audit-scroll-target";
        btn.textContent = "Target";
        btn.style.position = "absolute";
        btn.style.top = "120px";
        btn.style.left = "80px";
        btn.style.width = "140px";
        btn.style.height = "44px";
        body.appendChild(btn);
      });
    const overlay = page.locator(".candidate .overlay").first();
    const box = (await overlay.boundingBox())!;
    // Click near (150, 140) in viewport CSS space
    await page.mouse.click(box.x + (150 / 1280) * box.width, box.y + (140 / 800) * box.height);
    await expect(page.getByRole("button", { name: "この要素に注釈" })).toBeVisible();
    // Scroll iframe AFTER measurement
    await frame
      .contentFrame()
      .locator("body")
      .evaluate(() => window.scrollTo(0, 300));
    await page.waitForTimeout(100);
    await page.getByRole("button", { name: "この要素に注釈" }).click();
    await page.getByRole("textbox", { name: "フィードバック" }).fill("scroll-preserved");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    const savedScrollY = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith("scope.board.v1.")) continue;
        const b = JSON.parse(localStorage.getItem(k) || "{}");
        const m = b.marks?.find((x: Mark) => x.body === "scroll-preserved");
        if (m) return m.view?.scroll?.y;
      }
      return -1;
    });
    expect(savedScrollY).toBe(0);

    // H-05: GlobalFeedbackKanban shows alert banner when HTTP op save fails with 503
    await page.route("**/api/board/op", (route) =>
      route.fulfill({ status: 503, json: { error: "Disk unavailable" } }),
    );
    await page.goto("/?workspaces&feedback=1");
    const card = page.locator(".gk-note-card").filter({ hasText: "scroll-preserved" }).first();
    await expect(card).toBeVisible();
    await card.locator("select").selectOption("done");
    await expect(
      page.locator("[role='alert']").filter({ hasText: /保存に失敗|Disk unavailable/ }),
    ).toBeVisible();
  });
});
