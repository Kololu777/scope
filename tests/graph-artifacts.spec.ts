import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function callMcp(
  requests: Record<string, unknown>[],
  env: Record<string, string>,
): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["scripts/scope-mcp.mjs"], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`MCP exited ${code}: ${stderr}`));
        return;
      }
      const lines = stdout
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      resolve(lines);
    });
    for (const req of requests) {
      child.stdin.write(JSON.stringify(req) + "\n");
    }
    child.stdin.end();
  });
}

test.describe("Graph JSON & local artifacts publish API + MCP", () => {
  test("PUT/GET/DELETE /api/artifacts/:slug validates paths, serves HTML/binary files, and renders Graph edges", async ({
    page,
    request,
    baseURL,
  }) => {
    const slug = "graph-api-e2e";

    // Path traversal & invalid slugs are rejected with 400
    const badSlug = await request.put(`${baseURL}/api/artifacts/..evil`, {
      data: { files: { "index.html": "<h1>bad</h1>" } },
    });
    expect(badSlug.status()).toBe(400);

    const badPath = await request.put(`${baseURL}/api/artifacts/${slug}`, {
      data: { files: { "../escape.html": "<h1>bad</h1>" } },
    });
    expect(badPath.status()).toBe(400);

    // Publish Graph JSON + HTML files + base64 PNG asset
    const putRes = await request.put(`${baseURL}/api/artifacts/${slug}`, {
      data: {
        replace: true,
        graph: {
          version: 1,
          project: "Graph Proto",
          viewport: { width: 1280, height: 800 },
          groups: [{ id: "flow", label: "主要フロー" }],
          nodes: [
            { id: "login", label: "ログイン", url: "login.html", group: "flow" },
            { id: "home", label: "ホーム", url: "home.html", group: "flow" },
          ],
          edges: [
            { id: "login->home", source: "login", target: "home", label: "ログイン成功" },
            // Self-loop and dangling edges must be filtered out (TLA+ ValidEdgesOnly)
            { id: "self", source: "login", target: "login", label: "self" },
            { id: "dangling", source: "login", target: "ghost", label: "ghost" },
          ],
        },
        files: {
          "login.html": "<!doctype html><html><body><h1>Login Screen</h1></body></html>",
          "home.html":
            '<!doctype html><html><body><h1>Home Screen</h1><img src="pixel.png" alt="px"></body></html>',
          "pixel.png": { base64: TINY_PNG_BASE64 },
        },
      },
    });
    expect(putRes.ok()).toBe(true);
    const created = await putRes.json();
    expect(created.slug).toBe(slug);
    expect(created.graph.nodeCount).toBe(2);
    expect(created.graph.edgeCount).toBe(1);

    // Binary PNG is served cleanly
    const pngRes = await request.get(`${baseURL}/artifacts/${slug}/pixel.png`);
    expect(pngRes.ok()).toBe(true);
    expect(pngRes.headers()["content-type"]).toContain("image/png");

    // Appears in GET /api/artifacts
    const listRes = await request.get(`${baseURL}/api/artifacts`);
    expect(listRes.ok()).toBe(true);
    const listJson = await listRes.json();
    expect(listJson.artifacts.some((a: { slug: string }) => a.slug === slug)).toBe(true);

    // Opens via ?spec=<slug> shorthand and renders both cards + declared transition line
    await page.goto(`/?spec=${slug}`);
    await expect(page.locator(".infinite-stage .candidate")).toHaveCount(2);
    await expect(page.locator('[data-flow-from="login"][data-flow-to="home"]')).toBeVisible();
    await expect(page.locator(".flow-edge")).toHaveCount(1);
    await expect(page.locator(".flow-edge-label")).toHaveText(["ログイン成功"]);

    // TLA+ GraphBoardMerge: Human adds an annotation AND drags card manually, then Agent updates spec
    await page.getByRole("button", { name: "コメントツール" }).click();
    const loginOverlay = page.locator('[data-variant-id="login"] .overlay');
    await loginOverlay.click({ position: { x: 80, y: 80 } });
    await page.getByRole("textbox", { name: "フィードバック" }).fill("パスワード欄の余白調整");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".note-card")).toContainText("パスワード欄の余白調整");

    // Drag "home" card to a manual position
    await page.getByRole("button", { name: "選択ツール" }).click();
    const homeHead = page.locator('[data-variant-id="home"] .candidate-head');
    const beforeBox = (await homeHead.boundingBox())!;
    await page.mouse.move(beforeBox.x + 30, beforeBox.y + 12);
    await page.mouse.down();
    await page.mouse.move(beforeBox.x + 150, beforeBox.y + 90, { steps: 6 });
    await page.mouse.up();
    const movedBox = (await homeHead.boundingBox())!;
    expect(movedBox.x).toBeGreaterThan(beforeBox.x + 60);

    // Agent re-publishes updated Graph JSON (renames login, adds settings node & edge)
    const updateRes = await request.put(`${baseURL}/api/artifacts/${slug}`, {
      data: {
        graph: {
          version: 1,
          project: "Graph Proto",
          viewport: { width: 1280, height: 800 },
          nodes: [
            { id: "login", label: "ログイン v2", url: "login.html" },
            { id: "home", label: "ホーム", url: "home.html" },
            { id: "settings", label: "設定", url: "settings.html" },
          ],
          edges: [
            { id: "login->home", source: "login", target: "home", label: "ログイン成功" },
            { id: "home->settings", source: "home", target: "settings", label: "設定を開く" },
          ],
        },
        files: {
          "settings.html": "<!doctype html><html><body><h1>Settings Screen</h1></body></html>",
        },
      },
    });
    expect(updateRes.ok()).toBe(true);

    // Reload: new node + renamed label + new edge appear, AND human mark + manual position survive!
    await page.reload();
    await expect(page.locator(".infinite-stage .candidate")).toHaveCount(3);
    await expect(page.locator('[data-variant-id="login"]')).toContainText("ログイン v2");
    await expect(page.locator('[data-variant-id="settings"]')).toContainText("設定");
    await expect(page.locator('[data-flow-from="home"][data-flow-to="settings"]')).toBeVisible();
    await expect(page.locator(".note-card")).toContainText("パスワード欄の余白調整");
    await expect(page.getByRole("button", { name: "初期配置に戻す" })).toBeVisible();

    // Cleanup via DELETE
    const delRes = await request.delete(`${baseURL}/api/artifacts/${slug}`);
    expect(delRes.ok()).toBe(true);
    const goneRes = await request.get(`${baseURL}/artifacts/${slug}/login.html`);
    expect(goneRes.status()).toBe(404);
  });

  test("MCP publish_scope_board & delete_scope_board work end-to-end over stdio", async ({
    page,
    baseURL,
  }) => {
    const slug = "mcp-publish-e2e";
    const responses = await callMcp(
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", clientInfo: { name: "test", version: "1.0" } },
        },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "publish_scope_board",
            arguments: {
              slug,
              origin: baseURL,
              replace: true,
              graph: {
                version: 1,
                project: "MCP Graph Demo",
                nodes: [
                  { id: "a", label: "案 A", url: "a.html" },
                  { id: "b", label: "案 B", url: "b.html" },
                ],
                edges: [{ source: "a", target: "b", label: "比較" }],
              },
              files: {
                "a.html": "<!doctype html><html><body><h1>Variant A</h1></body></html>",
                "b.html": "<!doctype html><html><body><h1>Variant B</h1></body></html>",
              },
            },
          },
        },
      ],
      {},
    );

    const listResp = responses.find((r) => r.id === 2) as {
      result?: { tools?: { name: string }[] };
    };
    expect(listResp?.result?.tools?.some((t) => t.name === "publish_scope_board")).toBe(true);

    const pubResp = responses.find((r) => r.id === 3) as {
      result?: { isError?: boolean; content?: { text?: string }[] };
    };
    expect(pubResp?.result?.isError).not.toBe(true);
    const text = pubResp?.result?.content?.[0]?.text ?? "";
    expect(text).toContain(slug);

    await page.goto(`/?spec=${slug}`);
    await expect(page.locator(".infinite-stage .candidate")).toHaveCount(2);
    await expect(page.locator('[data-flow-from="a"][data-flow-to="b"]')).toBeVisible();

    const delResponses = await callMcp(
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "delete_scope_board", arguments: { slug, origin: baseURL } },
        },
      ],
      {},
    );
    const delResp = delResponses.find((r) => r.id === 1) as {
      result?: { isError?: boolean; content?: { text?: string }[] };
    };
    expect(delResp?.result?.isError).not.toBe(true);
  });
});
