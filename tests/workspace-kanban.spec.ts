import { expect, test } from "@playwright/test";

test("workspace gallery kanban separates Agent active, two review states, and idle", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top || localStorage.getItem("scope.workspaces.v1")) return;
    localStorage.setItem(
      "scope.workspaces.v1",
      JSON.stringify([
        {
          id: "ws-agent",
          name: "Agent作業中ボード",
          url: "/counter/",
          description: "",
          genre: "案件",
          createdAt: "2026-11-26T10:00:00Z",
        },
        {
          id: "ws-compare",
          name: "複数案ボード",
          url: "/counter/",
          description: "",
          genre: "案件",
          createdAt: "2026-11-26T10:01:00Z",
        },
        {
          id: "ws-check",
          name: "仕上がり確認ボード",
          url: "/counter/",
          description: "",
          genre: "案件",
          createdAt: "2026-11-26T10:02:00Z",
        },
        {
          id: "ws-idle",
          name: "静かなボード",
          url: "/counter/",
          description: "",
          genre: "案件",
          createdAt: "2026-11-26T10:03:00Z",
        },
      ]),
    );
    const noteBase = {
      variant: "a",
      kind: "comment",
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.2, y: 0.2 },
      color: "#7652df",
    };
    localStorage.setItem(
      "scope.workspace.board.v1.ws-agent",
      JSON.stringify({
        variants: [{ id: "a", name: "Agent作業中ボード", url: "/counter/" }],
        preferred: null,
        marks: [{ ...noteBase, id: "m1", num: 1, body: "対応中メモ", status: "doing" }],
      }),
    );
    localStorage.setItem(
      "scope.workspace.board.v1.ws-compare",
      JSON.stringify({
        variants: [
          { id: "a", name: "案A", url: "/counter/" },
          { id: "b", name: "案B", url: "/counter/" },
        ],
        preferred: null,
        marks: [],
      }),
    );
    localStorage.setItem(
      "scope.workspace.board.v1.ws-check",
      JSON.stringify({
        variants: [{ id: "a", name: "仕上がり確認ボード", url: "/counter/" }],
        preferred: null,
        marks: [
          {
            ...noteBase,
            id: "m2",
            num: 1,
            body: "直ったよ",
            status: "done",
            resolution: { body: "修正済み", at: "2026-11-26T11:00:00Z" },
          },
        ],
      }),
    );
  });

  await page.goto("/?workspaces&genre=%E6%A1%88%E4%BB%B6");
  await page.getByRole("link", { name: "カンバン表示", exact: true }).click();
  await expect(page).toHaveURL(/layout=kanban/);

  const agentCol = page.locator('[data-kanban-col="agent"]');
  const compareCol = page.locator('[data-kanban-col="compare"]');
  const checkCol = page.locator('[data-kanban-col="check"]');
  const idleCol = page.locator('[data-kanban-col="idle"]');

  await expect(agentCol).toContainText("Agent作業中ボード");
  await expect(compareCol).toContainText("複数案ボード");
  await expect(compareCol).toContainText("候補選定 · 2案");
  await expect(checkCol).toContainText("仕上がり確認ボード");
  await expect(checkCol).toContainText("レビュー待ち");
  await expect(idleCol).toContainText("静かなボード");

  // Clicking 確認OK moves the finished workspace cleanly into とくになし.
  await checkCol.getByRole("button", { name: "仕上がり確認ボード を確認OKにする" }).click();
  await expect(idleCol).toContainText("仕上がり確認ボード");
  await expect(checkCol).toHaveCount(0);

  // Persists across reload.
  await page.reload();
  await expect(idleCol).toContainText("仕上がり確認ボード");

  // Global feedback kanban aggregates notes across all workspaces and persists status changes.
  await page.getByRole("link", { name: "全フィードバックのカンバン" }).click();
  await expect(page).toHaveURL(/feedback=1/);
  await expect(page.locator('[data-global-col="doing"]')).toContainText("対応中メモ");
  await expect(page.locator('[data-global-col="done"]')).toContainText("直ったよ");
  await expect(page.locator('[data-global-col="done"]')).toContainText("修正済み");

  await page.getByLabel("Agent作業中ボード #1 の状態").selectOption("done");
  await expect(page.locator('[data-global-col="done"]')).toContainText("対応中メモ");
  await page.reload();
  await expect(page.locator('[data-global-col="done"]')).toContainText("対応中メモ");

  // Returning to workspace kanban hides the now-empty Agent column and shows これどう？ for the completed board.
  await page.getByRole("link", { name: "ワークスペース", exact: true }).click();
  await expect(page.locator('[data-kanban-col="agent"]')).toHaveCount(0);
  await expect(page.locator('[data-kanban-col="compare"]')).toContainText("複数案ボード");
  await expect(page.locator('[data-kanban-col="check"]')).toContainText("Agent作業中ボード");

  // Drag a card directly from 複数候補から選ぶ into とくになし and verify persistence.
  await page
    .locator('[data-workspace-card="ws-compare"]')
    .dragTo(page.locator('[data-kanban-col="idle"]'));
  await expect(page.locator('[data-kanban-col="idle"]')).toContainText("複数案ボード");
  await page.reload();
  await expect(page.locator('[data-kanban-col="idle"]')).toContainText("複数案ボード");
});
