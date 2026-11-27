import { useCallback, useEffect, useRef, useState } from "react";
import { loadBoard, type Board, type Config } from "./model";
import { reconcileFeedback } from "./releasedFeedback";
import { applyBoardOp, type BoardOp } from "./boardOps";
import {
  readAgentPref,
  writeAgentPref,
  type AgentStatusUpdate,
  type ConnectedAgent,
} from "./agentBridge";
import { connectScopeSocket, postBoardOpHttp, type ScopeSocketHandle } from "./scopeSocket";

type InFlightOp = { opId: string; op: BoardOp };
type UndoEntry = { undoOp: BoardOp; redoOp: BoardOp };

const MAX_UNDO_HISTORY = 30;
const historyStorageKey = (key: string) => "scope.history.v1." + key;

function loadHistoryStacks(key: string): { undo: UndoEntry[]; redo: UndoEntry[] } {
  try {
    const raw = JSON.parse(sessionStorage.getItem(historyStorageKey(key)) ?? "null");
    const valid = (list: unknown): UndoEntry[] =>
      Array.isArray(list)
        ? list
            .filter(
              (item): item is UndoEntry =>
                !!item &&
                typeof item === "object" &&
                typeof (item as UndoEntry).undoOp?.type === "string" &&
                typeof (item as UndoEntry).redoOp?.type === "string",
            )
            .slice(-MAX_UNDO_HISTORY)
        : [];
    return { undo: valid(raw?.undo), redo: valid(raw?.redo) };
  } catch {
    return { undo: [], redo: [] };
  }
}

function saveHistoryStacks(key: string, undo: UndoEntry[], redo: UndoEntry[]) {
  try {
    sessionStorage.setItem(
      historyStorageKey(key),
      JSON.stringify({
        undo: undo.slice(-MAX_UNDO_HISTORY),
        redo: redo.slice(0, MAX_UNDO_HISTORY),
      }),
    );
  } catch {
    /* Ignore sessionStorage quota or privacy errors. */
  }
}

function layoutSignature(board: Board): string {
  return JSON.stringify(board.canvasPositions ?? null);
}

function mirrorBoardCache(key: string, board: Board) {
  try {
    localStorage.setItem(key, JSON.stringify(board));
    return true;
  } catch {
    return false;
  }
}

