import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, CSSProperties, RefObject } from "react";
import type { DiagnosticItem, Mark, Point, Shape, Tool, PageView, Size, Measure } from "./model";
import {
  displayPartLabel,
  isConnectorShape,
  rayBoxEdge,
  syncMarkConnectors,
  visibleMark,
} from "./model";

function ShapeView({
  mark,
  shape,
  part,
  active,
  editableMove = false,
  arrowSource = false,
  outerGlow = false,
}: {
  mark: Mark;
  shape: Shape;
  part: number;
  active: boolean;
  editableMove?: boolean;
  arrowSource?: boolean;
  outerGlow?: boolean;
}) {
  const { start: a, end: b, kind } = shape;
  if (kind === "arrow") {
    const head = "head-" + mark.id + (part ? "-" + part : "");
    const showHandles = active && !isConnectorShape(shape);
    return (
      <>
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
        {showHandles && (
          <>
            <span
              className="arrow-handle"
              style={
                {
                  "--ink": mark.color,
                  left: a.x * 100 + "%",
                  top: a.y * 100 + "%",
                } as CSSProperties
              }
              data-hit={mark.id}
              data-part={part}
              data-handle="start"
            />
            <span
              className="arrow-handle"
              style={
                {
                  "--ink": mark.color,
                  left: b.x * 100 + "%",
                  top: b.y * 100 + "%",
                } as CSSProperties
              }
              data-hit={mark.id}
              data-part={part}
              data-handle="end"
            />
          </>
        )}
      </>
    );
  }
  return (
    <div
      className={
        "shape " +
        kind +
        (editableMove ? " is-editable-move" : "") +
        (arrowSource ? " is-arrow-source" : "") +
        (outerGlow ? " is-outer-glow" : "")
      }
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

export function Graphic({
  mark,
  active = false,
  editableMove = false,
  arrowSource = false,
  glowPart = null,
}: {
  mark: Mark;
  active?: boolean;
  editableMove?: boolean;
  arrowSource?: boolean;
  glowPart?: number | null;
}) {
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
        <ShapeView
          mark={mark}
          shape={{ kind, start: a, end: b }}
          part={0}
          active={active}
          editableMove={editableMove && boxed}
          arrowSource={arrowSource && boxed}
          outerGlow={glowPart === 0}
        />
      )}
      {mark.extra?.map((shape, i) => {
        const box = shape.kind !== "arrow";
        const connector = isConnectorShape(shape);
        const part = i + 1;
        return (
          <Fragment key={i}>
            <ShapeView
              mark={mark}
              shape={shape}
              part={part}
              active={active}
              editableMove={editableMove && box}
              arrowSource={arrowSource && box}
              outerGlow={glowPart === part}
            />
            {!connector && (
              <span
                className={"mark-pin part-pin" + (box ? " box-pin" : "")}
                style={
                  {
                    "--ink": color,
                    left: (box ? Math.min(shape.start.x, shape.end.x) : shape.start.x) * 100 + "%",
                    top: (box ? Math.min(shape.start.y, shape.end.y) : shape.start.y) * 100 + "%",
                  } as CSSProperties
                }
                data-hit={mark.id}
                data-part={part}
              >
                {displayPartLabel(mark, part)}
              </span>
            )}
          </Fragment>
        );
      })}
      {kind === "text" && (
        <span className="canvas-text" style={pointStyle} data-hit={mark.id} data-part={0}>
          {body || "テキスト"}
        </span>
      )}
      <span
        className={
          "mark-pin" +
          (boxed ? " box-pin" : "") +
          (kind === "comment" ? " comment-pin" : "") +
          (kind === "comment" && glowPart === 0 ? " is-outer-glow" : "")
        }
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
  editingMarkId?: string | null;
  variant: string | null;
  inspect: boolean;
  diagnosticsMode?: boolean;
  highlightedDiagnostic?: DiagnosticItem | null;
  measurement: Measure | null;
  measurementView?: PageView;
  onSelect: (id: string | null) => void;
  onDisarm: () => void;
  onInspect: (p: Point) => void;
  onCreate: (kind: Exclude<Tool, "select">, a: Point, b: Point) => void;
  onConnect?: (
    fromPart: number,
    tip: Point,
    toPart: number | null,
    box?: { start: Point; end: Point },
    boxKind?: "rectangle" | "ellipse",
  ) => void;
  onPendingConnectChange?: (pending: boolean) => void;
  onInteractingChange?: (interacting: boolean) => void;
  onGeometry: (
    id: string,
    start: Point,
    end: Point,
    extra?: Shape[],
    part?: number | "all",
    shapeId?: string,
  ) => void;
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
  if (corner === "start")
    return {
      ...span,
      start: { x: span.start.x + dx, y: span.start.y + dy },
    };
  if (corner === "end")
    return {
      ...span,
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
  return syncMarkConnectors({
    ...(touched(0) ? moveSpan(mark, dx, dy, corner) : mark),
    extra: mark.extra?.map((s, i) => (touched(i + 1) ? moveSpan(s, dx, dy, corner) : s)),
  });
}

type MarkBox = { part: number; kind: "rectangle" | "ellipse"; start: Point; end: Point };

function markBoxes(mark: Mark): MarkBox[] {
  const list: MarkBox[] = [];
  if (mark.kind === "rectangle" || mark.kind === "ellipse")
    list.push({ part: 0, kind: mark.kind, start: mark.start, end: mark.end });
  mark.extra?.forEach((s, i) => {
    if (s.kind === "rectangle" || s.kind === "ellipse")
      list.push({ part: i + 1, kind: s.kind, start: s.start, end: s.end });
  });
  return list;
}

function pointInBox(p: Point, box: { start: Point; end: Point }, padX = 0, padY = 0) {
  const minX = Math.min(box.start.x, box.end.x) - padX;
  const maxX = Math.max(box.start.x, box.end.x) + padX;
  const minY = Math.min(box.start.y, box.end.y) - padY;
  const maxY = Math.max(box.start.y, box.end.y) + padY;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

function hitMarkBox(mark: Mark, p: Point, padX = 0, padY = 0) {
  const boxes = markBoxes(mark);
  for (let i = boxes.length - 1; i >= 0; i--) {
    if (pointInBox(p, boxes[i], padX, padY)) return boxes[i];
  }
  return undefined;
}

type OuterSide = "top" | "right" | "bottom" | "left" | "ring";

type OuterHit = {
  part: number;
  targetKind: "rectangle" | "ellipse";
  side: OuterSide;
  /** Floating dot position offset slightly outside the edge/pin (normalized 0..1). */
  dot: Point;
};

/**
 * FigJam/Miro-inspired outer offset ring around every box (and comment pin) of the edited mark:
 * triggers ONLY outside the box (4..26px away) and away from corners (>= 13px) so
 * corner resize and interior move never collide with connector pulling.
 */
function findOuterPerimeter(
  mark: Mark,
  p: Point,
  rect: { width: number; height: number },
): OuterHit | null {
  if (!rect.width || !rect.height) return null;
  const px = p.x * rect.width;
  const py = p.y * rect.height;
  let best: (OuterHit & { dist: number }) | null = null;

  for (const box of markBoxes(mark)) {
    const minX = Math.min(box.start.x, box.end.x) * rect.width;
    const maxX = Math.max(box.start.x, box.end.x) * rect.width;
    const minY = Math.min(box.start.y, box.end.y) * rect.height;
    const maxY = Math.max(box.start.y, box.end.y) * rect.height;

    if (px >= minX && px <= maxX && py >= minY && py <= maxY) continue;

    const corners = [
      [minX, minY],
      [maxX, minY],
      [minX, maxY],
      [maxX, maxY],
    ];
    if (corners.some(([cx, cy]) => Math.hypot(px - cx, py - cy) < 13)) continue;

    const clampedX = Math.max(minX, Math.min(maxX, px));
    const clampedY = Math.max(minY, Math.min(maxY, py));
    const dist = Math.hypot(px - clampedX, py - clampedY);
    if (dist < 4 || dist > 26) continue;

    const nx = (px - clampedX) / Math.max(1e-3, dist);
    const ny = (py - clampedY) / Math.max(1e-3, dist);
    const side: OuterSide =
      Math.abs(nx) >= Math.abs(ny) ? (nx >= 0 ? "right" : "left") : ny >= 0 ? "bottom" : "top";
    const offset = 14;
    const dotX = Math.max(0.01, Math.min(0.99, (clampedX + nx * offset) / rect.width));
    const dotY = Math.max(0.01, Math.min(0.99, (clampedY + ny * offset) / rect.height));
    const candidate = {
      part: box.part,
      targetKind: box.kind,
      side,
      dot: { x: dotX, y: dotY },
      dist,
    };
    if (!best || candidate.dist < best.dist) best = candidate;
  }

  // Comment pin outer ring: lets users pull a callout arrow + box directly from around the pin.
  if (mark.kind === "comment") {
    const cx = mark.start.x * rect.width;
    const cy = mark.start.y * rect.height;
    const dist = Math.hypot(px - cx, py - cy);
    if (dist >= 13 && dist <= 34) {
      const nx = (px - cx) / Math.max(1e-3, dist);
      const ny = (py - cy) / Math.max(1e-3, dist);
      const offset = 20;
      const candidate = {
        part: 0,
        targetKind: "rectangle" as const,
        side: "ring" as const,
        dot: {
          x: Math.max(0.01, Math.min(0.99, (cx + nx * offset) / rect.width)),
          y: Math.max(0.01, Math.min(0.99, (cy + ny * offset) / rect.height)),
        },
        dist,
      };
      if (!best || candidate.dist < best.dist) best = candidate;
    }
  }

  return best
    ? { part: best.part, targetKind: best.targetKind, side: best.side, dot: best.dot }
    : null;
}

function sourceSpanFor(mark: Mark, part: number): { start: Point; end: Point } | undefined {
  if (part === 0) return { start: mark.start, end: mark.end };
  const extra = mark.extra?.[part - 1];
  return extra ? { start: extra.start, end: extra.end } : undefined;
}

function sameSizeBoxAt(from: { start: Point; end: Point } | undefined, center: Point) {
  const rawW = from ? Math.abs(from.end.x - from.start.x) : 0;
  const rawH = from ? Math.abs(from.end.y - from.start.y) : 0;
  const w = rawW >= 0.03 ? rawW : 0.18;
  const h = rawH >= 0.03 ? rawH : 0.16;
  const x = Math.max(0.005, Math.min(1 - w - 0.005, center.x - w / 2));
  const y = Math.max(0.005, Math.min(1 - h - 0.005, center.y - h / 2));
  return { start: { x, y }, end: { x: x + w, y: y + h } };
}

type HighlightPlacement = {
  vertical: "top" | "bottom" | "inside";
  left: number;
  top?: number;
};

const HIGHLIGHT_OUTLINE = 2;

function HighlightBox({
  rect,
  label,
  className = "element-highlight",
  size,
  overlayRef,
}: {
  rect: Size & Point;
  label: string;
  className?: string;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  const r = rect;
  const labelRef = useRef<HTMLSpanElement>(null);
  const [placement, setPlacement] = useState<HighlightPlacement>({
    vertical: "top",
    left: -HIGHLIGHT_OUTLINE,
  });

  useLayoutEffect(() => {
    const update = () => {
      const overlay = overlayRef.current;
      const labelEl = labelRef.current;
      if (!overlay || !labelEl || !size.width || !size.height) return;

      const ow = overlay.clientWidth;
      const oh = overlay.clientHeight;
      if (!ow || !oh) return;

      const bw = labelEl.offsetWidth;
      const bh = labelEl.offsetHeight;
      const boxLeft = (r.x / size.width) * ow;
      const boxTop = (r.y / size.height) * oh;
      const boxRight = ((r.x + r.width) / size.width) * ow;
      const boxBottom = ((r.y + r.height) / size.height) * oh;

      let vertical: HighlightPlacement["vertical"] = "top";
      let top: number | undefined;
      if (boxTop >= bh + HIGHLIGHT_OUTLINE && boxTop - HIGHLIGHT_OUTLINE <= oh) {
        vertical = "top";
      } else if (oh - boxBottom >= bh + HIGHLIGHT_OUTLINE && boxBottom + HIGHLIGHT_OUTLINE >= 0) {
        vertical = "bottom";
      } else {
        vertical = "inside";
        const clampedTop = Math.min(Math.max(0, boxTop), Math.max(0, oh - bh));
        top = clampedTop - boxTop;
      }

      const edgeOffset = vertical === "inside" ? 0 : HIGHLIGHT_OUTLINE;
      let desiredLeft = boxLeft - edgeOffset;
      if (desiredLeft + bw > ow) {
        desiredLeft = boxRight + edgeOffset - bw;
      }
      const clampedLeft = Math.min(Math.max(0, desiredLeft), Math.max(0, ow - bw));
      const left = clampedLeft - boxLeft;

      setPlacement((prev) =>
        prev.vertical === vertical && prev.left === left && prev.top === top
          ? prev
          : { vertical, left, top },
      );
    };

    update();
    const overlay = overlayRef.current;
    if (!overlay || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, [overlayRef, r.x, r.y, r.width, r.height, label, size.width, size.height]);

  return (
    <div
      className={className}
      style={{
        left: (r.x / size.width) * 100 + "%",
        top: (r.y / size.height) * 100 + "%",
        width: (r.width / size.width) * 100 + "%",
        height: (r.height / size.height) * 100 + "%",
      }}
    >
      <span
        ref={labelRef}
        data-placement={placement.vertical}
        style={{
          left: placement.left + "px",
          ...(placement.top !== undefined ? { top: placement.top + "px" } : {}),
        }}
      >
        {label}
      </span>
    </div>
  );
}

function ElementHighlight({
  measurement,
  measurementView,
  currentView,
  size,
  overlayRef,
}: {
  measurement: Measure;
  measurementView?: PageView;
  currentView: PageView;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  const dx =
    measurement.fixed || !measurementView ? 0 : measurementView.scroll.x - currentView.scroll.x;
  const dy =
    measurement.fixed || !measurementView ? 0 : measurementView.scroll.y - currentView.scroll.y;
  const r = {
    x: measurement.rect.x + dx,
    y: measurement.rect.y + dy,
    width: measurement.rect.width,
    height: measurement.rect.height,
  };
  return (
    <HighlightBox
      rect={r}
      label={`${measurement.tag} · ${r.width} × ${r.height}`}
      size={size}
      overlayRef={overlayRef}
    />
  );
}

function DiagnosticHighlight({
  diagnostic,
  currentView,
  size,
  overlayRef,
}: {
  diagnostic: DiagnosticItem;
  currentView: PageView;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  if (!diagnostic.rect || diagnostic.rect.width <= 0 || diagnostic.rect.height <= 0) return null;
  const dx = diagnostic.view ? diagnostic.view.scroll.x - currentView.scroll.x : 0;
  const dy = diagnostic.view ? diagnostic.view.scroll.y - currentView.scroll.y : 0;
  const r = {
    x: diagnostic.rect.x + dx,
    y: diagnostic.rect.y + dy,
    width: diagnostic.rect.width,
    height: diagnostic.rect.height,
  };
  const sev =
    diagnostic.severity === "error" ? "ERR" : diagnostic.severity === "warning" ? "WARN" : "INFO";
  return (
    <HighlightBox
      rect={r}
      label={`${sev} · ${diagnostic.kind} · ${Math.round(r.width)} × ${Math.round(r.height)}`}
      className={"element-highlight diag-highlight " + diagnostic.severity}
      size={size}
      overlayRef={overlayRef}
    />
  );
}

type PendingConnect = {
  markId: string;
  fromPart: number;
  targetKind: "rectangle" | "ellipse";
  tip: Point;
};

export function Overlay(p: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [pullLine, setPullLine] = useState<{
    fromPart: number;
    targetKind: "rectangle" | "ellipse";
    end: Point;
  } | null>(null);
  const [pendingConnect, setPendingConnect] = useState<PendingConnect | null>(null);
  const [outerHover, setOuterHover] = useState<OuterHit | null>(null);
  const gesture = useRef<{
    start: Point;
    mark?: Mark;
    corner?: string;
    part: Part;
    shapeId?: string;
    pin: boolean;
    wasSelected: boolean;
    editingDrag?: boolean;
    connectFrom?: number;
    connectKind?: "rectangle" | "ellipse";
    pendingBox?: boolean;
    id: number;
  } | null>(null);

  function abortGesture() {
    const g = gesture.current;
    if (g && overlayRef.current?.hasPointerCapture?.(g.id)) {
      overlayRef.current.releasePointerCapture(g.id);
    }
    gesture.current = null;
    setDraft(null);
    setPullLine(null);
    setOuterHover(null);
  }

  // Pressing Escape during an active drag aborts the move/draw immediately and prevents commit on pointerup.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const g = gesture.current;
      if (!g) return;
      const wasEditing = !!g.editingDrag;
      abortGesture();
      if (!wasEditing) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const editingMark = p.editingMarkId ? p.marks.find((m) => m.id === p.editingMarkId) : undefined;
  const editingVisible = editingMark ? visibleMark(editingMark, p.view, p.size) : null;
  const editingBoxes = editingVisible ? markBoxes(editingVisible) : [];
  const isArrowConnectMode =
    !!editingVisible &&
    !!p.onConnect &&
    !p.inspect &&
    p.tool === "arrow" &&
    editingBoxes.length > 0;
  const isOuterConnectMode =
    !!editingVisible &&
    !!p.onConnect &&
    !p.inspect &&
    (p.tool === "rectangle" ||
      p.tool === "ellipse" ||
      (editingVisible.kind === "comment" && p.tool === "select"));
  const canConnect = isOuterConnectMode || isArrowConnectMode;
  const activePending =
    pendingConnect && editingVisible && pendingConnect.markId === editingVisible.id
      ? pendingConnect
      : null;

  const onPendingChange = p.onPendingConnectChange;
  useEffect(() => {
    onPendingChange?.(!!activePending);
    return () => onPendingChange?.(false);
  }, [activePending, onPendingChange]);

  const isInteracting = !!editingMark && (!!pullLine || !!activePending || !!draft);
  const onInteractingChange = p.onInteractingChange;
  useEffect(() => {
    onInteractingChange?.(isInteracting);
    return () => onInteractingChange?.(false);
  }, [isInteracting, onInteractingChange]);

  useEffect(() => {
    if (!canConnect && pendingConnect) setPendingConnect(null);
    if (!isOuterConnectMode && outerHover) setOuterHover(null);
  }, [canConnect, pendingConnect, isOuterConnectMode, outerHover]);

  // Escape cancels a landed arrow tip without closing the open editor; Enter places same-size box.
  useEffect(() => {
    if (!activePending || !editingVisible || !p.onConnect) return;
    const onKey = (e: KeyboardEvent) => {
      const inInput =
        e.target instanceof Element &&
        !!e.target.closest("input,textarea,select,[contenteditable=true]");
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setPendingConnect(null);
      } else if (e.key === "Enter" && !inInput && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const from = sourceSpanFor(editingVisible, activePending.fromPart);
        p.onConnect!(
          activePending.fromPart,
          activePending.tip,
          null,
          sameSizeBoxAt(from, activePending.tip),
          activePending.targetKind,
        );
        setPendingConnect(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activePending, editingVisible, p.onConnect]);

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

    // Mode C Step 2: arrow tip is landed -> drag draws variable-size 2nd box (click places same size).
    if (activePending && canConnect) {
      gesture.current = {
        start: a,
        part: "all",
        pin: false,
        wasSelected: false,
        pendingBox: true,
        id: e.pointerId,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Arrow endpoint handles work even while editing an arrow mark.
    if (editingMark && !p.inspect) {
      const targetEl = e.target as Element;
      const handleAttr = targetEl.getAttribute("data-handle") ?? undefined;
      const hitId = targetEl.closest("[data-hit]")?.getAttribute("data-hit");
      if (hitId === editingMark.id && (handleAttr === "start" || handleAttr === "end")) {
        const partAttr = targetEl.closest("[data-part]")?.getAttribute("data-part");
        gesture.current = {
          start: a,
          mark: editingMark,
          part: editingMark.extra?.length && partAttr != null ? Number(partAttr) : "all",
          pin: false,
          wasSelected: true,
          corner: handleAttr,
          editingDrag: true,
          id: e.pointerId,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Excalidraw-style Arrow mode: corners are hidden, dragging anywhere strictly inside a box pulls a connector.
    if (isArrowConnectMode && editingVisible) {
      const sourceBox = hitMarkBox(editingVisible, a, 0, 0);
      if (sourceBox) {
        gesture.current = {
          start: a,
          part: sourceBox.part,
          pin: false,
          wasSelected: false,
          connectFrom: sourceBox.part,
          connectKind: sourceBox.kind,
          id: e.pointerId,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Active-mark corner resize & pin/interior/arrow move (strictly separated from outer connector ring).
    if (editingMark && !p.inspect && !isArrowConnectMode) {
      const targetEl = e.target as Element;
      const handleAttr = targetEl.getAttribute("data-handle") ?? undefined;
      const hitId = targetEl.closest("[data-hit]")?.getAttribute("data-hit");
      const isPin = targetEl.matches(".mark-pin");
      const isShapeBody = targetEl.matches(".shape, .arrow-layer line");
      if (hitId === editingMark.id && (handleAttr || isPin || isShapeBody)) {
        const partAttr = targetEl.closest("[data-part]")?.getAttribute("data-part");
        const isMainPin = targetEl.matches(".mark-pin:not(.part-pin)");
        const resolvedPart: Part = isMainPin
          ? "all"
          : editingMark.extra?.length && partAttr != null
            ? Number(partAttr)
            : "all";
        const shapeId =
          typeof resolvedPart === "number" && resolvedPart > 0
            ? editingMark.extra?.[resolvedPart - 1]?.id
            : undefined;
        gesture.current = {
          start: a,
          mark: editingMark,
          part: resolvedPart,
          shapeId,
          pin: isMainPin,
          wasSelected: true,
          corner: handleAttr,
          editingDrag: true,
          id: e.pointerId,
        };
        setOuterHover(null);
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // FigJam/Miro-style outer offset ring: dragging from a visible + anchor or anywhere in the halo pulls a connector.
    if (isOuterConnectMode && editingVisible) {
      const anchorEl = (e.target as Element).closest("[data-outer-part]");
      if (anchorEl) {
        const fromPart = Number(anchorEl.getAttribute("data-outer-part"));
        const targetKind =
          anchorEl.getAttribute("data-outer-kind") === "ellipse" ? "ellipse" : "rectangle";
        setOuterHover(null);
        gesture.current = {
          start: a,
          part: fromPart,
          pin: false,
          wasSelected: false,
          connectFrom: fromPart,
          connectKind: targetKind,
          id: e.pointerId,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      const outer = findOuterPerimeter(editingVisible, a, e.currentTarget.getBoundingClientRect());
      if (outer) {
        setOuterHover(null);
        gesture.current = {
          start: a,
          part: outer.part,
          pin: false,
          wasSelected: false,
          connectFrom: outer.part,
          connectKind: outer.targetKind,
          id: e.pointerId,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    const id = (e.target as Element).closest("[data-hit]")?.getAttribute("data-hit");
    const mark = p.tool === "select" ? p.marks.find((m) => m.id === id) : undefined;
    if (p.tool === "select") {
      p.onSelect(mark?.id ?? null);
      if (!mark) return;
    }
    const partAttr = (e.target as Element).closest("[data-part]")?.getAttribute("data-part");
    const resolvedPart: Part = mark?.extra?.length && partAttr != null ? Number(partAttr) : "all";
    const shapeId =
      typeof resolvedPart === "number" && resolvedPart > 0
        ? mark?.extra?.[resolvedPart - 1]?.id
        : undefined;
    gesture.current = {
      start: a,
      mark,
      // A single-figure mark keeps moving as one piece from any of its handles.
      part: resolvedPart,
      shapeId,
      pin: (e.target as Element).matches(".mark-pin:not(.part-pin)"),
      wasSelected: !!mark && mark.id === p.selected,
      corner: (e.target as Element).getAttribute("data-handle") ?? undefined,
      id: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    const b = point(e);
    if (!g) {
      if (isOuterConnectMode && editingVisible && !activePending) {
        const hit = findOuterPerimeter(editingVisible, b, e.currentTarget.getBoundingClientRect());
        setOuterHover(hit);
      } else if (outerHover) {
        setOuterHover(null);
      }
      return;
    }
    if (g.id !== e.pointerId) return;
    // If capture was lost and the button was released outside, abort immediately instead of trailing the cursor.
    if (e.buttons === 0) {
      abortGesture();
      return;
    }
    if (g.connectFrom !== undefined) {
      setPullLine({
        fromPart: g.connectFrom,
        targetKind: g.connectKind ?? "rectangle",
        end: b,
      });
      return;
    }
    if (g.pendingBox && activePending && editingVisible) {
      setDraft({
        id: "draft",
        num: editingVisible.num,
        variant: p.variant,
        kind: activePending.targetKind,
        start: g.start,
        end: b,
        color: editingVisible.color,
        body: "",
      });
      return;
    }
    if (g.mark) {
      const latest = p.marks.find((item) => item.id === g.mark!.id);
      if (!latest) return;
      let resolvedPart: Part = g.part;
      if (typeof g.part === "number" && g.part > 0) {
        if (g.shapeId) {
          const liveIdx = latest.extra?.findIndex((s) => s.id === g.shapeId) ?? -1;
          if (liveIdx < 0) return;
          resolvedPart = liveIdx + 1;
        } else if (!latest.extra?.[g.part - 1]) {
          return;
        }
      }
      const draggedShape =
        typeof g.part === "number" && g.part > 0 ? g.mark.extra?.[g.part - 1] : undefined;
      const base: Mark =
        resolvedPart === "all"
          ? g.mark
          : {
              ...latest,
              ...(resolvedPart === 0 ? { start: g.mark.start, end: g.mark.end } : {}),
              extra: latest.extra?.map((s, i) =>
                i + 1 === resolvedPart && draggedShape ? draggedShape : s,
              ),
            };
      const m = visibleMark(base, p.view, p.size);
      if (!m) return;
      setDraft(transformMark(m, b.x - g.start.x, b.y - g.start.y, g.corner, resolvedPart));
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
    setPullLine(null);
    const b = point(e);
    const r = e.currentTarget.getBoundingClientRect();

    if (g.connectFrom !== undefined && editingVisible && p.onConnect) {
      const fromBox = markBoxes(editingVisible).find((box) => box.part === g.connectFrom);
      const distPx = Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height);
      if (distPx < 14 || (fromBox && pointInBox(b, fromBox))) return;
      const targetBox = markBoxes(editingVisible)
        .filter((box) => box.part !== g.connectFrom)
        .find((box) => pointInBox(b, box));
      if (targetBox) {
        p.onConnect(g.connectFrom, b, targetBox.part);
      } else {
        setPendingConnect({
          markId: editingVisible.id,
          fromPart: g.connectFrom,
          targetKind: g.connectKind ?? "rectangle",
          tip: b,
        });
      }
      return;
    }

    if (g.pendingBox && activePending && editingVisible && p.onConnect) {
      const from = sourceSpanFor(editingVisible, activePending.fromPart);
      const distPx = Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height);
      if (distPx < 6) {
        p.onConnect(
          activePending.fromPart,
          activePending.tip,
          null,
          sameSizeBoxAt(from, activePending.tip),
          activePending.targetKind,
        );
      } else {
        p.onConnect(
          activePending.fromPart,
          activePending.tip,
          null,
          { start: g.start, end: b },
          activePending.targetKind,
        );
      }
      setPendingConnect(null);
      return;
    }

    if (g.mark) {
      const dx = b.x - g.start.x,
        dy = b.y - g.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.004) {
        const recorded = g.mark.viewport ?? p.size;
        const latest = p.marks.find((item) => item.id === g.mark!.id);
        if (!latest) return;
        let resolvedPart: Part = g.part;
        if (typeof g.part === "number" && g.part > 0) {
          if (g.shapeId) {
            const liveIdx = latest.extra?.findIndex((s) => s.id === g.shapeId) ?? -1;
            if (liveIdx < 0) return;
            resolvedPart = liveIdx + 1;
          } else {
            const origKind = g.mark.extra?.[g.part - 1]?.kind;
            if (
              !latest.extra?.[g.part - 1] ||
              (origKind && latest.extra[g.part - 1].kind !== origKind)
            ) {
              return;
            }
          }
        }
        const draggedShape =
          typeof g.part === "number" && g.part > 0 ? g.mark.extra?.[g.part - 1] : undefined;
        const base: Mark =
          resolvedPart === "all"
            ? g.mark
            : {
                ...latest,
                ...(resolvedPart === 0 ? { start: g.mark.start, end: g.mark.end } : {}),
                extra: latest.extra?.map((s, i) =>
                  i + 1 === resolvedPart && draggedShape ? draggedShape : s,
                ),
              };
        const next = transformMark(
          base,
          (dx * p.size.width) / recorded.width,
          (dy * p.size.height) / recorded.height,
          g.corner,
          resolvedPart,
        );
        p.onGeometry(next.id, next.start, next.end, next.extra, resolvedPart, g.shapeId);
      } else if (g.editingDrag) return;
      else if ((g.mark.kind === "rectangle" || g.mark.kind === "ellipse") && g.pin)
        p.onEditMark(g.mark);
      else if (g.wasSelected && !g.corner) p.onSelect(null);
      return;
    }
    if (p.tool === "select") return;
    const pointTool = p.tool === "comment" || p.tool === "text";
    if (!pointTool && Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height) < 4) {
      p.onDisarm();
      return;
    }
    p.onCreate(p.tool, g.start, pointTool ? g.start : b);
  }

  const selected = p.marks.find((m) => m.id === p.selected),
    bubble = selected && visibleMark(selected, p.view, p.size);

  // Live preview arrow while pulling a line from a box/pin or sizing the 2nd box at a landed tip.
  const previewConnector = (() => {
    if (!editingVisible) return null;
    if (pullLine) {
      const from = sourceSpanFor(editingVisible, pullLine.fromPart);
      if (!from) return null;
      return {
        start: rayBoxEdge(from, pullLine.end),
        end: pullLine.end,
        color: editingVisible.color,
        dashed: true,
        ring: false,
      };
    }
    if (activePending) {
      const from = sourceSpanFor(editingVisible, activePending.fromPart);
      if (!from) return null;
      const end = draft
        ? rayBoxEdge(draft, {
            x: (from.start.x + from.end.x) / 2,
            y: (from.start.y + from.end.y) / 2,
          })
        : activePending.tip;
      return {
        start: rayBoxEdge(from, end),
        end,
        color: editingVisible.color,
        dashed: false,
        ring: !draft,
      };
    }
    return null;
  })();

  const graphics = (
    <>
      {p.marks
        .filter((m) => m.id !== draft?.id)
        .map((m) => {
          const v = visibleMark(m, p.view, p.size);
          const isEdited = m.id === p.editingMarkId;
          return (
            v && (
              <Graphic
                key={m.id}
                mark={v}
                active={isEdited ? !isArrowConnectMode : p.selected === m.id}
                editableMove={isEdited && isOuterConnectMode}
                arrowSource={isEdited && isArrowConnectMode}
                glowPart={isEdited && outerHover ? outerHover.part : null}
              />
            )
          );
        })}
      {draft && (
        <Graphic
          mark={draft}
          active={draft.id === p.editingMarkId ? !isArrowConnectMode : draft.id === p.selected}
        />
      )}
      {isOuterConnectMode && !pullLine && !draft && !activePending && editingVisible && (
        <>
          {editingBoxes.map((box) => {
            const minX = Math.min(box.start.x, box.end.x) * 100;
            const maxX = Math.max(box.start.x, box.end.x) * 100;
            const minY = Math.min(box.start.y, box.end.y) * 100;
            const maxY = Math.max(box.start.y, box.end.y) * 100;
            const midX = (minX + maxX) / 2;
            const midY = (minY + maxY) / 2;
            const anchors: { side: Exclude<OuterSide, "ring">; left: string; top: string }[] = [
              {
                side: "top",
                left: `clamp(10px, ${midX}%, calc(100% - 10px))`,
                top: `clamp(10px, calc(${minY}% - 14px), calc(100% - 10px))`,
              },
              {
                side: "right",
                left: `clamp(10px, calc(${maxX}% + 14px), calc(100% - 10px))`,
                top: `clamp(10px, ${midY}%, calc(100% - 10px))`,
              },
              {
                side: "bottom",
                left: `clamp(10px, ${midX}%, calc(100% - 10px))`,
                top: `clamp(10px, calc(${maxY}% + 14px), calc(100% - 10px))`,
              },
              {
                side: "left",
                left: `clamp(10px, calc(${minX}% - 14px), calc(100% - 10px))`,
                top: `clamp(10px, ${midY}%, calc(100% - 10px))`,
              },
            ];
            return anchors
              .filter((item) => !(outerHover?.part === box.part && outerHover.side === item.side))
              .map((item) => (
                <span
                  key={`anchor-${box.part}-${item.side}`}
                  className="outer-connect-anchor"
                  style={
                    {
                      "--ink": editingVisible.color,
                      left: item.left,
                      top: item.top,
                    } as CSSProperties
                  }
                  data-outer-part={box.part}
                  data-outer-kind={box.kind}
                  data-outer-side={item.side}
                  title="ドラッグして接続線を引く"
                  aria-hidden="true"
                >
                  +
                </span>
              ));
          })}
          {editingVisible.kind === "comment" &&
            !(outerHover?.part === 0 && outerHover.side === "ring") &&
            (
              [
                { side: "top", dx: 0, dy: -22 },
                { side: "right", dx: 22, dy: 0 },
                { side: "bottom", dx: 0, dy: 22 },
                { side: "left", dx: -22, dy: 0 },
              ] as const
            ).map((item) => (
              <span
                key={`comment-anchor-${item.side}`}
                className="outer-connect-anchor is-comment"
                style={
                  {
                    "--ink": editingVisible.color,
                    left: `clamp(10px, calc(${editingVisible.start.x * 100}% + ${item.dx}px), calc(100% - 10px))`,
                    top: `clamp(10px, calc(${editingVisible.start.y * 100}% + ${item.dy}px), calc(100% - 10px))`,
                  } as CSSProperties
                }
                data-outer-part={0}
                data-outer-kind="rectangle"
                data-outer-side={item.side}
                title="ドラッグして引き出し線を引く"
                aria-hidden="true"
              >
                +
              </span>
            ))}
          {outerHover && (
            <span
              className="outer-connect-dot"
              style={
                {
                  "--ink": editingVisible.color,
                  left: outerHover.dot.x * 100 + "%",
                  top: outerHover.dot.y * 100 + "%",
                } as CSSProperties
              }
              aria-hidden="true"
            >
              +
            </span>
          )}
        </>
      )}
      {previewConnector && (
        <svg
          className="arrow-layer connect-preview-layer"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="connect-preview-head"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0 0L10 5L0 10Z" fill={previewConnector.color} />
            </marker>
          </defs>
          <line
            x1={previewConnector.start.x * 1000}
            y1={previewConnector.start.y * 1000}
            x2={previewConnector.end.x * 1000}
            y2={previewConnector.end.y * 1000}
            stroke={previewConnector.color}
            strokeWidth="2.2"
            strokeDasharray={previewConnector.dashed ? "6 4" : undefined}
            vectorEffect="non-scaling-stroke"
            markerEnd="url(#connect-preview-head)"
          />
          {previewConnector.ring && (
            <circle
              cx={previewConnector.end.x * 1000}
              cy={previewConnector.end.y * 1000}
              r="14"
              fill={previewConnector.color + "1f"}
              stroke={previewConnector.color}
              strokeWidth="2"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
      {activePending && !draft && editingVisible && p.onConnect && (
        <div
          className="connect-tip-hint"
          role="status"
          style={{
            left: "clamp(8px, calc(" + activePending.tip.x * 100 + "% + 12px), calc(100% - 210px))",
            top: "clamp(8px, calc(" + activePending.tip.y * 100 + "% + 10px), calc(100% - 28px))",
          }}
        >
          ドラッグで{activePending.targetKind === "ellipse" ? "楕円" : "枠"}を描く · 右クリックで
          {editingVisible.kind === "comment" && activePending.fromPart === 0
            ? "枠を配置"
            : "同サイズ"}
        </div>
      )}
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
      {p.inspect && p.measurement && (
        <ElementHighlight
          measurement={p.measurement}
          measurementView={p.measurementView}
          currentView={p.view}
          size={p.size}
          overlayRef={overlayRef}
        />
      )}
      {p.diagnosticsMode && p.highlightedDiagnostic && (
        <DiagnosticHighlight
          diagnostic={p.highlightedDiagnostic}
          currentView={p.view}
          size={p.size}
          overlayRef={overlayRef}
        />
      )}
    </>
  );
  return (
    <div
      ref={overlayRef}
      className={
        "overlay " +
        (p.tool === "select" && !p.inspect ? "select-mode" : "draw-mode") +
        (outerHover ? " outer-connect-ready" : "") +
        (p.diagnosticsMode ? " is-diagnostics-mode" : "")
      }
      aria-label="注釈レイヤー"
      onPointerDown={down}
      onPointerMove={move}
      onPointerLeave={() => {
        if (!gesture.current) setOuterHover(null);
      }}
      onPointerUp={up}
      onLostPointerCapture={(e) => {
        if (gesture.current && gesture.current.id === e.pointerId) {
          abortGesture();
        }
      }}
      onContextMenu={(e) => {
        if (!activePending || !editingVisible || !p.onConnect) return;
        e.preventDefault();
        e.stopPropagation();
        const from = sourceSpanFor(editingVisible, activePending.fromPart);
        p.onConnect(
          activePending.fromPart,
          activePending.tip,
          null,
          sameSizeBoxAt(from, activePending.tip),
          activePending.targetKind,
        );
        setPendingConnect(null);
      }}
      onPointerCancel={(e) => {
        if (!gesture.current || gesture.current.id !== e.pointerId) return;
        abortGesture();
      }}
    >
      {p.paintTo ? createPortal(graphics, p.paintTo) : graphics}
    </div>
  );
}
