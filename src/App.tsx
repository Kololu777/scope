import { verificationDiffLabel } from "../server/verification.mjs";
import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { proportionalHeight } from "./components/board/ViewportPicker";
import { GridZoom } from "./components/board/GridZoom";
import { WorkspaceView, useViewState } from "./components/common/WorkspaceView";
import { useBoardDiagnostics } from "./hooks/useBoardDiagnostics";
import { useBoardHistory } from "./hooks/useBoardHistory";
import { useBoardShortcuts } from "./hooks/useBoardShortcuts";
import { BoardHeader } from "./components/board/BoardHeader";
import {
  BoardModals,
  editDraftGeometry,
  type DraftSnapshot,
  type Modal,
} from "./components/board/BoardModals";
import { BoardStatusBar } from "./components/board/BoardStatusBar";
import { ResponsiveDeviceBar } from "./components/board/ResponsiveDeviceBar";
import { BoardStage, type BoardView } from "./components/board/BoardStage";
import {
  reconcileFeedback,
  watchReleasedFeedback,
  type FeedbackResolution,
} from "./lib/releasedFeedback";
import { storageKeyFor, captureWorkspaceCover } from "./lib/workspaces";
import { WorkspaceRectangles } from "./components/board/WorkspaceRectangles";
import { measure as measureElement, pageView } from "./lib/inspect";
import {
  Focus,
  GitBranch,
  Layers2,
  LayoutGrid,
  MonitorSmartphone,
  Move,
  RotateCcw,
} from "lucide-react";
import { DrawingTools } from "./components/board/DrawingTools";
import { Inspector } from "./components/board/Inspector";
import { autoFlowLayout, detectFlowEdgesAsync, flowPositions, type FlowEdge } from "./lib/routes";
import {
  deviceCatalog,
  resolveActiveDevices,
  resolveDefaultDeviceIds,
  matchesDevice,
  sameSize,
  saveDefaultDevices,
} from "./lib/responsive";
import {
  buildNormalSurfaces,
  buildResponsiveSurfaces,
  diagnosticBelongsToSurface,
  markBelongsToSurface,
  mergeSurfaceDiagnostics,
  resolveSurfaceSnapshot,
  resolveVariantViewport,
  responsiveSurfaceKey,
  type CanvasSurface,
} from "./lib/surface";
import {
  statusOf,
  isOuterMark,
  inFeedbackView,
  orderedFeedback,
  type FeedbackView,
  type WorkStatus,
} from "./lib/model";
import { Preview } from "./components/board/Preview";
import { inspectAt, readView } from "./lib/frame-api";
import {
  inspectSnapshotAt,
  pwCapture,
  pwCreateSnapshot,
  pwDeleteSnapshot,
  pwVerifyExport,
} from "./lib/pwClient";
import { downloadRegressionSpec } from "./lib/testExport";
import { makeDiagnosticsPrompt } from "./lib/export";
import {
  colors,
  emptyView,
  isConnectorShape,
  letter,
  moveKanbanCard,
  shapeKinds,
  syncMarkConnectors,
  toMarkSpace,
} from "./lib/model";
import type {
  Config,
  DiagnosticItem,
  InspectCapability,
  Kind,
  Mark,
  Measure,
  PageView,
  Point,
  Shape,
  Size,
  Tool,
  Variant,
} from "./lib/model";

