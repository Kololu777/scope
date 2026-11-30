import { expect, test } from "@playwright/test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  buildCropRect,
  clampAxis,
  crawlVisit,
  dedupDiagnostics,
  hitTestDomMap,
} from "../scripts/pw-geometry.mjs";

test.describe("Playwright Engine formal invariants & endpoints", () => {
  test("clampAxis and buildCropRect obey Lean 4 bounds for edge and out-of-range marks", () => {
    const r1 = buildCropRect(-50, -20, 10, 15, 140, 320, 220, 1280, 800);
    expect(r1.left).toBeGreaterThanOrEqual(0);
    expect(r1.left).toBeLessThan(r1.right);
    expect(r1.right).toBeLessThanOrEqual(1280);
    expect(r1.width).toBeGreaterThanOrEqual(320);

    const r2 = buildCropRect(1260, 790, 1400, 900, 140, 320, 220, 1280, 800);
    expect(r2.left).toBeLessThan(r2.right);
    expect(r2.right).toBeLessThanOrEqual(1280);
    expect(r2.top).toBeLessThan(r2.bottom);
    expect(r2.bottom).toBeLessThanOrEqual(800);

    const tiny = clampAxis(5, 8, 10, 320, 100);
    expect(tiny.lo).toBe(0);
    expect(tiny.hi).toBe(100);
  });

  test("hitTestDomMap returns innermost (smallest-area) containing node", () => {
    const nodes = [
      { selector: "body", rect: { x: 0, y: 0, width: 1200, height: 800 } },
      { selector: "section.hero", rect: { x: 40, y: 40, width: 600, height: 300 } },
      { selector: "button.cta", rect: { x: 100, y: 120, width: 120, height: 40 } },
    ];
    expect(hitTestDomMap(nodes, 150, 130)?.selector).toBe("button.cta");
    expect(hitTestDomMap(nodes, 500, 200)?.selector).toBe("section.hero");
    expect(hitTestDomMap(nodes, 1500, 1500)).toBeNull();
  });

  test("crawlVisit enforces maxPages budget and eliminates self-loops", () => {
    let state = {
      visited: [] as string[],
      edges: [] as { from: string; to: string }[],
      maxPages: 2,
    };
    state = crawlVisit(state, "http://a/", ["http://a/", "http://a/about", "http://a/work"]);
    state = crawlVisit(state, "http://a/about", ["http://a/about", "http://a/work"]);
    state = crawlVisit(state, "http://a/work", ["http://a/"]);
    expect(state.visited).toHaveLength(2);
    expect(state.edges.every((e) => e.from !== e.to)).toBe(true);
  });

  test("dedupDiagnostics deduplicates by (kind, message, selector) and prioritizes errors", () => {
    const out = dedupDiagnostics([
      { severity: "warning", kind: "a11y", message: "missing alt", selector: "img" },
      { severity: "warning", kind: "a11y", message: "missing alt", selector: "img" },
      { severity: "error", kind: "console", message: "ReferenceError", selector: null },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].severity).toBe("error");
    expect(out[1].severity).toBe("warning");
  });

  test("Playwright worker status, snapshot lifecycle, clean 0% diff verify, fresh done re-verify, and cross-site GET guard", async ({
    request,
    baseURL,
  }) => {
    const statusRes = await request.get(`${baseURL}/api/pw/status`);
    expect(statusRes.ok()).toBe(true);
    const status = await statusRes.json();
    expect(["Stopped", "Idle", "Busy"]).toContain(status.workerState);

    // Cross-site GET to /api/agent/links must be blocked with 403
    const crossSiteRes = await request.get(
      `${baseURL}/api/agent/links?engine=playwright&url=${encodeURIComponent(`${baseURL}/counter/`)}`,
      { headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" } },
    );
    expect(crossSiteRes.status()).toBe(403);

    const targetUrl = `${baseURL}/counter/`;
    const snapRes = await request.post(`${baseURL}/api/pw/snapshot`, {
      data: { url: targetUrl, viewport: { width: 640, height: 480 } },
    });
    expect(snapRes.ok()).toBe(true);
    const snap = await snapRes.json();
    expect(snap.meta.imageUrl).toMatch(/^\/api\/pw\/snapshots\/[a-z0-9_-]+\/image\.png$/i);

    // Status reports resolved chromePath once Chrome has been detected
    const statusAfter = await (await request.get(`${baseURL}/api/pw/status`)).json();
    expect(statusAfter.chromePath).toBeTruthy();

    const imgRes = await request.get(`${baseURL}${snap.meta.imageUrl}`);
    expect(imgRes.ok()).toBe(true);
    expect(imgRes.headers()["content-type"]).toContain("image/png");
    const snapBuf = await imgRes.body();

    const domRes = await request.get(`${baseURL}${snap.meta.domMapUrl}`);
    expect(domRes.ok()).toBe(true);
    const domNodes = await domRes.json();
    expect(Array.isArray(domNodes)).toBe(true);
    expect(domNodes.length).toBeGreaterThan(0);

    // Snapshot deletion removes files cleanly
    const delRes = await request.delete(`${baseURL}/api/pw/snapshots/${snap.meta.id}`);
    expect(delRes.ok()).toBe(true);
    const missingImg = await request.get(`${baseURL}${snap.meta.imageUrl}`);
    expect(missingImg.status()).toBe(404);

    // Create an export with cleanData Before crop covering full viewport (unchanged screen -> 0% diff)
    const expRes = await request.post(`${baseURL}/api/agent/exports`, {
      data: {
        boardKey: "test-pw-verify",
        workspaceUrl: baseURL,
        project: "Tally",
        preferred: null,
        prompt: "# Test export",
        crops: [
          {
            markId: "m-1",
            markNum: 1,
            label: "Tally",
            mimeType: "image/png",
            data: snapBuf.toString("base64"),
            cleanData: snapBuf.toString("base64"),
            width: 640,
            height: 480,
          },
        ],
        marks: [
          { id: "m-1", num: 1, body: "check counter" },
          { id: "m-2", num: 2, body: "no Before" },
        ],
        markDetails: [
          {
            id: "m-1",
            num: 1,
            variant: "a",
            kind: "rectangle",
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
            color: "#7652df",
            body: "check counter",
            viewport: { width: 640, height: 480 },
          },
          {
            id: "m-2",
            num: 2,
            variant: "a",
            kind: "rectangle",
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
            viewport: { width: 800, height: 600 },
          },
        ],
        recipes: [
          {
            surfaceId: "mobile",
            variantId: "a",
            label: "Tally",
            url: targetUrl,
            viewport: { width: 640, height: 480 },
            scroll: { x: 0, y: 0 },
          },
          {
            surfaceId: "desktop",
            variantId: "a",
            label: "PC",
            url: targetUrl,
            viewport: { width: 800, height: 600 },
          },
        ],
      },
    });
    expect(expRes.ok()).toBe(true);
    const exp = await expRes.json();

    try {
      const verifyRes = await request.post(`${baseURL}/api/pw/verify`, {
        data: { exportId: exp.id },
      });
      expect(verifyRes.ok()).toBe(true);
      const verified = await verifyRes.json();
      expect(verified.ok).toBe(true);
      expect(verified.report.rev).toBe(1);
      expect(verified.report.marks).toHaveLength(2);
      expect(verified.report.marks[0].surfaceId).toBe("mobile");
      expect(verified.report.marks[1]).toMatchObject({
        markId: "m-2",
        surfaceId: "desktop",
        diffRatio: null,
        diffUrl: null,
      });
      expect(verified.report.marks[0].cleanComparison).toBe(true);
      expect(verified.report.marks[0].diffRatio).toBe(0);
      expect(verified.report.marks[0].afterCropUrl).toContain("/after/1/");

      // Reporting status=done must run a fresh verification (rev 1 -> 2), never reusing stale rev 1
      const doneRes = await request.post(`${baseURL}/api/agent/status`, {
        data: { exportId: exp.id, status: "done", resolution: "verified fresh" },
      });
      expect(doneRes.ok()).toBe(true);
      await expect
        .poll(
          async () => {
            const metaRes = await request.get(`${baseURL}/api/agent/exports/${exp.id}`);
            const data = await metaRes.json();
            return data.meta?.latestVerificationRev ?? 0;
          },
          { timeout: 15000 },
        )
        .toBeGreaterThanOrEqual(2);
    } finally {
      await rm(join(".scope-local", "handoff", "exports", exp.id), {
        recursive: true,
        force: true,
      }).catch(() => {});
    }
  });

  test("interactive /?review=playwright board renders all 4 pillar demos and runs live diagnostics", async ({
    page,
  }) => {
    await page.goto("/?review=playwright");
    await expect(page.locator(".candidate")).toHaveCount(4);
    // Switch off annotation mode so user can interact directly with the live demos inside Scope
    await page.getByRole("switch", { name: "注釈モード" }).click();
    const diagFrame = page.frameLocator(".preview-window iframe").nth(2);
    await expect(diagFrame.getByRole("heading", { name: /自動診断パック/ })).toBeVisible();
    await diagFrame.getByRole("button", { name: "不具合ページを自動診断" }).click();
    await expect(diagFrame.locator(".diagnostics-list .diag-item").first()).toBeVisible({
      timeout: 20000,
    });
    const verifyFrame = page.frameLocator(".preview-window iframe").nth(3);
    await verifyFrame.getByRole("button", { name: "Before / After 自動検証を実行" }).click();
    await expect(verifyFrame.locator(".pw-demo-verify-banner")).toContainText("検証完了", {
      timeout: 25000,
    });
  });

  test("native Scope UI integrates diagnostics tab, snapshot toggle, and workspace capture mode", async ({
    page,
  }) => {
    await page.goto("/");
    // 1. Native Inspector 3rd tab: 診断
    await page.getByRole("tab", { name: /診断/ }).click();
    await page.getByRole("button", { name: "この画面を診断" }).click();
    await expect(page.locator(".layout-toast")).toContainText(/診断|問題/, { timeout: 15000 });

    // 2. Card menu: 静止画＋DOM 解析に切替 -> ライブ表示に戻す
    await page.getByRole("button", { name: "候補 A のメニュー" }).click();
    await page.getByRole("button", { name: "静止画＋DOM 解析に切替" }).click();
    await expect(page.locator(".snapshot-badge").first()).toBeVisible({ timeout: 15000 });
    const snapshotUrl = await page.locator(".snapshot-surface").first().getAttribute("src");
    await page.getByRole("button", { name: "候補 A のメニュー" }).click();
    await page.getByRole("button", { name: "ライブ表示に戻す" }).click();
    await expect(page.locator(".snapshot-badge")).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(page.locator(".snapshot-surface").first()).toHaveAttribute("src", snapshotUrl!);
    expect((await page.request.get(snapshotUrl!)).status()).toBe(200);
    await page.keyboard.press("Control+Shift+z");
    await expect(page.locator(".snapshot-badge")).toHaveCount(0);

    // 3. New Workspace native capture mode selector
    await page.goto("/?workspaces&new=1");
    const modeSelect = page.getByLabel("取り込み方法");
    await expect(modeSelect).toBeVisible();
    await expect(modeSelect).toHaveValue("live");
    await modeSelect.selectOption("matrix");
    await expect(modeSelect).toHaveValue("matrix");
  });
});
