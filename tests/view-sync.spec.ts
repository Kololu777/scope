import { expect, test } from "@playwright/test";
test("nested Scope opens the canonical workspace, shares saved changes and synchronizes screen and dialog drafts explicitly", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 50, y: 50 } });
  await page.getByRole("textbox", { name: "フィードバック", exact: true }).fill("同期する注釈");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByLabel("採用候補", { exact: true }).selectOption("scope");
  await page.getByRole("button", { name: "単体", exact: true }).click();
  await page.getByRole("switch").click();
  const inner = page.frameLocator('iframe[title="A · Scope プレビュー"]');
  await expect(inner.locator(".gallery-grid")).toBeVisible();
  await expect(inner.getByRole("link", { name: "Scope を開く" })).toHaveAttribute(
    "href",
    "/?review=scope",
  );
  await inner.getByRole("link", { name: "Scope を開く" }).click();
  await expect(inner.locator(".breadcrumb strong")).toHaveText("Scope");
  await expect(inner.getByLabel("採用候補", { exact: true })).toHaveValue("scope");
  await expect(inner.locator(".note-card")).toContainText("同期する注釈");
  await expect(inner.getByRole("button", { name: "単体", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const leaf = inner.frameLocator(".preview-window iframe");
  await expect(leaf.locator(".workspace-card")).toHaveCount(5);
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "表示を同期", exact: true }).click();
  await expect(inner.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "候補を追加", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("候補名").fill("下書きの候補");
  await dialog.getByLabel("プレビュー URL").fill("/counter/");
  await dialog.getByRole("button", { name: "表示を同期", exact: true }).click();
  const nested = inner.getByRole("dialog");
  await expect(nested.getByLabel("候補名")).toHaveValue("下書きの候補");
  await expect(nested.getByLabel("プレビュー URL")).toHaveValue("/counter/");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await nested.getByRole("button", { name: "キャンセル" }).click();
  await inner.getByRole("button", { name: "カンバン" }).click();
  await inner.getByLabel("注釈 #1 の状態").selectOption("doing");
  await expect(page.locator(".note-workflow")).toContainText("対応中");
  await inner.getByRole("dialog").getByRole("button", { name: "閉じる", exact: true }).click();

  await leaf.getByRole("link", { name: "Scope を開く" }).click();
  await expect(inner.locator(".breadcrumb strong")).toHaveText("Scope");
  await expect(leaf.locator(".gallery-grid")).toBeVisible();
  expect(page.frames().length).toBe(3);
  await expect(page).toHaveURL(/review=scope/);
});

test("grid and single views use a recommended viewport, allow pixel zoom and keep annotation units", async ({
  page,
}) => {
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        project: "Reading",
        variants: [{ id: "a", name: "Doc", url: "/sample-reading.html" }],
      },
    }),
  );
  await page.route("**/sample-reading.html", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<meta name="scope:viewport-width" content="1120"><main style="height:3000px;font-size:18px">Activation</main>',
    }),
  );
  await page.goto("/");
  const frame = page.frameLocator("iframe"),
    preview = page.locator(".preview-window");
  await expect
    .poll(() => frame.locator("main").evaluate((el) => el.ownerDocument.defaultView!.innerWidth))
    .toBe(1120);
  const fitted = (await preview.boundingBox())!;
  await page.getByRole("button", { name: "拡大", exact: true }).click();
  expect((await preview.boundingBox())!.width).toBeGreaterThan(fitted.width);
  await page.getByRole("button", { name: "原寸の100%で表示" }).click();
  await expect
    .poll(() => preview.evaluate((el) => el.childElementCount && el.clientWidth))
    .toBe(1120);
  await page.getByRole("button", { name: "縮小", exact: true }).click();
  await page.getByRole("button", { name: "単体", exact: true }).click();
  await page.getByRole("button", { name: "フィット", exact: true }).click();
  await page.getByRole("button", { name: "四角形ツール" }).click();
  const box = (await preview.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".rect-heading code")).toHaveText(/33[4-8] × 25[0-4] px/);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByLabel("プレビュー幅").selectOption("1920");
  await page.reload();
  await expect(page.getByLabel("プレビュー幅")).toHaveValue("1920");
  await expect
    .poll(() => frame.locator("main").evaluate((el) => el.ownerDocument.defaultView!.innerWidth))
    .toBe(1920);
  await page.locator(".note-card").click();
  await expect(page.locator(".rect-heading code")).toHaveText(/33[4-8] × 25[0-4] px/);
});