type AppProps = {
  renderGuide?: (variant: Variant) => import("react").ReactNode;
  config: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
  defaultAnnotate?: boolean;
  flowLayout?: boolean;
  initialPositions?: Record<string, Point>;
};
export function App(props: AppProps) {
  const storageKey = storageKeyFor(props.config, props.selfReview, props.customId);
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
  const {
    byVariant: snapshotDiagnostics,
    byVariantRef: snapshotDiagnosticsRef,
    hoveredKey: hoveredDiagKey,
    busy: { snapshottingId, diagnosingId, verifyingId },
    selectedKeysFor: selectedDiagnosticKeysFor,
    toggleSelect: toggleDiagnosticSelect,
    setSelection: setDiagnosticSelection,
    setHovered: setHoveredDiagKey,
    setVariantDiagnostics,
    setSnapshottingId,
    setDiagnosingId,
    setVerifyingId,
  } = useBoardDiagnostics(rawBoard.variants);
  const rawBoardRef = useRef(rawBoard);
  rawBoardRef.current = rawBoard;
  const [arranging, setArranging] = useState(false);
  const [pendingConnect, setPendingConnect] = useState(false);
  const [editingInteracting, setEditingInteracting] = useState(false);
  const [layoutNotice, setLayoutNotice] = useState<{ text: string; undoable?: boolean } | null>(
    null,
  );
  const [layoutError, setLayoutError] = useState("");
  const [savedDefaultMsg, setSavedDefaultMsg] = useState(false);
  const [flowScanTick, setFlowScanTick] = useState(0);
  const [defaultDeviceTick, setDefaultDeviceTick] = useState(0);
  const [canvasNavHost, setCanvasNavHost] = useState<HTMLDivElement | null>(null);
  const notify = useCallback((text: string, undoable = false) => {
    setLayoutNotice({ text, undoable });
  }, []);
  const resetMarkInteraction = useCallback(() => {
    setPendingConnect(false);
    setEditingInteracting(false);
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
  const [inspectCapBySurface, setInspectCapBySurface] = useState<Record<string, InspectCapability>>(
    {},
  );
  const [view, setView] = useViewState<BoardView>(
      "view",
      defaultView ?? (baseConfig.variants.length === 1 ? "single" : "canvas"),
    ),
    [responsiveCanvas, setResponsiveCanvas] = useViewState("canvas.responsive", false),
    [showFlowLines, setShowFlowLines] = useViewState("canvas.flowLines", true),
    [flowEdges, setFlowEdges] = useState<FlowEdge[]>([]),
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
  const [hand, setHand] = useViewState("hand", false);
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
  const [viewsBySurface, setViewsBySurface] = useState<Record<string, PageView>>({}),
    [activeDevice, setActiveDevice] = useState<string>(catalogDevices[0].id),
    [measure, setMeasure] = useViewState<{
      id: string;
      value: Measure;
      deviceId?: string;
      size?: Size;
      view?: PageView;
      surface?: "live" | "snapshot";
      url?: string;
    } | null>("measure", null);
  const resolvedActiveDevice = activeResponsiveDevices.some((d) => d.id === activeDevice)
    ? activeDevice
    : activeResponsiveDevices[0].id;
  const normalSurfaces = useMemo(
    () => buildNormalSurfaces(board.variants, config.viewport, letter),
    [board.variants, config.viewport],
  );
  const surfaces = useMemo(
    () =>
      isResponsiveCanvas
        ? buildResponsiveSurfaces(current, activeResponsiveDevices)
        : normalSurfaces,
    [isResponsiveCanvas, current, activeResponsiveDevices, normalSurfaces],
  );
  const selectedSurfaceKey = isResponsiveCanvas
    ? responsiveSurfaceKey(current.id, resolvedActiveDevice)
    : current.id;
  const activeSurface = surfaces.find((s) => s.surfaceKey === selectedSurfaceKey) ?? surfaces[0];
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
    dispatch(
      { type: "setResponsiveDevices", responsiveDevices: undefined },
      { type: "setResponsiveDevices", responsiveDevices: rawBoard.responsiveDevices },
    );
    setDefaultDeviceTick((n) => n + 1);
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
      const preferred = inspectCapBySurface[selectedSurfaceKey];
      if (preferred?.state === "ready") return preferred;
      const anyReady = surfaces
        .map((s) => inspectCapBySurface[s.surfaceKey])
        .find((c) => c?.state === "ready");
      return anyReady ?? preferred ?? { state: "loading", source: null };
    }
    return inspectCapBySurface[current.id] ?? { state: "loading", source: null };
  }, [isResponsiveCanvas, inspectCapBySurface, selectedSurfaceKey, surfaces, current.id]);
  const canInspect = !anchoredMark && activeInspectCap.state === "ready";
  // TLA+ NormalizeTool invariant: never stay armed in inspectMode when disabled or inactive.
  useEffect(() => {
    if (inspectMode && (!annotate || Boolean(anchoredMark) || activeInspectCap.state !== "ready")) {
      setInspectMode(false);
    }
  }, [inspectMode, annotate, anchoredMark, activeInspectCap.state]);
  const updateSurfaceInspectCap = useCallback((surfaceKey: string, cap: InspectCapability) => {
    setInspectCapBySurface((prev) =>
      prev[surfaceKey]?.state === cap.state && prev[surfaceKey]?.source === cap.source
        ? prev
        : { ...prev, [surfaceKey]: cap },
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
  const choose = useCallback(
    (t: Tool) => {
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
    },
    [modal?.type, setHand, setModal, setMarkId, setTool, setTab, setAnnotate],
  );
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
  useBoardShortcuts({
    modal,
    setModal,
    shortcuts: config.shortcuts,
    undo,
    redo,
    undoDraftGeometry,
    redoDraftGeometry,
    annotate,
    tab,
    selectedMark,
    deleteMark,
    setHand,
    setInspectMode,
    setTool,
    setMarkId,
    toggleAnnotate,
    toggleInspectMode,
    choose,
  });
  function activate(id: string) {
    if (current.id !== id) {
      measureToken.current++;
      setMeasure(null);
      setLayoutError("");
      setMarkId(null);
    }
    setSelected(id);
  }
  async function inspect(surface: CanvasSurface, p: Point) {
    activate(surface.variantId);
    if (surface.deviceId) setActiveDevice(surface.deviceId);
    const token = ++measureToken.current;
    setMeasure(null);
    setLayoutError("");
    const variant = rawBoardRef.current.variants.find((v) => v.id === surface.variantId);
    if (!variant) return;
    const targetSize = surface.viewport;
    const snap = surface.snapshot;
    const startUrl = variant.url;
    if (snap) {
      const snapView: PageView = {
        href: snap.url || new URL(variant.url, location.href).href,
        scroll: snap.scroll ?? { x: 0, y: 0 },
      };
      try {
        const m = await inspectSnapshotAt(snap, {
          x: p.x * snap.width,
          y: p.y * snap.height,
        });
        const latest = rawBoardRef.current.variants.find((v) => v.id === surface.variantId);
        const latestSnap = latest
          ? resolveSurfaceSnapshot(latest, targetSize, surface.deviceId)
          : undefined;
        if (
          token === measureToken.current &&
          latest &&
          latestSnap?.id === snap.id &&
          latest.url === startUrl
        ) {
          if (m)
            setMeasure({
              id: surface.variantId,
              value: m,
              deviceId: surface.deviceId,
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
    const frame = frames.current.get(surface.surfaceKey);
    if (!frame) return;
    try {
      const [m, liveView] = await Promise.all([
        inspectAt(frame, {
          x: p.x * targetSize.width,
          y: p.y * targetSize.height,
        }),
        readView(frame).catch(
          () =>
            viewsBySurface[surface.surfaceKey] ?? {
              ...emptyView,
              href: new URL(variant.url, location.href).href,
            },
        ),
      ]);
      const latest = rawBoardRef.current.variants.find((v) => v.id === surface.variantId);
      const latestSnap = latest
        ? resolveSurfaceSnapshot(latest, targetSize, surface.deviceId)
        : undefined;
      if (token === measureToken.current && latest && !latestSnap && latest.url === startUrl) {
        if (m)
          setMeasure({
            id: surface.variantId,
            value: m,
            deviceId: surface.deviceId,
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
    surface: CanvasSurface | null,
    kind: Kind,
    a: Point,
    b: Point,
    canvasSurface?: "canvas",
  ) {
    if (adding && anchoredMark) {
      const shape = shapeKinds.find((k) => k === kind);
      const sameSurface =
        canvasSurface === "canvas"
          ? anchoredMark.surface === "canvas"
          : surface
            ? markBelongsToSurface(anchoredMark, surface, activeResponsiveDevices, config.viewport)
            : anchoredMark.surface !== "canvas" && anchoredMark.variant === null;
      if (!shape || !sameSurface) return;
      let start = a,
        end = b;
      if (canvasSurface !== "canvas") {
        // Preview overlays report the current view. Extra figures share the first figure's units.
        const size = surface
          ? surface.viewport
          : { width: window.innerWidth, height: window.innerHeight };
        const shown = surface
          ? (viewsBySurface[surface.surfaceKey] ?? emptyView)
          : pageView(window);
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
    if (surface) {
      activate(surface.variantId);
      if (surface.deviceId) setActiveDevice(surface.deviceId);
    }
    setTool("select");
    setMarkId(null);
    const mark: Mark = {
      id: crypto.randomUUID(),
      num: Math.max(0, ...board.marks.map((m) => m.num)) + 1,
      variant: surface ? surface.variantId : null,
      viewport: surface ? surface.viewport : undefined,
      deviceId: surface?.deviceId,
      surface: canvasSurface,
      kind,
      start: a,
      end: b,
      color,
      body: "",
      view:
        canvasSurface === "canvas"
          ? undefined
          : !surface
            ? pageView(window)
            : (viewsBySurface[surface.surfaceKey] ?? {
                ...emptyView,
                href: new URL(surface.variant.url, location.href).href,
              }),
    };
    if (isOuterMark(mark)) {
      mark.viewport = { width: window.innerWidth, height: window.innerHeight };
      mark.target =
        measureElement(window, { x: a.x * mark.viewport.width, y: a.y * mark.viewport.height }) ??
        undefined;
    }
    const initialDrawKind = shapeKinds.find((k) => k === kind);
    setModal({ type: "mark", mark, existing: false, adding: initialDrawKind });
    if (!surface) return;
    if (surface.snapshot) {
      void inspectSnapshotAt(surface.snapshot, {
        x: a.x * surface.snapshot.width,
        y: a.y * surface.snapshot.height,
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
    const frame = frames.current.get(surface.surfaceKey);
    if (!frame) return;
    // Reading DOM context is optional. Annotation works while a bridge is absent.
    void Promise.allSettled([
      inspectAt(frame, { x: a.x * surface.viewport.width, y: a.y * surface.viewport.height }),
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
    surface: CanvasSurface | null,
    fromPart: number,
    tip: Point,
    toPart: number | null,
    box?: { start: Point; end: Point },
    boxKind: "rectangle" | "ellipse" = "rectangle",
    canvasSurface?: "canvas",
  ) {
    if (!anchoredMark) return;
    const sameSurface =
      canvasSurface === "canvas"
        ? anchoredMark.surface === "canvas"
        : surface
          ? markBelongsToSurface(anchoredMark, surface, activeResponsiveDevices, config.viewport)
          : anchoredMark.surface !== "canvas" && anchoredMark.variant === null;
    if (!sameSurface) return;
    const toSpace = (pt: Point) => {
      if (canvasSurface === "canvas") return pt;
      const size = surface
        ? surface.viewport
        : { width: window.innerWidth, height: window.innerHeight };
      const shown = surface ? (viewsBySurface[surface.surfaceKey] ?? emptyView) : pageView(window);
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
    if (!variant) return;
    const vp = mark.viewport ?? resolveVariantViewport(variant, config.viewport);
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
    const snap = resolveSurfaceSnapshot(variant, vp, mark.deviceId);
    if (snap && sameSize(snap, vp)) {
      void inspectSnapshotAt(snap, px)
        .then(applyResolved)
        .catch(() => {});
      return;
    }
    const responsiveFrame = mark.deviceId
      ? (frames.current.get(responsiveSurfaceKey(mark.variant, mark.deviceId)) ??
        responsiveFrames.current.get(mark.deviceId))
      : undefined;
    const normalViewport = resolveVariantViewport(variant, config.viewport);
    const normalFrame = sameSize(normalViewport, vp) ? frames.current.get(mark.variant) : undefined;
    const frame = responsiveFrame ?? normalFrame;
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
    if (mark.variant !== null) {
      activate(mark.variant);
      const targetVariant = board.variants.find((v) => v.id === mark.variant);
      const normalViewport = targetVariant
        ? resolveVariantViewport(targetVariant, config.viewport)
        : config.viewport;
      const needsResponsiveSwitch =
        !isResponsiveCanvas &&
        Boolean(mark.deviceId) &&
        Boolean(mark.viewport) &&
        !sameSize(mark.viewport, normalViewport);
      if (needsResponsiveSwitch) {
        setResponsiveCanvas(true);
        showView("canvas");
      }
      if (isResponsiveCanvas || needsResponsiveSwitch) {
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
  const viewChange = (surface: CanvasSurface, v: PageView) =>
    setViewsBySurface((old) => {
      const prev = old[surface.surfaceKey];
      if (prev?.href === v.href && prev.scroll.x === v.scroll.x && prev.scroll.y === v.scroll.y) {
        return old;
      }
      if (prev && prev.href !== v.href) {
        setMeasure((cur) =>
          cur?.id === surface.variantId && (cur.deviceId ?? undefined) === surface.deviceId
            ? null
            : cur,
        );
      }
      return { ...old, [surface.surfaceKey]: v };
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
        setVariantDiagnostics(v.id, null);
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
      resolveVariantViewport(current, config.viewport);
    const deviceId = measuredDeviceId ?? measuredDevice?.id;
    const targetSurfaceKey = deviceId ? responsiveSurfaceKey(current.id, deviceId) : current.id;
    const targetView = (ownsMeasure ? measure.view : undefined) ??
      viewsBySurface[targetSurfaceKey] ?? {
        ...emptyView,
        href: new URL(current.url, location.href).href,
      };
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
  async function snapshotVariant(surface: CanvasSurface) {
    if (snapshottingId) return;
    setSnapshottingId(surface.surfaceKey);
    const v = surface.variant;
    const currentSnap = surface.snapshot;
    try {
      const liveView = viewsBySurface[surface.surfaceKey];
      const savedSteps = currentSnap?.steps?.length
        ? currentSnap.steps
        : v.snapshot?.steps?.length
          ? v.snapshot.steps
          : undefined;
      const targetUrl =
        (savedSteps ? currentSnap?.startUrl || v.snapshot?.startUrl || v.url : undefined) ||
        liveView?.href ||
        currentSnap?.url ||
        v.url;
      const resolved = new URL(targetUrl, location.href).href;
      const targetViewport = surface.viewport;
      const targetColorScheme =
        v.colorScheme ?? currentSnap?.colorScheme ?? v.snapshot?.colorScheme;
      const res = await pwCreateSnapshot({
        url: resolved,
        viewport: targetViewport,
        scroll: liveView?.scroll ?? currentSnap?.scroll,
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
      setMeasure((cur) =>
        cur?.id === v.id && (cur.deviceId ?? undefined) === surface.deviceId ? null : cur,
      );
      const nextVariant: Variant = surface.deviceId
        ? {
            ...prev,
            colorScheme: targetColorScheme,
            deviceSnapshots: {
              ...prev.deviceSnapshots,
              [surface.deviceId]: res.meta,
            },
          }
        : {
            ...prev,
            colorScheme: targetColorScheme,
            snapshot: res.meta,
          };
      dispatch(
        {
          type: "upsertVariant",
          updateOnly: true,
          variant: nextVariant,
        },
        { type: "upsertVariant", updateOnly: true, variant: prev },
      );
      const snapView: PageView = {
        href: res.meta.url || resolved,
        scroll: res.meta.scroll ?? { x: 0, y: 0 },
      };
      const tagged = res.diagnostics.map((d) => ({
        ...d,
        deviceId: surface.deviceId,
        viewport: { width: res.meta.width, height: res.meta.height },
        view: snapView,
        variantId: v.id,
      }));
      setVariantDiagnostics(
        v.id,
        mergeSurfaceDiagnostics(
          snapshotDiagnosticsRef.current[v.id] ?? [],
          tagged,
          surface.deviceId,
        ),
      );
      notify(
        `静止画＋DOM マップを更新しました${res.diagnostics.length ? `（診断 ${res.diagnostics.length} 件）` : ""}`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "スナップショット撮影に失敗しました");
    } finally {
      setSnapshottingId(null);
    }
  }
  function revertVariantToLive(surface: CanvasSurface) {
    if (!surface.snapshot) return;
    const prev = rawBoardRef.current.variants.find((item) => item.id === surface.variantId);
    if (!prev) return;
    measureToken.current++;
    setMeasure((cur) =>
      cur?.id === surface.variantId && (cur.deviceId ?? undefined) === surface.deviceId
        ? null
        : cur,
    );
    const next: Variant = { ...prev };
    if (surface.deviceId) {
      if (prev.deviceSnapshots?.[surface.deviceId]) {
        const nextDevices = { ...prev.deviceSnapshots };
        delete nextDevices[surface.deviceId];
        next.deviceSnapshots = Object.keys(nextDevices).length ? nextDevices : undefined;
      }
      if (prev.snapshot && sameSize(prev.snapshot, surface.viewport)) {
        delete next.snapshot;
      }
    } else {
      delete next.snapshot;
    }
    dispatch(
      { type: "upsertVariant", updateOnly: true, variant: next },
      { type: "upsertVariant", updateOnly: true, variant: prev },
    );
    notify("ライブ表示に戻しました");
  }
  async function runDiagnostics(surface: CanvasSurface) {
    if (diagnosingId) return;
    const v = surface.variant;
    activate(v.id);
    if (surface.deviceId) setActiveDevice(surface.deviceId);
    setTab("diagnostics");
    setInspector(true);
    setDiagnosingId(v.id);
    const startUrl = v.url;
    try {
      const currentSnap = surface.snapshot;
      const effectiveViewport = surface.viewport;
      const liveView = viewsBySurface[surface.surfaceKey];
      const savedSteps = currentSnap?.steps?.length ? currentSnap.steps : undefined;
      const targetUrl =
        (savedSteps ? currentSnap?.startUrl || v.url : undefined) ||
        liveView?.href ||
        currentSnap?.url ||
        v.url;
      const resolved = new URL(targetUrl, location.href).href;
      const effectiveScroll = liveView?.scroll ?? currentSnap?.scroll;
      const res = await pwCapture({
        url: resolved,
        viewport: effectiveViewport,
        scroll: effectiveScroll,
        colorScheme: v.colorScheme ?? currentSnap?.colorScheme,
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
        deviceId: surface.deviceId,
        viewport: effectiveViewport,
        view: effectiveView,
        variantId: v.id,
      }));
      const nextItems = mergeSurfaceDiagnostics(
        snapshotDiagnosticsRef.current[v.id] ?? [],
        tagged,
        surface.deviceId,
      );
      setVariantDiagnostics(v.id, nextItems);
      notify(
        tagged.length
          ? `${surface.name}: ${tagged.length} 件の診断を検出しました`
          : `${surface.name}: Console / Network / A11y の問題は見つかりませんでした`,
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
      d.viewport ?? matchedDevice?.size ?? resolveVariantViewport(targetVariant, config.viewport);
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
    const targetSurfaceKey = d.deviceId
      ? responsiveSurfaceKey(targetVariant.id, d.deviceId)
      : targetVariant.id;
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
      view: d.view ?? viewsBySurface[targetSurfaceKey] ?? viewsBySurface[targetVariant.id],
    };
    activate(targetVariant.id);
    if (d.deviceId) setActiveDevice(d.deviceId);
    setModal({
      type: "mark",
      mark,
      existing: false,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  async function copyDiagnosticsPrompt(variant: Variant, items: DiagnosticItem[]) {
    if (!items.length) return;
    const idx = board.variants.indexOf(variant);
    const text = makeDiagnosticsPrompt(
      config,
      variant,
      letter(idx >= 0 ? idx : 0),
      viewsBySurface[variant.id],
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
  }, [tab, current.id, setHoveredDiagKey]);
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
      <BoardHeader
        project={config.project}
        variantCount={board.variants.length}
        viewport={config.viewport}
        baseViewport={baseConfig.viewport}
        automaticWidth={automatic}
        previewWidth={board.previewWidth}
        previewHeight={board.previewHeight}
        agents={agents}
        boundAgent={boundAgent}
        inspector={inspector}
        onViewportChange={setViewport}
        onOpenCustomViewport={() => setModal({ type: "viewport" })}
        onAddVariant={() => setModal({ type: "variant", variant: null })}
        onOpenAgent={() => setModal({ type: "agent" })}
        onOpenExport={() => setModal({ type: "export" })}
        onOpenInspector={() => setInspector(true)}
      />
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
              <ResponsiveDeviceBar
                devices={catalogDevices}
                activeIds={activeResponsiveIds}
                differsFromDefault={differsFromDefault}
                savedDefaultMsg={savedDefaultMsg}
                onToggleDevice={toggleResponsiveDevice}
                onSaveAsDefault={saveAsDefaultDevices}
                onResetDefaults={resetBoardDevices}
              />
            )}
            <BoardStage
              view={normalizedView}
              layoutMode={isResponsiveCanvas ? "strip" : "grid"}
              resetCameraKey={
                isResponsiveCanvas ? current.id + ":" + activeResponsiveIds.join(",") : undefined
              }
              draggableCards={!isResponsiveCanvas}
              displayScale={displayScale}
              onScale={setActualScale}
              navHost={canvasNavHost}
              size={config.viewport}
              surfaces={surfaces}
              parkedSurfaces={isResponsiveCanvas ? normalSurfaces : undefined}
              positions={
                isResponsiveCanvas
                  ? undefined
                  : (board.canvasPositions ??
                    initialPositions ??
                    (flowLayout ? flowPositions(board.variants, config.viewport) : undefined))
              }
              flowEdges={!isResponsiveCanvas && showFlowLines ? flowEdges : []}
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
              selectedSurfaceKey={selectedSurfaceKey}
              hand={hand}
              onToggleHand={() => {
                setMarkId(null);
                setTool("select");
                setHand((h) => !h);
              }}
              onSelect={(surfaceKey) => {
                const s = surfaces.find((item) => item.surfaceKey === surfaceKey);
                if (!s) return;
                if (s.deviceId) setActiveDevice(s.deviceId);
                else activate(s.variantId);
              }}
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
              {(surface, i, parked) => {
                const ownsAnchored =
                  !parked &&
                  Boolean(
                    anchoredMark &&
                    markBelongsToSurface(
                      anchoredMark,
                      surface,
                      activeResponsiveDevices,
                      config.viewport,
                    ),
                  );
                return (
                  <Preview
                    surfaceKey={surface.surfaceKey}
                    variant={{
                      ...surface.variant,
                      name: surface.name,
                      snapshot: surface.snapshot,
                    }}
                    size={surface.viewport}
                    letter={surface.badge}
                    selectedCard={!parked && selectedSurfaceKey === surface.surfaceKey}
                    focus={focus}
                    preferred={board.preferred === surface.variantId}
                    annotate={!parked && (annotate || ownsAnchored)}
                    marks={
                      parked
                        ? []
                        : visibleMarks
                            .filter(
                              (m) =>
                                markBelongsToSurface(
                                  m,
                                  surface,
                                  activeResponsiveDevices,
                                  config.viewport,
                                ) && m.id !== anchoredMark?.id,
                            )
                            .concat(ownsAnchored && anchoredMark ? [anchoredMark] : [])
                    }
                    tool={adding ? (ownsAnchored ? adding : "select") : tool}
                    color={color}
                    view={viewsBySurface[surface.surfaceKey] ?? emptyView}
                    selected={
                      anchoredMark
                        ? anchoredMark.kind === "rectangle" || anchoredMark.kind === "ellipse"
                          ? anchoredMark.id
                          : null
                        : markId
                    }
                    editingMarkId={ownsAnchored && anchoredMark ? anchoredMark.id : null}
                    inspect={
                      !parked &&
                      inspectMode &&
                      !anchoredMark &&
                      inspectCapBySurface[surface.surfaceKey]?.state === "ready"
                    }
                    measurement={
                      !parked &&
                      measure?.id === surface.variantId &&
                      (measure.deviceId ?? undefined) === surface.deviceId
                        ? measure.value
                        : null
                    }
                    measurementView={
                      !parked &&
                      measure?.id === surface.variantId &&
                      (measure.deviceId ?? undefined) === surface.deviceId
                        ? measure.view
                        : undefined
                    }
                    toggleKey={config.shortcuts.toggle}
                    diagnostics={
                      parked
                        ? undefined
                        : snapshotDiagnostics[surface.variantId]?.filter((d) =>
                            diagnosticBelongsToSurface(d, surface),
                          )
                    }
                    diagnosticsMode={
                      !parked &&
                      tab === "diagnostics" &&
                      inspector &&
                      !anchoredMark &&
                      !inspectMode &&
                      (isResponsiveCanvas || surface.variantId === current.id)
                    }
                    selectedDiagnosticKeys={selectedDiagnosticKeysFor(surface.variantId)}
                    hoveredDiagnosticKey={
                      isResponsiveCanvas || surface.variantId === current.id ? hoveredDiagKey : null
                    }
                    snapshotting={snapshottingId === surface.surfaceKey}
                    onInspectCapability={(cap) => updateSurfaceInspectCap(surface.surfaceKey, cap)}
                    onSnapshot={() => void snapshotVariant(surface)}
                    onRevertLive={() => revertVariantToLive(surface)}
                    onRunDiagnostics={() => void runDiagnostics(surface)}
                    onOpenDiagnostics={() => {
                      if (surface.deviceId) setActiveDevice(surface.deviceId);
                      else activate(surface.variantId);
                      setTab("diagnostics");
                      setInspector(true);
                    }}
                    onAnnotateDiagnostic={(d) => annotateDiagnostic(surface.variantId, d)}
                    onToggleDiagnosticSelect={(d) => toggleDiagnosticSelect(surface.variantId, d)}
                    onHoverDiagnostic={(key) => {
                      if (isResponsiveCanvas || surface.variantId === current.id) {
                        setHoveredDiagKey(key);
                      }
                    }}
                    onToggle={toggleAnnotate}
                    onSelect={setMarkId}
                    onDisarm={disarm}
                    onInspect={(p) => void inspect(surface, p)}
                    onCreate={(kind, a, b) => create(surface, kind, a, b)}
                    onConnect={(fromPart, tip, toPart, box, boxKind) =>
                      connectMark(surface, fromPart, tip, toPart, box, boxKind)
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
                    onActivate={() => {
                      if (surface.deviceId) setActiveDevice(surface.deviceId);
                      else activate(surface.variantId);
                    }}
                    onFocus={() => {
                      if (surface.deviceId) {
                        setViewport(surface.viewport.width, surface.viewport.height);
                        showView("single");
                      } else {
                        activate(surface.variantId);
                        showView(focus ? "canvas" : "single");
                      }
                    }}
                    onEdit={() => setModal({ type: "variant", variant: surface.variant })}
                    onPrefer={() => prefer(surface.variantId)}
                    onView={(nextView) => viewChange(surface, nextView)}
                    onReady={
                      surface.deviceId
                        ? undefined
                        : (el) => {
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
                            if (
                              !Number.isInteger(recommended) ||
                              recommended < 240 ||
                              recommended > 8192
                            )
                              recommended = 0;
                            setRecommendations((prev) =>
                              prev[surface.variantId]?.width === recommended &&
                              prev[surface.variantId]?.url === surface.variant.url
                                ? prev
                                : {
                                    ...prev,
                                    [surface.variantId]: {
                                      url: surface.variant.url,
                                      width: recommended,
                                    },
                                  },
                            );
                            if (customId && i === 0)
                              void captureWorkspaceCover(customId, el, config.viewport).catch(
                                () => {},
                              );
                          }
                    }
                    onFrame={(el) => {
                      if (el) {
                        frames.current.set(surface.surfaceKey, el);
                        if (surface.deviceId) responsiveFrames.current.set(surface.deviceId, el);
                      } else {
                        frames.current.delete(surface.surfaceKey);
                        if (surface.deviceId) responsiveFrames.current.delete(surface.deviceId);
                      }
                    }}
                  />
                );
              }}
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
            onSnapshotVariant={() => activeSurface && void snapshotVariant(activeSurface)}
            onEditVariant={() => setModal({ type: "variant", variant: current })}
            onRunDiagnostics={() => activeSurface && void runDiagnostics(activeSurface)}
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
      <BoardStatusBar
        saved={saved}
        variantCount={board.variants.length}
        markCount={visibleMarks.length}
        pwJob={pwJob}
        onOpenShortcuts={() => setModal({ type: "keys" })}
      />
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
          onDraw={(id, a, b) =>
            create(
              id === null ? null : (surfaces.find((s) => s.variantId === id) ?? null),
              adding ?? "rectangle",
              a,
              b,
            )
          }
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
      <BoardModals
        modal={modal}
        setModal={setModal}
        config={config}
        board={board}
        rawBoardRef={rawBoardRef}
        current={current}
        storageKey={storageKey}
        frames={frames}
        responsiveFrames={responsiveFrames}
        isResponsiveCanvas={isResponsiveCanvas}
        activeResponsiveDevices={activeResponsiveDevices}
        snapshotDiagnostics={snapshotDiagnostics}
        agents={agents}
        boundAgent={boundAgent}
        agentError={agentError}
        bindToAgent={bindToAgent}
        verifyingId={verifyingId}
        feedbackView={feedbackView}
        setFeedbackView={setFeedbackView}
        setHand={setHand}
        setMarkId={setMarkId}
        setTab={setTab}
        pendingConnect={pendingConnect}
        editingInteracting={editingInteracting}
        onResetMarkInteraction={resetMarkInteraction}
        dispatch={dispatch}
        setViewport={setViewport}
        deleteMark={deleteMark}
        updateVariant={updateVariant}
        addManyVariants={addManyVariants}
        moveFeedback={moveFeedback}
        verifyMark={verifyMark}
      />
    </div>
  );
}
