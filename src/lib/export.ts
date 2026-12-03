import { Rect, Size } from "./geometry";
import { capture, pageView } from "./inspect";
import { captureFrame, isElectronDesktop, localWindow, readView } from "./frame-api";
import { pwCapture } from "./pwClient";
import { isOuterMark, letter, visibleMark } from "./model";
import type { Board, DiagnosticItem, Mark, PageView, SnapshotMeta, Variant } from "./model";
import { matchesOwnedDevice, type ResponsiveDevice } from "./responsive";
import { resolveSurfaceSnapshot, resolveVariantViewport } from "./surface";
import {
  buildMarkCrop,
  buildSurfaceOverview,
  drawCanvasMap,
  drawMark,
  encodeCanvas,
  type AgentCropAsset,
  type AgentImageAsset,
} from "./exportDraw";
import {
  buildExportRecipes,
  deviceOverrideKey,
  makeDiagnosticsPrompt,
  makePrompt,
  makeResponsivePrompt,
  mergeExportDiagnostics,
  variantOverrideKey,
} from "./exportPrompt";

export {
  buildExportRecipes,
  deviceOverrideKey,
  makeDiagnosticsPrompt,
  makePrompt,
  makeResponsivePrompt,
  mergeExportDiagnostics,
  variantOverrideKey,
};
export type { AgentCropAsset, AgentImageAsset };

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

async function resolveSurfaceCapture(opts: {
  displayName: string;
  label: string;
  url: string;
  viewport: Size;
  colorScheme?: "light" | "dark";
  override: string | undefined;
  snapshot: SnapshotMeta | undefined;
  frame: HTMLIFrameElement | undefined;
  allowMissingFrameFallback: boolean;
  autoPlaywrightFallback: boolean;
  fallbackDiagnostics: DiagnosticItem[];
  fallbackSurfaces: string[];
}): Promise<{ source: string; view: PageView }> {
  const {
    displayName,
    label,
    url,
    viewport,
    colorScheme,
    override,
    snapshot,
    frame,
    allowMissingFrameFallback,
    autoPlaywrightFallback,
    fallbackDiagnostics,
    fallbackSurfaces,
  } = opts;
  if (override) {
    return { source: override, view: await quickReadView(frame, url) };
  }
  if (snapshot?.imageUrl) {
    return {
      source: snapshot.imageUrl,
      view: {
        href: snapshot.url || new URL(url, location.href).href,
        scroll: snapshot.scroll ?? { x: 0, y: 0 },
      },
    };
  }
  if (!frame) {
    if (!allowMissingFrameFallback || !autoPlaywrightFallback || isElectronDesktop()) {
      throw new Error(displayName + " の読み込みを待ってから再度お試しください。");
    }
    try {
      const resolved = new URL(url, location.href).href;
      const pw = await pwCapture({ url: resolved, viewport, colorScheme, lightweight: true });
      fallbackDiagnostics.push(...pw.diagnostics);
      fallbackSurfaces.push(label);
      return { source: pw.dataUrl, view: { href: pw.finalUrl, scroll: pw.scroll } };
    } catch {
      throw new Error(displayName + " の読み込みを待ってから再度お試しください。");
    }
  }
  let readOk = false;
  let readViewResult: PageView | undefined;
  try {
    readViewResult = await readView(frame);
    readOk = true;
    const source = await captureFrame(frame, viewport);
    return { source, view: readViewResult };
  } catch (e) {
    if (!autoPlaywrightFallback || isElectronDesktop()) {
      throw new Error(displayName + " — " + (e instanceof Error ? e.message : String(e)));
    }
    // Transparent fallback: preserve live href/scroll when readable, and notify the user in ExportForm.
    try {
      const liveView =
        readOk && readViewResult
          ? readViewResult
          : { href: new URL(url, location.href).href, scroll: { x: 0, y: 0 } };
      const pw = await pwCapture({
        url: liveView.href,
        viewport,
        scroll: liveView.scroll,
        colorScheme,
        lightweight: true,
      });
      fallbackDiagnostics.push(...pw.diagnostics);
      fallbackSurfaces.push(label);
      return { source: pw.dataUrl, view: { href: pw.finalUrl, scroll: pw.scroll } };
    } catch {
      throw new Error(displayName + " — " + (e instanceof Error ? e.message : String(e)));
    }
  }
}

