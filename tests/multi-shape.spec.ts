import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function drag(page: Page, target: Locator, from: [number, number], to: [number, number]) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

test("undoing a connector between existing rectangles keeps both rectangles", async ({ page }) => {
  await page.goto("/");
  const candidate = page.getByRole("article", { name: /^候補 A/ });
  const overlay = candidate.locator(".overlay");
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await drag(page, overlay, [0.1, 0.15], [0.28, 0.35]);
  await drag(page, overlay, [0.6, 0.55], [0.85, 0.85]);
  await page.getByRole("button", { name: "矢印を追加" }).click();
  await drag(page, overlay, [0.2, 0.25], [0.7, 0.65]);
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(0);
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(2);
});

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
  // The zoom control sits in the top-right controls bar right beside the annotation switch.
  const nav = (await page.getByRole("group", { name: "キャンバス操作" }).boundingBox())!;
  const toggleBox = (await page.getByRole("switch", { name: "注釈モード" }).boundingBox())!;
  expect(nav.y + nav.height).toBeLessThanOrEqual(stage.y + 4);
  expect(Math.abs(toggleBox.x - (nav.x + nav.width))).toBeLessThanOrEqual(16);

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
    .locator(".canvas-controls > *:not(.mode-switch):not(.canvas-nav-slot)")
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

test("canvas view keeps multi-figure annotations inside candidate cards and scales with zoom", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const candidate = page.getByRole("article", { name: /^候補 A/ });
  const overlay = candidate.locator(".overlay");
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await drag(page, overlay, [0.1, 0.15], [0.42, 0.4]);
  const editor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor).toBeVisible();
  await page.getByRole("textbox", { name: "フィードバック" }).fill("カード内の二か所");
  await drag(page, overlay, [0.52, 0.5], [0.85, 0.8]);
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2"]);
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(2);
  const second = candidate.locator('.shape[data-part="1"]');
  const placed = (await second.boundingBox())!;
  await page.getByRole("button", { name: "縮小", exact: true }).click();
  expect((await second.boundingBox())!.width / placed.width).toBeCloseTo(0.8);
});

