import { useViewState } from "./WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { Hand, Minus, Plus, Scan } from "lucide-react";
import type { Point, Size, Variant } from "./model";

import { canvasLayout, cardWidth, type Camera } from "./canvas-layout";
import { CanvasInk, type CanvasInkProps } from "./CanvasInk";

export type BoardView = "grid" | "single" | "canvas";

type Gesture = {
  pointerId: number;
  start: Point;
  camera: Camera;
  card?: { id: string; origin: Point };
};
type Props = {
  view: BoardView;
  displayScale: number | null;
  onScale: (n: number) => void;
  ink: CanvasInkProps;
  size: Size;
  variants: Variant[];
  positions?: Record<string, Point>;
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
  view,
  displayScale,
  onScale,
  ink,
  size,
  variants,
  positions,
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
    if (free) return;
    const el = ref.current?.querySelector<HTMLElement>(".tile .preview-window");
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) onScale(el.clientWidth / size.width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [view, free, size.width, selected, variants.length, onScale]);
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
  const { locations, left, top, width, height } = canvasLayout(
    variants,
    positions,
    size,
    viewport.header,
    ink.marks,
  );
  const [paintHost, setPaintHost] = useState<HTMLDivElement | null>(null);
  const penDown = useRef(false);
  const fit = Math.max(
    0.001,
    Math.min(1, (viewport.width - 38) / width, (viewport.height - 68) / height),
  );
  const camera = manual ?? {
    scale: fit,
    x: (viewport.width - width * fit) / 2 - left * fit,
    y: (viewport.height - 38 - height * fit) / 2 - top * fit,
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
    if (target.closest(".canvas-navigation")) return;
    const tile = target.closest<HTMLElement>("[data-variant-id]");
    if (
      free &&
      !hand &&
      e.button === 0 &&
      ink.enabled &&
      (target.closest(".canvas-marks") ||
        (target.closest(".canvas-paper") && ink.tool !== "select"))
    ) {
      penDown.current = true;
      setManual(camera);
      return;
    }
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
  return (
    <div
      className={
        "board-stage" +
        (free ? " infinite-stage" : displayScale !== null ? " magnified-stage" : "") +
        (free && hand ? " hand-active" : "") +
        (free && !hand && ink.enabled && ink.tool !== "select" ? " canvas-drawing" : "")
      }
      ref={ref}
      data-scope-component="BoardStage"
      data-scope-source="src/BoardStage.tsx"
      aria-label={free ? "無限キャンバス" : undefined}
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
          (variants.length <= 4 && (free || displayScale === null) ? "fit" : "")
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
      </div>
      {free && (
        <div
          className={"canvas-marks" + (ink.tool === "select" ? " selectable" : "")}
          ref={setPaintHost}
        />
      )}
      {free && ink.enabled && !hand && paintHost && (
        <CanvasInk ink={ink} camera={camera} size={viewport} host={paintHost} />
      )}
      {free && (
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
            title="すべての候補を画面に収める"
            onClick={() => setManual(null)}
          >
            <Scan size={14} />
            全体表示
          </button>
        </div>
      )}
    </div>
  );
}
