import {
  displayPartLabel,
  isConnectorShape,
  type Kind,
  type Mark,
  type ShapeKind,
} from "../../lib/model";

export function anchorSelectors(kind: Kind) {
  switch (kind) {
    case "rectangle":
      return [".shape.rectangle"];
    case "ellipse":
      return [".shape.ellipse"];
    case "comment":
      return [".mark-pin"];
    case "arrow":
      return [".arrow-layer line", ".mark-pin"];
    case "text":
      return [".canvas-text", ".mark-pin"];
  }
}

function unionRect(elements: Element[]) {
  const rects = elements
    .map((node) => node.getBoundingClientRect())
    .filter((r) => r.width > 0 || r.height > 0 || r.left > 0 || r.top > 0);
  if (!rects.length) return undefined;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function placeAnchoredEditor(opts: {
  el: HTMLDialogElement;
  anchors: Element[];
  dock: Element;
  side: Element | null;
  drawKind: ShapeKind | null;
  markVariant: string | null;
  manualPos: { x: number; y: number } | null;
}) {
  const { el, anchors, dock, side, drawKind, markVariant, manualPos } = opts;
  const gap = 10,
    clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const dockRect = dock.getBoundingClientRect(),
    sideRect = side?.getBoundingClientRect();
  const sideVisible = sideRect && sideRect.top < innerHeight - 130 && sideRect.width > 190;
  el.dataset.layout = "edge";
  el.style.width = Math.min(innerWidth - gap * 2, 288) + "px";
  if (manualPos) {
    const mx = clamp(manualPos.x, gap, innerWidth - el.offsetWidth - gap);
    const my = clamp(manualPos.y, gap, innerHeight - el.offsetHeight - gap);
    el.style.left = mx + "px";
    el.style.top = my + "px";
    return;
  }
  const boxRects = anchors
    .filter((node) => node.matches(".shape"))
    .map((node) => ({
      part: Number(node.getAttribute("data-part") ?? 0),
      rect: node.getBoundingClientRect(),
    }))
    .filter((item) => item.rect.width > 0 || item.rect.height > 0);
  // Anchor beside the most recently added box figure instead of a diagonal connector or giant union box.
  boxRects.sort((a, b) => b.part - a.part);
  const primary = boxRects[0]?.rect ?? unionRect(anchors);
  const allRects = boxRects.length ? boxRects.map((item) => item.rect) : primary ? [primary] : [];
  const w = el.offsetWidth,
    h = el.offsetHeight;
  let x = dockRect.left + (dockRect.width - w) / 2;
  let y = Math.min(innerHeight, dockRect.bottom) - h - 6;
  if (primary) {
    const previewCard = anchors[0]?.closest<HTMLElement>(".preview-window");
    const rawCardRect =
      drawKind && previewCard && markVariant !== null ? previewCard.getBoundingClientRect() : null;
    // On small multi-card tiles, step just outside the card so the user can draw a 2nd shape freely.
    // On wide/single previews, anchor directly beside the latest rectangle so the editor stays close.
    const cardRect = rawCardRect && rawCardRect.width < 680 ? rawCardRect : null;
    const maxRight =
      sideVisible && sideRect ? Math.min(innerWidth - gap, sideRect.left - gap) : innerWidth - gap;
    const placesFor = (target: {
      left: number;
      top: number;
      right: number;
      bottom: number;
    }): [number, number][] => {
      const by = clamp(target.top, gap, innerHeight - h - gap);
      const bx = clamp(target.left, gap, innerWidth - w - gap);
      return [
        [target.right + gap, by],
        [target.left - w - gap, by],
        [bx, target.bottom + gap],
        [bx, target.top - h - gap],
      ];
    };
    const cardPlaces: [number, number][] = cardRect
      ? [
          [cardRect.right + gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
          [cardRect.left - w - gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
          [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.bottom + gap],
          [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.top - h - gap],
        ]
      : [];
    const primaryPlaces = placesFor(primary);
    const otherPlaces = allRects.slice(1).flatMap(placesFor);
    const fitsInStage = ([left, top]: [number, number]) =>
      left >= gap && top >= gap && left + w <= maxRight && top + h <= innerHeight - gap;
    const fitsViewport = ([left, top]: [number, number]) =>
      left >= gap && top >= gap && left + w <= innerWidth - gap && top + h <= innerHeight - gap;
    const clearOf = (
      [left, top]: [number, number],
      boxes: { left: number; top: number; right: number; bottom: number }[],
    ) =>
      boxes.every(
        (b) =>
          left + w <= b.left - 4 ||
          left >= b.right + 4 ||
          top + h <= b.top - 4 ||
          top >= b.bottom + 4,
      );
    const fit =
      cardPlaces.find(fitsInStage) ??
      primaryPlaces.find((p) => fitsInStage(p) && clearOf(p, allRects)) ??
      primaryPlaces.find((p) => fitsInStage(p) && clearOf(p, [primary])) ??
      otherPlaces.find((p) => fitsInStage(p) && clearOf(p, allRects)) ??
      cardPlaces.find(fitsViewport) ??
      primaryPlaces.find((p) => fitsViewport(p) && clearOf(p, [primary]));
    if (fit) [x, y] = fit;
    else {
      el.dataset.layout = "bar";
      el.style.width = Math.min(innerWidth - 20, 830, dockRect.width - 16) + "px";
      x = dockRect.left + (dockRect.width - el.offsetWidth) / 2;
      y = Math.min(innerHeight, dockRect.bottom) - el.offsetHeight - 6;
    }
  }
  // A short or scrolled viewport can put the dock next to the frame.
  // Use the opposite viewport edge if the clamped editor would cover the primary figure.
  x = clamp(x, gap, innerWidth - el.offsetWidth - gap);
  y = clamp(y, gap, innerHeight - el.offsetHeight - gap);
  if (
    primary &&
    x < primary.right + 4 &&
    x + el.offsetWidth > primary.left - 4 &&
    y < primary.bottom + 4 &&
    y + el.offsetHeight > primary.top - 4
  ) {
    if (primary.top >= el.offsetHeight + 2 * gap) y = primary.top - el.offsetHeight - gap;
    else if (innerHeight - primary.bottom >= el.offsetHeight + 2 * gap) y = primary.bottom + gap;
  }
  el.style.left = x + "px";
  el.style.top = y + "px";
}

/** Rewrite inserted figure labels in body that shift down after deleting extra[removeIndex] (e.g. 1-3 -> 1-2). */
export function rewriteDeletedShapeLabels(mark: Mark, removeIndex: number, body: string): string {
  const nextExtra = mark.extra?.filter((_, idx) => idx !== removeIndex);
  if (!mark.extra || !nextExtra) return body;
  const rewrites = new Map<string, string>();
  let nextIdx = 0;
  for (let j = 0; j < mark.extra.length; j++) {
    if (j === removeIndex) continue;
    if (!isConnectorShape(mark.extra[j])) {
      const oldLbl = displayPartLabel(mark, j + 1);
      const newLbl = displayPartLabel({ num: mark.num, extra: nextExtra }, nextIdx + 1);
      if (oldLbl !== newLbl) rewrites.set(oldLbl, newLbl);
    }
    nextIdx++;
  }
  if (!rewrites.size) return body;
  let nextBody = body;
  for (const [oldLbl, newLbl] of rewrites) {
    const escaped = oldLbl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    nextBody = nextBody.replace(
      new RegExp(`(^|[^\\d-])${escaped}(?=[^\\d-]|$)`, "g"),
      `$1${newLbl}`,
    );
  }
  return nextBody;
}