test("pull-then-box (Mode C) pulls a connector from anywhere on a box, draws a variable-size 2nd box, tracks box moves, and exports cleanly", async ({
  page,
}) => {
  await page.goto("/");
  const candidate = page.getByRole("article", { name: /^候補 A/ });
  const overlay = candidate.locator(".overlay");
  await page.getByRole("button", { name: "四角形ツール" }).click();

  // 1. Draw box 1 -> editor appears cleanly without stealing textarea focus so shortcuts & drawing flow smoothly
  await drag(page, overlay, [0.08, 0.58], [0.3, 0.82]);
  const editor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor).toBeVisible();
  await expect(editor.locator(".rect-draw-hint")).toContainText("少し外");
  // Always-visible 4-side + anchors appear immediately around the edited box before hovering
  await expect(candidate.locator(".outer-connect-anchor")).toHaveCount(4);
  const noteInput = page.getByRole("textbox", { name: "フィードバック", exact: true });
  await expect(noteInput).not.toBeFocused();
  const shape1Box = (await candidate.locator('.shape[data-part="0"]').boundingBox())!;

  // 1b. Resize box 1 directly via its corner handle while the editor stays open!
  const seHandle = (await candidate
    .locator('.shape[data-part="0"] [data-handle="se"]')
    .boundingBox())!;
  await page.mouse.move(seHandle.x + seHandle.width / 2, seHandle.y + seHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    seHandle.x + seHandle.width / 2 + 24,
    seHandle.y + seHandle.height / 2 + 16,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect(editor).toBeVisible();
  const resized1 = (await candidate.locator('.shape[data-part="0"]').boundingBox())!;
  expect(resized1.width).toBeGreaterThan(shape1Box.width + 16);

  // 1c. Drag interior of box 1 -> moves box 1 cleanly (no accidental connector!)
  await page.mouse.move(resized1.x + resized1.width * 0.5, resized1.y + resized1.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(
    resized1.x + resized1.width * 0.5 + 14,
    resized1.y + resized1.height * 0.5,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect(candidate.locator(".connect-tip-hint")).toHaveCount(0);
  const moved1 = (await candidate.locator('.shape[data-part="0"]').boundingBox())!;
  expect(moved1.x).toBeGreaterThan(resized1.x + 8);

  // 2. FigJam/Miro outer offset ring: hover ~12px outside right edge -> right anchor morphs into active ● dot, drag pulls connector!
  const ovBox = (await overlay.boundingBox())!;
  const outerX = moved1.x + moved1.width + 12;
  const outerY = moved1.y + moved1.height * 0.5;
  await page.mouse.move(outerX, outerY);
  await expect(candidate.locator(".outer-connect-dot")).toBeVisible();
  await expect(candidate.locator(".outer-connect-anchor")).toHaveCount(3);
  await page.mouse.down();
  await page.mouse.move(ovBox.x + ovBox.width * 0.65, ovBox.y + ovBox.height * 0.25, { steps: 6 });
  await page.mouse.up();
  await expect(editor).toBeHidden();
  await expect(candidate.locator(".connect-tip-hint")).toBeVisible();
  await expect(candidate.locator(".connect-tip-hint")).toContainText("右クリックで同サイズ");

  // 3. Draw a custom-sized 2nd box at the destination -> box 1-2 + linked connector arrow, editor reappears!
  await drag(page, overlay, [0.58, 0.14], [0.92, 0.36]);
  await expect(candidate.locator(".connect-tip-hint")).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2"]);
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(2);
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(1);
  await expect(candidate.locator(".part-pin")).toHaveText(["1-2"]);

  // 3b. Resize box 1-2 via its corner handle while still editing -> editor hides during drag and arrow updates live
  const arrowBeforeResize = Number(
    await candidate.locator(".arrow-layer line").first().getAttribute("x2"),
  );
  const se2 = (await candidate.locator('.shape[data-part="1"] [data-handle="sw"]').boundingBox())!;
  await page.mouse.move(se2.x + se2.width / 2, se2.y + se2.height / 2);
  await page.mouse.down();
  await page.mouse.move(se2.x + se2.width / 2 - 26, se2.y + se2.height / 2, { steps: 6 });
  await expect(editor).toBeHidden();
  await page.mouse.up();
  await expect(editor).toBeVisible();
  const arrowAfterResize = Number(
    await candidate.locator(".arrow-layer line").first().getAttribute("x2"),
  );
  expect(arrowAfterResize).toBeLessThan(arrowBeforeResize - 15);

  // 4. Excalidraw Arrow mode via keyboard 'A' (works immediately because textarea didn't steal focus!)
  // Corner handles hide and dragging anywhere inside box 1-2 pulls a connector -> right-click places same-size 3rd box
  await page.keyboard.press("a");
  await expect(candidate.locator("[data-handle]")).toHaveCount(0);
  await drag(page, overlay, [0.75, 0.25], [0.75, 0.68]);
  await expect(editor).toBeHidden();
  await expect(candidate.locator(".connect-tip-hint")).toBeVisible();
  await page.mouse.click(ovBox.x + ovBox.width * 0.75, ovBox.y + ovBox.height * 0.68, {
    button: "right",
  });
  await expect(candidate.locator(".connect-tip-hint")).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2", "1-3"]);
  await expect(candidate.locator(".shape.rectangle")).toHaveCount(3);
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(2);

  // Remove 1-3 via chip -> its attached connector is removed cleanly too
  await editor.getByRole("button", { name: "図形 1-3 を削除" }).click();
  await expect(editor.locator(".shape-chip")).toHaveText(["1", "1-2"]);
  await expect(candidate.locator(".arrow-layer line")).toHaveCount(1);

  // 4b. Press Enter to transition into comment input smoothly
  await page.keyboard.press("Enter");
  await expect(noteInput).toBeFocused();
  await noteInput.fill("右上に広げて移動");
  await editor.getByRole("button", { name: "保存", exact: true }).click();

  // 5. Moving box 1-2 in select mode keeps the linked arrow endpoint attached
  const arrowLine = candidate.locator(".arrow-layer line").first();
  const beforeX2 = Number(await arrowLine.getAttribute("x2"));
  const secondBox = candidate.locator('.shape[data-part="1"]');
  const b2 = (await secondBox.boundingBox())!;
  await drag(page, secondBox, [0.5, 0.5], [0.5 - 40 / b2.width, 0.5]);
  const afterX2 = Number(await arrowLine.getAttribute("x2"));
  expect(afterX2).toBeLessThan(beforeX2 - 20);

  // 6. Export prompt lists the linked connector clearly as "1 → 1-2 [接続矢印]"
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /#1 \[四角形\] 右上に広げて移動[\s\S]*1-2 \[四角形\][\s\S]*1 → 1-2 \[接続矢印\]/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
});

test("rectangle comment editor stays beside the latest rectangle across multiple shapes without jumping to bar", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  await page.getByRole("button", { name: "四角形ツール" }).click();
  const overlay = page.locator(".overlay").first();
  // Box 1 at bottom-left
  await drag(page, overlay, [0.06, 0.62], [0.24, 0.82]);
  const editor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-layout", "edge");
  const shape1 = (await page.locator(".shape.rectangle").first().boundingBox())!;
  const editor1 = (await editor.boundingBox())!;
  const inspectorBox = (await page.locator(".inspector").boundingBox())!;
  expect(Math.abs(editor1.x - (shape1.x + shape1.width))).toBeLessThan(24);
  expect(editor1.x + editor1.width).toBeLessThanOrEqual(inspectorBox.x);

  // Pull connector from the outer offset ring (~12px above top edge of box 1) to top-right
  const ovBox = (await overlay.boundingBox())!;
  await page.mouse.move(shape1.x + shape1.width * 0.7, shape1.y - 12);
  await page.mouse.down();
  await page.mouse.move(ovBox.x + ovBox.width * 0.7, ovBox.y + ovBox.height * 0.22, { steps: 6 });
  await page.mouse.up();
  await expect(editor).toBeHidden();
  await drag(page, overlay, [0.64, 0.14], [0.84, 0.34]);
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-layout", "edge");
  const shape2 = (await page.locator('.shape[data-part="1"]').boundingBox())!;
  const editor2 = (await editor.boundingBox())!;
  // Editor sits neatly beside box 2 (left or right) instead of jumping to bottom bar
  const besideLeft = Math.abs(editor2.x + editor2.width - shape2.x) < 24;
  const besideRight = Math.abs(editor2.x - (shape2.x + shape2.width)) < 24;
  expect(besideLeft || besideRight).toBe(true);

  // Resize box 2 via its corner handle -> editor stays beside box 2 instead of jumping to dock fallback
  const se2 = (await page.locator('.shape[data-part="1"] [data-handle="se"]').boundingBox())!;
  await page.mouse.move(se2.x + se2.width / 2, se2.y + se2.height / 2);
  await page.mouse.down();
  await page.mouse.move(se2.x + se2.width / 2 + 28, se2.y + se2.height / 2 + 20, { steps: 6 });
  await page.mouse.up();
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-layout", "edge");
  const shape2Resized = (await page.locator('.shape[data-part="1"]').boundingBox())!;
  const editorAfterResize2 = (await editor.boundingBox())!;
  const besideLeft2 =
    Math.abs(editorAfterResize2.x + editorAfterResize2.width - shape2Resized.x) < 24;
  const besideRight2 =
    Math.abs(editorAfterResize2.x - (shape2Resized.x + shape2Resized.width)) < 24;
  expect(besideLeft2 || besideRight2).toBe(true);
  expect(Math.abs(editorAfterResize2.y - shape2Resized.y)).toBeLessThan(24);

  // Resize box 1 via its corner handle -> editor still stays anchored beside box 2 (no dock fallback)
  const se1 = (await page.locator('.shape[data-part="0"] [data-handle="se"]').boundingBox())!;
  await page.mouse.move(se1.x + se1.width / 2, se1.y + se1.height / 2);
  await page.mouse.down();
  await page.mouse.move(se1.x + se1.width / 2 + 20, se1.y + se1.height / 2 + 16, { steps: 6 });
  await page.mouse.up();
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-layout", "edge");
  const editorAfterResize1 = (await editor.boundingBox())!;
  const besideLeft1 =
    Math.abs(editorAfterResize1.x + editorAfterResize1.width - shape2Resized.x) < 24;
  const besideRight1 =
    Math.abs(editorAfterResize1.x - (shape2Resized.x + shape2Resized.width)) < 24;
  expect(besideLeft1 || besideRight1).toBe(true);
  expect(Math.abs(editorAfterResize1.y - shape2Resized.y)).toBeLessThan(24);

  // Move box 2 via interior drag -> editor follows box 2 cleanly
  await page.mouse.move(
    shape2Resized.x + shape2Resized.width * 0.5,
    shape2Resized.y + shape2Resized.height * 0.5,
  );
  await page.mouse.down();
  await page.mouse.move(
    shape2Resized.x + shape2Resized.width * 0.5,
    shape2Resized.y + shape2Resized.height * 0.5 + 80,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect(editor).toBeVisible();
  const shape2Moved = (await page.locator('.shape[data-part="1"]').boundingBox())!;
  const editorAfterMove2 = (await editor.boundingBox())!;
  expect(Math.abs(editorAfterMove2.y - shape2Moved.y)).toBeLessThan(24);
});

test("unified grammar across ellipse, arrow handles, and comment pin callouts (without text tool)", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  await expect(page.getByRole("button", { name: "テキストツール" })).toHaveCount(0);
  const overlay = page.locator(".overlay").first();
  const ovBox = (await overlay.boundingBox())!;

  // 1. Ellipse: outer + dot pulls a connector and right-click places a matching ellipse (not rectangle)
  await page.getByRole("button", { name: "楕円ツール" }).click();
  await drag(page, overlay, [0.1, 0.55], [0.28, 0.78]);
  const ellipseDialog = page.getByRole("dialog", { name: /楕円 #1/ });
  await expect(ellipseDialog).toBeVisible();
  await expect(page.locator(".outer-connect-anchor")).toHaveCount(4);
  await expect(ellipseDialog.getByRole("textbox")).not.toBeFocused();
  // Dragging directly from the always-visible top + anchor pulls a connector immediately
  const topAnchor = (await page
    .locator('.outer-connect-anchor[data-outer-side="top"]')
    .boundingBox())!;
  await page.mouse.move(topAnchor.x + topAnchor.width / 2, topAnchor.y + topAnchor.height / 2);
  await expect(page.locator(".outer-connect-dot")).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(ovBox.x + ovBox.width * 0.62, ovBox.y + ovBox.height * 0.35, { steps: 6 });
  await page.mouse.up();
  await expect(ellipseDialog).toBeHidden();
  await expect(page.locator(".connect-tip-hint")).toContainText("楕円");
  await page.mouse.click(ovBox.x + ovBox.width * 0.62, ovBox.y + ovBox.height * 0.35, {
    button: "right",
  });
  await expect(ellipseDialog).toBeVisible();
  await expect(page.locator(".shape.ellipse")).toHaveCount(2);
  await expect(page.locator(".arrow-layer line")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(ellipseDialog.getByRole("textbox")).toBeFocused();
  await ellipseDialog.getByRole("textbox").fill("楕円同士を接続");
  await ellipseDialog.getByRole("button", { name: "保存", exact: true }).click();

  // 2. Arrow: shows start/end round handles while editing and resizes cleanly via endpoint drag
  await page.getByRole("button", { name: "矢印ツール" }).click();
  await drag(page, overlay, [0.12, 0.2], [0.32, 0.2]);
  const arrowDialog = page.getByRole("dialog", { name: /矢印 #2/ });
  await expect(arrowDialog).toBeVisible();
  const endHandle = (await page.locator('.arrow-handle[data-handle="end"]').boundingBox())!;
  const arrowLine = page.locator(".arrow-layer line").last();
  const beforeX2 = Number(await arrowLine.getAttribute("x2"));
  await page.mouse.move(endHandle.x + endHandle.width / 2, endHandle.y + endHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    endHandle.x + endHandle.width / 2 + 80,
    endHandle.y + endHandle.height / 2,
    {
      steps: 6,
    },
  );
  await expect(arrowDialog).toBeHidden();
  await page.mouse.up();
  await expect(arrowDialog).toBeVisible();
  const afterX2 = Number(await arrowLine.getAttribute("x2"));
  expect(afterX2).toBeGreaterThan(beforeX2 + 40);
  await arrowDialog.getByRole("button", { name: "保存", exact: true }).click();

  // 3. Comment pin (Mode A): auto-focuses immediately AND supports pulling a callout line from its outer ring
  await page.getByRole("button", { name: "コメントツール" }).click();
  await overlay.click({ position: { x: ovBox.width * 0.25, y: ovBox.height * 0.42 } });
  const commentDialog = page.getByRole("dialog", { name: /コメント #3/ });
  await expect(commentDialog).toBeVisible();
  await expect(page.locator(".outer-connect-anchor.is-comment")).toHaveCount(4);
  await expect(commentDialog.getByRole("textbox")).toBeFocused();
  await commentDialog.getByRole("textbox").fill("この位置からここを指す");
  // Dragging directly from the always-visible bottom + anchor on the comment pin pulls a callout line!
  const bottomPinAnchor = (await page
    .locator('.outer-connect-anchor.is-comment[data-outer-side="bottom"]')
    .boundingBox())!;
  await page.mouse.move(
    bottomPinAnchor.x + bottomPinAnchor.width / 2,
    bottomPinAnchor.y + bottomPinAnchor.height / 2,
  );
  await expect(page.locator(".outer-connect-dot")).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(ovBox.x + ovBox.width * 0.52, ovBox.y + ovBox.height * 0.65, { steps: 6 });
  await page.mouse.up();
  await expect(commentDialog).toBeHidden();
  await page.mouse.click(ovBox.x + ovBox.width * 0.52, ovBox.y + ovBox.height * 0.65, {
    button: "right",
  });
  await expect(commentDialog).toBeVisible();
  await expect(commentDialog.locator(".shape-chip")).toHaveText(["3", "3-2"]);
  await commentDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(3);
});

test("single-row header layout, 単体|キャンバス order, no top shortcut button, and double right-click toggle inside live preview", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  // #4 & #8: single topbar without 2nd board-head row or outdated "比較ボード" label; Option B count badge beside project name
  await expect(page.locator(".board-head")).toHaveCount(0);
  const topbar = page.locator("header.topbar");
  await expect(topbar.locator(".brand")).toHaveText("");
  await expect(topbar.getByRole("heading", { name: "比較ボード" })).toHaveCount(0);
  await expect(topbar.locator(".breadcrumb-count")).toHaveText("4");
  await expect(topbar.getByLabel("プレビュー幅・高さ")).toBeVisible();
  await expect(topbar.getByRole("button", { name: "候補を追加" })).toBeVisible();

  // #5: redundant top keyboard shortcut icon button is removed; bottom statusbar button remains
  await expect(topbar.getByRole("button", { name: "キーボードショートカット" })).toHaveCount(0);
  await expect(
    page.locator("footer.statusbar").getByRole("button", { name: /ショートカット/ }),
  ).toBeVisible();

  // #2: layout switch order is 単体 | キャンバス
  await expect(page.locator(".layout-switch button")).toHaveText(["単体", "キャンバス"]);

  // #3: double right-click turns annotation mode OFF on overlay AND back ON directly inside the live preview iframe
  const toggle = page.getByRole("switch", { name: "注釈モード" });
  await expect(toggle).toHaveText("注釈モード");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  const overlay = page.locator(".overlay").first();
  await overlay.click({ button: "right", position: { x: 80, y: 80 } });
  await overlay.click({ button: "right", position: { x: 80, y: 80 } });
  await expect(toggle).toHaveAttribute("aria-checked", "false");

  // Inside the live iframe (same origin counter demo), double right-click returns to annotation mode
  const frameBox = (await page.locator(".preview-window iframe").first().boundingBox())!;
  const px = frameBox.x + frameBox.width * 0.5;
  const py = frameBox.y + frameBox.height * 0.85;
  await page.mouse.click(px, py, { button: "right" });
  await page.mouse.click(px, py, { button: "right" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // Also verify ON -> OFF -> ON at the same spot inside /?review=scope (whose iframe is /?workspaces with data-scope-app)
  await page.goto("/?review=scope");
  await expect(
    page
      .frameLocator(".preview-window iframe")
      .first()
      .getByRole("heading", { name: "ワークスペース", exact: true }),
  ).toBeVisible();
  const scopeToggle = page.getByRole("switch", { name: "注釈モード" });
  await expect(scopeToggle).toHaveAttribute("aria-checked", "true");
  const scopeFrameBox = (await page.locator(".preview-window iframe").first().boundingBox())!;
  const sx = scopeFrameBox.x + scopeFrameBox.width * 0.35;
  const sy = scopeFrameBox.y + scopeFrameBox.height * 0.55;
  await page.mouse.click(sx, sy, { button: "right" });
  await page.mouse.click(sx, sy, { button: "right" });
  await expect(scopeToggle).toHaveAttribute("aria-checked", "false");
  await page.mouse.click(sx, sy, { button: "right" });
  await page.mouse.click(sx, sy, { button: "right" });
  await expect(scopeToggle).toHaveAttribute("aria-checked", "true");
});
