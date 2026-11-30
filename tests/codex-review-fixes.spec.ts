import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function drag(page: Page, target: Locator, from: [number, number], to: [number, number]) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

// Tiny 1x1 PNG data URI helper (or SVG data URL) for mocked portrait snapshot image.
const PORTRAIT_SVG =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844"><rect width="390" height="844" fill="#efeaff"/><text x="24" y="60" font-size="24" fill="#322552">Mobile 390x844</text></svg>',
  );

test("#1 undoing a candidate rename in tab 1 preserves a comment saved in tab 2", async ({
  context,
}) => {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  await tab1.goto("/");
  await tab2.goto("/");

  // Tab 1 renames Candidate A
  await tab1.getByRole("button", { name: "候補 A のメニュー" }).click();
  await tab1.getByRole("button", { name: "候補を編集" }).click();
  await tab1.getByLabel("候補名").fill("Tally 改名");
  await tab1.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab1.getByRole("article", { name: /^候補 A Tally 改名/ })).toBeVisible();

  // Tab 2 saves a comment on Candidate B
  const candB = tab2.getByRole("article", { name: /^候補 B/ });
  await tab2.getByRole("button", { name: "コメントツール" }).click();
  await candB.locator(".overlay").click({ position: { x: 80, y: 80 } });
  await tab2.getByRole("textbox", { name: "フィードバック" }).fill("別タブで残したコメント");
  await tab2.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab2.locator(".note-card")).toContainText("別タブで残したコメント");

  // Wait for storage/sync so Tab 1 sees Tab 2's comment, then Undo rename in Tab 1
  await tab1.bringToFront();
  await expect(tab1.locator(".note-card")).toContainText("別タブで残したコメント");
  await tab1.getByRole("button", { name: "元に戻す" }).click();

  // Candidate A reverts to "Tally", and Candidate B's comment survives even after reload!
  await expect(tab1.getByRole("article", { name: /^候補 A Tally$/ })).toBeVisible();
  await expect(tab1.locator(".note-card")).toContainText("別タブで残したコメント");
  await tab1.reload();
  await expect(tab1.locator(".note-card")).toContainText("別タブで残したコメント");
});

