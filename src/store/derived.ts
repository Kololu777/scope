import { proportionalHeight } from "../components/board/ViewportPicker";
import {
  inFeedbackView,
  letter,
  shapeKinds,
  type Board,
  type Config,
  type FeedbackView,
  type InspectCapability,
  type Mark,
} from "../lib/model";
import { deviceCatalog, resolveActiveDevices, resolveDefaultDeviceIds } from "../lib/responsive";
import { buildNormalSurfaces, buildResponsiveSurfaces, responsiveSurfaceKey } from "../lib/surface";
import type { BoardDerivedState, BoardView, DraftSnapshot, Modal } from "./types";

export function inspectCapabilityLabel(cap: InspectCapability, short = false): string {
  if (cap.state === "ready") {
    if (cap.source === "snapshot") return short ? "DOM マップ" : "静止画DOMマップ";
    if (cap.source === "electron") return short ? "Electron 接続" : "Electron 接続済";
    if (cap.source === "bridge") return short ? "ブリッジ接続" : "ブリッジ接続済";
    return "同一オリジン";
  }
  if (cap.state === "unavailable") {
    return short
      ? "DOM 未接続"
      : "別オリジン・ブリッジ未接続のため使用できません（静止画＋DOM解析に切替で利用可能）";
  }
  return short ? "確認中…" : "DOM 接続を確認中…";
}

export function makeMarkModal(mark: Mark, existing: boolean): Extract<Modal, { type: "mark" }> {
  return {
    type: "mark",
    mark,
    ...(existing ? { openedMark: mark } : {}),
    existing,
    adding: shapeKinds.find((k) => k === mark.kind),
  };
}

