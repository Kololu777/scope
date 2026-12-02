// Persistent Single-Writer store for Scope's px-style Agent Registry (bindings) and Dispatch Queue (jobs).
// Guarantees ported from px/spec/PxHardened.tla:
//   - Single-Writer + cross-process lockfile + atomic writes
//   - Idempotent job enqueue keyed by idempotencyKey
//   - Per-routingKey (cwd / bindingId) Single-Flight claim with monotonic Fencing Token (attempt)
//   - Heartbeat TTL auto-demotion (online -> offline) and Lease Visibility Timeout reaper
//   - Terminal state immutability ("replied" / "failed" / "cancelled")
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export const VALID_AGENT_KINDS = new Set(["agy", "claude-code", "codex"]);
export const VALID_PRESENCES = new Set(["online", "offline"]);
export const VALID_EXEC_MODES = new Set(["real-cli", "queue-only", "mock"]);

const DEFAULT_MAX_ATTEMPTS = Number(process.env.SCOPE_AGENT_MAX_ATTEMPTS ?? 2);
const DEFAULT_HEARTBEAT_TTL_MS = Number(process.env.SCOPE_AGENT_HEARTBEAT_TTL_MS ?? 30_000);
const MAX_JOBS_RETAINED = 300;

export function inferAgentKind(raw) {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "agy" || s.includes("antigravity")) return "agy";
  if (s === "claude-code" || s === "claude" || s.includes("claude")) return "claude-code";
  if (s === "codex" || s.includes("codex")) return "codex";
  return null;
}

export function normalizeCwd(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  return s.replace(/\/+$/, "") || "/";
}

export function normalizePageTarget(rawUrl, fallbackOrigin = "http://127.0.0.1:5173") {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed, fallbackOrigin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const pathname = u.pathname || "/";
    const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";
    return { origin: u.origin, pathPrefix: normalizedPath };
  } catch {
    return null;
  }
}

export function targetKeyFor(target) {
  if (!target || typeof target !== "object") return "";
  if (target.kind === "page") {
    const origin = String(target.origin ?? "").replace(/\/+$/, "");
    const rawPath = String(target.pathPrefix ?? "/").trim() || "/";
    const pathPrefix = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
    const cleanPath = pathPrefix.length > 1 ? pathPrefix.replace(/\/+$/, "") : "/";
    return `page:${origin}${cleanPath}`;
  }
  if (target.kind === "board") {
    return `board:${String(target.boardKey ?? "").trim()}`;
  }
  return "";
}

export function normalizeTarget(raw, fallbackOrigin = "http://127.0.0.1:5173") {
  if (!raw || typeof raw !== "object") return null;
  if (raw.kind === "page") {
    let origin = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    let pathPrefix = typeof raw.pathPrefix === "string" ? raw.pathPrefix.trim() : "";
    if (!origin && typeof raw.url === "string") {
      const parsed = normalizePageTarget(raw.url, fallbackOrigin);
      if (!parsed) return null;
      origin = parsed.origin;
      pathPrefix = parsed.pathPrefix;
    } else if (origin) {
      const parsed = normalizePageTarget(origin + (pathPrefix || "/"), fallbackOrigin);
      if (!parsed) return null;
      origin = parsed.origin;
      pathPrefix = parsed.pathPrefix;
    }
    if (!origin) return null;
    return {
      kind: "page",
      origin,
      pathPrefix: pathPrefix || "/",
      ...(typeof raw.label === "string" && raw.label.trim() ? { label: raw.label.trim() } : {}),
    };
  }
  if (raw.kind === "board") {
    const boardKey = typeof raw.boardKey === "string" ? raw.boardKey.trim() : "";
    if (!boardKey) return null;
    return {
      kind: "board",
      boardKey,
      project: typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : "Board",
      ...(typeof raw.workspaceUrl === "string" && raw.workspaceUrl.trim()
        ? { workspaceUrl: raw.workspaceUrl.trim() }
        : {}),
    };
  }
  return null;
}