export function useBoardHistory(key: string, config: Config) {
  const [initial] = useState<Board>(() => loadBoard(key, config));
  const [initialStacks] = useState(() => loadHistoryStacks(key));
  const [current, setCurrent] = useState<Board>(initial);
  const [saved, setSaved] = useState(true);
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [agentError, setAgentError] = useState("");
  const [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]);
  const [undoCount, setUndoCount] = useState(initialStacks.undo.length);
  const [redoCount, setRedoCount] = useState(initialStacks.redo.length);

  const serverBoardRef = useRef<Board>(initial);
  const serverRevRef = useRef<number>(-1);
  const inFlightRef = useRef<InFlightOp[]>([]);
  const undoStackRef = useRef<UndoEntry[]>(initialStacks.undo);
  const redoStackRef = useRef<UndoEntry[]>(initialStacks.redo);
  const layoutSigRef = useRef<string>(layoutSignature(initial));
  const layoutEpochRef = useRef<number>(0);
  const socketRef = useRef<ScopeSocketHandle | null>(null);
  const agentsRef = useRef<ConnectedAgent[]>([]);
  agentsRef.current = agents;

  const recompute = useCallback(
    (persistCache: boolean) => {
      let head = serverBoardRef.current;
      for (const item of inFlightRef.current) {
        head = applyBoardOp(head, item.op);
      }
      const nextSig = layoutSignature(head);
      if (nextSig !== layoutSigRef.current) {
        layoutSigRef.current = nextSig;
        layoutEpochRef.current += 1;
      }
      if (persistCache) setSaved(mirrorBoardCache(key, head));
      setCurrent(head);
    },
    [key],
  );

  const appendUpdates = useCallback((updates: AgentStatusUpdate[]) => {
    if (!updates.length) return;
    setAgentUpdates((prev) => {
      const seen = new Set(prev.map((u) => u.id));
      const added = updates.filter((u) => u?.id && !seen.has(u.id));
      return added.length ? [...prev, ...added] : prev;
    });
  }, []);

  useEffect(() => {
    const handle = connectScopeSocket({
      boardKey: key,
      getSeed: () => serverBoardRef.current,
      getPreferredAgent: () => readAgentPref(key),
      onSync: ({ rev, board, agents: nextAgents, updates }) => {
        setAgents(nextAgents);
        appendUpdates(updates);
        if (board && rev >= serverRevRef.current) {
          const reconciled = reconcileFeedback(
            board,
            key,
            config.viewport,
            config.feedbackResolutions,
            config.project,
          );
          serverRevRef.current = rev;
          serverBoardRef.current = reconciled;
          recompute(true);
          if (reconciled !== board) {
            handle.sendBoardOp(crypto.randomUUID(), { type: "replaceBoard", board: reconciled });
          }
        }
        // Retry any ops queued while disconnected; server deduplicates by opId.
        for (const item of inFlightRef.current) {
          handle.sendBoardOp(item.opId, item.op, serverBoardRef.current);
        }
      },
      onBoardSync: ({ rev, board, ackOpId }) => {
        if (ackOpId) {
          inFlightRef.current = inFlightRef.current.filter((item) => item.opId !== ackOpId);
        }
        if (rev >= serverRevRef.current) {
          serverRevRef.current = rev;
          serverBoardRef.current = board;
          recompute(true);
        }
      },
      onAgents: setAgents,
      onStatus: (update) => appendUpdates([update]),
    });
    socketRef.current = handle;

    // On navigation / tab close, flush any still-unacked ops with keepalive HTTP so nothing is lost.
    const flushOnHide = () => {
      for (const item of inFlightRef.current) {
        void postBoardOpHttp(key, item.op, item.opId, serverBoardRef.current, true);
      }
    };
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      socketRef.current = null;
      handle.close();
    };
  }, [key, config, recompute, appendUpdates]);

  const sendOp = useCallback(
    (op: BoardOp) => {
      const opId = crypto.randomUUID();
      inFlightRef.current = [...inFlightRef.current, { opId, op }];
      recompute(true);
      const sent = socketRef.current?.sendBoardOp(opId, op, serverBoardRef.current) ?? false;
      if (!sent) {
        // WS is still connecting or offline: also try HTTP fallback; opId makes any later WS retry idempotent.
        void postBoardOpHttp(key, op, opId, serverBoardRef.current);
      }
    },
    [key, recompute],
  );

  const dispatch = useCallback(
    (op: BoardOp, undoOp?: BoardOp) => {
      if (undoOp) {
        undoStackRef.current = [
          ...undoStackRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
          { undoOp, redoOp: op },
        ];
        redoStackRef.current = [];
        saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
        setUndoCount(undoStackRef.current.length);
        setRedoCount(0);
      }
      sendOp(op);
    },
    [key, sendOp],
  );

  const undo = useCallback(() => {
    const entry = undoStackRef.current.at(-1);
    if (!entry) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [entry, ...redoStackRef.current].slice(0, MAX_UNDO_HISTORY);
    saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    sendOp(entry.undoOp);
  }, [key, sendOp]);

  const redo = useCallback(() => {
    const entry = redoStackRef.current[0];
    if (!entry) return;
    redoStackRef.current = redoStackRef.current.slice(1);
    undoStackRef.current = [...undoStackRef.current, entry].slice(-MAX_UNDO_HISTORY);
    saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    sendOp(entry.redoOp);
  }, [key, sendOp]);

  const getLayoutEpoch = useCallback(() => layoutEpochRef.current, []);

  const boundAgent = agents.find((a) => a.boundBoardKey === key) ?? null;

  const bind = useCallback(
    async (agentId: string | null) => {
      setAgentError("");
      try {
        const pref = agentId
          ? (() => {
              const chosen = agentsRef.current.find((a) => a.id === agentId);
              return chosen ? { cwd: chosen.cwd, name: chosen.name, label: chosen.label } : null;
            })()
          : null;
        writeAgentPref(key, pref);
        socketRef.current?.sendMeta(document.visibilityState !== "hidden", pref);
        const next = socketRef.current
          ? await socketRef.current.bindAgent(agentId)
          : await fetch("/api/agent/bind", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ boardKey: key, agentId }),
            }).then(async (res) => {
              const data = (await res.json().catch(() => ({}))) as {
                agents?: ConnectedAgent[];
                error?: string;
              };
              if (!res.ok) throw new Error(data.error || "Agent の接続に失敗しました。");
              return data.agents ?? [];
            });
        setAgents(next);
      } catch (e) {
        setAgentError(e instanceof Error ? e.message : String(e));
      }
    },
    [key],
  );

  return {
    board: current,
    dispatch,
    undo,
    redo,
    canUndo: undoCount > 0,
    canRedo: redoCount > 0,
    getLayoutEpoch,
    saved,
    agents,
    boundAgent,
    bindAgent: bind,
    agentError,
    agentUpdates,
  };
}
