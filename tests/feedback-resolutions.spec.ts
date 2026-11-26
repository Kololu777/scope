import { test, expect } from "@playwright/test";

test("released resolutions reconcile only matching saved feedback, once, and preserve manual decisions", async ({
  page,
}) => {
  const variants = [{ id: "scope", name: "Scope", url: "/" }],
    viewport = { width: 1920, height: 1080 };
  const boardKey = "scope.self-review.v1." + JSON.stringify(["Scope", viewport, variants]);
  const href = "http://example.test/";
  const mark = {
    num: 5,
    kind: "rectangle",
    variant: "scope",
    id: "original-5",
    body: "ドラッグを改善",
    color: "#7652df",
    start: { x: 418.2 / 1920, y: 352.3 / 1080 },
    end: { x: 1554.2 / 1920, y: 739.8 / 1080 },
    view: { href, scroll: { x: 0, y: 0 } },
    status: "sent",
  };
  const marks = [
    mark,
    { ...mark, id: "original-6", num: 6, kind: "comment", body: "表示を改善", status: "doing" },
    { ...mark, id: "unrelated", num: 1, body: "別件" },
    { ...mark, id: "edited", num: 5, body: "内容を変更済み" },
    { ...mark, id: "moved", start: { x: 0.3, y: 0.3 } },
    {
      ...mark,
      id: "manual",
      num: 8,
      body: "手動の記録",
      status: "done",
      resolution: { body: "自分の対応メモ", at: "2025-01-01" },
    },
  ];
  const legacy = {
    id: "fix-five",
    boardKey,
    expectedBody: mark.body,
    match: { num: 5, kind: "rectangle", variant: "scope", href, bounds: [418, 352, 1554, 740] },
    resolution: { body: "ドラッグで完了できるようにした", at: "2026-01-01" },
  };
  const feedbackResolutions = [
    legacy,
    {
      ...legacy,
      id: "fix-six",
      expectedBody: "表示を改善",
      match: { markId: "original-6" },
      resolution: { body: "履歴を切り替えられるようにした", at: "2026-01-01" },
    },
    { ...legacy, id: "keep-existing", expectedBody: "手動の記録", match: { markId: "manual" } },
    {
      ...legacy,
      id: "wrong-board",
      boardKey: "other",
      expectedBody: "別件",
      match: { markId: "unrelated" },
    },
    { ...legacy, id: "deleted-note", match: { markId: "deleted" } },
  ];
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({ json: { feedbackResolutions, viewport } }),
  );
  await page.addInitScript(
    ({ boardKey, marks, variants }) => {
      if (!localStorage.getItem(boardKey))
        localStorage.setItem(boardKey, JSON.stringify({ variants, preferred: "scope", marks }));
    },
    { boardKey, marks, variants },
  );
  await page.goto("/?review=scope&feedback=done");
  await expect(page.getByLabel("フィードバックの表示")).toHaveValue("done");
  await expect(page.locator(".note-card")).toHaveCount(3);
  await expect(page.locator(".resolution-note")).toHaveText([
    /ドラッグで完了/,
    /履歴を切り替え/,
    /自分の対応メモ/,
  ]);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), boardKey);
  expect(saved.preferred).toBe("scope");
  expect(saved.marks.map((m: { status: string }) => m.status)).toEqual([
    "done",
    "done",
    "sent",
    "sent",
    "sent",
    "done",
  ]);
  await page.getByRole("button", { name: "カンバン" }).click();
  await page.getByLabel("注釈 #6 の状態").selectOption("doing");
  await page.reload();
  await expect(page.locator(".note-card")).toHaveCount(2);
  await page.getByLabel("フィードバックの表示").selectOption("open");
  await expect(page.locator(".note-row").filter({ hasText: "表示を改善" })).toContainText("対応中");
});

test("an ambiguous legacy number and geometry cannot close duplicate notes", async ({ page }) => {
  const key =
    "scope.board.v1." +
    JSON.stringify([
      "Test",
      { width: 1920, height: 1080 },
      [{ id: "a", name: "Demo", url: "/counter/" }],
    ]);
  const variant = { id: "a", name: "Demo", url: "/counter/" };
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        project: "Test",
        variants: [variant],
        feedbackResolutions: [
          {
            id: "duplicate",
            boardKey: key,
            expectedBody: "同じ",
            match: {
              num: 5,
              kind: "comment",
              variant: "a",
              href: "/counter/",
              bounds: [0, 0, 0, 0],
            },
            resolution: { at: "2026-01-01", body: "完了" },
          },
        ],
      },
    }),
  );
  await page.addInitScript(
    ({ key, variant }) => {
      const m = {
        num: 5,
        kind: "comment",
        variant: "a",
        color: "#7652df",
        body: "同じ",
        view: { href: "/counter/", scroll: { x: 0, y: 0 } },
        start: { x: 0, y: 0 },
        end: { x: 0, y: 0 },
      };
      localStorage.setItem(
        key,
        JSON.stringify({
          variants: [variant],
          preferred: null,
          marks: [
            { ...m, id: "first" },
            { ...m, id: "second" },
          ],
        }),
      );
    },
    { key, variant },
  );
  await page.goto("/");
  await expect(page.locator(".note-card")).toHaveCount(2);
});

test("returning to a review picks up a released fix after the open draft is saved", async ({
  page,
}) => {
  const variants = [{ id: "a", name: "Demo", url: "/counter/" }];
  const key = "scope.board.v1." + JSON.stringify(["Test", { width: 1920, height: 1080 }, variants]);
  let published = false;
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        project: "Test",
        variants,
        feedbackResolutions: published
          ? [
              {
                id: "update",
                boardKey: key,
                match: { markId: "old" },
                expectedBody: "対象",
                resolution: { body: "対応済み", at: "2026-01-01" },
              },
            ]
          : [],
      },
    }),
  );
  await page.addInitScript(
    ({ key, variants }) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          variants,
          preferred: null,
          marks: [
            {
              id: "old",
              num: 1,
              kind: "comment",
              variant: "a",
              body: "対象",
              color: "#7652df",
              start: { x: 0.5, y: 0.5 },
              end: { x: 0.5, y: 0.5 },
            },
          ],
        }),
      ),
    { key, variants },
  );
  await page.goto("/");
  const nav = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("button", { name: "コメントツール" }).click();
  await page.locator(".overlay").click({ position: { x: 45, y: 40 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("入力中の別件");
  published = true;
  const config = page.waitForResponse((r) => r.url().endsWith("/scope.config.json"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await config;
  await expect(page.getByRole("textbox", { name: "フィードバック" })).toHaveValue("入力中の別件");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await expect(page.locator(".note-card")).toContainText("入力中の別件");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(nav);
  await page.getByLabel("フィードバックの表示").selectOption("done");
  await expect(page.locator(".resolution-note")).toContainText("対応済み");
});
