import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function drag(page: Page, target: Locator, from: [number, number], to: [number, number]) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

const TINY_PNG_SVG =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="393" height="852"><rect width="393" height="852" fill="#f3f0ff"/></svg>',
  );

test("QA #1: undoing a kanban status move in tab 1 preserves a new comment saved in tab 2", async ({
  context,
}) => {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  await tab1.goto("/");
  await tab2.goto("/");

  // Tab 1 creates note on Candidate A and moves it to doing in Kanban
  await tab1.getByRole("button", { name: "コメントツール" }).click();
  await tab1
    .getByRole("article", { name: /^候補 A/ })
    .locator(".overlay")
    .click({ position: { x: 80, y: 80 } });
  await tab1.getByRole("textbox", { name: "フィードバック" }).fill("Aの注釈");
  await tab1.getByRole("button", { name: "保存", exact: true }).click();

  await tab1.getByRole("button", { name: "カンバン" }).click();
  await tab1.getByLabel("注釈 #1 の状態").selectOption("doing");
  await tab1.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(tab1.locator(".note-workflow")).toContainText("対応中");

  // Tab 2 creates a new comment on Candidate B
  await tab2.bringToFront();
  await expect(tab2.locator(".note-card")).toHaveCount(1);
  await tab2.getByRole("button", { name: "コメントツール" }).click();
  await tab2
    .getByRole("article", { name: /^候補 B/ })
    .locator(".overlay")
    .click({ position: { x: 80, y: 80 } });
  await tab2.getByRole("textbox", { name: "フィードバック" }).fill("Bの新規コメント");
  await tab2.getByRole("button", { name: "保存", exact: true }).click();

  // Tab 1 sees both notes, then clicks Undo -> A reverts to todo while B's comment survives!
  await tab1.bringToFront();
  await expect(tab1.locator(".note-card")).toHaveCount(2);
  await tab1.getByRole("button", { name: "元に戻す" }).click();

  await expect(tab1.locator(".note-card")).toHaveCount(2);
  await expect(tab1.locator(".note-card", { hasText: "Bの新規コメント" })).toBeVisible();
  await expect(
    tab1.locator(".note-row", { hasText: "Aの注釈" }).locator(".note-workflow"),
  ).toContainText("未出力");

  await tab1.reload();
  await expect(tab1.locator(".note-card")).toHaveCount(2);
  await expect(tab1.locator(".note-card", { hasText: "Bの新規コメント" })).toBeVisible();
});

