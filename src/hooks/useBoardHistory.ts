import { acceptsVerification } from "../../server/verification.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBoard, type Board, type Config } from "../lib/model";
import { reconcileFeedback } from "../lib/releasedFeedback";
import { applyBoardOp, type BoardOp } from "../lib/boardOps";
import {
  readAgentPref,
  writeAgentPref,
  type AgentStatusUpdate,
  type ConnectedAgent,
} from "../lib/agentBridge";
import type { PwJobEvent, VerificationReport } from "../lib/pwClient";
import { connectScopeSocket, postBoardOpHttp, type ScopeSocketHandle } from "../lib/scopeSocket";

type InFlightOp = { opId: string; op: BoardOp; clientId?: string; clientSeq?: number };
type UndoEntry = { undoOp: BoardOp; redoOp: BoardOp };

const MAX_UNDO_HISTORY = 30;
const historyStorageKey = (key: string) => "scope.history.v1." + key;
const pendingStorageKey = (key: string) => "scope.pending.v1." + key;
const clientMetaStorageKey = (key: string) => "scope.clientMeta.v1." + key;

function loadClientMeta(key: string): { clientId: string; seq: number } {
  try {
    const raw = JSON.parse(sessionStorage.getItem(clientMetaStorageKey(key)) ?? "null") as {
      clientId?: string;
      seq?: number;
    } | null;
    if (raw?.clientId && typeof raw.seq === "number" && Number.isInteger(raw.seq) && raw.seq >= 0) {
      return { clientId: raw.clientId, seq: raw.seq };
    }
  } catch {
    /* Ignore sessionStorage errors. */
  }
  const created = { clientId: crypto.randomUUID(), seq: 0 };
  try {
    sessionStorage.setItem(clientMetaStorageKey(key), JSON.stringify(created));
  } catch {
    /* Ignore sessionStorage errors. */
  }
  return created;
}

function saveClientMeta(key: string, meta: { clientId: string; seq: number }) {
  try {
    sessionStorage.setItem(clientMetaStorageKey(key), JSON.stringify(meta));
  } catch {
    /* Ignore sessionStorage errors. */
  }
}

function loadPendingOps(key: string): InFlightOp[] {
  try {
    const raw = JSON.parse(localStorage.getItem(pendingStorageKey(key)) ?? "null");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is InFlightOp =>
        !!item &&
        typeof item === "object" &&
        typeof (item as InFlightOp).opId === "string" &&
        typeof (item as InFlightOp).op?.type === "string",
    );
  } catch {
    return [];
  }
}

