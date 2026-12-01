import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const svgData = (width: number, height: number, label: string, fill: string) =>
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/><text x="20" y="50" font-size="24" fill="#1e1b2e">${label}</text></svg>`,
  );

async function drag(page: Page, target: Locator, from: [number, number], to: [number, number]) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

test("unified CanvasSurface fixes Bug 1 & Bug 2: per-surface snapshots and live iPhone DOM inspection", async ({
  page,
}) => {
  let snapSeq = 0;
  let pcDomMapHits = 0;

  await page.route("**/api/pw/snapshot", async (route) => {
    const body = route.request().postDataJSON() as {
      url?: string;
      viewport?: { width: number; height: number };
      colorScheme?: "light" | "dark";
    };
    snapSeq += 1;
    const vp = body.viewport ?? { width: 1440, height: 900 };
    const isMobile = vp.width < 500;
    const id = isMobile ? `mobile-snap-${snapSeq}` : `desktop-snap-${snapSeq}`;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        meta: {
          id,
          url: body.url || page.url(),
          title: isMobile ? "Mobile Snap" : "Desktop Snap",
          width: vp.width,
          height: vp.height,
          colorScheme: body.colorScheme ?? "light",
          scroll: { x: 0, y: 0 },
          capturedAt: new Date().toISOString(),
          imageUrl: svgData(
            vp.width,
            vp.height,
            `${id} ${vp.width}x${vp.height}`,
            isMobile ? "#fde8ef" : "#e8f0fe",
          ),
          domMapUrl: `/api/pw/snapshots/${id}/dom-map.json`,
          diagnosticsUrl: `/api/pw/snapshots/${id}/diagnostics.json`,
          diagnosticsCount: 0,
          errorCount: 0,
        },
        diagnostics: [],
        links: [],
        stepErrors: [],
      }),
    });
  });

  await page.route("**/api/pw/snapshots/*/dom-map.json", async (route) => {
    const url = route.request().url();
    if (url.includes("desktop-snap-")) pcDomMapHits += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        viewport: { width: 1440, height: 900 },
        scroll: { x: 0, y: 0 },
        nodes: [
          {
            tag: "section",
            selector: "#pc-snapshot-hero",
            text: "PC Snapshot Hero",
            rect: { x: 0, y: 0, width: 1440, height: 900 },
            display: "block",
            area: 1440 * 900,
          },
        ],
      }),
    });
  });

  await page.route("**/api/pw/snapshots/*/diagnostics.json", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  // Set normal viewport to 1440x900 via custom viewport dialog so the desktop snapshot matches the PC responsive slot cleanly.
  await page.getByLabel("プレビュー幅・高さ").selectOption("custom");
  const vpDialog = page.getByRole("dialog", { name: "プレビューサイズを指定" });
  await vpDialog.getByLabel("幅（px）").fill("1440");
  await vpDialog.getByLabel("高さ（px）").fill("900");
  await vpDialog.getByRole("button", { name: "適用" }).click();

  // Take a desktop snapshot on Candidate A (1440x900).
  await page.getByRole("button", { name: "候補 A のメニュー" }).click();
  await page.getByRole("button", { name: "静止画＋DOM 解析に切替" }).click();
  const candA = page.getByRole("article", { name: /^候補 A / });
  await expect(candA.locator(".snapshot-badge")).toBeVisible();

  // Enter responsive expansion: single BoardStage (no hidden parked stage!).
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await expect(page.locator(".board-stage")).toHaveCount(1);
  await expect(page.locator(".stage-parked")).toHaveCount(0);

  // PC shows the 1440x900 snapshot; iPhone shows a live iframe.
  const pcTile = page.locator('[data-responsive-device="pc"]');
  const iphoneTile = page.locator('[data-responsive-device="iphone"]');
  await expect(pcTile.locator("img.snapshot-surface")).toBeVisible();
  await expect(iphoneTile.locator("iframe")).toBeVisible();

  // Bug 1 check: annotate directly on live iPhone card.
  // It MUST inspect the live iPhone iframe, NOT the PC snapshot dom-map!
  const hitsBefore = pcDomMapHits;
  await page.getByRole("button", { name: "コメントツール" }).click();
  const iphoneBox = (await iphoneTile.locator(".overlay").boundingBox())!;
  await page.mouse.click(iphoneBox.x + iphoneBox.width * 0.5, iphoneBox.y + iphoneBox.height * 0.3);
  const dialog = page.getByRole("dialog", { name: /コメント #1/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "フィードバック" }).fill("iPhoneライブDOM確認");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();

  expect(pcDomMapHits).toBe(hitsBefore);
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  const promptText = await page.getByLabel("Agent へのプロンプト").inputValue();
  expect(promptText).toContain("iPhoneライブDOM確認");
  expect(promptText).not.toContain("#pc-snapshot-hero");
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  // Bug 2 check: snapshot iPhone in responsive mode -> stored in deviceSnapshots.iphone,
  // MUST NOT overwrite PC snapshot or normal board desktop snapshot!
  await iphoneTile.getByRole("button", { name: /メニュー/ }).click();
  await page.getByRole("button", { name: "静止画＋DOM 解析に切替" }).click();
  await expect(iphoneTile.locator("img.snapshot-surface")).toBeVisible();
  await expect(pcTile.locator("img.snapshot-surface")).toBeVisible();
  await expect(iphoneTile.locator("img.snapshot-surface")).toHaveAttribute("src", /mobile-snap-2/);
  await expect(pcTile.locator("img.snapshot-surface")).toHaveAttribute("src", /desktop-snap-1/);

  // Exit responsive expansion -> normal board Candidate A STILL shows desktop-snap-1 (1440x900).
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await expect(candA.locator("img.snapshot-surface")).toHaveAttribute("src", /desktop-snap-1/);

  // Re-enter responsive expansion -> iPhone still has mobile-snap-2; reverting iPhone to live
  // leaves PC's desktop-snap-1 intact!
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await expect(iphoneTile.locator("img.snapshot-surface")).toHaveAttribute("src", /mobile-snap-2/);
  await iphoneTile.getByRole("button", { name: /メニュー/ }).click();
  await page.getByRole("button", { name: "ライブ表示に戻す" }).click();
  await expect(iphoneTile.locator("iframe")).toBeVisible();
  await expect(pcTile.locator("img.snapshot-surface")).toHaveAttribute("src", /desktop-snap-1/);
});

test("unified CanvasSurface fixes Bug 3 & Bug 4: mark scoping, inspector jump, cross-device guard, and diagnostic merge", async ({
  page,
}) => {
  await page.route("**/api/pw/capture", async (route) => {
    const body = route.request().postDataJSON() as {
      url?: string;
      viewport?: { width: number; height: number };
    };
    const vp = body.viewport ?? { width: 1440, height: 900 };
    const isMobile = vp.width < 500;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        finalUrl: body.url || page.url(),
        scroll: { x: 0, y: 0 },
        diagnostics: [
          {
            kind: "a11y",
            severity: "error",
            message: isMobile ? "Mobile overflow error" : "Desktop heading error",
            selector: isMobile ? ".mobile-banner" : ".desktop-header",
            rect: { x: 20, y: 20, width: 120, height: 40 },
          },
        ],
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();

  const pcTile = page.locator('[data-responsive-device="pc"]');
  const iphoneTile = page.locator('[data-responsive-device="iphone"]');

  // Bug 4a: while editing a PC rectangle, dragging on iPhone MUST NOT add a shape to the PC mark.
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await drag(page, pcTile.locator(".overlay"), [0.2, 0.2], [0.5, 0.45]);
  const pcEditor = page.getByRole("dialog", { name: /四角形 #1/ });
  await expect(pcEditor).toBeVisible();
  await drag(page, iphoneTile.locator(".overlay"), [0.2, 0.2], [0.7, 0.5]);
  await expect(pcEditor.locator(".shape-chip")).toHaveCount(0);
  await pcEditor.getByRole("textbox", { name: "フィードバック" }).fill("PC専用マーク");
  await pcEditor.getByRole("button", { name: "保存", exact: true }).click();

  // Create an iPhone-specific comment mark.
  await page.getByRole("button", { name: "コメントツール" }).click();
  const iphoneBox = (await iphoneTile.locator(".overlay").boundingBox())!;
  await page.mouse.click(iphoneBox.x + iphoneBox.width * 0.5, iphoneBox.y + iphoneBox.height * 0.4);
  const iphoneEditor = page.getByRole("dialog", { name: /コメント #2/ });
  await iphoneEditor.getByRole("textbox", { name: "フィードバック" }).fill("iPhone専用マーク");
  await iphoneEditor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(iphoneTile.locator(".mark-pin")).toHaveCount(1);

  // Bug 3 check: exit responsive expansion -> desktop card MUST NOT project iPhone mark onto desktop!
  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  const candA = page.getByRole("article", { name: /^候補 A / });
  // Normal board default is 1280x800 (not 393x852 and not 1440x900), so neither mismatched device mark bleeds onto it.
  await expect(candA.locator(".mark-pin")).toHaveCount(0);

  // Clicking the iPhone mark in Inspector automatically switches back to responsive mode on iPhone.
  await page.locator(".note-card", { hasText: "iPhone専用マーク" }).click();
  await expect(page.getByRole("button", { name: "レスポンシブ展開", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("dialog", { name: /コメント #2/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /コメント #2/ })).toHaveCount(0);

  // Bug 4b check: run iPhone diagnostics, then return to normal board and run normal diagnostics ->
  // normal diagnostics MUST NOT wipe iPhone's diagnostics!
  await iphoneTile.getByRole("button", { name: /メニュー/ }).click();
  await page.getByRole("button", { name: "この画面を診断" }).click();
  await expect(page.locator(".inspector")).toContainText("Mobile overflow error");

  await page.getByRole("button", { name: "レスポンシブ展開", exact: true }).click();
  await page.getByRole("button", { name: "候補 A のメニュー" }).click();
  await page.locator(".popup-menu").getByRole("button", { name: "この画面を診断" }).click();
  await expect(page.locator(".inspector")).toContainText("Desktop heading error");
  await expect(page.locator(".inspector")).toContainText("Mobile overflow error");
  // Desktop card pins only the desktop diagnostic (not the mobile one).
  await expect(candA.locator(".diag-pin")).toHaveCount(1);
});
