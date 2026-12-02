import { clamp, Rect, Size } from "./geometry";
import { canvasLayout, cardWidth, canvasToOverlay } from "./canvas-layout";
import { clampAxis } from "../../server/pw-geometry.mjs";
import {
  displayPartLabel,
  isConnectorShape,
  letter,
  mapMarkPoints,
  markPoints,
  type Board,
  type Mark,
} from "./model";

export type AgentImageAsset = {
  id: string;
  label: string;
  mimeType: "image/jpeg" | "image/png";
  data: string;
  width: number;
  height: number;
  hasMarks: boolean;
};

export type AgentCropAsset = {
  markId: string;
  surfaceId?: string;
  markNum: number;
  label: string;
  mimeType: "image/png";
  data: string;
  cleanData?: string;
  width: number;
  height: number;
  /** Crop rectangle in surface CSS px matching the Clean Before image. */
  cropRect?: { x: number; y: number; width: number; height: number };
};

const AGENT_MAX_EDGE = 1280;
const AGENT_JPEG_QUALITY = 0.85;

export function encodeCanvas(canvas: HTMLCanvasElement, mimeType: "image/jpeg" | "image/png") {
  const url =
    mimeType === "image/jpeg"
      ? canvas.toDataURL("image/jpeg", AGENT_JPEG_QUALITY)
      : canvas.toDataURL("image/png");
  const comma = url.indexOf(",");
  return comma >= 0 ? url.slice(comma + 1) : url;
}

