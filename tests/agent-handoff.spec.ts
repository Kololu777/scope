import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

async function callMcp(
  requests: Record<string, unknown>[],
  env: Record<string, string | undefined>,
) {
  const mcp = spawn(process.execPath, [resolve("scripts/scope-mcp.mjs")], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const responses = new Map<number, Record<string, unknown>>();
  const expectedIds = requests
    .map((r) => r.id)
    .filter((id): id is number => typeof id === "number");

  const done = new Promise<void>((resolveDone, rejectDone) => {
    const rl = createInterface({ input: mcp.stdout });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line) as Record<string, unknown>;
      if (typeof msg.id === "number") {
        responses.set(msg.id, msg);
        if (expectedIds.every((id) => responses.has(id))) {
          rl.close();
          mcp.stdin.end();
          resolveDone();
        }
      }
    });
    mcp.once("error", rejectDone);
    mcp.once("exit", (code) => {
      if (!expectedIds.every((id) => responses.has(id))) {
        rejectDone(new Error(`scope-mcp exited early with code ${code}`));
      }
    });
  });

  for (const req of requests) mcp.stdin.write(JSON.stringify(req) + "\n");
  await done;
  return responses;
}

test("connects PTY TUI wrapper, dispatches export, reads via MCP and updates Kanban live", async ({
  page,
}) => {
  const mockTuiCode = [
    "import sys",
    "sys.stdout.write('READY\\n')",
    "sys.stdout.flush()",
    "for line in sys.stdin:",
    "    sys.stdout.write('GOT:' + line)",
    "    sys.stdout.flush()",
  ].join("\n");

  const tui = spawn(
    "python3",
    [
      resolve("scripts/scope-tui"),
      "--port",
      "5175",
      "--label",
      "codex-test",
      "--submit-delay",
      "0.05",
      "--",
      "python3",
      "-u",
      "-c",
      mockTuiCode,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    },
  );

  let tuiOutput = "";
  let createdExportId = "";
  tui.stdout.on("data", (chunk: Buffer) => {
    tuiOutput += chunk.toString("utf8");
  });
  tui.stderr.on("data", (chunk: Buffer) => {
    tuiOutput += chunk.toString("utf8");
  });

  try {
    await page.goto("/");

    // Single running TUI wrapper auto-binds to the board via SSE without manual clicks.
    const pill = page.locator(".agent-pill");
    await expect(pill).toContainText("codex-test", { timeout: 10000 });

    // Explicit unbind stays unbound (does not snap back), and manual re-bind works.
    await pill.click();
    const dialog = page.getByRole("dialog", { name: "Agent を接続" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".agent-bound-banner")).toContainText("codex-test");
    await dialog.getByRole("button", { name: "接続を解除" }).click();
    await expect(dialog.locator(".agent-bound-banner")).toHaveCount(0);
    const row = dialog.locator(".agent-row", { hasText: "codex-test" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "接続" }).click();
    await expect(dialog.locator(".agent-bound-banner")).toContainText("codex-test");
    await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(pill).toContainText("codex-test");

    // Add a fresh comment note on candidate A.
    await page.getByRole("button", { name: "コメントツール" }).click();
    const overlay = page.locator(".candidate").first().locator(".overlay");
    const box = (await overlay.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await page.getByRole("textbox", { name: "フィードバック" }).fill("MCP 自動送信テスト");
    await page.getByRole("button", { name: "保存", exact: true }).click();

    // Open export dialog: primary actions show only the single send button; manual copy is collapsed.
    await page.getByRole("button", { name: "プロンプト出力" }).click();
    await expect(page.locator(".export-preview")).toBeVisible();
    await expect(page.locator(".export-actions > *")).toHaveCount(1);
    await expect(page.locator(".export-manual")).not.toHaveAttribute("open", "");
    await page.getByRole("button", { name: "codex-test に送る" }).click();
    await expect(page.locator(".feedback-msg")).toContainText(/codex-test に送信しました（ID:/);

    const statusText = (await page.locator(".feedback-msg").textContent()) ?? "";
    const idMatch = statusText.match(/ID:\s*([a-z0-9_-]+)/i);
    expect(idMatch).toBeTruthy();
    const exportId = idMatch![1];
    createdExportId = exportId;

    // Confirm the PTY wrapper injected the one-line MCP trigger + Enter into the child process.
    await expect.poll(() => tuiOutput, { timeout: 5000 }).toContain(`get_export("${exportId}")`);

    await page.getByRole("button", { name: "閉じる", exact: true }).click();

    // Open Kanban to watch live status updates driven by MCP tool calls.
    await page.getByRole("button", { name: "カンバン" }).click();
    const kanban = page.getByRole("dialog", { name: "フィードバックのカンバン" });
    await expect(kanban.locator(".kanban-column.sent")).toContainText("MCP 自動送信テスト");

    // Step 1: Agent fetches the export over MCP -> returns prompt + PNG and marks card 'doing'.
    const fetchReplies = await callMcp(
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "get_export", arguments: { id: exportId } },
        },
      ],
      process.env,
    );

    const listResult = fetchReplies.get(2)?.result as { tools: { name: string }[] };
    expect(listResult.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "list_exports",
        "get_export",
        "get_export_crop",
        "report_feedback_status",
      ]),
    );

    const exportResult = fetchReplies.get(3)?.result as {
      content: { type: string; text?: string; mimeType?: string; data?: string }[];
    };
    expect(exportResult.content[0].type).toBe("text");
    expect(exportResult.content[0].text).toContain("MCP 自動送信テスト");
    expect(exportResult.content[0].text).toContain("Attached Screens (1/4)");
    expect(exportResult.content[0].text).toContain("get_export_crop");
    expect(exportResult.content[1].type).toBe("image");
    expect(exportResult.content[1].mimeType).toBe("image/jpeg");
    expect((exportResult.content[1].data ?? "").length).toBeGreaterThan(100);

    // Step 1b: Agent zooms into annotation #1 at 1:1 PNG via get_export_crop.
    const cropReplies = await callMcp(
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "get_export_crop", arguments: { exportId, markNum: 1 } },
        },
      ],
      process.env,
    );
    const cropResult = cropReplies.get(2)?.result as {
      content: { type: string; text?: string; mimeType?: string; data?: string }[];
    };
    expect(cropResult.content[0].text).toContain("1:1 Crop — #1");
    expect(cropResult.content[1].type).toBe("image");
    expect(cropResult.content[1].mimeType).toBe("image/png");
    expect((cropResult.content[1].data ?? "").length).toBeGreaterThan(100);

    await expect(kanban.locator(".kanban-column.doing")).toContainText("MCP 自動送信テスト", {
      timeout: 5000,
    });

    // Step 2: Agent reports completion via MCP -> Kanban moves card to 'done' with summary.
    await callMcp(
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "report_feedback_status",
            arguments: { exportId, status: "done", summary: "余白を調整しました" },
          },
        },
      ],
      process.env,
    );

    await expect(kanban.locator(".kanban-column.done")).toContainText("MCP 自動送信テスト", {
      timeout: 5000,
    });
    await expect(kanban.locator(".kanban-column.done")).toContainText("余白を調整しました");
    await kanban.getByRole("button", { name: "閉じる", exact: true }).click();

    // Closing the TUI immediately disconnects it from Scope.
    tui.kill("SIGTERM");
    await expect(pill).not.toContainText("codex-test", { timeout: 5000 });
  } finally {
    tui.kill("SIGTERM");
    if (createdExportId) {
      await rm(join(resolve(".scope-local/handoff/exports"), createdExportId), {
        recursive: true,
        force: true,
      }).catch(() => {});
    }
  }
});

test("opening more than 6 Scope tabs shares one SSE leader and never stalls new pages", async ({
  context,
}) => {
  const tabs = [];
  try {
    for (let i = 0; i < 7; i++) {
      const tab = await context.newPage();
      tabs.push(tab);
      await tab.goto("/");
      await expect(tab.locator(".candidate").first()).toBeVisible();
    }
    const extra = await context.newPage();
    tabs.push(extra);
    const started = Date.now();
    await extra.goto("/?review=canvas-toolbar");
    await expect(extra.locator(".candidate")).toHaveCount(4, { timeout: 5000 });
    expect(Date.now() - started).toBeLessThan(5000);
  } finally {
    for (const tab of tabs) await tab.close();
  }
});
