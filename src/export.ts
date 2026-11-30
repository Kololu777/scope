import { canvasLayout, cardWidth, canvasToOverlay } from "./canvas-layout";
import { capture, pageView } from "./inspect";
import { captureFrame, localWindow, readView } from "./frame-api";
import { pwCapture } from "./pwClient";
import { clampAxis } from "../scripts/pw-geometry.mjs";
import {
  displayPartLabel,
  isConnectorShape,
  isOuterMark,
  letter,
  mapMarkPoints,
  markPoints,
  names,
  partLabel,
  visibleMark,
  statusOf,
  statusLabels,
} from "./model";
import type { Board, Config, DiagnosticItem, Mark, PageView, Size, Variant } from "./model";
import { matchesOwnedDevice, type ResponsiveDevice } from "./responsive";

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

export function variantOverrideKey(variantId: string) {
  return "variant:" + variantId;
}

export function deviceOverrideKey(variantId: string, deviceId: string) {
  return "device:" + variantId + ":" + deviceId;
}

function getOverride(
  capturedOverrides: Map<string, string> | undefined,
  namespacedKey: string,
  legacyKey: string,
): string | undefined {
  if (!capturedOverrides) return undefined;
  const direct = capturedOverrides.get(namespacedKey);
  if (direct !== undefined) return direct;
  // Backward compatibility only when the map doesn't contain namespaced entries.
  for (const k of capturedOverrides.keys()) {
    if (k.startsWith("variant:") || k.startsWith("device:")) return undefined;
  }
  return capturedOverrides.get(legacyKey);
}

const AGENT_MAX_EDGE = 1280;
const AGENT_JPEG_QUALITY = 0.85;

function encodeCanvas(canvas: HTMLCanvasElement, mimeType: "image/jpeg" | "image/png") {
  const url =
    mimeType === "image/jpeg"
      ? canvas.toDataURL("image/jpeg", AGENT_JPEG_QUALITY)
      : canvas.toDataURL("image/png");
  const comma = url.indexOf(",");
  return comma >= 0 ? url.slice(comma + 1) : url;
}

function buildSurfaceOverview(
  id: string,
  label: string,
  image: HTMLImageElement,
  surfaceSize: Size,
  marks: Mark[],
): AgentImageAsset | null {
  const scale = Math.min(1, AGENT_MAX_EDGE / Math.max(surfaceSize.width, surfaceSize.height));
  const w = Math.max(1, Math.round(surfaceSize.width * scale));
  const h = Math.max(1, Math.round(surfaceSize.height * scale));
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

function buildMarkCrop(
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
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));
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
function formatDiagnosticsSection(diagnostics?: DiagnosticItem[]): string[] {
  if (!diagnostics?.length) return [];
  const lines = ["## 自動診断（Console / Network / A11y）"];
  const limit = 20;
  for (const d of diagnostics.slice(0, limit)) {
    const ownerPrefix = d.variantLabels?.length ? `[${d.variantLabels.join(", ")}] ` : "";
    lines.push(
      `- ${ownerPrefix}[${d.severity.toUpperCase()}/${d.kind}] ${d.message}${d.selector ? ` (${d.selector})` : ""}`,
    );
  }
  if (diagnostics.length > limit) {
    lines.push(
      `- …他 ${diagnostics.length - limit} 件（全 ${diagnostics.length} 件、完全版は添付の診断データを参照）`,
    );
  }
  lines.push("");
  return lines;
}

export function makeDiagnosticsPrompt(
  config: Config,
  variant: Variant,
  variantLetter: string,
  view: PageView | undefined,
  diagnostics: DiagnosticItem[],
): string {
  const vp = variant.snapshot
    ? { width: variant.snapshot.width, height: variant.snapshot.height }
    : config.viewport;
  const url = view?.href || variant.snapshot?.url || variant.url;
  const lines = [
    "# " + config.project + " — 自動診断フィードバック",
    "以下の自動診断（Console / Network / A11y）の指摘事項を確認し、該当箇所のソースコードを修正してください。",
    `対象候補: ${variantLetter} · ${variant.name} (${url})`,
    `ビューポート: ${vp.width} × ${vp.height} CSS px`,
    "",
    ...formatDiagnosticsSection(diagnostics),
  ];
  return lines.join("\n").trimEnd();
}