test("QA #2: undoing a candidate URL change restores the candidate's removed marks", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .getByRole("article", { name: /^候補 A/ })
    .locator(".overlay")
    .click({ position: { x: 70, y: 70 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Aの元注釈");
  await page.getByRole("button", { name: "保存", exact: true }).click();

  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .getByRole("article", { name: /^候補 B/ })
    .locator(".overlay")
    .click({ position: { x: 70, y: 70 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Bの注釈");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(2);

  // Change Candidate A URL -> A's note is removed
  await page.getByRole("button", { name: "候補 A のメニュー" }).click();
  await page.getByRole("button", { name: "候補を編集" }).click();
  await page.getByLabel("プレビュー URL").fill("/counter/?alt=1");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);

  // Undo restores both A's URL and A's original note
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".note-card")).toHaveCount(2);
  await expect(page.locator(".note-card", { hasText: "Aの元注釈" })).toBeVisible();

  await page.reload();
  await expect(page.locator(".note-card")).toHaveCount(2);
  await expect(page.locator(".note-card", { hasText: "Aの元注釈" })).toBeVisible();
});

test("QA #3 & #4: unmodified open editor save does not clobber newer text; stale export copy does not mark newer text sent", async ({
  context,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {},
        write: async () => {},
      },
    });
  });

  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  await tab1.goto("/");
  await tab2.goto("/");

  // Create initial note in Tab 1
  await tab1.getByRole("button", { name: "コメントツール" }).click();
  await tab1
    .getByRole("article", { name: /^候補 A/ })
    .locator(".overlay")
    .click({ position: { x: 70, y: 70 } });
  await tab1.getByRole("textbox", { name: "フィードバック" }).fill("初期本文");
  await tab1.getByRole("button", { name: "保存", exact: true }).click();

  // Open the same note in both tabs
  await tab2.bringToFront();
  await expect(tab2.locator(".note-card")).toContainText("初期本文");
  await tab2.locator(".note-card").first().click();
  await expect(tab2.getByRole("textbox", { name: "フィードバック" })).toHaveValue("初期本文");

  await tab1.bringToFront();
  await tab1.locator(".note-card").first().click();
  await tab1.getByRole("textbox", { name: "フィードバック" }).fill("タブ1の新版本文");
  await tab1.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab1.locator(".note-card")).toContainText("タブ1の新版本文");

  // Tab 2 sees updated list, clicks Save without editing anything -> must NOT overwrite with "初期本文"
  await tab2.bringToFront();
  await expect(tab2.locator(".note-card")).toContainText("タブ1の新版本文");
  await tab2.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab2.locator(".note-card")).toContainText("タブ1の新版本文");
  await tab2.reload();
  await expect(tab2.locator(".note-card")).toContainText("タブ1の新版本文");

  // QA #4: Tab 1 opens Export with "タブ1の新版本文"; Tab 2 updates it to "さらに新しい本文"; Tab 1 copies stale prompt
  await tab1.bringToFront();
  await tab1.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(tab1.getByLabel("Agent へのプロンプト")).toHaveValue(/タブ1の新版本文/);

  await tab2.bringToFront();
  await tab2.locator(".note-card").first().click();
  await tab2.getByRole("textbox", { name: "フィードバック" }).fill("さらに新しい本文");
  await tab2.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab2.locator(".note-card")).toContainText("さらに新しい本文");

  await tab1.bringToFront();
  await tab1.getByRole("button", { name: "本文をコピー", exact: true }).click();
  await tab1.getByRole("button", { name: "閉じる", exact: true }).click();

  // The newer version in Tab 1/Tab 2 must still be "未出力", NOT "出力済み"!
  await expect(tab1.locator(".note-workflow")).toContainText("未出力");
  await tab1.reload();
  await expect(tab1.locator(".note-workflow")).toContainText("未出力");
});

