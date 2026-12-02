// Single-Flight Queue Proxy & TUI / Headless CLI auto-switcher for Scope (ported from px/server/dispatcher.ts).
import { spawn } from "node:child_process";
import fs from "node:fs";
import { routingKeyForBinding } from "./agent-registry-store.mjs";

const TUI_LEASE_MS = Number(process.env.SCOPE_TUI_LEASE_MS ?? 180_000);
const HEADLESS_LEASE_MS = Number(process.env.SCOPE_HEADLESS_LEASE_MS ?? 600_000);
const MOCK_DELAY_MS = Number(process.env.SCOPE_AGENT_MOCK_DELAY_MS ?? 650);
const REAPER_INTERVAL_MS = Number(process.env.SCOPE_REAPER_INTERVAL_MS ?? 3_000);

export function buildCliCommand(agentKind, prompt, extraArgs = []) {
  const safeExtra = Array.isArray(extraArgs)
    ? extraArgs.filter((a) => typeof a === "string" && a.trim())
    : [];
  switch (agentKind) {
    case "agy":
      return {
        bin: "agy",
        args: ["-p", prompt, "--output-format", "text", ...safeExtra],
        display: `agy -p "<instruction>" --output-format text`,
      };
    case "claude-code":
      return {
        bin: "claude",
        args: ["-p", prompt, "--output-format", "text", ...safeExtra],
        display: `claude -p "<instruction>" --output-format text`,
      };
    case "codex":
      return {
        bin: "codex",
        args: ["exec", prompt, ...safeExtra],
        display: `codex exec "<instruction>"`,
      };
    default:
      return {
        bin: String(agentKind || "agent"),
        args: [prompt, ...safeExtra],
        display: `${agentKind} "<instruction>"`,
      };
  }
}

function runMockHeadless(job, binding) {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve(
        `[${binding?.label || job.label} / モック完了 attempt #${job.attempt}] ` +
          `export ${job.exportId}（注釈 ${job.markIds.length} 件）を受理し、モック処理が完了しました。`,
      );
    }, MOCK_DELAY_MS);
  });
}

function runRealCliHeadless(spec, { cwd, timeoutMs = HEADLESS_LEASE_MS, onActivity, onSpawn }) {
  return new Promise((resolve, reject) => {
    const validCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const child = spawn(spec.bin, spec.args, {
      cwd: validCwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    onSpawn?.(child);

    let stdout = "";
    let stderr = "";
    let settled = false;
    let lastActivity = Date.now();

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill("SIGTERM");
        } catch {
          /* ignore */
        }
        reject(
          new Error(`${spec.bin} が ${Math.round(timeoutMs / 1000)} 秒でタイムアウトしました`),
        );
      }
    }, timeoutMs);

    const touch = () => {
      const now = Date.now();
      if (now - lastActivity > 15_000) {
        lastActivity = now;
        onActivity?.();
      }
    };

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      touch();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      touch();
    });

    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`"${spec.bin}" の起動に失敗しました: ${err.message}`));
      }
    });

    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const trimmedOut = stdout.trim();
        const trimmedErr = stderr.trim();
        if (code === 0) {
          resolve(trimmedOut || `(${spec.bin} は正常終了しました)`);
        } else {
          reject(
            new Error(
              `${spec.bin} が終了コード ${code} で失敗しました: ${trimmedErr || trimmedOut || "出力なし"}`,
            ),
          );
        }
      }
    });
  });
}

