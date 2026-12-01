export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** `value` を `[min, max]` の範囲に収める。 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export const Point = {
  /** 各座標を四捨五入する。 */
  round(p: Point): Point {
    return { x: Math.round(p.x), y: Math.round(p.y) };
  },
};

export const Size = {
  /** 幅・高さを四捨五入する（`min` 未満にならないよう保証）。 */
  round(s: Size, min = 0): Size {
    return {
      width: Math.max(min, Math.round(s.width)),
      height: Math.max(min, Math.round(s.height)),
    };
  },
  /** 幅・高さを等倍スケーリングする。 */
  scale(s: Size, factor: number): Size {
    return { width: s.width * factor, height: s.height * factor };
  },
};

function toBounds(r: Rect): Bounds {
  return { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height };
}

export const Rect = {
  /** 任意の2点（px または正規化座標）を囲む矩形を作る。 */
  fromPoints(a: Point, b: Point): Rect {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    };
  },
  /** 正規化座標 (0..1) の2点を指定サイズ上の整数 px 矩形に変換する。 */
  fromNormalized(a: Point, b: Point, size: Size): Rect {
    return Rect.round(Rect.scale(Rect.fromPoints(a, b), size.width, size.height));
  },
  /** 各成分を四捨五入する（幅・高さは `minSize` 以上）。 */
  round(r: Rect, minSize = 0): Rect {
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.max(minSize, Math.round(r.width)),
      height: Math.max(minSize, Math.round(r.height)),
    };
  },
  /** 位置とサイズを指定倍率で拡縮する。 */
  scale(r: Rect, scaleX: number, scaleY = scaleX): Rect {
    return {
      x: r.x * scaleX,
      y: r.y * scaleY,
      width: r.width * scaleX,
      height: r.height * scaleY,
    };
  },
  /** 矩形の中心点を返す。 */
  center(r: Rect): Point {
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  },
  /** `[0, container]` の範囲内にクリップした矩形を返す。 */
  clipTo(r: Bounds | Rect, container: Size): Rect {
    const b = "left" in r ? r : toBounds(r);
    const left = clamp(b.left, 0, container.width);
    const top = clamp(b.top, 0, container.height);
    const right = clamp(b.right, 0, container.width);
    const bottom = clamp(b.bottom, 0, container.height);
    return { x: left, y: top, width: right - left, height: bottom - top };
  },
  /** アスペクト比を保ったまま `container` 中央に収まる整数矩形を計算する。 */
  fitInside(content: Size, container: Size): Rect {
    const scale = Math.min(container.width / content.width, container.height / content.height);
    const fitted = Size.round(Size.scale(content, scale), 1);
    return {
      x: Math.round((container.width - fitted.width) / 2),
      y: Math.round((container.height - fitted.height) / 2),
      width: fitted.width,
      height: fitted.height,
    };
  },
  /** 正規化座標 (0..1) の2点から CSS `%` 配置スタイルを作る。 */
  toPercentStyle(a: Point, b: Point) {
    const r = Rect.fromPoints(a, b);
    return {
      left: r.x * 100 + "%",
      top: r.y * 100 + "%",
      width: r.width * 100 + "%",
      height: r.height * 100 + "%",
    };
  },
};