test("#2 toolbar Undo while editing a multi-shape draft undoes the draft figure instead of deleting a saved note", async ({
  page,
}) => {
  await page.goto("/");
  const candA = page.getByRole("article", { name: /^候補 A/ });
  const candB = page.getByRole("article", { name: /^候補 B/ });

  // Save a note on Candidate A first
  await page.getByRole("button", { name: "コメントツール" }).click();
  await candA.locator(".overlay").click({ position: { x: 60, y: 60 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("先に保存したAのコメント");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);

  // Draw two rectangles on Candidate B while keeping the editor open
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await drag(page, candB.locator(".overlay"), [0.1, 0.15], [0.4, 0.4]);
  await drag(page, candB.locator(".overlay"), [0.55, 0.55], [0.85, 0.85]);
  const editor = page.getByRole("dialog", { name: /四角形 #2/ });
  await expect(editor.locator(".shape-chip")).toHaveText(["2", "2-2"]);

  // Click the on-screen Undo button -> removes the 2nd draft rectangle and preserves Candidate A's saved note!
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(candB.locator(".shape.rectangle")).toHaveCount(1);
  await expect(page.locator(".note-card")).toHaveCount(1);
  await expect(page.locator(".note-card")).toContainText("先に保存したAのコメント");

  // On-screen Redo restores the 2nd draft rectangle
  await page.getByRole("button", { name: "やり直す" }).click();
  await expect(candB.locator(".shape.rectangle")).toHaveCount(2);
});

test("#3 layout 'この要素に注釈' on iPhone in responsive view records 390x844, shows pin on iPhone, and exports it", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();

  await page.getByRole("button", { name: "要素を調べるツール" }).click();
  const iphoneCard = page.locator('[data-responsive-device="iphone"]');
  await expect(iphoneCard).toBeVisible();
  await iphoneCard.locator(".overlay").click({ position: { x: 100, y: 120 } });
  await expect(page.getByRole("button", { name: "この要素に注釈" })).toBeVisible();
  await page.getByRole("button", { name: "この要素に注釈" }).click();

  const dialog = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "フィードバック" }).fill("iPhone要素への注釈");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();

  // Pin renders on the iPhone card (and NOT on PC)
  await expect(iphoneCard.locator(".mark-pin")).toHaveCount(1);
  await expect(page.locator('[data-responsive-device="pc"] .mark-pin')).toHaveCount(0);

  // Responsive export prompt includes the note under iPhone with 393 x 852
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /## iPhone[\s\S]*iPhone要素への注釈[\s\S]*393 × 852 CSS px/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
});

test("#4 & #5 portrait snapshot preserves aspect ratio in PNG, does not bleed into PC responsive frame, and preserves theme/size/page on edit & retake", async ({
  page,
}) => {
  const snapshotCalls: Record<string, unknown>[] = [];
  await page.route("**/api/pw/snapshot", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    snapshotCalls.push(body);
    const vp = (body.viewport as { width: number; height: number } | undefined) ?? {
      width: 393,
      height: 852,
    };
    const scheme = (body.colorScheme as "light" | "dark" | undefined) ?? "light";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id: "snap-" + snapshotCalls.length,
          url: String(body.url || "http://127.0.0.1:5175/counter/?detail=1"),
          title: "Mobile",
          width: vp.width,
          height: vp.height,
          colorScheme: scheme,
          scroll: body.scroll ?? { x: 0, y: 0 },
          capturedAt: new Date().toISOString(),
          imageUrl: PORTRAIT_SVG,
          domMapUrl: "/api/pw/snapshots/mock/dom-map.json",
          diagnosticsUrl: "/api/pw/snapshots/mock/diagnostics.json",
          diagnosticsCount: 0,
          errorCount: 0,
        },
        diagnostics: [],
        links: [],
        stepErrors: [],
      }),
    });
  });

  await page.route("**/api/pw/matrix", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        url: "http://127.0.0.1:5175/counter/?detail=1",
        items: [
          {
            profileId: "mobile-dark",
            name: "Mobile Dark (393×852)",
            url: "/counter/?detail=1",
            snapshot: {
              id: "seed-snap",
              url: "http://127.0.0.1:5175/counter/?detail=1",
              title: "Detail",
              width: 393,
              height: 852,
              colorScheme: "dark",
              scroll: { x: 0, y: 120 },
              capturedAt: new Date().toISOString(),
              imageUrl: PORTRAIT_SVG,
              domMapUrl: "/api/pw/snapshots/seed/dom-map.json",
              diagnosticsUrl: "/api/pw/snapshots/seed/diagnostics.json",
              diagnosticsCount: 0,
              errorCount: 0,
            },
            diagnostics: [],
          },
        ],
      }),
    });
  });

  // Add the 393x852 dark portrait snapshot via the real UI flow (matrix bulk expansion)
  await page.goto("/");
  await page.getByRole("button", { name: "候補を追加" }).click();
  await page.getByRole("tab", { name: /一括展開/ }).click();
  await page.getByLabel("対象 URL").fill("/counter/?detail=1");
  await page.getByRole("button", { name: "生成してキャンバスに追加" }).click();
  const addedCard = page.getByRole("article", { name: /候補 E Mobile Dark/ });
  await expect(addedCard).toBeVisible();
  await expect(addedCard.locator(".snapshot-badge")).toBeVisible();

  // #5a: Editing ONLY the name must NOT re-capture or lose dark theme / 393x852 snapshot
  await page.getByRole("button", { name: "候補 E のメニュー" }).click();
  await page.getByRole("button", { name: "候補を編集" }).click();
  await page.getByLabel("候補名").fill("Mobile Dark 改名");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  expect(snapshotCalls).toHaveLength(0);
  await expect(
    page.getByRole("article", { name: /候補 E Mobile Dark 改名/ }).locator(".snapshot-badge"),
  ).toBeVisible();

  // #5b: Re-taking snapshot preserves detail URL, 393x852 viewport, scroll, and dark colorScheme
  await page.getByRole("button", { name: "候補 E のメニュー" }).click();
  await page.getByRole("button", { name: "最新を再撮影" }).click();
  await expect.poll(() => snapshotCalls.length).toBe(1);
  expect(snapshotCalls[0].url).toContain("/counter/?detail=1");
  expect(snapshotCalls[0].viewport).toEqual({ width: 393, height: 852 });
  expect(snapshotCalls[0].colorScheme).toBe("dark");

  // #4a: Exported comparison PNG for the selected portrait 393x852 snapshot stays portrait (naturalHeight > naturalWidth)
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await page.getByLabel("出力する候補").selectOption("one");
  const previewImg = page.locator("img.export-preview");
  await expect(previewImg).toBeVisible();
  const dims = await previewImg.evaluate((el) => ({
    w: (el as HTMLImageElement).naturalWidth,
    h: (el as HTMLImageElement).naturalHeight,
  }));
  expect(dims.h).toBeGreaterThan(dims.w * 1.5);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // #4b: Responsive expansion uses snapshot only for matching 393x852 iPhone and live iframe for PC/iPad
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await expect(page.locator('[data-responsive-device="iphone"] img.snapshot-surface')).toHaveCount(
    1,
  );
  await expect(page.locator('[data-responsive-device="pc"] img.snapshot-surface')).toHaveCount(0);
  await expect(page.locator('[data-responsive-device="pc"] iframe')).toHaveCount(1);
});

