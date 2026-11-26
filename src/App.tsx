import { useEffect, useRef, useState, useCallback, useMemo } from "react";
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
  Grid2X2,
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
import {
  applyAgentUpdates,
  folderName,
  useAgentBridge,
  type AgentStatusUpdate,
} from "./agentBridge";
import {
  statusOf,
  isOuterMark,
  inFeedbackView,
  moveKanbanCard,
  type FeedbackView,
  type WorkStatus,
} from "./model";
import { Preview } from "./Preview";
import { Dialog } from "./Dialog";
import { MarkForm, VariantForm, ExportForm, ResolutionForm } from "./Forms";
import { AnchoredMarkEditor, rectangleOptions, type RectangleMode } from "./RectangleEditor";
import { inspectAt, readView } from "./frame-api";
import { colors, emptyView, letter, names } from "./model";
import type {
  Action,
  Board,
  Config,
  Kind,
  Mark,
  Measure,
  PageView,
  Point,
  Size,
  Tool,
  Variant,
} from "./model";
type Modal =
  | { type: "export" | "keys" | "kanban" | "viewport" | "agent" }
  | { type: "variant"; variant: Variant | null; bulk?: boolean }
  | { type: "resolution"; mark: Mark; fromKanban?: boolean }
  | { type: "mark"; mark: Mark; existing: boolean }
  | null;
