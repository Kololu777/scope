import { expect, test } from "@playwright/test";

test("outer rectangle crosses the preview boundary and survives export, resize, reload and editing", async ({
  page,
}, info) => {
  await page.goto("/?review=scope");
  const v = (await page.locator(".preview-window").first().boundingBox())!;
  const a = { x: Math.round(v.x - 14), y: Math.round(v.y + 50) },
    b = { x: a.x + 252, y: a.y + 110 };
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await expect(page.locator(".outer-ink .shape.rectangle")).toBeVisible();
  await page.mouse.up();
  await page.getByRole("textbox", { name: "フィードバック" }).fill("外側の余白");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toContainText("外側の Scope");
  await page.reload();
  await page.setViewportSize({ width: 1280, height: 800 });
  const shape = page.locator(".outer-ink .shape.rectangle");
  await expect(shape).toBeVisible();
  await expect.poll(async () => (await shape.boundingBox())?.width).toBeCloseTo(252, 0);
  await page.locator(".note-card").click();
  await expect(page.locator(".rect-heading code")).toHaveText("252 × 110 px");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await page.getByLabel("出力する候補").selectOption("outer");
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /外側の Scope[\s\S]*外側の余白[\s\S]*1440 × 900/,
  );
  await expect(page.locator(".export-preview")).toBeVisible({ timeout: 20000 });
  await page.locator(".export-preview").screenshot({ path: info.outputPath("outer.png") });
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "注釈 #1 を削除" }).click();
  await expect(shape).toHaveCount(0);
});

test("workspace gallery opens saved custom boards and four live button alternatives", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  await expect(page.locator(".workspace-card")).toHaveCount(6);
  await expect
    .poll(() =>
      page
        .locator(".workspace-cover")
        .evaluateAll((images) => images.every((el) => (el as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
  await page.getByRole("link", { name: "新規作成" }).click();
  await page.getByLabel("名前", { exact: true }).fill("Header");
  await page.getByLabel("プレビュー URL").fill("/counter/");
  await page.getByLabel("概要（任意）").fill("ヘッダーの確認");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await page.getByRole("link", { name: "Header を開く" }).click();
  await expect(page.locator(".candidate")).toHaveCount(1);
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.reload();
  await expect(page.getByRole("link", { name: "Header を開く" })).toContainText("ヘッダーの確認");
  await page.getByRole("link", { name: "注釈の操作ボタン を開く" }).click();
  await page.getByRole("switch").click();
  for (let i = 0; i < 4; i++) {
    const f = page.frameLocator(".preview-window iframe").nth(i);
    await expect(f.getByRole("button", { name: "保存", exact: true })).toHaveText("保存");
    await expect(f.getByRole("button", { name: "キャンセル", exact: true })).toHaveText(
      "キャンセル",
    );
    if (i === 2) {
      await f.getByRole("button", { name: "キー操作" }).click();
      await expect(f.locator(".key-legend")).toContainText("Esc");
    }
    await f.getByRole("textbox", { name: "フィードバック" }).fill("この案");
    await f.getByRole("textbox").press("Control+Enter");
    await expect(f.getByRole("button", { name: "注釈を編集" })).toBeVisible();
  }
});

test("feedback moves from export to in progress and completion with a persistent resolution", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 40, y: 40 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("余白を調整");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/余白を調整/);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(page.locator(".note-workflow")).toContainText("未出力");
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await page.getByRole("button", { name: "本文をコピー", exact: true }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/余白を調整/);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(page.locator(".note-workflow")).toContainText("出力済み");
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).not.toHaveValue(/余白を調整/);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "カンバン" }).click();
  const select = page.getByLabel("注釈 #1 の状態");
  await select.selectOption("doing");
  await expect(page.locator(".kanban-column.doing")).toContainText("余白を調整");
  await page
    .locator(".kanban-column.doing .kanban-card")
    .dragTo(page.locator(".kanban-column.done"));
  await expect(page.getByRole("dialog", { name: "フィードバックのカンバン" })).toBeVisible();
  await expect(page.locator(".kanban-result")).toContainText("完了");
  await expect(page.locator(".kanban-column.done .kanban-card")).toHaveCount(1);
  await page.getByRole("button", { name: "対応内容を記録" }).click();
  await page.getByLabel("対応内容（任意）").fill("余白を 16px に統一");
  await page
    .getByRole("dialog", { name: "対応内容を編集" })
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(page.locator(".kanban-column.done")).toContainText("余白を 16px に統一");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.reload();
  await expect(page.locator(".note-card")).toHaveCount(0);
  await page.getByLabel("フィードバックの表示").selectOption("done");
  await expect(page.locator(".resolution-note")).toContainText("余白を 16px に統一");
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await page.getByLabel("含めるフィードバック").selectOption("done");
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(
    /状態: 完了[\s\S]*対応内容: 余白を 16px に統一/,
  );
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "カンバン" }).click();
  await page.getByLabel("注釈 #1 の状態").selectOption("todo");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByLabel("フィードバックの表示").selectOption("open");
  await expect(page.locator(".note-workflow")).toContainText("未出力");
});

