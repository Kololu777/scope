import { expect, test } from "@playwright/test";

test("gallery can be annotated and navigated repeatedly inside one review frame", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  await page.getByRole("link", { name: "ワークスペース一覧 を開く", exact: true }).click();
  await expect(page).toHaveURL(/review=gallery/);
  const inner = page.frameLocator('iframe[title="A · ワークスペース一覧 プレビュー"]');
  await expect(inner.locator(".workspace-card")).toHaveCount(6);
  const heading = (await inner
    .getByRole("heading", { name: "ワークスペース", exact: true })
    .boundingBox())!;
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page.mouse.click(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.getByRole("textbox", { name: "フィードバック" }).fill("一覧の見出しを調整");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /workspaces[\s\S]*一覧の見出しを調整[\s\S]*src\/WorkspaceGallery.tsx/,
  );
  await expect(page.locator(".export-preview")).toBeVisible();
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("switch").click();
  for (let i = 0; i < 2; i++) {
    await inner.getByRole("link", { name: "Scope を開く", exact: true }).click();
    await expect(inner.locator(".breadcrumb strong")).toHaveText("Scope");
    await expect(inner.locator(".candidate")).toHaveCount(1);
    const subject = inner.frameLocator(".preview-window iframe");
    await expect(subject.locator(".gallery-grid .workspace-card")).toHaveCount(6);
    await inner.getByRole("link", { name: "ワークスペース一覧" }).click();
    await expect(inner.locator(".workspace-card")).toHaveCount(6);
    await expect(
      inner.getByRole("link", { name: "ワークスペース一覧 を開く", exact: true }),
    ).toHaveAttribute("href", "/?review=gallery");
    await expect(page).toHaveURL(/review=gallery/);
    await expect(page.locator(".note-card")).toContainText("一覧の見出しを調整");
    expect(page.frames().length).toBe(2);
  }
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.getByRole("link", { name: "ワークスペース一覧 を開く", exact: true }).click();
  await expect(page.locator(".note-card")).toContainText("一覧の見出しを調整");
});

test("kanban follows the pointer, supports cancel and persists drop order", async ({
  page,
}, info) => {
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        project: "Test",
        variants: ["a", "b", "c", "d"].map((id) => ({
          id,
          name: id,
          url: "/demo/index.html?variant=" + id,
        })),
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "カンバン" }).click();
  const todo = page.locator(".kanban-column.todo");
  const from = (await todo.locator('[data-note-id="sample-3"]').boundingBox())!;
  const first = (await todo.locator('[data-note-id="sample-1"]').boundingBox())!;
  async function grab() {
    await page.mouse.move(from.x + 30, from.y + 14);
    await page.mouse.down();
    await page.mouse.move(first.x + 40, first.y + 3, { steps: 8 });
  }
  await grab();
  await expect(page.locator(".kanban-ghost")).toBeVisible();
  await expect
    .poll(async () => (await page.locator(".kanban-ghost").boundingBox())?.x)
    .toBeCloseTo(first.x + 10, 0);
  await expect(todo.locator(".insert-before")).toHaveAttribute("data-note-id", "sample-1");
  await page.getByRole("dialog").screenshot({ path: info.outputPath("kanban-drag.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".kanban-ghost")).toHaveCount(0);
  await expect(todo.locator(".kanban-card").first()).toHaveAttribute("data-note-id", "sample-1");
  await grab();
  await page.mouse.up();
  await expect(todo.locator(".kanban-card").first()).toHaveAttribute("data-note-id", "sample-3");
  await page.reload();
  await page.getByRole("button", { name: "カンバン" }).click();
  await expect(todo.locator(".kanban-card").first()).toHaveAttribute("data-note-id", "sample-3");
  await todo.locator(".kanban-card").first().dragTo(page.locator(".kanban-column.done"));
  await expect(page.getByRole("dialog")).toHaveAccessibleName("フィードバックのカンバン");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(2);
  await expect(page.locator('.mark-pin[data-hit="sample-3"]')).toHaveCount(0);
  await page.getByLabel("フィードバックの表示").selectOption("all");
  await expect(page.locator(".note-card")).toHaveCount(3);
  await expect(page.locator('.mark-pin[data-hit="sample-3"]')).toBeVisible();
});

test("one visibility control filters candidate, canvas and outer ink, including older completed notes", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const variants = [{ id: "scope", name: "Scope", url: "/" }];
    const key =
      "scope.self-review.v1." + JSON.stringify(["Scope", { width: 1920, height: 1080 }, variants]);
    const note = {
      kind: "rectangle",
      color: "#7652df",
      start: { x: 0.12, y: 0.14 },
      end: { x: 0.32, y: 0.34 },
      body: "確認",
      variant: "scope",
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        variants: [{ ...variants[0], url: "/?workspaces" }],
        preferred: null,
        marks: [
          { ...note, id: "fresh", num: 1 },
          { ...note, id: "sent", num: 2, status: "sent" },
          { ...note, id: "legacy", num: 3, resolution: { body: "解決済み", at: "2025-01-01" } },
          {
            ...note,
            id: "outer",
            num: 4,
            variant: null,
            status: "done",
            viewport: { width: 1440, height: 900 },
          },
          {
            ...note,
            id: "surface",
            num: 5,
            variant: null,
            status: "done",
            surface: "canvas",
            start: { x: 100, y: 80 },
            end: { x: 240, y: 180 },
          },
        ],
      }),
    );
  });
  await page.goto("/?review=scope");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  const filter = page.getByLabel("フィードバックの表示");
  await expect(filter).toHaveValue("open");
  await expect(page.locator(".note-card")).toHaveCount(2);
  await expect(page.locator(".mark-pin")).toHaveCount(2);
  await filter.selectOption("all");
  await expect(page.locator(".note-card")).toHaveCount(5);
  for (const id of ["legacy", "outer", "surface"])
    await expect(page.locator('.mark-pin[data-hit="' + id + '"]')).toBeVisible();
  await page.getByRole("button", { name: "カンバン" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".kanban-column.done .kanban-card")).toHaveCount(3);
  await expect(dialog.locator(".kanban-card")).toHaveCount(5);
  await expect(dialog.getByLabel("フィードバックの表示")).toHaveCount(0);
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await filter.selectOption("todo");
  await expect(page.locator(".mark-pin")).toHaveCount(1);
  await expect(page.locator('.mark-pin[data-hit="fresh"]')).toBeVisible();
});