export function makePrompt(
  config: Config,
  board: Board,
  variants: Variant[],
  views: Record<string, PageView>,
  includeOuter = false,
  outerView?: PageView,
  includeCanvas = false,
  diagnostics?: DiagnosticItem[],
) {
  const chosen = board.variants.find((v) => v.id === board.preferred);
  const surfaces: (Variant | null | "canvas")[] = [...variants];
  if (includeOuter) surfaces.push(null);
  if (includeCanvas) surfaces.push("canvas");
  const includedMarks = surfaces.flatMap((v) =>
    board.marks.filter((m) =>
      v === "canvas" ? m.surface === "canvas" : v ? m.variant === v.id : isOuterMark(m),
    ),
  );
  const allDone = includedMarks.length > 0 && includedMarks.every((m) => statusOf(m) === "done");
  const lines = [
    "# " + config.project + " — UI レビュー",
    ...(allDone
      ? ["添付の比較画像と番号付き注釈は、対応完了済みのフィードバック記録です。"]
      : [
          "添付の比較画像と番号付き注釈を参照し、未完了のフィードバックに沿ってソースコードを修正してください。",
          '修正が終わったら、Scope MCP の report_feedback_status に各注釈ID・status: "done"・対応内容の要約（summary）を渡して完了記録を残してください。',
        ]),
    "ビューポート: " + config.viewport.width + " × " + config.viewport.height + " CSS px",
    "採用候補: " +
      (chosen ? letter(board.variants.indexOf(chosen)) + " · " + chosen.name : "未選択"),
    "",
  ];
  for (const v of surfaces) {
    lines.push(
      v === "canvas"
        ? "## 無限キャンバス"
        : v
          ? "## 候補 " + letter(board.variants.indexOf(v)) + " · " + v.name
          : "## 外側の Scope",
      "URL: " + (v && v !== "canvas" ? new URL(v.url, location.href).href : location.href),
    );
    const view = v === "canvas" ? undefined : v ? views[v.id] : outerView;
    const size =
      v && v !== "canvas" && v.snapshot
        ? { width: v.snapshot.width, height: v.snapshot.height }
        : v
          ? config.viewport
          : { width: innerWidth, height: innerHeight };
    if (view)
      lines.push(
        "画像の表示位置: " + view.href + " (scroll " + view.scroll.x + ", " + view.scroll.y + ")",
      );
    const marks = board.marks.filter((m) =>
      v === "canvas" ? m.surface === "canvas" : v ? m.variant === v.id : isOuterMark(m),
    );
    if (!marks.length) lines.push("注釈なし");
    for (const m of marks) {
      const recorded = v === "canvas" ? { width: 1, height: 1 } : (m.viewport ?? size);
      const px = (x: number) => Math.round(x * recorded.width),
        py = (y: number) => Math.round(y * recorded.height);
      lines.push(
        "#" +
          m.num +
          " [" +
          names[m.kind] +
          "] " +
          (m.body || "画像のマーク位置を確認してください。"),
        (v === "canvas" ? "  位置 (canvas px): (" : "  位置 (viewport px): (") +
          px(m.start.x) +
          ", " +
          py(m.start.y) +
          ") → (" +
          px(m.end.x) +
          ", " +
          py(m.end.y) +
          ")",
        ...extraShapeLines(m, px, py),
      );
      if (m.viewport)
        lines.push(
          (isOuterMark(m) ? "  記録時の外側ビューポート: " : "  記録時のビューポート: ") +
            m.viewport.width +
            " × " +
            m.viewport.height +
            " CSS px",
        );
      lines.push("  状態: " + statusLabels[statusOf(m)]);
      lines.push("  注釈ID: " + m.id);
      if (statusOf(m) === "done") lines.push("  対応内容: " + (m.resolution?.body || "未記入"));
      if (view && !visibleMark(m, view, size))
        lines.push("  この注釈は書き出し時の表示範囲外です。");
      if (m.view)
        lines.push(
          "  ページ: " + m.view.href + " / スクロール: " + m.view.scroll.x + ", " + m.view.scroll.y,
        );
      if (m.target) {
        const t = m.target;
        lines.push(
          "  対象: " + t.selector,
          "  要素: " +
            t.rect.width +
            " × " +
            t.rect.height +
            " px, " +
            t.display +
            ", padding " +
            t.padding +
            ", gap " +
            t.gap,
        );
        if (t.source) lines.push("  ソース: " + t.source);
      }
    }
    lines.push("");
  }
  lines.push(...formatDiagnosticsSection(diagnostics));
  return lines.join("\n").trim();
}
/** Figures that share one comment are listed by the labels drawn on the image (3, 3-2, 3-3 …). */
function extraShapeLines(m: Mark, px: (x: number) => number, py: (y: number) => number) {
  if (!m.extra?.length) return [];
  return [
    "  同じ注釈の追加図形（画像のラベル " +
      partLabel(m.num, 0) +
      " が上の位置。コメントはすべての図形を合わせて読んでください）:",
    ...m.extra.map((s, i) => {
      if (isConnectorShape(s)) {
        const fromLabel = displayPartLabel(m, s.fromPart!);
        const toLabel = displayPartLabel(m, s.toPart!);
        return (
          "    " +
          fromLabel +
          " → " +
          toLabel +
          " [接続矢印] (" +
          px(s.start.x) +
          ", " +
          py(s.start.y) +
          ") → (" +
          px(s.end.x) +
          ", " +
          py(s.end.y) +
          ")"
        );
      }
      return (
        "    " +
        displayPartLabel(m, i + 1) +
        " [" +
        names[s.kind] +
        "] (" +
        px(s.start.x) +
        ", " +
        py(s.start.y) +
        ") → (" +
        px(s.end.x) +
        ", " +
        py(s.end.y) +
        ")"
      );
    }),
  ];
}
function drawMark(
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
    x = Math.min(ax, bx);
    y = Math.min(ay, by);
    if (mark.kind === "rectangle") ctx.strokeRect(x, y, Math.abs(bx - ax), Math.abs(by - ay));
    else {
      ctx.beginPath();
      ctx.ellipse(
        (ax + bx) / 2,
        (ay + by) / 2,
        Math.abs(bx - ax) / 2,
        Math.abs(by - ay) / 2,
        0,
        0,
        Math.PI * 2,
      );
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
    cx = Math.max(half, Math.min(w - half, x)),
    cy = Math.max(r, Math.min(h - r, y));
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
async function quickReadView(
  frame: HTMLIFrameElement | undefined,
  fallbackUrl: string,
): Promise<PageView> {
  const fallback: PageView = {
    href: new URL(fallbackUrl, location.href).href,
    scroll: { x: 0, y: 0 },
  };
  if (!frame) return fallback;
  const win = localWindow(frame);
  if (win) return pageView(win);
  return Promise.race([
    readView(frame).catch(() => fallback),
    new Promise<PageView>((resolve) => window.setTimeout(() => resolve(fallback), 150)),
  ]);
}

export async function makeImage(
  board: Board,
  variants: Variant[],
  size: Size,
  frames: Map<string, HTMLIFrameElement>,
  includeOuter = false,
  includeCanvas = false,
  capturedOverrides?: Map<string, string>,
  autoPlaywrightFallback = typeof location !== "undefined" && location.port !== "5175",
) {
  const surfaces: (Variant | null | "canvas")[] = [...variants];
  if (includeOuter) surfaces.push(null);
  if (includeCanvas) surfaces.push("canvas");
  const outerSize = { width: innerWidth, height: innerHeight };
  const surfaceSizeFor = (s: Variant | null | "canvas"): Size =>
    s === "canvas"
      ? { width: 1280, height: 800 }
      : s
        ? s.snapshot && !getOverride(capturedOverrides, variantOverrideKey(s.id), s.id)
          ? { width: s.snapshot.width, height: s.snapshot.height }
          : size
        : outerSize;
  const ratio = Math.max(
    ...surfaces.map((v) => {
      const dim = surfaceSizeFor(v);
      return dim.height / Math.max(1, dim.width);
    }),
  );
  const cols = Math.min(2, surfaces.length),
    rows = Math.ceil(surfaces.length / cols);
  const maxSurfaceWidth = Math.max(...surfaces.map((s) => surfaceSizeFor(s).width));
  const cell = Math.max(
    1,
    Math.min(
      includeOuter || includeCanvas ? 1280 : Math.min(1280, maxSurfaceWidth),
      Math.floor(11500 / (rows * ratio + 1)),
      Math.floor(Math.sqrt(16000000 / (surfaces.length * ratio))),
    ),
  );
  const h = Math.max(1, Math.round(cell * ratio)),
    gap = 18,
    header = 52;
  const canvas = document.createElement("canvas");
  canvas.width = cols * (cell + gap) + gap;
  canvas.height = rows * (header + h + gap) + gap;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作成できませんでした。");
  const views: Record<string, PageView> = {};
  ctx.fillStyle = "#f4f3f8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let outerView: PageView | undefined;
  const thumbnails = new Map<string, HTMLImageElement>();
  const agentImages: AgentImageAsset[] = [];
  const crops: AgentCropAsset[] = [];
  const fallbackDiagnostics: DiagnosticItem[] = [];
  const fallbackSurfaces: string[] = [];
  for (const [i, v] of surfaces.entries()) {
    const x = gap + (i % cols) * (cell + gap),
      y = gap + Math.floor(i / cols) * (h + header + gap);
    if (v === "canvas") {
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, cell, header);
      ctx.fillStyle = "#201e2b";
      ctx.font = "bold 22px sans-serif";
      ctx.fillText("無限キャンバス · 配置図", 16, 34);
      ctx.translate(0, header);
      drawCanvasMap(
        ctx,
        { width: cell, height: Math.round(cell * 0.625) },
        board,
        size,
        thumbnails,
      );
      ctx.restore();
      const mapCanvas = document.createElement("canvas");
      mapCanvas.width = 1280;
      mapCanvas.height = 800;
      const mapCtx = mapCanvas.getContext("2d");
      if (mapCtx) {
        drawCanvasMap(mapCtx, { width: 1280, height: 800 }, board, size, thumbnails);
        agentImages.push({
          id: "canvas",
          label: "無限キャンバス · 配置図",
          mimeType: "image/jpeg",
          data: encodeCanvas(mapCanvas, "image/jpeg"),
          width: 1280,
          height: 800,
          hasMarks: board.marks.some((m) => m.surface === "canvas"),
        });
      }
      continue;
    }
    const surfaceSize = surfaceSizeFor(v);
    const fitScale = Math.min(cell / surfaceSize.width, h / surfaceSize.height);
    const drawW = Math.max(1, Math.round(surfaceSize.width * fitScale));
    const drawH = Math.max(1, Math.round(surfaceSize.height * fitScale));
    const drawX = Math.round((cell - drawW) / 2);
    const drawY = Math.round((h - drawH) / 2);
    let source: string, view: PageView;
    const name = v ? v.name : "外側の Scope";
    const label = v ? letter(board.variants.indexOf(v)) + " · " + name : name;
    if (v) {
      const override = getOverride(capturedOverrides, variantOverrideKey(v.id), v.id);
      const frame = frames.get(v.id);
      if (override) {
        source = override;
        view = await quickReadView(frame, v.url);
      } else if (v.snapshot?.imageUrl) {
        source = v.snapshot.imageUrl;
        view = {
          href: v.snapshot.url || new URL(v.url, location.href).href,
          scroll: v.snapshot.scroll ?? { x: 0, y: 0 },
        };
      } else {
        if (!frame) {
          if (!autoPlaywrightFallback) {
            throw new Error(name + " の読み込みを待ってから再度お試しください。");
          }
          try {
            const resolved = new URL(v.url, location.href).href;
            const pw = await pwCapture({
              url: resolved,
              viewport: size,
              colorScheme: v.colorScheme,
            });
            source = pw.dataUrl;
            view = { href: pw.finalUrl, scroll: pw.scroll };
            fallbackDiagnostics.push(...pw.diagnostics);
            fallbackSurfaces.push(label);
          } catch {
            throw new Error(name + " の読み込みを待ってから再度お試しください。");
          }
        } else {
          try {
            view = await readView(frame);
            source = await captureFrame(frame, size);
          } catch (e) {
            if (!autoPlaywrightFallback) {
              throw new Error(name + " — " + (e instanceof Error ? e.message : String(e)));
            }
            // Transparent fallback: preserve live href/scroll when readable, and notify the user in ExportForm.
            try {
              const liveView = await quickReadView(frame, v.url);
              const pw = await pwCapture({
                url: liveView.href,
                viewport: size,
                scroll: liveView.scroll,
                colorScheme: v.colorScheme,
              });
              source = pw.dataUrl;
              view = { href: pw.finalUrl, scroll: pw.scroll };
              fallbackDiagnostics.push(...pw.diagnostics);
              fallbackSurfaces.push(label);
            } catch {
              throw new Error(name + " — " + (e instanceof Error ? e.message : String(e)));
            }
          }
        }
      }
      views[v.id] = view;
    } else {
      view = pageView(window);
      outerView = view;
      source = await capture(window, surfaceSize, true);
    }
    const image = new Image();
    image.src = source;
    await image.decode();
    if (v && includeCanvas) thumbnails.set(v.id, image);
    ctx.fillStyle = "white";
    ctx.fillRect(x, y, cell, header);
    ctx.fillStyle = "#201e2b";
    ctx.font = "bold 22px sans-serif";
    ctx.fillText(
      v
        ? letter(board.variants.indexOf(v)) +
            "   " +
            name +
            (board.preferred === v.id ? "   ★" : "")
        : name,
      x + 16,
      y + 34,
    );
    ctx.save();
    ctx.translate(x, y + header);
    ctx.fillStyle = "#eceaf3";
    ctx.fillRect(0, 0, cell, h);
    ctx.translate(drawX, drawY);
    ctx.beginPath();
    ctx.rect(0, 0, drawW, drawH);
    ctx.clip();
    ctx.drawImage(image, 0, 0, drawW, drawH);
    const surfaceMarks: Mark[] = [];
    for (const m of board.marks.filter((m) => (v ? m.variant === v.id : isOuterMark(m)))) {
      const mark = visibleMark(m, view, surfaceSize);
      if (mark) {
        surfaceMarks.push(mark);
        drawMark(ctx, mark, drawW, drawH);
        const crop = buildMarkCrop(v?.id ?? "outer", label, image, surfaceSize, mark);
        if (crop) crops.push(crop);
      }
    }
    ctx.restore();
    const overview = buildSurfaceOverview(
      v ? v.id : "outer",
      label,
      image,
      surfaceSize,
      surfaceMarks,
    );
    if (overview) agentImages.push(overview);
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG を作成できませんでした。"))),
      "image/png",
    ),
  );
  return {
    blob,
    views,
    outerView,
    agentImages,
    crops,
    diagnostics: fallbackDiagnostics,
    fallbackSurfaces,
  };
}

