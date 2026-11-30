import { verificationDiffLabel } from "../scripts/verification.mjs";
import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { ViewportPicker, ViewportForm, proportionalHeight } from "./ViewportPicker";
import { GridZoom } from "./GridZoom";
import { WorkspaceView, useViewState, SyncViewButton } from "./WorkspaceView";
import { useBoardHistory } from "./useBoardHistory";
import { BoardStage, type BoardView } from "./BoardStage";
import {
  reconcileFeedback,
  watchReleasedFeedback,
  type FeedbackResolution,
} from "./releasedFeedback";
import { storageKeyFor, captureWorkspaceCover } from "./workspaces";
import { WorkspaceRectangles } from "./WorkspaceRectangles";
import { isEditableEventTarget, measure as measureElement, pageView } from "./inspect";
import {
  ChevronRight,
  CloudUpload,
  Code2,
  Focus,
  GitBranch,
  Keyboard,
  Layers2,
  LayoutGrid,
  MonitorSmartphone,
  Move,
  PanelRight,
  Plug,
  Plus,
  RotateCcw,
  Save,
} from "lucide-react";
import { DrawingTools } from "./DrawingTools";
import { Inspector } from "./Inspector";
import { Kanban } from "./Kanban";
import { AgentDialog } from "./AgentDialog";
import { ResponsiveCanvas } from "./ResponsiveCanvas";
import {
  autoFlowLayout,
  detectFlowEdgesAsync,
  discoverFramePaths,
  flowPositions,
  originOf,
  type FlowEdge,
} from "./routes";
import {
  deviceCatalog,
  resolveActiveDevices,
  resolveDefaultDeviceIds,
  matchesDevice,
  matchesOwnedDevice,
  sameSize,
  saveDefaultDevices,
} from "./responsive";
import { folderName } from "./agentBridge";
import {
  statusOf,
  isOuterMark,
  inFeedbackView,
  orderedFeedback,
  markContentFingerprint,
  type FeedbackView,
  type WorkStatus,
} from "./model";
import type { MarkPatch } from "./boardOps";
import { Preview } from "./Preview";
import { Dialog } from "./Dialog";
import { VariantForm, ExportForm, ResolutionForm } from "./Forms";
import { AnchoredMarkEditor, rectangleOptions, type RectangleMode } from "./RectangleEditor";
import { inspectAt, readView } from "./frame-api";
import {
  inspectSnapshotAt,
  loadSnapshotDiagnostics,
  pwCapture,
  pwCreateSnapshot,
  pwDeleteSnapshot,
  pwVerifyExport,
} from "./pwClient";
import { downloadRegressionSpec } from "./testExport";
import { makeDiagnosticsPrompt } from "./export";
import {
  colors,
  diagnosticKey,
  emptyView,
  isConnectorShape,
  letter,
  moveKanbanCard,
  names,
  removeMarkShape,
  shapeKinds,
  syncMarkConnectors,
  toMarkSpace,
} from "./model";
import type {
  Action,
  Config,
  DiagnosticItem,
  InspectCapability,
  Kind,
  Mark,
  Measure,
  PageView,
  Point,
  Shape,
  ShapeKind,
  Size,
  Tool,
  Variant,
} from "./model";
type DraftSnapshot = Pick<Mark, "start" | "end" | "extra" | "target" | "body">;

type Modal =
  | { type: "keys" | "viewport" | "agent" }
  | { type: "export"; diagnosticsOnly?: { variantId: string; items: DiagnosticItem[] } }
  | { type: "kanban"; compareMarkId?: string }
  | { type: "variant"; variant: Variant | null; bulk?: boolean; playwright?: boolean }
  | { type: "resolution"; mark: Mark; fromKanban?: boolean }
  // `adding` keeps a shape tool armed for continuous drawing while the editor stays open.
  | {
      type: "mark";
      mark: Mark;
      openedMark?: Mark;
      existing: boolean;
      adding?: ShapeKind;
      geometryHistory?: DraftSnapshot[];
      geometryFuture?: DraftSnapshot[];
    }
  | null;