function savePendingOps(key: string, ops: InFlightOp[]) {
  try {
    if (ops.length) localStorage.setItem(pendingStorageKey(key), JSON.stringify(ops));
    else localStorage.removeItem(pendingStorageKey(key));
  } catch {
    /* Ignore storage quota errors. */
  }
}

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
  return JSON.stringify([
    board.canvasPositions ?? null,
    board.previewWidth ?? null,
    board.previewHeight ?? null,
  ]);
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
  const [initialPending] = useState<InFlightOp[]>(() => loadPendingOps(key));
  const [initialServer] = useState<Board>(() => loadBoard(key, config));
  const [initial] = useState<Board>(() => {
    let head = initialServer;
    for (const item of initialPending) head = applyBoardOp(head, item.op);
    return head;
  });
  const [initialStacks] = useState(() => loadHistoryStacks(key));
  const [current, setCurrent] = useState<Board>(initial);
  const [saved, setSaved] = useState(true);
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [agentError, setAgentError] = useState("");
  const [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]);
  const [pwJob, setPwJob] = useState<PwJobEvent | null>(null);
  const optimisticBoard = useRef(initial);
  const [undoCount, setUndoCount] = useState(initialStacks.undo.length);
  const [redoCount, setRedoCount] = useState(initialStacks.redo.length);

  const serverBoardRef = useRef<Board>(initialServer);
  const serverRevRef = useRef<number>(-1);
  const inFlightRef = useRef<InFlightOp[]>(initialPending);
  const clientMetaRef = useRef<{ clientId: string; seq: number }>(loadClientMeta(key));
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
      optimisticBoard.current = head;
      setCurrent(head);
    },
    [key],
  );

  const setInFlight = useCallback(
    (next: InFlightOp[]) => {
      inFlightRef.current = next;
      savePendingOps(key, next);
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

  const nextClientMeta = useCallback(() => {
    const next = {
      clientId: clientMetaRef.current.clientId,
      seq: clientMetaRef.current.seq + 1,
    };
    clientMetaRef.current = next;
    saveClientMeta(key, next);
    return { clientId: next.clientId, clientSeq: next.seq };
  }, [key]);

  const sendOp = useCallback(
    (op: BoardOp) => {
      const opId = crypto.randomUUID();
      const meta = nextClientMeta();
      setInFlight([...inFlightRef.current, { opId, op, ...meta }]);
      recompute(true);
      const sent = socketRef.current?.sendBoardOp(opId, op, serverBoardRef.current, meta) ?? false;
      if (!sent) {
        // WS is still connecting or offline: use serialized HTTP fallback; opId/clientSeq make retries idempotent.
        void postBoardOpHttp(key, op, opId, serverBoardRef.current, false, meta).then((res) => {
          if (res.ok && !res.deferred) {
            setInFlight(inFlightRef.current.filter((item) => item.opId !== opId));
            if (res.rev >= serverRevRef.current) {
              serverRevRef.current = res.rev;
              serverBoardRef.current = res.board;
              recompute(true);
            }
          }
        });
      }
    },
    [key, nextClientMeta, recompute, setInFlight],
  );

  const applyVerificationReport = useCallback(
    (report: VerificationReport) => {
      for (const item of report.marks) {
        const mark = optimisticBoard.current.marks.find((m) => m.id === item.markId);
        if (!mark || !acceptsVerification(mark, report)) continue;
        const perSurfaceDiagnostics = Array.isArray(item.diagnostics)
          ? item.diagnostics
          : report.diagnostics;
        sendOp({
          type: "updateMark",
          id: mark.id,
          patch: {
            verification: {
              exportId: report.exportId,
              rev: report.rev,
              verifiedAt: report.verifiedAt,
              label: item.label,
              diffRatio: item.diffRatio,
              changedPixels: item.changedPixels,
              cleanComparison: item.cleanComparison,
              stepErrors: item.stepErrors,
              beforeCropUrl: item.beforeCropUrl,
              afterCropUrl: item.afterCropUrl,
              diffUrl: item.diffUrl,
              diagnostics: perSurfaceDiagnostics,
            },
          },
        });
      }
    },
    [sendOp],
  );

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
          serverBoardRef.current = board;
          if (reconciled !== board && config.feedbackResolutions?.length) {
            const receiptOp: BoardOp = {
              type: "applyReleasedFeedback",
              boardKey: key,
              viewport: config.viewport,
              receipts: config.feedbackResolutions,
              project: config.project,
            };
            const opId = crypto.randomUUID();
            const meta = nextClientMeta();
            setInFlight([...inFlightRef.current, { opId, op: receiptOp, ...meta }]);
          }
          recompute(true);
        }
        // Retry any ops queued while disconnected or persisted across reload; server deduplicates by opId/clientSeq.
        for (const item of inFlightRef.current) {
          handle.sendBoardOp(item.opId, item.op, serverBoardRef.current, {
            clientId: item.clientId,
            clientSeq: item.clientSeq,
          });
        }
      },
      onBoardSync: ({ rev, board, ackOpId }) => {
        if (ackOpId) {
          setInFlight(inFlightRef.current.filter((item) => item.opId !== ackOpId));
        }
        if (rev >= serverRevRef.current) {
          serverRevRef.current = rev;
          serverBoardRef.current = board;
          recompute(true);
        }
      },
      onAgents: setAgents,
      onStatus: (update) => appendUpdates([update]),
      onPwJob: (job) => setPwJob(job),
      onVerified: applyVerificationReport,
    });
    socketRef.current = handle;

    // On navigation / tab close, flush any still-unacked ops with keepalive HTTP so nothing is lost.
    const flushOnHide = () => {
      savePendingOps(key, inFlightRef.current);
      for (const item of inFlightRef.current) {
        void postBoardOpHttp(key, item.op, item.opId, serverBoardRef.current, true, {
          clientId: item.clientId,
          clientSeq: item.clientSeq,
        });
      }
    };
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      socketRef.current = null;
      handle.close();
    };
  }, [key, config, recompute, appendUpdates, applyVerificationReport, nextClientMeta, setInFlight]);

  const dispatch = useCallback(
    (op: BoardOp, undoOp?: BoardOp) => {
      if (undoOp) {
        const preview = applyBoardOp(optimisticBoard.current, op);
        if (preview === optimisticBoard.current) return;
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

  const patchLastRedoOp = useCallback(
    (updater: (redoOp: BoardOp) => BoardOp | null) => {
      const last = undoStackRef.current.at(-1);
      if (!last) return;
      const nextRedo = updater(last.redoOp);
      if (!nextRedo || nextRedo === last.redoOp) return;
      undoStackRef.current = [...undoStackRef.current.slice(0, -1), { ...last, redoOp: nextRedo }];
      saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    },
    [key],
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
    patchLastRedoOp,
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
    pwJob,
    applyVerificationReport,
  };
}