export function makeResponsivePrompt(
  config: Config,
  board: Board,
  variant: Variant,
  devices: ResponsiveDevice[],
  views: Record<string, PageView>,
  diagnostics?: DiagnosticItem[],
) {
  const chosen = board.variants.find((v) => v.id === board.preferred);
  const includedMarks = devices.flatMap((device) =>
    board.marks.filter(
      (m) => m.variant === variant.id && matchesOwnedDevice(m, device, devices, config.viewport),
    ),
  );
  const allDone = includedMarks.length > 0 && includedMarks.every((m) => statusOf(m) === "done");
  const lines = [
    "# " + config.project + " — レスポンシブ UI レビュー",
    ...(allDone
      ? ["添付の比較画像と番号付き注釈は、対応完了済みのフィードバック記録です。"]
      : [
          "添付の比較画像と番号付き注釈を参照し、未完了のフィードバックに沿ってソースコードを修正してください。",
          '修正が終わったら、Scope MCP の report_feedback_status に各注釈ID・status: "done"・対応内容の要約（summary）を渡して完了記録を残してください。',
        ]),
    "対象候補: " + letter(board.variants.indexOf(variant)) + " · " + variant.name,
    "採用候補: " +
      (chosen ? letter(board.variants.indexOf(chosen)) + " · " + chosen.name : "未選択"),
    "URL: " + new URL(variant.url, location.href).href,
    "",
  ];
  for (const device of devices) {
    lines.push("## " + device.label);
    const view = views[device.id];
    if (view)
      lines.push(
        "画像の表示位置: " + view.href + " (scroll " + view.scroll.x + ", " + view.scroll.y + ")",
      );
    const marks = board.marks.filter(
      (m) => m.variant === variant.id && matchesOwnedDevice(m, device, devices, config.viewport),
    );
    if (!marks.length) lines.push("注釈なし");
    for (const m of marks) {
      const recorded = m.viewport ?? device.size;
      const px = (x: number) => Math.round(x * recorded.width),
        py = (y: number) => Math.round(y * recorded.height);
      lines.push(
        "#" +
          m.num +
          " [" +
          names[m.kind] +
          "] " +
          (m.body || "画像のマーク位置を確認してください。"),
        "  位置 (viewport px): (" +
          px(m.start.x) +
          ", " +
          py(m.start.y) +
          ") → (" +
          px(m.end.x) +
          ", " +
          py(m.end.y) +
          ")",
        ...extraShapeLines(m, px, py),
        "  記録時のビューポート: " + recorded.width + " × " + recorded.height + " CSS px",
        "  状態: " + statusLabels[statusOf(m)],
        "  注釈ID: " + m.id,
      );
      if (statusOf(m) === "done") lines.push("  対応内容: " + (m.resolution?.body || "未記入"));
      if (view && !visibleMark(m, view, device.size))
        lines.push("  この注釈は書き出し時の表示範囲外です。");
      if (m.view)
        lines.push(
          "  ページ: " + m.view.href + " / スクロール: " + m.view.scroll.x + ", " + m.view.scroll.y,
        );
      if (m.target) {
        const t = m.target;
        lines.push(
          "  対象: " + t.selector,
          "  要素: " +
            t.rect.width +
            " × " +
            t.rect.height +
            " px, " +
            t.display +
            ", padding " +
            t.padding +
            ", gap " +
            t.gap,
        );
        if (t.source) lines.push("  ソース: " + t.source);
      }
    }
    lines.push("");
  }
  lines.push(...formatDiagnosticsSection(diagnostics));
  return lines.join("\n").trim();
}

