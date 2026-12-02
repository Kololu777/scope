import { clamp } from "../../lib/geometry";
import { syncMarkConnectors, type Mark, type Point } from "../../lib/model";

export type Part = number | "all";
export type MarkBox = { part: number; kind: "rectangle" | "ellipse"; start: Point; end: Point };
export type OuterSide = "top" | "right" | "bottom" | "left" | "ring";
export type OuterHit = {
  part: number;
  targetKind: "rectangle" | "ellipse";
  side: OuterSide;
  /** Floating dot position offset slightly outside the edge/pin (normalized 0..1). */
  dot: Point;
};

export function moveSpan<T extends { start: Point; end: Point }>(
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
export function transformMark(
  mark: Mark,
  dx: number,
  dy: number,
  corner?: string,
  part: Part = "all",
) {
  const touched = (i: number) => part === "all" || part === i;
  return syncMarkConnectors({
    ...(touched(0) ? moveSpan(mark, dx, dy, corner) : mark),
    extra: mark.extra?.map((s, i) => (touched(i + 1) ? moveSpan(s, dx, dy, corner) : s)),
  });
}

export function resolveDraggedMarkBase(
  marks: Mark[],
  snapshotMark: Mark,
  part: Part,
  shapeId: string | undefined,
  requireKindMatch = false,
): { base: Mark; resolvedPart: Part } | null {
  const latest = marks.find((item) => item.id === snapshotMark.id);
  if (!latest) return null;
  let resolvedPart: Part = part;
  if (typeof part === "number" && part > 0) {
    if (shapeId) {
      const liveIdx = latest.extra?.findIndex((s) => s.id === shapeId) ?? -1;
      if (liveIdx < 0) return null;
      resolvedPart = liveIdx + 1;
    } else {
      const origKind = snapshotMark.extra?.[part - 1]?.kind;
      if (
        !latest.extra?.[part - 1] ||
        (requireKindMatch && origKind && latest.extra[part - 1].kind !== origKind)
      ) {
        return null;
      }
    }
  }
  const draggedShape =
    typeof part === "number" && part > 0 ? snapshotMark.extra?.[part - 1] : undefined;
  const base: Mark =
    resolvedPart === "all"
      ? snapshotMark
      : {
          ...latest,
          ...(resolvedPart === 0 ? { start: snapshotMark.start, end: snapshotMark.end } : {}),
          extra: latest.extra?.map((s, i) =>
            i + 1 === resolvedPart && draggedShape ? draggedShape : s,
          ),
        };
  return { base, resolvedPart };
}

export function markBoxes(mark: Mark): MarkBox[] {
  const list: MarkBox[] = [];
  if (mark.kind === "rectangle" || mark.kind === "ellipse")
    list.push({ part: 0, kind: mark.kind, start: mark.start, end: mark.end });
  mark.extra?.forEach((s, i) => {
    if (s.kind === "rectangle" || s.kind === "ellipse")
      list.push({ part: i + 1, kind: s.kind, start: s.start, end: s.end });
  });
  return list;
}

export function pointInBox(p: Point, box: { start: Point; end: Point }, padX = 0, padY = 0) {
  const minX = Math.min(box.start.x, box.end.x) - padX;
  const maxX = Math.max(box.start.x, box.end.x) + padX;
  const minY = Math.min(box.start.y, box.end.y) - padY;
  const maxY = Math.max(box.start.y, box.end.y) + padY;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

export function hitMarkBox(mark: Mark, p: Point, padX = 0, padY = 0) {
  const boxes = markBoxes(mark);
  for (let i = boxes.length - 1; i >= 0; i--) {
    if (pointInBox(p, boxes[i], padX, padY)) return boxes[i];
  }
  return undefined;
}

/**
 * FigJam/Miro-inspired outer offset ring around every box (and comment pin) of the edited mark:
 * triggers ONLY outside the box (4..26px away) and away from corners (>= 13px) so
 * corner resize and interior move never collide with connector pulling.
 */
export function findOuterPerimeter(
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

    const clampedX = clamp(px, minX, maxX);
    const clampedY = clamp(py, minY, maxY);
    const dist = Math.hypot(px - clampedX, py - clampedY);
    if (dist < 4 || dist > 26) continue;

    const nx = (px - clampedX) / Math.max(1e-3, dist);
    const ny = (py - clampedY) / Math.max(1e-3, dist);
    const side: OuterSide =
      Math.abs(nx) >= Math.abs(ny) ? (nx >= 0 ? "right" : "left") : ny >= 0 ? "bottom" : "top";
    const offset = 14;
    const dotX = clamp((clampedX + nx * offset) / rect.width, 0.01, 0.99);
    const dotY = clamp((clampedY + ny * offset) / rect.height, 0.01, 0.99);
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

export function sourceSpanFor(mark: Mark, part: number): { start: Point; end: Point } | undefined {
  if (part === 0) return { start: mark.start, end: mark.end };
  const extra = mark.extra?.[part - 1];
  return extra ? { start: extra.start, end: extra.end } : undefined;
}

export function sameSizeBoxAt(from: { start: Point; end: Point } | undefined, center: Point) {
  const rawW = from ? Math.abs(from.end.x - from.start.x) : 0;
  const rawH = from ? Math.abs(from.end.y - from.start.y) : 0;
  const w = rawW >= 0.03 ? rawW : 0.18;
  const h = rawH >= 0.03 ? rawH : 0.16;
  const x = Math.max(0.005, Math.min(1 - w - 0.005, center.x - w / 2));
  const y = Math.max(0.005, Math.min(1 - h - 0.005, center.y - h / 2));
  return { start: { x, y }, end: { x: x + w, y: y + h } };
}