export function editDraftGeometry(
  draft: Extract<Modal, { type: "mark" }>,
  mark: Mark,
  prevBodyOverride?: string,
): Extract<Modal, { type: "mark" }> {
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

export function stepDraftGeometry(old: Modal, direction: "undo" | "redo"): Modal {
  if (old?.type !== "mark") return old;
  const source = direction === "undo" ? old.geometryHistory : old.geometryFuture;
  if (!source?.length) return old;
  const target = source.at(-1)!;
  const currentSnap: DraftSnapshot = {
    start: old.mark.start,
    end: old.mark.end,
    extra: old.mark.extra,
    target: old.mark.target,
    body: old.mark.body,
  };
  return {
    ...old,
    geometryHistory:
      direction === "undo" ? source.slice(0, -1) : [...(old.geometryHistory ?? []), currentSnap],
    geometryFuture:
      direction === "undo" ? [...(old.geometryFuture ?? []), currentSnap] : source.slice(0, -1),
    mark: {
      ...old.mark,
      start: target.start,
      end: target.end,
      extra: target.extra,
      target: target.target,
      body: target.body,
    },
  };
}

type DerivedInputs = {
  baseConfig: Config;
  rawBoard: Board;
  recommendations: Record<string, { url: string; width: number }>;
  feedbackView: FeedbackView;
  selected: string;
  defaultDeviceTick: number;
  view: BoardView;
  responsiveCanvas: boolean;
  activeDevice: string;
  inspectCapBySurface: Record<string, InspectCapability>;
};

const LOADING_CAP: InspectCapability = { state: "loading", source: null };

export function computeDerived(
  next: DerivedInputs,
  prev?: DerivedInputs & BoardDerivedState,
): BoardDerivedState {
  // 1. Viewport + config
  const sameViewportInputs =
    prev &&
    prev.baseConfig === next.baseConfig &&
    prev.rawBoard === next.rawBoard &&
    prev.recommendations === next.recommendations;

  let automaticWidth: number;
  let config: Config;
  let board: Board;

  if (sameViewportInputs) {
    automaticWidth = prev.automaticWidth;
    config = prev.config;
    board = prev.board;
  } else {
    const widths = next.rawBoard.variants.map((v) =>
      next.recommendations[v.id]?.url === v.url ? next.recommendations[v.id].width : 0,
    );
    automaticWidth = widths.every(Boolean) ? Math.max(...widths) : next.baseConfig.viewport.width;
    const width = next.rawBoard.previewWidth ?? automaticWidth;
    const height =
      next.rawBoard.previewHeight ?? proportionalHeight(width, next.baseConfig.viewport);

    config =
      prev &&
      prev.baseConfig === next.baseConfig &&
      prev.config.viewport.width === width &&
      prev.config.viewport.height === height
        ? prev.config
        : { ...next.baseConfig, viewport: { width, height } };

    const resized =
      width !== next.baseConfig.viewport.width || height !== next.baseConfig.viewport.height;
    const marks = next.rawBoard.marks.map((m) => {
      const viewport =
        resized && m.variant !== null ? (m.viewport ?? next.baseConfig.viewport) : m.viewport;
      const verification =
        m.lastExportId && m.verification?.exportId !== m.lastExportId ? undefined : m.verification;
      return viewport === m.viewport && verification === m.verification
        ? m
        : { ...m, viewport, verification };
    });
    const computedBoard = marks.some((m, i) => m !== next.rawBoard.marks[i])
      ? { ...next.rawBoard, marks }
      : next.rawBoard;
    board = prev && prev.board === computedBoard ? prev.board : computedBoard;
  }

  // 2. visibleMarks
  const visibleMarks =
    prev && prev.board === board && prev.feedbackView === next.feedbackView
      ? prev.visibleMarks
      : board.marks.filter((m) => inFeedbackView(m, next.feedbackView));

  // 3. current variant
  const current =
    prev && prev.board === board && prev.selected === next.selected
      ? prev.current
      : (board.variants.find((v) => v.id === next.selected) ?? board.variants[0]);

  // 4. Responsive devices
  const catalogDevices =
    prev && prev.baseConfig.responsive === next.baseConfig.responsive
      ? prev.catalogDevices
      : deviceCatalog(config.responsive);

  const defaultDeviceIds =
    prev &&
    prev.catalogDevices === catalogDevices &&
    prev.baseConfig.responsive === next.baseConfig.responsive &&
    prev.defaultDeviceTick === next.defaultDeviceTick
      ? prev.defaultDeviceIds
      : resolveDefaultDeviceIds(catalogDevices, config.responsive);

  const sameActiveDevicesInputs =
    prev &&
    prev.catalogDevices === catalogDevices &&
    prev.board.responsiveDevices === board.responsiveDevices &&
    prev.defaultDeviceIds === defaultDeviceIds;

  const activeResponsiveDevices = sameActiveDevicesInputs
    ? prev.activeResponsiveDevices
    : resolveActiveDevices(catalogDevices, board.responsiveDevices, defaultDeviceIds);

  const activeResponsiveIds = sameActiveDevicesInputs
    ? prev.activeResponsiveIds
    : activeResponsiveDevices.map((d) => d.id);

  const differsFromDefault = sameActiveDevicesInputs
    ? prev.differsFromDefault
    : activeResponsiveIds.length !== defaultDeviceIds.length ||
      activeResponsiveIds.some((id, i) => id !== defaultDeviceIds[i]);

  // 5. View & surfaces
  const normalizedView: BoardView = next.view === "single" ? "single" : "canvas";
  const isResponsiveCanvas = normalizedView === "canvas" && next.responsiveCanvas;

  const resolvedActiveDevice = activeResponsiveDevices.some((d) => d.id === next.activeDevice)
    ? next.activeDevice
    : activeResponsiveDevices[0].id;

  const normalSurfaces =
    prev && prev.board.variants === board.variants && prev.config.viewport === config.viewport
      ? prev.normalSurfaces
      : buildNormalSurfaces(board.variants, config.viewport, letter);

  const surfaces =
    prev &&
    prev.isResponsiveCanvas === isResponsiveCanvas &&
    prev.current === current &&
    prev.activeResponsiveDevices === activeResponsiveDevices &&
    prev.normalSurfaces === normalSurfaces
      ? prev.surfaces
      : isResponsiveCanvas
        ? buildResponsiveSurfaces(current, activeResponsiveDevices)
        : normalSurfaces;

  const selectedSurfaceKey = isResponsiveCanvas
    ? responsiveSurfaceKey(current.id, resolvedActiveDevice)
    : current.id;

  const activeSurface =
    prev && prev.surfaces === surfaces && prev.selectedSurfaceKey === selectedSurfaceKey
      ? prev.activeSurface
      : (surfaces.find((s) => s.surfaceKey === selectedSurfaceKey) ?? surfaces[0]);

  // 6. activeInspectCap
  let activeInspectCap: InspectCapability;
  if (
    prev &&
    prev.isResponsiveCanvas === isResponsiveCanvas &&
    prev.inspectCapBySurface === next.inspectCapBySurface &&
    prev.selectedSurfaceKey === selectedSurfaceKey &&
    prev.surfaces === surfaces &&
    prev.current.id === current.id
  ) {
    activeInspectCap = prev.activeInspectCap;
  } else if (isResponsiveCanvas) {
    const preferred = next.inspectCapBySurface[selectedSurfaceKey];
    if (preferred?.state === "ready") {
      activeInspectCap = preferred;
    } else {
      const anyReady = surfaces
        .map((s) => next.inspectCapBySurface[s.surfaceKey])
        .find((c) => c?.state === "ready");
      activeInspectCap = anyReady ?? preferred ?? LOADING_CAP;
    }
  } else {
    activeInspectCap = next.inspectCapBySurface[current.id] ?? LOADING_CAP;
  }

  return {
    automaticWidth,
    config,
    board,
    visibleMarks,
    current,
    catalogDevices,
    defaultDeviceIds,
    activeResponsiveDevices,
    activeResponsiveIds,
    differsFromDefault,
    normalizedView,
    isResponsiveCanvas,
    resolvedActiveDevice,
    normalSurfaces,
    surfaces,
    selectedSurfaceKey,
    activeSurface,
    activeInspectCap,
  };
}
