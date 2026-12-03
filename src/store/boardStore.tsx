import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { useViewSession, type ViewSessionHandle } from "../components/common/WorkspaceView";
import { useBoardHistory } from "../hooks/useBoardHistory";
import { isEditableEventTarget } from "../lib/inspect";
import { parseConfig, shapeKinds, type Action } from "../lib/model";
import { loadSnapshotDiagnostics } from "../lib/pwClient";
import {
  reconcileFeedback,
  watchReleasedFeedback,
  type FeedbackResolution,
} from "../lib/releasedFeedback";
import { deviceCatalog } from "../lib/responsive";
import { detectFlowEdgesAsync, mergeFlowEdges } from "../lib/routes";
import { collectVariantSnapshots } from "../lib/surface";
import { createBoardActionsSlice } from "./boardActionsSlice";
import { computeDerived } from "./derived";
import { createDiagnosticsSlice } from "./diagnosticsSlice";
import { createInspectSlice } from "./inspectSlice";
import type { BoardHistoryBridge, BoardInit, BoardRuntimeRefs, BoardStoreState } from "./types";
import { createUiSlice, type SliceSet } from "./uiSlice";

export type BoardStore = StoreApi<BoardStoreState>;

const VIEW_STATE_BINDINGS: ReadonlyArray<{
  key: string;
  read: (s: BoardStoreState) => unknown;
  write: (s: BoardStoreState, value: unknown) => Partial<BoardStoreState>;
}> = [
  {
    key: "grid.scale",
    read: (s) => s.displayScale,
    write: (_s, v) => ({ displayScale: v as BoardStoreState["displayScale"] }),
  },
  {
    key: "feedbackView",
    read: (s) => s.feedbackView,
    write: (_s, v) => ({ feedbackView: v as BoardStoreState["feedbackView"] }),
  },
  { key: "candidate", read: (s) => s.selected, write: (_s, v) => ({ selected: v as string }) },
  { key: "mark", read: (s) => s.markId, write: (_s, v) => ({ markId: v as string | null }) },
  { key: "tool", read: (s) => s.tool, write: (_s, v) => ({ tool: v as BoardStoreState["tool"] }) },
  { key: "annotate", read: (s) => s.annotate, write: (_s, v) => ({ annotate: Boolean(v) }) },
  {
    key: "tab",
    read: (s) => s.tab,
    write: (_s, v) => ({ tab: v === "diagnostics" ? "diagnostics" : "notes" }),
  },
  { key: "view", read: (s) => s.view, write: (_s, v) => ({ view: v as BoardStoreState["view"] }) },
  {
    key: "canvas.responsive",
    read: (s) => s.responsiveCanvas,
    write: (_s, v) => ({ responsiveCanvas: Boolean(v) }),
  },
  {
    key: "canvas.flowLines",
    read: (s) => s.showFlowLines,
    write: (_s, v) => ({ showFlowLines: Boolean(v) }),
  },
  {
    key: "modal",
    read: (s) => s.modal,
    write: (_s, v) => ({ modal: v as BoardStoreState["modal"] }),
  },
  { key: "hand", read: (s) => s.hand, write: (_s, v) => ({ hand: Boolean(v) }) },
  { key: "inspector", read: (s) => s.inspector, write: (_s, v) => ({ inspector: Boolean(v) }) },
  { key: "color", read: (s) => s.color, write: (_s, v) => ({ color: v as string }) },
  {
    key: "measure",
    read: (s) => s.measure,
    write: (_s, v) => ({ measure: v as BoardStoreState["measure"] }),
  },
];

