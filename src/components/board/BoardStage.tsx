import { useViewState } from "../common/viewSession";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, PointerEvent } from "react";
import { Hand, Minus, Plus, Scan } from "lucide-react";
import { nextMarkNumber, type Point } from "../../lib/model";
import { cardWidth, surfaceCanvasLayout, type Camera } from "../../lib/canvas-layout";
import { autoFlowLayout, flowPositions, mergeFlowEdges, type FlowEdge } from "../../lib/routes";
import { useBoardStore } from "../../store/boardStore";
import type { BoardView } from "../../store/types";
import { CanvasInk, type CanvasInkProps } from "./CanvasInk";
import { Preview } from "./Preview";

export type { BoardView };

function edgeCurve({
  a,
  b,
  cardWA,
  cardWB,
  cardHA,
  cardHB,
  bidirectional,
  reverse,
  fanOffset,
}: {
  a: Point;
  b: Point;
  cardWA: number;
  cardWB: number;
  cardHA: number;
  cardHB: number;
  bidirectional: boolean;
  reverse: boolean;
  fanOffset: number;
}) {
  const acx = a.x + cardWA / 2;
  const acy = a.y + cardHA / 2;
  const bcx = b.x + cardWB / 2;
  const bcy = b.y + cardHB / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const avgH = (cardHA + cardHB) / 2;
  const avgW = (cardWA + cardWB) / 2;
  const sign = reverse ? -1 : 1;

  // Vertical hierarchy (top -> bottom or bottom -> top) when cards are clearly on different rows.
  if (Math.abs(dy) >= avgH * 0.7) {
    const down = dy >= 0;
    const biOffset = bidirectional ? sign * 28 : 0;
    const sx = acx + fanOffset + biOffset;
    const ex = bcx + biOffset;
    const sy = down ? a.y + cardHA : a.y;
    const ey = down ? b.y : b.y + cardHB;
    const span = Math.abs(ey - sy);
    const bend = Math.max(56, Math.min(180, span * 0.55));
    const c1y = sy + (down ? bend : -bend);
    const c2y = ey + (down ? -bend : bend);
    const t = fanOffset !== 0 ? (down ? 0.62 : 0.38) : 0.5;
    const mt = 1 - t;
    const mx = mt * mt * mt * sx + 3 * mt * mt * t * sx + 3 * mt * t * t * ex + t * t * t * ex;
    const my = mt * mt * mt * sy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey;
    return {
      d: `M ${sx} ${sy} C ${sx} ${c1y}, ${ex} ${c2y}, ${ex} ${ey}`,
      sx,
      sy,
      mx,
      my,
      minY: Math.min(sy, ey, my - 14),
      maxY: Math.max(sy, ey, my + 14),
    };
  }

  // Same horizontal strip with an intermediate screen between A and B: arch over top / under bottom.
  if (Math.abs(dy) < avgH * 0.45 && Math.abs(dx) > avgW * 1.35) {
    const archOver = dx >= 0;
    const sx = acx + (archOver ? 24 : -24);
    const ex = bcx + (archOver ? -24 : 24);
    const sy = archOver ? a.y : a.y + cardHA;
    const ey = archOver ? b.y : b.y + cardHB;
    const lift = Math.min(220, 76 + Math.abs(dx) * 0.08);
    const cy = archOver ? Math.min(sy, ey) - lift : Math.max(sy, ey) + lift;
    const my = (sy + ey) * 0.125 + cy * 0.75;
    return {
      d: `M ${sx} ${sy} C ${sx} ${cy}, ${ex} ${cy}, ${ex} ${ey}`,
      sx,
      sy,
      mx: (sx + ex) / 2,
      my,
      minY: Math.min(sy, ey, my - 16),
      maxY: Math.max(sy, ey, my + 16),
    };
  }

  const right = dx >= 0;
  const offset = bidirectional ? sign * 28 : 0;
  const sx = right ? a.x + cardWA : a.x;
  const ex = right ? b.x : b.x + cardWB;
  const sy = acy + offset + fanOffset * 0.35;
  const ey = bcy + offset;
  const bend = Math.max(48, Math.min(200, Math.abs(ex - sx) * 0.45));
  const c1x = sx + (right ? bend : -bend);
  const c2x = ex + (right ? -bend : bend);
  const my = (sy + ey) / 2;
  return {
    d: `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ey}, ${ex} ${ey}`,
    sx,
    sy,
    mx: (sx + ex) / 2,
    my,
    minY: Math.min(sy, ey, my - 14),
    maxY: Math.max(sy, ey, my + 14),
  };
}

