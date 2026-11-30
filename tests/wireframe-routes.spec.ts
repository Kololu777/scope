import { expect, test } from "@playwright/test";

test("creating a multi-route workspace opens all pages horizontally in infinite canvas", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  const origin = new URL(page.url()).origin;

  await page.getByRole("link", { name: "新規作成" }).click();
  await page.getByLabel("名前", { exact: true }).fill("App Flow");
  await page.getByLabel("プレビュー URL").fill(origin);
  await page
    .getByLabel("複数ルート（任意 · 無限キャンバスに一括配置）")
    .fill("ホーム | /demo/\n/counter/\n設定 | /counter/?tab=settings");

  await expect(page.locator(".bulk-route-pill")).toHaveText(["ホーム", "/counter/", "設定"]);
  await page.getByRole("button", { name: "作成", exact: true }).click();

  await page.getByRole("link", { name: "App Flow を開く" }).click();

  // Opens directly in Infinite Canvas with all 3 routes laid out horizontally.
  await expect(page.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const cards = page.locator(".infinite-stage .candidate");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("ホーム");
  await expect(cards.nth(1)).toContainText("/counter/");
  await expect(cards.nth(2)).toContainText("設定");

  const boxes = [
    (await cards.nth(0).boundingBox())!,
    (await cards.nth(1).boundingBox())!,
    (await cards.nth(2).boundingBox())!,
  ];
  expect(boxes[0].x).toBeLessThan(boxes[1].x);
  expect(boxes[1].x).toBeLessThan(boxes[2].x);
  expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2);
  expect(Math.abs(boxes[1].y - boxes[2].y)).toBeLessThan(2);

  // Add more routes directly from Infinite Canvas using "複数ルート追加".
  await page.getByRole("button", { name: "複数ルート追加" }).click();
  await expect(
    page.getByRole("dialog", { name: "複数ルートを一括追加", exact: true }),
  ).toBeVisible();
  await page.getByLabel("ルート一覧（1 行に 1 つ）").fill("/demo/?page=work\n/demo/?page=about");
  await page.getByRole("button", { name: "2 画面を追加" }).click();

  await expect(cards).toHaveCount(5);
  await expect(cards.nth(3)).toContainText("/demo/?page=work");
  await expect(cards.nth(4)).toContainText("/demo/?page=about");

  // Reloading keeps all 5 routes.
  await page.reload();
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(5);
});

test("bulk route modal can discover same-origin links from the active preview frame", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  // Wait for the embedded /?workspaces frame to load links.
  await expect(
    page.frameLocator(".preview-window iframe").first().locator("a[href]").first(),
  ).toBeVisible();

  await page.getByRole("button", { name: "候補を追加" }).click();
  await page.getByRole("tab", { name: "複数ルート一括" }).click();
  await page.getByRole("button", { name: "表示中ページからリンクを自動取得" }).click();

  const value = await page.getByLabel("ルート一覧（1 行に 1 つ）").inputValue();
  expect(value.trim().split("\n").length).toBeGreaterThanOrEqual(2);
  await expect(page.locator(".bulk-route-pill").first()).toBeVisible();
});