test("QA #5, #6, #10, #11, #12: responsive iPhone diagnostics viewport, export scope switch PNG, hidden device reveal, and live state preservation", async ({
  page,
}) => {
  const captureCalls: Record<string, unknown>[] = [];
  await page.route("**/api/pw/capture", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    captureCalls.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        dataUrl: TINY_PNG_SVG,
        width: 393,
        height: 852,
        finalUrl: String(body.url || "http://127.0.0.1:5175/counter/"),
        title: "Tally",
        scroll: { x: 0, y: 0 },
        diagnostics: [
          { severity: "warning", kind: "a11y", message: "テスト診断1" },
          { severity: "warning", kind: "a11y", message: "テスト診断2" },
        ],
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();

  // Switch to interact mode and increment Tally counter on Candidate A to 2
  await page.getByRole("switch", { name: "注釈モード" }).click();
  const candAFrame = page.getByRole("article", { name: /^候補 A/ }).frameLocator("iframe");
  await candAFrame.getByRole("button", { name: "1 増やす" }).click();
  await candAFrame.getByRole("button", { name: "1 増やす" }).click();
  await expect(candAFrame.getByRole("status", { name: "カウント" })).toHaveText("2");
  await page.getByRole("switch", { name: "注釈モード" }).click();

  // Turn ON responsive expansion
  const expandBtn = page.getByRole("button", { name: "レスポンシブ展開", exact: true });
  await expandBtn.click();
  const iphoneCard = page.locator('[data-responsive-device="iphone"]');
  await expect(iphoneCard).toBeVisible();

  // Run diagnostics on the iPhone card -> must send 393x852 viewport (not 1920x1080)
  await iphoneCard.getByRole("button", { name: "候補 iPhone のメニュー" }).click();
  await page.locator(".popup-menu").getByRole("button", { name: "この画面を診断" }).click();
  await expect.poll(() => captureCalls.length).toBe(1);
  expect(captureCalls[0].viewport).toEqual({ width: 393, height: 852 });

  // QA #11: diagnostic toast must NOT expose a destructive board-level Undo button
  const toast = page.locator(".layout-toast");
  await expect(toast).toBeVisible();
  await expect(toast.locator(".layout-toast-undo")).toHaveCount(0);

  // Add a note on iPhone, then hide iPhone and verify note card shows hidden label & clicking reveals iPhone
  await page.getByRole("button", { name: "コメントツール" }).click();
  await iphoneCard.locator(".overlay").click({ position: { x: 60, y: 60 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("iPhone専用メモ");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.locator('[data-device-chip="iphone"]').click();
  await expect(iphoneCard).toHaveCount(0);
  await expect(page.locator(".note-card", { hasText: "iPhone専用メモ" })).toContainText(
    "iPhone（現在非表示）",
  );
  await page.locator(".note-card", { hasText: "iPhone専用メモ" }).click();
  await expect(iphoneCard).toBeVisible();
  await expect(iphoneCard.locator(".mark-pin")).toHaveCount(1);
  await page.getByRole("button", { name: "キャンセル" }).click();

  // QA #6: Switching export scope to "one" and "all" while in responsive mode generates PNG without error
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.locator("img.export-preview")).toBeVisible();
  await page.getByLabel("出力する候補").selectOption("one");
  await expect(page.locator("img.export-preview")).toBeVisible();
  await page.getByLabel("出力する候補").selectOption("all");
  await expect(page.locator("img.export-preview")).toBeVisible();
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // QA #12: Turning responsive expansion OFF preserves Candidate A's live counter value "2"!
  await expandBtn.click();
  await expect(candAFrame.getByRole("status", { name: "カウント" })).toHaveText("2");
});

test("QA #12b: variant deleted in tab 2 during tab 1 snapshot does not resurrect", async ({
  context,
}) => {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  await tab1.route("**/api/pw/snapshot", async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id: "orphan-snap",
          url: "http://127.0.0.1:5175/counter/",
          title: "B",
          width: 1280,
          height: 720,
          colorScheme: "light",
          scroll: { x: 0, y: 0 },
          capturedAt: new Date().toISOString(),
          imageUrl: TINY_PNG_SVG,
          domMapUrl: "/api/pw/snapshots/orphan/dom-map.json",
          diagnosticsUrl: "/api/pw/snapshots/orphan/diagnostics.json",
          diagnosticsCount: 0,
          errorCount: 0,
        },
        diagnostics: [],
        links: [],
        stepErrors: [],
      }),
    });
  });

  await tab1.goto("/");
  await tab2.goto("/");
  await expect(tab1.locator(".candidate")).toHaveCount(4);

  // Tab 1 starts snapshot on Candidate B
  await tab1.getByRole("button", { name: "候補 B のメニュー" }).click();
  await tab1.locator(".popup-menu").getByRole("button", { name: "静止画＋DOM 解析に切替" }).click();

  // Tab 2 deletes Candidate B while snapshot is in flight
  await tab2.bringToFront();
  await tab2.getByRole("button", { name: "候補 B のメニュー" }).click();
  await tab2.locator(".popup-menu").getByRole("button", { name: "候補を編集" }).click();
  await tab2.getByRole("button", { name: "削除", exact: true }).click();
  await tab2.getByRole("button", { name: "削除を確定", exact: true }).click();
  await expect(tab2.locator(".candidate")).toHaveCount(3);

  // Wait for Tab 1 snapshot to finish -> Candidate B must NOT come back
  await tab1.bringToFront();
  await tab1.waitForTimeout(900);
  await expect(tab1.locator(".candidate")).toHaveCount(3);
  await tab1.reload();
  await expect(tab1.locator(".candidate")).toHaveCount(3);
});

