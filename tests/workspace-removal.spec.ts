import { expect, test } from "@playwright/test";

test("workspace removal and restore keep the workspace, feedback, and genre across reloads", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  await page.getByRole("link", { name: "新規作成" }).click();
  await page.getByLabel("名前", { exact: true }).fill("記事レビュー");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel("ジャンル", { exact: true }).fill("文章");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await page.getByRole("link", { name: "記事レビュー を開く" }).click();
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 50, y: 40 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("確認用コメント");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.getByRole("link", { name: "文章 の新着" }).click();
  await page.getByRole("button", { name: "選択", exact: true }).click();
  await page.getByRole("button", { name: "記事レビュー を選択" }).click();
  await page.getByRole("button", { name: "ゴミ箱に移す (1)" }).click();
  await expect(page.locator(".workspace-card")).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".workspace-card")).toHaveCount(1);
  await page.getByRole("button", { name: "選択", exact: true }).click();
  await page.getByRole("button", { name: "すべて選択" }).click();
  await page.getByRole("button", { name: "ゴミ箱に移す (1)" }).click();
  await page.reload();
  await page.getByRole("link", { name: "ワークスペースのゴミ箱" }).click();
  const archived = page.locator(".gallery-trash article");
  await expect(archived).toContainText("1 件のフィードバック");
  await archived.getByRole("button", { name: "記事レビュー を復元" }).click();
  await expect(page.locator(".gallery-trash")).toContainText("ゴミ箱は空です");
  await page.getByRole("link", { name: "ワークスペース", exact: true }).click();
  await expect(page.getByRole("heading", { name: "文章 の新着" })).toBeVisible();
  await page.getByRole("link", { name: "記事レビュー を開く" }).click();
  await expect(page.locator(".note-card")).toContainText("確認用コメント");
});

test("existing Scope review opens the current gallery once and retains its old-page feedback and customized targets", async ({
  page,
  baseURL,
}) => {
  const old = { id: "scope", name: "Scope", url: "/" },
    key = "scope.self-review.v1." + JSON.stringify(["Scope", { width: 1920, height: 1080 }, [old]]);
  await page.addInitScript(
    ({ key, old }) => {
      if (window !== top || localStorage.getItem(key)) return;
      localStorage.setItem(
        key,
        JSON.stringify({
          variants: [old, { id: "custom", name: "別候補", url: "/counter/" }],
          preferred: "scope",
          marks: [
            {
              id: "old-note",
              num: 7,
              variant: "scope",
              kind: "rectangle",
              body: "以前の画面のメモ",
              start: { x: 0.1, y: 0.1 },
              end: { x: 0.3, y: 0.4 },
              color: "#7652df",
            },
          ],
        }),
      );
    },
    { key, old },
  );
  await page.goto("/?review=scope");
  const target = page.frameLocator('iframe[title="A · Scope プレビュー"]');
  await expect(target.locator(".gallery-grid .workspace-card")).toHaveCount(3);
  await expect(page.locator(".candidate-url").first()).toHaveText(baseURL + "/?workspaces");
  await expect(page.locator(".candidate-url").nth(1)).toHaveText(baseURL + "/counter/");
  await expect(page.locator(".note-card")).toContainText("以前の画面のメモ");
  await expect(page.getByLabel("採用候補", { exact: true })).toHaveValue("scope");
  await expect(page.locator('.mark-pin[data-hit="old-note"]')).toHaveCount(0);
  await page.getByRole("switch").click();
  await target.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await expect(page.locator(".candidate-url").first()).toHaveText(baseURL + "/");
  await page.getByRole("switch").click();
  await expect(page.locator('.mark-pin[data-hit="old-note"]')).toBeVisible();
  await page.getByRole("button", { name: "候補 A のメニュー" }).click();
  await page.getByRole("button", { name: "候補を編集" }).click();
  await page.getByLabel("プレビュー URL").fill("/");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(target.locator(".candidate")).toHaveCount(4);
  await page.reload();
  await expect(target.locator(".candidate")).toHaveCount(4);
});
