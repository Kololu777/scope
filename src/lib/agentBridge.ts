import type { AgentCropAsset, AgentImageAsset } from "./export";
import type { Board, DiagnosticItem, Mark, PageView, ReplayStep, Size } from "./model";
import { applyAgentUpdatesCore } from "../../server/board-ops.mjs";
import { connectScopeSocket } from "./scopeSocket";

export type AgentKind = "agy" | "claude-code" | "codex";
export type AgentPresence = "online" | "offline";
export type ExecutionMode = "real-cli" | "queue-only" | "mock";

export type BindingTarget =
  | {
      kind: "page";
      origin: string;
      pathPrefix: string;
      label?: string;
    }
  | {
      kind: "board";
      boardKey: string;
      project: string;
      workspaceUrl?: string;
    };

export type RegisteredBinding = {
  id: string;
  targetKey: string;
  target: BindingTarget;
  agentInstanceId: string;
  agentKind: AgentKind;
  label: string;
  cwd: string;
  presence: AgentPresence;
  executionMode: ExecutionMode;
  connectedTuiId: string | null;
  heartbeatTtlMs: number;
  lastHeartbeatAt: string | null;
  extraArgs?: string[];
  registeredAt: string;
  updatedAt: string;
};

export type JobStatus =
  | "queued"
  | "pushed_to_tui"
  | "running"
  | "doing"
  | "replied"
  | "failed"
  | "cancelled";

export type DeliveryRoute = "tui-push" | "headless-fallback";

export type DispatchJob = {
  id: string;
  idempotencyKey: string;
  exportId: string;
  boardKey: string;
  project: string;
  targetKey: string;
  routingKey: string;
  bindingId: string;
  agentInstanceId: string;
  agentKind: AgentKind;
  label: string;
  cwd: string;
  pageUrls: string[];
  markIds: string[];
  instruction: string;
  status: JobStatus;
  route?: DeliveryRoute;
  attempt: number;
  maxAttempts: number;
  leaseExpiresAt?: string;
  executedCommand?: string;
  durationMs?: number;
  error?: string;
  replySummary?: string;
  createdAt: string;
  updatedAt: string;
};

export type ExportSurfaceRecipe = {
  surfaceId: string;
  variantId?: string;
  deviceId?: string;
  markIds?: string[];
  label: string;
  url: string;
  viewport: Size;
  scroll?: PageView["scroll"];
  colorScheme?: "light" | "dark";
  steps?: ReplayStep[];
  /** Projected crop rects in surface CSS px per markId, captured alongside Clean Before. */
  cropRects?: Record<string, { x: number; y: number; width: number; height: number }>;
};

export type ConnectedAgent = {
  id: string;
  name: string;
  command: string;
  cwd: string;
  label: string;
  pid: number | null;
  connectedAt: string;
  boundBoardKey: string | null;
  autoBindEligible?: boolean;
  busy: boolean;
  lastExportId: string | null;
};

export type AgentPref = {
  cwd: string;
  name: string;
  label: string;
};

export const AGENT_KIND_META: Record<
  AgentKind,
  { name: string; shortName: string; cli: string; headlessPreview: string }
> = {
  agy: {
    name: "Agy (Antigravity)",
    shortName: "Agy",
    cli: "agy",
    headlessPreview: 'agy -p "<instruction>" --output-format text',
  },
  "claude-code": {
    name: "Claude Code",
    shortName: "Claude",
    cli: "claude",
    headlessPreview: 'claude -p "<instruction>" --output-format text',
  },
  codex: {
    name: "Codex",
    shortName: "Codex",
    cli: "codex",
    headlessPreview: 'codex exec "<instruction>"',
  },
};

export const EXECUTION_MODE_LABEL: Record<ExecutionMode, string> = {
  "real-cli": "自動起動して実行",
  "queue-only": "起動待ちキュー",
  mock: "モック実行",
};

export type AgentSetupInfo = {
  scopeRoot: string;
  tuiScript: string;
  mcpScript: string;
};

let cachedSetupPromise: Promise<AgentSetupInfo | null> | null = null;

export function fetchAgentSetupInfo(): Promise<AgentSetupInfo | null> {
  if (!cachedSetupPromise) {
    cachedSetupPromise = fetch("/api/agent/setup")
      .then((res) => (res.ok ? (res.json() as Promise<AgentSetupInfo>) : null))
      .catch(() => null);
  }
  return cachedSetupPromise;
}

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  queued: "待機中",
  pushed_to_tui: "TUI送信済",
  running: "自動実行中",
  doing: "対応中",
  replied: "完了",
  failed: "失敗",
  cancelled: "キャンセル",
};

