import type { ReactNode } from "react";
import type { useBoardHistory } from "../hooks/useBoardHistory";
import type {
  Board,
  Config,
  DiagnosticItem,
  FeedbackView,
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
  WorkStatus,
} from "../lib/model";
import type { ResponsiveDevice } from "../lib/responsive";
import type { FlowEdge } from "../lib/routes";
import type { CanvasSurface } from "../lib/surface";

export type BoardView = "canvas" | "single";

export type DraftSnapshot = Pick<Mark, "start" | "end" | "extra" | "target" | "body">;

export type Modal =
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

export type MeasureRecord = {
  id: string;
  value: Measure;
  deviceId?: string;
  size?: Size;
  view?: PageView;
  surface?: "live" | "snapshot";
  url?: string;
};

export type LayoutNotice = { text: string; undoable?: boolean } | null;

export type BoardInit = {
  storageKey: string;
  baseConfig: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
  defaultAnnotate: boolean;
  flowLayout: boolean;
  initialPositions?: Record<string, Point>;
  renderGuide?: (variant: Variant) => ReactNode;
};

type HistoryHookResult = ReturnType<typeof useBoardHistory>;

export type BoardHistoryBridge = Omit<HistoryHookResult, "board" | "bindAgent"> & {
  rawBoard: Board;
  bindToAgent: HistoryHookResult["bindAgent"];
};

export type BoardDerivedState = {
  automaticWidth: number;
  config: Config;
  board: Board;
  visibleMarks: Mark[];
  current: Variant;
  catalogDevices: ResponsiveDevice[];
  defaultDeviceIds: string[];
  activeResponsiveDevices: ResponsiveDevice[];
  activeResponsiveIds: string[];
  differsFromDefault: boolean;
  normalizedView: BoardView;
  isResponsiveCanvas: boolean;
  resolvedActiveDevice: string;
  normalSurfaces: CanvasSurface[];
  surfaces: CanvasSurface[];
  selectedSurfaceKey: string;
  activeSurface: CanvasSurface | undefined;
  activeInspectCap: InspectCapability;
};

export type BoardRuntimeRefs = {
  frames: Map<string, HTMLIFrameElement>;
  responsiveFrames: Map<string, HTMLIFrameElement>;
  measureToken: number;
};

export type UiSlice = {
  // Persisted view states (synced via WorkspaceView)
  displayScale: number | null;
  feedbackView: FeedbackView;
  selected: string;
  markId: string | null;
  tool: Tool;
  annotate: boolean;
  tab: "notes" | "diagnostics";
  view: BoardView;
  responsiveCanvas: boolean;
  showFlowLines: boolean;
  modal: Modal;
  hand: boolean;
  inspector: boolean;
  color: string;

  // Ephemeral UI states
  actualScale: number;
  flowEdges: FlowEdge[];
  activeDevice: string;
  viewsBySurface: Record<string, PageView>;
  pendingConnect: boolean;
  editingInteracting: boolean;
  layoutNotice: LayoutNotice;
  savedDefaultMsg: boolean;
  flowScanTick: number;
  defaultDeviceTick: number;
  recommendations: Record<string, { url: string; width: number }>;
  arranging: boolean;

  // UI actions
  notify: (text: string, undoable?: boolean) => void;
  clearLayoutNotice: () => void;
  resetMarkInteraction: () => void;
  showView: (next: BoardView) => void;
  toggleAnnotate: () => void;
  toggleResponsiveCanvas: () => void;
  setResponsiveCanvas: (next: boolean) => void;
  toggleShowFlowLines: () => void;
  setFlowEdges: (edges: FlowEdge[]) => void;
  bumpFlowScanTick: () => void;
  setDisplayScale: (scale: number | null) => void;
  setActualScale: (scale: number) => void;
  setFeedbackView: (next: FeedbackView) => void;
  filterFeedback: (next: FeedbackView) => void;
  activate: (id: string) => void;
  setMarkId: (id: string | null) => void;
  setTool: (tool: Tool) => void;
  setAnnotate: (next: boolean) => void;
  setTab: (tab: "notes" | "diagnostics") => void;
  setModal: (next: Modal | ((prev: Modal) => Modal)) => void;
  openMarkModal: (mark: Mark, existing: boolean) => void;
  undoDraftGeometry: () => void;
  redoDraftGeometry: () => void;
  setHand: (next: boolean) => void;
  toggleHand: () => void;
  setInspector: (next: boolean) => void;
  setColor: (color: string) => void;
  setActiveDevice: (deviceId: string) => void;
  viewChange: (surface: CanvasSurface, nextView: PageView) => void;
  setPendingConnect: (pending: boolean) => void;
  setEditingInteracting: (interacting: boolean) => void;
  chooseTool: (tool: Tool) => void;
  disarm: () => void;
  clearSelectionAndTool: () => void;
  handleEscape: () => void;
  openDiagnosticsTab: (surface?: CanvasSurface) => void;
  selectSurface: (surfaceKey: string) => void;
  registerFrame: (surface: CanvasSurface, el: HTMLIFrameElement | null) => void;
};