test("explicit same-origin sync from a separate workspace tab keeps edits live without pushing every keystroke", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const other = await context.newPage();
  await other.goto("/?review=scope");
  await other.getByRole("switch").click();
  const embedded = other.frameLocator('iframe[title="A · Scope プレビュー"]');
  await embedded.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await page.getByRole("button", { name: "候補を追加", exact: true }).click();
  const source = page.getByRole("dialog");
  await source.getByLabel("候補名").fill("元の案");
  await source.getByRole("button", { name: "表示を同期" }).click();
  const mirror = embedded.getByRole("dialog");
  await expect(mirror.getByLabel("候補名")).toHaveValue("元の案");
  await mirror.getByLabel("候補名").fill("プレビュー側で編集");
  await expect(source.getByLabel("候補名")).toHaveValue("元の案");
  await mirror.getByLabel("プレビュー URL").fill("/counter/");
  await mirror.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.locator(".candidate")).toHaveCount(5);
  await expect(source.getByLabel("候補名")).toHaveValue("元の案");
});

test("artifact completion by exported UUID also checks workspace, page and original wording", async ({
  page,
}) => {
  const id = "102a9999-1234-4123-81ab-abcd12345678",
    configs = { id: "local-ws", name: "activation", url: "/counter/", description: "" };
  await page.addInitScript(
    ({ id, configs }) => {
      if (window !== window.top) return;
      localStorage.setItem("scope.workspaces.v1", JSON.stringify([configs]));
      const mark = {
        id,
        num: 1,
        variant: "a",
        kind: "rectangle",
        body: "読みやすい幅",
        start: { x: 0.2, y: 0.2 },
        end: { x: 0.7, y: 0.8 },
        color: "#7652df",
        view: { href: location.origin + "/counter/", scroll: { x: 0, y: 0 } },
      };
      localStorage.setItem(
        "scope.workspace.board.v1." + configs.id,
        JSON.stringify({
          variants: [{ id: "a", name: "activation", url: "/counter/" }],
          marks: [mark],
          preferred: null,
        }),
      );
    },
    { id, configs },
  );
  const origin = "http://127.0.0.1:5175";
  const good = {
    id: "width",
    workspace: { project: "activation", href: origin + "/counter/" },
    match: { markId: id },
    expectedBody: "読みやすい幅",
    resolution: { at: "2026-01-01", body: "幅を調整" },
  };
  let receipts = [{ ...good, workspace: { ...good.workspace, href: origin + "/other" } }];
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({ json: { feedbackResolutions: receipts } }),
  );
  await page.goto("/?workspace=local-ws");
  await expect(page.locator(".note-card")).toHaveCount(1);
  receipts = [good];
  await page.reload();
  await page.getByLabel("フィードバックの表示").selectOption("done");
  await expect(page.locator(".resolution-note")).toContainText("幅を調整");
});

test("concurrent saves from two views retain both drafts and distinct note numbers", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await Promise.all([page.goto("/"), second.goto("/")]);
  for (const [i, tab] of [page, second].entries()) {
    await tab.getByRole("button", { name: "コメントツール" }).click();
    await tab
      .locator(".overlay")
      .first()
      .click({ position: { x: 40, y: 35 } });
    await tab.getByRole("textbox", { name: "フィードバック" }).fill("同時の注釈 " + i);
  }
  await Promise.all(
    [page, second].map((tab) => tab.getByRole("button", { name: "保存", exact: true }).click()),
  );
  for (const tab of [page, second]) {
    await expect(tab.locator(".note-card")).toHaveCount(2);
    expect((await tab.locator(".note-card p").allTextContents()).sort()).toEqual([
      "同時の注釈 0",
      "同時の注釈 1",
    ]);
    expect((await tab.locator(".note-number").allTextContents()).sort()).toEqual(["1", "2"]);
  }
});
