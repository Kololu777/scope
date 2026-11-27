import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function drag(page: Page, target: Locator, from: [number, number], to: [number, number]) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

test("the canvas opens filling its frame, keeps view controls together and toggles annotation with two right clicks", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".candidate")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "グリッド" })).toHaveCount(0);
  const stage = (await page.locator(".infinite-stage").boundingBox())!;
  const edges = () =>
    page.locator(".tile").evaluateAll((els) => {
      const r = els.map((el) => el.getBoundingClientRect());
      return {
        top: Math.min(...r.map((t) => t.top)),
        bottom: Math.max(...r.map((t) => t.bottom)),
        left: Math.min(...r.map((t) => t.left)),
        right: Math.max(...r.map((t) => t.right)),
      };
    });
  // The first view reaches the frame on its tighter axis, with only a small even margin.
  await expect
    .poll(async () => {
      const e = await edges();
      return Math.max((e.bottom - e.top) / stage.height, (e.right - e.left) / stage.width);
    })
    .toBeGreaterThan(0.95);
  const fitted = await edges();
  expect(fitted.top).toBeGreaterThanOrEqual(stage.y);
  expect(fitted.bottom).toBeLessThanOrEqual(stage.y + stage.height);
  expect(fitted.left).toBeGreaterThanOrEqual(stage.x);
  expect(fitted.right).toBeLessThanOrEqual(stage.x + stage.width);
  // The zoom control sits in the dock row and covers no part of the board.
  const nav = (await page.getByRole("group", { name: "キャンバス操作" }).boundingBox())!;
  expect(nav.y).toBeGreaterThanOrEqual(stage.y + stage.height);

  const toggle = page.getByRole("switch", { name: "注釈モード" });
  const overlay = page.locator(".overlay").first();
  await overlay.click({ button: "right", position: { x: 60, y: 60 } });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(650);
  await overlay.click({ button: "right", position: { x: 60, y: 60 } });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await overlay.click({ button: "right", position: { x: 60, y: 60 } });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  // Live previews own their pointer input, so the way back uses the board's own surface.
  const head = page.locator(".candidate-head").first();
  await head.click({ button: "right", position: { x: 200, y: 10 } });
  await head.click({ button: "right", position: { x: 200, y: 10 } });
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  const controls = await page
    .locator(".canvas-controls > *:not(.mode-switch)")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  expect(controls.length).toBeGreaterThan(3);
  for (let i = 1; i < controls.length; i++)
    expect(controls[i].left - controls[i - 1].right).toBeLessThanOrEqual(12);
});

test("one comment combines several figures while keeping the editor open, edits them separately and exports every position", async ({
  page,
}) => {
  await page.goto("/");
  const candidate = page.getByRole("article", { name: /^候補 A/ });
  const overlay = candidate.locator(".overlay");
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await drag(page, overlay, [0.1, 0.15], [0.28, 0.35]);
  const editor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor).toBeVisible();
  // Same shape stays armed by default so 2nd/3rd separate rectangles can be drawn back-to-back.
  await expect(editor.getByRole("button", { name: "四角形を追加" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const note = page.getByRole("textbox", { name: "フィードバック", exact: true });
  await note.fill("これをここに移動");

  // Draw a 2nd separate rectangle without closing the editor or switching tools.
  await drag(page, overlay, [0.6, 0.55], [0.85, 0.85]);
  await expect(editor).toBeVisible();
  await expect(note).toHaveValue("これをここに移動");
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2"]);

  // Switch to arrow inside the open editor -> editor stays open and next drag adds an arrow.
  await editor.getByRole("button", { name: "矢印を追加" }).click();
  await expect(editor).toBeVisible();
  await expect(page.getByRole("button", { name: "矢印ツール" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await drag(page, overlay, [0.3, 0.3], [0.58, 0.58]);
  await expect(editor).toBeVisible();
  await expect(note).toHaveValue("これをここに移動");
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2", "1-3"]);
  await editor.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.locator(".note-card")).toHaveCount(1);
  await expect(page.locator(".note-card")).toContainText("+2 図形");
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(2);
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(1);
  await expect(candidate.locator(".part-pin")).toHaveText(["1-2", "1-3"]);

  // A figure moves alone. The number pin moves the whole annotation.
  const first = candidate.locator('.shape[data-part="0"]'),
    second = candidate.locator('.shape[data-part="1"]');
  const a0 = (await first.boundingBox())!,
    b0 = (await second.boundingBox())!;
  await drag(page, second, [0.5, 0.5], [0.5 + 20 / b0.width, 0.5]);
  expect((await second.boundingBox())!.x - b0.x).toBeCloseTo(20, 0);
  expect((await first.boundingBox())!.x).toBeCloseTo(a0.x, 0);
  await page.keyboard.press("Escape");
  const pin = candidate.locator(".mark-pin:not(.part-pin)");
  const p0 = (await pin.boundingBox())!;
  await page.mouse.move(p0.x + p0.width / 2, p0.y + p0.height / 2);
  await page.mouse.down();
  await page.mouse.move(p0.x + p0.width / 2, p0.y + p0.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  expect((await first.boundingBox())!.y - a0.y).toBeCloseTo(30, 0);
  expect((await second.boundingBox())!.y - b0.y).toBeCloseTo(30, 0);

  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /#1 \[四角形\] これをここに移動[\s\S]*同じ注釈の追加図形[\s\S]*1-2 \[四角形\][\s\S]*1-3 \[矢印\] \(\d+, \d+\) → \(\d+, \d+\)/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  await page.reload();
  await expect(candidate.locator(".part-pin")).toHaveText(["1-2", "1-3"]);
  await page
    .locator(".notes-list")
    .getByRole("button", { name: /これをここに移動/ })
    .click();
  await editor.getByRole("button", { name: "図形 1-3 を削除" }).click();
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(0);
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(2);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(1);
});

test("canvas annotations take extra figures in canvas units without closing the editor", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const stage = page.locator(".infinite-stage"),
    ink = stage.locator(".canvas-marks");
  const box = (await stage.boundingBox())!;
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await page.mouse.move(box.x + 12, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 120, { steps: 6 });
  await page.mouse.up();
  const editor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor).toBeVisible();
  await page.getByRole("textbox", { name: "フィードバック" }).fill("余白の三か所");
  // Draw 2nd and 3rd rectangles directly while the editor stays open!
  await page.mouse.move(box.x + 12, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 260, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(box.x + 12, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 350, { steps: 6 });
  await page.mouse.up();
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2", "1-3"]);
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(ink.locator(".shape.rectangle")).toHaveCount(3);
  const second = ink.locator('.shape[data-part="1"]');
  const placed = (await second.boundingBox())!;
  expect(placed.x).toBeCloseTo(box.x + 12, 0);
  expect(placed.y).toBeCloseTo(box.y + 200, 0);
  expect(placed.width).toBeCloseTo(78, 0);
  await page.getByRole("button", { name: "縮小", exact: true }).click();
  expect((await second.boundingBox())!.width / placed.width).toBeCloseTo(0.8);
});
