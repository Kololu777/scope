import { Fragment, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, CSSProperties } from "react";
import type { Mark, Point, Shape, Tool, PageView, Size, Measure } from "./model";
import { partLabel, visibleMark } from "./model";

function ShapeView({
  mark,
  shape,
  part,
  active,
}: {
  mark: Mark;
  shape: Shape;
  part: number;
  active: boolean;
}) {
  const { start: a, end: b, kind } = shape;
  if (kind === "arrow") {
    const head = "head-" + mark.id + (part ? "-" + part : "");
    return (
      <svg className="arrow-layer" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        <defs>
          <marker
            id={head}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10Z" fill={mark.color} />
          </marker>
        </defs>
        <line
          x1={a.x * 1000}
          y1={a.y * 1000}
          x2={b.x * 1000}
          y2={b.y * 1000}
          stroke={mark.color}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          markerEnd={"url(#" + head + ")"}
          data-hit={mark.id}
          data-part={part}
        />
      </svg>
    );
  }
  return (
    <div
      className={"shape " + kind}
      style={
        {
          "--ink": mark.color,
          left: Math.min(a.x, b.x) * 100 + "%",
          top: Math.min(a.y, b.y) * 100 + "%",
          width: Math.abs(a.x - b.x) * 100 + "%",
          height: Math.abs(a.y - b.y) * 100 + "%",
        } as CSSProperties
      }
      data-hit={mark.id}
      data-part={part}
    >
      {mark.variant === null &&
        ["top", "right", "bottom", "left"].map((edge) => (
          <span key={edge} className={"outer-edge " + edge} />
        ))}
      {active && ["nw", "ne", "sw", "se"].map((corner) => <i key={corner} data-handle={corner} />)}
    </div>
  );
}
export function Graphic({ mark, active = false }: { mark: Mark; active?: boolean }) {
  const { start: a, end: b, color, kind, num, body } = mark;
  const l = Math.min(a.x, b.x),
    t = Math.min(a.y, b.y);
  const pointStyle = {
    left: a.x * 100 + "%",
    top: a.y * 100 + "%",
    "--ink": color,
  } as CSSProperties;
  const boxed = kind === "rectangle" || kind === "ellipse";
  return (
    <div className={"graphic " + (active ? "active" : "")} aria-hidden="true">
      {(boxed || kind === "arrow") && (
        <ShapeView mark={mark} shape={{ kind, start: a, end: b }} part={0} active={active} />
      )}
      {mark.extra?.map((shape, i) => {
        const box = shape.kind !== "arrow";
        return (
          <Fragment key={i}>
            <ShapeView mark={mark} shape={shape} part={i + 1} active={active} />
            <span
              className="mark-pin part-pin"
              style={
                {
                  "--ink": color,
                  left: (box ? Math.min(shape.start.x, shape.end.x) : shape.start.x) * 100 + "%",
                  top: (box ? Math.min(shape.start.y, shape.end.y) : shape.start.y) * 100 + "%",
                } as CSSProperties
              }
              data-hit={mark.id}
              data-part={i + 1}
            >
              {partLabel(num, i + 1)}
            </span>
          </Fragment>
        );
      })}
      {kind === "text" && (
        <span className="canvas-text" style={pointStyle} data-hit={mark.id} data-part={0}>
          {body || "テキスト"}
        </span>
      )}
      <span
        className={"mark-pin " + (kind === "comment" ? "comment-pin" : "")}
        style={{
          ...pointStyle,
          left: (boxed ? l : a.x) * 100 + "%",
          top: (boxed ? t : a.y) * 100 + "%",
        }}
        data-hit={mark.id}
      >
        {num}
      </span>
    </div>
  );
}

type Props = {
  paintTo?: HTMLElement;
  nextNumber?: number;
  marks: Mark[];
  view: PageView;
  size: Size;
  tool: Tool;
  color: string;
  selected: string | null;
  variant: string | null;
  inspect: boolean;
  measurement: Measure | null;
  onSelect: (id: string | null) => void;
  onDisarm: () => void;
  onInspect: (p: Point) => void;
  onCreate: (kind: Exclude<Tool, "select">, a: Point, b: Point) => void;
  onGeometry: (id: string, start: Point, end: Point, extra?: Shape[]) => void;
  onEditMark: (mark: Mark) => void;
};

