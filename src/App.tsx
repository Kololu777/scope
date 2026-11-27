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
import { measure as measureElement, pageView } from "./inspect";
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
  sameSize,
  saveDefaultDevices,
} from "./responsive";
import { folderName } from "./agentBridge";
import { statusOf, isOuterMark, inFeedbackView, type FeedbackView, type WorkStatus } from "./model";
import { Preview } from "./Preview";
import { Dialog } from "./Dialog";
import { VariantForm, ExportForm, ResolutionForm } from "./Forms";
import { AnchoredMarkEditor, rectangleOptions, type RectangleMode } from "./RectangleEditor";
import { inspectAt, readView } from "./frame-api";
import { colors, emptyView, letter, names, shapeKinds, toMarkSpace } from "./model";
import type {
  Action,
  Config,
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
type Modal =
  | { type: "export" | "keys" | "kanban" | "viewport" | "agent" }
  | { type: "variant"; variant: Variant | null; bulk?: boolean }
  | { type: "resolution"; mark: Mark; fromKanban?: boolean }
  // `adding` keeps a shape tool armed for continuous drawing while the editor stays open.
  | { type: "mark"; mark: Mark; existing: boolean; adding?: ShapeKind }
  | null;
type AppProps = {
  config: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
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
  config: baseConfig,
  selfReview,
  customId,
  defaultView,
  flowLayout = false,
  initialPositions,
  rectangleMode = "edge",
  trial = false,
  storageKey,
}: AppProps & { storageKey: string }) {
  const {
    board: rawBoard,
    dispatch,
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
  } = useBoardHistory(storageKey, baseConfig);
  const rawBoardRef = useRef(rawBoard);
  rawBoardRef.current = rawBoard;
  const [arranging, setArranging] = useState(false);
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null);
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
  const board = useMemo(
    () =>
      width === baseConfig.viewport.width && height === baseConfig.viewport.height
        ? rawBoard
        : {
            ...rawBoard,
            marks: rawBoard.marks.map((m) =>
              m.variant !== null && !m.viewport ? { ...m, viewport: baseConfig.viewport } : m,
            ),
          },
    [rawBoard, width, height, baseConfig],
  );
  const [displayScale, setDisplayScale] = useViewState<number | null>("grid.scale", null),
    [actualScale, setActualScale] = useState(1);
  const [feedbackView, setFeedbackView] = useViewState<FeedbackView>("feedbackView", () =>
    new URLSearchParams(location.search).get("feedback") === "done" ? "done" : "open",
  );
  const visibleMarks = board.marks.filter((m) => inFeedbackView(m, feedbackView));
  const [selected, setSelected] = useViewState("candidate", board.variants[0].id),
    [markId, setMarkId] = useViewState<string | null>("mark", null);
  const current = board.variants.find((v) => v.id === selected) ?? board.variants[0];
  const [tool, setTool] = useViewState<Tool>("tool", "select"),
    [annotate, setAnnotate] = useViewState("annotate", true),
    [tab, setTab] = useViewState<"notes" | "layout">("tab", "notes");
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
    if (reconciled !== rawBoard) dispatch({ type: "replaceBoard", board: reconciled });
  }, [incoming, modal, rawBoard, storageKey, baseConfig.viewport, baseConfig.project, dispatch]);
  const editingModal =
    modal?.type === "mark" || modal?.type === "resolution" || modal?.type === "variant";
  useEffect(() => {
    if (editingModal || !agentUpdates.length) return;
    const applied = new Set(rawBoard.appliedAgentUpdates ?? []);
    const pending = agentUpdates.filter((u) => u?.id && !applied.has(u.id));
    if (pending.length) dispatch({ type: "applyAgentUpdates", updates: pending });
  }, [agentUpdates, editingModal, rawBoard.appliedAgentUpdates, dispatch]);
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
  const [views, setViews] = useState<Record<string, PageView>>({}),
    [responsiveViews, setResponsiveViews] = useState<Record<string, PageView>>({}),
    [activeDevice, setActiveDevice] = useState<string>(catalogDevices[0].id),
    [measure, setMeasure] = useViewState<{ id: string; value: Measure } | null>("measure", null),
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
  function choose(t: Tool) {
    if (modal?.type === "mark") {
      // The dock switches the figure being added while keeping the editor open.
      const kind = shapeKinds.find((k) => k === t);
      setHand(false);
      setModal((old) => (old?.type === "mark" ? { ...old, adding: kind } : old));
      return;
    }
    setHand(false);
    setMarkId(null);
    setTool(t);
    setTab("notes");
    setAnnotate(true);
  }
  function layout() {
    setHand(false);
    setTab("layout");
    setAnnotate(true);
    setInspector(true);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const inInput =
        e.target instanceof Element &&
        !!e.target.closest("input,textarea,select,[contenteditable=true]");
      if (modal?.type === "mark") {
        if (e.isComposing || e.repeat || inInput) return;
        const k = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && k === "z" && !e.shiftKey) {
          if (modal.mark.extra?.length) {
            e.preventDefault();
            setModal((old) =>
              old?.type === "mark"
                ? { ...old, mark: { ...old.mark, extra: old.mark.extra?.slice(0, -1) } }
                : old,
            );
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
      else if (action === "inspect") layout();
      else choose(action);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [modal, config, redo, undo, selectedMark, annotate, tab, deleteMark, toggleAnnotate]);
  function activate(id: string) {
    if (current.id !== id) {
      measureToken.current++;
      setMeasure(null);
      setLayoutError("");
      setMarkId(null);
    }
    setSelected(id);
  }
  async function inspect(id: string, p: Point, customFrame?: HTMLIFrameElement, customSize?: Size) {
    activate(id);
    const token = ++measureToken.current;
    setMeasure(null);
    setLayoutError("");
    const frame = customFrame ?? frames.current.get(id);
    const targetSize = customSize ?? config.viewport;
    if (!frame) return;
    try {
      const m = await inspectAt(frame, {
        x: p.x * targetSize.width,
        y: p.y * targetSize.height,
      });
      if (token === measureToken.current) {
        if (m) setMeasure({ id, value: m });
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
          ? {
              ...old,
              mark: {
                ...old.mark,
                extra: [...(old.mark.extra ?? []), { kind: shape, start, end }],
              },
            }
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
  function prefer(id: string | null) {
    const next = rawBoard.preferred === id ? null : id;
    dispatch(
      { type: "setPreferred", preferred: next },
      { type: "setPreferred", preferred: rawBoard.preferred },
    );
  }
  function moveFeedback(mark: Mark, status: WorkStatus, before: string | null = null) {
    dispatch(
      { type: "moveKanban", id: mark.id, status, beforeId: before },
      { type: "replaceBoard", board: rawBoard },
    );
  }
  function filterFeedback(view: FeedbackView) {
    setMarkId(null);
    setFeedbackView(view);
  }
  function updateGeometry(id: string, start: Point, end: Point, extra?: Shape[]) {
    const old = rawBoard.marks.find((m) => m.id === id);
    if (!old) return;
    const nextStatus = statusOf(old) === "sent" ? "todo" : old.status;
    dispatch(
      {
        type: "updateMark",
        id,
        patch: { start, end, extra: extra ?? old.extra, target: undefined, status: nextStatus },
      },
      {
        type: "updateMark",
        id,
        patch: {
          start: old.start,
          end: old.end,
          extra: old.extra,
          target: old.target,
          status: old.status,
        },
      },
    );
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
    if ((e.target as Element).closest("a,input,textarea,select,[contenteditable=true]")) return;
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
    if (mark.surface === "canvas") {
      showView("canvas");
      setAnnotate(true);
      setTab("notes");
    }
    setMarkId(mark.id);
    setModal({
      type: "mark",
      mark,
      existing: true,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  const activeMeasure = measure?.id === current.id ? measure.value : null;
  const viewChange = (id: string, v: PageView) =>
    setViews((old) => {
      const prev = old[id];
      return prev?.href === v.href && prev.scroll.x === v.scroll.x && prev.scroll.y === v.scroll.y
        ? old
        : { ...old, [id]: v };
    });
  function updateVariant(v: Variant) {
    dispatch({ type: "upsertVariant", variant: v }, { type: "replaceBoard", board: rawBoard });
    activate(v.id);
    setModal(null);
  }
  function addManyVariants(items: Variant[], openCanvas: boolean) {
    if (!items.length) return;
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
      { type: "replaceBoard", board: rawBoard },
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
    const mark: Mark = {
      id: crypto.randomUUID(),
      num: Math.max(0, ...board.marks.map((n) => n.num)) + 1,
      variant: current.id,
      viewport: config.viewport,
      kind: "rectangle",
      start: { x: r.x / config.viewport.width, y: r.y / config.viewport.height },
      end: {
        x: (r.x + r.width) / config.viewport.width,
        y: (r.y + r.height) / config.viewport.height,
      },
      color,
      body: "",
      target,
      view: views[current.id],
    };
    setModal({
      type: "mark",
      mark,
      existing: false,
      adding: shapeKinds.find((k) => k === mark.kind),
    });
  }
  return (
    <div
      className={"app-shell" + (outerDrawing || outerAdding ? " review-drawing" : "")}
      data-scope-component="Scope"
      data-scope-source="src/App.tsx"
    >
      <header className="topbar">
        <div className="brand">
          <img src="/scope.svg" alt="" />
          <span>Scope</span>
        </div>
        <span className="brand-divider" />
        <nav className="breadcrumb" aria-label="現在のワークスペース">
          <a href="/?workspaces" aria-label="ワークスペース一覧">
            <Layers2 size={15} />
            <span>ワークスペース</span>
          </a>
          <ChevronRight size={13} />
          <strong>{config.project}</strong>
        </nav>
        <div className="top-actions">
          <SyncViewButton />
          <button
            className={"agent-pill" + (boundAgent ? " connected" : "")}
            type="button"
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
                <span>{boundAgent.label || boundAgent.name}</span>
                {boundAgent.cwd && (
                  <span className="agent-pill-dir">{folderName(boundAgent.cwd)}</span>
                )}
              </>
            ) : (
              <>
                <Plug size={14} />
                <span>{agents.length ? `Agent (${agents.length})` : "Agent"}</span>
              </>
            )}
          </button>
          <button
            className="icon key-button"
            aria-label="キーボードショートカット"
            title="キーボードショートカット"
            onClick={() => setModal({ type: "keys" })}
          >
            <Keyboard />
          </button>
          <button className="btn primary export-top" onClick={() => setModal({ type: "export" })}>
            <Code2 size={16} />
            プロンプト出力
          </button>
        </div>
      </header>
      <div className={"workspace " + (inspector ? "" : "closed-inspector")}>
        <main className="work-area">
          <div className="board-head">
            <div className="board-head-main">
              <div className="page-title">
                <h1>比較ボード</h1>
                <span className="counter">{board.variants.length}</span>
              </div>
              <span className="head-divider" />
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
            <div className="board-actions">
              <button
                className="btn add-variant"
                onClick={() => setModal({ type: "variant", variant: null })}
              >
                <Plus size={16} />
                候補を追加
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
          </div>
          <section className="canvas-area" aria-label="比較キャンバス" onContextMenu={rightClick}>
            <div className="canvas-controls">
              <div className="layout-switch" aria-label="表示方法">
                <button
                  aria-pressed={normalizedView === "canvas"}
                  title="キャンバス"
                  onClick={() => showView("canvas")}
                >
                  <Move />
                  キャンバス
                </button>
                <button aria-pressed={focus} title="単体表示" onClick={() => showView("single")}>
                  <Focus />
                  単体
                </button>
              </div>
              {normalizedView === "canvas" && (
                <>
                  <button
                    type="button"
                    className={"btn responsive-expand-btn" + (responsiveCanvas ? " active" : "")}
                    aria-pressed={responsiveCanvas}
                    title="選択中の候補を複数端末サイズで並べて確認"
                    onClick={() => setResponsiveCanvas((v) => !v)}
                  >
                    <MonitorSmartphone size={15} />
                    レスポンシブ展開
                  </button>
                  {!responsiveCanvas && (
                    <>
                      <button
                        type="button"
                        className={"btn canvas-flow-btn" + (showFlowLines ? " active" : "")}
                        aria-pressed={showFlowLines}
                        title="画面間のリンク遷移を線で表示"
                        onClick={() => setShowFlowLines((v) => !v)}
                      >
                        <GitBranch size={15} />
                        遷移線{flowEdges.length > 0 ? ` (${flowEdges.length})` : ""}
                      </button>
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        disabled={arranging}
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
                              const nextPositions = autoFlowLayout(
                                latest.variants,
                                edges,
                                config.viewport,
                              );
                              dispatch(
                                { type: "setCanvasPositions", positions: nextPositions },
                                { type: "setCanvasPositions", positions: prevPositions },
                              );
                              setLayoutNotice(
                                edges.length
                                  ? "遷移構造に合わせて自動整列しました"
                                  : "グリッド状に自動整列しました",
                              );
                            })
                            .finally(() => setArranging(false));
                        }}
                      >
                        <LayoutGrid size={15} />
                        {arranging ? "整列中…" : "自動整列"}
                      </button>
                      {rawBoard.canvasPositions && (
                        <button
                          type="button"
                          className="btn canvas-flow-btn"
                          title="カードの配置を初期状態に戻す"
                          onClick={() => {
                            const prevPositions = rawBoardRef.current.canvasPositions ?? null;
                            if (!prevPositions) return;
                            dispatch(
                              { type: "setCanvasPositions", positions: null },
                              { type: "setCanvasPositions", positions: prevPositions },
                            );
                            setLayoutNotice("初期配置に戻しました");
                          }}
                        >
                          <RotateCcw size={14} />
                          初期配置に戻す
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        title="/home, /work など複数ルートを一括で無限キャンバスに追加"
                        onClick={() => setModal({ type: "variant", variant: null, bulk: true })}
                      >
                        <Layers2 size={15} />
                        複数ルート追加
                      </button>
                    </>
                  )}
                </>
              )}
              {normalizedView !== "canvas" && (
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
            {isResponsiveCanvas ? (
              <ResponsiveCanvas
                devices={activeResponsiveDevices}
                hand={hand}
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
                    variant={{ ...current, name: device.label }}
                    size={device.size}
                    letter={device.badge}
                    selectedCard={resolvedActiveDevice === device.id}
                    focus={false}
                    preferred={board.preferred === current.id}
                    annotate={
                      annotate ||
                      (anchoredMark?.variant === current.id &&
                        sameSize(anchoredMark.viewport ?? config.viewport, device.size))
                    }
                    marks={visibleMarks
                      .filter(
                        (m) =>
                          m.variant === current.id &&
                          sameSize(m.viewport ?? config.viewport, device.size) &&
                          m.id !== anchoredMark?.id,
                      )
                      .concat(
                        anchoredMark?.variant === current.id &&
                          sameSize(anchoredMark.viewport ?? config.viewport, device.size)
                          ? [anchoredMark]
                          : [],
                      )}
                    tool={
                      adding
                        ? anchoredMark?.variant === current.id &&
                          sameSize(anchoredMark.viewport ?? config.viewport, device.size)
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
                    inspect={tab === "layout" && !anchoredMark}
                    measurement={
                      resolvedActiveDevice === device.id && measure?.id === current.id
                        ? measure.value
                        : null
                    }
                    toggleKey={config.shortcuts.toggle}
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
                      );
                    }}
                    onEditMark={(mark) =>
                      setModal({
                        type: "mark",
                        mark,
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
                        return prev?.href === nextView.href &&
                          prev.scroll.x === nextView.scroll.x &&
                          prev.scroll.y === nextView.scroll.y
                          ? old
                          : { ...old, [device.id]: nextView };
                      })
                    }
                    onFrame={(el) => {
                      if (el) responsiveFrames.current.set(device.id, el);
                      else responsiveFrames.current.delete(device.id);
                    }}
                  />
                )}
              </ResponsiveCanvas>
            ) : (
              <BoardStage
                displayScale={displayScale}
                onScale={setActualScale}
                view={normalizedView}
                size={config.viewport}
                variants={board.variants}
                positions={
                  board.canvasPositions ??
                  initialPositions ??
                  (flowLayout ? flowPositions(board.variants, config.viewport) : undefined)
                }
                flowEdges={showFlowLines ? flowEdges : []}
                ink={{
                  enabled: (annotate && tab === "notes") || !!editingCanvas,
                  tool: adding ? (editingCanvas ? adding : "select") : tool,
                  color,
                  selected: editingCanvas
                    ? editingCanvas.kind === "rectangle" || editingCanvas.kind === "ellipse"
                      ? editingCanvas.id
                      : null
                    : markId,
                  marks: visibleMarks
                    .filter((m) => m.surface === "canvas" && m.id !== editingCanvas?.id)
                    .concat(editingCanvas ? [editingCanvas] : []),
                  editing: editingCanvas,
                  nextNumber: Math.max(0, ...board.marks.map((m) => m.num)) + 1,
                  onCreate: (kind, a, b) => create(null, kind, a, b, "canvas"),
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
                  const prevPositions = rawBoard.canvasPositions ?? null;
                  const basePositions =
                    rawBoard.canvasPositions ??
                    initialPositions ??
                    (flowLayout ? flowPositions(rawBoard.variants, config.viewport) : {});
                  dispatch(
                    { type: "setCanvasPosition", id, at, basePositions },
                    { type: "setCanvasPositions", positions: prevPositions },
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
                    annotate={annotate || anchoredMark?.variant === v.id}
                    marks={visibleMarks
                      .filter((m) => m.variant === v.id && m.id !== anchoredMark?.id)
                      .concat(anchoredMark?.variant === v.id ? [anchoredMark] : [])}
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
                    inspect={tab === "layout" && !anchoredMark}
                    measurement={measure?.id === v.id ? measure.value : null}
                    toggleKey={config.shortcuts.toggle}
                    onToggle={toggleAnnotate}
                    onSelect={setMarkId}
                    onDisarm={disarm}
                    onInspect={(p) => void inspect(v.id, p)}
                    onCreate={(kind, a, b) => create(v.id, kind, a, b)}
                    onEditMark={(mark) =>
                      setModal({
                        type: "mark",
                        mark,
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
            )}
            {layoutNotice && (
              <div className="layout-toast" role="status">
                <span>{layoutNotice}</span>
                {canUndo && (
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
              activeTool={adding ?? (annotate && !hand && tab === "notes" ? tool : null)}
              shortcuts={config.shortcuts}
              choose={choose}
              color={color}
              setColor={setColor}
              canUndo={canUndo}
              canRedo={canRedo}
              undo={undo}
              redo={redo}
              onDelete={
                annotate && tab === "notes" && selectedMark
                  ? () => deleteMark(selectedMark.id)
                  : undefined
              }
            />
          </section>
        </main>
        {inspector && (
          <Inspector
            board={board}
            view={feedbackView}
            onView={filterFeedback}
            current={current}
            tab={tab}
            markId={markId}
            activeMeasure={activeMeasure}
            layoutError={layoutError}
            prefer={prefer}
            onClose={() => setInspector(false)}
            onNotes={() => setTab("notes")}
            onLayout={layout}
            onEdit={editMark}
            onAnnotate={annotateElement}
            onDelete={deleteMark}
            onResolve={(mark) => setModal({ type: "resolution", mark })}
            onKanban={() => setModal({ type: "kanban" })}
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
            {Object.entries(config.shortcuts).map(([action, key]) => (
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
          onDrawKindChange={(kind) => {
            setHand(false);
            setModal((old) => (old?.type === "mark" ? { ...old, adding: kind ?? undefined } : old));
          }}
          onClose={() => setModal(null)}
          onRemoveShape={(index) =>
            setModal((old) =>
              old?.type === "mark"
                ? {
                    ...old,
                    mark: { ...old.mark, extra: old.mark.extra?.filter((_, i) => i !== index) },
                  }
                : old,
            )
          }
          onSave={(m) => {
            const old = rawBoard.marks.find((note) => note.id === m.id);
            if (old) {
              const extra = m.extra?.length ? m.extra : undefined;
              const nextStatus =
                statusOf(old) === "sent" &&
                (old.body !== m.body ||
                  old.color !== m.color ||
                  JSON.stringify(old.extra ?? []) !== JSON.stringify(extra ?? []))
                  ? "todo"
                  : old.status;
              dispatch(
                {
                  type: "updateMark",
                  id: m.id,
                  patch: { body: m.body, color: m.color, extra, status: nextStatus },
                },
                {
                  type: "updateMark",
                  id: m.id,
                  patch: { body: old.body, color: old.color, extra: old.extra, status: old.status },
                },
              );
            } else if (
              !modal.existing &&
              (m.variant === null || rawBoard.variants.some((v) => v.id === m.variant))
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
          initialMode={modal.bulk ? "bulk" : "single"}
          defaultBaseUrl={originOf(current.url)}
          onClose={() => setModal(null)}
          onSave={updateVariant}
          onSaveMany={addManyVariants}
          onDiscoverLinks={() => discoverFramePaths(frames.current.get(current.id), current.url)}
          onRemove={
            modal.variant && board.variants.length > 1
              ? () => {
                  const id = modal.variant!.id;
                  dispatch(
                    { type: "removeVariant", id },
                    { type: "replaceBoard", board: rawBoard },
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
          onClose={() => setModal(null)}
          onMove={moveFeedback}
          onResolution={(mark) => setModal({ type: "resolution", mark, fromKanban: true })}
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
          onBindAgent={bindToAgent}
          onOpenAgent={() => setModal({ type: "agent" })}
          onSent={(ids) => {
            if (rawBoard.marks.some((m) => ids.includes(m.id) && statusOf(m) === "todo"))
              dispatch({ type: "setMarksSent", ids });
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
