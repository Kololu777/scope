import { acceptsVerification } from "../../server/verification.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBoard, reconcileGraphSpec, type Board, type Config } from "../lib/model";
import { reconcileFeedback } from "../lib/releasedFeedback";
import { applyBoardOp, type BoardOp } from "../lib/boardOps";
import { readAgentPref } from "../lib/agentBridge";
import type { PwJobEvent, VerificationReport } from "../lib/pwClient";
import { connectScopeSocket, postBoardOpHttp, type ScopeSocketHandle } from "../lib/scopeSocket";
import {
  layoutSignature,
  loadClientMeta,
  loadPendingOps,
  mirrorBoardCache,
  saveClientMeta,
  savePendingOps,
  type InFlightOp,
} from "../lib/pendingOpsStorage";
import { useBoardAgents } from "./useBoardAgents";
import { useUndoRedo } from "./useUndoRedo";

export function useBoardHistory(
  key: string,
  config: Config,
  onArtifactUpdated?: (slug: string) => void,
) {
  const configRef = useRef(config);
  configRef.current = config;
  const onArtifactUpdatedRef = useRef(onArtifactUpdated);
  onArtifactUpdatedRef.current = onArtifactUpdated;
  const [initialPending] = useState<InFlightOp[]>(() => loadPendingOps(key));
  const [initialServer] = useState<Board>(() => loadBoard(key, config));
  const [initial] = useState<Board>(() => {
    let head = initialServer;
    for (const item of initialPending) head = applyBoardOp(head, item.op);
    return head;
  });
  const [current, setCurrent] = useState<Board>(initial);
  const [saved, setSaved] = useState(true);
  const [pwJob, setPwJob] = useState<PwJobEvent | null>(null);
  const optimisticBoardRef = useRef(initial);
  const serverBoardRef = useRef<Board>(initialServer);
  const serverRevRef = useRef<number>(-1);
  const inFlightRef = useRef<InFlightOp[]>(initialPending);
  const clientMetaRef = useRef<{ clientId: string; seq: number }>(loadClientMeta(key));
  const layoutSigRef = useRef<string>(layoutSignature(initial));
  const layoutEpochRef = useRef<number>(0);
  const socketRef = useRef<ScopeSocketHandle | null>(null);

  const {
    agents,
    setAgents,
    bindings,
    setBindings,
    jobs,
    setJobs,
    boundAgent,
    bindAgent,
    registerBinding,
    updateBinding,
    removeBinding,
    retryJob,
    cancelJob,
    agentError,
    agentUpdates,
    appendUpdates,
  } = useBoardAgents(key, socketRef);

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
      optimisticBoardRef.current = head;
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
              serverBoardRef.current = reconcileGraphSpec(res.board, configRef.current);
              recompute(true);
            }
          }
        });
      }
    },
    [key, nextClientMeta, recompute, setInFlight],
  );

  const {
    push: pushHistory,
    patchLastRedoOp,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useUndoRedo(key, sendOp);

  const applyVerificationReport = useCallback(
    (report: VerificationReport) => {
      for (const item of report.marks) {
        const mark = optimisticBoardRef.current.marks.find((m) => m.id === item.markId);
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
      onSync: ({
        rev,
        board,
        agents: nextAgents,
        bindings: nextBindings,
        jobs: nextJobs,
        updates,
      }) => {
        setAgents(nextAgents);
        setBindings(nextBindings);
        setJobs(nextJobs);
        appendUpdates(updates);
        if (board && rev >= serverRevRef.current) {
          const liveCfg = configRef.current;
          const specMerged = reconcileGraphSpec(board, liveCfg);
          const reconciled = reconcileFeedback(
            specMerged,
            key,
            liveCfg.viewport,
            liveCfg.feedbackResolutions,
            liveCfg.project,
          );
          serverRevRef.current = rev;
          serverBoardRef.current = specMerged;
          if (reconciled !== specMerged && liveCfg.feedbackResolutions?.length) {
            const receiptOp: BoardOp = {
              type: "applyReleasedFeedback",
              boardKey: key,
              viewport: liveCfg.viewport,
              receipts: liveCfg.feedbackResolutions,
              project: liveCfg.project,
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
          serverBoardRef.current = reconcileGraphSpec(board, configRef.current);
          recompute(true);
        }
      },
      onAgents: setAgents,
      onBindings: setBindings,
      onJobs: setJobs,
      onStatus: (update) => appendUpdates([update]),
      onPwJob: (job) => setPwJob(job),
      onVerified: applyVerificationReport,
      onArtifactUpdated: (slug) => onArtifactUpdatedRef.current?.(slug),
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
  }, [
    key,
    recompute,
    setAgents,
    setBindings,
    setJobs,
    appendUpdates,
    applyVerificationReport,
    nextClientMeta,
    setInFlight,
  ]);

  // Reconcile immediately in-memory when live Graph JSON config updates without reconnecting WS.
  useEffect(() => {
    if (!config.specSlug) return;
    const merged = reconcileGraphSpec(serverBoardRef.current, config);
    if (merged !== serverBoardRef.current) {
      serverBoardRef.current = merged;
      // eslint-disable-next-line react-you-might-not-need-an-effect/no-derived-state -- Reconciles live Graph JSON updates into serverBoardRef and mirrors to localStorage.
      recompute(true);
    }
  }, [config, recompute]);

  const dispatch = useCallback(
    (op: BoardOp, undoOp?: BoardOp) => {
      if (undoOp) {
        const preview = applyBoardOp(optimisticBoardRef.current, op);
        if (preview === optimisticBoardRef.current) return;
        pushHistory(op, undoOp);
      }
      sendOp(op);
    },
    [pushHistory, sendOp],
  );

  const getLayoutEpoch = useCallback(() => layoutEpochRef.current, []);

  return {
    board: current,
    dispatch,
    patchLastRedoOp,
    undo,
    redo,
    canUndo,
    canRedo,
    getLayoutEpoch,
    saved,
    agents,
    bindings,
    jobs,
    boundAgent,
    bindAgent,
    registerBinding,
    updateBinding,
    removeBinding,
    retryJob,
    cancelJob,
    agentError,
    agentUpdates,
    pwJob,
    applyVerificationReport,
  };
}