test("#6 exporting only the selected candidate excludes diagnostics belonging to other candidates", async ({
  page,
}) => {
  await page.route("**/api/pw/capture", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        dataUrl: PORTRAIT_SVG,
        width: 1280,
        height: 720,
        finalUrl: "http://127.0.0.1:5175/counter/",
        title: "A",
        scroll: { x: 0, y: 0 },
        diagnostics: [
          {
            severity: "error",
            kind: "console",
            message: "CANDIDATE_A_UNIQUE_CART_ERROR",
            selector: "#cart-total",
          },
        ],
      }),
    });
  });

  await page.goto("/");
  // Run diagnostics on Candidate A
  await page.getByRole("tab", { name: /診断/ }).click();
  await page.getByRole("button", { name: "この画面を診断" }).click();
  await expect(page.locator(".diag-item")).toContainText("CANDIDATE_A_UNIQUE_CART_ERROR");

  // Select Candidate B and export "selected candidate only" (value = "one")
  await page
    .getByRole("article", { name: /^候補 B/ })
    .locator(".overlay")
    .click({ position: { x: 40, y: 40 } });
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await page.getByLabel("出力する候補").selectOption("one");
  await expect(page.getByLabel("Agent へのプロンプト")).not.toHaveValue(
    /CANDIDATE_A_UNIQUE_CART_ERROR/,
  );

  // Switching scope to "all candidates" DOES include Candidate A's diagnostic
  await page.getByLabel("出力する候補").selectOption("all");
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /CANDIDATE_A_UNIQUE_CART_ERROR/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // Selecting Candidate A and exporting "one" DOES include Candidate A's own diagnostic
  await page
    .getByRole("article", { name: /^候補 A/ })
    .locator(".overlay")
    .click({ position: { x: 40, y: 40 } });
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await page.getByLabel("出力する候補").selectOption("one");
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /CANDIDATE_A_UNIQUE_CART_ERROR/,
  );
});

