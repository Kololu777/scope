import { expect, test } from "@playwright/test";
for (const path of ["/", "/?review=scope"]) {
  test(
    "draw on the infinite canvas background, pan, zoom and export at " + path,
    async ({ page }) => {
      await page.goto(path);
      await page.getByRole("button", { name: "キャンバス", exact: true }).click();
      const stage = page.locator(".infinite-stage"),
        paper = stage.locator(".canvas-paper"),
        ink = stage.locator(".canvas-marks");
      const box = (await stage.boundingBox())!,
        a = { x: box.x + 12, y: box.y + 50 },
        b = { x: a.x + 85, y: a.y + 90 };
      const grid = stage.locator(".board-grid"),
        matrix = () => grid.evaluate((el) => getComputedStyle(el).transform);
      const original = await matrix();
      await page.getByRole("button", { name: "四角形ツール" }).click();
      await expect(paper).toBeVisible();
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await expect(ink.locator(".shape")).toBeVisible();
      await page.mouse.up();
      expect(await matrix()).toBe(original);
      await page.getByRole("textbox", { name: "フィードバック" }).fill("余白に置いた枠");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await expect(page.locator(".note-card")).toContainText("無限キャンバス");
      const rect = ink.locator(".shape.rectangle");
      const before = (await rect.boundingBox())!;
      await page.mouse.move(box.x + 5, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + 55, box.y + 37, { steps: 6 });
      await page.mouse.up();
      const pan = (await rect.boundingBox())!;
      expect(pan.x - before.x).toBeCloseTo(50, 0);
      expect(pan.y - before.y).toBeCloseTo(25, 0);
      await page.getByRole("button", { name: "拡大", exact: true }).click();
      expect((await rect.boundingBox())!.width / before.width).toBeCloseTo(1.25);
      await page.getByRole("button", { name: "全体表示" }).click();
      await page.getByRole("button", { name: "プロンプト出力" }).click();
      await page.getByLabel("出力する候補").selectOption("canvas");
      await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
        /## 無限キャンバス[\s\S]*余白に置いた枠[\s\S]*canvas px/,
      );
      await expect(page.locator("img.export-preview")).toBeVisible();
      await page.getByRole("button", { name: "閉じる", exact: true }).click();
      await page.reload();
      await page.locator(".note-card").click();
      await expect(stage).toBeVisible();
      await expect(rect).toBeVisible();
      await page.getByRole("button", { name: "キャンセル", exact: true }).click();
      await page.getByRole("button", { name: "注釈 #1 を削除" }).click();
      await expect(rect).toHaveCount(0);
      await page.getByRole("button", { name: "元に戻す" }).click();
      await expect(rect).toBeVisible();
    },
  );
}
test("ellipse, arrow, text and comment tools also place notes in free space", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const stage = page.locator(".infinite-stage"),
    b = (await stage.boundingBox())!;
  for (const name of ["楕円", "矢印", "コメント", "テキスト"]) {
    await page.getByRole("button", { name: name + "ツール" }).click();
    await page.mouse.move(b.x + 8, b.y + 28);
    await page.mouse.down();
    if (name === "楕円" || name === "矢印") await page.mouse.move(b.x + 85, b.y + 75, { steps: 4 });
    await page.mouse.up();
    const dialog = page.getByRole("dialog", { name: new RegExp(name + " #") });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter)).toBe(
      "none",
    );
    await expect(stage.locator(".comment-bubble")).toHaveCount(0);
    await dialog.getByRole("textbox", { name: "フィードバック" }).fill(name + "確認");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".note-card").filter({ hasText: name + "確認" })).toContainText(
      "無限キャンバス",
    );
  }
});
