import type { AgentCropAsset, AgentImageAsset } from "./export";
import type { Board, DiagnosticItem, Mark, PageView, ReplayStep, Size } from "./model";
import { statusOf } from "./model";
import { connectScopeSocket } from "./scopeSocket";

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

export function applyAgentUpdates(board: Board, updates: AgentStatusUpdate[]): Board {
  let result = board;
  for (const update of updates) {
    if (!update?.id || !Array.isArray(update.markIds) || !update.markIds.length) continue;
    const appliedSet = new Set(result.appliedAgentUpdates ?? []);
    if (appliedSet.has(update.id)) continue;
    const ids = new Set(update.markIds);
    let touched = false;
    const newlyAppliedKeys: string[] = [];
    const marks = result.marks.map((mark) => {
      if (!ids.has(mark.id)) return mark;
      const perMarkKey = `${update.id}::${mark.id}`;
      if (appliedSet.has(perMarkKey)) return mark;
      if (update.exportId && mark.lastExportId && mark.lastExportId !== update.exportId) {
        newlyAppliedKeys.push(perMarkKey);
        return mark;
      }
      newlyAppliedKeys.push(perMarkKey);
      const current = statusOf(mark);
      if (update.status === "doing") {
        if (current === "done" || current === "doing") return mark;
        touched = true;
        return { ...mark, status: "doing" as const };
      }
      if (update.status === "done") {
        const body = update.resolution?.trim() || mark.resolution?.body || "";
        const resolution = { body, at: update.at || new Date().toISOString() };
        if (current === "done" && mark.resolution?.body === resolution.body) return mark;
        touched = true;
        return { ...mark, status: "done" as const, resolution };
      }
      return mark;
    });
    const allPresent = update.markIds.every((mid) => result.marks.some((m) => m.id === mid));
    const additions = allPresent ? [...newlyAppliedKeys, update.id] : newlyAppliedKeys;
    if (!additions.length && !touched) continue;
    const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), ...additions];
    result = touched
      ? { ...result, marks, appliedAgentUpdates }
      : { ...result, appliedAgentUpdates };
  }
  return result;
}

// Lightweight WebSocket subscription for gallery / overview pages (no boardKey needed).
export function subscribeAgentEvents({
  boardKey = "",
  onAgents,
  onUpdates,
}: {
  boardKey?: string;
  onAgents: (agents: ConnectedAgent[]) => void;
  onUpdates: (updates: AgentStatusUpdate[]) => void;
}) {
  const handle = connectScopeSocket({
    boardKey,
    onSync: ({ agents, updates }) => {
      onAgents(agents);
      if (updates.length) onUpdates(updates);
    },
    onAgents,
    onStatus: (update) => onUpdates([update]),
  });
  return () => handle.close();
}
