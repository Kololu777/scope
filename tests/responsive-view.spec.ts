import { expect, test } from "@playwright/test";

test("responsive expansion in infinite canvas supports per-board devices, toggling back, annotations and export", async ({
  page,
}) => {
  await page.goto("/");

  // Enter Infinite Canvas: normal candidates are shown.
  await page.getByRole("button", { name: "無限キャンバス", exact: true }).click();
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(4);

  // Turn ON responsive expansion inside Infinite Canvas.
  const expandBtn = page.getByRole("button", { name: "レスポンシブ展開", exact: true });
  await expandBtn.click();
  await expect(expandBtn).toHaveAttribute("aria-pressed", "true");

  // Default 3 devices (PC, iPad Pro, iPhone) render at exact sizes.
  const initialDevices: [string, number, number][] = [
    ["pc", 1440, 900],
    ["ipad-pro", 1024, 1366],
    ["iphone", 393, 852],
  ];
  for (const [id, width, height] of initialDevices) {
    const tile = page.locator(`[data-responsive-device="${id}"]`);
    await expect(tile).toBeVisible();
    const frame = tile.frameLocator("iframe");
    await expect
      .poll(() =>
        frame.locator("body").evaluate((el) => {
          const win = el.ownerDocument.defaultView!;
          return [win.innerWidth, win.innerHeight];
        }),
      )
      .toEqual([width, height]);
  }
  await expect(page.locator('[data-responsive-device="galaxy"]')).toHaveCount(0);

  // Toggle Galaxy ON and iPad Pro OFF for this workspace.
  await page.locator('[data-device-chip="galaxy"]').click();
  await page.locator('[data-device-chip="ipad-pro"]').click();
  await expect(page.locator('[data-responsive-device="galaxy"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="ipad-pro"]')).toHaveCount(0);

  // Galaxy iframe renders at 360x780.
  await expect
    .poll(() =>
      page
        .locator('[data-responsive-device="galaxy"]')
        .frameLocator("iframe")
        .locator("body")
        .evaluate((el) => {
          const win = el.ownerDocument.defaultView!;
          return [win.innerWidth, win.innerHeight];
        }),
    )
    .toEqual([360, 780]);

  // Reloading keeps this board's device selection.
  await page.reload();
  await page.getByRole("button", { name: "無限キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await expect(page.locator('[data-responsive-device="pc"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="iphone"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="galaxy"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="ipad-pro"]')).toHaveCount(0);

  // Annotate directly on Galaxy and confirm it stays on Galaxy only.
  await page.getByRole("button", { name: "コメントツール" }).click();
  const galaxyOverlay = page.locator('[data-responsive-device="galaxy"] .overlay');
  const box = (await galaxyOverlay.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await page.getByRole("textbox", { name: "フィードバック" }).fill("Galaxy 幅の余白調整");
  await page.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.locator('[data-responsive-device="galaxy"] .mark-pin')).toHaveCount(1);
  await expect(page.locator('[data-responsive-device="pc"] .mark-pin')).toHaveCount(0);

  // Export combines the active 3 devices (PC / iPhone / Galaxy) only.
  await page.getByRole("button", { name: "プロンプト出力" }).click();
  await expect(page.getByLabel("出力する候補")).toHaveValue("responsive");
  await expect(page.locator(".export-preview")).toBeVisible();
  const promptValue = await page.getByLabel("Agent へのプロンプト").inputValue();
  expect(promptValue).toMatch(
    /レスポンシブ UI レビュー[\s\S]*## PC · 1440 × 900[\s\S]*## iPhone · 393 × 852[\s\S]*## Galaxy · 360 × 780[\s\S]*Galaxy 幅の余白調整[\s\S]*360 × 780 CSS px/,
  );
  expect(promptValue).not.toContain("iPad Pro");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // Save as default / reset works, and turning responsive expansion OFF returns normal Infinite Canvas candidates.
  await page.getByRole("button", { name: "標準に戻す" }).click();
  await expect(page.locator('[data-responsive-device="ipad-pro"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="galaxy"]')).toHaveCount(0);

  await expandBtn.click();
  await expect(expandBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".infinite-stage .candidate")).toHaveCount(4);
});

test("scope.config.json responsive list customizes target devices", async ({ page }) => {
  await page.route("**/scope.config.json", async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    json.responsive = [
      { id: "pc", name: "PC", width: 1440, height: 900 },
      { id: "galaxy", name: "Galaxy", width: 360, height: 780 },
      { id: "mini", name: "iPhone SE", width: 375, height: 667 },
    ];
    await route.fulfill({ response: res, json });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "無限キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();

  await expect(page.locator('[data-responsive-device="pc"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="galaxy"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="mini"]')).toBeVisible();
  await expect(page.locator('[data-responsive-device="ipad-pro"]')).toHaveCount(0);
  await expect(page.locator('[data-device-chip="mini"]')).toContainText("iPhone SE");
});