test("#7 closing dialog with Escape during snapshot capture aborts saving; #8 failed replay step surfaces alert before saving", async ({
  page,
}) => {
  let mode: "slow" | "step-error" = "slow";
  await page.route("**/api/pw/snapshot", async (route) => {
    if (mode === "slow") {
      await new Promise((r) => setTimeout(r, 700));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          meta: {
            id: "late-snap",
            url: "http://127.0.0.1:5175/counter/",
            title: "Late",
            width: 1280,
            height: 720,
            colorScheme: "light",
            scroll: { x: 0, y: 0 },
            capturedAt: new Date().toISOString(),
            imageUrl: PORTRAIT_SVG,
            domMapUrl: "/api/pw/snapshots/late/dom-map.json",
            diagnosticsUrl: "/api/pw/snapshots/late/diagnostics.json",
            diagnosticsCount: 0,
            errorCount: 0,
          },
          diagnostics: [],
          links: [],
          stepErrors: [],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id: "step-err-snap",
          url: "http://127.0.0.1:5175/counter/",
          title: "StepErr",
          width: 1280,
          height: 720,
          colorScheme: "light",
          scroll: { x: 0, y: 0 },
          capturedAt: new Date().toISOString(),
          imageUrl: PORTRAIT_SVG,
          domMapUrl: "/api/pw/snapshots/se/dom-map.json",
          diagnosticsUrl: "/api/pw/snapshots/se/diagnostics.json",
          diagnosticsCount: 0,
          errorCount: 0,
        },
        diagnostics: [],
        links: [],
        stepErrors: [
          {
            index: 0,
            action: "click",
            selector: "#checkout",
            message: "Timeout 5000ms exceeded waiting for #checkout",
          },
        ],
      }),
    });
  });

  await page.goto("/");
  await expect(page.locator(".candidate")).toHaveCount(4);

  // #7: Start snapshot capture, immediately press Escape -> candidate must NOT be added
  await page.getByRole("button", { name: "候補を追加" }).click();
  await page.getByLabel("候補名").fill("キャンセル対象");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel(/静止画＋DOM 解析として取り込む/).check();
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(900);
  await expect(page.locator(".candidate")).toHaveCount(4);

  // #8: Failed replay step warns explicitly instead of silently registering pre-step screenshot
  mode = "step-error";
  await page.getByRole("button", { name: "候補を追加" }).click();
  await page.getByLabel("候補名").fill("ステップ失敗候補");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel(/静止画＋DOM 解析として取り込む/).check();
  await page.locator("details.pw-advanced summary").click();
  await page.getByLabel(/撮影前ステップ/).fill("click #checkout");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.locator(".pw-step-warning")).toBeVisible();
  await expect(page.locator(".pw-step-warning")).toContainText("#checkout");
  await expect(page.locator(".candidate")).toHaveCount(4);

  // User can still explicitly save the pre-step image if desired
  await page.getByRole("button", { name: "操作前の画面のまま保存" }).click();
  await expect(page.locator(".candidate")).toHaveCount(5);
});

test("#9 global feedback kanban summary counts match the active workspace filter", async ({
  page,
}) => {
  // Seed one open note on Tally and one done note on Scope
  await page.goto("/");
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 60, y: 60 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Tallyの未完了");
  await page.getByRole("button", { name: "保存", exact: true }).click();

  await page.goto("/?review=scope");
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 100, y: 100 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Scopeの完了済み");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "カンバン" }).click();
  await page.getByLabel("注釈 #1 の状態").selectOption("done");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // Open global feedback kanban
  await page.goto("/?workspaces&feedback=1");
  const totalCount = Number(await page.locator(".global-feedback-title .counter").textContent());
  expect(totalCount).toBeGreaterThanOrEqual(2);

  // Filter to Tally -> header counter, column counts, and summary all agree (未完了 1 · 完了 0)
  await page.getByRole("button", { name: /^Tally \(1\)/ }).click();
  await expect(page.locator(".global-feedback-title .counter")).toHaveText("1");
  await expect(page.locator(".global-feedback-summary")).toHaveText(
    `表示中: 未完了 1 · 完了 0（全体 ${totalCount}）`,
  );
  await expect(page.locator('[data-global-col="done"] .counter')).toHaveText("0");
});

