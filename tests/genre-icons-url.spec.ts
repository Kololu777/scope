import { expect, test } from "@playwright/test";

test("square genre tiles accept user, agent and project icons, persist and reset per genre", async ({
  page,
}) => {
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({ json: { genreIcons: { "Scope 開発": { text: "S", color: "#306290" } } } }),
  );
  await page.goto("/?workspaces");
  const genre = "Scope 開発",
    selector = page.getByRole("link", { name: genre + " の新着", exact: true });
  const tile = selector.locator(".genre-avatar");
  await expect(tile).toHaveText("S");
  const box = (await tile.boundingBox())!;
  expect(box.width).toBe(box.height);
  expect(await tile.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))).toBeLessThan(
    box.width / 4,
  );
  const edit = page.getByRole("button", { name: genre + " のアイコンを編集", exact: true });
  const dialog = page.getByRole("dialog", { name: "ジャンルアイコンを編集" });
  await edit.click();
  await dialog.getByRole("textbox", { name: "文字・絵文字" }).fill("🎧");
  await dialog.getByRole("button", { name: "背景色 #236f61" }).click();
  await expect(dialog.locator(".icon-preview")).toContainText("🎧");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.reload();
  await expect(tile).toHaveText("🎧");
  await selector.click();
  await expect(page.locator(".entry-genre-icon")).toHaveCount(3);
  await edit.click();
  await dialog.getByRole("button", { name: "Agent 用 JSON" }).click();
  const definition = dialog.getByRole("textbox", { name: /アイコン定義/ });
  await definition.fill("{");
  await expect(dialog.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await definition.fill('{"text":"UI","color":"#edc776"}');
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(tile).toHaveText("UI");
  await edit.click();
  await dialog.getByRole("textbox", { name: "文字・絵文字" }).fill("変更");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(tile).toHaveText("UI");
  await edit.click();
  await dialog.getByRole("button", { name: "画像", exact: true }).click();
  const image = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 500;
    c.height = 240;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#e00000";
    ctx.fillRect(0, 0, 500, 240);
    ctx.fillStyle = "#09d924";
    ctx.fillRect(130, 0, 240, 240);
    return c.toDataURL("image/png").split(",")[1];
  });
  await dialog.getByLabel(/アイコン画像/).setInputFiles({
    name: "agent.png",
    mimeType: "image/png",
    buffer: Buffer.from(image, "base64"),
  });
  await expect(dialog.locator(".icon-preview img")).toHaveAttribute("src", /^data:image\//);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.reload();
  await expect
    .poll(() =>
      tile.locator("img").evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]),
    )
    .toEqual([192, 192]);
  const rgb = await tile.locator("img").evaluate((el: HTMLImageElement) => {
    const c = document.createElement("canvas"),
      ctx = c.getContext("2d")!;
    ctx.drawImage(el, 0, 0);
    return [...ctx.getImageData(2, 2, 1, 1).data];
  });
  expect(rgb[1]).toBeGreaterThan(rgb[0] + 100);
  await edit.click();
  await dialog.getByRole("button", { name: "既定に戻す" }).click();
  await expect(tile).toHaveText("S");
  await expect(
    page
      .getByRole("link", { name: "プロジェクト の新着", exact: true })
      .locator(".genre-avatar img"),
  ).toBeVisible();
});

test("candidate header follows the reviewed page URL across navigation in interaction mode", async ({
  page,
  baseURL,
}) => {
  await page.goto("/?review=scope");
  const address = page.locator(".candidate-url").first();
  await expect(address).toHaveText(baseURL + "/?workspaces");
  await expect(address).toHaveAttribute("target", "_blank");
  await page.getByRole("switch", { name: "注釈モード" }).click();
  const inner = page.frameLocator('iframe[title="A · Scope プレビュー"]');
  await inner.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await expect(address).toHaveText(baseURL + "/");
  await inner.getByRole("link", { name: "ワークスペース一覧" }).click();
  await expect(address).toHaveText(baseURL + "/?workspaces");
  await inner.locator(".genre-strip a").nth(1).click();
  const live = page.frames().find((f) => f.parentFrame() === page.mainFrame())!;
  await expect(address).toHaveAttribute("href", live.url());
  await live.evaluate(() => history.pushState({}, "", "?workspaces&layout=timeline#recent"));
  await expect(address).toHaveText(baseURL + "/?workspaces&layout=timeline#recent");
  await expect(address).toHaveAttribute("title", baseURL + "/?workspaces&layout=timeline#recent");
});