function editDraftGeometry(
  draft: Extract<Modal, { type: "mark" }>,
  mark: Mark,
  prevBodyOverride?: string,
) {
  const { start, end, extra, target, body } = draft.mark;
  return {
    ...draft,
    mark,
    geometryHistory: [
      ...(draft.geometryHistory ?? []),
      { start, end, extra, target, body: prevBodyOverride ?? body },
    ],
    geometryFuture: [],
  };
}
type AppProps = {
  renderGuide?: (variant: Variant) => import("react").ReactNode;
  config: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
  defaultAnnotate?: boolean;
  flowLayout?: boolean;
  initialPositions?: Record<string, Point>;
  keyTrial?: string;
  rectangleMode?: RectangleMode;
  trial?: boolean;
};
export function App(props: AppProps) {
  const storageKey =
    storageKeyFor(props.config, props.selfReview, props.customId) +
    (props.trial ? ".rect-" + (props.rectangleMode ?? "edge") : "") +
    (props.keyTrial ? ".keys-" + props.keyTrial : "");
  return (
    <WorkspaceView id={storageKey}>
      <BoardApp {...props} storageKey={storageKey} />
    </WorkspaceView>
  );
}
function BoardApp({
  renderGuide,
  config: baseConfig,
  selfReview,
  customId,
  defaultView,
  defaultAnnotate = true,
  flowLayout = false,
  initialPositions,
  rectangleMode = "edge",
  trial = false,
  storageKey,
}: AppProps & { storageKey: string }) {
  const {
    board: rawBoard,
    dispatch,
    patchLastRedoOp,
    undo,
    redo,
    canUndo,
    canRedo,
    getLayoutEpoch,
    saved,
    agents,
    boundAgent,
    bindAgent: bindToAgent,
    agentError,
    agentUpdates,
    pwJob,
    applyVerificationReport,
  } = useBoardHistory(storageKey, baseConfig);
  const [snapshotDiagnostics, setSnapshotDiagnostics] = useState<Record<string, DiagnosticItem[]>>(
    {},
  );
  const snapshotDiagnosticsRef = useRef(snapshotDiagnostics);
  snapshotDiagnosticsRef.current = snapshotDiagnostics;
  const [selectedDiagByVariant, setSelectedDiagByVariant] = useState<Record<string, string[]>>({});
  const [hoveredDiagKey, setHoveredDiagKey] = useState<string | null>(null);
  const defaultDiagnosticKeys = useCallback((items: DiagnosticItem[]) => {
    const errors = items.filter((d) => d.severity === "error");
    return (errors.length ? errors : items).map(diagnosticKey);
  }, []);
  const [snapshottingId, setSnapshottingId] = useState<string | null>(null);
  const [diagnosingId, setDiagnosingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const rawBoardRef = useRef(rawBoard);
  rawBoardRef.current = rawBoard;
  const [arranging, setArranging] = useState(false);
  const [canvasNavHost, setCanvasNavHost] = useState<HTMLDivElement | null>(null);
  const [layoutNotice, setLayoutNotice] = useState<{ text: string; undoable?: boolean } | null>(
    null,
  );
  const notify = useCallback((text: string, undoable = false) => {
    setLayoutNotice({ text, undoable });
  }, []);
  useEffect(() => {
    if (!layoutNotice) return;
    const timer = window.setTimeout(() => setLayoutNotice(null), 6500);
    return () => window.clearTimeout(timer);
  }, [layoutNotice]);
  const [recommendations, setRecommendations] = useState<
    Record<string, { url: string; width: number }>
  >({});
  const widths = rawBoard.variants.map((v) =>
    recommendations[v.id]?.url === v.url ? recommendations[v.id].width : 0,
  );
  const automatic = widths.every(Boolean) ? Math.max(...widths) : baseConfig.viewport.width;
  const width = rawBoard.previewWidth ?? automatic;
  const height = rawBoard.previewHeight ?? proportionalHeight(width, baseConfig.viewport);
  const config = useMemo(
    () => ({ ...baseConfig, viewport: { width, height } }),
    [baseConfig, width, height],
  );
  const board = useMemo(() => {
    const resized = width !== baseConfig.viewport.width || height !== baseConfig.viewport.height;
    const marks = rawBoard.marks.map((m) => {
      const viewport =
        resized && m.variant !== null ? (m.viewport ?? baseConfig.viewport) : m.viewport;
      const verification =
        m.lastExportId && m.verification?.exportId !== m.lastExportId ? undefined : m.verification;
      return viewport === m.viewport && verification === m.verification
        ? m
        : { ...m, viewport, verification };
    });
    return marks.some((m, i) => m !== rawBoard.marks[i]) ? { ...rawBoard, marks } : rawBoard;
  }, [rawBoard, width, height, baseConfig]);
  const [displayScale, setDisplayScale] = useViewState<number | null>("grid.scale", null),
    [actualScale, setActualScale] = useState(1);
  const [feedbackView, setFeedbackView] = useViewState<FeedbackView>("feedbackView", () => {
    const f = new URLSearchParams(location.search).get("feedback");
    return f === "done" || f === "all" ? f : "open";
  });
  const visibleMarks = board.marks.filter((m) => inFeedbackView(m, feedbackView));
  const [selected, setSelected] = useViewState("candidate", () => {
      const requested = new URLSearchParams(location.search).get("candidate");
      return requested && board.variants.some((v) => v.id === requested)
        ? requested
        : board.variants[0].id;
    }),
    [markId, setMarkId] = useViewState<string | null>(
      "mark",
      () => new URLSearchParams(location.search).get("mark") || null,
    );
  const current = board.variants.find((v) => v.id === selected) ?? board.variants[0];
  const [tool, setTool] = useViewState<Tool>("tool", "select"),
    [annotate, setAnnotate] = useViewState("annotate", defaultAnnotate),
    [rawTab, setTab] = useViewState<"notes" | "diagnostics">("tab", "notes"),
    [inspectMode, setInspectMode] = useState(false);
  const tab: "notes" | "diagnostics" = rawTab === "diagnostics" ? "diagnostics" : "notes";
  const [inspectCapByVariant, setInspectCapByVariant] = useState<Record<string, InspectCapability>>(
    {},
  );
  const [inspectCapByDevice, setInspectCapByDevice] = useState<Record<string, InspectCapability>>(
    {},
  );
  const [view, setView] = useViewState<BoardView>(
      "view",
      defaultView ?? (baseConfig.variants.length === 1 ? "single" : "canvas"),
    ),
    [responsiveCanvas, setResponsiveCanvas] = useViewState("canvas.responsive", false),
    [showFlowLines, setShowFlowLines] = useViewState("canvas.flowLines", true),
    [flowEdges, setFlowEdges] = useState<FlowEdge[]>([]),
    [flowScanTick, setFlowScanTick] = useState(0),
    [defaultDeviceTick, setDefaultDeviceTick] = useState(0),
    [savedDefaultMsg, setSavedDefaultMsg] = useState(false),
    [modal, setModal] = useViewState<Modal>("modal", null);
  const catalogDevices = useMemo(() => deviceCatalog(config.responsive), [config.responsive]);
  const defaultDeviceIds = useMemo(() => {
    void defaultDeviceTick;
    return resolveDefaultDeviceIds(catalogDevices, config.responsive);
  }, [catalogDevices, config.responsive, defaultDeviceTick]);
  const activeResponsiveDevices = useMemo(
    () => resolveActiveDevices(catalogDevices, board.responsiveDevices, defaultDeviceIds),
    [catalogDevices, board.responsiveDevices, defaultDeviceIds],
  );
  const activeResponsiveIds = activeResponsiveDevices.map((d) => d.id);
  const differsFromDefault =
    activeResponsiveIds.length !== defaultDeviceIds.length ||
    activeResponsiveIds.some((id, i) => id !== defaultDeviceIds[i]);
  const normalizedView: BoardView = view === "single" ? "single" : "canvas";
  const isResponsiveCanvas = normalizedView === "canvas" && responsiveCanvas;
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
      dispatch({
        type: "applyReleasedFeedback",
        boardKey: storageKey,
        viewport: baseConfig.viewport,
        receipts: incoming,
        project: baseConfig.project,
      });
    }
  }, [incoming, modal, rawBoard, storageKey, baseConfig.viewport, baseConfig.project, dispatch]);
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
    if (pending.length) dispatch({ type: "applyAgentUpdates", updates: pending });
  }, [agentUpdates, editingModal, rawBoard.appliedAgentUpdates, rawBoard.marks, dispatch]);
  useEffect(() => {
    let cancelled = false;
    const snapVariants = rawBoard.variants.filter((v) => v.snapshot?.diagnosticsUrl);
    if (!snapVariants.length) return;
    void Promise.all(
      snapVariants.map(async (v) => ({
        id: v.id,
        items: await loadSnapshotDiagnostics(v.snapshot!.diagnosticsUrl).catch(() => []),
      })),
    ).then((entries) => {
      if (cancelled) return;
      setSnapshotDiagnostics((prev) => {
        const next = { ...prev };
        for (const e of entries) next[e.id] = e.items;
        return next;
      });
      setSelectedDiagByVariant((prev) => {
        const next = { ...prev };
        for (const e of entries) {
          if (!(e.id in next)) next[e.id] = defaultDiagnosticKeys(e.items);
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [rawBoard.variants, defaultDiagnosticKeys]);
  const [hand, setHand] = useViewState("hand", false);
  const [pendingConnect, setPendingConnect] = useState(false);
  const [editingInteracting, setEditingInteracting] = useState(false);
  function showView(next: BoardView) {
    setHand(false);
    setView(next);
  }
  const toggleAnnotate = useCallback(() => {
    setHand(false);
    setMarkId(null);
    setAnnotate((value) => !value);
  }, []);
  const anchoredMark = modal?.type === "mark" ? modal.mark : null;
  const adding = modal?.type === "mark" ? (modal.adding ?? null) : null;
  const lastRightClick = useRef<{ at: number; x: number; y: number } | null>(null);
  const focus = normalizedView === "single";
  const selectedMark = visibleMarks.find(
    (m) => m.id === markId && (m.variant === null || m.variant === current.id),
  );
  const [views, setViews] = useState<Record<string, PageView>>({}),
    [responsiveViews, setResponsiveViews] = useState<Record<string, PageView>>({}),
    [activeDevice, setActiveDevice] = useState<string>(catalogDevices[0].id),
    [measure, setMeasure] = useViewState<{
      id: string;
      value: Measure;
      deviceId?: string;
      size?: Size;
      view?: PageView;
      surface?: "live" | "snapshot";
      url?: string;
    } | null>("measure", null),
    [layoutError, setLayoutError] = useState("");
  const resolvedActiveDevice = activeResponsiveDevices.some((d) => d.id === activeDevice)
    ? activeDevice
    : activeResponsiveDevices[0].id;
  const [inspector, setInspector] = useViewState("inspector", true),
    [color, setColor] = useViewState("color", colors[0]);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const responsiveFrames = useRef(new Map<string, HTMLIFrameElement>());
  const measureToken = useRef(0);
  const flowToken = useRef(0);
  const rescanFlowEdges = useCallback(() => {
    const token = ++flowToken.current;
    void detectFlowEdgesAsync(board.variants, frames.current).then((edges) => {
      if (token === flowToken.current) setFlowEdges(edges);
    });
  }, [board.variants]);
  useEffect(() => {
    if (normalizedView !== "canvas" || responsiveCanvas || !showFlowLines) return;
    rescanFlowEdges();
    const t1 = window.setTimeout(rescanFlowEdges, 350);
    const t2 = window.setTimeout(rescanFlowEdges, 1100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [normalizedView, responsiveCanvas, showFlowLines, flowScanTick, rescanFlowEdges]);
  const deleteMark = useCallback(
    (id: string) => {
      const index = rawBoard.marks.findIndex((m) => m.id === id);
      const existing = index >= 0 ? rawBoard.marks[index] : undefined;
      if (existing)
        dispatch({ type: "deleteMark", id }, { type: "restoreMark", mark: existing, index });
      setMarkId((value) => (value === id ? null : value));
    },
    [rawBoard.marks, dispatch],
  );
  function setViewport(width?: number, height?: number) {
    dispatch(
      { type: "setViewport", previewWidth: width, previewHeight: height },
      {
        type: "setViewport",
        previewWidth: rawBoard.previewWidth,
        previewHeight: rawBoard.previewHeight,
      },
    );
    setDisplayScale(null);
    measureToken.current++;
    setMeasure(null);
  }
  function toggleResponsiveDevice(id: string) {
    setSavedDefaultMsg(false);
    const currentIds = activeResponsiveDevices.map((d) => d.id);
    const exists = currentIds.includes(id);
    if (exists && currentIds.length <= 1) return;
    const nextSet = new Set(exists ? currentIds.filter((x) => x !== id) : [...currentIds, id]);
    const nextIds = catalogDevices.filter((d) => nextSet.has(d.id)).map((d) => d.id);
    dispatch(
      { type: "setResponsiveDevices", responsiveDevices: nextIds },
      { type: "setResponsiveDevices", responsiveDevices: rawBoard.responsiveDevices },
    );
  }
  function saveAsDefaultDevices() {
    saveDefaultDevices(activeResponsiveIds);
    setDefaultDeviceTick((n) => n + 1);
    dispatch(
      { type: "setResponsiveDevices", responsiveDevices: undefined },
      { type: "setResponsiveDevices", responsiveDevices: rawBoard.responsiveDevices },
    );
    setSavedDefaultMsg(true);
  }
  function resetBoardDevices() {
    setSavedDefaultMsg(false);
    dispatch(
      { type: "setResponsiveDevices", responsiveDevices: undefined },
      { type: "setResponsiveDevices", responsiveDevices: rawBoard.responsiveDevices },
    );
  }
  const activeInspectCap: InspectCapability = useMemo(() => {
    if (isResponsiveCanvas) {
      const preferred = inspectCapByDevice[resolvedActiveDevice];
      if (preferred?.state === "ready") return preferred;
      const anyReady = activeResponsiveDevices
        .map((d) => inspectCapByDevice[d.id])
        .find((c) => c?.state === "ready");
      return anyReady ?? preferred ?? { state: "loading", source: null };
    }
    return inspectCapByVariant[current.id] ?? { state: "loading", source: null };
  }, [
    isResponsiveCanvas,
    inspectCapByDevice,
    resolvedActiveDevice,
    activeResponsiveDevices,
    inspectCapByVariant,
    current.id,
  ]);
  const canInspect = !anchoredMark && activeInspectCap.state === "ready";
  // TLA+ NormalizeTool invariant: never stay armed in inspectMode when disabled or inactive.
  useEffect(() => {
    if (inspectMode && (!annotate || Boolean(anchoredMark) || activeInspectCap.state !== "ready")) {
      setInspectMode(false);
    }
  }, [inspectMode, annotate, anchoredMark, activeInspectCap.state]);
  const updateVariantInspectCap = useCallback((id: string, cap: InspectCapability) => {
    setInspectCapByVariant((prev) =>
      prev[id]?.state === cap.state && prev[id]?.source === cap.source
        ? prev
        : { ...prev, [id]: cap },
    );
  }, []);
  const updateDeviceInspectCap = useCallback((deviceId: string, cap: InspectCapability) => {
    setInspectCapByDevice((prev) =>
      prev[deviceId]?.state === cap.state && prev[deviceId]?.source === cap.source
        ? prev
        : { ...prev, [deviceId]: cap },
    );
  }, []);
  const inspectShortcut = config.shortcuts.inspect
    ? " (" + config.shortcuts.inspect.toUpperCase() + ")"
    : "";
  const inspectTitle = anchoredMark
    ? `要素を調べる${inspectShortcut} — 注釈の編集中は使用できません`
    : activeInspectCap.state === "ready"
      ? `要素を調べる${inspectShortcut} — ${
          activeInspectCap.source === "snapshot"
            ? "静止画DOMマップ"
            : activeInspectCap.source === "bridge"
              ? "ブリッジ接続済"
              : "同一オリジン"
        }`
      : activeInspectCap.state === "unavailable"
        ? `要素を調べる${inspectShortcut} — 別オリジン・ブリッジ未接続のため使用できません（静止画＋DOM解析に切替で利用可能）`
        : `要素を調べる${inspectShortcut} — DOM 接続を確認中…`;
  function choose(t: Tool) {
    if (modal?.type === "mark") {
      // The dock switches the figure being added while keeping the editor open.
      const kind = shapeKinds.find((k) => k === t);
      setHand(false);
      setModal((old) => (old?.type === "mark" ? { ...old, adding: kind } : old));
      return;
    }
    setHand(false);
    setInspectMode(false);
    setMarkId(null);
    setTool(t);
    setTab("notes");
    setAnnotate(true);
  }
  const toggleInspectMode = useCallback(() => {
    if (!canInspect) return;
    setHand(false);
    setMarkId(null);
    setAnnotate(true);
    setInspectMode((cur) => {
      const next = !cur;
      if (next) setInspector(true);
      return next;
    });
  }, [canInspect, setHand, setMarkId, setAnnotate, setInspector]);
  const undoDraftGeometry = useCallback(() => {
    setModal((old) => {
      if (old?.type !== "mark" || !old.geometryHistory?.length) return old;
      const previous = old.geometryHistory.at(-1)!;
      const currentSnap: DraftSnapshot = {
        start: old.mark.start,
        end: old.mark.end,
        extra: old.mark.extra,
        target: old.mark.target,
        body: old.mark.body,
      };
      return {
        ...old,
        geometryHistory: old.geometryHistory.slice(0, -1),
        geometryFuture: [...(old.geometryFuture ?? []), currentSnap],
        mark: {
          ...old.mark,
          start: previous.start,
          end: previous.end,
          extra: previous.extra,
          target: previous.target,
          body: previous.body,
        },
      };
    });
  }, []);
  const redoDraftGeometry = useCallback(() => {
    setModal((old) => {
      if (old?.type !== "mark" || !old.geometryFuture?.length) return old;
      const next = old.geometryFuture.at(-1)!;
      const currentSnap: DraftSnapshot = {
        start: old.mark.start,
        end: old.mark.end,
        extra: old.mark.extra,
        target: old.mark.target,
        body: old.mark.body,
      };
      return {
        ...old,
        geometryHistory: [...(old.geometryHistory ?? []), currentSnap],
        geometryFuture: old.geometryFuture.slice(0, -1),
        mark: {
          ...old.mark,
          start: next.start,
          end: next.end,
          extra: next.extra,
          target: next.target,
          body: next.body,
        },
      };
    });
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const inInput = isEditableEventTarget(e);
      if (modal?.type === "mark") {
        if (e.isComposing || e.repeat || inInput) return;
        const k = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && k === "z") {
          if (e.shiftKey) {
            if (modal.geometryFuture?.length) {
              e.preventDefault();
              redoDraftGeometry();
            }
          } else if (modal.geometryHistory?.length) {
            e.preventDefault();
            undoDraftGeometry();
          }
          return;
        }
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const shapeAction = shapeKinds.find(
          (a) => config.shortcuts[a] && config.shortcuts[a] === k,
        );
        if (shapeAction) {
          e.preventDefault();
          setHand(false);
          setModal((old) => (old?.type === "mark" ? { ...old, adding: shapeAction } : old));
        }
        return;
      }
      if (modal || e.isComposing || e.repeat || inInput) return;
      const k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        }
        return;
      }
      if (e.altKey) return;
      if ((k === "delete" || k === "backspace") && annotate && tab === "notes" && selectedMark) {
        e.preventDefault();
        deleteMark(selectedMark.id);
        return;
      }
      if (k === "?") {
        e.preventDefault();
        setModal({ type: "keys" });
        return;
      }
      if (k === "escape") {
        setHand(false);
        setInspectMode(false);
        setTool("select");
        setMarkId(null);
        return;
      }
      const action = (Object.keys(config.shortcuts) as Action[]).find(
        (a) => config.shortcuts[a] && config.shortcuts[a] === k,
      );
      if (!action) return;
      e.preventDefault();
      if (action === "toggle") toggleAnnotate();
      else if (action === "inspect") toggleInspectMode();
      else choose(action);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    modal,
    config,
    redo,
    undo,
    undoDraftGeometry,
    redoDraftGeometry,
    selectedMark,
    annotate,
    tab,
    deleteMark,
    toggleAnnotate,
    toggleInspectMode,
  ]);
  function activate(id: string) {
    if (current.id !== id) {
      measureToken.current++;
      setMeasure(null);
      setLayoutError("");
      setMarkId(null);
    }
    setSelected(id);
  }
  async function inspect(
    id: string,
    p: Point,
    customFrame?: HTMLIFrameElement,
    customSize?: Size,
    deviceId?: string,
  ) {
    activate(id);
    const token = ++measureToken.current;
    setMeasure(null);
    setLayoutError("");
    const variant = rawBoardRef.current.variants.find((v) => v.id === id);
    const targetSize = customSize ?? config.viewport;
    if (variant?.snapshot && (!customSize || sameSize(variant.snapshot, customSize))) {
      const snap = variant.snapshot;
      const startUrl = variant.url;
      const snapView: PageView = {
        href: snap.url || new URL(variant.url, location.href).href,
        scroll: snap.scroll ?? { x: 0, y: 0 },
      };
      try {
        const m = await inspectSnapshotAt(snap, {
          x: p.x * snap.width,
          y: p.y * snap.height,
        });
        const latest = rawBoardRef.current.variants.find((v) => v.id === id);
        if (
          token === measureToken.current &&
          latest &&
          latest.snapshot?.id === snap.id &&
          latest.url === startUrl
        ) {
          if (m)
            setMeasure({
              id,
              value: m,
              deviceId,
              size: { width: snap.width, height: snap.height },
              view: snapView,
              surface: "snapshot",
              url: startUrl,
            });
          else setLayoutError("この位置に要素が見つかりません。");
        }
      } catch (e) {
        if (token === measureToken.current) setLayoutError((e as Error).message);
      }
      return;
    }
    const frame = customFrame ?? frames.current.get(id);
    if (!frame || !variant) return;
    const startUrl = variant.url;
    try {
      const [m, liveView] = await Promise.all([
        inspectAt(frame, {
          x: p.x * targetSize.width,
          y: p.y * targetSize.height,
        }),
        readView(frame).catch(
          () =>
            (deviceId ? responsiveViews[deviceId] : views[id]) ?? {
              ...emptyView,
              href: new URL(variant.url, location.href).href,
            },
        ),
      ]);
      const latest = rawBoardRef.current.variants.find((v) => v.id === id);
      if (
        token === measureToken.current &&
        latest &&
        (!latest.snapshot || (!!customSize && !sameSize(latest.snapshot, customSize))) &&
        latest.url === startUrl
      ) {
        if (m)
          setMeasure({
            id,
            value: m,
            deviceId,
            size: targetSize,
            view: liveView,
            surface: "live",
            url: startUrl,
          });
        else setLayoutError("この位置に要素が見つかりません。");
      }
    } catch (e) {
      if (token === measureToken.current) setLayoutError((e as Error).message);
    }
  }
  function create(
    id: string | null,
    kind: Kind,
    a: Point,
    b: Point,
    surface?: "canvas",
    customViewport?: Size,
    customFrame?: HTMLIFrameElement,
    customView?: PageView,
    deviceId?: string,
  ) {
    if (adding && anchoredMark) {
      const shape = shapeKinds.find((k) => k === kind);
      const sameSurface =
        surface === "canvas"
          ? anchoredMark.surface === "canvas"
          : anchoredMark.surface !== "canvas" && anchoredMark.variant === id;
      if (!shape || !sameSurface) return;
      let start = a,
        end = b;
      if (surface !== "canvas") {
        // Preview overlays report the current view. Extra figures share the first figure's units.
        const size =
          id === null
            ? { width: window.innerWidth, height: window.innerHeight }
            : (customViewport ?? config.viewport);
        const shown =
          id === null ? pageView(window) : ((customViewport ? customView : views[id]) ?? emptyView);
        start = toMarkSpace(anchoredMark, a, shown, size);
        end = toMarkSpace(anchoredMark, b, shown, size);
      }
      setModal((old) =>
        old?.type === "mark" && old.mark.id === anchoredMark.id
          ? editDraftGeometry(old, {
              ...old.mark,
              extra: [
                ...(old.mark.extra ?? []),
                { id: crypto.randomUUID(), kind: shape, start, end },
              ],
            })
          : old,
      );
      return;
    }
    if (id !== null) activate(id);
    setTool("select");
    setMarkId(null);
    const targetViewport = customViewport ?? config.viewport;
    const mark: Mark = {
      id: crypto.randomUUID(),
      num: Math.max(0, ...board.marks.map((m) => m.num)) + 1,
      variant: id,
      viewport: id !== null ? targetViewport : undefined,
      deviceId,
      surface,
      kind,
      start: a,
      end: b,
      color,
      body: "",
      view:
        surface === "canvas"
          ? undefined
          : id === null
            ? pageView(window)
            : (customView ??
              views[id] ?? {
                ...emptyView,
                href: new URL(board.variants.find((v) => v.id === id)!.url, location.href).href,
              }),
    };
    if (isOuterMark(mark)) {
      mark.viewport = { width: window.innerWidth, height: window.innerHeight };
      mark.target =
        measureElement(window, { x: a.x * mark.viewport.width, y: a.y * mark.viewport.height }) ??
        undefined;
    }
    if (kind === "rectangle" && rectangleMode === "side") setInspector(true);
    const initialDrawKind =
      kind === "rectangle" && rectangleMode === "later"
        ? undefined
        : shapeKinds.find((k) => k === kind);
    setModal({ type: "mark", mark, existing: false, adding: initialDrawKind });
    if (id === null) return;
    const variantObj = board.variants.find((v) => v.id === id);
    if (variantObj?.snapshot) {
      void inspectSnapshotAt(variantObj.snapshot, {
        x: a.x * variantObj.snapshot.width,
        y: a.y * variantObj.snapshot.height,
      })
        .then((target) =>
          setModal((old) =>
            old?.type === "mark" && old.mark.id === mark.id
              ? { ...old, mark: { ...old.mark, target: target ?? undefined } }
              : old,
          ),
        )
        .catch(() => {});
      return;
    }
    const frame = customFrame ?? frames.current.get(id);
    if (!frame) return;
    // Reading DOM context is optional. Annotation works while a bridge is absent.
    void Promise.allSettled([
      inspectAt(frame, { x: a.x * targetViewport.width, y: a.y * targetViewport.height }),
      readView(frame),
    ]).then(([target, view]) =>
      setModal((old) =>
        old?.type === "mark" && old.mark.id === mark.id
          ? {
              ...old,
              mark: {
                ...old.mark,
                target: target.status === "fulfilled" ? (target.value ?? undefined) : undefined,
                view: view.status === "fulfilled" ? view.value : mark.view,
              },
            }
          : old,
      ),
    );
  }
  function connectMark(
    id: string | null,
    fromPart: number,
    tip: Point,
    toPart: number | null,
    box?: { start: Point; end: Point },
    boxKind: "rectangle" | "ellipse" = "rectangle",
    surface?: "canvas",
    customViewport?: Size,
    customView?: PageView,
  ) {
    if (!anchoredMark) return;
    const sameSurface =
      surface === "canvas"
        ? anchoredMark.surface === "canvas"
        : anchoredMark.surface !== "canvas" && anchoredMark.variant === id;
    if (!sameSurface) return;
    const toSpace = (pt: Point) => {
      if (surface === "canvas") return pt;
      const size =
        id === null
          ? { width: window.innerWidth, height: window.innerHeight }
          : (customViewport ?? config.viewport);
      const shown =
        id === null ? pageView(window) : ((customViewport ? customView : views[id]) ?? emptyView);
      return toMarkSpace(anchoredMark, pt, shown, size);
    };
    setModal((old) => {
      if (old?.type !== "mark" || old.mark.id !== anchoredMark.id) return old;
      const extra = [...(old.mark.extra ?? [])];
      let targetPart = toPart;
      if (targetPart === null && box) {
        extra.push({
          id: crypto.randomUUID(),
          kind: boxKind,
          start: toSpace(box.start),
          end: toSpace(box.end),
        });
        targetPart = extra.length;
      }
      if (targetPart === null || targetPart === fromPart) return old;
      const exists = extra.some(
        (s) => isConnectorShape(s) && s.fromPart === fromPart && s.toPart === targetPart,
      );
      if (exists) return old;
      extra.push({
        id: crypto.randomUUID(),
        kind: "arrow",
        start: toSpace(tip),
        end: toSpace(tip),
        fromPart,
        toPart: targetPart,
      });
      return editDraftGeometry(old, syncMarkConnectors({ ...old.mark, extra }));
    });
  }
  function prefer(id: string | null) {
    const next = rawBoard.preferred === id ? null : id;
    dispatch(
      { type: "setPreferred", preferred: next },
      { type: "setPreferred", preferred: rawBoard.preferred },
    );
  }
  function moveFeedback(mark: Mark, status: WorkStatus, before: string | null = null) {
    const latest = rawBoardRef.current.marks.find((m) => m.id === mark.id) ?? mark;
    if (moveKanbanCard(rawBoardRef.current, latest.id, status, before) === rawBoardRef.current) {
      return;
    }
    const prevStatus = statusOf(latest);
    const ordered = orderedFeedback(rawBoardRef.current);
    const prevCol = ordered.filter((m) => statusOf(m) === prevStatus);
    const prevIdx = prevCol.findIndex((m) => m.id === latest.id);
    const prevBeforeId =
      prevIdx >= 0 && prevIdx + 1 < prevCol.length ? prevCol[prevIdx + 1].id : null;
    const createdResolution = status === "done" && prevStatus !== "done";
    dispatch(
      { type: "moveKanban", id: latest.id, status, beforeId: before },
      {
        type: "moveKanban",
        id: latest.id,
        status: prevStatus,
        beforeId: prevBeforeId,
        ...(createdResolution ? { restoreResolution: latest.resolution ?? null } : {}),
      },
    );
  }
  function filterFeedback(view: FeedbackView) {
    setMarkId(null);
    setFeedbackView(view);
  }
  function refreshMovedTarget(mark: Mark, newStart: Point, forModal: boolean) {
    if (mark.variant === null || mark.surface === "canvas") return;
    const variant = rawBoardRef.current.variants.find((v) => v.id === mark.variant);
    const vp = mark.viewport ?? config.viewport;
    const px = { x: newStart.x * vp.width, y: newStart.y * vp.height };
    const applyResolved = (resolved: Measure | null) => {
      const nextTarget = resolved ?? undefined;
      if (forModal) {
        setModal((cur) =>
          cur?.type === "mark" &&
          cur.mark.id === mark.id &&
          cur.mark.start.x === newStart.x &&
          cur.mark.start.y === newStart.y
            ? { ...cur, mark: { ...cur.mark, target: nextTarget } }
            : cur,
        );
      } else {
        const latest = rawBoardRef.current.marks.find((m) => m.id === mark.id);
        if (latest && latest.start.x === newStart.x && latest.start.y === newStart.y) {
          dispatch({ type: "updateMark", id: mark.id, patch: { target: nextTarget } });
          patchLastRedoOp((redoOp) =>
            redoOp.type === "moveMarkPart" &&
            redoOp.id === mark.id &&
            redoOp.start.x === newStart.x &&
            redoOp.start.y === newStart.y
              ? { ...redoOp, clearTarget: false, target: nextTarget }
              : null,
          );
        }
      }
    };
    if (variant?.snapshot && sameSize(variant.snapshot, vp)) {
      void inspectSnapshotAt(variant.snapshot, px)
        .then(applyResolved)
        .catch(() => {});
      return;
    }
    const frame =
      (mark.deviceId ? responsiveFrames.current.get(mark.deviceId) : undefined) ??
      frames.current.get(mark.variant);
    if (!frame) return;
    void inspectAt(frame, px)
      .then(applyResolved)
      .catch(() => {});
  }
  function updateGeometry(
    id: string,
    start: Point,
    end: Point,
    extra?: Shape[],
    part: number | "all" = "all",
    shapeId?: string,
  ) {
    const movedMain = part === "all" || part === 0;
    if (modal?.type === "mark" && modal.mark.id === id) {
      const baseMark = modal.mark;
      setModal((cur) =>
        cur?.type === "mark" && cur.mark.id === id
          ? editDraftGeometry(
              cur,
              syncMarkConnectors({
                ...cur.mark,
                ...(part === "all" || part === 0 ? { start, end } : {}),
                extra:
                  part === "all"
                    ? (extra ?? cur.mark.extra)
                    : part === 0
                      ? cur.mark.extra
                      : cur.mark.extra?.map((s, i) => {
                          if (shapeId && s.id === shapeId) {
                            return extra?.find((e) => e.id === shapeId) ?? extra?.[i] ?? s;
                          }
                          return !shapeId && i === part - 1 && extra?.[i] ? extra[i] : s;
                        }),
                ...(movedMain ? { target: undefined } : {}),
              }),
            )
          : cur,
      );
      if (movedMain) refreshMovedTarget(baseMark, start, true);
      return;
    }
    const old = rawBoardRef.current.marks.find((m) => m.id === id);
    if (!old) return;
    if (typeof part === "number" && part > 0 && shapeId) {
      if (!old.extra?.some((s) => s.id === shapeId)) return;
    }
    const nextStatus = statusOf(old) === "sent" ? "todo" : old.status;
    dispatch(
      {
        type: "moveMarkPart",
        id,
        part,
        shapeId,
        start,
        end,
        extra,
        clearTarget: movedMain,
        status: nextStatus,
      },
      {
        type: "moveMarkPart",
        id,
        part,
        shapeId,
        start: old.start,
        end: old.end,
        extra: old.extra,
        target: old.target,
        status: old.status,
      },
    );
    if (movedMain) refreshMovedTarget(old, start, false);
  }
  const outerDrawing =
    selfReview && annotate && !modal && !hand && tab === "notes" && tool === "rectangle";
  const outerAdding = selfReview && !!adding && !!anchoredMark && isOuterMark(anchoredMark);
  function disarm() {
    if (modal?.type === "mark") return;
    setMarkId(null);
    setTool("select");
  }
  // Two quick right clicks leave (or re-enter) annotation mode without a trip to the switch.
  function rightClick(e: ReactMouseEvent) {
    if (
      e.shiftKey ||
      (e.target as Element).closest("a,input,textarea,select,[contenteditable=true]") ||
      window.getSelection()?.toString()
    )
      return;
    e.preventDefault();
    if (modal) return;
    const last = lastRightClick.current;
    if (
      last &&
      e.timeStamp - last.at < 500 &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30
    ) {
      lastRightClick.current = null;
      toggleAnnotate();
    } else lastRightClick.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
  }
  const editingCanvas =
    modal?.type === "mark" && modal.mark.surface === "canvas" ? modal.mark : null;
  function editMark(mark: Mark) {
    if (mark.variant !== null) activate(mark.variant);
    if (isResponsiveCanvas && mark.variant !== null) {
      const targetDevice =
        (mark.deviceId ? catalogDevices.find((d) => d.id === mark.deviceId) : undefined) ??
        catalogDevices.find((d) => matchesDevice(mark, d, config.viewport));
      if (targetDevice) {
        setActiveDevice(targetDevice.id);
        if (!activeResponsiveIds.includes(targetDevice.id)) {
          toggleResponsiveDevice(targetDevice.id);
        }
      }
    }
    if (mark.surface === "canvas") {
      showView("canvas");
      setAnnotate(true);
      setTab("notes");
    }
    setMarkId(mark.id);
    setModal({
      type: "mark",
      mark,
      openedMark: mark,
      existing: true,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  const activeMeasure = measure?.id === current.id ? measure.value : null;
  const viewChange = (id: string, v: PageView) =>
    setViews((old) => {
      const prev = old[id];
      if (prev?.href === v.href && prev.scroll.x === v.scroll.x && prev.scroll.y === v.scroll.y) {
        return old;
      }
      if (prev && prev.href !== v.href) {
        setMeasure((cur) => (cur?.id === id && !cur.deviceId ? null : cur));
      }
      return { ...old, [id]: v };
    });
  function updateVariant(v: Variant) {
    const opened = modal?.type === "variant" ? modal.variant : null;
    const prev = rawBoardRef.current.variants.find((item) => item.id === v.id);
    if (opened) {
      if (!prev) {
        notify("編集対象の候補はすでに削除されています。");
        setModal(null);
        return;
      }
      const urlEdited = v.url !== opened.url;
      if (!urlEdited) {
        const patch: Partial<Pick<Variant, "name" | "colorScheme">> = {};
        const inverse: Partial<Pick<Variant, "name" | "colorScheme">> = {};
        if (v.name !== opened.name) {
          patch.name = v.name;
          inverse.name = prev.name;
        }
        if (v.colorScheme !== opened.colorScheme) {
          patch.colorScheme = v.colorScheme;
          inverse.colorScheme = prev.colorScheme;
        }
        if (Object.keys(patch).length) {
          dispatch(
            { type: "patchVariant", id: v.id, patch },
            { type: "patchVariant", id: v.id, patch: inverse },
          );
        }
        activate(v.id);
        setModal(null);
        return;
      }
      const removedMarks =
        prev.url !== v.url
          ? rawBoardRef.current.marks.filter((m) => m.variant === v.id)
          : undefined;
      dispatch(
        { type: "upsertVariant", variant: v, updateOnly: true },
        { type: "upsertVariant", variant: prev, updateOnly: true, restoreMarks: removedMarks },
      );
      if (prev.url !== v.url) {
        measureToken.current++;
        setMeasure((cur) => (cur?.id === v.id ? null : cur));
        setSnapshotDiagnostics((old) => {
          if (!(v.id in old)) return old;
          const next = { ...old };
          delete next[v.id];
          return next;
        });
      }
      activate(v.id);
      setModal(null);
      return;
    }
    const removedMarks =
      prev && prev.url !== v.url
        ? rawBoardRef.current.marks.filter((m) => m.variant === v.id)
        : undefined;
    dispatch(
      { type: "upsertVariant", variant: v },
      prev
        ? { type: "upsertVariant", variant: prev, updateOnly: true, restoreMarks: removedMarks }
        : { type: "removeVariant", id: v.id },
    );
    activate(v.id);
    setModal(null);
  }
  function addManyVariants(items: Variant[], openCanvas: boolean) {
    if (!items.length) return;
    const prevPositions = rawBoard.canvasPositions ?? null;
    const nextVariants = [...rawBoard.variants, ...items];
    const positions =
      rawBoard.variants.length === 1 && !rawBoard.canvasPositions
        ? autoFlowLayout(
            nextVariants,
            items.map((item) => ({
              id: rawBoard.variants[0].id + "->" + item.id,
              from: rawBoard.variants[0].id,
              to: item.id,
              label: "",
            })),
            config.viewport,
          )
        : flowPositions(nextVariants, config.viewport, rawBoard.canvasPositions);
    dispatch(
      { type: "addVariants", variants: items, canvasPositions: positions },
      { type: "removeVariants", ids: items.map((item) => item.id), canvasPositions: prevPositions },
    );
    activate(items[0].id);
    setFlowScanTick((n) => n + 1);
    if (openCanvas) {
      setResponsiveCanvas(false);
      showView("canvas");
    }
    setModal(null);
  }
  function annotateElement(target: Measure) {
    const r = target.rect;
    const ownsMeasure = measure?.id === current.id;
    const measuredDeviceId = ownsMeasure ? measure.deviceId : undefined;
    const measuredDevice = measuredDeviceId
      ? (activeResponsiveDevices.find((d) => d.id === measuredDeviceId) ??
        catalogDevices.find((d) => d.id === measuredDeviceId))
      : isResponsiveCanvas
        ? activeResponsiveDevices.find((d) => d.id === resolvedActiveDevice)
        : undefined;
    const targetViewport =
      (ownsMeasure ? measure.size : undefined) ??
      measuredDevice?.size ??
      (current.snapshot
        ? { width: current.snapshot.width, height: current.snapshot.height }
        : config.viewport);
    const deviceId = measuredDeviceId ?? measuredDevice?.id;
    const targetView =
      (ownsMeasure ? measure.view : undefined) ??
      (deviceId
        ? (responsiveViews[deviceId] ?? {
            ...emptyView,
            href: new URL(current.url, location.href).href,
          })
        : views[current.id]);
    const mark: Mark = {
      id: crypto.randomUUID(),
      num: Math.max(0, ...board.marks.map((n) => n.num)) + 1,
      variant: current.id,
      viewport: targetViewport,
      deviceId,
      kind: "rectangle",
      start: { x: r.x / targetViewport.width, y: r.y / targetViewport.height },
      end: {
        x: (r.x + r.width) / targetViewport.width,
        y: (r.y + r.height) / targetViewport.height,
      },
      color,
      body: "",
      target,
      view: targetView,
    };
    setModal({
      type: "mark",
      mark,
      existing: false,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  async function snapshotVariant(v: Variant, customViewport?: Size, customView?: PageView) {
    if (snapshottingId) return;
    setSnapshottingId(v.id);
    try {
      const liveView = customView ?? views[v.id];
      const savedSteps = v.snapshot?.steps?.length ? v.snapshot.steps : undefined;
      const targetUrl =
        (savedSteps ? v.snapshot?.startUrl || v.url : undefined) ||
        liveView?.href ||
        v.snapshot?.url ||
        v.url;
      const resolved = new URL(targetUrl, location.href).href;
      const targetViewport =
        customViewport ??
        (v.snapshot ? { width: v.snapshot.width, height: v.snapshot.height } : config.viewport);
      const targetColorScheme = v.colorScheme ?? v.snapshot?.colorScheme;
      const res = await pwCreateSnapshot({
        url: resolved,
        viewport: targetViewport,
        scroll: liveView?.scroll ?? v.snapshot?.scroll,
        colorScheme: targetColorScheme,
        steps: savedSteps,
      });
      if (res.stepErrors?.length) {
        if (res.meta?.id) void pwDeleteSnapshot(res.meta.id);
        notify(
          `撮影前操作の再現に失敗したため前の静止画を保持しました（${res.stepErrors[0].message}）`,
        );
        return;
      }
      const prev = rawBoardRef.current.variants.find((item) => item.id === v.id);
      if (!prev) {
        // Variant was removed in another tab while capturing; never resurrect it.
        if (res.meta?.id) void pwDeleteSnapshot(res.meta.id);
        return;
      }
      measureToken.current++;
      setMeasure((cur) => (cur?.id === v.id ? null : cur));
      dispatch(
        {
          type: "upsertVariant",
          updateOnly: true,
          variant: {
            ...prev,
            colorScheme: targetColorScheme,
            snapshot: res.meta,
          },
        },
        { type: "upsertVariant", updateOnly: true, variant: prev },
      );
      setSnapshotDiagnostics((prevDiag) => ({ ...prevDiag, [v.id]: res.diagnostics }));
      setSelectedDiagByVariant((prevSel) => ({
        ...prevSel,
        [v.id]: defaultDiagnosticKeys(res.diagnostics),
      }));
      setHoveredDiagKey(null);
      notify(
        `静止画＋DOM マップを更新しました${res.diagnostics.length ? `（診断 ${res.diagnostics.length} 件）` : ""}`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "スナップショット撮影に失敗しました");
    } finally {
      setSnapshottingId(null);
    }
  }
  function revertVariantToLive(v: Variant) {
    if (!v.snapshot) return;
    const prev = rawBoardRef.current.variants.find((item) => item.id === v.id);
    if (!prev) return;
    measureToken.current++;
    setMeasure((cur) => (cur?.id === v.id ? null : cur));
    const next: Variant = { ...prev };
    delete next.snapshot;
    dispatch(
      { type: "upsertVariant", updateOnly: true, variant: next },
      { type: "upsertVariant", updateOnly: true, variant: prev },
    );
    notify("ライブ表示に戻しました");
  }
  async function runDiagnostics(
    v: Variant,
    customViewport?: Size,
    customView?: PageView,
    deviceId?: string,
  ) {
    if (diagnosingId) return;
    activate(v.id);
    setTab("diagnostics");
    setInspector(true);
    setDiagnosingId(v.id);
    const startUrl = v.url;
    try {
      const useSnapshotRecipe = !customViewport && Boolean(v.snapshot);
      const effectiveViewport =
        customViewport ??
        (v.snapshot ? { width: v.snapshot.width, height: v.snapshot.height } : config.viewport);
      const liveView = customView ?? views[v.id];
      const savedSteps =
        useSnapshotRecipe && v.snapshot?.steps?.length ? v.snapshot.steps : undefined;
      const targetUrl =
        (savedSteps ? v.snapshot?.startUrl || v.url : undefined) ||
        liveView?.href ||
        (useSnapshotRecipe ? v.snapshot?.url : undefined) ||
        v.url;
      const resolved = new URL(targetUrl, location.href).href;
      const effectiveScroll =
        liveView?.scroll ?? (useSnapshotRecipe ? v.snapshot?.scroll : undefined);
      const res = await pwCapture({
        url: resolved,
        viewport: effectiveViewport,
        scroll: effectiveScroll,
        colorScheme: v.colorScheme ?? (useSnapshotRecipe ? v.snapshot?.colorScheme : undefined),
        steps: savedSteps,
      });
      const latestVariant = rawBoardRef.current.variants.find((item) => item.id === v.id);
      if (!latestVariant || latestVariant.url !== startUrl) return;
      const effectiveView: PageView = {
        href: res.finalUrl || resolved,
        scroll: res.scroll ?? effectiveScroll ?? { x: 0, y: 0 },
      };
      const tagged = res.diagnostics.map((d) => ({
        ...d,
        deviceId,
        viewport: effectiveViewport,
        view: effectiveView,
        variantId: v.id,
      }));
      const nextItems = deviceId
        ? [
            ...(snapshotDiagnosticsRef.current[v.id] ?? []).filter(
              (item) => item.deviceId !== deviceId,
            ),
            ...tagged,
          ]
        : tagged;
      setSnapshotDiagnostics((prev) => ({ ...prev, [v.id]: nextItems }));
      setSelectedDiagByVariant((prevSel) => ({
        ...prevSel,
        [v.id]: defaultDiagnosticKeys(nextItems),
      }));
      setHoveredDiagKey(null);
      notify(
        tagged.length
          ? `${v.name}: ${tagged.length} 件の診断を検出しました`
          : `${v.name}: Console / Network / A11y の問題は見つかりませんでした`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "画面の診断に失敗しました");
    } finally {
      setDiagnosingId(null);
    }
  }
  function annotateDiagnostic(variantId: string, d: DiagnosticItem) {
    const targetVariant = board.variants.find((v) => v.id === variantId) ?? current;
    const matchedDevice = d.deviceId
      ? catalogDevices.find((dev) => dev.id === d.deviceId)
      : undefined;
    const vp =
      d.viewport ??
      matchedDevice?.size ??
      (targetVariant.snapshot
        ? { width: targetVariant.snapshot.width, height: targetVariant.snapshot.height }
        : config.viewport);
    const hasRect = Boolean(d.rect && d.rect.width > 0 && d.rect.height > 0);
    const start = hasRect
      ? { x: Math.max(0, d.rect!.x / vp.width), y: Math.max(0, d.rect!.y / vp.height) }
      : { x: 0.08, y: 0.08 };
    const end = hasRect
      ? {
          x: Math.min(1, (d.rect!.x + d.rect!.width) / vp.width),
          y: Math.min(1, (d.rect!.y + d.rect!.height) / vp.height),
        }
      : start;
    const mark: Mark = {
      id: crypto.randomUUID(),
      num: Math.max(0, ...board.marks.map((n) => n.num)) + 1,
      variant: targetVariant.id,
      viewport: vp,
      deviceId: d.deviceId,
      kind: hasRect ? "rectangle" : "comment",
      start,
      end,
      color: d.severity === "error" ? "#d64e76" : "#e88b27",
      body: `[${d.severity.toUpperCase()}/${d.kind}] ${d.message}`,
      diagnostics: [d],
      view:
        d.view ?? (d.deviceId ? responsiveViews[d.deviceId] : undefined) ?? views[targetVariant.id],
    };
    activate(targetVariant.id);
    setModal({
      type: "mark",
      mark,
      existing: false,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  function selectedDiagnosticKeysFor(variantId: string) {
    const stored = selectedDiagByVariant[variantId];
    return new Set(stored ?? defaultDiagnosticKeys(snapshotDiagnostics[variantId] ?? []));
  }
  function toggleDiagnosticSelect(variantId: string, d: DiagnosticItem) {
    const key = diagnosticKey(d);
    setSelectedDiagByVariant((prev) => {
      const base = prev[variantId] ?? defaultDiagnosticKeys(snapshotDiagnostics[variantId] ?? []);
      const next = base.includes(key) ? base.filter((x) => x !== key) : [...base, key];
      return { ...prev, [variantId]: next };
    });
  }
  function setDiagnosticSelection(variantId: string, keys: string[]) {
    setSelectedDiagByVariant((prev) => ({ ...prev, [variantId]: keys }));
  }
  async function copyDiagnosticsPrompt(variant: Variant, items: DiagnosticItem[]) {
    if (!items.length) return;
    const idx = board.variants.indexOf(variant);
    const text = makeDiagnosticsPrompt(
      config,
      variant,
      letter(idx >= 0 ? idx : 0),
      views[variant.id],
      items,
    );
    try {
      await navigator.clipboard.writeText(text);
      notify(`${items.length} 件の診断プロンプトをコピーしました`);
    } catch {
      setModal({ type: "export", diagnosticsOnly: { variantId: variant.id, items } });
    }
  }
  function exportDiagnosticsPrompt(variantId: string, items: DiagnosticItem[]) {
    if (!items.length) return;
    setModal({ type: "export", diagnosticsOnly: { variantId, items } });
  }
  useEffect(() => {
    setHoveredDiagKey(null);
  }, [tab, current.id]);
  async function verifyMark(m: Mark) {
    const exportId = m.lastExportId ?? m.verification?.exportId;
    if (!exportId || verifyingId) return;
    setVerifyingId(m.id);
    try {
      const report = await pwVerifyExport({ exportId, markIds: [m.id] });
      const matched = report.marks.find((item) => item.markId === m.id);
      const latest = rawBoardRef.current.marks.find((mark) => mark.id === m.id);
      if (!latest || (latest.lastExportId ?? latest.verification?.exportId) !== exportId) return;
      if (latest.verification?.exportId === exportId && latest.verification.rev > report.rev)
        return;
      if (matched) {
        applyVerificationReport(report);
        notify(`After 検証完了 (rev #${report.rev} · ${verificationDiffLabel(matched)})`);
      } else {
        notify("この注釈の検証対象画面を特定できませんでした。");
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "After 検証に失敗しました");
    } finally {
      setVerifyingId(null);
    }
  }
  return (
    <div
      className={"app-shell" + (outerDrawing || outerAdding ? " review-drawing" : "")}
      data-scope-component="Scope"
      data-scope-source="src/App.tsx"
      onContextMenu={rightClick}
    >
      <header className="topbar">
        <div className="brand" title="Scope">
          <img src="/scope.svg" alt="Scope" />
        </div>
        <span className="brand-divider" />
        <nav className="breadcrumb" aria-label="現在のワークスペース">
          <a href="/?workspaces" aria-label="ワークスペース一覧">
            <Layers2 size={15} />
            <span>ワークスペース</span>
          </a>
          <ChevronRight size={13} />
          <strong>{config.project}</strong>
          <span
            className="breadcrumb-count"
            title={`キャンバス内の画面数: ${board.variants.length}`}
            aria-label={`キャンバス内の画面数 ${board.variants.length}`}
          >
            {board.variants.length}
          </span>
        </nav>
        <span className="head-divider topbar-board-divider" />
        <div className="topbar-board">
          <div className="board-meta">
            <ViewportPicker
              size={config.viewport}
              base={baseConfig.viewport}
              automatic={{
                width: automatic,
                height: proportionalHeight(automatic, baseConfig.viewport),
              }}
              width={board.previewWidth}
              height={board.previewHeight}
              onChange={setViewport}
              onCustom={() => setModal({ type: "viewport" })}
            />
            {trial && (
              <>
                <i />
                <span>{rectangleOptions.find((o) => o.id === rectangleMode)?.name}</span>
              </>
            )}
          </div>
        </div>
        <div className="top-actions">
          <button
            className="btn add-variant"
            aria-label="候補を追加"
            title="候補を追加"
            onClick={() => setModal({ type: "variant", variant: null })}
          >
            <Plus size={16} />
            <span className="top-btn-label">候補を追加</span>
          </button>
          <SyncViewButton />
          <button
            className={"agent-pill" + (boundAgent ? " connected" : "")}
            type="button"
            aria-label={boundAgent ? boundAgent.label || boundAgent.name : "Agent"}
            title={
              boundAgent
                ? `${boundAgent.label || boundAgent.name}${boundAgent.cwd ? ` (${boundAgent.cwd})` : ""}`
                : "ローカルの TUI Agent に接続"
            }
            onClick={() => setModal({ type: "agent" })}
          >
            {boundAgent ? (
              <>
                <i className={"agent-dot " + (boundAgent.busy ? "busy" : "online")} />
                <span className="top-btn-label">{boundAgent.label || boundAgent.name}</span>
                {boundAgent.cwd && (
                  <span className="agent-pill-dir">{folderName(boundAgent.cwd)}</span>
                )}
              </>
            ) : (
              <>
                <Plug size={14} />
                <span className="top-btn-label">
                  {agents.length ? `Agent (${agents.length})` : "Agent"}
                </span>
              </>
            )}
          </button>
          <button className="btn primary export-top" onClick={() => setModal({ type: "export" })}>
            <Code2 size={16} />
            プロンプト出力
          </button>
          {!inspector && (
            <button
              className="icon"
              onClick={() => setInspector(true)}
              title="インスペクターを開く"
              aria-label="インスペクターを開く"
            >
              <PanelRight />
            </button>
          )}
        </div>
      </header>
      <div className={"workspace " + (inspector ? "" : "closed-inspector")}>
        <main className="work-area">
          <section className="canvas-area" aria-label="比較キャンバス">
            <div className="canvas-controls">
              <div className="layout-switch" aria-label="表示方法">
                <button aria-pressed={focus} title="単体表示" onClick={() => showView("single")}>
                  <Focus />
                  単体
                </button>
                <button
                  aria-pressed={normalizedView === "canvas"}
                  title="キャンバス"
                  onClick={() => showView("canvas")}
                >
                  <Move />
                  キャンバス
                </button>
              </div>
              {normalizedView === "canvas" && (
                <>
                  <button
                    type="button"
                    className={"btn responsive-expand-btn" + (responsiveCanvas ? " active" : "")}
                    aria-pressed={responsiveCanvas}
                    aria-label="レスポンシブ展開"
                    title="選択中の候補を複数端末サイズで並べて確認"
                    onClick={() => setResponsiveCanvas((v) => !v)}
                  >
                    <MonitorSmartphone size={15} />
                    <span className="ctrl-label">レスポンシブ展開</span>
                  </button>
                  {!responsiveCanvas && (
                    <>
                      <button
                        type="button"
                        className={"btn canvas-flow-btn" + (showFlowLines ? " active" : "")}
                        aria-pressed={showFlowLines}
                        aria-label={
                          flowEdges.length > 0 ? `遷移線 (${flowEdges.length})` : "遷移線"
                        }
                        title="画面間のリンク遷移を線で表示"
                        onClick={() => setShowFlowLines((v) => !v)}
                      >
                        <GitBranch size={15} />
                        <span className="ctrl-label">
                          遷移線{flowEdges.length > 0 ? ` (${flowEdges.length})` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        disabled={arranging}
                        aria-label={arranging ? "整列中…" : "自動整列"}
                        title="遷移構造（リンクが無い場合はグリッド）に合わせて画面カードを自動整列"
                        onClick={() => {
                          if (arranging) return;
                          const startEpoch = getLayoutEpoch();
                          setArranging(true);
                          void detectFlowEdgesAsync(rawBoardRef.current.variants, frames.current)
                            .then((edges) => {
                              setFlowEdges(edges);
                              if (getLayoutEpoch() !== startEpoch) return;
                              const latest = rawBoardRef.current;
                              const prevPositions = latest.canvasPositions ?? null;
                              const effectiveWidth = latest.previewWidth ?? config.viewport.width;
                              const effectiveHeight =
                                latest.previewHeight ??
                                proportionalHeight(effectiveWidth, baseConfig.viewport);
                              const nextPositions = autoFlowLayout(latest.variants, edges, {
                                width: effectiveWidth,
                                height: effectiveHeight,
                              });
                              dispatch(
                                { type: "setCanvasPositions", positions: nextPositions },
                                { type: "setCanvasPositions", positions: prevPositions },
                              );
                              notify(
                                edges.length
                                  ? "遷移構造に合わせて自動整列しました"
                                  : "グリッド状に自動整列しました",
                                true,
                              );
                            })
                            .finally(() => setArranging(false));
                        }}
                      >
                        <LayoutGrid size={15} />
                        <span className="ctrl-label">{arranging ? "整列中…" : "自動整列"}</span>
                      </button>
                      {rawBoard.canvasPositions && (
                        <button
                          type="button"
                          className="btn canvas-flow-btn"
                          aria-label="初期配置に戻す"
                          title="カードの配置を初期状態に戻す"
                          onClick={() => {
                            const prevPositions = rawBoardRef.current.canvasPositions ?? null;
                            if (!prevPositions) return;
                            dispatch(
                              { type: "setCanvasPositions", positions: null },
                              { type: "setCanvasPositions", positions: prevPositions },
                            );
                            notify("初期配置に戻しました", true);
                          }}
                        >
                          <RotateCcw size={14} />
                          <span className="ctrl-label">初期配置に戻す</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        aria-label="複数ルート追加"
                        title="/home, /work など複数ルートを一括で無限キャンバスに追加"
                        onClick={() => setModal({ type: "variant", variant: null, bulk: true })}
                      >
                        <Layers2 size={15} />
                        <span className="ctrl-label">複数ルート追加</span>
                      </button>
                    </>
                  )}
                </>
              )}
              {normalizedView === "canvas" ? (
                <div className="canvas-nav-slot" ref={setCanvasNavHost} />
              ) : (
                <GridZoom
                  scale={displayScale ?? actualScale}
                  manual={displayScale}
                  onChange={setDisplayScale}
                />
              )}
              <button
                className={"mode-switch " + (annotate ? "on" : "")}
                role="switch"
                aria-checked={annotate}
                aria-label="注釈モード"
                title={
                  "注釈モードを切り替え（右クリック 2 回" +
                  (config.shortcuts.toggle ? " / " + config.shortcuts.toggle.toUpperCase() : "") +
                  "）"
                }
                onClick={toggleAnnotate}
              >
                <span className="switch-track">
                  <i />
                </span>
                注釈モード
              </button>
            </div>
            {(focus || isResponsiveCanvas) && board.variants.length > 1 && (
              <div className="focus-chooser">
                <label>
                  表示中の候補{" "}
                  <select value={current.id} onChange={(e) => activate(e.target.value)}>
                    {board.variants.map((v, i) => (
                      <option key={v.id} value={v.id}>
                        {letter(i)} · {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {isResponsiveCanvas && (
              <div className="responsive-device-bar" aria-label="このワークスペースの表示端末">
                <span className="responsive-device-label">表示端末</span>
                <div className="responsive-device-chips" role="group" aria-label="端末を選択">
                  {catalogDevices.map((device) => {
                    const on = activeResponsiveIds.includes(device.id);
                    return (
                      <button
                        key={device.id}
                        type="button"
                        className={"responsive-device-chip" + (on ? " on" : "")}
                        aria-pressed={on}
                        data-device-chip={device.id}
                        onClick={() => toggleResponsiveDevice(device.id)}
                      >
                        <strong>{device.name}</strong>
                        <span>
                          {device.size.width}×{device.size.height}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="responsive-device-actions">
                  {differsFromDefault && (
                    <>
                      <button
                        type="button"
                        className="responsive-device-action"
                        title="この選択を他のワークスペースの初期表示にも使う"
                        onClick={saveAsDefaultDevices}
                      >
                        <Save size={12} />
                        標準として保存
                      </button>
                      <button
                        type="button"
                        className="responsive-device-action"
                        title="標準の端末セットに戻す"
                        onClick={resetBoardDevices}
                      >
                        <RotateCcw size={12} />
                        標準に戻す
                      </button>
                    </>
                  )}
                  {savedDefaultMsg && !differsFromDefault && (
                    <span className="responsive-saved-msg" role="status">
                      標準に保存しました
                    </span>
                  )}
                </div>
              </div>
            )}
            {isResponsiveCanvas && (
              <ResponsiveCanvas
                devices={activeResponsiveDevices}
                hand={hand}
                navHost={canvasNavHost}
                onToggleHand={() => {
                  setMarkId(null);
                  setTool("select");
                  setHand((h) => !h);
                }}
                onBackground={() => {
                  setMarkId(null);
                  setTool("select");
                }}
              >
                {(device) => (
                  <Preview
                    variant={{
                      ...current,
                      name: device.label,
                      // Only reuse a snapshot when its recorded dimensions match this device;
                      // otherwise render the live URL at this device's viewport so PC/Tablet/Mobile differ accurately.
                      snapshot:
                        current.snapshot && sameSize(current.snapshot, device.size)
                          ? current.snapshot
                          : undefined,
                    }}
                    size={device.size}
                    letter={device.badge}
                    selectedCard={resolvedActiveDevice === device.id}
                    focus={false}
                    preferred={board.preferred === current.id}
                    annotate={
                      annotate ||
                      (anchoredMark?.variant === current.id &&
                        matchesOwnedDevice(
                          anchoredMark,
                          device,
                          activeResponsiveDevices,
                          config.viewport,
                        ))
                    }
                    marks={visibleMarks
                      .filter(
                        (m) =>
                          m.variant === current.id &&
                          matchesOwnedDevice(m, device, activeResponsiveDevices, config.viewport) &&
                          m.id !== anchoredMark?.id,
                      )
                      .concat(
                        anchoredMark?.variant === current.id &&
                          matchesOwnedDevice(
                            anchoredMark,
                            device,
                            activeResponsiveDevices,
                            config.viewport,
                          )
                          ? [anchoredMark]
                          : [],
                      )}
                    tool={
                      adding
                        ? anchoredMark?.variant === current.id &&
                          matchesOwnedDevice(
                            anchoredMark,
                            device,
                            activeResponsiveDevices,
                            config.viewport,
                          )
                          ? adding
                          : "select"
                        : tool
                    }
                    color={color}
                    view={responsiveViews[device.id] ?? emptyView}
                    selected={
                      anchoredMark
                        ? anchoredMark.kind === "rectangle" || anchoredMark.kind === "ellipse"
                          ? anchoredMark.id
                          : null
                        : markId
                    }
                    editingMarkId={
                      anchoredMark?.variant === current.id &&
                      matchesOwnedDevice(
                        anchoredMark,
                        device,
                        activeResponsiveDevices,
                        config.viewport,
                      )
                        ? anchoredMark.id
                        : null
                    }
                    inspect={
                      inspectMode &&
                      !anchoredMark &&
                      inspectCapByDevice[device.id]?.state === "ready"
                    }
                    measurement={
                      measure?.id === current.id && measure.deviceId === device.id
                        ? measure.value
                        : null
                    }
                    measurementView={
                      measure?.id === current.id && measure.deviceId === device.id
                        ? measure.view
                        : undefined
                    }
                    toggleKey={config.shortcuts.toggle}
                    diagnostics={snapshotDiagnostics[current.id]?.filter((d) =>
                      d.deviceId
                        ? d.deviceId === device.id
                        : d.viewport
                          ? sameSize(d.viewport, device.size)
                          : false,
                    )}
                    diagnosticsMode={
                      tab === "diagnostics" && inspector && !anchoredMark && !inspectMode
                    }
                    selectedDiagnosticKeys={selectedDiagnosticKeysFor(current.id)}
                    hoveredDiagnosticKey={hoveredDiagKey}
                    snapshotting={snapshottingId === current.id}
                    onInspectCapability={(cap) => updateDeviceInspectCap(device.id, cap)}
                    onSnapshot={() =>
                      void snapshotVariant(current, device.size, responsiveViews[device.id])
                    }
                    onRevertLive={() => revertVariantToLive(current)}
                    onRunDiagnostics={() =>
                      void runDiagnostics(
                        { ...current, name: device.label },
                        device.size,
                        responsiveViews[device.id],
                        device.id,
                      )
                    }
                    onOpenDiagnostics={() => {
                      setTab("diagnostics");
                      setInspector(true);
                    }}
                    onAnnotateDiagnostic={(d) => annotateDiagnostic(current.id, d)}
                    onToggleDiagnosticSelect={(d) => toggleDiagnosticSelect(current.id, d)}
                    onHoverDiagnostic={setHoveredDiagKey}
                    onToggle={toggleAnnotate}
                    onSelect={setMarkId}
                    onDisarm={disarm}
                    onInspect={(p) => {
                      setActiveDevice(device.id);
                      void inspect(
                        current.id,
                        p,
                        responsiveFrames.current.get(device.id),
                        device.size,
                        device.id,
                      );
                    }}
                    onCreate={(kind, a, b) => {
                      setActiveDevice(device.id);
                      create(
                        current.id,
                        kind,
                        a,
                        b,
                        undefined,
                        device.size,
                        responsiveFrames.current.get(device.id),
                        responsiveViews[device.id],
                        device.id,
                      );
                    }}
                    onConnect={(fromPart, tip, toPart, box, boxKind) =>
                      connectMark(
                        current.id,
                        fromPart,
                        tip,
                        toPart,
                        box,
                        boxKind,
                        undefined,
                        device.size,
                        responsiveViews[device.id],
                      )
                    }
                    onPendingConnectChange={setPendingConnect}
                    onInteractingChange={setEditingInteracting}
                    onEditMark={(mark) =>
                      setModal({
                        type: "mark",
                        mark,
                        openedMark: mark,
                        existing: true,
                        adding: shapeKinds.find((k) => k === mark.kind),
                      })
                    }
                    onGeometry={updateGeometry}
                    onActivate={() => setActiveDevice(device.id)}
                    onFocus={() => {
                      setViewport(device.size.width, device.size.height);
                      showView("single");
                    }}
                    onEdit={() => setModal({ type: "variant", variant: current })}
                    onPrefer={() => prefer(current.id)}
                    onView={(nextView) =>
                      setResponsiveViews((old) => {
                        const prev = old[device.id];
                        if (
                          prev?.href === nextView.href &&
                          prev.scroll.x === nextView.scroll.x &&
                          prev.scroll.y === nextView.scroll.y
                        ) {
                          return old;
                        }
                        if (prev && prev.href !== nextView.href) {
                          setMeasure((cur) => (cur?.deviceId === device.id ? null : cur));
                        }
                        return { ...old, [device.id]: nextView };
                      })
                    }
                    onFrame={(el) => {
                      if (el) responsiveFrames.current.set(device.id, el);
                      else responsiveFrames.current.delete(device.id);
                    }}
                  />
                )}
              </ResponsiveCanvas>
            )}
            <BoardStage
              parked={isResponsiveCanvas}
              displayScale={displayScale}
              onScale={setActualScale}
              view={normalizedView}
              navHost={isResponsiveCanvas ? null : canvasNavHost}
              size={config.viewport}
              variants={board.variants}
              positions={
                board.canvasPositions ??
                initialPositions ??
                (flowLayout ? flowPositions(board.variants, config.viewport) : undefined)
              }
              flowEdges={showFlowLines ? flowEdges : []}
              ink={{
                enabled: !isResponsiveCanvas && ((annotate && tab === "notes") || !!editingCanvas),
                tool: adding ? (editingCanvas ? adding : "select") : tool,
                color,
                selected: editingCanvas
                  ? editingCanvas.kind === "rectangle" || editingCanvas.kind === "ellipse"
                    ? editingCanvas.id
                    : null
                  : markId,
                marks: isResponsiveCanvas
                  ? []
                  : visibleMarks
                      .filter((m) => m.surface === "canvas" && m.id !== editingCanvas?.id)
                      .concat(editingCanvas ? [editingCanvas] : []),
                editing: isResponsiveCanvas ? null : editingCanvas,
                nextNumber: Math.max(0, ...board.marks.map((m) => m.num)) + 1,
                onCreate: (kind, a, b) => create(null, kind, a, b, "canvas"),
                onConnect: (fromPart, tip, toPart, box, boxKind) =>
                  connectMark(null, fromPart, tip, toPart, box, boxKind, "canvas"),
                onPendingConnectChange: setPendingConnect,
                onInteractingChange: setEditingInteracting,
                onDisarm: () => (modal?.type === "mark" ? undefined : choose("select")),
                onSelect: setMarkId,
                onGeometry: updateGeometry,
                onEditMark: editMark,
              }}
              selected={current.id}
              hand={hand}
              onToggleHand={() => {
                setMarkId(null);
                setTool("select");
                setHand((h) => !h);
              }}
              onSelect={activate}
              onBackground={() => {
                setMarkId(null);
                setTool("select");
              }}
              onPlace={(id, at) => {
                const live = rawBoardRef.current;
                const prevPos = live.canvasPositions?.[id] ?? null;
                const basePositions =
                  live.canvasPositions ??
                  initialPositions ??
                  (flowLayout ? flowPositions(live.variants, config.viewport) : {});
                dispatch(
                  { type: "setCanvasPosition", id, at, basePositions },
                  { type: "setCanvasPosition", id, at: prevPos },
                );
              }}
            >
              {(v, i) => (
                <Preview
                  variant={v}
                  size={config.viewport}
                  letter={letter(i)}
                  selectedCard={current.id === v.id}
                  focus={focus}
                  preferred={board.preferred === v.id}
                  annotate={!isResponsiveCanvas && (annotate || anchoredMark?.variant === v.id)}
                  marks={
                    isResponsiveCanvas
                      ? []
                      : visibleMarks
                          .filter((m) => m.variant === v.id && m.id !== anchoredMark?.id)
                          .concat(anchoredMark?.variant === v.id ? [anchoredMark] : [])
                  }
                  tool={adding ? (anchoredMark?.variant === v.id ? adding : "select") : tool}
                  color={color}
                  view={views[v.id] ?? emptyView}
                  selected={
                    anchoredMark
                      ? anchoredMark.kind === "rectangle" || anchoredMark.kind === "ellipse"
                        ? anchoredMark.id
                        : null
                      : markId
                  }
                  editingMarkId={anchoredMark?.variant === v.id ? anchoredMark.id : null}
                  inspect={
                    !isResponsiveCanvas &&
                    inspectMode &&
                    !anchoredMark &&
                    inspectCapByVariant[v.id]?.state === "ready"
                  }
                  measurement={
                    !isResponsiveCanvas && measure?.id === v.id && !measure.deviceId
                      ? measure.value
                      : null
                  }
                  measurementView={
                    !isResponsiveCanvas && measure?.id === v.id && !measure.deviceId
                      ? measure.view
                      : undefined
                  }
                  toggleKey={config.shortcuts.toggle}
                  diagnostics={snapshotDiagnostics[v.id]}
                  diagnosticsMode={
                    !isResponsiveCanvas &&
                    tab === "diagnostics" &&
                    inspector &&
                    !anchoredMark &&
                    !inspectMode &&
                    v.id === current.id
                  }
                  selectedDiagnosticKeys={selectedDiagnosticKeysFor(v.id)}
                  hoveredDiagnosticKey={v.id === current.id ? hoveredDiagKey : null}
                  snapshotting={snapshottingId === v.id}
                  onInspectCapability={(cap) => updateVariantInspectCap(v.id, cap)}
                  onSnapshot={() => void snapshotVariant(v)}
                  onRevertLive={() => revertVariantToLive(v)}
                  onRunDiagnostics={() => void runDiagnostics(v)}
                  onOpenDiagnostics={() => {
                    activate(v.id);
                    setTab("diagnostics");
                    setInspector(true);
                  }}
                  onAnnotateDiagnostic={(d) => annotateDiagnostic(v.id, d)}
                  onToggleDiagnosticSelect={(d) => toggleDiagnosticSelect(v.id, d)}
                  onHoverDiagnostic={(key) => {
                    if (v.id === current.id) setHoveredDiagKey(key);
                  }}
                  onToggle={toggleAnnotate}
                  onSelect={setMarkId}
                  onDisarm={disarm}
                  onInspect={(p) => void inspect(v.id, p)}
                  onCreate={(kind, a, b) => create(v.id, kind, a, b)}
                  onConnect={(fromPart, tip, toPart, box, boxKind) =>
                    connectMark(v.id, fromPart, tip, toPart, box, boxKind)
                  }
                  onPendingConnectChange={setPendingConnect}
                  onInteractingChange={setEditingInteracting}
                  onEditMark={(mark) =>
                    setModal({
                      type: "mark",
                      mark,
                      openedMark: mark,
                      existing: true,
                      adding: shapeKinds.find((k) => k === mark.kind),
                    })
                  }
                  onGeometry={updateGeometry}
                  onActivate={() => activate(v.id)}
                  onFocus={() => {
                    activate(v.id);
                    showView(focus ? "canvas" : "single");
                  }}
                  onEdit={() => setModal({ type: "variant", variant: v })}
                  onPrefer={() => prefer(v.id)}
                  onView={(view) => viewChange(v.id, view)}
                  onReady={(el) => {
                    setFlowScanTick((n) => n + 1);
                    let recommended = 0;
                    try {
                      recommended = Number(
                        el.contentDocument
                          ?.querySelector('meta[name="scope:viewport-width"]')
                          ?.getAttribute("content"),
                      );
                    } catch {
                      /* A cross-origin target uses the configured width. */
                    }
                    if (!Number.isInteger(recommended) || recommended < 240 || recommended > 8192)
                      recommended = 0;
                    setRecommendations((prev) =>
                      prev[v.id]?.width === recommended && prev[v.id]?.url === v.url
                        ? prev
                        : { ...prev, [v.id]: { url: v.url, width: recommended } },
                    );
                    if (customId && i === 0)
                      void captureWorkspaceCover(customId, el, config.viewport).catch(() => {});
                  }}
                  onFrame={(el) => {
                    if (el) frames.current.set(v.id, el);
                    else frames.current.delete(v.id);
                  }}
                />
              )}
            </BoardStage>
            {layoutNotice && (
              <div className="layout-toast" role="status">
                <span>{layoutNotice.text}</span>
                {layoutNotice.undoable && canUndo && (
                  <button
                    type="button"
                    className="layout-toast-undo"
                    onClick={() => {
                      undo();
                      setLayoutNotice(null);
                    }}
                  >
                    元に戻す
                  </button>
                )}
                <button
                  type="button"
                  className="layout-toast-close"
                  aria-label="通知を閉じる"
                  onClick={() => setLayoutNotice(null)}
                >
                  ×
                </button>
              </div>
            )}
            <DrawingTools
              activeTool={adding ?? (annotate && !hand && !inspectMode ? tool : null)}
              inspectActive={annotate && !hand && inspectMode}
              canInspect={canInspect}
              inspectTitle={inspectTitle}
              onInspectToggle={toggleInspectMode}
              shortcuts={config.shortcuts}
              choose={choose}
              color={color}
              setColor={setColor}
              canUndo={modal?.type === "mark" ? (modal.geometryHistory?.length ?? 0) > 0 : canUndo}
              canRedo={modal?.type === "mark" ? (modal.geometryFuture?.length ?? 0) > 0 : canRedo}
              undo={modal?.type === "mark" ? undoDraftGeometry : undo}
              redo={modal?.type === "mark" ? redoDraftGeometry : redo}
              onDelete={
                annotate && tab === "notes" && !inspectMode && selectedMark
                  ? () => deleteMark(selectedMark.id)
                  : undefined
              }
            />
          </section>
        </main>
        {inspector && (
          <Inspector
            guide={renderGuide?.(current)}
            board={board}
            view={feedbackView}
            onView={filterFeedback}
            current={current}
            tab={tab}
            markId={markId}
            activeMeasure={activeMeasure}
            layoutError={layoutError}
            inspectMode={inspectMode}
            inspectCapability={activeInspectCap}
            diagnostics={snapshotDiagnostics[current.id] ?? []}
            selectedDiagnosticKeys={selectedDiagnosticKeysFor(current.id)}
            hoveredDiagnosticKey={hoveredDiagKey}
            diagnosing={diagnosingId === current.id}
            verifyingId={verifyingId}
            prefer={prefer}
            onClose={() => setInspector(false)}
            onNotes={() => setTab("notes")}
            onDiagnostics={() => {
              setTab("diagnostics");
              setInspector(true);
            }}
            onClearMeasure={() => {
              measureToken.current++;
              setMeasure(null);
              setLayoutError("");
            }}
            onSnapshotVariant={() => void snapshotVariant(current)}
            onEditVariant={() => setModal({ type: "variant", variant: current })}
            onRunDiagnostics={() => void runDiagnostics(current)}
            onEdit={editMark}
            onAnnotate={annotateElement}
            onAnnotateDiagnostic={(d) => annotateDiagnostic(current.id, d)}
            onToggleDiagnosticSelect={(d) => toggleDiagnosticSelect(current.id, d)}
            onSelectDiagnostics={(keys) => setDiagnosticSelection(current.id, keys)}
            onHoverDiagnostic={setHoveredDiagKey}
            onCopyDiagnosticsPrompt={(items) => void copyDiagnosticsPrompt(current, items)}
            onExportDiagnosticsPrompt={(items) => exportDiagnosticsPrompt(current.id, items)}
            onVerify={(m) => void verifyMark(m)}
            onCompare={(m) => setModal({ type: "kanban", compareMarkId: m.id })}
            onExportTest={(m) => downloadRegressionSpec(board, m, config.viewport)}
            onDelete={deleteMark}
            onResolve={(mark) => setModal({ type: "resolution", mark })}
            onKanban={() => setModal({ type: "kanban" })}
            responsive={isResponsiveCanvas}
            responsiveDevices={catalogDevices}
            activeDeviceIds={activeResponsiveIds}
          />
        )}
      </div>
      <footer className="statusbar">
        <span>
          <CloudUpload size={14} />
          {saved ? "ローカルに保存済み" : "ブラウザに保存できません"}
        </span>
        <span className="footer-count">
          <i />
          {board.variants.length} 候補
          <i />
          {visibleMarks.length} 注釈
          {pwJob && (pwJob.state === "Queued" || pwJob.state === "Running") && (
            <>
              <i />
              <span className="pw-status-pill">
                {pwJob.kind === "Verify"
                  ? "After 検証中…"
                  : pwJob.kind === "Snapshot"
                    ? "スナップショット生成中…"
                    : "実ブラウザ処理中…"}
              </span>
            </>
          )}
        </span>
        <button onClick={() => setModal({ type: "keys" })}>
          <Keyboard size={14} />
          ショートカット <kbd>?</kbd>
        </button>
      </footer>
      {selfReview && (annotate || (anchoredMark && isOuterMark(anchoredMark))) && (
        <WorkspaceRectangles
          armed={outerDrawing || outerAdding}
          kind={outerAdding && adding ? adding : undefined}
          outerOnly={outerAdding}
          marks={visibleMarks
            .filter((m) => isOuterMark(m) && m.id !== anchoredMark?.id)
            .concat(anchoredMark && isOuterMark(anchoredMark) ? [anchoredMark] : [])}
          selected={anchoredMark && isOuterMark(anchoredMark) ? anchoredMark.id : markId}
          color={color}
          nextNumber={Math.max(0, ...board.marks.map((m) => m.num)) + 1}
          onDraw={(id, a, b) => create(id, adding ?? "rectangle", a, b)}
          onDisarm={() => (modal?.type === "mark" ? undefined : choose("select"))}
          onSelect={setMarkId}
          onEdit={(mark) =>
            setModal({
              type: "mark",
              mark,
              openedMark: mark,
              existing: true,
              adding: shapeKinds.find((k) => k === mark.kind),
            })
          }
          onGeometry={updateGeometry}
        />
      )}
      {modal?.type === "viewport" && (
        <ViewportForm
          size={config.viewport}
          onSave={(s) => {
            setViewport(s.width, s.height);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "keys" && (
        <Dialog title="キーボードショートカット" onClose={() => setModal(null)}>
          <div className="shortcut-list">
            {Object.entries(config.shortcuts)
              .filter(([action]) => action !== "text")
              .map(([action, key]) => (
                <div key={action}>
                  <span>
                    {action === "toggle"
                      ? "注釈モードを切り替え"
                      : action === "inspect"
                        ? "レイアウト解析"
                        : names[action as Tool]}
                  </span>
                  <kbd>{key?.toUpperCase() || "未設定"}</kbd>
                </div>
              ))}
            <div>
              <span>元に戻す / やり直す</span>
              <kbd>Ctrl / ⌘ + (Shift) Z</kbd>
            </div>
            <div>
              <span>注釈モードを切り替え（マウス）</span>
              <kbd>右クリック × 2</kbd>
            </div>
            <div>
              <span>選択した注釈を削除</span>
              <kbd>Delete / Backspace</kbd>
            </div>
          </div>
          <p className="help">public/scope.config.json の shortcuts で変更できます。</p>
        </Dialog>
      )}
      {modal?.type === "mark" && (
        <AnchoredMarkEditor
          key={modal.mark.id}
          mode={rectangleMode}
          size={modal.mark.viewport ?? config.viewport}
          onColor={(color: string) =>
            setModal((old) =>
              old?.type === "mark" ? { ...old, mark: { ...old.mark, color } } : old,
            )
          }
          mark={modal.mark}
          existing={modal.existing}
          drawKind={modal.adding ?? null}
          pendingConnect={pendingConnect}
          suppressed={editingInteracting || pendingConnect}
          onDrawKindChange={(kind) => {
            setHand(false);
            setModal((old) => (old?.type === "mark" ? { ...old, adding: kind ?? undefined } : old));
          }}
          onClose={() => {
            setPendingConnect(false);
            setEditingInteracting(false);
            setModal(null);
          }}
          onRemoveShape={(index, nextBody, prevBody) =>
            setModal((old) =>
              old?.type === "mark"
                ? editDraftGeometry(
                    old,
                    {
                      ...old.mark,
                      extra: removeMarkShape(old.mark, index),
                      ...(nextBody !== undefined ? { body: nextBody } : {}),
                    },
                    prevBody,
                  )
                : old,
            )
          }
          onSave={(m) => {
            const old = rawBoardRef.current.marks.find((note) => note.id === m.id);
            if (old) {
              const baseline = modal.openedMark ?? old;
              const extra = m.extra?.length ? m.extra : undefined;
              const baseExtra = baseline.extra?.length ? baseline.extra : undefined;
              const bodyChanged = m.body !== baseline.body;
              const colorChanged = m.color !== baseline.color;
              const startChanged = JSON.stringify(m.start) !== JSON.stringify(baseline.start);
              const endChanged = JSON.stringify(m.end) !== JSON.stringify(baseline.end);
              const extraChanged = JSON.stringify(extra ?? []) !== JSON.stringify(baseExtra ?? []);
              const targetChanged =
                JSON.stringify(m.target ?? null) !== JSON.stringify(baseline.target ?? null);
              if (
                bodyChanged ||
                colorChanged ||
                startChanged ||
                endChanged ||
                extraChanged ||
                targetChanged
              ) {
                const patch: MarkPatch = {};
                const inverse: MarkPatch = {};
                if (bodyChanged) {
                  patch.body = m.body;
                  inverse.body = old.body;
                }
                if (colorChanged) {
                  patch.color = m.color;
                  inverse.color = old.color;
                }
                if (startChanged) {
                  patch.start = m.start;
                  inverse.start = old.start;
                }
                if (endChanged) {
                  patch.end = m.end;
                  inverse.end = old.end;
                }
                if (extraChanged) {
                  const baseList = baseExtra ?? [];
                  const curList = extra ?? [];
                  const allHaveIds = baseList.every((s) => !!s.id) && curList.every((s) => !!s.id);
                  if (allHaveIds) {
                    const baseById = new Map(baseList.map((s) => [s.id!, s]));
                    const curById = new Map(curList.map((s) => [s.id!, s]));
                    const oldById = new Map(
                      (old.extra ?? []).filter((s) => s.id).map((s) => [s.id!, s]),
                    );
                    const removedIds = baseList
                      .filter((s) => !curById.has(s.id!))
                      .map((s) => s.id!);
                    const added = curList.filter((s) => !baseById.has(s.id!));
                    const updated = curList.filter(
                      (s) =>
                        baseById.has(s.id!) &&
                        JSON.stringify(s) !== JSON.stringify(baseById.get(s.id!)),
                    );
                    patch.extraDiff = { removedIds, updated, added };
                    inverse.extraDiff = {
                      removedIds: added.map((s) => s.id!),
                      updated: updated
                        .map((s) => oldById.get(s.id!))
                        .filter((s): s is Shape => !!s),
                      added: removedIds
                        .map((rid) => oldById.get(rid))
                        .filter((s): s is Shape => !!s),
                    };
                  } else {
                    // Send explicit empty array so JSON serialization over WS clears the server's `extra`.
                    patch.extra = extra ?? [];
                    inverse.extra = old.extra ?? [];
                  }
                }
                if (targetChanged) {
                  patch.target = m.target ?? null;
                  inverse.target = old.target ?? null;
                }
                if (statusOf(old) === "sent") {
                  patch.status = "todo";
                  inverse.status = old.status;
                }
                dispatch(
                  { type: "updateMark", id: m.id, patch },
                  { type: "updateMark", id: m.id, patch: inverse },
                );
              }
            } else if (
              !modal.existing &&
              (m.variant === null || rawBoardRef.current.variants.some((v) => v.id === m.variant))
            ) {
              dispatch({ type: "addMark", mark: m }, { type: "deleteMark", id: m.id });
            }
            if (!modal.existing && !inFeedbackView(m, feedbackView)) setFeedbackView("open");
            setMarkId(m.id);
            setTab("notes");
            setModal(null);
          }}
          onDelete={() => {
            deleteMark(modal.mark.id);
            setModal(null);
          }}
        />
      )}
      {modal?.type === "variant" && (
        <VariantForm
          variant={modal.variant}
          initialMode={modal.playwright ? "playwright" : modal.bulk ? "bulk" : "single"}
          defaultBaseUrl={originOf(current.url)}
          defaultViewport={config.viewport}
          onClose={() => setModal(null)}
          onSave={updateVariant}
          onSaveMany={addManyVariants}
          onDiscoverLinks={() => discoverFramePaths(frames.current.get(current.id), current.url)}
          onRemove={
            modal.variant && board.variants.length > 1
              ? () => {
                  const id = modal.variant!.id;
                  const removedIndex = rawBoardRef.current.variants.findIndex(
                    (item) => item.id === id,
                  );
                  const removed =
                    removedIndex >= 0 ? rawBoardRef.current.variants[removedIndex] : undefined;
                  const removedMarks = rawBoardRef.current.marks.filter((m) => m.variant === id);
                  const wasPreferred = rawBoardRef.current.preferred === id;
                  dispatch(
                    { type: "removeVariant", id },
                    removed
                      ? {
                          type: "upsertVariant",
                          variant: removed,
                          insertIndex: removedIndex,
                          restorePreferred: wasPreferred,
                          restoreMarks: removedMarks,
                        }
                      : undefined,
                  );
                  setModal(null);
                }
              : undefined
          }
        />
      )}
      {modal?.type === "kanban" && (
        <Kanban
          board={board}
          verifyingId={verifyingId}
          initialCompareMarkId={modal.compareMarkId ?? null}
          onClose={() => setModal(null)}
          onMove={moveFeedback}
          onResolution={(mark) => setModal({ type: "resolution", mark, fromKanban: true })}
          onVerify={(m) => void verifyMark(m)}
          onExportTest={(m) => downloadRegressionSpec(board, m, config.viewport)}
        />
      )}
      {modal?.type === "resolution" && (
        <ResolutionForm
          mark={modal.mark}
          onClose={() => setModal(modal.fromKanban ? { type: "kanban" } : null)}
          onSave={(body) => {
            const at = new Date().toISOString();
            const old = rawBoard.marks.find((m) => m.id === modal.mark.id);
            dispatch(
              {
                type: "updateMark",
                id: modal.mark.id,
                patch: { status: "done", resolution: { body, at } },
              },
              old
                ? {
                    type: "updateMark",
                    id: old.id,
                    patch: { status: old.status, resolution: old.resolution },
                  }
                : undefined,
            );
            setModal(modal.fromKanban ? { type: "kanban" } : null);
          }}
        />
      )}
      {modal?.type === "agent" && (
        <AgentDialog
          boardKey={storageKey}
          project={config.project}
          agents={agents}
          boundAgent={boundAgent}
          error={agentError}
          onBind={bindToAgent}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "export" && (
        <ExportForm
          config={config}
          board={board}
          active={current.id}
          frames={frames.current}
          responsive={isResponsiveCanvas}
          responsiveList={activeResponsiveDevices}
          responsiveFrames={responsiveFrames.current}
          boardKey={storageKey}
          agents={agents}
          boundAgent={boundAgent}
          diagnosticsByVariant={snapshotDiagnostics}
          diagnosticsOnly={modal.diagnosticsOnly}
          onBindAgent={bindToAgent}
          onOpenAgent={() => setModal({ type: "agent" })}
          onSent={(ids, exportId, fingerprints, sourceStatuses, exportSeq) => {
            if (
              rawBoardRef.current.marks.some(
                (m) =>
                  ids.includes(m.id) &&
                  (!fingerprints ||
                    !(m.id in fingerprints) ||
                    markContentFingerprint(m) === fingerprints[m.id]) &&
                  ((statusOf(m) === "todo" &&
                    (!sourceStatuses ||
                      !(m.id in sourceStatuses) ||
                      sourceStatuses[m.id] === "todo")) ||
                    (exportId &&
                      m.lastExportId !== exportId &&
                      (exportSeq == null || (m.lastExportSeq ?? 0) <= exportSeq))),
              )
            )
              dispatch({
                type: "setMarksSent",
                ids,
                exportId,
                exportSeq,
                fingerprints,
                sourceStatuses,
              });
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
