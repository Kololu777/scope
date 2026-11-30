import { markPoints } from "./model";
import type { Mark, Point, Size, Variant } from "./model";

export type Camera = Point & { scale: number };
export const cardWidth = 640;
export function variantCardHeight(v: Variant, size: Size, header: number): number {
  const aspectSize =
    v.snapshot?.width && v.snapshot?.height
      ? { width: v.snapshot.width, height: v.snapshot.height }
      : size;
  return header + ((cardWidth - 2) * aspectSize.height) / aspectSize.width;
}

export function canvasLayout(
  variants: Variant[],
  positions: Record<string, Point> | undefined,
  size: Size,
  header: number,
  marks: Mark[],
) {
  const cardHeight = header + ((cardWidth - 2) * size.height) / size.width;
  const heights = variants.map((v) => variantCardHeight(v, size, header));
  const cardHeights = new Map<string, number>(variants.map((v, i) => [v.id, heights[i]]));
  const cols = size.height > size.width ? Math.min(4, Math.max(1, variants.length)) : 2;
  const rowCount = Math.ceil(variants.length / cols);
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
  const locations = variants.map((v, i) => {
    const p = positions?.[v.id];
    return p && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? p
      : { x: (i % cols) * (cardWidth + 32), y: rowTops[Math.floor(i / cols)] ?? 0 };
  });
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
    include({ x: p.x + cardWidth, y: p.y + heights[i] });
  });
  for (const m of marks) for (const p of markPoints(m)) include(p);
  return {
    locations,
    cardHeight,
    cardHeights,
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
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
