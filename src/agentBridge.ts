import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentCropAsset, AgentImageAsset } from "./export";
import type { Board } from "./model";
import { statusOf } from "./model";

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

type AgentPref = {
  cwd: string;
  name: string;
  label: string;
};

const AGENT_PREF_PREFIX = "scope.agentPref.v1.";

function readAgentPref(boardKey: string): AgentPref | null {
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

function writeAgentPref(boardKey: string, pref: AgentPref | null) {
  if (!boardKey || typeof localStorage === "undefined") return;
  try {
    if (pref) localStorage.setItem(AGENT_PREF_PREFIX + boardKey, JSON.stringify(pref));
    else localStorage.removeItem(AGENT_PREF_PREFIX + boardKey);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function matchesAgentPref(agent: ConnectedAgent, pref: AgentPref) {
  if (pref.label && agent.label === pref.label && (!pref.cwd || agent.cwd === pref.cwd))
    return true;
  if (pref.cwd && agent.cwd === pref.cwd && (!pref.name || agent.name === pref.name)) return true;
  return !pref.cwd && !pref.label && Boolean(pref.name) && agent.name === pref.name;
}

export function pickAutoBindAgent(
  agents: ConnectedAgent[],
  boardKey: string,
  pref: AgentPref | null,
  suppressedIds: Set<string>,
): ConnectedAgent | null {
  if (!boardKey || agents.some((a) => a.boundBoardKey === boardKey)) return null;
  const unbound = agents.filter(
    (a) => a.boundBoardKey === null && a.autoBindEligible !== false && !suppressedIds.has(a.id),
  );
  if (!unbound.length) return null;
  if (pref) {
    const remembered = unbound.find((a) => matchesAgentPref(a, pref));
    if (remembered) return remembered;
  }
  return unbound.length === 1 ? unbound[0] : null;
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

export async function bindAgent(boardKey: string, agentId: string | null, auto = false) {
  const res = await fetch("/api/agent/bind", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(auto ? { boardKey, agentId, auto: true } : { boardKey, agentId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    agents?: ConnectedAgent[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "Agent の接続に失敗しました。");
  return data.agents ?? [];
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
    if (
      !update?.id ||
      !Array.isArray(update.markIds) ||
      !update.markIds.length ||
      result.appliedAgentUpdates?.includes(update.id)
    )
      continue;
    const ids = new Set(update.markIds);
    let touched = false;
    const marks = result.marks.map((mark) => {
      if (!ids.has(mark.id)) return mark;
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
    const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), update.id];
    result = touched
      ? { ...result, marks, appliedAgentUpdates }
      : { ...result, appliedAgentUpdates };
  }
  return result;
}

type AgentBroadcast =
  | { type: "agents"; agents: ConnectedAgent[] }
  | { type: "status"; update: AgentStatusUpdate };

const AGENT_CHANNEL = "scope.agent.bridge.v1";

export function subscribeAgentEvents({
  boardKey,
  onAgents,
  onUpdates,
}: {
  boardKey?: string;
  onAgents: (agents: ConnectedAgent[]) => void;
  onUpdates: (updates: AgentStatusUpdate[]) => void;
}) {
  let active = true;
  const query = boardKey ? "?boardKey=" + encodeURIComponent(boardKey) : "";
  const embedded = typeof window !== "undefined" && window !== window.top;

  fetch("/api/agent/status" + query, { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { agents?: ConnectedAgent[]; updates?: AgentStatusUpdate[] } | null) => {
      if (!active || !data) return;
      if (Array.isArray(data.agents)) onAgents(data.agents);
      if (Array.isArray(data.updates) && data.updates.length) onUpdates(data.updates);
    })
    .catch(() => {});

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(AGENT_CHANNEL);
      channel.onmessage = (event: MessageEvent<AgentBroadcast>) => {
        if (!active || !event.data) return;
        if (event.data.type === "agents" && Array.isArray(event.data.agents))
          onAgents(event.data.agents);
        else if (event.data.type === "status" && event.data.update) {
          const u = event.data.update;
          if (!boardKey || !u.boardKey || u.boardKey === boardKey) onUpdates([u]);
        }
      };
    } catch {
      channel = null;
    }
  }

  // Embedded preview iframes share updates over BroadcastChannel so they never exhaust
  // the browser's 6-connection-per-origin HTTP/1.1 limit with duplicate SSE streams.
  let source: EventSource | null = null;
  const closeSource = () => {
    if (!source) return;
    source.close();
    source = null;
  };
  if (!embedded && typeof EventSource !== "undefined") {
    source = new EventSource("/api/agent/events" + query);
    source.addEventListener("agents", (event) => {
      if (!active) return;
      try {
        const data = JSON.parse((event as MessageEvent<string>).data) as {
          agents?: ConnectedAgent[];
        };
        if (Array.isArray(data.agents)) {
          onAgents(data.agents);
          channel?.postMessage({ type: "agents", agents: data.agents } satisfies AgentBroadcast);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });
    source.addEventListener("status", (event) => {
      if (!active) return;
      try {
        const data = JSON.parse((event as MessageEvent<string>).data) as {
          update?: AgentStatusUpdate;
        };
        if (data.update) {
          onUpdates([data.update]);
          channel?.postMessage({ type: "status", update: data.update } satisfies AgentBroadcast);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });
    window.addEventListener("pagehide", closeSource);
    window.addEventListener("beforeunload", closeSource);
  }

  return () => {
    active = false;
    closeSource();
    if (!embedded && typeof window !== "undefined") {
      window.removeEventListener("pagehide", closeSource);
      window.removeEventListener("beforeunload", closeSource);
    }
    channel?.close();
  };
}

export function useAgentBridge(
  boardKey: string,
  onStatusUpdates: (updates: AgentStatusUpdate[]) => void,
) {
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [error, setError] = useState("");
  const suppressedIdsRef = useRef<Set<string>>(new Set());
  const autoBindingRef = useRef<string | null>(null);

  useEffect(() => {
    suppressedIdsRef.current.clear();
    autoBindingRef.current = null;
  }, [boardKey]);

  useEffect(
    () =>
      subscribeAgentEvents({
        boardKey,
        onAgents: setAgents,
        onUpdates: onStatusUpdates,
      }),
    [boardKey, onStatusUpdates],
  );

  const boundAgent = agents.find((a) => a.boundBoardKey === boardKey) ?? null;

  useEffect(() => {
    if (typeof window !== "undefined" && window !== window.top) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const candidate = pickAutoBindAgent(
      agents,
      boardKey,
      readAgentPref(boardKey),
      suppressedIdsRef.current,
    );
    if (!candidate || autoBindingRef.current === candidate.id) return;
    let active = true;
    autoBindingRef.current = candidate.id;
    void bindAgent(boardKey, candidate.id, true)
      .then((next) => {
        if (active) setAgents(next);
      })
      .catch(() => {})
      .finally(() => {
        if (autoBindingRef.current === candidate.id) autoBindingRef.current = null;
      });
    return () => {
      active = false;
    };
  }, [agents, boardKey]);

  const bind = useCallback(
    async (agentId: string | null) => {
      setError("");
      try {
        if (agentId) {
          suppressedIdsRef.current.delete(agentId);
          const chosen = agents.find((a) => a.id === agentId);
          if (chosen)
            writeAgentPref(boardKey, {
              cwd: chosen.cwd,
              name: chosen.name,
              label: chosen.label,
            });
        } else {
          if (boundAgent) suppressedIdsRef.current.add(boundAgent.id);
          writeAgentPref(boardKey, null);
        }
        const next = await bindAgent(boardKey, agentId);
        setAgents(next);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [agents, boardKey, boundAgent],
  );

  return { agents, boundAgent, bind, error };
}