type AppProps = {
  config: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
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
  initialPositions,
  rectangleMode = "edge",
  trial = false,
  storageKey,
}: AppProps & { storageKey: string }) {
  const { history, update: setHistory, saved } = useBoardHistory(storageKey, baseConfig);
  const [recommendations, setRecommendations] = useState<
    Record<string, { url: string; width: number }>
  >({});
  const widths = history.current.variants.map((v) =>
    recommendations[v.id]?.url === v.url ? recommendations[v.id].width : 0,
  );
  const automatic = widths.every(Boolean) ? Math.max(...widths) : baseConfig.viewport.width;
  const width = history.current.previewWidth ?? automatic;
  const height = history.current.previewHeight ?? proportionalHeight(width, baseConfig.viewport);
  const config = useMemo(
    () => ({ ...baseConfig, viewport: { width, height } }),
    [baseConfig, width, height],
  );
  const board = useMemo(
    () =>
      width === baseConfig.viewport.width && height === baseConfig.viewport.height
        ? history.current
        : {
            ...history.current,
            marks: history.current.marks.map((m) =>
              m.variant !== null && !m.viewport ? { ...m, viewport: baseConfig.viewport } : m,
            ),
          },
    [history.current, width, height, baseConfig],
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
  const [view, setView] = useViewState<BoardView>("view", defaultView ?? "grid"),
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
  const normalizedView: BoardView =
    view === "grid" || view === "single" || view === "canvas" ? view : "canvas";
  const isResponsiveCanvas = normalizedView === "canvas" && responsiveCanvas;
  const [incoming, setIncoming] = useState<FeedbackResolution[]>([]);
  useEffect(() => watchReleasedFeedback(setIncoming), []);
  useEffect(() => {
    if (modal || !incoming.length) return;
    const reconcile = (b: Board) =>
      reconcileFeedback(b, storageKey, baseConfig.viewport, incoming, baseConfig.project);
    setHistory((h) => {
      const current = reconcile(h.current);
      return current === h.current
        ? h
        : { current, past: h.past.map(reconcile), future: h.future.map(reconcile) };
    });
  }, [incoming, modal, storageKey, baseConfig.viewport, baseConfig.project, setHistory]);
  const [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]);
  const handleAgentUpdates = useCallback((updates: AgentStatusUpdate[]) => {
    setAgentUpdates((prev) => {
      const seen = new Set(prev.map((u) => u.id));
      const added = updates.filter((u) => u?.id && !seen.has(u.id));
      return added.length ? [...prev, ...added] : prev;
    });
  }, []);
  const {
    agents,
    boundAgent,
    bind: bindToAgent,
    error: agentError,
  } = useAgentBridge(storageKey, handleAgentUpdates);
  const editingModal =
    modal?.type === "mark" || modal?.type === "resolution" || modal?.type === "variant";
  useEffect(() => {
    if (editingModal || !agentUpdates.length) return;
    const apply = (b: Board) => applyAgentUpdates(b, agentUpdates);
    setHistory((h) => {
      const next = apply(h.current);
      return next === h.current
        ? h
        : { current: next, past: h.past.map(apply), future: h.future.map(apply) };
    });
  }, [agentUpdates, editingModal, setHistory]);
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
  const anchoredMark =
    modal?.type === "mark" && (modal.mark.kind === "rectangle" || modal.mark.kind === "comment")
      ? modal.mark
      : null;
  const Editor = anchoredMark ? AnchoredMarkEditor : MarkForm;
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
  const change = useCallback(
    (updater: (b: Board) => Board) =>
      setHistory((h) => {
        const current = updater(h.current);
        return current === h.current
          ? h
          : {
              past: [...h.past.slice(-59), h.current],
              current: { ...current, updatedAt: new Date().toISOString() },
              future: [],
            };
      }),
    [setHistory],
  );
  const deleteMark = useCallback(
    (id: string) => {
      change((b) => ({ ...b, marks: b.marks.filter((m) => m.id !== id) }));
      setMarkId((value) => (value === id ? null : value));
    },
    [change],
  );
  const undo = useCallback(
    () =>
      setHistory((h) =>
        h.past.length
          ? {
              past: h.past.slice(0, -1),
              current: { ...h.past.at(-1)!, updatedAt: new Date().toISOString() },
              future: [h.current, ...h.future],
            }
          : h,
      ),
    [setHistory],
  );
  const redo = useCallback(
    () =>
      setHistory((h) =>
        h.future.length
          ? {
              past: [...h.past, h.current],
              current: { ...h.future[0], updatedAt: new Date().toISOString() },
              future: h.future.slice(1),
            }
          : h,
      ),
    [setHistory],
  );
  function setViewport(width?: number, height?: number) {
    change((b) => ({ ...b, previewWidth: width, previewHeight: height }));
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
    change((b) => ({ ...b, responsiveDevices: nextIds }));
  }
  function saveAsDefaultDevices() {
    saveDefaultDevices(activeResponsiveIds);
    setDefaultDeviceTick((n) => n + 1);
    change((b) => ({ ...b, responsiveDevices: undefined }));
    setSavedDefaultMsg(true);
  }
  function resetBoardDevices() {
    setSavedDefaultMsg(false);
    change((b) => ({ ...b, responsiveDevices: undefined }));
  }
  function choose(t: Tool) {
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
      if (
        modal ||
        e.isComposing ||
        e.repeat ||
        (e.target instanceof Element &&
          e.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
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
    setModal({ type: "mark", mark, existing: false });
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
    change((b) => ({ ...b, preferred: b.preferred === id ? null : id }));
  }
  function moveFeedback(mark: Mark, status: WorkStatus, before: string | null = null) {
    change((b) => moveKanbanCard(b, mark.id, status, before));
  }
  function filterFeedback(view: FeedbackView) {
    setMarkId(null);
    setFeedbackView(view);
  }
  function updateGeometry(id: string, start: Point, end: Point) {
    change((b) => ({
      ...b,
      marks: b.marks.map((m) =>
        m.id === id
          ? {
              ...m,
              start,
              end,
              target: undefined,
              status: statusOf(m) === "sent" ? "todo" : m.status,
            }
          : m,
      ),
    }));
  }
  const outerDrawing =
    selfReview && annotate && !modal && !hand && tab === "notes" && tool === "rectangle";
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
    setModal({ type: "mark", mark, existing: true });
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
    change((b) => {
      const old = b.variants.find((candidate) => candidate.id === v.id);
      return {
        ...b,
        variants: old
          ? b.variants.map((item) => (item.id === v.id ? v : item))
          : [...b.variants, v],
        marks: old && old.url !== v.url ? b.marks.filter((m) => m.variant !== v.id) : b.marks,
      };
    });
    activate(v.id);
    setModal(null);
  }
  function addManyVariants(items: Variant[], openCanvas: boolean) {
    if (!items.length) return;
    change((b) => {
      const nextVariants = [...b.variants, ...items];
      const positions =
        b.variants.length === 1 && !b.canvasPositions
          ? autoFlowLayout(
              nextVariants,
              items.map((item) => ({
                id: b.variants[0].id + "->" + item.id,
                from: b.variants[0].id,
                to: item.id,
                label: "",
              })),
              config.viewport,
            )
          : flowPositions(nextVariants, config.viewport, b.canvasPositions);
      return {
        ...b,
        variants: nextVariants,
        canvasPositions: positions,
      };
    });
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
    setModal({ type: "mark", mark, existing: false });
  }
  return (
    <div
      className={"app-shell" + (outerDrawing ? " review-drawing" : "")}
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
          <section className="canvas-area" aria-label="比較キャンバス">
            <div className="canvas-controls">
              <div className="layout-switch" aria-label="表示方法">
                <button
                  aria-pressed={normalizedView === "grid"}
                  title="グリッド表示"
                  onClick={() => showView("grid")}
                >
                  <Grid2X2 />
                  グリッド
                </button>
                <button aria-pressed={focus} title="単体表示" onClick={() => showView("single")}>
                  <Focus />
                  単体
                </button>
                <button
                  aria-pressed={normalizedView === "canvas"}
                  title="無限キャンバス"
                  onClick={() => showView("canvas")}
                >
                  <Move />
                  無限キャンバス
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
                        title="遷移構造に合わせて画面カードを自動で整列"
                        onClick={() => {
                          void detectFlowEdgesAsync(board.variants, frames.current).then(
                            (edges) => {
                              setFlowEdges(edges);
                              change((b) => ({
                                ...b,
                                canvasPositions: autoFlowLayout(b.variants, edges, config.viewport),
                              }));
                            },
                          );
                        }}
                      >
                        <LayoutGrid size={15} />
                        自動整列
                      </button>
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
                onClick={toggleAnnotate}
              >
                <span className="switch-track">
                  <i />
                </span>
                注釈モード
              </button>
            </div>
            {(focus || (isResponsiveCanvas && board.variants.length > 1)) && (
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
                    tool={tool}
                    color={color}
                    view={responsiveViews[device.id] ?? emptyView}
                    selected={
                      anchoredMark
                        ? anchoredMark.kind === "rectangle"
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
                    onDisarm={() => {
                      setMarkId(null);
                      setTool("select");
                    }}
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
                    onEditMark={(mark) => setModal({ type: "mark", mark, existing: true })}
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
                  (defaultView === "canvas"
                    ? flowPositions(board.variants, config.viewport)
                    : undefined)
                }
                flowEdges={showFlowLines ? flowEdges : []}
                ink={{
                  enabled: (annotate && tab === "notes") || !!editingCanvas,
                  tool,
                  color,
                  selected:
                    editingCanvas?.kind === "comment" ? null : (editingCanvas?.id ?? markId),
                  marks: visibleMarks
                    .filter((m) => m.surface === "canvas" && m.id !== editingCanvas?.id)
                    .concat(editingCanvas ? [editingCanvas] : []),
                  editing: editingCanvas,
                  nextNumber: Math.max(0, ...board.marks.map((m) => m.num)) + 1,
                  onCreate: (kind, a, b) => create(null, kind, a, b, "canvas"),
                  onDisarm: () => choose("select"),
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
                onPlace={(id, at) =>
                  change((b) => ({
                    ...b,
                    canvasPositions: {
                      ...(b.canvasPositions ??
                        initialPositions ??
                        (defaultView === "canvas"
                          ? flowPositions(b.variants, config.viewport)
                          : {})),
                      [id]: at,
                    },
                  }))
                }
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
                    tool={tool}
                    color={color}
                    view={views[v.id] ?? emptyView}
                    selected={
                      anchoredMark
                        ? anchoredMark.kind === "rectangle"
                          ? anchoredMark.id
                          : null
                        : markId
                    }
                    inspect={tab === "layout" && !anchoredMark}
                    measurement={measure?.id === v.id ? measure.value : null}
                    toggleKey={config.shortcuts.toggle}
                    onToggle={toggleAnnotate}
                    onSelect={setMarkId}
                    onDisarm={() => {
                      setMarkId(null);
                      setTool("select");
                    }}
                    onInspect={(p) => void inspect(v.id, p)}
                    onCreate={(kind, a, b) => create(v.id, kind, a, b)}
                    onEditMark={(mark) => setModal({ type: "mark", mark, existing: true })}
                    onGeometry={updateGeometry}
                    onActivate={() => activate(v.id)}
                    onFocus={() => {
                      activate(v.id);
                      showView(focus ? "grid" : "single");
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
            <DrawingTools
              activeTool={annotate && !hand && tab === "notes" ? tool : null}
              shortcuts={config.shortcuts}
              choose={choose}
              color={color}
              setColor={setColor}
              canUndo={!!history.past.length}
              canRedo={!!history.future.length}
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
      {selfReview && (annotate || anchoredMark?.variant === null) && (
        <WorkspaceRectangles
          armed={outerDrawing}
          marks={visibleMarks
            .filter((m) => isOuterMark(m) && m.id !== anchoredMark?.id)
            .concat(anchoredMark && isOuterMark(anchoredMark) ? [anchoredMark] : [])}
          selected={anchoredMark?.id ?? markId}
          color={color}
          nextNumber={Math.max(0, ...board.marks.map((m) => m.num)) + 1}
          onDraw={(id, a, b) => create(id, "rectangle", a, b)}
          onDisarm={() => choose("select")}
          onSelect={setMarkId}
          onEdit={(mark) => setModal({ type: "mark", mark, existing: true })}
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
              <span>選択した注釈を削除</span>
              <kbd>Delete / Backspace</kbd>
            </div>
          </div>
          <p className="help">public/scope.config.json の shortcuts で変更できます。</p>
        </Dialog>
      )}
      {modal?.type === "mark" && (
        <Editor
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
          onClose={() => setModal(null)}
          onSave={(m) => {
            change((b) => {
              const old = b.marks.find((note) => note.id === m.id);
              if (old)
                return {
                  ...b,
                  marks: b.marks.map((note) =>
                    note === old
                      ? {
                          ...old,
                          body: m.body,
                          color: m.color,
                          status:
                            statusOf(old) === "sent" &&
                            (old.body !== m.body || old.color !== m.color)
                              ? "todo"
                              : old.status,
                        }
                      : note,
                  ),
                };
              if (
                modal.existing ||
                (m.variant !== null && !b.variants.some((v) => v.id === m.variant))
              )
                return b;
              const num = b.marks.some((note) => note.num === m.num)
                ? Math.max(...b.marks.map((note) => note.num)) + 1
                : m.num;
              return { ...b, marks: [...b.marks, { ...m, num }] };
            });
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
                  change((b) =>
                    b.variants.length === 1
                      ? b
                      : {
                          ...b,
                          variants: b.variants.filter((v) => v.id !== id),
                          marks: b.marks.filter((m) => m.variant !== id),
                          preferred: b.preferred === id ? null : b.preferred,
                        },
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
            change((b) => ({
              ...b,
              marks: b.marks.map((m) =>
                m.id === modal.mark.id ? { ...m, status: "done", resolution: { body, at } } : m,
              ),
            }));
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
            if (board.marks.some((m) => ids.includes(m.id) && statusOf(m) === "todo"))
              change((b) => ({
                ...b,
                marks: b.marks.map((m) =>
                  ids.includes(m.id) && statusOf(m) === "todo" ? { ...m, status: "sent" } : m,
                ),
              }));
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
