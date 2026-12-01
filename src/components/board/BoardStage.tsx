import { useViewState } from "../common/WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { Hand, Minus, Plus, Scan } from "lucide-react";
import type { Point, Size, Variant } from "../../lib/model";

import { canvasLayout, cardWidth, type Camera } from "../../lib/canvas-layout";
import { CanvasInk, type CanvasInkProps } from "./CanvasInk";
import type { FlowEdge } from "../../lib/routes";

export type BoardView = "canvas" | "single";

function edgeCurve(
  a: Point,
  b: Point,
  cardHA: number,
  cardHB: number,
  bidirectional: boolean,
  reverse: boolean,
  fanOffset: number,
) {
  const acx = a.x + cardWidth / 2;
  const acy = a.y + cardHA / 2;
  const bcx = b.x + cardWidth / 2;
  const bcy = b.y + cardHB / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const avgH = (cardHA + cardHB) / 2;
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
  if (Math.abs(dy) < avgH * 0.45 && Math.abs(dx) > cardWidth * 1.35) {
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
  const sx = right ? a.x + cardWidth : a.x;
  const ex = right ? b.x : b.x + cardWidth;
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
type Props = {
  parked?: boolean;
  view: BoardView;
  displayScale: number | null;
  onScale: (n: number) => void;
  navHost?: HTMLElement | null;
  ink: CanvasInkProps;
  size: Size;
  variants: Variant[];
  positions?: Record<string, Point>;
  flowEdges?: FlowEdge[];
  selected: string;
  hand: boolean;
  onToggleHand: () => void;
  onPlace: (id: string, at: Point) => void;
  onSelect: (id: string) => void;
  onBackground: () => void;
  children: (v: Variant, index: number) => ReactNode;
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

export function BoardStage({
  parked = false,
  view,
  displayScale,
  onScale,
  navHost,
  ink,
  size,
  variants,
  positions,
  flowEdges = [],
  selected,
  hand,
  onToggleHand,
  onPlace,
  onSelect,
  onBackground,
  children,
}: Props) {
  const free = view === "canvas",
    single = view === "single";
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (free || parked) return;
    const el = ref.current?.querySelector<HTMLElement>(".tile .preview-window");
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) onScale(el.clientWidth / size.width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [view, free, parked, size.width, selected, variants.length, onScale]);
  const [viewport, setViewport] = useState({ width: 1, height: 1, header: 44 });
  const [manual, setManual] = useViewState<Camera | null>("canvas.camera", null);
  const [dragCard, setDragCard] = useState<{ id: string; at: Point } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  useLayoutEffect(() => {
    if (!free) {
      gesture.current = null;
      setDragCard(null);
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
  const { locations, cardHeight, cardHeights, left, top, width, height } = canvasLayout(
    variants,
    positions,
    size,
    viewport.header,
    ink.marks,
  );
  const livePositions = new Map<string, Point>(
    variants.map((v, i) => [v.id, dragCard?.id === v.id ? dragCard.at : locations[i]]),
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
  for (const edge of flowEdges) {
    const a = livePositions.get(edge.from);
    const b = livePositions.get(edge.to);
    if (!a || !b) continue;
    const bidirectional = edgeKeys.has(edge.to + "->" + edge.from);
    const reverse = bidirectional && edge.from > edge.to;
    const geom = edgeCurve(
      a,
      b,
      cardHeights.get(edge.from) ?? cardHeight,
      cardHeights.get(edge.to) ?? cardHeight,
      bidirectional,
      reverse,
      fanOffsets.get(edge.id) ?? 0,
    );
    const pillHalf = edge.label ? Math.max(46, edge.label.length * 11 + 18) / 2 : 0;
    fitLeft = Math.min(fitLeft, geom.mx - pillHalf);
    fitRight = Math.max(fitRight, geom.mx + pillHalf);
    fitTop = Math.min(fitTop, geom.minY);
    fitBottom = Math.max(fitBottom, geom.maxY);
  }
  const fitWidth = Math.max(1, fitRight - fitLeft);
  const fitHeight = Math.max(1, fitBottom - fitTop);
  const [paintHost, setPaintHost] = useState<HTMLDivElement | null>(null);
  const penDown = useRef(false);
  // The zoom control sits in the top-right controls bar beside the annotation switch.
  const edge = 12,
    reserved = 0;
  const fit = Math.max(
    0.001,
    Math.min(
      maxZoom,
      (viewport.width - edge * 2) / fitWidth,
      (viewport.height - edge * 2 - reserved) / fitHeight,
    ),
  );
  const camera = manual ?? {
    scale: fit,
    x: (viewport.width - fitWidth * fit) / 2 - fitLeft * fit,
    y: (viewport.height - reserved - fitHeight * fit) / 2 - fitTop * fit,
  };
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  function zoom(factor: number, focus: Point) {
    const old = cameraRef.current;
    const next = zoomAt(
      old,
      focus,
      Math.min(maxZoom, Math.max(Math.min(0.05, old.scale), old.scale * factor)),
    );
    cameraRef.current = next;
    setManual(next);
  }
  useEffect(() => {
    if (!free) return;
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".canvas-navigation") || gesture.current || penDown.current)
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
  }, [free]);

  function start(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (target.closest(".canvas-navigation,.popup-menu")) return;
    const tile = target.closest<HTMLElement>("[data-variant-id]");
    if (free && !hand && e.button === 0 && ink.enabled && target.closest(".canvas-marks")) {
      penDown.current = true;
      setManual(camera);
      return;
    }
    // Outside candidate cards, active drawing tools do nothing (no stray shapes and no accidental pan).
    if (!tile && e.button === 0 && !hand && ink.enabled && ink.tool !== "select") return;
    if (!tile && e.button === 0) onBackground();
    if (!free || !e.isPrimary || gesture.current || (e.button !== 0 && e.button !== 1)) return;
    const moveCard = tile && !hand && e.button === 0;
    if (
      moveCard &&
      (!target.closest(".candidate-head") || target.closest(".card-actions,.candidate-url"))
    )
      return;
    const id = tile?.dataset.variantId;
    const card =
      moveCard && id
        ? { id, origin: locations[variants.findIndex((v) => v.id === id)] }
        : undefined;
    if (card) onSelect(card.id);
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      pointerId: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      camera,
      card,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>, finish = false) {
    const g = gesture.current;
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
      } else if (Math.hypot(dx, dy) > 2) onPlace(g.card.id, at);
    } else setManual({ ...g.camera, x: g.camera.x + dx, y: g.camera.y + dy });
    if (finish) {
      gesture.current = null;
      setDragCard(null);
    }
  }
  const editingId = ink.editing?.id;
  useLayoutEffect(() => {
    if (!free || !editingId) return;
    const m = ink.editing!;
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
  }, [free, editingId, viewport.width, viewport.height]);
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const actionInvScale =
    free && camera.scale < 0.85 ? Math.min(4, Math.max(1, 0.9 / Math.max(0.2, camera.scale))) : 1;
  return (
    <div
      className={
        "board-stage" +
        (parked ? " stage-parked" : "") +
        (free ? " infinite-stage" : displayScale !== null ? " magnified-stage" : "") +
        (free && hand ? " hand-active" : "")
      }
      ref={ref}
      aria-hidden={parked || undefined}
      inert={parked || undefined}
      data-scope-component="BoardStage"
      data-scope-source="src/BoardStage.tsx"
      aria-label={free && !parked ? "無限キャンバス" : undefined}
      onPointerDownCapture={start}
      onPointerMove={(e) => move(e)}
      onPointerUp={(e) => move(e, true)}
      onPointerUpCapture={() => {
        penDown.current = false;
      }}
      onPointerCancelCapture={() => {
        penDown.current = false;
      }}
      onLostPointerCapture={(e) => {
        penDown.current = false;
        if (gesture.current?.pointerId === e.pointerId) {
          gesture.current = null;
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
          (!free && size.height > size.width && displayScale === null ? "portrait-fit " : "") +
          (single || variants.length === 1 ? "single " : "") +
          ((single || variants.length <= 4) && (free || displayScale === null) ? "fit" : "")
        }
        style={
          {
            "--ratio": size.width / size.height,
            "--portrait-wide-cols": single ? 1 : Math.min(4, variants.length),
            "--portrait-narrow-cols": single ? 1 : Math.min(2, variants.length),
            "--portrait-narrow-rows": single ? 1 : Math.min(2, Math.ceil(variants.length / 2)),
            "--tile-width":
              displayScale !== null ? size.width * displayScale + 2 + "px" : undefined,
            "--rows": single ? 1 : Math.ceil(variants.length / 2),
            "--action-inv-scale": actionInvScale > 1 ? String(actionInvScale) : undefined,
            transform: free
              ? "translate(" + camera.x + "px," + camera.y + "px) scale(" + camera.scale + ")"
              : undefined,
          } as CSSProperties
        }
      >
        {variants.map((v, i) => {
          const at = dragCard?.id === v.id ? dragCard.at : locations[i];
          return (
            <div
              key={v.id}
              className={single && selected !== v.id ? "parked" : "tile"}
              data-variant-id={v.id}
              style={
                free
                  ? { left: at.x, top: at.y, width: cardWidth, zIndex: selected === v.id ? 1 : 0 }
                  : undefined
              }
            >
              {children(v, i)}
            </div>
          );
        })}
        {free && flowEdges.length > 0 && (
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
            {flowEdges.map((edge) => {
              const a = livePositions.get(edge.from);
              const b = livePositions.get(edge.to);
              if (!a || !b) return null;
              const bidirectional = edgeKeys.has(edge.to + "->" + edge.from);
              const reverse = bidirectional && edge.from > edge.to;
              const geom = edgeCurve(
                a,
                b,
                cardHeights.get(edge.from) ?? cardHeight,
                cardHeights.get(edge.to) ?? cardHeight,
                bidirectional,
                reverse,
                fanOffsets.get(edge.id) ?? 0,
              );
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
      {free && (
        <div
          className={"canvas-marks" + (ink.tool === "select" ? " selectable" : "")}
          ref={setPaintHost}
        />
      )}
      {!parked &&
        free &&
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
      {!parked &&
        free &&
        navHost &&
        createPortal(
          <div className="canvas-navigation" role="group" aria-label="キャンバス操作">
            <button
              className="icon tiny"
              title="手のひらで移動"
              aria-label="手のひらで移動"
              aria-pressed={hand}
              onClick={onToggleHand}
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
              title="すべての候補を画面に収める"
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