test("the outer rectangle tool can review an open editor in the inner Scope without cancelling its draft", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  const inner = page.frameLocator('iframe[title="A · Scope プレビュー"]');
  await page.getByRole("switch").click();
  await inner.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await inner.getByRole("button", { name: "コメントツール" }).click();
  await inner
    .locator(".overlay")
    .first()
    .click({ position: { x: 30, y: 30 } });
  const draft = inner.getByRole("textbox", { name: "フィードバック" });
  await draft.fill("入力中のメモ");
  const dialog = (await inner.getByRole("dialog").boundingBox())!;
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await page.mouse.move(dialog.x + dialog.width + 2, dialog.y + dialog.height + 2);
  await page.mouse.down();
  await page.mouse.move(dialog.x - 3, dialog.y - 3, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("textbox", { name: "フィードバック" }).fill("操作ボタンを比較する");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveText(/操作ボタンを比較する/);
  await expect(draft).toHaveValue("入力中のメモ");
});

test("failed clipboard copy leaves notes pending; manual handoff only advances the included candidate", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    }),
  );
  await page.goto("/");
  for (const index of [0, 1]) {
    await page.getByRole("button", { name: "コメントツール" }).click();
    await page
      .locator(".overlay")
      .nth(index)
      .click({ position: { x: 25, y: 25 } });
    await page.getByRole("textbox", { name: "フィードバック" }).fill("候補の修正 " + index);
    await page.getByRole("button", { name: "保存", exact: true }).click();
  }
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await page.getByLabel("出力する候補").selectOption("one");
  await page.getByRole("button", { name: "本文をコピー", exact: true }).click();
  await expect(page.locator(".feedback-msg")).toContainText("利用できません");
  await expect(page.getByLabel("Agent へのプロンプト")).not.toHaveValue(/候補の修正 0/);
  await page.getByRole("button", { name: "手動でコピーした内容を出力済みにする" }).click();
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(page.locator(".note-workflow").nth(0)).toContainText("未出力");
  await expect(page.locator(".note-workflow").nth(1)).toContainText("出力済み");
  await page.getByRole("button", { name: "カンバン" }).click();
  await page
    .locator(".kanban-column.sent .kanban-card")
    .dragTo(page.locator(".kanban-column.doing"));
  await expect(page.locator(".kanban-column.doing")).toContainText("候補の修正 1");
});

test("workspace gallery lists local artifacts discovered from /api/artifacts", async ({ page }) => {
  await page.route(
    (url) => url.pathname === "/api/artifacts",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          artifacts: [
            {
              id: "artifact:demo-report",
              slug: "demo-report",
              name: "デモ解説レポート",
              description: "/artifacts/demo-report/",
              href: "/?artifact=demo-report&title=%E3%83%87%E3%83%A2%E8%A7%A3%E8%AA%AC%E3%83%AC%E3%83%9D%E3%83%BC%E3%83%88",
              viewport: { width: 1280, height: 900 },
              variants: [{ id: "demo-report", name: "デモ解説レポート", url: "/counter/" }],
              updatedAt: "2026-11-27T06:00:00.000Z",
            },
          ],
        }),
      }),
  );
  await page.goto("/?workspaces");
  await expect(page.getByRole("link", { name: "デモ解説レポート を開く" })).toBeVisible();
  await expect(page.getByRole("link", { name: "アーティファクト の新着" })).toBeVisible();
});