export async function makeResponsiveImage(
  board: Board,
  variant: Variant,
  devices: ResponsiveDevice[],
  frames: Map<string, HTMLIFrameElement>,
  fallbackViewport: Size,
  capturedOverrides?: Map<string, string>,
  autoPlaywrightFallback = typeof location !== "undefined" && location.port !== "5175",
) {
  const gap = 18,
    header = 52;
  const views: Record<string, PageView> = {};
  const fallbackDiagnostics: DiagnosticItem[] = [];
  const fallbackSurfaces: string[] = [];
  const captured: { device: ResponsiveDevice; image: HTMLImageElement; view: PageView }[] = [];
  for (const device of devices) {
    const override = getOverride(
      capturedOverrides,
      deviceOverrideKey(variant.id, device.id),
      device.id,
    );
    const frame = frames.get(device.id);
    let source: string, view: PageView;
    if (override) {
      source = override;
      view = await quickReadView(frame, variant.url);
    } else if (
      variant.snapshot?.imageUrl &&
      variant.snapshot.width === device.size.width &&
      variant.snapshot.height === device.size.height
    ) {
      source = variant.snapshot.imageUrl;
      view = {
        href: variant.snapshot.url || new URL(variant.url, location.href).href,
        scroll: variant.snapshot.scroll ?? { x: 0, y: 0 },
      };
    } else {
      if (!frame) throw new Error(device.label + " の読み込みを待ってから再度お試しください。");
      try {
        view = await readView(frame);
        source = await captureFrame(frame, device.size);
      } catch (e) {
        if (!autoPlaywrightFallback) {
          throw new Error(device.label + " — " + (e instanceof Error ? e.message : String(e)));
        }
        try {
          const liveView = await quickReadView(frame, variant.url);
          const pw = await pwCapture({
            url: liveView.href,
            viewport: device.size,
            scroll: liveView.scroll,
            colorScheme: variant.colorScheme,
          });
          source = pw.dataUrl;
          view = { href: pw.finalUrl, scroll: pw.scroll };
          fallbackDiagnostics.push(...pw.diagnostics);
          fallbackSurfaces.push(device.label);
        } catch {
          throw new Error(device.label + " — " + (e instanceof Error ? e.message : String(e)));
        }
      }
    }
    views[device.id] = view;
    const image = new Image();
    image.src = source;
    await image.decode();
    captured.push({ device, image, view });
  }
  const targetHeight = 860;
  const rawCells = captured.map((item) => {
    const scale = Math.min(1, targetHeight / item.device.size.height);
    return {
      ...item,
      w: Math.max(1, Math.round(item.device.size.width * scale)),
      h: Math.max(1, Math.round(item.device.size.height * scale)),
    };
  });
  const rawWidth = rawCells.reduce((sum, c) => sum + c.w, 0) + gap * (rawCells.length + 1);
  const fitFactor =
    rawWidth > 1568
      ? (1568 - gap * (rawCells.length + 1)) / (rawWidth - gap * (rawCells.length + 1))
      : 1;
  const cells = rawCells.map((c) => ({
    ...c,
    w: Math.max(1, Math.round(c.w * fitFactor)),
    h: Math.max(1, Math.round(c.h * fitFactor)),
  }));
  const totalWidth = cells.reduce((sum, c) => sum + c.w, 0) + gap * (cells.length + 1);
  const maxHeight = Math.max(...cells.map((c) => c.h));
  const canvas = document.createElement("canvas");
  canvas.width = totalWidth;
  canvas.height = header + maxHeight + gap * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作成できませんでした。");
  ctx.fillStyle = "#f4f3f8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const agentImages: AgentImageAsset[] = [];
  const crops: AgentCropAsset[] = [];
  let x = gap;
  for (const c of cells) {
    ctx.fillStyle = "white";
    ctx.fillRect(x, gap, c.w, header);
    ctx.fillStyle = "#201e2b";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText(c.device.label, x + 12, gap + 32);
    ctx.save();
    ctx.translate(x, gap + header);
    ctx.beginPath();
    ctx.rect(0, 0, c.w, c.h);
    ctx.clip();
    ctx.drawImage(c.image, 0, 0, c.w, c.h);
    const deviceMarks: Mark[] = [];
    for (const m of board.marks.filter(
      (m) => m.variant === variant.id && matchesOwnedDevice(m, c.device, devices, fallbackViewport),
    )) {
      const mark = visibleMark(m, c.view, c.device.size);
      if (mark) {
        deviceMarks.push(mark);
        drawMark(ctx, mark, c.w, c.h);
        const crop = buildMarkCrop(c.device.id, c.device.label, c.image, c.device.size, mark);
        if (crop) crops.push(crop);
      }
    }
    ctx.restore();
    const overview = buildSurfaceOverview(
      c.device.id,
      c.device.label,
      c.image,
      c.device.size,
      deviceMarks,
    );
    if (overview) agentImages.push(overview);
    x += c.w + gap;
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG を作成できませんでした。"))),
      "image/png",
    ),
  );
  return {
    blob,
    views,
    agentImages,
    crops,
    diagnostics: fallbackDiagnostics,
    fallbackSurfaces,
  };
}

function drawCanvasMap(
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
