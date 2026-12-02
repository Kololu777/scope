import {
  displayPartLabel,
  isConnectorShape,
  isOuterMark,
  letter,
  names,
  partLabel,
  statusLabels,
  statusOf,
  visibleMark,
  type Board,
  type Config,
  type DiagnosticItem,
  type Mark,
  type PageView,
  type Size,
  type Variant,
} from "./model";
import { matchesOwnedDevice, type ResponsiveDevice } from "./responsive";
import { resolveVariantViewport } from "./surface";
import type { ExportSurfaceRecipe } from "./agentBridge";
import type { AgentCropAsset } from "./exportDraw";

export function variantOverrideKey(variantId: string) {
  return "variant:" + variantId;
}

export function deviceOverrideKey(variantId: string, deviceId: string) {
  return "device:" + variantId + ":" + deviceId;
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

function formatMarkLines(
  m: Mark,
  opts: {
    isCanvas: boolean;
    recorded: Size;
    view: PageView | undefined;
    surfaceSize: Size;
    alwaysShowRecordedViewport?: boolean;
  },
): string[] {
  const { isCanvas, recorded, view, surfaceSize, alwaysShowRecordedViewport = false } = opts;
  const px = (x: number) => Math.round(x * recorded.width);
  const py = (y: number) => Math.round(y * recorded.height);
  const lines = [
    "#" + m.num + " [" + names[m.kind] + "] " + (m.body || "画像のマーク位置を確認してください。"),
    (isCanvas ? "  位置 (canvas px): (" : "  位置 (viewport px): (") +
      px(m.start.x) +
      ", " +
      py(m.start.y) +
      ") → (" +
      px(m.end.x) +
      ", " +
      py(m.end.y) +
      ")",
    ...extraShapeLines(m, px, py),
  ];
  if (alwaysShowRecordedViewport) {
    lines.push("  記録時のビューポート: " + recorded.width + " × " + recorded.height + " CSS px");
  } else if (m.viewport) {
    lines.push(
      (isOuterMark(m) ? "  記録時の外側ビューポート: " : "  記録時のビューポート: ") +
        m.viewport.width +
        " × " +
        m.viewport.height +
        " CSS px",
    );
  }
  lines.push("  状態: " + statusLabels[statusOf(m)]);
  lines.push("  注釈ID: " + m.id);
  if (statusOf(m) === "done") lines.push("  対応内容: " + (m.resolution?.body || "未記入"));
  if (view && !visibleMark(m, view, surfaceSize))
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
  return lines;
}

function promptIntroLines(allDone: boolean): string[] {
  return allDone
    ? ["添付の比較画像と番号付き注釈は、対応完了済みのフィードバック記録です。"]
    : [
        "添付の比較画像と番号付き注釈を参照し、未完了のフィードバックに沿ってソースコードを修正してください。",
        '修正が終わったら、Scope MCP の report_feedback_status に各注釈ID・status: "done"・対応内容の要約（summary）を渡して完了記録を残してください。',
      ];
}

export function makeDiagnosticsPrompt(
  config: Config,
  variant: Variant,
  variantLetter: string,
  view: PageView | undefined,
  diagnostics: DiagnosticItem[],
): string {
  const vp = resolveVariantViewport(variant, config.viewport);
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
    ...promptIntroLines(allDone),
    "ビューポート: " + config.viewport.width + " × " + config.viewport.height + " CSS px",
    "採用候補: " +
      (chosen ? letter(board.variants.indexOf(chosen)) + " · " + chosen.name : "未選択"),
    "",
  ];
  for (const v of surfaces) {
    const isCanvas = v === "canvas";
    lines.push(
      isCanvas
        ? "## 無限キャンバス"
        : v
          ? "## 候補 " + letter(board.variants.indexOf(v)) + " · " + v.name
          : "## 外側の Scope",
      "URL: " + (v && !isCanvas ? new URL(v.url, location.href).href : location.href),
    );
    const view = isCanvas ? undefined : v ? views[v.id] : outerView;
    const size =
      v && !isCanvas
        ? resolveVariantViewport(v, config.viewport)
        : v
          ? config.viewport
          : { width: innerWidth, height: innerHeight };
    if (view)
      lines.push(
        "画像の表示位置: " + view.href + " (scroll " + view.scroll.x + ", " + view.scroll.y + ")",
      );
    const marks = board.marks.filter((m) =>
      isCanvas ? m.surface === "canvas" : v ? m.variant === v.id : isOuterMark(m),
    );
    if (!marks.length) lines.push("注釈なし");
    for (const m of marks) {
      lines.push(
        ...formatMarkLines(m, {
          isCanvas,
          recorded: isCanvas ? { width: 1, height: 1 } : (m.viewport ?? size),
          view,
          surfaceSize: size,
        }),
      );
    }
    lines.push("");
  }
  lines.push(...formatDiagnosticsSection(diagnostics));
  return lines.join("\n").trim();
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
    ...promptIntroLines(allDone),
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
      lines.push(
        ...formatMarkLines(m, {
          isCanvas: false,
          recorded: m.viewport ?? device.size,
          view,
          surfaceSize: device.size,
          alwaysShowRecordedViewport: true,
        }),
      );
    }
    lines.push("");
  }
  lines.push(...formatDiagnosticsSection(diagnostics));
  return lines.join("\n").trim();
}