test("diagnostics tab separates pins from rectangles, highlights hovered item outside, and exports selected items non-destructively", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("**/api/pw/capture", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        dataUrl: PORTRAIT_SVG,
        width: 1920,
        height: 1080,
        finalUrl: "http://127.0.0.1:5175/counter/",
        title: "Counter",
        scroll: { x: 0, y: 0 },
        diagnostics: [
          {
            severity: "error",
            kind: "a11y",
            message: "DIAG_CONTRAST_ERROR",
            selector: "button.primary",
            rect: { x: 400, y: 300, width: 220, height: 64 },
          },
          {
            severity: "warning",
            kind: "a11y",
            message: "DIAG_ALT_WARNING",
            selector: "img.hero",
            rect: { x: 120, y: 180, width: 160, height: 120 },
          },
          {
            severity: "error",
            kind: "network",
            message: "DIAG_API_500",
            selector: null,
          },
        ],
      }),
    });
  });

  await page.goto("/");
  // Draw one hand-drawn comment note first to prove diagnostics export never mutates it.
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 80, y: 80 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("手描き注釈は保持");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);

  // Switch to Diagnostics tab and run diagnostics.
  await page.getByRole("tab", { name: /診断/ }).click();
  await page.getByRole("button", { name: "この画面を診断" }).click();
  await expect(page.locator(".diag-item")).toHaveCount(3);

  // Pins appear on Diagnostics tab, and overlay enters diagnostics mode (dimming graphics).
  await expect(page.locator(".overlay.is-diagnostics-mode")).toHaveCount(1);
  await expect(page.locator(".diag-pin")).toHaveCount(2);

  // Hovering a diagnostic item shows an outside-labeled highlight box.
  await page.locator(".diag-item").first().hover();
  const diagHighlight = page.locator(".element-highlight.diag-highlight.error");
  await expect(diagHighlight).toBeVisible();
  await expect(diagHighlight.locator("span")).toHaveAttribute("data-placement", "top");

  // Switching back to Notes tab hides diagnostic pins and clears diagnostics mode.
  await page.getByRole("tab", { name: /注釈/ }).click();
  await expect(page.locator(".diag-pin")).toHaveCount(0);
  await expect(page.locator(".overlay.is-diagnostics-mode")).toHaveCount(0);

  // Return to Diagnostics tab: default selection auto-selects only the 2 error items.
  await page.getByRole("tab", { name: /診断/ }).click();
  const dock = page.locator(".diag-prompt-dock");
  await expect(dock).toContainText("2 件を選択中");

  // Copy immediately via "即コピー": only the 2 selected errors appear; no new marks created.
  await dock.getByRole("button", { name: "即コピー" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("DIAG_CONTRAST_ERROR");
  expect(copied).toContain("DIAG_API_500");
  expect(copied).not.toContain("DIAG_ALT_WARNING");
  expect(copied).not.toContain("手描き注釈は保持");

  // Toggle warning on via pin click -> now 3 selected.
  await page.locator(".diag-pin.warning").click();
  await expect(dock).toContainText("3 件を選択中");

  // Open diagnostics-only export dialog via "確認・送信".
  await dock.getByRole("button", { name: "確認・送信" }).click();
  await expect(page.getByRole("heading", { name: "診断プロンプト出力" })).toBeVisible();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/DIAG_CONTRAST_ERROR/);
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/DIAG_ALT_WARNING/);
  await expect(page.getByLabel("Agent へのプロンプト")).not.toHaveValue(/手描き注釈は保持/);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // Hand-drawn note count and status are completely untouched.
  await page.getByRole("tab", { name: /注釈/ }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
});