test("QA #13 & #14 & #16: undo mark delete deduplicates numbers; deleting extra shapes updates labels & persists across reload", async ({
  context,
}) => {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  await tab1.goto("/");
  await tab2.goto("/");
  await tab1.bringToFront();
  const candA = tab1.getByRole("article", { name: /^候補 A/ });

  // Draw rectangle #1 with extra shapes 1-2 and 1-3, insert "1-3" into body
  await tab1.getByRole("button", { name: "四角形ツール" }).click();
  await drag(tab1, candA.locator(".overlay"), [0.1, 0.1], [0.3, 0.3]);
  await drag(tab1, candA.locator(".overlay"), [0.4, 0.1], [0.6, 0.3]);
  await drag(tab1, candA.locator(".overlay"), [0.7, 0.1], [0.9, 0.3]);
  const editor = tab1.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2", "1-3"]);
  await editor.locator(".shape-chip", { hasText: "1-3" }).click();
  await expect(editor.getByRole("textbox", { name: "フィードバック" })).toHaveValue(/1-3/);

  // Delete 1-2 -> label 1-3 shifts to 1-2 AND body text updates from 1-3 to 1-2!
  await editor.getByRole("button", { name: "図形 1-2 を削除" }).click();
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2"]);
  await expect(editor.getByRole("textbox", { name: "フィードバック" })).toHaveValue(/1-2/);
  await expect(editor.getByRole("textbox", { name: "フィードバック" })).not.toHaveValue(/1-3/);

  // Save with 1-2, reopen, delete last extra shape (1-2), save, and reload -> must NOT resurrect!
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await tab1.locator(".note-card").first().click();
  await tab1.getByRole("button", { name: "図形 1-2 を削除" }).click();
  await tab1.getByRole("button", { name: "保存", exact: true }).click();
  await tab1.reload();
  await expect(candA.locator(".shape.rectangle")).toHaveCount(1);

  // QA #13: Create #2, delete #2 in Tab 1, create new note (#2) in Tab 2, Undo delete in Tab 1 -> unique #1, #2, #3!
  await tab1.getByRole("button", { name: "コメントツール" }).click();
  await candA.locator(".overlay").click({ position: { x: 100, y: 120 } });
  await tab1.getByRole("textbox", { name: "フィードバック" }).fill("復元する注釈");
  await tab1.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tab1.locator(".note-card")).toHaveCount(2);

  await tab1
    .locator(".note-row", { hasText: "復元する注釈" })
    .getByRole("button", { name: "削除" })
    .click();
  await expect(tab1.locator(".note-card")).toHaveCount(1);

  await tab2.bringToFront();
  await expect(tab2.locator(".note-card")).toHaveCount(1);
  await tab2.getByRole("button", { name: "コメントツール" }).click();
  await tab2
    .getByRole("article", { name: /^候補 A/ })
    .locator(".overlay")
    .click({ position: { x: 140, y: 120 } });
  await tab2.getByRole("textbox", { name: "フィードバック" }).fill("タブ2の新規2番");
  await tab2.getByRole("button", { name: "保存", exact: true }).click();

  await tab1.bringToFront();
  await expect(tab1.locator(".note-card")).toHaveCount(2);
  await tab1.getByRole("button", { name: "元に戻す" }).click();
  await expect(tab1.locator(".note-card")).toHaveCount(3);
  const nums = await tab1.locator(".note-number").allTextContents();
  expect(new Set(nums).size).toBe(3);
});