export function mergeExportDiagnostics(
  scopedDiagnostics: DiagnosticItem[],
  pwDiagnostics: DiagnosticItem[],
): DiagnosticItem[] {
  const byKey = new Map<string, DiagnosticItem>();
  const out: DiagnosticItem[] = [];
  for (const d of [...scopedDiagnostics, ...pwDiagnostics]) {
    const k = `${d.kind}\0${d.message}\0${d.selector ?? ""}`;
    const existing = byKey.get(k);
    if (existing) {
      if (d.severity === "error" && existing.severity !== "error") {
        existing.severity = "error";
      }
      if (d.variantLabels?.length) {
        const merged = new Set([...(existing.variantLabels ?? []), ...d.variantLabels]);
        existing.variantLabels = [...merged];
      }
      continue;
    }
    const copy: DiagnosticItem = {
      ...d,
      ...(d.variantLabels?.length ? { variantLabels: [...d.variantLabels] } : {}),
    };
    byKey.set(k, copy);
    out.push(copy);
  }
  return out;
}

export function buildExportRecipes(opts: {
  activeScope: string;
  activeVariant: Variant | undefined;
  devices: ResponsiveDevice[];
  variants: Variant[];
  includedMarks: Mark[];
  views: Record<string, PageView>;
  crops: AgentCropAsset[];
  configViewport: Size;
  tabOverrides: Map<string, string> | undefined;
}): ExportSurfaceRecipe[] {
  const {
    activeScope,
    activeVariant,
    devices,
    variants,
    includedMarks,
    views,
    crops,
    configViewport,
    tabOverrides,
  } = opts;
  const cropRectsFor = (surfaceId: string) => {
    const entries = crops
      .filter((c) => c.surfaceId === surfaceId && c.cropRect)
      .map((c) => [c.markId, c.cropRect!] as const);
    return entries.length ? Object.fromEntries(entries) : undefined;
  };
  if (activeScope === "responsive" && activeVariant) {
    return devices.map((d) => ({
      surfaceId: d.id,
      variantId: activeVariant.id,
      deviceId: d.id,
      markIds: includedMarks
        .filter((m) => matchesOwnedDevice(m, d, devices, configViewport))
        .map((m) => m.id),
      label: d.label,
      url: views[d.id]?.href || new URL(activeVariant.url, location.href).href,
      viewport: d.size,
      scroll: views[d.id]?.scroll ?? { x: 0, y: 0 },
      colorScheme: activeVariant.colorScheme,
      cropRects: cropRectsFor(d.id),
    }));
  }
  return variants.map((v) => {
    const hasOverride = Boolean(tabOverrides?.has(variantOverrideKey(v.id)));
    const useSnapshot = Boolean(v.snapshot && !hasOverride);
    const snapshotSteps = useSnapshot && v.snapshot?.steps?.length ? v.snapshot.steps : undefined;
    const targetUrl = snapshotSteps
      ? new URL(v.snapshot!.startUrl || v.url, location.href).href
      : views[v.id]?.href || new URL(v.url, location.href).href;
    return {
      surfaceId: v.id,
      variantId: v.id,
      markIds: includedMarks.filter((m) => m.variant === v.id).map((m) => m.id),
      label: v.name,
      url: targetUrl,
      viewport:
        useSnapshot && v.snapshot
          ? { width: v.snapshot.width, height: v.snapshot.height }
          : configViewport,
      scroll: views[v.id]?.scroll ?? { x: 0, y: 0 },
      colorScheme: v.colorScheme ?? (useSnapshot ? v.snapshot?.colorScheme : undefined),
      steps: snapshotSteps,
      cropRects: cropRectsFor(v.id),
    };
  });
}