export type DiagnosticsSlice = {
  diagnosticsByVariant: Record<string, DiagnosticItem[]>;
  selectedDiagByVariant: Record<string, string[]>;
  hoveredDiagKey: string | null;
  snapshottingId: string | null;
  diagnosingId: string | null;
  verifyingId: string | null;

  loadDiagnosticsBatch: (entries: Array<{ id: string; items: DiagnosticItem[] }>) => void;
  setVariantDiagnostics: (variantId: string, items: DiagnosticItem[] | null) => void;
  setDiagnosticSelection: (variantId: string, keys: string[]) => void;
  toggleDiagnosticSelect: (variantId: string, item: DiagnosticItem) => void;
  setHoveredDiagKey: (key: string | null) => void;
  runDiagnostics: (surface: CanvasSurface) => Promise<void>;
  annotateDiagnostic: (variantId: string, d: DiagnosticItem) => void;
  copyDiagnosticsPrompt: (variant: Variant, items: DiagnosticItem[]) => Promise<void>;
  exportDiagnosticsPrompt: (variantId: string, items: DiagnosticItem[]) => void;
};

export type InspectSlice = {
  inspectMode: boolean;
  layoutError: string;
  inspectCapBySurface: Record<string, InspectCapability>;
  measure: MeasureRecord | null;

  setInspectMode: (next: boolean) => void;
  setLayoutError: (msg: string) => void;
  updateSurfaceInspectCap: (surfaceKey: string, cap: InspectCapability) => void;
  toggleInspectMode: () => void;
  setMeasure: (
    next: MeasureRecord | null | ((prev: MeasureRecord | null) => MeasureRecord | null),
  ) => void;
  clearMeasure: () => void;
  inspect: (surface: CanvasSurface, p: Point) => Promise<void>;
  annotateElement: (target: Measure) => void;
};

export type BoardActionsSlice = {
  setViewport: (width?: number, height?: number) => void;
  toggleResponsiveDevice: (id: string) => void;
  saveAsDefaultDevices: () => void;
  resetBoardDevices: () => void;
  prefer: (id: string | null) => void;
  updateVariant: (v: Variant) => void;
  removeVariant: (id: string) => void;
  addManyVariants: (items: Variant[], openCanvas: boolean) => void;
  autoArrangeCanvas: () => void;
  resetCanvasPositions: () => void;
  placeCanvasCard: (id: string, at: Point) => void;
  handleFrameReady: (
    variantId: string,
    variantUrl: string,
    index: number,
    el: HTMLIFrameElement,
  ) => void;

  deleteMark: (id: string) => void;
  createMark: (
    surface: CanvasSurface | null,
    kind: Kind,
    a: Point,
    b: Point,
    canvasSurface?: "canvas",
  ) => void;
  connectMark: (
    surface: CanvasSurface | null,
    fromPart: number,
    tip: Point,
    toPart: number | null,
    box?: { start: Point; end: Point },
    boxKind?: "rectangle" | "ellipse",
    canvasSurface?: "canvas",
  ) => void;
  moveFeedback: (mark: Mark, status: WorkStatus, before?: string | null) => void;
  updateGeometry: (
    id: string,
    start: Point,
    end: Point,
    extra?: Shape[],
    part?: number | "all",
    shapeId?: string,
  ) => void;
  editMark: (mark: Mark) => void;
  saveMarkModal: (m: Mark) => void;
  saveResolutionModal: (body: string) => void;
  markExportSent: (
    ids: string[],
    exportId?: string,
    fingerprints?: Record<string, string>,
    sourceStatuses?: Record<string, WorkStatus>,
    exportSeq?: number,
  ) => void;

  snapshotVariant: (surface: CanvasSurface) => Promise<void>;
  revertVariantToLive: (surface: CanvasSurface) => void;
  verifyMark: (m: Mark) => Promise<void>;
};

export type BoardStoreState = BoardInit &
  BoardHistoryBridge &
  BoardDerivedState &
  UiSlice &
  DiagnosticsSlice &
  InspectSlice &
  BoardActionsSlice & {
    refs: BoardRuntimeRefs;
    _syncHistory: (history: BoardHistoryBridge) => void;
    _syncInit: (init: BoardInit) => void;
  };
