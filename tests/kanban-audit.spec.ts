import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Board } from "../src/lib/model";

const workspace = "/?workspace=kanban-audit";
const gallery = "/?workspaces&feedback=1";
const noteStatus = (page: Page) => page.getByLabel("注釈 #1 の状態");
const closeKanban = (page: Page) => page.getByRole("dialog").getByLabel("閉じる").click();

async function openKanban(page: Page) {
  const button = page.getByRole("button", { name: "カンバン", exact: true });
  const error = page.locator(".startup-error [role=alert]");
  await expect(button.or(error)).toBeVisible();
  expect(await error.allTextContents()).toEqual([]);
  await button.click();
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (window !== window.top || localStorage.getItem("scope.workspaces.v1")) return;
    const w = { id: "kanban-audit", name: "検証ボード", url: "/counter/" };
    localStorage.setItem("scope.workspaces.v1", JSON.stringify([w]));
    const point = { x: 0.5, y: 0.5 };
    localStorage.setItem(
      "scope.workspace.board.v1." + w.id,
      JSON.stringify({
        variants: [{ id: "a", name: w.name, url: w.url }],
        preferred: null,
        marks: ["note", "second", "third"].map((id, i) => ({
          id,
          num: i + 1,
          variant: "a",
          kind: "comment",
          color: "#7652df",
          body: id,
          start: point,
          end: point,
          status: i === 0 ? "todo" : "sent",
        })),
      }),
    );
  });
});

async function center(locator: Locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
}

async function holdOver(page: Page, lane: string) {
  const grip = await center(page.locator('[data-note-id="note"] .drag-grip'));
  const target = await center(page.locator('[data-kanban-status="' + lane + '"] h3'));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 6 });
  await expect(page.locator(".kanban-ghost")).toBeVisible();
}

test("workspace loads the feedback kanban with unmodified modules", async ({ page }) => {
  await page.goto(workspace);
  await openKanban(page);
  await expect(noteStatus(page)).toHaveValue("todo");
});

test.describe("individual feedback kanban", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(workspace);
    await openKanban(page);
    await expect(noteStatus(page)).toHaveValue("todo");
  });

  test("inserting before an anchor preserves sibling order across reload and undo", async ({
    page,
  }) => {
    const sent = page.locator('[data-kanban-status="sent"] [data-note-id]');
    const ids = () => sent.evaluateAll((cards) => cards.map((c) => c.getAttribute("data-note-id")));
    const source = page.locator('[data-note-id="note"] .drag-grip');
    const anchor = page.locator('[data-note-id="third"] .kanban-meta');
    await source.dragTo(anchor);
    await expect.poll(ids).toEqual(["second", "note", "third"]);
    await page.reload();
    await openKanban(page);
    await expect.poll(ids).toEqual(["second", "note", "third"]);
    await closeKanban(page);
    await page.getByRole("button", { name: "元に戻す" }).click();
    await openKanban(page);
    await expect(noteStatus(page)).toHaveValue("todo");
    await expect.poll(ids).toEqual(["second", "third"]);
  });

  for (const owner of [true, false]) {
    test(
      (owner ? "owner" : "foreign") + " pointer cancellation during a drag",
      async ({ page }) => {
        const board = page.locator(".kanban");
        const captured = board.evaluate(
          (el) =>
            new Promise<number>((resolve) => {
              el.addEventListener(
                "gotpointercapture",
                (e) => resolve((e as PointerEvent).pointerId),
                { once: true },
              );
            }),
        );
        await holdOver(page, "doing");
        const pointerId = await captured;
        await board.dispatchEvent("pointercancel", {
          pointerId: owner ? pointerId : pointerId + 1,
        });
        await page.mouse.up();
        await expect(page.locator(".kanban-ghost")).toHaveCount(0);
        expect(await noteStatus(page).inputValue()).toBe(owner ? "todo" : "doing");
      },
    );
  }

  test("dropping a card back in its only slot preserves redo", async ({ page }) => {
    await noteStatus(page).selectOption("doing");
    await expect(noteStatus(page)).toHaveValue("doing");
    await closeKanban(page);
    await page.getByRole("button", { name: "元に戻す" }).click();
    const redo = page.getByRole("button", { name: "やり直す" });
    await expect(redo).toBeEnabled();
    await openKanban(page);
    await expect(noteStatus(page)).toHaveValue("todo");
    await holdOver(page, "todo");
    await page.mouse.up();
    await expect(noteStatus(page)).toHaveValue("todo");
    await closeKanban(page);
    expect(await redo.isEnabled()).toBe(true);
  });

  test("undo after a concurrent move restores the pre-drop lane", async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto(workspace);
    await openKanban(other);
    await holdOver(page, "done");
    await noteStatus(other).selectOption("doing");
    await expect(noteStatus(page)).toHaveValue("doing");
    await expect(page.locator(".kanban-ghost")).toBeVisible();
    await page.mouse.up();
    await expect(noteStatus(other)).toHaveValue("done");
    await closeKanban(page);
    await page.getByRole("button", { name: "元に戻す" }).click();
    await expect(noteStatus(other)).not.toHaveValue("done");
    await openKanban(page);
    const afterUndo = await noteStatus(page).inputValue();
    await expect(noteStatus(other)).toHaveValue(afterUndo);
    expect(afterUndo).toBe("doing");
  });
});

for (const delayed of [false, true]) {
  test(
    "global feedback retains the last choice with " + (delayed ? "reversed" : "ordered") + " saves",
    async ({ page }) => {
      await page.goto(gallery);
      const select = page.getByLabel("検証ボード #1 の状態");
      await expect(select).toHaveValue("todo");
      // Let the second request reach the real server first if the UI sends it concurrently.
      // The deadline also lets an implementation that serializes writes complete the first save.
      let finishSecond!: () => void;
      const secondSaved = new Promise<void>((resolve) => {
        finishSecond = resolve;
      });
      const replies: { rev: number; board: Board }[] = [];
      await page.route("**/api/board/op", async (route) => {
        const status = route.request().postDataJSON().op.status;
        if (delayed && status === "doing") {
          await Promise.race([secondSaved, new Promise((resolve) => setTimeout(resolve, 1500))]);
        }
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        replies.push(await response.json());
        await route.fulfill({ response });
        if (status === "done") finishSecond();
      });
      await select.selectOption("doing");
      if (!delayed) await expect.poll(() => replies.length).toBe(1);
      await select.selectOption("done");
      await expect.poll(() => replies.length).toBe(2);
      const latest = replies.sort((a, b) => b.rev - a.rev)[0];
      await expect(select).toHaveValue("done");
      expect(latest.board.marks.find((m) => m.id === "note")?.status).toBe("done");
    },
  );
}