function createBoardStore(
  init: BoardInit,
  initialHistory: BoardHistoryBridge,
  pendingView: Map<string, unknown> | undefined,
): BoardStore {
  const defaultDeviceId = deviceCatalog(init.baseConfig.responsive)[0].id;
  const refs: BoardRuntimeRefs = {
    frames: new Map(),
    responsiveFrames: new Map(),
    measureToken: 0,
  };

  return createStore<BoardStoreState>()((rawSet, get) => {
    const set: SliceSet = (partial) => {
      rawSet((prev) => {
        const patch = typeof partial === "function" ? partial(prev) : partial;
        if (!patch || Object.keys(patch).length === 0) return prev;
        const merged = { ...prev, ...patch };
        const derived = computeDerived(merged, prev);
        return { ...merged, ...derived };
      });
    };

    const ui = createUiSlice(
      set,
      get,
      init,
      initialHistory.rawBoard.variants,
      pendingView,
      defaultDeviceId,
    );
    const diagnostics = createDiagnosticsSlice(set, get);
    const inspect = createInspectSlice(set, get, pendingView);
    const boardActions = createBoardActionsSlice(set, get);

    const base = {
      ...init,
      ...initialHistory,
      ...ui,
      ...diagnostics,
      ...inspect,
      ...boardActions,
      refs,
      _syncHistory: (history: BoardHistoryBridge) => {
        set((prev) => {
          const changed = (Object.keys(history) as Array<keyof BoardHistoryBridge>).some(
            (k) => prev[k] !== history[k],
          );
          return changed ? history : {};
        });
      },
      _syncInit: (nextInit: BoardInit) => {
        set((prev) => {
          const changed = (Object.keys(nextInit) as Array<keyof BoardInit>).some(
            (k) => prev[k] !== nextInit[k],
          );
          return changed ? nextInit : {};
        });
      },
    };

    const derived = computeDerived(base);
    return { ...base, ...derived };
  });
}

const BoardStoreContext = createContext<BoardStore | null>(null);

export function useBoardStoreApi(): BoardStore {
  const store = useContext(BoardStoreContext);
  if (!store) throw new Error("useBoardStoreApi must be used within BoardStoreProvider");
  return store;
}

export function useBoardStore<T>(selector: (state: BoardStoreState) => T): T {
  const store = useBoardStoreApi();
  return useStore(store, selector);
}

function useViewSessionBridge(store: BoardStore, session: ViewSessionHandle | null) {
  useLayoutEffect(() => {
    if (!session) return;
    for (const binding of VIEW_STATE_BINDINGS) {
      session.pending.delete(binding.key);
      session.fields.set(binding.key, {
        read: () => binding.read(store.getState()),
        write: (value) => {
          const s = store.getState();
          const patch = binding.write(s, value);
          store.setState((prev) => {
            const merged = { ...prev, ...patch };
            return { ...merged, ...computeDerived(merged, prev) };
          });
        },
      });
    }
    return () => {
      for (const binding of VIEW_STATE_BINDINGS) {
        session.fields.delete(binding.key);
      }
    };
  }, [store, session]);
}