export function matchesPagePrefix(pathname, pathPrefix) {
  const cleanPath = pathname && pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";
  const cleanPrefix = pathPrefix && pathPrefix.length > 1 ? pathPrefix.replace(/\/+$/, "") : "/";
  if (cleanPrefix === "/") return true;
  return cleanPath === cleanPrefix || cleanPath.startsWith(cleanPrefix + "/");
}

/**
 * Resolves the highest-priority RegisteredBinding for a board + list of active page URLs.
 * Priority:
 *   1. Longest matching `page` (origin + pathPrefix)
 *   2. Exact matching `board` (boardKey)
 */
export function resolveBindingForContext(bindings, { boardKey = "", pageUrls = [] } = {}) {
  const list = Array.isArray(bindings) ? bindings : [];
  let bestPage = null;
  let bestPrefixLen = -1;
  let matchedUrl = null;

  for (const rawUrl of pageUrls) {
    const parsed = normalizePageTarget(rawUrl);
    if (!parsed) continue;
    for (const b of list) {
      if (b?.target?.kind !== "page") continue;
      if (b.target.origin !== parsed.origin) continue;
      if (!matchesPagePrefix(parsed.pathPrefix, b.target.pathPrefix)) continue;
      const len = b.target.pathPrefix.length;
      if (len > bestPrefixLen) {
        bestPrefixLen = len;
        bestPage = b;
        matchedUrl = rawUrl;
      }
    }
  }
  if (bestPage) {
    return { binding: bestPage, matchKind: "page", matchedUrl };
  }

  if (boardKey) {
    const boardMatch = list.find(
      (b) => b?.target?.kind === "board" && b.target.boardKey === boardKey,
    );
    if (boardMatch) {
      return { binding: boardMatch, matchKind: "board", matchedUrl: null };
    }
  }
  return { binding: null, matchKind: null, matchedUrl: null };
}

export function isTerminalJobStatus(status) {
  return status === "replied" || status === "failed" || status === "cancelled";
}

export function isActiveJobStatus(status) {
  return status === "pushed_to_tui" || status === "running" || status === "doing";
}

export function routingKeyForBinding(binding) {
  const cwd = normalizeCwd(binding?.cwd);
  return cwd ? `cwd:${cwd}` : `binding:${binding?.id || binding?.agentInstanceId || "default"}`;
}

function shortId(prefix) {
  return `${prefix}_${randomBytes(4).toString("hex")}`;
}

