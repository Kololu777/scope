import type { Size } from "../../lib/model";

export function proportionalHeight(width: number, base: Size) {
  return Math.max(1, Math.min(8192, Math.round((width * base.height) / base.width)));
}
