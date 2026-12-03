import type { Board } from "./model";
import type { BoardOp } from "./boardOps";
import type {
  AgentPref,
  AgentStatusUpdate,
  ConnectedAgent,
  DispatchJob,
  RegisteredBinding,
} from "./agentBridge";
import type { PwJobEvent, VerificationReport } from "./pwClient";

const PROFILE_KEY = "scope.profile.v1";
let fallbackProfileId = "";

export function getProfileId(): string {
  if (typeof localStorage !== "undefined") {
    try {
      const existing = localStorage.getItem(PROFILE_KEY);
      if (existing) return existing;
    } catch {
      /* Storage disabled; fall back to in-memory profile id. */
    }
  }
  if (!fallbackProfileId) fallbackProfileId = crypto.randomUUID();
  return fallbackProfileId;
}

async function resolveProfileId(): Promise<string> {
  if (typeof localStorage !== "undefined") {
    try {
      const existing = localStorage.getItem(PROFILE_KEY);
      if (existing) return existing;
      const create = () => {
        const again = localStorage.getItem(PROFILE_KEY);
        if (again) return again;
        const id = crypto.randomUUID();
        localStorage.setItem(PROFILE_KEY, id);
        return id;
      };
      if (typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request(PROFILE_KEY, create).catch(create);
      }
      return create();
    } catch {
      /* Storage disabled; fall back to in-memory profile id. */
    }
  }
  if (!fallbackProfileId) fallbackProfileId = crypto.randomUUID();
  return fallbackProfileId;
}

export type PostBoardOpResult =
  | { ok: true; rev: number; board: Board; deferred?: boolean }
  | { ok: false; status: number; error: string };

const httpBoardQueues = new Map<string, Promise<unknown>>();

