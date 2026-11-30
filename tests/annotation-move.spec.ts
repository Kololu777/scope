import { expect, test, type Locator, type Page } from "@playwright/test";

type Point = { x: number; y: number };
const overlay = (page: Page) => page.locator(".candidate .overlay").first();
const shape = (page: Page, part = 0) => overlay(page).locator('.shape[data-part="' + part + '"]');
const pin = (page: Page) => overlay(page).locator(".mark-pin:not(.part-pin)");
const editor = (page: Page) => page.getByRole("dialog", { name: /四角形 #|コメント #/ });

test.beforeEach(async ({ context, page }) => {
  await context.route("**/scope.config.json", (route) =>
    route.fulfill({
      json: {
        project: "Annotation movement audit",
        viewport: { width: 1000, height: 600 },
        variants: [{ id: "a", name: "Two panels", url: "/move-targets.html" }],
      },
    }),
  );
  await context.route("**/move-targets.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<style>body{display:flex;margin:0}section{width:50vw;height:100vh}</style><section id="left">Left</section><section id="right">Right</section>',
    }),
  );
  await page.goto("/");
  await expect(page.frameLocator(".candidate iframe").first().locator("#left")).toBeVisible();
});

async function at(locator: Locator, x = 0.5, y = 0.5): Promise<Point> {
  return locator.evaluate(
    (el, ratio) => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width * ratio.x, y: box.y + box.height * ratio.y };
    },
    { x, y },
  );
}

