import { expect, test } from "@playwright/test";

test("publishing a Graph JSON board opens all screens with transition lines in infinite canvas", async ({
  page,
  request,
  baseURL,
}) => {
  const slug = "wire-routes-demo";
  const putRes = await request.put(`${baseURL}/api/artifacts/${slug}`, {
    data: {
      replace: true,
      graph: {
        version: 1,
        project: "App Flow",
        baseUrl: baseURL,
        viewport: { width: 1280, height: 800 },
        nodes: [
          { id: "home", label: "ホーム", url: "/demo/" },
          { id: "counter", label: "カウンター", url: "/counter/" },
          { id: "settings", label: "設定", url: "/counter/?tab=settings" },
        ],
        edges: [
          { id: "home->counter", source: "home", target: "counter", label: "開く" },
          { id: "counter->settings", source: "counter", target: "settings", label: "設定" },
        ],
      },
    },
  });
  expect(putRes.ok()).toBe(true);
  const published = await putRes.json();

  await page.goto(published.boardPath);
  await expect(page.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const cards = page.locator(".infinite-stage .candidate");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("ホーム");
  await expect(cards.nth(1)).toContainText("カウンター");
  await expect(cards.nth(2)).toContainText("設定");
  await expect(page.locator('[data-flow-from="home"][data-flow-to="counter"]')).toBeVisible();
  await expect(page.locator('[data-flow-from="counter"][data-flow-to="settings"]')).toBeVisible();

  await page.reload();
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(3);
  await request.delete(`${baseURL}/api/artifacts/${slug}`);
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
  await page.goto("/");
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

test("declared Graph JSON hub edges render cleanly with labels", async ({
  page,
  request,
  baseURL,
}) => {
  const slug = "wire-hub-demo";
  const putRes = await request.put(`${baseURL}/api/artifacts/${slug}`, {
    data: {
      replace: true,
      graph: {
        version: 1,
        project: "Hub LP",
        baseUrl: baseURL,
        nodes: [
          { id: "top", label: "Top", url: "/counter/" },
          { id: "bio", label: "Biography", url: "/counter/#biography" },
          { id: "disco", label: "Discography", url: "/counter/#discography" },
          { id: "contact", label: "Contact", url: "/counter/#contact" },
        ],
        edges: [
          { source: "top", target: "bio", label: "Biography" },
          { source: "top", target: "disco", label: "Discography" },
          { source: "top", target: "contact", label: "Contact" },
        ],
      },
    },
  });
  expect(putRes.ok()).toBe(true);
  const published = await putRes.json();

  await page.goto(published.boardPath);
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(4);
  await expect(page.locator(".flow-edge")).toHaveCount(3);
  await expect(page.locator(".flow-edge-label").first()).toHaveText("Biography");
  await request.delete(`${baseURL}/api/artifacts/${slug}`);
});