function BoardRuntimeEffects({ store }: { store: BoardStore }) {
  const layoutNotice = useStore(store, (s) => s.layoutNotice);
  const rawBoard = useStore(store, (s) => s.rawBoard);
  const modal = useStore(store, (s) => s.modal);
  const storageKey = useStore(store, (s) => s.storageKey);
  const baseConfig = useStore(store, (s) => s.baseConfig);
  const agentUpdates = useStore(store, (s) => s.agentUpdates);
  const normalizedView = useStore(store, (s) => s.normalizedView);
  const responsiveCanvas = useStore(store, (s) => s.responsiveCanvas);
  const showFlowLines = useStore(store, (s) => s.showFlowLines);
  const flowScanTick = useStore(store, (s) => s.flowScanTick);
  const variants = useStore(store, (s) => s.board.variants);
  const rawVariants = useStore(store, (s) => s.rawBoard.variants);
  const tab = useStore(store, (s) => s.tab);
  const currentId = useStore(store, (s) => s.current.id);
  const inspectMode = useStore(store, (s) => s.inspectMode);
  const annotate = useStore(store, (s) => s.annotate);
  const activeInspectState = useStore(store, (s) => s.activeInspectCap.state);

  // 1. Toast auto-dismiss
  useEffect(() => {
    if (!layoutNotice) return;
    const timer = window.setTimeout(() => store.getState().clearLayoutNotice(), 6500);
    return () => window.clearTimeout(timer);
  }, [layoutNotice, store]);

  // 2. Released feedback reconciliation
  const [incoming, setIncoming] = useState<FeedbackResolution[]>([]);
  useEffect(() => watchReleasedFeedback(setIncoming), []);
  useEffect(() => {
    if (modal || !incoming.length) return;
    const reconciled = reconcileFeedback(
      rawBoard,
      storageKey,
      baseConfig.viewport,
      incoming,
      baseConfig.project,
    );
    if (reconciled !== rawBoard) {
      store.getState().dispatch({
        type: "applyReleasedFeedback",
        boardKey: storageKey,
        viewport: baseConfig.viewport,
        receipts: incoming,
        project: baseConfig.project,
      });
    }
  }, [incoming, modal, rawBoard, storageKey, baseConfig.viewport, baseConfig.project, store]);

  // 3. Agent updates application
  const editingModal =
    modal?.type === "mark" || modal?.type === "resolution" || modal?.type === "variant";
  useEffect(() => {
    if (editingModal || !agentUpdates.length) return;
    const applied = new Set(rawBoard.appliedAgentUpdates ?? []);
    const liveIds = new Set(rawBoard.marks.map((m) => m.id));
    const pending = agentUpdates.filter(
      (u) =>
        u?.id &&
        !applied.has(u.id) &&
        u.markIds.some((mid) => liveIds.has(mid) && !applied.has(`${u.id}::${mid}`)),
    );
    if (pending.length) store.getState().dispatch({ type: "applyAgentUpdates", updates: pending });
  }, [agentUpdates, editingModal, rawBoard.appliedAgentUpdates, rawBoard.marks, store]);

  // 4. Flow edge scanning
  const flowToken = useRef(0);
  useEffect(() => {
    if (normalizedView !== "canvas" || responsiveCanvas || !showFlowLines) return;
    const rescan = () => {
      const token = ++flowToken.current;
      const state = store.getState();
      void detectFlowEdgesAsync(state.board.variants, state.refs.frames).then((edges) => {
        if (token === flowToken.current) {
          store
            .getState()
            .setFlowEdges(mergeFlowEdges(state.board.variants, state.baseConfig.edges, edges));
        }
      });
    };
    rescan();
    const t1 = window.setTimeout(rescan, 350);
    const t2 = window.setTimeout(rescan, 1100);
    const t3 = window.setTimeout(rescan, 2400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [normalizedView, responsiveCanvas, showFlowLines, flowScanTick, variants, store]);

  // 5. Clear hovered diagnostic on tab/variant switch
  useEffect(() => {
    store.getState().setHoveredDiagKey(null);
  }, [tab, currentId, store]);

  // 6. TLA+ NormalizeTool invariant: never stay armed in inspectMode when disabled or inactive.
  const anchoredMark = modal?.type === "mark" ? modal.mark : null;
  useEffect(() => {
    if (inspectMode && (!annotate || Boolean(anchoredMark) || activeInspectState !== "ready")) {
      store.getState().setInspectMode(false);
    }
  }, [inspectMode, annotate, anchoredMark, activeInspectState, store]);

  // 7. Load diagnostics for snapshot variants
  useEffect(() => {
    let cancelled = false;
    const snapVariants = rawVariants.filter((v) =>
      collectVariantSnapshots(v).some((entry) => Boolean(entry.snapshot.diagnosticsUrl)),
    );
    if (!snapVariants.length) return;
    void Promise.all(
      snapVariants.map(async (v) => {
        const snapshots = collectVariantSnapshots(v).filter((e) => e.snapshot.diagnosticsUrl);
        const chunks = await Promise.all(
          snapshots.map(async ({ deviceId, snapshot }) => {
            const loaded = await loadSnapshotDiagnostics(snapshot.diagnosticsUrl).catch(() => []);
            return loaded.map((item) => ({
              ...item,
              variantId: item.variantId ?? v.id,
              deviceId: item.deviceId ?? deviceId,
              viewport: item.viewport ?? { width: snapshot.width, height: snapshot.height },
            }));
          }),
        );
        return { id: v.id, items: chunks.flat() };
      }),
    ).then((entries) => {
      if (cancelled) return;
      store.getState().loadDiagnosticsBatch(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [rawVariants, store]);

  // 8. Global board keyboard shortcuts (single stable listener reading live store state)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = store.getState();
      const shortcuts = s.config.shortcuts;
      const inInput = isEditableEventTarget(e);
      if (s.modal?.type === "mark") {
        if (e.isComposing || e.repeat || inInput) return;
        const k = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && k === "z") {
          if (e.shiftKey) {
            if (s.modal.geometryFuture?.length) {
              e.preventDefault();
              s.redoDraftGeometry();
            }
          } else if (s.modal.geometryHistory?.length) {
            e.preventDefault();
            s.undoDraftGeometry();
          }
          return;
        }
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const shapeAction = shapeKinds.find((a) => shortcuts[a] && shortcuts[a] === k);
        if (shapeAction) {
          e.preventDefault();
          s.setHand(false);
          s.setModal((old) => (old?.type === "mark" ? { ...old, adding: shapeAction } : old));
        }
        return;
      }
      if (s.modal || e.isComposing || e.repeat || inInput) return;
      const k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) s.redo();
          else s.undo();
        }
        return;
      }
      if (e.altKey) return;
      const selectedMark = s.visibleMarks.find(
        (m) => m.id === s.markId && (m.variant === null || m.variant === s.current.id),
      );
      if (
        (k === "delete" || k === "backspace") &&
        s.annotate &&
        s.tab === "notes" &&
        selectedMark
      ) {
        e.preventDefault();
        s.deleteMark(selectedMark.id);
        return;
      }
      if (k === "?") {
        e.preventDefault();
        s.setModal({ type: "keys" });
        return;
      }
      if (k === "escape") {
        s.handleEscape();
        return;
      }
      const action = (Object.keys(shortcuts) as Action[]).find(
        (a) => shortcuts[a] && shortcuts[a] === k,
      );
      if (!action) return;
      e.preventDefault();
      if (action === "toggle") s.toggleAnnotate();
      else if (action === "inspect") s.toggleInspectMode();
      else s.chooseTool(action);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [store]);

  return null;
}

export function BoardStoreProvider({ init, children }: { init: BoardInit; children: ReactNode }) {
  const session = useViewSession();
  const [liveConfig, setLiveConfig] = useState(init.baseConfig);
  useEffect(() => {
    setLiveConfig(init.baseConfig);
  }, [init.baseConfig]);

  const effectiveInit: BoardInit =
    liveConfig === init.baseConfig
      ? init
      : {
          ...init,
          baseConfig: liveConfig,
          flowLayout: init.flowLayout || Boolean(liveConfig.edges?.length),
        };

  const handleArtifactUpdated = useCallback(
    (slug: string) => {
      const currentSpecSlug = init.baseConfig.specSlug;
      if (!currentSpecSlug || slug !== currentSpecSlug) return;
      const configUrl = `/artifacts/${encodeURIComponent(slug)}/scope.graph.json`;
      void fetch(configUrl, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((raw) => {
          if (!raw) return;
          const parsed = parseConfig(raw, { baseConfigUrl: configUrl, specSlug: slug });
          setLiveConfig((prev) => ({
            ...parsed,
            ...(prev.feedbackResolutions?.length && !parsed.feedbackResolutions?.length
              ? { feedbackResolutions: prev.feedbackResolutions }
              : {}),
          }));
        })
        .catch(() => {});
    },
    [init.baseConfig.specSlug],
  );

  const rawHistory = useBoardHistory(init.storageKey, liveConfig, handleArtifactUpdated);
  const historyBridge: BoardHistoryBridge = {
    rawBoard: rawHistory.board,
    dispatch: rawHistory.dispatch,
    patchLastRedoOp: rawHistory.patchLastRedoOp,
    undo: rawHistory.undo,
    redo: rawHistory.redo,
    canUndo: rawHistory.canUndo,
    canRedo: rawHistory.canRedo,
    getLayoutEpoch: rawHistory.getLayoutEpoch,
    saved: rawHistory.saved,
    agents: rawHistory.agents,
    bindings: rawHistory.bindings,
    jobs: rawHistory.jobs,
    boundAgent: rawHistory.boundAgent,
    bindToAgent: rawHistory.bindAgent,
    registerBinding: rawHistory.registerBinding,
    updateBinding: rawHistory.updateBinding,
    removeBinding: rawHistory.removeBinding,
    retryJob: rawHistory.retryJob,
    cancelJob: rawHistory.cancelJob,
    agentError: rawHistory.agentError,
    agentUpdates: rawHistory.agentUpdates,
    pwJob: rawHistory.pwJob,
    applyVerificationReport: rawHistory.applyVerificationReport,
  };

  const [store] = useState(() => createBoardStore(effectiveInit, historyBridge, session?.pending));

  useViewSessionBridge(store, session);

  useLayoutEffect(() => {
    store.getState()._syncHistory(historyBridge);
  });

  useLayoutEffect(() => {
    store.getState()._syncInit(effectiveInit);
    if (liveConfig.specSlug) {
      store.getState().bumpFlowScanTick();
    }
  }, [
    store,
    effectiveInit.storageKey,
    effectiveInit.baseConfig,
    effectiveInit.selfReview,
    effectiveInit.customId,
    effectiveInit.defaultView,
    effectiveInit.defaultAnnotate,
    effectiveInit.flowLayout,
    effectiveInit.initialPositions,
    effectiveInit.renderGuide,
    liveConfig.specSlug,
  ]);

  return (
    <BoardStoreContext.Provider value={store}>
      <BoardRuntimeEffects store={store} />
      {children}
    </BoardStoreContext.Provider>
  );
}