test("QA #15 & #18: navigating iframe clears stale layout measure; Enter on focused Save button submits editor", async ({
  page,
}) => {
  await page.goto("/");
  const candA = page.getByRole("article", { name: /^候補 A/ });

  // Measure an element on Candidate A
  await page.getByRole("button", { name: "要素を調べるツール" }).click();
  await candA.locator(".overlay").click({ position: { x: 100, y: 100 } });
  await expect(page.getByRole("button", { name: "この要素に注釈" })).toBeVisible();

  // Navigate the iframe URL -> stale measure must clear
  await candA.locator("iframe").evaluate((el) => {
    const win = (el as HTMLIFrameElement).contentWindow!;
    win.history.pushState({}, "", "/counter/?navigated=1");
  });
  await expect(page.getByRole("button", { name: "この要素に注釈" })).toHaveCount(0);

  // QA #18: Enter while focus is on "保存" submits the editor instead of bouncing focus back to textarea
  await page.getByRole("tab", { name: /注釈/ }).click();
  await page.getByRole("button", { name: "コメントツール" }).click();
  await candA.locator(".overlay").click({ position: { x: 90, y: 90 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Enter送信テスト");
  const saveBtn = page.getByRole("button", { name: "保存", exact: true });
  await saveBtn.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".note-card")).toContainText("Enter送信テスト");
});

test("QA #8, #19, #21: relative route resolution, done-only export prompt wording, and snapshot replay steps in .spec.ts", async ({
  page,
}) => {
  await page.route("**/api/pw/snapshot", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id: "steps-snap",
          url: String(body.url || "http://127.0.0.1:5175/counter/"),
          title: "Stopwatch",
          width: 1280,
          height: 720,
          colorScheme: "light",
          scroll: { x: 0, y: 0 },
          steps: body.steps,
          capturedAt: new Date().toISOString(),
          imageUrl: TINY_PNG_SVG,
          domMapUrl: "/api/pw/snapshots/steps/dom-map.json",
          diagnosticsUrl: "/api/pw/snapshots/steps/diagnostics.json",
          diagnosticsCount: 0,
          errorCount: 0,
        },
        diagnostics: [],
        links: [],
        stepErrors: [],
      }),
    });
  });

  // QA #19: Relative base URL "/counter/" + "?tab=settings" resolves to "/counter/?tab=settings"
  await page.goto("/?workspaces&new=1");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel(/複数ルート/).fill("?tab=settings");
  await expect(page.locator(".bulk-route-pills")).toContainText("/counter/?tab=settings");

  // QA #8: Snapshot with replay steps exports those steps in generated .spec.ts
  await page.goto("/");
  await page.getByRole("button", { name: "候補を追加" }).click();
  await page.getByLabel("候補名").fill("ストップウォッチ");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel(/静止画＋DOM 解析として取り込む/).check();
  await page.locator("details.pw-advanced summary").click();
  await page.getByLabel(/撮影前ステップ/).fill("click #stopwatch-tab");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  const snapCard = page.getByRole("article", { name: /候補 E ストップウォッチ/ });
  await expect(snapCard).toBeVisible();

  await page.getByRole("button", { name: "コメントツール" }).click();
  await snapCard.locator(".overlay").click({ position: { x: 80, y: 80 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("計測を開始ボタン確認");
  await page.getByRole("button", { name: "保存", exact: true }).click();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".note-row").first().getByRole("button", { name: ".spec.ts" }).click(),
  ]);
  const stream = await download.createReadStream();
  let specText = "";
  for await (const chunk of stream!) specText += String(chunk);
  expect(specText).toContain('page.locator("#stopwatch-tab").first().click()');

  // QA #21: Marking the note done and exporting "完了のみ" uses completion-record wording
  await page.getByRole("button", { name: "カンバン" }).click();
  await page.getByLabel("注釈 #1 の状態").selectOption("done");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await page.getByLabel("含めるフィードバック").selectOption("done");
  const donePrompt = await page.getByLabel("Agent へのプロンプト").inputValue();
  expect(donePrompt).toContain("対応完了済みのフィードバック記録");
  expect(donePrompt).not.toContain("未完了のフィードバックに沿ってソースコードを修正してください");
});