export function drawMark(
  ctx: CanvasRenderingContext2D,
  mark: Mark,
  w: number,
  h: number,
  hidePin = false,
) {
  for (const [i, shape] of (mark.extra ?? []).entries()) {
    const connector = isConnectorShape(shape);
    drawMark(
      ctx,
      {
        ...mark,
        ...shape,
        extra: undefined,
        num: 0,
        body: connector ? "" : displayPartLabel(mark, i + 1),
      },
      w,
      h,
      connector,
    );
  }
  const label = mark.num ? String(mark.num) : mark.body;
  const ax = mark.start.x * w,
    ay = mark.start.y * h,
    bx = mark.end.x * w,
    by = mark.end.y * h;
  let x = ax,
    y = ay;
  ctx.strokeStyle = ctx.fillStyle = mark.color;
  ctx.lineWidth = 3;
  if (mark.kind === "rectangle" || mark.kind === "ellipse") {
    const box = Rect.fromPoints({ x: ax, y: ay }, { x: bx, y: by });
    x = box.x;
    y = box.y;
    if (mark.kind === "rectangle") ctx.strokeRect(box.x, box.y, box.width, box.height);
    else {
      const center = Rect.center(box);
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, box.width / 2, box.height / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (mark.kind === "arrow") {
    const a = Math.atan2(by - ay, bx - ax);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - 18 * Math.cos(a - 0.45), by - 18 * Math.sin(a - 0.45));
    ctx.lineTo(bx - 18 * Math.cos(a + 0.45), by - 18 * Math.sin(a + 0.45));
    ctx.fill();
  } else if (mark.kind === "text") {
    ctx.font = "bold 24px sans-serif";
    for (const [i, line] of mark.body.split("\n").entries())
      ctx.fillText(line, ax, ay + 28 * (i + 1));
  }
  if (hidePin || !label) return;
  ctx.font = "bold 17px sans-serif";
  const r = 15,
    half = Math.max(r, ctx.measureText(label).width / 2 + 7),
    cx = clamp(x, half, w - half),
    cy = clamp(y, r, h - r);
  ctx.beginPath();
  ctx.roundRect(cx - half, cy - r, half * 2, r * 2, r);
  ctx.fillStyle = mark.color;
  ctx.fill();
  ctx.strokeStyle = "white";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, cy);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

export function buildSurfaceOverview(
  id: string,
  label: string,
  image: HTMLImageElement,
  surfaceSize: Size,
  marks: Mark[],
): AgentImageAsset | null {
  const scale = Math.min(1, AGENT_MAX_EDGE / Math.max(surfaceSize.width, surfaceSize.height));
  const { width: w, height: h } = Size.round(Size.scale(surfaceSize, scale), 1);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  for (const mark of marks) drawMark(ctx, mark, w, h);
  return {
    id,
    label,
    mimeType: "image/jpeg",
    data: encodeCanvas(canvas, "image/jpeg"),
    width: w,
    height: h,
    hasMarks: marks.length > 0,
  };
}

export function buildMarkCrop(
  surfaceId: string,
  label: string,
  image: HTMLImageElement,
  surfaceSize: Size,
  mark: Mark,
): AgentCropAsset | null {
  const natW = image.naturalWidth || surfaceSize.width;
  const natH = image.naturalHeight || surfaceSize.height;
  if (!natW || !natH) return null;
  const xs = markPoints(mark).map((p) => p.x),
    ys = markPoints(mark).map((p) => p.y);
  const sx1 = Math.min(...xs) * natW;
  const sy1 = Math.min(...ys) * natH;
  const sx2 = Math.max(...xs) * natW;
  const sy2 = Math.max(...ys) * natH;
  const rx = clampAxis(sx1, sx2, 140, Math.min(natW, 320), natW);
  const ry = clampAxis(sy1, sy2, 140, Math.min(natH, 220), natH);
  const left = rx.lo;
  const top = ry.lo;
  const srcW = Math.max(1, rx.hi - rx.lo);
  const srcH = Math.max(1, ry.hi - ry.lo);
  const scale = Math.min(1, 960 / srcW, 720 / srcH);
  const { width: outW, height: outH } = Size.round(
    Size.scale({ width: srcW, height: srcH }, scale),
    1,
  );
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(image, left, top, srcW, srcH, 0, 0, outW, outH);
  // Capture unannotated Before crop first so Before/After pixel diff is exact (0% when unchanged).
  const cleanData = encodeCanvas(canvas, "image/png");
  const localMark = mapMarkPoints(mark, (p) => ({
    x: (p.x * natW - left) / srcW,
    y: (p.y * natH - top) / srcH,
  }));
  drawMark(ctx, localMark, outW, outH);
  return {
    markId: mark.id,
    surfaceId,
    markNum: mark.num,
    label,
    mimeType: "image/png",
    data: encodeCanvas(canvas, "image/png"),
    cleanData,
    width: outW,
    height: outH,
    cropRect: {
      x: (left / natW) * surfaceSize.width,
      y: (top / natH) * surfaceSize.height,
      width: (srcW / natW) * surfaceSize.width,
      height: (srcH / natH) * surfaceSize.height,
    },
  };
}

export function drawCanvasMap(
  ctx: CanvasRenderingContext2D,
  size: Size,
  board: Board,
  viewport: Size,
  thumbnails: Map<string, HTMLImageElement>,
) {
  const marks = board.marks.filter((m) => m.surface === "canvas");
  const header = (document.querySelector<HTMLElement>(".candidate-head")?.offsetHeight ?? 42) + 2;
  const layout = canvasLayout(board.variants, board.canvasPositions, viewport, header, marks);
  const scale = Math.min((size.width - 48) / layout.width, (size.height - 48) / layout.height);
  const camera = {
    scale,
    x: (size.width - layout.width * scale) / 2 - layout.left * scale,
    y: (size.height - layout.height * scale) / 2 - layout.top * scale,
  };
  ctx.beginPath();
  ctx.rect(0, 0, size.width, size.height);
  ctx.clip();
  ctx.fillStyle = "#f5f5f8";
  ctx.fillRect(0, 0, size.width, size.height);
  for (const [i, v] of board.variants.entries()) {
    const loc = layout.locations[i],
      x = loc.x * scale + camera.x,
      y = loc.y * scale + camera.y,
      w = cardWidth * scale,
      h = (layout.cardHeights.get(v.id) ?? layout.cardHeight) * scale;
    ctx.save();
    ctx.fillStyle = "white";
    ctx.strokeStyle = "#d5cfdf";
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const thumb = thumbnails.get(v.id);
    if (thumb) ctx.drawImage(thumb, x, y + header * scale, w, h - header * scale);
    ctx.fillStyle = "#40384e";
    ctx.font = Math.max(10, Math.min(20, 20 * scale)) + "px sans-serif";
    ctx.fillText(
      letter(i) + " · " + v.name,
      x + 5,
      y + Math.max(12, Math.min(24, header * scale * 0.8)),
    );
    ctx.restore();
  }
  for (const m of marks)
    drawMark(
      ctx,
      mapMarkPoints(m, (p) => canvasToOverlay(p, camera, size)),
      size.width,
      size.height,
    );
}