type Part = number | "all";
function moveSpan<T extends { start: Point; end: Point }>(
  span: T,
  dx: number,
  dy: number,
  corner?: string,
): T {
  if (!corner)
    return {
      ...span,
      start: { x: span.start.x + dx, y: span.start.y + dy },
      end: { x: span.end.x + dx, y: span.end.y + dy },
    };
  const left = Math.min(span.start.x, span.end.x),
    right = Math.max(span.start.x, span.end.x);
  const top = Math.min(span.start.y, span.end.y),
    bottom = Math.max(span.start.y, span.end.y);
  return {
    ...span,
    start: {
      x: left + (corner.endsWith("w") ? dx : 0),
      y: top + (corner.startsWith("n") ? dy : 0),
    },
    end: {
      x: right + (corner.endsWith("e") ? dx : 0),
      y: bottom + (corner.startsWith("s") ? dy : 0),
    },
  };
}
// A figure moves or resizes alone. The number pin carries the whole annotation.
function transformMark(mark: Mark, dx: number, dy: number, corner?: string, part: Part = "all") {
  const touched = (i: number) => part === "all" || part === i;
  return {
    ...(touched(0) ? moveSpan(mark, dx, dy, corner) : mark),
    extra: mark.extra?.map((s, i) => (touched(i + 1) ? moveSpan(s, dx, dy, corner) : s)),
  };
}
export function Overlay(p: Props) {
  const [draft, setDraft] = useState<Mark | null>(null);
  const gesture = useRef<{
    start: Point;
    mark?: Mark;
    corner?: string;
    part: Part;
    pin: boolean;
    wasSelected: boolean;
    id: number;
  } | null>(null);
  function point(e: ReactPointerEvent<HTMLDivElement>): Point {
    const r = e.currentTarget.getBoundingClientRect(),
      clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  }
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || gesture.current) return;
    const a = point(e);
    if (p.inspect) {
      p.onInspect(a);
      return;
    }
    const id = (e.target as Element).closest("[data-hit]")?.getAttribute("data-hit");
    const mark = p.tool === "select" ? p.marks.find((m) => m.id === id) : undefined;
    if (p.tool === "select") {
      p.onSelect(mark?.id ?? null);
      if (!mark) return;
    }
    const partAttr = (e.target as Element).closest("[data-part]")?.getAttribute("data-part");
    gesture.current = {
      start: a,
      mark,
      // A single-figure mark keeps moving as one piece from any of its handles.
      part: mark?.extra?.length && partAttr != null ? Number(partAttr) : "all",
      pin: (e.target as Element).matches(".mark-pin:not(.part-pin)"),
      wasSelected: !!mark && mark.id === p.selected,
      corner: (e.target as Element).getAttribute("data-handle") ?? undefined,
      id: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const b = point(e);
    if (g.mark) {
      const m = visibleMark(g.mark, p.view, p.size);
      if (!m) return;
      setDraft(transformMark(m, b.x - g.start.x, b.y - g.start.y, g.corner, g.part));
    } else if (p.tool !== "select")
      setDraft({
        id: "draft",
        num: p.nextNumber ?? p.marks.length + 1,
        variant: p.variant,
        kind: p.tool,
        start: g.start,
        end: b,
        color: p.color,
        body: "",
      });
  }
  function up(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    setDraft(null);
    const b = point(e);
    if (g.mark) {
      const dx = b.x - g.start.x,
        dy = b.y - g.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.004) {
        const recorded = g.mark.viewport ?? p.size;
        const next = transformMark(
          g.mark,
          (dx * p.size.width) / recorded.width,
          (dy * p.size.height) / recorded.height,
          g.corner,
          g.part,
        );
        p.onGeometry(next.id, next.start, next.end, next.extra);
      } else if ((g.mark.kind === "rectangle" || g.mark.kind === "ellipse") && g.pin)
        p.onEditMark(g.mark);
      else if (g.wasSelected && !g.corner) p.onSelect(null);
      return;
    }
    if (p.tool === "select") return;
    const pointTool = p.tool === "comment" || p.tool === "text";
    const r = e.currentTarget.getBoundingClientRect();
    if (!pointTool && Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height) < 4) {
      p.onDisarm();
      return;
    }
    p.onCreate(p.tool, g.start, pointTool ? g.start : b);
  }
  const r = p.measurement?.rect;
  const selected = p.marks.find((m) => m.id === p.selected),
    bubble = selected && visibleMark(selected, p.view, p.size);
  const graphics = (
    <>
      {p.marks
        .filter((m) => m.id !== draft?.id)
        .map((m) => {
          const v = visibleMark(m, p.view, p.size);
          return v && <Graphic key={m.id} mark={v} active={p.selected === m.id} />;
        })}
      {draft && <Graphic mark={draft} />}
      {!draft &&
        !p.inspect &&
        p.tool === "select" &&
        selected &&
        selected.kind !== "rectangle" &&
        selected.kind !== "ellipse" &&
        bubble && (
          <button
            className="comment-bubble"
            style={{
              left: "clamp(4px," + bubble.start.x * 100 + "%,calc(100% - 162px))",
              top: "clamp(4px,calc(" + bubble.start.y * 100 + "% + 12px),calc(100% - 62px))",
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => p.onEditMark(selected)}
          >
            <span>{selected.body || "注釈を編集"}</span>
            <Pencil size={12} />
          </button>
        )}
      {p.inspect && r && (
        <div
          className="element-highlight"
          style={{
            left: (r.x / p.size.width) * 100 + "%",
            top: (r.y / p.size.height) * 100 + "%",
            width: (r.width / p.size.width) * 100 + "%",
            height: (r.height / p.size.height) * 100 + "%",
          }}
        >
          <span>
            {p.measurement?.tag} · {r.width} × {r.height}
          </span>
        </div>
      )}
    </>
  );
  return (
    <div
      className={"overlay " + (p.tool === "select" && !p.inspect ? "select-mode" : "draw-mode")}
      aria-label="注釈レイヤー"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        gesture.current = null;
        setDraft(null);
      }}
    >
      {p.paintTo ? createPortal(graphics, p.paintTo) : graphics}
    </div>
  );
}