test("QA #9, #17, #20: NewWorkspace warns on step errors; sent-only workspace is not Agent active; global done link opens target candidate with done filter", async ({
  page,
}) => {
  await page.route("**/api/pw/snapshot", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id: "ws-step-err",
          url: "http://127.0.0.1:5175/counter/",
          title: "Err",
          width: 1280,
          height: 800,
          colorScheme: "light",
          scroll: { x: 0, y: 0 },
          capturedAt: new Date().toISOString(),
          imageUrl: TINY_PNG_SVG,
          domMapUrl: "/api/pw/snapshots/err/dom-map.json",
          diagnosticsUrl: "/api/pw/snapshots/err/diagnostics.json",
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

  // QA #9: New Workspace with failing step shows warning and stays on create page
  await page.goto("/?workspaces&new=1");
  await page.getByLabel("名前").fill("失敗テストWS");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel("取り込み方法").selectOption("snapshot");
  await page.locator("details.pw-advanced summary").click();
  await page.getByLabel(/撮影前ステップ/).fill("click #checkout");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await expect(page.locator(".pw-step-warning")).toBeVisible();
  await expect(page.locator(".pw-step-warning")).toContainText("#checkout");
  await expect(page).toHaveURL(/new=1/);

  // QA #17 & #20: Seed a sent-only workspace and a multi-variant workspace with a done note on Candidate C
  await page.evaluate(() => {
    localStorage.setItem(
      "scope.workspaces.v1",
      JSON.stringify([
        {
          id: "ws-sent-only",
          name: "コピー済みボード",
          url: "/counter/",
          description: "",
          genre: "QA",
          createdAt: "2026-11-30T01:00:00Z",
        },
        {
          id: "ws-done-c",
          name: "完了リンクボード",
          url: "/counter/",
          routes: [
            { name: "案A", url: "/counter/?v=a" },
            { name: "案B", url: "/counter/?v=b" },
            { name: "案C", url: "/counter/?v=c" },
          ],
          description: "",
          genre: "QA",
          createdAt: "2026-11-30T01:01:00Z",
        },
      ]),
    );
    const base = {
      kind: "comment",
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.2, y: 0.2 },
      color: "#7652df",
    };
    localStorage.setItem(
      "scope.workspace.board.v1.ws-sent-only",
      JSON.stringify({
        variants: [{ id: "a", name: "コピー済みボード", url: "/counter/" }],
        preferred: null,
        marks: [
          { ...base, id: "m-sent", num: 1, variant: "a", body: "コピー済み", status: "sent" },
        ],
      }),
    );
    localStorage.setItem(
      "scope.workspace.board.v1.ws-done-c",
      JSON.stringify({
        variants: [
          { id: "r1", name: "案A", url: "/counter/?v=a" },
          { id: "r2", name: "案B", url: "/counter/?v=b" },
          { id: "r3", name: "案C", url: "/counter/?v=c" },
        ],
        preferred: null,
        marks: [
          {
            ...base,
            id: "m-done-c",
            num: 1,
            variant: "r3",
            body: "Cの完了済みメモ",
            status: "done",
            resolution: { body: "修正完了", at: "2026-11-30T01:05:00Z" },
          },
        ],
      }),
    );
  });

  await page.goto("/?workspaces&genre=QA&layout=kanban");
  await expect(page.locator('[data-kanban-col="agent"]')).toHaveCount(0);
  const sentCard = page.locator('[data-workspace-card="ws-sent-only"]');
  await expect(sentCard).toContainText("出力済み 1");
  await expect(sentCard).not.toContainText("対応中 1");

  // QA #20: Clicking the done note in Global Feedback Kanban opens the workspace with done filter & Candidate C selected
  await page.goto("/?workspaces&feedback=1");
  await page
    .locator(".global-note-card", { hasText: "Cの完了済みメモ" })
    .locator(".global-ws-link")
    .click();
  await expect(page.getByLabel("フィードバックの表示")).toHaveValue("done");
  await expect(page.locator(".note-card", { hasText: "Cの完了済みメモ" })).toBeVisible();
  await expect(page.getByRole("article", { name: /^候補 C/ })).toHaveClass(/is-selected/);
});

test("QA mobile: candidate menu button and opened popup menu stay comfortably tappable at 390x844", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();

  const menuBtn = page.getByRole("button", { name: "候補 A のメニュー" });
  const btnBox = (await menuBtn.boundingBox())!;
  expect(btnBox.width).toBeGreaterThanOrEqual(20);
  expect(btnBox.height).toBeGreaterThanOrEqual(20);

  await menuBtn.click();
  const editItem = page.locator(".popup-menu").getByRole("button", { name: "候補を編集" });
  await expect(editItem).toBeVisible();
  const itemBox = (await editItem.boundingBox())!;
  expect(itemBox.height).toBeGreaterThanOrEqual(28);
  expect(itemBox.x).toBeGreaterThanOrEqual(0);
  expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(390);
});
