import {
  colors,
  shapeKinds,
  type FeedbackView,
  type Mark,
  type PageView,
  type Tool,
  type Variant,
} from "../lib/model";
import { mergeFlowEdges } from "../lib/routes";
import type { CanvasSurface } from "../lib/surface";
import { makeMarkModal, stepDraftGeometry } from "./derived";
import type { BoardInit, BoardStoreState, BoardView, Modal, UiSlice } from "./types";

export type SliceSet = (
  partial: Partial<BoardStoreState> | ((state: BoardStoreState) => Partial<BoardStoreState>),
) => void;
export type SliceGet = () => BoardStoreState;

export type ViewStateSnapshot = {
  "grid.scale": number | null;
  feedbackView: FeedbackView;
  candidate: string;
  mark: string | null;
  tool: Tool;
  annotate: boolean;
  tab: "notes" | "diagnostics";
  view: BoardView;
  "canvas.responsive": boolean;
  "canvas.flowLines": boolean;
  modal: Modal;
  hand: boolean;
  inspector: boolean;
  color: string;
};

export function createUiSlice(
  set: SliceSet,
  get: SliceGet,
  init: BoardInit,
  initialVariants: Variant[],
  pendingView: Map<string, unknown> | undefined,
  defaultDeviceId: string,
): UiSlice {
  function readPending<T>(key: string, fallback: () => T): T {
    if (pendingView?.has(key)) return pendingView.get(key) as T;
    return fallback();
  }

  const rawTab = readPending<string>("tab", () => "notes");

  return {
    displayScale: readPending<number | null>("grid.scale", () => null),
    feedbackView: readPending<FeedbackView>("feedbackView", () => {
      const f = new URLSearchParams(location.search).get("feedback");
      return f === "done" || f === "all" ? f : "open";
    }),
    selected: readPending<string>("candidate", () => {
      const requested = new URLSearchParams(location.search).get("candidate");
      return requested && initialVariants.some((v) => v.id === requested)
        ? requested
        : initialVariants[0].id;
    }),
    markId: readPending<string | null>(
      "mark",
      () => new URLSearchParams(location.search).get("mark") || null,
    ),
    tool: readPending<Tool>("tool", () => "select"),
    annotate: readPending<boolean>("annotate", () => init.defaultAnnotate),
    tab: rawTab === "diagnostics" ? "diagnostics" : "notes",
    view: readPending<BoardView>(
      "view",
      () => init.defaultView ?? (init.baseConfig.variants.length === 1 ? "single" : "canvas"),
    ),
    responsiveCanvas: readPending<boolean>("canvas.responsive", () => false),
    showFlowLines: readPending<boolean>("canvas.flowLines", () => true),
    modal: readPending<Modal>("modal", () => null),
    hand: readPending<boolean>("hand", () => false),
    inspector: readPending<boolean>("inspector", () => true),
    color: readPending<string>("color", () => colors[0]),

    actualScale: 1,
    flowEdges: mergeFlowEdges(initialVariants, init.baseConfig.edges, []),
    activeDevice: defaultDeviceId,
    viewsBySurface: {},
    pendingConnect: false,
    editingInteracting: false,
    layoutNotice: null,
    savedDefaultMsg: false,
    flowScanTick: 0,
    defaultDeviceTick: 0,
    recommendations: {},
    arranging: false,

    notify: (text, undoable = false) => set({ layoutNotice: { text, undoable } }),
    clearLayoutNotice: () => set({ layoutNotice: null }),
    resetMarkInteraction: () => set({ pendingConnect: false, editingInteracting: false }),

    showView: (next) => set({ hand: false, view: next }),
    toggleAnnotate: () => set((s) => ({ hand: false, markId: null, annotate: !s.annotate })),
    toggleResponsiveCanvas: () => set((s) => ({ responsiveCanvas: !s.responsiveCanvas })),
    setResponsiveCanvas: (next) => set({ responsiveCanvas: next }),
    toggleShowFlowLines: () => set((s) => ({ showFlowLines: !s.showFlowLines })),
    setFlowEdges: (edges) => set({ flowEdges: edges }),
    bumpFlowScanTick: () => set((s) => ({ flowScanTick: s.flowScanTick + 1 })),
    setDisplayScale: (scale) => set({ displayScale: scale }),
    setActualScale: (scale) => set({ actualScale: scale }),
    setFeedbackView: (next) => set({ feedbackView: next }),
    filterFeedback: (next) => set({ markId: null, feedbackView: next }),

    activate: (id) => {
      const s = get();
      if (s.current.id !== id) {
        s.refs.measureToken++;
        set({ selected: id, measure: null, layoutError: "", markId: null });
      } else {
        set({ selected: id });
      }
    },

    setMarkId: (id) => set({ markId: id }),
    setTool: (tool) => set({ tool }),
    setAnnotate: (next) => set({ annotate: next }),
    setTab: (tab) => set({ tab }),
    setModal: (next) =>
      set((s) => ({
        modal: typeof next === "function" ? next(s.modal) : next,
      })),
    openMarkModal: (mark: Mark, existing: boolean) => set({ modal: makeMarkModal(mark, existing) }),
    undoDraftGeometry: () => set((s) => ({ modal: stepDraftGeometry(s.modal, "undo") })),
    redoDraftGeometry: () => set((s) => ({ modal: stepDraftGeometry(s.modal, "redo") })),

    setHand: (next) => set({ hand: next }),
    toggleHand: () => set((s) => ({ markId: null, tool: "select", hand: !s.hand })),
    setInspector: (next) => set({ inspector: next }),
    setColor: (color) => set({ color }),
    setActiveDevice: (deviceId) => set({ activeDevice: deviceId }),

    viewChange: (surface: CanvasSurface, v: PageView) => {
      const s = get();
      const prev = s.viewsBySurface[surface.surfaceKey];
      if (prev?.href === v.href && prev.scroll.x === v.scroll.x && prev.scroll.y === v.scroll.y) {
        return;
      }
      const clearMeasure =
        prev &&
        prev.href !== v.href &&
        s.measure?.id === surface.variantId &&
        (s.measure.deviceId ?? undefined) === surface.deviceId;
      set({
        viewsBySurface: { ...s.viewsBySurface, [surface.surfaceKey]: v },
        ...(clearMeasure ? { measure: null } : {}),
      });
    },

    setPendingConnect: (pending) => set({ pendingConnect: pending }),
    setEditingInteracting: (interacting) => set({ editingInteracting: interacting }),

    chooseTool: (t) => {
      const s = get();
      if (s.modal?.type === "mark") {
        const kind = shapeKinds.find((k) => k === t);
        set({
          hand: false,
          modal: { ...s.modal, adding: kind },
        });
        return;
      }
      set({
        hand: false,
        inspectMode: false,
        markId: null,
        tool: t,
        tab: "notes",
        annotate: true,
      });
    },

    disarm: () => {
      if (get().modal?.type === "mark") return;
      set({ markId: null, tool: "select" });
    },

    clearSelectionAndTool: () => set({ markId: null, tool: "select" }),

    handleEscape: () => set({ hand: false, inspectMode: false, tool: "select", markId: null }),

    openDiagnosticsTab: (surface) => {
      if (surface) {
        if (surface.deviceId) get().setActiveDevice(surface.deviceId);
        else get().activate(surface.variantId);
      }
      set({ tab: "diagnostics", inspector: true });
    },

    selectSurface: (surfaceKey) => {
      const s = get();
      const found = s.surfaces.find((item) => item.surfaceKey === surfaceKey);
      if (!found) return;
      if (found.deviceId) s.setActiveDevice(found.deviceId);
      else s.activate(found.variantId);
    },

    registerFrame: (surface, el) => {
      const { frames, responsiveFrames } = get().refs;
      if (el) {
        frames.set(surface.surfaceKey, el);
        if (surface.deviceId) responsiveFrames.set(surface.deviceId, el);
      } else {
        frames.delete(surface.surfaceKey);
        if (surface.deviceId) responsiveFrames.delete(surface.deviceId);
      }
    },
  };
}
