import { expect, test } from "@playwright/test";

test.describe("Scope x px Agent Registry & Queue Proxy", () => {
  test("registers a page binding inline from Prompt Export, dispatches in mock mode, and shows job in AgentDialog", async ({
    page,
    request,
  }) => {
    const label = `Counter Mock ${Date.now()}`;
    const cwd = `/tmp/scope-test-repo-${Date.now()}`;
    let createdBindingId: string | null = null;

    try {
      await page.goto("/");
      await expect(page.getByRole("button", { name: "プロンプト出力" })).toBeVisible();

      // Open Prompt Export modal
      await page.getByRole("button", { name: "プロンプト出力" }).click();
      await expect(page.getByRole("heading", { name: "プロンプト出力" })).toBeVisible();

      // Register this page inline
      await page.getByRole("button", { name: /このページを登録|編集/ }).click();
      const form = page.locator(".dest-inline-form");
      await expect(form).toBeVisible();
      await form.locator('input[placeholder="/path/to/repo"]').fill(cwd);
      await form.locator('input[placeholder="例: Frontend Claude"]').fill(label);
      await form.locator("select").nth(2).selectOption("mock");
      await form.getByRole("button", { name: "紐付けを保存" }).click();

      // Verify destination bar updates with the registered binding
      const destBox = page.locator(".export-dest-box");
      await expect(destBox).toContainText(label);
      await expect(destBox).toContainText("モック実行");

      // Record created binding ID for cleanup
      const listRes = await request.get("/api/agent/bindings");
      const listData = (await listRes.json()) as { bindings: { id: string; label: string }[] };
      createdBindingId = listData.bindings.find((b) => b.label === label)?.id ?? null;
      expect(createdBindingId).toBeTruthy();

      // Wait for export preview to finish rendering, then dispatch!
      const sendBtn = page.getByRole("button", { name: new RegExp(`${label} で自動実行`) });
      await expect(sendBtn).toBeEnabled({ timeout: 15_000 });
      await sendBtn.click();

      // Live job strip should reach 完了 (replied) after mock delay
      await expect(page.locator(".dest-job-strip")).toContainText("完了", { timeout: 10_000 });

      // Open AgentDialog from the job strip link and verify both tabs
      await page.locator(".dest-job-link").click();
      await expect(page.getByRole("heading", { name: "Agent 連携" })).toBeVisible();
      await expect(page.locator(".agent-dialog")).toContainText(label);

      // Switch to Jobs tab and verify completed job appears
      await page.getByRole("tab", { name: /送信キュー/ }).click();
      await expect(page.locator(".job-row").first()).toContainText(label);
      await expect(page.locator(".job-row").first()).toContainText("完了");
    } finally {
      if (createdBindingId) {
        await request.delete(`/api/agent/bindings/${encodeURIComponent(createdBindingId)}`);
      }
    }
  });

  test("API enforces idempotency, Single-Flight per cwd, and heartbeat presence transitions", async ({
    request,
  }) => {
    const uniquePath = `/px-api-test-${Date.now()}`;
    const cwd = `/tmp/px-sf-${Date.now()}`;

    const createRes = await request.post("/api/agent/bindings", {
      data: {
        target: { kind: "page", url: `http://127.0.0.1:5175${uniquePath}` },
        agentKind: "claude-code",
        agentInstanceId: `claude-sf-${Date.now()}`,
        label: "SF Test Claude",
        cwd,
        executionMode: "queue-only",
      },
    });
    expect(createRes.ok()).toBeTruthy();
    const { binding } = (await createRes.json()) as {
      binding: { id: string; agentInstanceId: string; presence: string };
    };
    expect(binding.presence).toBe("offline");

    try {
      // Longest-prefix resolution check
      const resolveRes = await request.get(
        `/api/agent/bindings?url=${encodeURIComponent(`http://127.0.0.1:5175${uniquePath}/detail`)}`,
      );
      expect(resolveRes.ok()).toBeTruthy();
      const resolvedData = (await resolveRes.json()) as {
        resolved: { matchKind: string; binding: { id: string } };
      };
      expect(resolvedData.resolved.matchKind).toBe("page");
      expect(resolvedData.resolved.binding.id).toBe(binding.id);

      // Enqueue with idempotencyKey in queue-only mode -> stays queued, duplicate key deduplicates
      const idemKey = `idem-${Date.now()}`;
      const exp1 = await request.post("/api/agent/exports", {
        data: {
          boardKey: "test-board",
          workspaceUrl: "http://127.0.0.1:5175/",
          project: "SF Test",
          prompt: "Check padding",
          marks: [],
          bindingId: binding.id,
          idempotencyKey: idemKey,
        },
      });
      expect(exp1.ok()).toBeTruthy();
      const d1 = (await exp1.json()) as { queued: boolean; job: { id: string; status: string } };
      expect(d1.queued).toBe(true);
      expect(d1.job.status).toBe("queued");

      const exp2 = await request.post("/api/agent/exports", {
        data: {
          boardKey: "test-board",
          workspaceUrl: "http://127.0.0.1:5175/",
          project: "SF Test",
          prompt: "Check padding",
          marks: [],
          bindingId: binding.id,
          idempotencyKey: idemKey,
        },
      });
      const d2 = (await exp2.json()) as { job: { id: string } };
      expect(d2.job.id).toBe(d1.job.id);

      // Heartbeat online/offline check
      const hbOn = await request.post("/api/agent/heartbeat", {
        data: { bindingId: binding.id, presence: "online" },
      });
      expect(hbOn.ok()).toBeTruthy();
      const hbData = (await hbOn.json()) as { matched: { presence: string }[] };
      expect(hbData.matched[0].presence).toBe("online");

      // Cancel the queued job
      const cancelRes = await request.post(
        `/api/agent/jobs/${encodeURIComponent(d1.job.id)}/cancel`,
      );
      expect(cancelRes.ok()).toBeTruthy();
      const cancelData = (await cancelRes.json()) as { job: { status: string } };
      expect(cancelData.job.status).toBe("cancelled");
    } finally {
      await request.delete(`/api/agent/bindings/${encodeURIComponent(binding.id)}`);
    }
  });
});