test("wireframe demo board renders 4 interactive pages horizontally in infinite canvas", async ({
  page,
}) => {
  await page.goto("/?review=wireframe");
  await expect(page.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const cards = page.locator(".infinite-stage .candidate");
  await expect(cards).toHaveCount(4);
  await expect(cards.nth(0)).toContainText("/home");
  await expect(cards.nth(1)).toContainText("/work");
  await expect(cards.nth(2)).toContainText("/work/detail");
  await expect(cards.nth(3)).toContainText("/settings");
  await expect(
    cards.nth(0).frameLocator("iframe").getByRole("heading", { name: "ダッシュボード" }),
  ).toBeVisible();
  await expect(
    cards.nth(3).frameLocator("iframe").getByRole("heading", { name: "ワークスペース設定" }),
  ).toBeVisible();

  // Transition lines are automatically drawn from live <a href> links.
  await expect(page.locator('[data-flow-from="home"][data-flow-to="work"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="home"][data-flow-to="detail"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="work"][data-flow-to="detail"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="detail"][data-flow-to="settings"]')).toBeVisible();

  // Toggle button hides and restores flow lines.
  const flowToggle = page.getByRole("button", { name: /^遷移線/ });
  await expect(flowToggle).toHaveAttribute("aria-pressed", "true");
  await flowToggle.click();
  await expect(page.locator(".flow-edge")).toHaveCount(0);
  await flowToggle.click();
  await expect(page.locator('[data-flow-from="home"][data-flow-to="work"]')).toBeVisible();
});

test("scope-wire board renders Scope's own live screens connected by real transition lines", async ({
  page,
}) => {
  await page.goto("/?review=scope-wire");
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(5);

  await expect(page.locator('[data-flow-from="workspaces"][data-flow-to="new"]')).toBeVisible();
  await expect(
    page.locator('[data-flow-from="workspaces"][data-flow-to="feedback"]'),
  ).toBeVisible();
  await expect(page.locator('[data-flow-from="workspaces"][data-flow-to="trash"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="workspaces"][data-flow-to="board"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="board"][data-flow-to="workspaces"]')).toBeVisible();

  // Auto-arrange places the hub screen above its 4 destination screens in one clean row.
  await page.getByRole("button", { name: "自動整列" }).click();
  const rootBox = (await page.locator('[data-variant-id="workspaces"]').boundingBox())!;
  const childBox = (await page.locator('[data-variant-id="new"]').boundingBox())!;
  expect(rootBox.y).toBeLessThan(childBox.y);

  // Navigating back to /?workspaces is immediate (embedded iframes must not exhaust SSE sockets).
  const started = Date.now();
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await expect(page.getByRole("heading", { name: "ワークスペース", exact: true })).toBeVisible();
  expect(Date.now() - started).toBeLessThan(3000);
});

test("auto-arrange preserves grid on zero-edge boards, keeps marks on undo, and survives reload", async ({
  page,
}) => {
  await page.goto("/?review=rectangles");
  const tiles = page.locator(".infinite-stage [data-variant-id]");
  await expect(tiles).toHaveCount(4);

  // Drag the first card to create a custom position, then add a mark.
  const firstHead = page.locator(".candidate-head").first();
  const headBox = (await firstHead.boundingBox())!;
  await page.mouse.move(headBox.x + 24, headBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(headBox.x + 140, headBox.y + 80, { steps: 6 });
  await page.mouse.up();

  await page.getByRole("button", { name: "コメントツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 40, y: 40 } });
  await page.getByRole("textbox", { name: "フィードバック" }).fill("消えてはいけない注釈");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toContainText("消えてはいけない注釈");

  // Auto-arrange on a 0-edge 4-variant board arranges in a 2x2 grid (not 1x4 horizontal row).
  await page.getByRole("button", { name: "自動整列" }).click();
  await expect(page.locator(".layout-toast")).toContainText("グリッド状に自動整列しました");
  const boxes = await tiles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y + 20);

  // Reload the tab: sessionStorage undo history stays alive and restores the pre-arrange layout
  // WITHOUT deleting the mark.
  await page.reload();
  await expect(page.getByRole("button", { name: "元に戻す" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "初期配置に戻す" })).toBeVisible();
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".note-card")).toContainText("消えてはいけない注釈");

  // Explicit reset clears canvasPositions cleanly.
  await page.getByRole("button", { name: "初期配置に戻す" }).click();
  await expect(page.getByRole("button", { name: "初期配置に戻す" })).toHaveCount(0);
  await expect(page.locator(".note-card")).toContainText("消えてはいけない注釈");
});

test("external hash-section sites discover links via /api/agent/links and draw hub transition lines", async ({
  page,
}) => {
  await page.route("**/api/agent/links*", async (route) => {
    await route.fulfill({
      json: {
        url: "https://example-lp.test/",
        links: [
          { href: "https://example-lp.test/#biography", label: "Biography", globalNav: true },
          { href: "https://example-lp.test/#discography", label: "Discography", globalNav: true },
          { href: "https://example-lp.test/#contact", label: "Contact", globalNav: true },
        ],
      },
    });
  });

  await page.goto("/?workspaces&new=1");
  await page.getByLabel("名前", { exact: true }).fill("External LP");
  await page.getByLabel("プレビュー URL").fill("https://example-lp.test/");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await page.getByRole("link", { name: "External LP を開く" }).click();

  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "複数ルート追加" }).click();
  await page.getByRole("button", { name: "表示中ページからリンクを自動取得" }).click();

  await expect(page.locator(".bulk-route-pill")).toHaveText([
    "/#biography",
    "/#discography",
    "/#contact",
  ]);
  await page.getByRole("button", { name: "3 画面を追加" }).click();

  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(4);
  await expect(page.locator(".flow-edge")).toHaveCount(3);
  await expect(page.locator(".flow-edge-label").first()).toHaveText("Biography");
});
