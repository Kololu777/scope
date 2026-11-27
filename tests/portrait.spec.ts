import { expect, test } from "@playwright/test";

test("portrait presets reflow live pages, fit the grid and export annotated portrait content", async ({
  page,
}, info) => {
  await page.goto("/");
  const picker = page.getByLabel("プレビュー幅・高さ");
  const frame = page.frameLocator("iframe").first();
  const stage = page.locator(".board-stage"),
    tiles = stage.locator(".tile");
  await picker.selectOption("390x844");
  await expect
    .poll(() =>
      frame.locator("body").evaluate((el) => {
        const win = el.ownerDocument.defaultView!;
        return [win.innerWidth, win.innerHeight, win.matchMedia("(orientation: portrait)").matches];
      }),
    )
    .toEqual([390, 844, true]);
  const bounds = (await stage.boundingBox())!;
  for (let i = 0; i < 4; i++) {
    const tile = (await tiles.nth(i).boundingBox())!;
    expect(tile.y).toBeCloseTo((await tiles.first().boundingBox())!.y, 0);
    expect(tile.y + tile.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
    expect(tile.x + tile.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  }
  await page.screenshot({ path: info.outputPath("portrait-grid.png") });
  await page.getByRole("switch").click();
  await frame.getByRole("button", { name: "1 増やす" }).click();
  await page.getByRole("button", { name: "単体", exact: true }).click();
  await page.getByRole("button", { name: "四角形ツール" }).click();
  const box = (await stage.locator(".tile .preview-window").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.7, { steps: 5 });
  await page.mouse.up();
  const dimensions = page.locator(".rect-heading code");
  const measured = (await dimensions.textContent())!.match(/\d+/g)!.map(Number);
  expect(Math.abs(measured[0] - 195)).toBeLessThanOrEqual(2);
  expect(Math.abs(measured[1] - 422)).toBeLessThanOrEqual(2);
  await page.getByRole("textbox", { name: "フィードバック" }).fill("縦画面の中央");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await page.getByLabel("出力する候補").selectOption("one");
  const preview = page.locator(".export-preview");
  await expect
    .poll(() => preview.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]))
    .toEqual([426, 932]);
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /ビューポート: 390 × 844 CSS px[\s\S]*縦画面の中央/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "幅と高さを入れ替え" }).click();
  await expect
    .poll(() =>
      frame
        .locator("body")
        .evaluate((el) => [
          el.ownerDocument.defaultView!.innerWidth,
          el.ownerDocument.defaultView!.innerHeight,
        ]),
    )
    .toEqual([844, 390]);
  await expect(frame.locator("output")).toHaveText("1");
  await picker.selectOption("1080x1920");
  await page.reload();
  await expect(picker).toHaveValue("1080x1920");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const canvasBox = (await page.locator(".preview-window").first().boundingBox())!;
  expect(canvasBox.width / canvasBox.height).toBeCloseTo(1080 / 1920, 2);
});

test("custom height works independently of width, including legacy notes and narrow screens", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const variants = ["a", "b", "c", "d"].map((id) => ({ id, name: "Tally", url: "/counter/" }));
    const key =
      "scope.board.v1." + JSON.stringify(["Tally", { width: 1920, height: 1080 }, variants]);
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          variants,
          preferred: null,
          previewWidth: 1920,
          marks: [
            {
              id: "legacy",
              variant: "a",
              num: 1,
              kind: "rectangle",
              body: "古い矩形",
              color: "#7652df",
              start: { x: 0.1, y: 0.1 },
              end: { x: 0.6, y: 0.6 },
            },
          ],
        }),
      );
  });
  await page.goto("/");
  const picker = page.getByLabel("プレビュー幅・高さ");
  await expect(picker).toHaveValue("1920");
  await picker.selectOption("custom");
  const dialog = page.getByRole("dialog", { name: "プレビューサイズを指定" });
  await dialog.getByLabel("高さ（px）").fill("9000");
  await dialog.getByRole("button", { name: "適用" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("高さ（px）").fill("2560");
  await dialog.getByRole("button", { name: "適用" }).click();
  const iframe = page.frameLocator("iframe").first();
  await expect
    .poll(() =>
      iframe
        .locator("body")
        .evaluate((el) => [
          el.ownerDocument.defaultView!.innerWidth,
          el.ownerDocument.defaultView!.innerHeight,
        ]),
    )
    .toEqual([1920, 2560]);
  await page.getByRole("button", { name: /古い矩形/ }).click();
  await expect(page.locator(".rect-heading code")).toHaveText("960 × 540 px");
  await page.keyboard.press("Escape");
  await picker.selectOption("820x1180");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(picker).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await picker.selectOption("auto");
  await expect
    .poll(() => iframe.locator("body").evaluate((el) => el.ownerDocument.defaultView!.innerHeight))
    .toBe(1080);
});
