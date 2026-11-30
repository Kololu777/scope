import { expect, test } from "@playwright/test";

test("connect-shapes comparison board shows 4 animated GIFs and lets users try each interaction live", async ({
  page,
}) => {
  await page.goto("/?review=connect-shapes");
  await expect(page.locator(".candidate")).toHaveCount(4);

  await page.getByRole("switch", { name: "注釈モード" }).click();
  for (let i = 0; i < 4; i++) {
    const frame = page.frameLocator(".preview-window iframe").nth(i);
    const img = frame.locator(".cs-replay-stage img");
    await expect(img).toBeVisible();
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(200);
  }

  const firstFrame = page.frameLocator(".preview-window iframe").first();
  await firstFrame.getByRole("button", { name: "ここで操作して試す" }).click();
  await expect(firstFrame.locator(".cs-stage")).toBeVisible();
});

test("all 4 anywhere-drag connect-shape samples pull connectors from anywhere on a box", async ({
  page,
}) => {
  // Mode A: Perimeter slider (pull from top edge near right side, not center!)
  await page.goto("/?connect-sample=perimeter-slider");
  const srcA = (await page.locator('[data-mock-target="source"]').boundingBox())!;
  const dstA = (await page.locator('[data-mock-target="destination"]').boundingBox())!;
  await page.mouse.move(srcA.x, srcA.y);
  await page.mouse.down();
  await page.mouse.move(srcA.x + srcA.width, srcA.y + srcA.height, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".cs-box")).toHaveCount(1);
  // Hover along top edge (75% across) -> slider dot follows
  await page.mouse.move(srcA.x + srcA.width * 0.75, srcA.y);
  await expect(page.locator(".cs-slider-dot")).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(dstA.x + dstA.width / 2, dstA.y + dstA.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".cs-box")).toHaveCount(2);
  await expect(page.locator(".cs-link")).toHaveCount(1);

  // Mode B: Full-area pull from dead center of box 1
  await page.goto("/?connect-sample=full-area");
  const srcB = (await page.locator('[data-mock-target="source"]').boundingBox())!;
  const dstB = (await page.locator('[data-mock-target="destination"]').boundingBox())!;
  await page.mouse.move(srcB.x, srcB.y);
  await page.mouse.down();
  await page.mouse.move(srcB.x + srcB.width, srcB.y + srcB.height, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(srcB.x + srcB.width * 0.5, srcB.y + srcB.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(dstB.x + dstB.width / 2, dstB.y + dstB.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".cs-box")).toHaveCount(2);
  await expect(page.locator(".cs-link")).toHaveCount(1);

  // Mode C: Pull line from anywhere, then drag custom-sized 2nd box at destination
  await page.goto("/?connect-sample=pull-then-box");
  const srcC = (await page.locator('[data-mock-target="source"]').boundingBox())!;
  const dstC = (await page.locator('[data-mock-target="destination"]').boundingBox())!;
  await page.mouse.move(srcC.x, srcC.y);
  await page.mouse.down();
  await page.mouse.move(srcC.x + srcC.width, srcC.y + srcC.height, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(srcC.x + srcC.width * 0.6, srcC.y + srcC.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(dstC.x + 20, dstC.y + dstC.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".cs-tip-badge")).toBeVisible();
  // Draw custom wider box 2
  await page.mouse.move(dstC.x - 16, dstC.y - 6);
  await page.mouse.down();
  await page.mouse.move(dstC.x + dstC.width + 20, dstC.y + dstC.height + 16, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".cs-box")).toHaveCount(2);
  await expect(page.locator(".cs-link")).toHaveCount(1);

  // Mode D: Rubber-band pull from left side of box 1 -> auto-rotates edge arrow + ghost box
  await page.goto("/?connect-sample=rubber-band");
  const srcD = (await page.locator('[data-mock-target="source"]').boundingBox())!;
  const dstD = (await page.locator('[data-mock-target="destination"]').boundingBox())!;
  await page.mouse.move(srcD.x, srcD.y);
  await page.mouse.down();
  await page.mouse.move(srcD.x + srcD.width, srcD.y + srcD.height, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(srcD.x + srcD.width * 0.25, srcD.y + srcD.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(dstD.x + dstD.width / 2, dstD.y + dstD.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".cs-box")).toHaveCount(2);
  await expect(page.locator(".cs-box.is-dashed")).toHaveCount(1);
  await expect(page.locator(".cs-link")).toHaveCount(1);
});