export function createAgentDispatcher({
  store,
  findLiveTuiForBinding,
  pushToTui,
  getLiveTuiIds,
  onBindingsChanged,
  onJobsChanged,
  onMockComplete,
}) {
  /** @type {Map<string, import("node:child_process").ChildProcess>} */
  const runningChildren = new Map();

  function pumpRoutingQueue(routingKey) {
    if (!routingKey) return null;

    const { claimed, binding } = store.claimNextQueuedForRoutingKey({
      routingKey,
      resolveBinding: (b) => {
        if (!b) return false;
        const liveTui = findLiveTuiForBinding?.(b) ?? null;
        if (b.presence === "online" && liveTui) return true;
        if (b.presence === "offline" && b.executionMode === "queue-only") return false;
        return true;
      },
      status: (b) => {
        if (!b) return null;
        const liveTui = findLiveTuiForBinding?.(b) ?? null;
        const useTui = b.presence === "online" && Boolean(liveTui);
        if (!useTui && b.executionMode === "queue-only") return null;
        const cliDisplay = buildCliCommand(b.agentKind, "", b.extraArgs).display;
        const executedCommand = useTui
          ? `scope-tui (${liveTui.command || b.agentKind})`
          : b.executionMode === "real-cli"
            ? cliDisplay
            : `mock(${cliDisplay})`;
        return {
          status: useTui ? "pushed_to_tui" : "running",
          route: useTui ? "tui-push" : "headless-fallback",
          leaseMs: useTui ? TUI_LEASE_MS : HEADLESS_LEASE_MS,
          executedCommand,
        };
      },
    });

    if (!claimed || !binding) return null;

    // Route 1: TUI is online -> push dispatch instruction over SSE into PTY.
    if (claimed.route === "tui-push") {
      const liveTui = findLiveTuiForBinding?.(binding) ?? null;
      const ok = liveTui ? Boolean(pushToTui?.(liveTui, claimed, binding)) : false;
      if (!ok) {
        // TUI socket dropped mid-dispatch: demote & requeue so headless fallback or retry takes over cleanly.
        if (liveTui?.id) store.unlinkTuiSession(liveTui.id);
        store.failOrRequeueJob(claimed.id, {
          expectedAttempt: claimed.attempt,
          error: "TUI 接続が切れたため再キューしました",
        });
        onBindingsChanged?.();
        onJobsChanged?.();
        return pumpRoutingQueue(routingKey);
      }
      onJobsChanged?.();
      return claimed;
    }

    // Route 2: TUI is offline -> headless execution (real-cli or mock) with Fencing Token.
    onJobsChanged?.();
    const fencingToken = claimed.attempt;
    const startedAt = Date.now();
    const cliSpec = buildCliCommand(binding.agentKind, claimed.instruction, binding.extraArgs);
    const isMock = binding.executionMode === "mock";

    const run = isMock
      ? runMockHeadless(claimed, binding)
      : runRealCliHeadless(cliSpec, {
          cwd: binding.cwd,
          timeoutMs: HEADLESS_LEASE_MS,
          onSpawn: (child) => {
            runningChildren.set(claimed.id, child);
          },
          onActivity: () => {
            store.extendJobLease(claimed.id, fencingToken, HEADLESS_LEASE_MS);
          },
        });

    void run
      .then((output) => {
        runningChildren.delete(claimed.id);
        const durationMs = Date.now() - startedAt;
        const result = store.completeJob(claimed.id, {
          expectedAttempt: fencingToken,
          replySummary: output,
          durationMs,
        });
        if (result.ok) {
          if (isMock) onMockComplete?.(result.job, output);
          onJobsChanged?.();
        }
        pumpRoutingQueue(routingKey);
      })
      .catch((err) => {
        runningChildren.delete(claimed.id);
        const durationMs = Date.now() - startedAt;
        const result = store.failOrRequeueJob(claimed.id, {
          expectedAttempt: fencingToken,
          error: err instanceof Error ? err.message : String(err),
          durationMs,
        });
        if (result.ok) {
          onJobsChanged?.();
        }
        pumpRoutingQueue(routingKey);
      });

    return claimed;
  }

  function dispatchJob(job) {
    const claimed = pumpRoutingQueue(job.routingKey);
    if (claimed && claimed.id === job.id) {
      return claimed;
    }
    onJobsChanged?.();
    return job;
  }

  function pumpForBinding(binding) {
    if (!binding) return null;
    return pumpRoutingQueue(routingKeyForBinding(binding));
  }

  function onExportDoing(exportId) {
    const res = store.markJobDoingByExportId(exportId, HEADLESS_LEASE_MS);
    if (res?.changed) onJobsChanged?.();
    return res?.job ?? null;
  }

  function onExportDone(exportId, resolution) {
    const res = store.completeJobByExportId(exportId, resolution);
    if (res?.ok) {
      const child = runningChildren.get(res.job.id);
      if (child) {
        runningChildren.delete(res.job.id);
      }
      onJobsChanged?.();
      pumpRoutingQueue(res.job.routingKey);
    }
    return res?.job ?? null;
  }

  function cancelRunningJob(jobId) {
    const child = runningChildren.get(jobId);
    if (child) {
      runningChildren.delete(jobId);
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
    const res = store.cancelJob(jobId);
    if (res?.changed) {
      onJobsChanged?.();
      pumpRoutingQueue(res.job.routingKey);
    }
    return res;
  }

  function retryJob(jobId) {
    const res = store.retryJob(jobId);
    if (res?.changed) {
      onJobsChanged?.();
      pumpRoutingQueue(res.job.routingKey);
    }
    return res;
  }

  function recoverOnStartup() {
    const liveIds = getLiveTuiIds?.() ?? new Set();
    const { demoted } = store.reapExpiredHeartbeats(Date.now(), liveIds);
    const { reaped, affectedRoutingKeys } = store.reapExpiredLeases(Date.now(), {
      forceReapRunning: true,
    });

    const keysToPump = new Set(affectedRoutingKeys);
    for (const b of demoted) keysToPump.add(routingKeyForBinding(b));
    for (const j of store.listJobs({ status: "queued" })) keysToPump.add(j.routingKey);

    if (demoted.length) onBindingsChanged?.();
    if (reaped.length) onJobsChanged?.();

    for (const key of keysToPump) {
      pumpRoutingQueue(key);
    }
  }

  function startReaper() {
    const timer = setInterval(() => {
      const now = Date.now();
      const liveIds = getLiveTuiIds?.() ?? new Set();
      const { demoted } = store.reapExpiredHeartbeats(now, liveIds);
      const { reaped, affectedRoutingKeys } = store.reapExpiredLeases(now);

      if (!demoted.length && !reaped.length) return;
      if (demoted.length) onBindingsChanged?.();
      if (reaped.length) onJobsChanged?.();

      const keysToPump = new Set(affectedRoutingKeys);
      for (const b of demoted) keysToPump.add(routingKeyForBinding(b));
      for (const key of keysToPump) {
        pumpRoutingQueue(key);
      }
    }, REAPER_INTERVAL_MS);
    timer.unref();
    return timer;
  }

  return {
    dispatchJob,
    pumpRoutingQueue,
    pumpForBinding,
    onExportDoing,
    onExportDone,
    cancelRunningJob,
    retryJob,
    recoverOnStartup,
    startReaper,
  };
}
