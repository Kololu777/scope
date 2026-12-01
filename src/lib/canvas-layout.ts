import { markPoints } from "./model";
import type { Mark, Point, Size, Variant } from "./model";
import { NORMAL_CARD_WIDTH, resolveVariantViewport, type CanvasSurface } from "./surface";

export type Camera = Point & { scale: number };
export const cardWidth = NORMAL_CARD_WIDTH;
const STRIP_GAP = 56;

export function variantCardHeight(v: Variant, size: Size, header: number): number {
  const aspectSize = resolveVariantViewport(v, size);
  return header + ((cardWidth - 2) * aspectSize.height) / aspectSize.width;
}

export function surfaceCardHeight(s: CanvasSurface, header: number): number {
  return header + ((s.cardWidth - 2) * s.viewport.height) / s.viewport.width;
}

export function surfaceCanvasLayout(
  surfaces: CanvasSurface[],
  positions: Record<string, Point> | undefined,
  defaultSize: Size,
  header: number,
  marks: Mark[],
  layoutMode: "grid" | "strip" = "grid",
) {
  const cardHeight = header + ((cardWidth - 2) * defaultSize.height) / defaultSize.width;
  const heights = surfaces.map((s) => surfaceCardHeight(s, header));
  const cardHeights = new Map<string, number>(surfaces.map((s, i) => [s.surfaceKey, heights[i]]));
  const cardWidths = new Map<string, number>(surfaces.map((s) => [s.surfaceKey, s.cardWidth]));

  let locations: Point[];
  if (layoutMode === "strip") {
    let cursorX = 0;
    locations = surfaces.map((s) => {
      const p = { x: cursorX, y: 0 };
      cursorX += s.cardWidth + STRIP_GAP;
      return p;
    });
  } else {
    const cols =
      defaultSize.height > defaultSize.width ? Math.min(4, Math.max(1, surfaces.length)) : 2;
    const rowCount = Math.ceil(surfaces.length / cols);
    const rowTops: number[] = [];
    let cursorY = 0;
    for (let r = 0; r < rowCount; r++) {
      rowTops.push(cursorY);
      let maxH = cardHeight;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (idx < heights.length) maxH = Math.max(maxH, heights[idx]);
      }
      cursorY += maxH + 32;
    }
    locations = surfaces.map((s, i) => {
      const p = positions?.[s.surfaceKey];
      return p && Number.isFinite(p.x) && Number.isFinite(p.y)
        ? p
        : { x: (i % cols) * (cardWidth + 32), y: rowTops[Math.floor(i / cols)] ?? 0 };
    });
  }

  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function include(p: Point) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  locations.forEach((p, i) => {
    include(p);
    include({ x: p.x + surfaces[i].cardWidth, y: p.y + heights[i] });
  });
  for (const m of marks) for (const p of markPoints(m)) include(p);
  if (!Number.isFinite(left)) {
    left = 0;
    top = 0;
    right = 1;
    bottom = 1;
  }
  return {
    locations,
    cardHeight,
    cardHeights,
    cardWidths,
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

export function canvasLayout(
  variants: Variant[],
  positions: Record<string, Point> | undefined,
  size: Size,
  header: number,
  marks: Mark[],
) {
  const surfaces: CanvasSurface[] = variants.map((v) => ({
    surfaceKey: v.id,
    variant: v,
    variantId: v.id,
    badge: "",
    name: v.name,
    viewport: resolveVariantViewport(v, size),
    snapshot: v.snapshot,
    cardWidth,
  }));
  return surfaceCanvasLayout(surfaces, positions, size, header, marks, "grid");
}

export function canvasToOverlay(p: Point, camera: Camera, size: Size): Point {
  return {
    x: (p.x * camera.scale + camera.x) / size.width,
    y: (p.y * camera.scale + camera.y) / size.height,
  };
}
export function overlayToCanvas(p: Point, camera: Camera, size: Size): Point {
  return {
    x: (p.x * size.width - camera.x) / camera.scale,
    y: (p.y * size.height - camera.y) / camera.scale,
  };
}
