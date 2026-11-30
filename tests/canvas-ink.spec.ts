import { expect, test } from "@playwright/test";

for (const path of ["/", "/?review=scope"]) {
  test(
    "drawing tool drag in blank canvas margin outside cards does nothing (no stray shape or accidental pan); select tool still pans at " +
      path,
    async ({ page }) => {
      await page.goto(path);
      await page.getByRole("button", { name: "キャンバス", exact: true }).click();
      const stage = page.locator(".infinite-stage"),
        ink = stage.locator(".canvas-marks");
      const box = (await stage.boundingBox())!;
      const grid = stage.locator(".board-grid"),
        matrix = () => grid.evaluate((el) => getComputedStyle(el).transform);
      const original = await matrix();

      // With a drawing tool selected, dragging in blank canvas margin outside cards does nothing.
      await page.getByRole("button", { name: "四角形ツール" }).click();
      await page.mouse.move(box.x + 12, box.y + 50);
      await page.mouse.down();
      await page.mouse.move(box.x + 97, box.y + 110, { steps: 8 });
      await expect(ink.locator(".shape")).toHaveCount(0);
      await page.mouse.up();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".note-card")).toHaveCount(0);
      expect(await matrix()).toBe(original);

      // Switching to the select tool still pans the canvas when dragging blank background.
      await page.getByRole("button", { name: "選択ツール" }).click();
      await page.mouse.move(box.x + 12, box.y + 50);
      await page.mouse.down();
      await page.mouse.move(box.x + 97, box.y + 110, { steps: 8 });
      await page.mouse.up();
      expect(await matrix()).not.toBe(original);
    },
  );
}

test("ellipse, arrow and comment tools do not draw in blank canvas space and stay inside candidate previews", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const stage = page.locator(".infinite-stage"),
    b = (await stage.boundingBox())!;

  for (const name of ["楕円", "矢印", "コメント"]) {
    await page.getByRole("button", { name: name + "ツール" }).click();
    await page.mouse.move(b.x + 8, b.y + 28);
    await page.mouse.down();
    if (name === "楕円" || name === "矢印") await page.mouse.move(b.x + 85, b.y + 75, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".note-card")).toHaveCount(0);
  }

  // Drawing inside a candidate card still works normally in canvas view.
  const overlay = page.locator(".overlay").first();
  const ovBox = (await overlay.boundingBox())!;
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await page.mouse.move(ovBox.x + ovBox.width * 0.2, ovBox.y + ovBox.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(ovBox.x + ovBox.width * 0.65, ovBox.y + ovBox.height * 0.65, { steps: 6 });
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "フィードバック" }).fill("カード内の枠");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
});