export function inferAgentKindClient(raw: string): AgentKind {
  const s = raw.trim().toLowerCase();
  if (s.includes("claude")) return "claude-code";
  if (s.includes("codex")) return "codex";
  return "agy";
}

export function normalizePageUrlClient(
  rawUrl: string,
): { origin: string; pathPrefix: string } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const base = typeof location !== "undefined" ? location.href : "http://127.0.0.1:5173/";
    const u = new URL(trimmed, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const pathPrefix = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "/";
    return { origin: u.origin, pathPrefix };
  } catch {
    return null;
  }
}

function matchesPagePrefix(pathname: string, pathPrefix: string): boolean {
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";
  const cleanPrefix = pathPrefix.length > 1 ? pathPrefix.replace(/\/+$/, "") : "/";
  if (cleanPrefix === "/") return true;
  return cleanPath === cleanPrefix || cleanPath.startsWith(cleanPrefix + "/");
}

export type ResolvedBinding = {
  binding: RegisteredBinding | null;
  matchKind: "page" | "board" | null;
  matchedUrl: string | null;
};

export function resolveBindingForContext(
  bindings: RegisteredBinding[],
  boardKey: string,
  pageUrls: string[],
): ResolvedBinding {
  let bestPage: RegisteredBinding | null = null;
  let bestPrefixLen = -1;
  let matchedUrl: string | null = null;

  for (const rawUrl of pageUrls) {
    const parsed = normalizePageUrlClient(rawUrl);
    if (!parsed) continue;
    for (const b of bindings) {
      if (b.target.kind !== "page") continue;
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
    const boardMatch = bindings.find(
      (b) => b.target.kind === "board" && b.target.boardKey === boardKey,
    );
    if (boardMatch) {
      return { binding: boardMatch, matchKind: "board", matchedUrl: null };
    }
  }
  return { binding: null, matchKind: null, matchedUrl: null };
}

export function formatBindingTarget(target: BindingTarget): string {
  if (target.kind === "page") {
    const host = target.origin.replace(/^https?:\/\//, "");
    return `${host}${target.pathPrefix === "/" ? "/*" : target.pathPrefix}`;
  }
  return target.project || "このボード";
}

export function isActiveJob(job: DispatchJob): boolean {
  return (
    job.status === "queued" ||
    job.status === "pushed_to_tui" ||
    job.status === "running" ||
    job.status === "doing"
  );
}

export function routingKeyForBindingClient(binding: RegisteredBinding): string {
  const clean = binding.cwd.trim().replace(/\/+$/, "");
  return clean ? `cwd:${clean}` : `binding:${binding.id}`;
}

const AGENT_PREF_PREFIX = "scope.agentPref.v1.";

export function readAgentPref(boardKey: string): AgentPref | null {
  if (!boardKey || typeof localStorage === "undefined") return null;
  try {
    const parsed = JSON.parse(
      localStorage.getItem(AGENT_PREF_PREFIX + boardKey) ?? "null",
    ) as Partial<AgentPref> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const cwd = typeof parsed.cwd === "string" ? parsed.cwd : "";
    const name = typeof parsed.name === "string" ? parsed.name : "";
    const label = typeof parsed.label === "string" ? parsed.label : "";
    return cwd || name || label ? { cwd, name, label } : null;
  } catch {
    return null;
  }
}

export function writeAgentPref(boardKey: string, pref: AgentPref | null) {
  if (!boardKey || typeof localStorage === "undefined") return;
  try {
    if (pref) localStorage.setItem(AGENT_PREF_PREFIX + boardKey, JSON.stringify(pref));
    else localStorage.removeItem(AGENT_PREF_PREFIX + boardKey);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export type AgentStatusUpdate = {
  id: string;
  exportId: string | null;
  boardKey: string;
  markIds: string[];
  status: "doing" | "done";
  resolution?: string;
  at: string;
};

export type AgentExportResult = {
  id: string;
  exportSeq?: number;
  dispatched: boolean;
  queued?: boolean;
  route?: DeliveryRoute | null;
  job?: DispatchJob | null;
  binding?: RegisteredBinding | null;
  agent: ConnectedAgent | null;
  instruction: string;
  promptPath: string;
  imagePath: string | null;
};

export function folderName(cwd: string) {
  const clean = cwd.replace(/\/+$/, "");
  if (!clean) return "";
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      const comma = value.indexOf(",");
      resolve(comma >= 0 ? value.slice(comma + 1) : value);
    };
    reader.onerror = () => reject(new Error("PNG データの変換に失敗しました。"));
    reader.readAsDataURL(blob);
  });
}

export async function sendAgentExport(payload: {
  boardKey: string;
  workspaceUrl: string;
  project: string;
  preferred: string | null;
  prompt: string;
  imageBase64?: string;
  images?: AgentImageAsset[];
  crops?: AgentCropAsset[];
  marks: { id: string; num: number; body: string }[];
  markDetails?: Mark[];
  recipes?: ExportSurfaceRecipe[];
  diagnostics?: DiagnosticItem[];
  agentId?: string | null;
  bindingId?: string | null;
  idempotencyKey?: string;
  pageUrls?: string[];
  dispatch?: boolean;
}): Promise<AgentExportResult> {
  const res = await fetch("/api/agent/exports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as AgentExportResult & { error?: string };
  if (!res.ok) throw new Error(data.error || "Agent への送信に失敗しました。");
  return data;
}

export type UpsertBindingInput = {
  id?: string;
  target: BindingTarget | { kind: "page"; url: string; label?: string };
  agentKind: AgentKind;
  agentInstanceId?: string;
  label?: string;
  cwd: string;
  presence?: AgentPresence;
  executionMode?: ExecutionMode;
  extraArgs?: string[];
};

export async function saveAgentBinding(
  input: UpsertBindingInput,
): Promise<{ binding: RegisteredBinding; bindings: RegisteredBinding[] }> {
  const res = await fetch("/api/agent/bindings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as {
    binding?: RegisteredBinding;
    bindings?: RegisteredBinding[];
    error?: string;
  };
  if (!res.ok || !data.binding) {
    throw new Error(data.error || "Agent の登録に失敗しました。");
  }
  return { binding: data.binding, bindings: data.bindings ?? [] };
}

export async function patchAgentBinding(
  id: string,
  patch: Partial<UpsertBindingInput>,
): Promise<{ binding: RegisteredBinding; bindings: RegisteredBinding[] }> {
  const res = await fetch(`/api/agent/bindings/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as {
    binding?: RegisteredBinding;
    bindings?: RegisteredBinding[];
    error?: string;
  };
  if (!res.ok || !data.binding) {
    throw new Error(data.error || "Agent 設定の更新に失敗しました。");
  }
  return { binding: data.binding, bindings: data.bindings ?? [] };
}

export async function deleteAgentBinding(id: string): Promise<RegisteredBinding[]> {
  const res = await fetch(`/api/agent/bindings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = (await res.json().catch(() => ({}))) as {
    bindings?: RegisteredBinding[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "紐付けの削除に失敗しました。");
  return data.bindings ?? [];
}

export async function retryDispatchJob(id: string): Promise<DispatchJob[]> {
  const res = await fetch(`/api/agent/jobs/${encodeURIComponent(id)}/retry`, {
    method: "POST",
  });
  const data = (await res.json().catch(() => ({}))) as {
    jobs?: DispatchJob[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "ジョブの再送に失敗しました。");
  return data.jobs ?? [];
}

export async function cancelDispatchJob(id: string): Promise<DispatchJob[]> {
  const res = await fetch(`/api/agent/jobs/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
  });
  const data = (await res.json().catch(() => ({}))) as {
    jobs?: DispatchJob[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "ジョブのキャンセルに失敗しました。");
  return data.jobs ?? [];
}

export function applyAgentUpdates(board: Board, updates: AgentStatusUpdate[]): Board {
  return applyAgentUpdatesCore(board, updates);
}

// Lightweight WebSocket subscription for gallery / overview pages (no boardKey needed).
export function subscribeAgentEvents({
  boardKey = "",
  onAgents,
  onBindings,
  onJobs,
  onUpdates,
}: {
  boardKey?: string;
  onAgents: (agents: ConnectedAgent[]) => void;
  onBindings?: (bindings: RegisteredBinding[]) => void;
  onJobs?: (jobs: DispatchJob[]) => void;
  onUpdates: (updates: AgentStatusUpdate[]) => void;
}) {
  const handle = connectScopeSocket({
    boardKey,
    onSync: ({ agents, bindings, jobs, updates }) => {
      onAgents(agents);
      onBindings?.(bindings);
      onJobs?.(jobs);
      if (updates.length) onUpdates(updates);
    },
    onAgents,
    onBindings,
    onJobs,
    onStatus: (update) => onUpdates([update]),
  });
  return () => handle.close();
}