export function postBoardOpHttp(
  boardKey: string,
  op: BoardOp,
  opId: string = crypto.randomUUID(),
  seed?: Board,
  keepalive = false,
  meta?: { clientId?: string; clientSeq?: number },
): Promise<PostBoardOpResult> {
  const execute = async (): Promise<PostBoardOpResult> => {
    try {
      const res = await fetch("/api/board/op", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive,
        body: JSON.stringify({
          profileId: getProfileId(),
          boardKey,
          opId,
          op,
          seed,
          clientId: meta?.clientId,
          clientSeq: meta?.clientSeq,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        rev?: number;
        board?: Board;
        deferred?: boolean;
        error?: string;
      };
      if (!res.ok || !data.board || typeof data.rev !== "number") {
        return {
          ok: false,
          status: res.status,
          error: data.error || `HTTP ${res.status}`,
        };
      }
      return { ok: true, rev: data.rev, board: data.board, deferred: !!data.deferred };
    } catch (e) {
      return {
        ok: false,
        status: 0,
        error: e instanceof Error ? e.message : "Network error",
      };
    }
  };
  if (keepalive) return execute();
  const prev = httpBoardQueues.get(boardKey) ?? Promise.resolve();
  const next = prev.then(execute, execute);
  httpBoardQueues.set(
    boardKey,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

export type ScopeSocketCallbacks = {
  boardKey: string;
  getSeed?: () => Board;
  getPreferredAgent?: () => AgentPref | null;
  onSync?: (payload: {
    rev: number;
    board: Board | null;
    agents: ConnectedAgent[];
    bindings: RegisteredBinding[];
    jobs: DispatchJob[];
    updates: AgentStatusUpdate[];
  }) => void;
  onBoardSync?: (payload: { rev: number; board: Board; ackOpId: string | null }) => void;
  onAgents?: (agents: ConnectedAgent[]) => void;
  onBindings?: (bindings: RegisteredBinding[]) => void;
  onJobs?: (jobs: DispatchJob[]) => void;
  onStatus?: (update: AgentStatusUpdate) => void;
  onPwJob?: (job: PwJobEvent) => void;
  onVerified?: (report: VerificationReport) => void;
  onArtifactUpdated?: (slug: string) => void;
};

export type ScopeSocketHandle = {
  sendBoardOp: (
    opId: string,
    op: BoardOp,
    seed?: Board,
    meta?: { clientId?: string; clientSeq?: number },
  ) => boolean;
  sendMeta: (visible: boolean, preferredAgent: AgentPref | null) => void;
  bindAgent: (agentId: string | null) => Promise<ConnectedAgent[]>;
  isOpen: () => boolean;
  close: () => void;
};

export async function bindAgentHttp(
  boardKey: string,
  agentId: string | null,
): Promise<ConnectedAgent[]> {
  const res = await fetch("/api/agent/bind", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ boardKey, agentId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    agents?: ConnectedAgent[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "Agent の接続に失敗しました。");
  return data.agents ?? [];
}

export function connectScopeSocket(cb: ScopeSocketCallbacks): ScopeSocketHandle {
  const embedded = typeof window !== "undefined" && window !== window.top;
  let profileId = "";
  let ws: WebSocket | null = null;
  let closed = false;
  let retryMs = 200;
  let retryTimer: number | null = null;
  const pendingBinds = new Map<
    string,
    { resolve: (agents: ConnectedAgent[]) => void; reject: (err: Error) => void }
  >();

  function isVisible() {
    return !embedded && (typeof document === "undefined" || document.visibilityState !== "hidden");
  }

  function sendJson(payload: Record<string, unknown>) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function wsUrl() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/api/ws`;
  }

  async function open() {
    if (closed || typeof WebSocket === "undefined") return;
    if (!profileId) profileId = await resolveProfileId();
    if (closed) return;
    try {
      ws = new WebSocket(wsUrl());
    } catch {
      scheduleReconnect();
      return;
    }
    ws.addEventListener("open", () => {
      retryMs = 200;
      sendJson({
        type: "hello",
        profileId,
        boardKey: cb.boardKey,
        visible: isVisible(),
        preferredAgent: cb.getPreferredAgent?.() ?? null,
        seed: cb.getSeed?.(),
      });
    });
    ws.addEventListener("message", (event) => {
      if (closed || typeof event.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === "sync") {
        cb.onSync?.({
          rev: typeof msg.rev === "number" ? msg.rev : 0,
          board: (msg.board as Board | null) ?? null,
          agents: Array.isArray(msg.agents) ? (msg.agents as ConnectedAgent[]) : [],
          bindings: Array.isArray(msg.bindings) ? (msg.bindings as RegisteredBinding[]) : [],
          jobs: Array.isArray(msg.jobs) ? (msg.jobs as DispatchJob[]) : [],
          updates: Array.isArray(msg.updates) ? (msg.updates as AgentStatusUpdate[]) : [],
        });
      } else if (msg.type === "board.sync" && msg.board) {
        cb.onBoardSync?.({
          rev: typeof msg.rev === "number" ? msg.rev : 0,
          board: msg.board as Board,
          ackOpId: typeof msg.ackOpId === "string" ? msg.ackOpId : null,
        });
      } else if (msg.type === "agents" && Array.isArray(msg.agents)) {
        cb.onAgents?.(msg.agents as ConnectedAgent[]);
      } else if (msg.type === "bindings" && Array.isArray(msg.bindings)) {
        cb.onBindings?.(msg.bindings as RegisteredBinding[]);
      } else if (msg.type === "jobs" && Array.isArray(msg.jobs)) {
        cb.onJobs?.(msg.jobs as DispatchJob[]);
      } else if (msg.type === "status" && msg.update) {
        cb.onStatus?.(msg.update as AgentStatusUpdate);
      } else if (msg.type === "pw.job") {
        cb.onPwJob?.(msg as unknown as PwJobEvent);
      } else if (msg.type === "export.verified" && msg.report) {
        cb.onVerified?.(msg.report as VerificationReport);
      } else if (msg.type === "artifact:updated" && typeof msg.slug === "string") {
        cb.onArtifactUpdated?.(msg.slug);
      } else if (msg.type === "agent.bound" && typeof msg.reqId === "string") {
        const pending = pendingBinds.get(msg.reqId);
        if (pending) {
          pendingBinds.delete(msg.reqId);
          pending.resolve(Array.isArray(msg.agents) ? (msg.agents as ConnectedAgent[]) : []);
        }
      } else if (msg.type === "agent.error" && typeof msg.reqId === "string") {
        const pending = pendingBinds.get(msg.reqId);
        if (pending) {
          pendingBinds.delete(msg.reqId);
          pending.reject(
            new Error(typeof msg.error === "string" ? msg.error : "Agent の接続に失敗しました。"),
          );
        }
      }
    });
    ws.addEventListener("close", () => {
      ws = null;
      for (const [, p] of pendingBinds) p.reject(new Error("サーバーとの接続が切れました。"));
      pendingBinds.clear();
      if (!closed) scheduleReconnect();
    });
    ws.addEventListener("error", () => {
      try {
        ws?.close();
      } catch {
        /* Ignore */
      }
    });
  }

  function scheduleReconnect() {
    if (closed || retryTimer !== null) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      retryMs = Math.min(2000, retryMs * 2);
      void open();
    }, retryMs);
  }

  const onVisibility = () => {
    sendJson({
      type: "meta",
      visible: isVisible(),
      preferredAgent: cb.getPreferredAgent?.() ?? null,
    });
  };
  const onPageHide = () => {
    try {
      ws?.close();
    } catch {
      /* Ignore */
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);

  void open();

  return {
    sendBoardOp(opId, op, seed, meta) {
      return sendJson({
        type: "board.op",
        opId,
        boardKey: cb.boardKey,
        op,
        seed,
        clientId: meta?.clientId,
        clientSeq: meta?.clientSeq,
      });
    },
    sendMeta(visible, preferredAgent) {
      sendJson({ type: "meta", visible: !embedded && visible, preferredAgent });
    },
    bindAgent(agentId) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        const reqId = crypto.randomUUID();
        return new Promise<ConnectedAgent[]>((resolve, reject) => {
          pendingBinds.set(reqId, { resolve, reject });
          sendJson({ type: "agent.bind", reqId, boardKey: cb.boardKey, agentId });
        });
      }
      return bindAgentHttp(cb.boardKey, agentId);
    },
    isOpen() {
      return !!ws && ws.readyState === WebSocket.OPEN;
    },
    close() {
      closed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
      for (const [, p] of pendingBinds) p.reject(new Error("接続を閉じました。"));
      pendingBinds.clear();
      try {
        ws?.close();
      } catch {
        /* Ignore */
      }
      ws = null;
    },
  };
}