async function decodeImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG を作成できませんでした。"))),
      "image/png",
    ),
  );
}

function renderAnnotatedSurface(opts: {
  ctx: CanvasRenderingContext2D;
  surfaceId: string;
  label: string;
  image: HTMLImageElement;
  surfaceSize: Size;
  view: PageView;
  drawSize: Size;
  marks: Mark[];
  crops: AgentCropAsset[];
  agentImages: AgentImageAsset[];
}) {
  const { ctx, surfaceId, label, image, surfaceSize, view, drawSize, marks, crops, agentImages } =
    opts;
  const surfaceMarks: Mark[] = [];
  for (const m of marks) {
    const mark = visibleMark(m, view, surfaceSize);
    if (mark) {
      surfaceMarks.push(mark);
      drawMark(ctx, mark, drawSize.width, drawSize.height);
      const crop = buildMarkCrop(surfaceId, label, image, surfaceSize, mark);
      if (crop) crops.push(crop);
    }
  }
  const overview = buildSurfaceOverview(surfaceId, label, image, surfaceSize, surfaceMarks);
  if (overview) agentImages.push(overview);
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
        ? getOverride(capturedOverrides, variantOverrideKey(s.id), s.id)
          ? (s.viewport ?? size)
          : resolveVariantViewport(s, size)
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
    const drawRect = Rect.fitInside(surfaceSize, { width: cell, height: h });
    let source: string, view: PageView;
    const name = v ? v.name : "外側の Scope";
    const label = v ? letter(board.variants.indexOf(v)) + " · " + name : name;
    if (v) {
      const resolved = await resolveSurfaceCapture({
        displayName: name,
        label,
        url: v.url,
        viewport: surfaceSize,
        colorScheme: v.colorScheme,
        override: getOverride(capturedOverrides, variantOverrideKey(v.id), v.id),
        snapshot: v.snapshot,
        frame: frames.get(v.id),
        allowMissingFrameFallback: true,
        autoPlaywrightFallback,
        fallbackDiagnostics,
        fallbackSurfaces,
      });
      source = resolved.source;
      view = resolved.view;
      views[v.id] = view;
    } else {
      view = pageView(window);
      outerView = view;
      source = await capture(window, surfaceSize, true);
    }
    const image = await decodeImage(source);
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
    ctx.translate(drawRect.x, drawRect.y);
    ctx.beginPath();
    ctx.rect(0, 0, drawRect.width, drawRect.height);
    ctx.clip();
    ctx.drawImage(image, 0, 0, drawRect.width, drawRect.height);
    renderAnnotatedSurface({
      ctx,
      surfaceId: v ? v.id : "outer",
      label,
      image,
      surfaceSize,
      view,
      drawSize: { width: drawRect.width, height: drawRect.height },
      marks: board.marks.filter((m) => (v ? m.variant === v.id : isOuterMark(m))),
      crops,
      agentImages,
    });
    ctx.restore();
  }
  const blob = await canvasToPngBlob(canvas);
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
    const resolved = await resolveSurfaceCapture({
      displayName: device.label,
      label: device.label,
      url: variant.url,
      viewport: device.size,
      colorScheme: variant.colorScheme,
      override: getOverride(capturedOverrides, deviceOverrideKey(variant.id, device.id), device.id),
      snapshot: resolveSurfaceSnapshot(variant, device.size, device.id),
      frame: frames.get(device.id),
      allowMissingFrameFallback: false,
      autoPlaywrightFallback,
      fallbackDiagnostics,
      fallbackSurfaces,
    });
    views[device.id] = resolved.view;
    captured.push({ device, image: await decodeImage(resolved.source), view: resolved.view });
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
    renderAnnotatedSurface({
      ctx,
      surfaceId: c.device.id,
      label: c.device.label,
      image: c.image,
      surfaceSize: c.device.size,
      view: c.view,
      drawSize: { width: c.w, height: c.h },
      marks: board.marks.filter(
        (m) =>
          m.variant === variant.id && matchesOwnedDevice(m, c.device, devices, fallbackViewport),
      ),
      crops,
      agentImages,
    });
    ctx.restore();
    x += c.w + gap;
  }
  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    views,
    agentImages,
    crops,
    diagnostics: fallbackDiagnostics,
    fallbackSurfaces,
  };
}