function ensureDirSync(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function atomicWriteJsonSync(filePath, data) {
  ensureDirSync(dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(2).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function withFileLockSync(lockPath, fn) {
  ensureDirSync(dirname(lockPath));
  const deadline = Date.now() + 3_000;
  let fd = null;

  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}\n`, "utf8");
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 5_000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error("Timed out waiting for Scope agent store lock");
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      /* ignore */
    }
  }
}

export function createAgentRegistryStore(options = {}) {
  const rootDir = resolve(
    options.rootDir ?? process.env.SCOPE_HANDOFF_DIR ?? join(".scope-local", "handoff"),
  );
  const registryPath = join(rootDir, "registry.json");
  const jobsPath = join(rootDir, "jobs.json");
  const lockPath = join(rootDir, ".registry.lock");

  function withLock(fn) {
    return withFileLockSync(lockPath, fn);
  }

  function readBindingsUnlocked() {
    ensureDirSync(rootDir);
    if (!fs.existsSync(registryPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(registryPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeBindingsUnlocked(list) {
    atomicWriteJsonSync(registryPath, list);
  }

  function readJobsUnlocked() {
    ensureDirSync(rootDir);
    if (!fs.existsSync(jobsPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(jobsPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeJobsUnlocked(list) {
    const trimmed = list.length > MAX_JOBS_RETAINED ? list.slice(0, MAX_JOBS_RETAINED) : list;
    atomicWriteJsonSync(jobsPath, trimmed);
  }

  function listBindings() {
    return withLock(() => readBindingsUnlocked());
  }

  function getBinding(id) {
    if (!id) return null;
    return withLock(() => readBindingsUnlocked().find((b) => b.id === id) ?? null);
  }

  function upsertBinding(input, fallbackOrigin = "http://127.0.0.1:5173") {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const target = normalizeTarget(input.target, fallbackOrigin);
      if (!target) {
        throw Object.assign(
          new Error("有効な紐付け対象（ページ URL またはボード）を指定してください。"),
          {
            status: 400,
          },
        );
      }
      const agentKind = VALID_AGENT_KINDS.has(input.agentKind)
        ? input.agentKind
        : inferAgentKind(input.agentKind);
      if (!agentKind) {
        throw Object.assign(
          new Error("agentKind は agy / claude-code / codex のいずれかを指定してください。"),
          { status: 400 },
        );
      }

      const targetKey = targetKeyFor(target);
      const existingIdx = bindings.findIndex(
        (b) => (input.id && b.id === input.id) || b.targetKey === targetKey,
      );
      const prev = existingIdx >= 0 ? bindings[existingIdx] : null;
      const now = new Date().toISOString();
      const cwd = normalizeCwd(input.cwd ?? prev?.cwd ?? "");
      const folder = cwd ? cwd.split("/").filter(Boolean).pop() || "" : "";
      const defaultInstanceId = `${agentKind}-${(folder || "workspace").replace(/[^a-z0-9_-]/gi, "-").toLowerCase()}`;
      const agentInstanceId =
        typeof input.agentInstanceId === "string" && input.agentInstanceId.trim()
          ? input.agentInstanceId.trim().slice(0, 80)
          : prev?.agentInstanceId || defaultInstanceId;
      const label =
        typeof input.label === "string" && input.label.trim()
          ? input.label.trim().slice(0, 80)
          : prev?.label || `${agentKind}${folder ? ` (${folder})` : ""}`;
      const presence = VALID_PRESENCES.has(input.presence)
        ? input.presence
        : prev?.presence || "offline";
      const executionMode = VALID_EXEC_MODES.has(input.executionMode)
        ? input.executionMode
        : prev?.executionMode || "real-cli";
      const heartbeatTtlMs =
        typeof input.heartbeatTtlMs === "number" && input.heartbeatTtlMs >= 5_000
          ? Math.round(input.heartbeatTtlMs)
          : prev?.heartbeatTtlMs || DEFAULT_HEARTBEAT_TTL_MS;
      const extraArgs = Array.isArray(input.extraArgs)
        ? input.extraArgs.filter((x) => typeof x === "string" && x.trim()).slice(0, 20)
        : prev?.extraArgs;

      const record = {
        id: prev?.id || (typeof input.id === "string" && input.id.trim()) || shortId("bind"),
        targetKey,
        target,
        agentInstanceId,
        agentKind,
        label,
        cwd,
        presence,
        executionMode,
        connectedTuiId:
          input.connectedTuiId !== undefined
            ? input.connectedTuiId
            : (prev?.connectedTuiId ?? null),
        heartbeatTtlMs,
        lastHeartbeatAt: presence === "online" ? now : (prev?.lastHeartbeatAt ?? null),
        ...(extraArgs?.length ? { extraArgs } : {}),
        registeredAt: prev?.registeredAt || now,
        updatedAt: now,
      };

      if (existingIdx >= 0) {
        bindings[existingIdx] = record;
      } else {
        bindings.unshift(record);
      }
      writeBindingsUnlocked(bindings);
      return { binding: record, bindings };
    });
  }

  function updateBinding(id, patch, fallbackOrigin = "http://127.0.0.1:5173") {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const idx = bindings.findIndex((b) => b.id === id);
      if (idx < 0) return null;
      const prev = bindings[idx];
      const now = new Date().toISOString();

      let target = prev.target;
      let targetKey = prev.targetKey;
      if (patch.target !== undefined) {
        const nextTarget = normalizeTarget(patch.target, fallbackOrigin);
        if (!nextTarget) {
          throw Object.assign(new Error("有効な紐付け対象を指定してください。"), { status: 400 });
        }
        target = nextTarget;
        targetKey = targetKeyFor(nextTarget);
      }

      const agentKind =
        patch.agentKind !== undefined
          ? VALID_AGENT_KINDS.has(patch.agentKind)
            ? patch.agentKind
            : inferAgentKind(patch.agentKind)
          : prev.agentKind;
      if (!agentKind) {
        throw Object.assign(new Error("Invalid agentKind"), { status: 400 });
      }

      const presence =
        patch.presence !== undefined
          ? VALID_PRESENCES.has(patch.presence)
            ? patch.presence
            : prev.presence
          : prev.presence;
      const executionMode =
        patch.executionMode !== undefined
          ? VALID_EXEC_MODES.has(patch.executionMode)
            ? patch.executionMode
            : prev.executionMode
          : prev.executionMode;

      const updated = {
        ...prev,
        target,
        targetKey,
        agentKind,
        agentInstanceId:
          typeof patch.agentInstanceId === "string" && patch.agentInstanceId.trim()
            ? patch.agentInstanceId.trim().slice(0, 80)
            : prev.agentInstanceId,
        label:
          typeof patch.label === "string" && patch.label.trim()
            ? patch.label.trim().slice(0, 80)
            : prev.label,
        cwd: patch.cwd !== undefined ? normalizeCwd(patch.cwd) : prev.cwd,
        presence,
        executionMode,
        connectedTuiId:
          patch.connectedTuiId !== undefined
            ? patch.connectedTuiId
            : presence === "offline"
              ? null
              : prev.connectedTuiId,
        heartbeatTtlMs:
          typeof patch.heartbeatTtlMs === "number" && patch.heartbeatTtlMs >= 5_000
            ? Math.round(patch.heartbeatTtlMs)
            : prev.heartbeatTtlMs,
        lastHeartbeatAt: presence === "online" ? now : prev.lastHeartbeatAt,
        updatedAt: now,
      };
      if (Array.isArray(patch.extraArgs)) {
        const clean = patch.extraArgs.filter((x) => typeof x === "string" && x.trim()).slice(0, 20);
        if (clean.length) updated.extraArgs = clean;
        else delete updated.extraArgs;
      }

      bindings[idx] = updated;
      writeBindingsUnlocked(bindings);
      return { binding: updated, bindings };
    });
  }

  function deleteBinding(id) {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const next = bindings.filter((b) => b.id !== id);
      if (next.length === bindings.length) return null;
      writeBindingsUnlocked(next);
      return { bindings: next };
    });
  }

  function heartbeat({ bindingId, agentInstanceId, tuiId, presence = "online", heartbeatTtlMs }) {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const now = new Date().toISOString();
      const matched = [];

      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        const hit =
          (bindingId && b.id === bindingId) ||
          (tuiId && b.connectedTuiId === tuiId) ||
          (agentInstanceId && b.agentInstanceId === agentInstanceId);
        if (!hit) continue;
        const nextPresence = VALID_PRESENCES.has(presence) ? presence : "online";
        const updated = {
          ...b,
          presence: nextPresence,
          connectedTuiId: nextPresence === "offline" ? null : (tuiId ?? b.connectedTuiId),
          heartbeatTtlMs:
            typeof heartbeatTtlMs === "number" && heartbeatTtlMs >= 5_000
              ? Math.round(heartbeatTtlMs)
              : b.heartbeatTtlMs,
          lastHeartbeatAt: now,
          updatedAt: now,
        };
        bindings[i] = updated;
        matched.push(updated);
      }

      if (matched.length) writeBindingsUnlocked(bindings);
      return { matched, bindings };
    });
  }

  function linkTuiSession({ tuiId, bindingId, cwd, agentKind, agentInstanceId, heartbeatTtlMs }) {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const cleanCwd = normalizeCwd(cwd);
      const kind = inferAgentKind(agentKind);
      const now = new Date().toISOString();
      const matched = [];

      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        const hit =
          (bindingId && b.id === bindingId) ||
          (agentInstanceId && b.agentInstanceId === agentInstanceId) ||
          (!bindingId && cleanCwd && b.cwd === cleanCwd && (!kind || b.agentKind === kind));
        if (!hit) continue;
        const updated = {
          ...b,
          presence: "online",
          connectedTuiId: tuiId,
          heartbeatTtlMs:
            typeof heartbeatTtlMs === "number" && heartbeatTtlMs >= 5_000
              ? Math.round(heartbeatTtlMs)
              : b.heartbeatTtlMs,
          lastHeartbeatAt: now,
          updatedAt: now,
        };
        bindings[i] = updated;
        matched.push(updated);
      }

      if (matched.length) writeBindingsUnlocked(bindings);
      return { matched, bindings };
    });
  }

  function unlinkTuiSession(tuiId) {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const now = new Date().toISOString();
      const demoted = [];

      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        if (b.connectedTuiId !== tuiId) continue;
        const updated = {
          ...b,
          presence: "offline",
          connectedTuiId: null,
          updatedAt: now,
        };
        bindings[i] = updated;
        demoted.push(updated);
      }

      if (demoted.length) writeBindingsUnlocked(bindings);
      return { demoted, bindings };
    });
  }

  function reapExpiredHeartbeats(nowMs = Date.now(), liveTuiIds = new Set()) {
    return withLock(() => {
      const bindings = readBindingsUnlocked();
      const demoted = [];
      let changed = false;

      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        if (b.presence !== "online") continue;
        // Live SSE-connected scope-tui stays online even between heartbeats.
        if (b.connectedTuiId && liveTuiIds.has(b.connectedTuiId)) continue;
        const ttl = b.heartbeatTtlMs || DEFAULT_HEARTBEAT_TTL_MS;
        const lastMs = Date.parse(b.lastHeartbeatAt || b.updatedAt || "");
        if (!Number.isFinite(lastMs) || nowMs - lastMs > ttl) {
          const updated = {
            ...b,
            presence: "offline",
            connectedTuiId: null,
            updatedAt: new Date(nowMs).toISOString(),
          };
          bindings[i] = updated;
          demoted.push(updated);
          changed = true;
        }
      }

      if (changed) writeBindingsUnlocked(bindings);
      return { demoted, bindings };
    });
  }

  // --- Dispatch Jobs (PxHardened.tla state machine) ---

  function listJobs(filter = {}) {
    return withLock(() => {
      let jobs = readJobsUnlocked();
      if (filter.boardKey) jobs = jobs.filter((j) => j.boardKey === filter.boardKey);
      if (filter.bindingId) jobs = jobs.filter((j) => j.bindingId === filter.bindingId);
      if (filter.status) jobs = jobs.filter((j) => j.status === filter.status);
      return jobs;
    });
  }

  function getJob(id) {
    if (!id) return null;
    return withLock(() => readJobsUnlocked().find((j) => j.id === id) ?? null);
  }

  function enqueueJob(input) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idempotencyKey =
        typeof input.idempotencyKey === "string" && input.idempotencyKey.trim()
          ? input.idempotencyKey.trim()
          : input.exportId;

      if (idempotencyKey) {
        const existing = jobs.find((j) => j.idempotencyKey === idempotencyKey);
        if (existing) {
          return { job: existing, deduplicated: true, jobs };
        }
      }

      const now = new Date().toISOString();
      const job = {
        id: shortId("job"),
        idempotencyKey,
        exportId: input.exportId,
        boardKey: input.boardKey || "",
        project: input.project || "",
        targetKey: input.targetKey || "",
        routingKey: input.routingKey,
        bindingId: input.bindingId,
        agentInstanceId: input.agentInstanceId || "",
        agentKind: input.agentKind,
        label: input.label || input.agentKind,
        cwd: normalizeCwd(input.cwd),
        pageUrls: Array.isArray(input.pageUrls) ? input.pageUrls.slice(0, 20) : [],
        markIds: Array.isArray(input.markIds) ? input.markIds : [],
        instruction: input.instruction || "",
        status: "queued",
        attempt: 0,
        maxAttempts:
          typeof input.maxAttempts === "number" && input.maxAttempts > 0
            ? input.maxAttempts
            : DEFAULT_MAX_ATTEMPTS,
        createdAt: now,
        updatedAt: now,
      };

      jobs.unshift(job);
      writeJobsUnlocked(jobs);
      return { job, deduplicated: false, jobs };
    });
  }

  function claimNextQueuedForRoutingKey({
    routingKey,
    status,
    route,
    leaseMs,
    executedCommand,
    resolveBinding,
  }) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const bindings = readBindingsUnlocked();

      // Single-Flight invariant: at most 1 active job per routingKey (cwd) at any time.
      const hasActive = jobs.some(
        (j) => j.routingKey === routingKey && isActiveJobStatus(j.status),
      );
      if (hasActive) {
        return { claimed: null, binding: null, jobs };
      }

      // FIFO: jobs are newest-first, so pick the oldest queued item for this routingKey.
      let targetIdx = -1;
      for (let i = jobs.length - 1; i >= 0; i--) {
        const j = jobs[i];
        if (j.routingKey !== routingKey || j.status !== "queued") continue;
        if (j.attempt >= j.maxAttempts) continue;
        const binding = bindings.find((b) => b.id === j.bindingId) ?? null;
        if (resolveBinding && !resolveBinding(binding, j)) continue;
        targetIdx = i;
        break;
      }

      if (targetIdx < 0) {
        return { claimed: null, binding: null, jobs };
      }

      const prev = jobs[targetIdx];
      const binding = bindings.find((b) => b.id === prev.bindingId) ?? null;
      const decision =
        typeof status === "function"
          ? status(binding, prev)
          : { status, route, leaseMs, executedCommand };
      if (!decision || !decision.status) {
        return { claimed: null, binding, jobs };
      }

      const now = Date.now();
      const claimed = {
        ...prev,
        status: decision.status,
        route: decision.route,
        attempt: prev.attempt + 1,
        leaseExpiresAt: new Date(now + (decision.leaseMs || 180_000)).toISOString(),
        ...(decision.executedCommand ? { executedCommand: decision.executedCommand } : {}),
        error: undefined,
        updatedAt: new Date(now).toISOString(),
      };
      jobs[targetIdx] = claimed;
      writeJobsUnlocked(jobs);
      return { claimed, binding, jobs };
    });
  }

  function markJobDoingByExportId(exportId, extendLeaseMs = 300_000) {
    if (!exportId) return null;
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.exportId === exportId);
      if (idx < 0) return null;
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status)) return { job: prev, changed: false, jobs };
      const now = Date.now();
      const updated = {
        ...prev,
        status: "doing",
        leaseExpiresAt: new Date(now + extendLeaseMs).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { job: updated, changed: true, jobs };
    });
  }

  function extendJobLease(jobId, expectedAttempt, extendLeaseMs = 300_000) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.id === jobId);
      if (idx < 0) return null;
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status) || prev.attempt !== expectedAttempt) return null;
      const now = Date.now();
      const updated = {
        ...prev,
        leaseExpiresAt: new Date(now + extendLeaseMs).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return updated;
    });
  }

  function completeJob(jobId, { expectedAttempt, replySummary, durationMs } = {}) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.id === jobId);
      if (idx < 0) return { ok: false, reason: "not_found", jobs };
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status)) {
        return { ok: false, reason: "already_terminal", job: prev, jobs };
      }
      if (expectedAttempt !== undefined && prev.attempt !== expectedAttempt) {
        return { ok: false, reason: "stale_attempt", job: prev, jobs };
      }
      const now = new Date().toISOString();
      const updated = {
        ...prev,
        status: "replied",
        leaseExpiresAt: undefined,
        error: undefined,
        ...(typeof replySummary === "string" && replySummary.trim()
          ? { replySummary: replySummary.trim().slice(0, 2000) }
          : {}),
        ...(typeof durationMs === "number" ? { durationMs } : {}),
        updatedAt: now,
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { ok: true, job: updated, jobs };
    });
  }

  function completeJobByExportId(exportId, replySummary) {
    if (!exportId) return { ok: false, reason: "not_found" };
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.exportId === exportId);
      if (idx < 0) return { ok: false, reason: "not_found", jobs };
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status)) {
        return { ok: false, reason: "already_terminal", job: prev, jobs };
      }
      const now = new Date().toISOString();
      const updated = {
        ...prev,
        status: "replied",
        leaseExpiresAt: undefined,
        error: undefined,
        ...(typeof replySummary === "string" && replySummary.trim()
          ? { replySummary: replySummary.trim().slice(0, 2000) }
          : {}),
        updatedAt: now,
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { ok: true, job: updated, jobs };
    });
  }

  function failOrRequeueJob(jobId, { expectedAttempt, error, durationMs } = {}) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.id === jobId);
      if (idx < 0) return { ok: false, reason: "not_found", jobs };
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status)) {
        return { ok: false, reason: "already_terminal", job: prev, jobs };
      }
      if (expectedAttempt !== undefined && prev.attempt !== expectedAttempt) {
        return { ok: false, reason: "stale_attempt", job: prev, jobs };
      }
      const canRetry = prev.attempt < prev.maxAttempts;
      const now = new Date().toISOString();
      const updated = {
        ...prev,
        status: canRetry ? "queued" : "failed",
        leaseExpiresAt: undefined,
        error: String(error || "Execution failed").slice(0, 1000),
        ...(typeof durationMs === "number" ? { durationMs } : {}),
        updatedAt: now,
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { ok: true, job: updated, jobs };
    });
  }

  function retryJob(jobId) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.id === jobId);
      if (idx < 0) return null;
      const prev = jobs[idx];
      if (prev.status !== "failed" && prev.status !== "cancelled") {
        return { job: prev, changed: false, jobs };
      }
      const now = new Date().toISOString();
      const updated = {
        ...prev,
        status: "queued",
        maxAttempts: Math.max(prev.maxAttempts, prev.attempt + 1),
        leaseExpiresAt: undefined,
        error: undefined,
        updatedAt: now,
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { job: updated, changed: true, jobs };
    });
  }

  function cancelJob(jobId) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const idx = jobs.findIndex((j) => j.id === jobId);
      if (idx < 0) return null;
      const prev = jobs[idx];
      if (isTerminalJobStatus(prev.status)) {
        return { job: prev, changed: false, jobs };
      }
      const now = new Date().toISOString();
      const updated = {
        ...prev,
        status: "cancelled",
        leaseExpiresAt: undefined,
        error: "ユーザーによりキャンセルされました",
        updatedAt: now,
      };
      jobs[idx] = updated;
      writeJobsUnlocked(jobs);
      return { job: updated, changed: true, jobs };
    });
  }

  function reapExpiredLeases(nowMs = Date.now(), { forceReapRunning = false } = {}) {
    return withLock(() => {
      const jobs = readJobsUnlocked();
      const reaped = [];
      const affectedRoutingKeys = new Set();
      let changed = false;

      for (let i = 0; i < jobs.length; i++) {
        const j = jobs[i];
        if (!isActiveJobStatus(j.status)) continue;
        const leaseMs = j.leaseExpiresAt ? Date.parse(j.leaseExpiresAt) : 0;
        const expired =
          (forceReapRunning && (j.status === "running" || j.status === "doing")) ||
          (leaseMs > 0 && nowMs >= leaseMs);
        if (!expired) continue;

        const canRetry = j.attempt < j.maxAttempts;
        const reason = forceReapRunning
          ? "サーバー再起動により中断されたジョブを回収しました"
          : `Lease 期限切れ (attempt #${j.attempt})`;
        const updated = {
          ...j,
          status: canRetry ? "queued" : "failed",
          leaseExpiresAt: undefined,
          error: canRetry ? reason : `${reason}（最大リトライ回数到達）`,
          updatedAt: new Date(nowMs).toISOString(),
        };
        jobs[i] = updated;
        reaped.push(updated);
        affectedRoutingKeys.add(j.routingKey);
        changed = true;
      }

      if (changed) writeJobsUnlocked(jobs);
      return { reaped, affectedRoutingKeys: [...affectedRoutingKeys], jobs };
    });
  }

  async function ensureInitialized() {
    await mkdir(rootDir, { recursive: true });
  }

  return {
    rootDir,
    registryPath,
    jobsPath,
    ensureInitialized,
    listBindings,
    getBinding,
    upsertBinding,
    updateBinding,
    deleteBinding,
    heartbeat,
    linkTuiSession,
    unlinkTuiSession,
    reapExpiredHeartbeats,
    listJobs,
    getJob,
    enqueueJob,
    claimNextQueuedForRoutingKey,
    markJobDoingByExportId,
    extendJobLease,
    completeJob,
    completeJobByExportId,
    failOrRequeueJob,
    retryJob,
    cancelJob,
    reapExpiredLeases,
  };
}
