import { expect, test } from "@playwright/test";

test("workspace review is its own card and reopening it reuses a review frame", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  await expect(page.getByRole("link", { name: "一覧をレビュー", exact: true })).toHaveCount(0);
  const open = "ワークスペース一覧 を開く";
  await page.getByRole("link", { name: open, exact: true }).click();
  await expect(page).toHaveURL(/review=gallery/);
  await page.getByRole("switch").click();
  const inner = page.frameLocator('iframe[title="A · ワークスペース一覧 プレビュー"]');
  await inner.getByRole("link", { name: open, exact: true }).click();
  await expect(inner.locator(".breadcrumb strong")).toHaveText("ワークスペース一覧");
  const leaf = inner.frameLocator('iframe[title="A · ワークスペース一覧 プレビュー"]');
  await expect(leaf.getByRole("link", { name: open, exact: true })).toHaveAttribute(
    "target",
    "_parent",
  );
  await leaf.getByRole("link", { name: open, exact: true }).click();
  await expect(leaf.locator(".gallery-grid .workspace-card")).toHaveCount(6);
  const [a, b, c, d] = await leaf.locator(".gallery-grid .feed-entry").evaluateAll((cards) =>
    cards.slice(0, 4).map((card) => {
      const { x, y } = card.getBoundingClientRect();
      return { x, y };
    }),
  );
  expect(b.x).toBeGreaterThan(a.x);
  expect(b.y).toBe(a.y);
  expect(c.x).toBe(a.x);
  expect(c.y).toBeGreaterThan(a.y);
  expect(d).toEqual({ x: b.x, y: c.y });
  expect(page.frames().length).toBe(3);
});

test("genre timelines sort by real activity, classify old workspaces, and survive navigation", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top || localStorage.getItem("scope.workspaces.v1")) return;
    localStorage.setItem(
      "scope.workspaces.v1",
      JSON.stringify([
        { id: "legacy", name: "従来の画面", url: "/counter/", description: "" },
        {
          id: "first",
          name: "最初の記事",
          url: "/counter/",
          description: "",
          genre: "記事",
          createdAt: "2024-01-01T00:00:00Z",
        },
        {
          id: "next",
          name: "次の記事",
          url: "/counter/",
          description: "",
          genre: "記事",
          createdAt: "2025-01-01T00:00:00Z",
        },
      ]),
    );
  });
  await page.goto("/?workspaces");
  await expect(page.locator(".gallery-grid .workspace-card").first()).toHaveAccessibleName(
    "次の記事 を開く",
  );
  await page.getByRole("link", { name: "未分類 の新着", exact: true }).click();
  await expect(page.locator(".workspace-card")).toHaveCount(1);
  await page.getByRole("button", { name: "従来の画面 のジャンルを変更" }).click();
  await page.getByLabel("従来の画面 のジャンル", { exact: true }).fill("記事");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".workspace-card")).toHaveCount(0);
  await page.getByRole("link", { name: "記事 の新着", exact: true }).click();
  await expect(page.locator(".workspace-card")).toHaveCount(3);
  await page.getByRole("link", { name: "タイムライン表示", exact: true }).click();
  await page.reload();
  await expect(page.locator(".gallery-timeline .workspace-card")).toHaveCount(3);
  await page.getByRole("link", { name: "新規作成", exact: true }).click();
  await expect(page).toHaveURL(/new=1/);
  await expect(page.getByRole("heading", { name: "新規ワークスペース" })).toBeVisible();
  await expect(page.getByLabel("ジャンル", { exact: true })).toHaveValue("記事");
  await page.getByLabel("名前", { exact: true }).fill("今日の記事");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await expect(page.locator(".workspace-card").first()).toHaveAccessibleName("今日の記事 を開く");
  await page.getByRole("link", { name: "グリッド表示", exact: true }).click();
  await page.reload();
  await expect(page.locator(".gallery-grid .workspace-card")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "記事 の新着" })).toBeVisible();
  await page.getByRole("link", { name: "最初の記事 を開く" }).click();
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 40, y: 45 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("更新");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await expect(page.locator(".workspace-card").first()).toHaveAccessibleName("最初の記事 を開く");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