type Gesture = {
  pointerId: number;
  start: Point;
  camera: Camera;
  card?: { id: string; origin: Point };
};

const maxZoom = 4;

function zoomAt(camera: Camera, focus: Point, scale: number): Camera {
  const factor = scale / camera.scale;
  return {
    scale,
    x: focus.x - (focus.x - camera.x) * factor,
    y: focus.y - (focus.y - camera.y) * factor,
  };
}

export function BoardStage({ navHost }: { navHost?: HTMLElement | null }) {
  const view = useBoardStore((s) => s.normalizedView);
  const isResponsiveCanvas = useBoardStore((s) => s.isResponsiveCanvas);
  const currentId = useBoardStore((s) => s.current.id);
  const activeResponsiveIds = useBoardStore((s) => s.activeResponsiveIds);
  const displayScale = useBoardStore((s) => s.displayScale);
  const setActualScale = useBoardStore((s) => s.setActualScale);
  const size = useBoardStore((s) => s.config.viewport);
  const surfaces = useBoardStore((s) => s.surfaces);
  const normalSurfaces = useBoardStore((s) => s.normalSurfaces);
  const board = useBoardStore((s) => s.board);
  const visibleMarks = useBoardStore((s) => s.visibleMarks);
  const initialPositions = useBoardStore((s) => s.initialPositions);
  const baseConfigEdges = useBoardStore((s) => s.baseConfig.edges);
  const flowLayout = useBoardStore((s) => s.flowLayout);
  const showFlowLines = useBoardStore((s) => s.showFlowLines);
  const rawFlowEdges = useBoardStore((s) => s.flowEdges);
  const selectedSurfaceKey = useBoardStore((s) => s.selectedSurfaceKey);
  const hand = useBoardStore((s) => s.hand);
  const annotate = useBoardStore((s) => s.annotate);
  const tab = useBoardStore((s) => s.tab);
  const tool = useBoardStore((s) => s.tool);
  const color = useBoardStore((s) => s.color);
  const markId = useBoardStore((s) => s.markId);
  const modal = useBoardStore((s) => s.modal);

  const toggleHand = useBoardStore((s) => s.toggleHand);
  const selectSurface = useBoardStore((s) => s.selectSurface);
  const clearSelectionAndTool = useBoardStore((s) => s.clearSelectionAndTool);
  const placeCanvasCard = useBoardStore((s) => s.placeCanvasCard);
  const createMark = useBoardStore((s) => s.createMark);
  const connectMark = useBoardStore((s) => s.connectMark);
  const setPendingConnect = useBoardStore((s) => s.setPendingConnect);
  const setEditingInteracting = useBoardStore((s) => s.setEditingInteracting);
  const chooseTool = useBoardStore((s) => s.chooseTool);
  const setMarkId = useBoardStore((s) => s.setMarkId);
  const updateGeometry = useBoardStore((s) => s.updateGeometry);
  const editMark = useBoardStore((s) => s.editMark);

  const layoutMode = isResponsiveCanvas ? "strip" : "grid";
  const resetCameraKey = isResponsiveCanvas
    ? currentId + ":" + activeResponsiveIds.join(",")
    : undefined;
  const draggableCards = !isResponsiveCanvas;
  const parkedSurfaces = isResponsiveCanvas ? normalSurfaces : undefined;
  const positions = isResponsiveCanvas
    ? undefined
    : (board.canvasPositions ??
      initialPositions ??
      (flowLayout
        ? baseConfigEdges?.length
          ? autoFlowLayout(
              board.variants,
              mergeFlowEdges(board.variants, baseConfigEdges, []),
              size,
            )
          : flowPositions(board.variants, size)
        : undefined));
  const flowEdges = !isResponsiveCanvas && showFlowLines ? rawFlowEdges : [];

  const adding = modal?.type === "mark" ? (modal.adding ?? null) : null;
  const editingCanvas =
    modal?.type === "mark" && modal.mark.surface === "canvas" ? modal.mark : null;

  const ink: CanvasInkProps = {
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
    nextNumber: nextMarkNumber(board.marks),
    onCreate: (kind, a, b) => createMark(null, kind, a, b, "canvas"),
    onConnect: (fromPart, tip, toPart, box, boxKind) =>
      connectMark(null, fromPart, tip, toPart, box, boxKind, "canvas"),
    onPendingConnectChange: setPendingConnect,
    onInteractingChange: setEditingInteracting,
    onDisarm: () => (modal?.type === "mark" ? undefined : chooseTool("select")),
    onSelect: setMarkId,
    onGeometry: updateGeometry,
    onEditMark: editMark,
  };

  const free = view === "canvas",
    single = view === "single",
    isStrip = layoutMode === "strip";
  const selectedSurface = surfaces.find((s) => s.surfaceKey === selectedSurfaceKey) ?? surfaces[0];
  const singleSize = single && selectedSurface ? selectedSurface.viewport : size;
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (free) return;
    const el = ref.current?.querySelector<HTMLElement>(".tile .preview-window");
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setActualScale(el.clientWidth / singleSize.width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [view, free, singleSize.width, selectedSurfaceKey, surfaces.length, setActualScale]);

  const [viewport, setViewport] = useState({ width: 1, height: 1, header: 44 });
  const [gridManual, setGridManual] = useViewState<Camera | null>("canvas.camera", null);
  const [stripManualState, setStripManualState] = useState<{
    key: string | undefined;
    camera: Camera;
  } | null>(null);
  const stripManual =
    isStrip && stripManualState && stripManualState.key === resetCameraKey
      ? stripManualState.camera
      : null;
  const setStripManual = useCallback(
    (next: Camera | null) =>
      setStripManualState(next ? { key: resetCameraKey, camera: next } : null),
    [resetCameraKey],
  );
  const manual = isStrip ? stripManual : gridManual;
  const setManual = isStrip ? setStripManual : setGridManual;

  const [dragCard, setDragCard] = useState<{ id: string; at: Point } | null>(null);
  const activeDragCard = free ? dragCard : null;
  const gestureRef = useRef<Gesture | null>(null);

  useLayoutEffect(() => {
    if (!free) {
      gestureRef.current = null;
      return;
    }
    const el = ref.current!;
    const resize = () =>
      setViewport({
        width: el.clientWidth,
        height: el.clientHeight,
        header: (el.querySelector<HTMLElement>(".candidate-head")?.offsetHeight ?? 42) + 2,
      });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [free]);

  const { locations, cardHeight, cardHeights, cardWidths, left, top, width, height } =
    surfaceCanvasLayout(
      surfaces,
      isStrip ? undefined : positions,
      size,
      viewport.header,
      isStrip ? [] : ink.marks,
      layoutMode,
    );

  const livePositions = new Map<string, Point>(
    surfaces.map((s, i) => [
      s.surfaceKey,
      activeDragCard?.id === s.surfaceKey ? activeDragCard.at : locations[i],
    ]),
  );
  const edgeKeys = new Set(flowEdges.map((e) => e.from + "->" + e.to));
  // Spread outgoing anchor points along the source edge ordered by destination X so hub fan-outs stay clean.
  const fanOffsets = new Map<string, number>();
  const bySource = new Map<string, FlowEdge[]>();
  for (const e of flowEdges) {
    const list = bySource.get(e.from) ?? [];
    list.push(e);
    bySource.set(e.from, list);
  }
  for (const list of bySource.values()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort(
      (u, v) => (livePositions.get(u.to)?.x ?? 0) - (livePositions.get(v.to)?.x ?? 0),
    );
    const spread = Math.min(cardWidth * 0.6, (sorted.length - 1) * 90);
    sorted.forEach((e, idx) => {
      fanOffsets.set(e.id, -spread / 2 + (spread * idx) / (sorted.length - 1));
    });
  }

  let fitLeft = left,
    fitTop = top,
    fitRight = left + width,
    fitBottom = top + height;
  const computedEdges = flowEdges.flatMap((edge) => {
    const a = livePositions.get(edge.from);
    const b = livePositions.get(edge.to);
    if (!a || !b) return [];
    const bidirectional = edgeKeys.has(edge.to + "->" + edge.from);
    const reverse = bidirectional && edge.from > edge.to;
    const geom = edgeCurve({
      a,
      b,
      cardWA: cardWidths.get(edge.from) ?? cardWidth,
      cardWB: cardWidths.get(edge.to) ?? cardWidth,
      cardHA: cardHeights.get(edge.from) ?? cardHeight,
      cardHB: cardHeights.get(edge.to) ?? cardHeight,
      bidirectional,
      reverse,
      fanOffset: fanOffsets.get(edge.id) ?? 0,
    });
    const pillHalf = edge.label ? Math.max(46, edge.label.length * 11 + 18) / 2 : 0;
    fitLeft = Math.min(fitLeft, geom.mx - pillHalf);
    fitRight = Math.max(fitRight, geom.mx + pillHalf);
    fitTop = Math.min(fitTop, geom.minY);
    fitBottom = Math.max(fitBottom, geom.maxY);
    return [{ edge, geom }];
  });
  const fitWidth = Math.max(1, fitRight - fitLeft);
  const fitHeight = Math.max(1, fitBottom - fitTop);
  const [paintHost, setPaintHost] = useState<HTMLDivElement | null>(null);
  const penDownRef = useRef(false);

  const edge = isStrip ? 24 : 12;
  const maxFitScale = isStrip ? 1.15 : maxZoom;
  const fit = Math.max(
    isStrip ? 0.05 : 0.001,
    Math.min(
      maxFitScale,
      (viewport.width - edge * 2) / fitWidth,
      (viewport.height - edge * 2) / fitHeight,
    ),
  );
  const camera = manual ?? {
    scale: fit,
    x: (viewport.width - fitWidth * fit) / 2 - fitLeft * fit,
    y: (viewport.height - fitHeight * fit) / 2 - fitTop * fit,
  };
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const zoom = useCallback(
    (factor: number, focus: Point) => {
      const old = cameraRef.current;
      const next = zoomAt(
        old,
        focus,
        Math.min(maxZoom, Math.max(Math.min(0.05, old.scale), old.scale * factor)),
      );
      cameraRef.current = next;
      setManual(next);
    },
    [setManual],
  );

  useEffect(() => {
    if (!free) return;
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      if (
        (e.target as Element).closest(".canvas-navigation") ||
        gestureRef.current ||
        penDownRef.current
      )
        return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      zoom(Math.exp(-Math.max(-400, Math.min(400, e.deltaY * units)) * 0.002), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [free, zoom]);

  function start(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (target.closest(".canvas-navigation,.popup-menu")) return;
    const tile = target.closest<HTMLElement>("[data-surface-key]");
    if (
      free &&
      !isStrip &&
      !hand &&
      e.button === 0 &&
      ink.enabled &&
      target.closest(".canvas-marks")
    ) {
      penDownRef.current = true;
      setManual(camera);
      return;
    }
    // Outside candidate cards, active drawing tools do nothing (no stray shapes and no accidental pan).
    if (!tile && e.button === 0 && !hand && ink.enabled && ink.tool !== "select") return;
    if (!tile && e.button === 0) clearSelectionAndTool();
    if (!free || !e.isPrimary || gestureRef.current || (e.button !== 0 && e.button !== 1)) return;
    const moveCard = tile && !hand && e.button === 0;
    if (moveCard && !draggableCards) return;
    if (
      moveCard &&
      (!target.closest(".candidate-head") || target.closest(".card-actions,.candidate-url"))
    )
      return;
    const key = tile?.dataset.surfaceKey;
    const idx = key ? surfaces.findIndex((s) => s.surfaceKey === key) : -1;
    const card = moveCard && key && idx >= 0 ? { id: key, origin: locations[idx] } : undefined;
    if (card) selectSurface(card.id);
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    gestureRef.current = {
      pointerId: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      camera,
      card,
    };
  }

  function move(e: PointerEvent<HTMLDivElement>, finish = false) {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.start.x,
      dy = e.clientY - g.start.y;
    if (g.card) {
      const at = {
        x: g.card.origin.x + dx / g.camera.scale,
        y: g.card.origin.y + dy / g.camera.scale,
      };
      if (!finish) {
        setManual(g.camera);
        setDragCard({ id: g.card.id, at });
      } else if (Math.hypot(dx, dy) > 2) placeCanvasCard(g.card.id, at);
    } else setManual({ ...g.camera, x: g.camera.x + dx, y: g.camera.y + dy });
    if (finish) {
      gestureRef.current = null;
      setDragCard(null);
    }
  }

  const editingId = ink.editing?.id;
  const editingMarkRef = useRef(ink.editing);
  editingMarkRef.current = ink.editing;
  useLayoutEffect(() => {
    if (!free || isStrip || !editingId) return;
    const m = editingMarkRef.current;
    if (!m) return;
    const at = cameraRef.current;
    const x = (m.start.x + m.end.x) / 2,
      y = (m.start.y + m.end.y) / 2;
    if (
      x * at.scale + at.x < 0 ||
      x * at.scale + at.x > viewport.width ||
      y * at.scale + at.y < 0 ||
      y * at.scale + at.y > viewport.height
    ) {
      setManual({
        scale: at.scale,
        x: viewport.width / 2 - x * at.scale,
        y: viewport.height / 2 - y * at.scale,
      });
    }
  }, [free, isStrip, editingId, viewport.width, viewport.height, setManual]);

  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const actionInvScale =
    free && camera.scale < 0.85 ? Math.min(4, Math.max(1, 0.9 / Math.max(0.2, camera.scale))) : 1;

  return (
    <div
      className={
        "board-stage" +
        (free ? " infinite-stage" : displayScale !== null ? " magnified-stage" : "") +
        (isStrip ? " responsive-canvas-stage" : "") +
        (free && hand ? " hand-active" : "")
      }
      ref={ref}
      data-scope-component="BoardStage"
      data-scope-source="src/components/board/BoardStage.tsx"
      aria-label={free ? (isStrip ? "レスポンシブ同時チェック" : "無限キャンバス") : undefined}
      onPointerDownCapture={start}
      onPointerMove={(e) => move(e)}
      onPointerUp={(e) => move(e, true)}
      onPointerUpCapture={() => {
        penDownRef.current = false;
      }}
      onPointerCancelCapture={() => {
        penDownRef.current = false;
      }}
      onLostPointerCapture={(e) => {
        penDownRef.current = false;
        if (gestureRef.current?.pointerId === e.pointerId) {
          gestureRef.current = null;
          setDragCard(null);
        }
      }}
      style={
        free
          ? {
              backgroundPosition: camera.x + "px " + camera.y + "px",
              backgroundSize:
                Math.max(8, 24 * camera.scale) + "px " + Math.max(8, 24 * camera.scale) + "px",
            }
          : undefined
      }
    >
      <div
        className={
          "board-grid " +
          (!free && singleSize.height > singleSize.width && displayScale === null
            ? "portrait-fit "
            : "") +
          (single || surfaces.length === 1 ? "single " : "") +
          ((single || surfaces.length <= 4 || isStrip) && (free || displayScale === null)
            ? "fit"
            : "")
        }
        style={
          {
            "--ratio": singleSize.width / singleSize.height,
            "--portrait-wide-cols": single ? 1 : Math.min(4, surfaces.length),
            "--portrait-narrow-cols": single ? 1 : Math.min(2, surfaces.length),
            "--portrait-narrow-rows": single ? 1 : Math.min(2, Math.ceil(surfaces.length / 2)),
            "--tile-width":
              displayScale !== null ? singleSize.width * displayScale + 2 + "px" : undefined,
            "--rows": single ? 1 : Math.ceil(surfaces.length / 2),
            "--action-inv-scale": actionInvScale > 1 ? String(actionInvScale) : undefined,
            transform: free
              ? "translate(" + camera.x + "px," + camera.y + "px) scale(" + camera.scale + ")"
              : undefined,
          } as CSSProperties
        }
      >
        {[
          // Keep parked surfaces first so normal candidate iframes never shift DOM index
          // (and never reload their live state) when toggling responsive expansion.
          ...(parkedSurfaces ?? []).map((surface, i) => ({
            surface,
            index: i,
            parked: true,
            isSelected: false,
            at: undefined as Point | undefined,
          })),
          ...surfaces.map((surface, i) => {
            const isSelected = selectedSurfaceKey === surface.surfaceKey;
            return {
              surface,
              index: i,
              parked: single && !isSelected,
              isSelected,
              at: activeDragCard?.id === surface.surfaceKey ? activeDragCard.at : locations[i],
            };
          }),
        ].map(({ surface, index, parked, isSelected, at }) => (
          <div
            key={surface.surfaceKey}
            className={parked ? "parked" : "tile"}
            aria-hidden={parked || undefined}
            data-surface-key={surface.surfaceKey}
            data-variant-id={surface.variantId}
            data-responsive-device={surface.deviceId}
            style={
              !parked && free && at
                ? {
                    left: at.x,
                    top: at.y,
                    width: surface.cardWidth,
                    zIndex: isSelected ? 1 : 0,
                  }
                : undefined
            }
          >
            <Preview surface={surface} index={index} parked={parked} />
          </div>
        ))}
        {free && !isStrip && flowEdges.length > 0 && (
          <svg className="flow-links-layer" aria-label="画面間の遷移線">
            <defs>
              <marker
                id="scope-flow-arrow"
                viewBox="0 0 12 12"
                refX="10"
                refY="6"
                markerWidth="8"
                markerHeight="8"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 10.5 6 L 1 10.5 z" fill="#7c56e8" />
              </marker>
            </defs>
            {computedEdges.map(({ edge, geom }) => {
              const pillW = Math.max(46, edge.label.length * 11 + 18);
              return (
                <g
                  key={edge.id}
                  className="flow-edge"
                  data-flow-from={edge.from}
                  data-flow-to={edge.to}
                >
                  <path className="flow-edge-halo" d={geom.d} />
                  <path className="flow-edge-line" d={geom.d} markerEnd="url(#scope-flow-arrow)" />
                  <circle className="flow-edge-dot" cx={geom.sx} cy={geom.sy} r={5} />
                  {edge.label && (
                    <g transform={`translate(${geom.mx}, ${geom.my})`}>
                      <rect
                        className="flow-edge-pill"
                        x={-pillW / 2}
                        y={-12}
                        width={pillW}
                        height={24}
                        rx={12}
                      />
                      <text className="flow-edge-label" y={4} textAnchor="middle">
                        {edge.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {free && !isStrip && (
        <div
          className={
            "canvas-marks" + (ink.tool === "select" || Boolean(ink.editing) ? " selectable" : "")
          }
          ref={setPaintHost}
        />
      )}
      {free &&
        !isStrip &&
        ink.enabled &&
        !hand &&
        paintHost &&
        (ink.marks.length > 0 || !!ink.editing) && (
          <CanvasInk
            ink={{ ...ink, tool: ink.editing ? ink.tool : "select" }}
            camera={camera}
            size={viewport}
            host={paintHost}
          />
        )}
      {free &&
        navHost &&
        createPortal(
          <div className="canvas-navigation" role="group" aria-label="キャンバス操作">
            <button
              className="icon tiny"
              title="手のひらで移動"
              aria-label="手のひらで移動"
              aria-pressed={hand}
              onClick={toggleHand}
            >
              <Hand />
            </button>
            <button
              className="icon tiny"
              aria-label="縮小"
              title="縮小"
              onClick={() => zoom(1 / 1.25, center)}
            >
              <Minus />
            </button>
            <output aria-label="ズーム倍率">{Math.round(camera.scale * 100)}%</output>
            <button
              className="icon tiny"
              aria-label="拡大"
              title="拡大"
              onClick={() => zoom(1.25, center)}
            >
              <Plus />
            </button>
            <button
              className="fit-canvas"
              aria-label="全体表示"
              title={isStrip ? "すべての端末を画面に収める" : "すべての候補を画面に収める"}
              onClick={() => setManual(null)}
            >
              <Scan size={14} />
              <span className="fit-label">全体表示</span>
            </button>
          </div>,
          navHost,
        )}
    </div>
  );
}
