import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";

// This scrolling photo fixture exercises off-screen annotations and image capture.
async function openJournalFixture(page: Page) {
  const variants = ["Immersive", "Editorial", "Field Notes", "Panorama"].map((name, i) => ({
    id: "abcd"[i],
    name,
    url: "/demo/index.html?variant=" + "abcd"[i],
  }));
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({ json: { project: "Alpine Journal", variants } }),
  );
  await page.goto("/");
}

test("FHD grid, draw on scaled preview, persist, edit, undo and choose", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.locator(".candidate")).toHaveCount(4);
  const f = page.frameLocator("iframe").first();
  await expect(f.locator("output")).toHaveText("0");
  expect(await f.locator("body").evaluate((el) => el.ownerDocument.defaultView!.innerWidth)).toBe(
    1920,
  );
  await page.screenshot({ path: info.outputPath("board.png") });
  await page.getByRole("button", { name: "四角形ツール" }).click();
  const overlay = page.locator(".overlay").nth(2),
    box = (await overlay.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.65, { steps: 5 });
  await page.mouse.up();
  const editor = page.getByRole("dialog", { name: /四角形/ });
  await expect(editor).toHaveAttribute("data-layout", "edge");
  await page.getByRole("textbox", { name: "フィードバック", exact: true }).fill("余白を24pxに変更");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await page.getByLabel("採用候補", { exact: true }).selectOption("c");
  await page.reload();
  await expect(page.getByLabel("採用候補", { exact: true })).toHaveValue("c");
  await page
    .locator(".notes-list")
    .getByRole("button", { name: /余白を24pxに変更/ })
    .click();
  await expect(editor).toHaveAttribute("data-layout", "edge");
  await page.getByRole("textbox", { name: "フィードバック", exact: true }).fill("余白を32pxに変更");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(
    page.locator(".notes-list").getByRole("button", { name: /余白を24pxに変更/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "やり直す" }).click();
  await expect(
    page.locator(".notes-list").getByRole("button", { name: /余白を32pxに変更/ }),
  ).toBeVisible();
});
test("inspect underlying element, pass input through, export a real PNG and prompt", async ({
  page,
}, info) => {
  await openJournalFixture(page);
  await page.getByRole("button", { name: "要素を調べるツール" }).click();
  await page
    .locator(".overlay")
    .first()
    .click({ position: { x: 50, y: 50 } });
  await expect(page.locator(".measurement dl")).toContainText("padding");
  await page.getByRole("switch", { name: "注釈モード" }).click();
  await page.frameLocator("iframe").first().getByRole("link", { name: "Read the story" }).click();
  await expect
    .poll(async () =>
      page
        .frames()
        .find((f) => f.url().includes("variant=a"))
        ?.url(),
    )
    .toContain("#story");
  const reference = await page.locator(".preview-window").nth(1).screenshot();
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.locator("img.export-preview")).toBeVisible({ timeout: 25000 });
  // Compare the rendered page with the corresponding PNG tile. A valid PNG
  // can still be missing the target document's stylesheets or photographs.
  const pixelError = await page
    .locator(".export-preview")
    .evaluate(async (img: HTMLImageElement, base64: string) => {
      const reference = new Image();
      reference.src = "data:image/png;base64," + base64;
      await reference.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 45;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(reference, 0, 0, 80, 45);
      const expected = ctx.getImageData(0, 0, 80, 45).data;
      const cell = (img.naturalWidth - 3 * 18) / 2;
      ctx.drawImage(img, cell + 36, 70, cell, Math.round((cell * 1080) / 1920), 0, 0, 80, 45);
      const actual = ctx.getImageData(0, 0, 80, 45).data;
      return actual.reduce((sum, n, i) => sum + Math.abs(n - expected[i]), 0) / actual.length;
    }, reference.toString("base64"));
  expect(pixelError).toBeLessThan(12);
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/Immersive[\s\S]*Panorama/);
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/表示範囲外/);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "PNG を保存" }).click();
  const file = info.outputPath("export.png");
  await (await download).saveAs(file);
  const png = await readFile(file);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect(png.byteLength).toBeGreaterThan(100000);
});
test("cross-origin component bridge measures the live DOM and captures changed UI", async ({
  page,
  request,
  baseURL,
}) => {
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<body style="background:#274563"><button id="component" style="font-size:60px" onclick="this.textContent=42">Component</button><script defer src="${baseURL}/scope-bridge.js" data-scope-origin="${baseURL}"></script>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const config = await (await request.get("/scope.config.json")).json();
    await page.route("**/scope.config.json", (r) =>
      r.fulfill({
        json: {
          ...config,
          variants: [{ id: "external", name: "Component", url }],
          shortcuts: { comment: "p" },
        },
      }),
    );
    await page.goto("/");
    await page.getByRole("switch").click();
    await page.frameLocator("iframe").getByRole("button").click();
    await expect(page.frameLocator("iframe").getByRole("button")).toHaveText("42");
    await page.keyboard.press("m");
    await expect(page.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    const inspectBtn = page.getByRole("button", { name: "要素を調べるツール" });
    await expect(inspectBtn).toBeEnabled();
    await inspectBtn.click();
    await page.locator(".overlay").click({ position: { x: 12, y: 10 } });
    await expect(page.locator(".measurement code")).toHaveText("#component");
    await page.keyboard.press("p");
    await expect(page.getByRole("button", { name: "コメントツール" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
    await expect(page.locator(".export-preview")).toBeVisible({ timeout: 20000 });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
test("add a candidate, focus it, restore grid, and fit a narrow screen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "候補を追加", exact: true }).click();
  await page.getByLabel("候補名").fill("Header test");
  await page.getByLabel("プレビュー URL").fill("/demo/index.html?variant=c");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await page.getByRole("button", { name: "単体", exact: true }).click();
  await expect(page.locator(".tile .candidate-title")).toHaveText(/Header test/);
  await page.getByRole("button", { name: "キャンバス", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".tile")).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
test("select and resize a rectangle without obscuring it, then cancel a drawing gesture", async ({
  page,
}) => {
  await openJournalFixture(page);
  const candidate = page.getByRole("article", { name: "候補 A Immersive" });
  const shape = candidate.locator(".shape.rectangle");
  await shape.click({ position: { x: 18, y: 18 } });
  await expect(candidate.locator(".comment-bubble")).toHaveCount(0);
  await expect(page.locator(".note-card.active")).toContainText("余白");
  const before = (await shape.boundingBox())!,
    handle = (await candidate.locator("[data-handle=se]").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 30, handle.y + 15);
  await page.mouse.up();
  expect((await shape.boundingBox())!.width).toBeGreaterThan(before.width + 15);
  await page.getByRole("button", { name: "元に戻す" }).click();
  expect((await shape.boundingBox())!.width).toBeCloseTo(before.width, 0);
  await page.keyboard.press("r");
  const box = (await candidate.locator(".overlay").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 25);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 55);
  await page.keyboard.press("m");
  await page.mouse.up();
  await expect(page.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".note-card")).toHaveCount(3);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("no config opens the demo and disabled bindings preserve the selected tool", async ({
  page,
}) => {
  await page.route("**/scope.config.json", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/");
  await expect(page.locator(".candidate")).toHaveCount(4);
  await expect(page.frameLocator("iframe").nth(3).locator("output")).toHaveText("0");
  await page.unroute("**/scope.config.json");
  await page.route("**/scope.config.json", (r) => r.fulfill({ json: { shortcuts: false } }));
  await page.reload();
  await expect(page.getByRole("button", { name: "選択ツール" })).toBeVisible();
  await page.keyboard.press("r");
  await expect(page.getByRole("button", { name: "選択ツール" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("four identical counters operate independently and the chosen copy is identifiable in the export", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("switch", { name: "注釈モード" }).click();
  const frames = page.frameLocator(".preview-window iframe");
  for (let i = 0; i < 4; i++) {
    await expect(frames.nth(i).getByRole("status", { name: "カウント" })).toHaveText("0");
    await expect(frames.nth(i).getByRole("button", { name: "1 増やす" })).toBeVisible();
  }
  const a = frames.first(),
    b = frames.nth(1);
  await a.getByRole("button", { name: "1 増やす" }).dblclick();
  await expect(a.locator("output")).toHaveText("2");
  await b.getByRole("button", { name: "1 減らす" }).click();
  await expect(b.locator("output")).toHaveText("-1");
  await b.getByRole("button", { name: "リセット" }).click();
  await expect(b.locator("output")).toHaveText("0");
  await expect(a.locator("output")).toHaveText("2");
  await page.getByLabel("採用候補", { exact: true }).selectOption("a");
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.locator("img.export-preview")).toBeVisible({ timeout: 25000 });
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/採用候補: A · Tally/);
});

test("stopwatch runs across mode changes, pauses, resumes and resets independently in each Tally", async ({
  page,
}, info) => {
  const start = new Date("2025-01-01T12:00:00Z");
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto("/");
  await page.getByRole("switch", { name: "注釈モード" }).click();
  const a = page.frameLocator(".preview-window iframe").nth(0);
  const b = page.frameLocator(".preview-window iframe").nth(1);
  const watch = a.getByRole("button", { name: "ストップウォッチモード" });
  const timer = a.getByRole("timer", { name: "経過時間" });
  const center = await watch.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  expect(center.x).toBeGreaterThan(1101);
  expect(center.x).toBeLessThan(1406);
  expect(center.y).toBeGreaterThan(150);
  expect(center.y).toBeLessThan(271);
  await a.getByRole("button", { name: "1 増やす" }).click();
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true");
  await expect(timer).toHaveText("00:00.00");
  await a.getByRole("button", { name: "計測を開始" }).click();
  await page.clock.fastForward(2250);
  await expect(timer).toHaveText(/^00:02\./);
  await a.getByRole("button", { name: "カウンターモード" }).click();
  await expect(a.getByRole("status", { name: "カウント" })).toHaveText("1");
  await page.clock.fastForward(60000);
  await watch.click();
  await a.getByRole("button", { name: "一時停止" }).click();
  await expect(timer).toHaveText(/^01:02\./);
  const paused = await timer.textContent();
  await page.clock.fastForward(8000);
  await expect(timer).toHaveText(paused!);
  await b.getByRole("button", { name: "ストップウォッチモード" }).click();
  await expect(b.getByRole("timer")).toHaveText("00:00.00");
  await a.getByRole("button", { name: "計測を再開" }).click();
  await page.clock.fastForward(3000);
  await expect(timer).toHaveText(/^01:05\./);
  await page
    .locator(".preview-window")
    .first()
    .screenshot({ path: info.outputPath("stopwatch.png") });
  await a.getByRole("button", { name: "リセット" }).click();
  await page.clock.fastForward(1000);
  await expect(timer).toHaveText("00:00.00");
  await expect(a.getByRole("button", { name: "計測を開始" })).toBeVisible();
  await a.getByRole("button", { name: "カウンターモード" }).click();
  await expect(a.getByRole("status", { name: "カウント" })).toHaveText("1");
});

test("review the current Scope board, interact with it, and export its rendered candidates", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByLabel("採用候補", { exact: true }).selectOption("c");
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.getByRole("link", { name: "Scope を開く", exact: true }).click();
  await expect(page).toHaveURL(/review=scope/);
  const inner = page.frameLocator('iframe[title="A · Scope プレビュー"]');
  await expect(inner.locator(".gallery-grid")).toBeVisible();

  const outerSwitch = page.getByRole("switch", { name: "注釈モード" });
  await outerSwitch.click();
  await inner.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await expect(inner.getByLabel("採用候補", { exact: true })).toHaveValue("c");
  await inner.getByRole("switch", { name: "注釈モード" }).click();
  await inner.frameLocator("iframe").first().getByRole("button", { name: "1 増やす" }).click();
  await expect(inner.frameLocator("iframe").first().locator("output")).toHaveText("1");
  await inner.getByRole("button", { name: "キャンバス", exact: true }).press("m");
  await expect(inner.getByRole("switch", { name: "注釈モード" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(outerSwitch).toHaveAttribute("aria-checked", "false");

  await page.getByRole("button", { name: "要素を調べるツール" }).click();
  const heading = (await inner
    .getByRole("heading", { name: "インスペクター", exact: true })
    .boundingBox())!;
  await page.mouse.click(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await expect(page.locator(".measurement")).toContainText("src/Inspector.tsx");
  await page.getByRole("button", { name: "この要素に注釈" }).click();
  await expect(page.getByRole("dialog", { name: /四角形/ })).toHaveAttribute("data-layout", "edge");
  await page
    .getByRole("textbox", { name: "フィードバック", exact: true })
    .fill("Scope の見出しを調整");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await expect(inner.locator(".note-card")).toHaveCount(0);

  const preview = inner.locator(".preview-window").first();
  const reference = (await preview.screenshot()).toString("base64");
  const bounds = await preview.evaluate((el) => el.getBoundingClientRect().toJSON());
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  await expect(page.getByLabel("Agent へのプロンプト")).toHaveValue(/src\/Inspector\.tsx/);
  const png = page.locator(".export-preview");
  await expect(png).toBeVisible({ timeout: 25000 });
  await png.screenshot({ path: info.outputPath("scope-in-scope.png") });
  // Verify the live inner iframe survived DOM-to-image capture, including its scale and position.
  const error = await png.evaluate(
    async (el: HTMLImageElement, { reference, bounds }) => {
      const expected = new Image();
      expected.src = "data:image/png;base64," + reference;
      await expected.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 45;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(expected, 0, 0, 80, 45);
      const pixels = ctx.getImageData(0, 0, 80, 45).data,
        scale = (el.naturalWidth - 36) / 1920;
      ctx.drawImage(
        el,
        18 + bounds.x * scale,
        70 + bounds.y * scale,
        bounds.width * scale,
        bounds.height * scale,
        0,
        0,
        80,
        45,
      );
      const actual = ctx.getImageData(0, 0, 80, 45).data;
      return pixels.reduce((sum, n, i) => sum + Math.abs(n - actual[i]), 0) / pixels.length;
    },
    { reference, bounds },
  );
  expect(error).toBeLessThan(12);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.getByRole("link", { name: "Tally を開く", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(0);
  await page.getByRole("link", { name: "ワークスペース一覧" }).click();
  await page.getByRole("link", { name: "Scope を開く", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveText(/Scope の見出しを調整/);
});

test("a self-referencing project stops embedding further Scope boards", async ({ page }) => {
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        project: "Recursive",
        variants: [{ id: "self", name: "Self", url: "/?nested=self" }],
      },
    }),
  );
  await page.goto("/?review=scope");
  const inner = page.frameLocator("iframe");
  await page.getByRole("switch").click();
  await inner.getByRole("link", { name: "Recursive を開く", exact: true }).click();
  await expect(inner.frameLocator("iframe").getByText(/入れ子を終了/)).toBeVisible();
  expect(page.frames()).toHaveLength(3);
});

for (const mode of ["side", "bar", "edge", "later"]) {
  test("rectangle outline stays clear throughout the " + mode + " flow", async ({ page }) => {
    await page.goto("/?review=scope&rect=" + mode);
    const preview = page.locator(".preview-window").first();
    await expect(preview).toBeVisible();
    const area = (await preview.boundingBox())!;
    async function draw() {
      await page.getByRole("button", { name: "四角形ツール" }).click();
      await page.mouse.move(
        area.x + (area.width * 728) / 1920,
        area.y + (area.height * 337) / 1080,
      );
      await page.mouse.down();
      await page.mouse.move(
        area.x + (area.width * 1190) / 1920,
        area.y + (area.height * 760) / 1080,
        { steps: 8 },
      );
      await page.mouse.up();
    }
    await draw();
    const editor = page.getByRole("dialog", { name: /四角形/ });
    const outline = page.locator(".shape.rectangle").first();
    async function checkClear() {
      await expect(editor).toBeVisible();
      await expect(outline).toBeVisible();
      const box = (await outline.boundingBox())!,
        card = (await editor.boundingBox())!;
      expect(Math.abs((box.width / area.width) * 1920 - 462)).toBeLessThan(4);
      expect(Math.abs((box.height / area.height) * 1080 - 423)).toBeLessThan(4);
      expect(
        box.x + box.width <= card.x ||
          card.x + card.width <= box.x ||
          box.y + box.height <= card.y ||
          card.y + card.height <= box.y,
      ).toBe(true);
    }
    await checkClear();
    await page.keyboard.press("Escape");
    await expect(outline).toHaveCount(0);
    await expect(page.locator(".note-card")).toHaveCount(0);
    await draw();
    if (mode === "later") {
      await editor.getByRole("button", { name: "枠を保存" }).click();
      await page.locator(".note-card").click();
    }
    await editor.getByRole("textbox", { name: "フィードバック" }).fill("四隅の位置を確認");
    await checkClear();
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".note-card")).toHaveText(/四隅の位置を確認/);
    await page.keyboard.press("v");
    await outline.click({ position: { x: 10, y: 10 } });
    await expect(page.locator(".comment-bubble")).toHaveCount(0);
    await page.locator(".mark-pin").click();
    await checkClear();
    await editor.getByRole("button", { name: "キャンセル" }).click();
    await page.reload();
    await expect(page.locator(".note-card")).toHaveText(/四隅の位置を確認/);
  });
}

test("rectangle comparison board shows four loaded recordings linked to their live trials", async ({
  page,
}) => {
  await page.goto("/?review=rectangles");
  await expect(page.locator(".candidate")).toHaveCount(4);
  for (const [i, mode] of ["side", "bar", "edge", "later"].entries()) {
    const replay = page.frameLocator(".preview-window iframe").nth(i);
    await expect(replay.getByRole("img")).toBeVisible();
    await expect
      .poll(() => replay.locator("img").evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(600);
    await expect(replay.getByRole("link", { name: "この案を試す" })).toHaveAttribute(
      "href",
      "/?review=scope&rect=" + mode,
    );
  }
});

test("accidental clicks disarm tools; comments remain sharp, support multiline save and quick undoable deletion", async ({
  page,
}, info) => {
  await page.goto("/?review=scope");
  const tool = page.getByRole("button", { name: "四角形ツール" });
  const arrow = page.getByRole("button", { name: "選択ツール" });
  const layer = page.locator(".overlay").first();
  await tool.click();
  await tool.click();
  await expect(arrow).toHaveAttribute("aria-pressed", "true");
  await tool.click();
  await layer.click({ position: { x: 35, y: 35 } });
  await expect(arrow).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("c");
  const canvas = (await layer.boundingBox())!;
  await layer.click({
    position: { x: (canvas.width * 1460) / 1920, y: (canvas.height * 688) / 1080 },
  });
  const editor = page.getByRole("dialog", { name: /コメント #/ }),
    input = editor.getByRole("textbox");
  await expect(editor).toBeVisible();
  expect(await editor.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter)).toBe(
    "none",
  );
  await expect(layer.locator(".mark-pin")).toBeVisible();
  await expect(editor.locator(".newline-hint")).toContainText("改行");
  await expect(editor.getByRole("button", { name: "保存", exact: true })).toContainText(
    /(Ctrl|⌘)\+Enter/,
  );
  await input.fill("1行目");
  await input.press("Enter");
  await page.keyboard.insertText("2行目");
  await expect(input).toHaveValue("1行目\n2行目");
  await page.screenshot({ path: info.outputPath("comment-editor.png") });
  await input.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true });
  await expect(editor).toBeVisible();
  await input.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect(arrow).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".note-card p")).toHaveText("1行目\n2行目");
  await page.keyboard.press("Delete");
  await expect(page.locator(".note-card")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".note-card")).toHaveCount(1);
  await page.getByRole("button", { name: "注釈 #1 を削除" }).click();
  await expect(page.locator(".note-card")).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await page.keyboard.press("c");
  await layer.click({ position: { x: 60, y: 55 } });
  await expect(editor).toBeVisible();
  await page.mouse.click(8, 8);
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".note-card")).toHaveCount(1);
});

test("arrow, ellipse, and text tools open the sharp anchored editor without blurring the background", async ({
  page,
}) => {
  await page.goto("/?review=scope");
  const layer = page.locator(".overlay").first();
  await expect(layer).toBeVisible();
  const area = (await layer.boundingBox())!;

  async function expectNoOverlap(
    target: { x: number; y: number; width: number; height: number },
    card: { x: number; y: number; width: number; height: number },
  ) {
    expect(
      target.x + target.width <= card.x ||
        card.x + card.width <= target.x ||
        target.y + target.height <= card.y ||
        card.y + card.height <= target.y,
    ).toBe(true);
  }

  // Arrow
  await page.getByRole("button", { name: "矢印ツール" }).click();
  await page.mouse.move(area.x + area.width * 0.2, area.y + area.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.42, area.y + area.height * 0.42, { steps: 6 });
  await page.mouse.up();
  const arrowDialog = page.getByRole("dialog", { name: /矢印 #1/ });
  await expect(arrowDialog).toBeVisible();
  await expect(arrowDialog).toHaveAttribute("data-layout", "edge");
  expect(
    await arrowDialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter),
  ).toBe("none");
  await expect(layer.locator(".arrow-layer line")).toBeVisible();
  await expect(layer.locator(".comment-bubble")).toHaveCount(0);
  await expectNoOverlap(
    (await layer.locator(".arrow-layer line").boundingBox())!,
    (await arrowDialog.boundingBox())!,
  );
  await arrowDialog.getByRole("textbox", { name: "フィードバック" }).fill("矢印の向きを確認");
  await arrowDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(arrowDialog).toHaveCount(0);
  await expect(page.locator(".note-card").filter({ hasText: "矢印の向きを確認" })).toBeVisible();

  // Ellipse
  await page.getByRole("button", { name: "楕円ツール" }).click();
  await page.mouse.move(area.x + area.width * 0.52, area.y + area.height * 0.24);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.72, area.y + area.height * 0.48, { steps: 6 });
  await page.mouse.up();
  const ellipseDialog = page.getByRole("dialog", { name: /楕円 #2/ });
  const ellipse = layer.locator(".shape.ellipse");
  await expect(ellipseDialog).toBeVisible();
  await expect(ellipseDialog).toHaveAttribute("data-layout", "edge");
  expect(
    await ellipseDialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter),
  ).toBe("none");
  await expect(ellipse).toBeVisible();
  await expect(ellipseDialog.locator(".rect-heading code")).toContainText("px");
  await expect(layer.locator(".comment-bubble")).toHaveCount(0);
  await expectNoOverlap((await ellipse.boundingBox())!, (await ellipseDialog.boundingBox())!);
  await ellipseDialog.getByRole("textbox", { name: "フィードバック" }).fill("丸で囲った箇所を調整");
  await ellipseDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(ellipseDialog).toHaveCount(0);
  await expect(layer.locator(".comment-bubble")).toHaveCount(0);

  // Text tool is omitted from the dock (Agent-first review uses comments and shapes).
  await expect(page.getByRole("button", { name: "テキストツール" })).toHaveCount(0);

  // Re-editing an existing ellipse from its pin also stays sharp and unblurred
  await layer.locator(".mark-pin", { hasText: "2" }).click();
  await expect(ellipseDialog).toBeVisible();
  expect(
    await ellipseDialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter),
  ).toBe("none");
  await ellipseDialog.getByRole("button", { name: "キャンセル" }).click();
});

test("infinite canvas pans, zooms, moves a live candidate, and draws in its original viewport", async ({
  page,
}, info) => {
  await page.goto("/");
  const live = page.frameLocator(".preview-window iframe").first();
  await page.getByRole("switch", { name: "注釈モード" }).click();
  await live.getByRole("button", { name: "1 増やす" }).click();
  const free = page.getByRole("button", { name: "キャンバス", exact: true });
  await free.click();
  await expect(live.locator("output")).toHaveText("1");
  const stage = page.locator(".infinite-stage"),
    tile = stage.locator(".tile").first(),
    grid = stage.locator(".board-grid");
  const scene = (await stage.boundingBox())!;
  const origin = (await tile.boundingBox())!;
  await page.getByRole("button", { name: "手のひらで移動" }).click();
  await page.mouse.move(origin.x + 40, origin.y + 60);
  await page.mouse.down();
  await page.mouse.move(origin.x + 120, origin.y + 95, { steps: 8 });
  await page.mouse.up();
  const panned = (await tile.boundingBox())!;
  expect(panned.x - origin.x).toBeCloseTo(80, 0);
  expect(panned.y - origin.y).toBeCloseTo(35, 0);
  await page.getByRole("button", { name: "手のひらで移動" }).click();
  await page.getByRole("button", { name: "拡大", exact: true }).click();
  expect((await tile.boundingBox())!.width).toBeGreaterThan(origin.width * 1.2);
  const old = await grid.evaluate((el) => getComputedStyle(el).transform);
  await page.mouse.move(scene.x + 4, scene.y + 4);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => grid.evaluate((el) => getComputedStyle(el).transform)).not.toBe(old);
  await page.getByRole("button", { name: "全体表示" }).click();
  const header = tile.locator(".candidate-title"),
    h = (await header.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 48, h.y + h.height / 2 + 25, { steps: 5 });
  await page.mouse.up();
  const savedLeft = await tile.evaluate((el) => el.style.left);
  expect(parseFloat(savedLeft)).toBeGreaterThan(30);

  await page.getByRole("button", { name: "手のひらで移動" }).click();
  await page.getByRole("button", { name: "四角形ツール" }).click();
  await expect(page.getByRole("button", { name: "手のひらで移動" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const layer = tile.locator(".overlay"),
    box = (await layer.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 7 });
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: /四角形/ });
  const numbers = (await dialog.locator(".rect-heading code").innerText())
    .match(/\d+/g)!
    .map(Number);
  expect(Math.abs(numbers[0] - 768)).toBeLessThan(9);
  expect(Math.abs(numbers[1] - 540)).toBeLessThan(9);
  await dialog.getByRole("textbox").fill("ズーム後の位置");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("button", { name: "選択ツール" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.screenshot({ path: info.outputPath("infinite-canvas.png") });
  await page.getByRole("button", { name: "単体", exact: true }).click();
  await expect(live.locator("output")).toHaveText("1");
  await page.reload();
  await free.click();
  expect(await tile.evaluate((el) => el.style.left)).toBe(savedLeft);
  await expect(page.locator(".note-card")).toHaveText(/ズーム後の位置/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "全体表示" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("?config= loads a same-origin board config in the live Scope UI", async ({ page }) => {
  await page.route(
    (url) => url.pathname === "/artifacts/sample-board/scope.config.json",
    (r) =>
      r.fulfill({
        json: {
          project: "Sample Artifact Board",
          viewport: { width: 1280, height: 800 },
          variants: [
            { id: "v1", name: "First", url: "/counter/" },
            { id: "v2", name: "Second", url: "/counter/" },
          ],
        },
      }),
  );
  await page.goto("/?config=/artifacts/sample-board/scope.config.json");
  await expect(page.locator(".breadcrumb strong")).toHaveText("Sample Artifact Board");
  await expect(page.locator(".candidate")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "キャンバス", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("cross-origin page without scope-bridge.js can be captured via current-tab screenshot fallback", async ({
  page,
  request,
}) => {
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<body style="background:#1b4d3e;color:#fff;font-size:48px">BIM Map</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const config = await (await request.get("/scope.config.json")).json();
    await page.route("**/scope.config.json", (r) =>
      r.fulfill({
        json: {
          ...config,
          project: "BIM Map Review",
          variants: [{ id: "bim", name: "Claude · BIMを地図に", url }],
        },
      }),
    );
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getDisplayMedia: async () => {
            const c = document.createElement("canvas");
            c.width = window.innerWidth;
            c.height = window.innerHeight;
            const ctx = c.getContext("2d")!;
            ctx.fillStyle = "#1b4d3e";
            ctx.fillRect(0, 0, c.width, c.height);
            return c.captureStream(10);
          },
        },
      });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
    await expect(page.getByRole("button", { name: "このタブから直接スクショを撮る" })).toBeVisible({
      timeout: 20000,
    });
    await page.getByRole("button", { name: "このタブから直接スクショを撮る" }).click();
    await expect(page.locator("img.export-preview")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("html")).not.toHaveClass(/scope-tab-capturing/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("layout highlight badge renders outside the box and flips or clamps near edges", async ({
  page,
  request,
}) => {
  const config = await (await request.get("/scope.config.json")).json();
  await page.route("**/layout-badge-fixture.html", (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html><body style="margin:0;position:relative;width:1280px;height:720px;background:#fff">
        <div id="full" style="position:absolute;inset:0"></div>
        <span id="top" style="position:absolute;left:200px;top:0;width:120px;height:48px;display:block;background:#eef">Top</span>
        <span id="mid" style="position:absolute;left:240px;top:260px;width:111px;height:225px;display:block;background:#efe">Mid</span>
        <span id="right" style="position:absolute;left:1190px;top:260px;width:80px;height:60px;display:block;background:#fee">Right</span>
      </body></html>`,
    }),
  );
  await page.route("**/scope.config.json", (r) =>
    r.fulfill({
      json: {
        ...config,
        project: "Layout Badge Test",
        viewport: { width: 1280, height: 720 },
        variants: [{ id: "single", name: "Fixture", url: "/layout-badge-fixture.html" }],
      },
    }),
  );

  await page.goto("/");
  await page.getByRole("button", { name: "要素を調べるツール" }).click();

  const overlay = page.locator(".overlay").first();
  const highlight = page.locator(".element-highlight");
  const badge = page.locator(".element-highlight span");
  const ovBox = (await overlay.boundingBox())!;

  const clickAtViewport = async (vx: number, vy: number) => {
    await overlay.click({
      position: {
        x: (vx / 1280) * ovBox.width,
        y: (vy / 720) * ovBox.height,
      },
    });
  };

  // 1. Mid-page element: badge sits outside above the highlight rectangle.
  await clickAtViewport(295, 340);
  await expect(page.locator(".measurement code")).toHaveText("#mid");
  await expect(badge).toHaveAttribute("data-placement", "top");
  await expect(badge).toContainText("span · 111 × 225");
  const midBox = (await highlight.boundingBox())!;
  const midBadge = (await badge.boundingBox())!;
  expect(midBadge.y + midBadge.height).toBeLessThanOrEqual(midBox.y + 0.5);
  expect(midBadge.y).toBeGreaterThanOrEqual(ovBox.y - 0.5);
  expect(midBadge.x).toBeGreaterThanOrEqual(ovBox.x - 0.5);

  // 2. Top-edge element: flips outside below the highlight rectangle so interior stays clear.
  await clickAtViewport(250, 20);
  await expect(page.locator(".measurement code")).toHaveText("#top");
  await expect(badge).toHaveAttribute("data-placement", "bottom");
  const topBox = (await highlight.boundingBox())!;
  const topBadge = (await badge.boundingBox())!;
  expect(topBadge.y).toBeGreaterThanOrEqual(topBox.y + topBox.height - 0.5);
  expect(topBadge.y + topBadge.height).toBeLessThanOrEqual(ovBox.y + ovBox.height + 0.5);

  // 3. Right-edge element: stays outside above, clamped inside overlay right edge.
  await clickAtViewport(1230, 290);
  await expect(page.locator(".measurement code")).toHaveText("#right");
  await expect(badge).toHaveAttribute("data-placement", "top");
  const rightBox = (await highlight.boundingBox())!;
  const rightBadge = (await badge.boundingBox())!;
  expect(rightBadge.y + rightBadge.height).toBeLessThanOrEqual(rightBox.y + 0.5);
  expect(rightBadge.x + rightBadge.width).toBeLessThanOrEqual(ovBox.x + ovBox.width + 0.5);

  // 4. Full-viewport element: falls back inside when neither top nor bottom has outside room.
  await clickAtViewport(600, 600);
  await expect(page.locator(".measurement code")).toHaveText("#full");
  await expect(badge).toHaveAttribute("data-placement", "inside");
  const fullBadge = (await badge.boundingBox())!;
  expect(fullBadge.y).toBeGreaterThanOrEqual(ovBox.y - 0.5);
  expect(fullBadge.y + fullBadge.height).toBeLessThanOrEqual(ovBox.y + ovBox.height + 0.5);
});

test("dock inspect tool disables on unbridged cross-origin, disarms on candidate switch, and coexists with notes/diagnostics", async ({
  page,
  request,
}) => {
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<body style="margin:0;background:#1e293b;color:#fff;padding:24px"><h1>No Bridge</h1></body>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const crossUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const config = await (await request.get("/scope.config.json")).json();
    await page.route("**/scope.config.json", (r) =>
      r.fulfill({
        json: {
          ...config,
          project: "Inspect Gate Test",
          viewport: { width: 1280, height: 720 },
          variants: [
            { id: "local", name: "Same Origin", url: "/counter/" },
            { id: "remote", name: "No Bridge", url: crossUrl },
          ],
        },
      }),
    );

    await page.goto("/");
    const inspectBtn = page.getByRole("button", { name: "要素を調べるツール" });

    // Candidate A (same-origin) enables the dock inspect button.
    await expect(inspectBtn).toBeEnabled();
    await expect(page.getByRole("tab", { name: /注釈/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /診断/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /レイアウト/ })).toHaveCount(0);

    // Switch to Diagnostics tab, arm Inspect (I) — Diagnostics tab stays visible alongside Layout slot!
    await page.getByRole("tab", { name: /診断/ }).click();
    await inspectBtn.click();
    await expect(inspectBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("tab", { name: /診断/ })).toHaveAttribute("aria-selected", "true");
    await page
      .getByRole("article", { name: /^候補 A/ })
      .locator(".overlay")
      .click({ position: { x: 100, y: 100 } });
    await expect(page.locator(".measurement")).toBeVisible();
    await expect(page.getByRole("heading", { name: "画面の自動診断" })).toBeVisible();

    // Clicking Candidate B (unbridged cross-origin) activates B, disarms inspect, and disables button (TLA+ ToolNeverArmedWhenDisabled + NoFalseEnable).
    await page
      .getByRole("article", { name: /^候補 B/ })
      .locator(".candidate-title")
      .click();
    await expect(inspectBtn).toBeDisabled({ timeout: 5000 });
    await expect(inspectBtn).toHaveAttribute("aria-pressed", "false");

    // Keyboard shortcut 'i' must NOT arm inspect while disabled.
    await page.keyboard.press("i");
    await expect(inspectBtn).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".layout-slot-status.unavailable")).toContainText("DOM 未接続");

    // Switching back to Candidate A re-enables the button immediately.
    await page
      .getByRole("article", { name: /^候補 A/ })
      .locator(".candidate-title")
      .click();
    await expect(inspectBtn).toBeEnabled();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
