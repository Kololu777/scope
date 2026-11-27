import { markPoints } from "./model";
import type { Mark, Point, Size, Variant } from "./model";

export type Camera = Point & { scale: number };
export const cardWidth = 640;
export function canvasLayout(
  variants: Variant[],
  positions: Record<string, Point> | undefined,
  size: Size,
  header: number,
  marks: Mark[],
) {
  const cardHeight = header + ((cardWidth - 2) * size.height) / size.width;
  const cols = size.height > size.width ? Math.min(4, Math.max(1, variants.length)) : 2;
  const locations = variants.map((v, i) => {
    const p = positions?.[v.id];
    return p && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? p
      : { x: (i % cols) * (cardWidth + 32), y: Math.floor(i / cols) * (cardHeight + 32) };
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
  for (const p of locations) {
    include(p);
    include({ x: p.x + cardWidth, y: p.y + cardHeight });
  }
  for (const m of marks) for (const p of markPoints(m)) include(p);
  return { locations, cardHeight, left, top, width: right - left, height: bottom - top };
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