async function hold(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

async function drawBox(page: Page, y: number, x = 0.16) {
  const layer = overlay(page);
  await hold(page, await at(layer, x, y), await at(layer, x + 0.18, y + 0.18));
  await page.mouse.up();
}

async function save(page: Page) {
  await editor(page).getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
}

async function makeMark(page: Page, kind: "rectangle" | "comment", parts = 1) {
  const label = kind === "rectangle" ? "四角形" : "コメント";
  await page.getByRole("button", { name: label + "ツール" }).click();
  if (kind === "rectangle") await drawBox(page, 0.2);
  else {
    const p = await at(overlay(page), 0.24, 0.28);
    await page.mouse.click(p.x, p.y);
  }
  await expect(editor(page)).toBeVisible();
  await editor(page).getByRole("textbox").fill("movement audit");
  if (parts >= 2) {
    await drawBox(page, 0.68);
    await expect(shape(page, 1)).toBeVisible();
  }
  if (parts === 3) {
    await drawBox(page, 0.3, 0.7);
    await expect(shape(page, 2)).toBeVisible();
  }
  await save(page);
}

const right = (p: Point, dx: number) => ({ x: p.x + dx, y: p.y });

// Saved coordinates are relative to the preview. Its fitted screen size changes during reload.
async function leftPercent(mark: Locator) {
  return mark.evaluate((el) => parseFloat((el as HTMLElement).style.left));
}

test("changing tools during a new rectangle discards the outline and arms comment", async ({
  page,
}) => {
  await page.getByRole("button", { name: "四角形ツール" }).click();
  const layer = overlay(page);
  const p = await at(layer, 0.24, 0.28);
  await hold(page, p, await at(layer, 0.42, 0.42));
  await expect(shape(page)).toBeVisible();
  await page.keyboard.press("c");
  await page.mouse.up();
  await expect(shape(page)).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "コメントツール" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.mouse.click(p.x, p.y);
  await expect(editor(page)).toHaveAccessibleName(/コメント #1/);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator(".note-card")).toHaveCount(0);
});

test("cancelling the editor after a completed move restores the saved comment", async ({
  page,
}) => {
  await makeMark(page, "comment");
  const before = await leftPercent(pin(page));
  await page.locator(".note-card").click();
  await expect(editor(page)).toBeVisible();
  const start = await at(pin(page));
  await hold(page, start, right(start, 36));
  await page.mouse.up();
  expect((await at(pin(page))).x - start.x).toBeCloseTo(36, 0);
  await editor(page).getByRole("button", { name: "キャンセル" }).click();
  await expect(editor(page)).toHaveCount(0);
  expect(await leftPercent(pin(page))).toBeCloseTo(before, 3);
});

for (const kind of ["rectangle", "comment"] as const) {
  test(
    kind + " moves by the pointer delta, persists and supports undo / redo",
    async ({ page }) => {
      await makeMark(page, kind);
      const mark = kind === "comment" ? pin(page) : shape(page);
      const start = await at(mark);
      const before = await leftPercent(mark);
      await hold(page, start, right(start, 36));
      expect((await at(mark)).x - start.x).toBeCloseTo(36, 0);
      const moved = await leftPercent(mark);
      await page.mouse.up();
      await page.reload();
      await expect(mark).toBeVisible();
      expect(await leftPercent(mark)).toBeCloseTo(moved, 3);
      await page.getByRole("button", { name: "元に戻す" }).click();
      await expect.poll(() => leftPercent(mark)).toBeCloseTo(before, 3);
      await page.getByRole("button", { name: "やり直す" }).click();
      await expect.poll(() => leftPercent(mark)).toBeCloseTo(moved, 3);
    },
  );
}

for (const kind of ["rectangle", "comment"] as const) {
  test("escape during a saved " + kind + " move rolls back on release", async ({ page }) => {
    await makeMark(page, kind);
    const mark = kind === "comment" ? pin(page) : shape(page);
    if (kind === "comment") {
      await page.locator(".note-card").click();
      await expect(editor(page)).toBeVisible();
    }
    const start = await at(mark);
    const before = await leftPercent(mark);
    await hold(page, start, right(start, 36));
    expect((await at(mark)).x - start.x).toBeCloseTo(36, 0);
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
    await page.mouse.up();
    const released = await leftPercent(mark);
    await page.reload();
    await expect(mark).toBeVisible();
    expect(await leftPercent(mark)).toBeCloseTo(released, 3);
    expect(released).toBeCloseTo(before, 3);
  });
}

for (const owner of [true, false]) {
  test(
    (owner ? "owner" : "foreign") + " pointercancel during a comment pin move",
    async ({ page }) => {
      await makeMark(page, "comment");
      const layer = overlay(page);
      await layer.evaluate((el) =>
        el.addEventListener(
          "pointerdown",
          (e) => {
            el.setAttribute("data-audit-pointer", String((e as PointerEvent).pointerId));
          },
          { once: true },
        ),
      );
      const start = await at(pin(page));
      await hold(page, start, right(start, 36));
      expect((await at(pin(page))).x - start.x).toBeCloseTo(36, 0);
      const id = Number(await layer.getAttribute("data-audit-pointer"));
      expect(id).toBeGreaterThan(0);
      await layer.dispatchEvent("pointercancel", { pointerId: owner ? id : id + 1 });
      await page.mouse.up();
      const dx = (await at(pin(page))).x - start.x;
      expect(dx).toBeCloseTo(owner ? 0 : 36, 0);
    },
  );
}

test("loss of capture and release outside allow the next hover without a pressed button", async ({
  page,
}) => {
  await makeMark(page, "rectangle");
  const layer = overlay(page);
  await layer.evaluate((el) =>
    el.addEventListener(
      "gotpointercapture",
      (e) => {
        el.setAttribute("data-audit-pointer", String((e as PointerEvent).pointerId));
      },
      { once: true },
    ),
  );
  const start = await at(shape(page));
  await hold(page, start, right(start, 36));
  expect((await at(shape(page))).x - start.x).toBeCloseTo(36, 0);
  await layer.evaluate((el) =>
    el.releasePointerCapture(Number(el.getAttribute("data-audit-pointer"))),
  );
  await page.mouse.move(8, 8);
  await page.mouse.up();
  await page.mouse.move(start.x + 72, start.y);
  const dx = (await at(shape(page))).x - start.x;
  expect(dx).toBeCloseTo(0, 0);
});

test("undo after moving a reopened rectangle preserves its pre-existing parts", async ({
  page,
}) => {
  await makeMark(page, "rectangle", 3);
  await page.locator(".note-card").click();
  await expect(shape(page, 1)).toBeVisible();
  const before = await at(shape(page));
  const originalLeft = await leftPercent(shape(page));
  await hold(page, before, right(before, 36));
  await page.mouse.up();
  expect((await at(shape(page))).x - before.x).toBeCloseTo(36, 0);
  await expect(editor(page).getByRole("textbox")).not.toBeFocused();
  await page.keyboard.press("Control+z");
  const editingPieces = await overlay(page).locator(".shape").count();
  await save(page);
  await page.reload();
  await expect(shape(page)).toBeVisible();
  const result = {
    editingPieces,
    savedPieces: await overlay(page).locator(".shape").count(),
    restoredPosition: Math.abs((await leftPercent(shape(page))) - originalLeft) < 0.001,
  };
  expect(result).toEqual({ editingPieces: 3, savedPieces: 3, restoredPosition: true });
});

test("releasing a move leaves a concurrent change to a different part intact", async ({
  page,
  context,
}) => {
  let syncedSecondaryX = 0;
  page.on("websocket", (ws) => {
    if (!ws.url().endsWith("/api/ws")) return;
    ws.on("framereceived", ({ payload }) => {
      const message = JSON.parse(payload.toString());
      if (message.type === "board.sync") {
        syncedSecondaryX = message.board.marks[0]?.extra?.[0]?.start.x ?? 0;
      }
    });
  });
  await page.reload();
  await makeMark(page, "rectangle", 2);
  const other = await context.newPage();
  await other.goto("/");
  await expect(shape(other, 1)).toBeVisible();
  const width = await overlay(page).evaluate((el) => el.getBoundingClientRect().width);
  await expect
    .poll(() => overlay(other).evaluate((el) => el.getBoundingClientRect().width))
    .toBeCloseTo(width, 0);
  const first = await at(shape(page));
  const second = await at(shape(other, 1));
  await hold(page, first, right(first, 36));
  await hold(other, second, right(second, 48));
  await other.mouse.up();
  expect((await at(shape(other, 1))).x - second.x).toBeCloseTo(48, 0);
  // Wait for the other tab's committed update to arrive while our gesture is still held.
  await expect.poll(() => syncedSecondaryX).toBeGreaterThan(0.18);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await at(shape(other))).x - first.x)).toBe(36);
  const remoteDx = (await at(shape(other, 1))).x - second.x;
  expect(remoteDx).toBeCloseTo(48, 0);
});

test("saving a moved comment cannot export the selector from its old location", async ({
  page,
}) => {
  await makeMark(page, "comment");
  await page.locator(".note-card").click();
  await expect(editor(page).locator(".target-code")).toHaveText("#left");
  const start = await at(pin(page));
  const target = await at(overlay(page), 0.74, 0.28);
  await hold(page, start, target);
  await page.mouse.up();
  expect((await at(pin(page))).x).toBeCloseTo(target.x, 0);
  await expect(editor(page).locator(".target-code")).toHaveText("#right");
  await save(page);
  await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
  const prompt = page.getByLabel("Agent へのプロンプト");
  await expect(prompt).toHaveValue(/movement audit/);
  const exported = await prompt.inputValue();
  const coordinates = /位置 \(viewport px\): \((\d+),/.exec(exported);
  expect(Number(coordinates?.[1])).toBeGreaterThan(500);
  expect(exported).not.toContain("対象: #left");
  expect(exported).toContain("対象: #right");
});
