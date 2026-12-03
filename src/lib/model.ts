import {
  connectorEndpoints,
  isConnectorShape,
  markContentFingerprint,
  moveKanbanCard,
  nextMarkNumber,
  orderedFeedback,
  rayBoxEdge,
  removeMarkShape,
  renumberBodyMarkRefs,
  statusOf,
  syncMarkConnectors,
} from "../../server/board-ops.mjs";
import { reconcileFeedback, type FeedbackResolution } from "./releasedFeedback";
import type { Point, Rect, Size } from "./geometry";
import type { GenreIcon } from "./genre-icons";
import type { ResponsiveDevice } from "./responsive";

export type { Point, Rect, Size };
export {
  connectorEndpoints,
  isConnectorShape,
  markContentFingerprint,
  moveKanbanCard,
  nextMarkNumber,
  orderedFeedback,
  rayBoxEdge,
  removeMarkShape,
  renumberBodyMarkRefs,
  statusOf,
  syncMarkConnectors,
};

export const tools = ["select", "rectangle", "comment", "arrow", "ellipse", "text"] as const;
export type Tool = (typeof tools)[number];
export type Kind = Exclude<Tool, "select">;
export const statusLabels = {
  todo: "未出力",
  sent: "出力済み",
  doing: "対応中",
  done: "完了",
} as const;
export type WorkStatus = keyof typeof statusLabels;
export const feedbackViews = {
  open: "未完了のみ",
  todo: "未出力のみ",
  done: "完了のみ",
  all: "すべての状態",
} as const;
export type FeedbackView = keyof typeof feedbackViews;
export function inFeedbackView(mark: Mark, view: FeedbackView) {
  return view === "all" || (view === "open" ? statusOf(mark) !== "done" : statusOf(mark) === view);
}
export type Action = Tool | "toggle" | "inspect";
export type InspectProbeState = "loading" | "checking" | "ready" | "unavailable";
export type InspectSource = "same-origin" | "bridge" | "electron" | "snapshot" | null;
export type InspectCapability = {
  state: InspectProbeState;
  source: InspectSource;
};
export type DiagnosticSeverity = "error" | "warning" | "info";
export type DiagnosticItem = {
  severity: DiagnosticSeverity;
  kind: "console" | "network" | "a11y" | string;
  message: string;
  selector: string | null;
  url?: string;
  status?: number;
  rect?: Size & Point;
  deviceId?: string;
  viewport?: Size;
  view?: PageView;
  variantId?: string;
  variantLabels?: string[];
};
export function diagnosticKey(d: DiagnosticItem): string {
  const rect = d.rect ? `${d.rect.x},${d.rect.y},${d.rect.width},${d.rect.height}` : "";
  return `${d.deviceId ?? ""}\0${d.kind}\0${d.selector ?? ""}\0${d.message}\0${rect}`;
}
export type ReplayStep =
  | { action: "click"; selector: string }
  | { action: "fill"; selector: string; value: string }
  | { action: "wait"; ms: number }
  | { action: "scroll"; x: number; y: number };
export type SnapshotMeta = {
  id: string;
  url: string;
  startUrl?: string;
  title?: string;
  width: number;
  height: number;
  colorScheme?: "light" | "dark";
  scroll?: Point;
  steps?: ReplayStep[];
  capturedAt: string;
  imageUrl: string;
  domMapUrl: string;
  diagnosticsUrl: string;
  diagnosticsCount?: number;
  errorCount?: number;
};
export type MarkVerification = {
  exportId: string;
  rev: number;
  verifiedAt: string;
  label?: string;
  diffRatio: number | null;
  changedPixels?: number;
  cleanComparison?: boolean;
  stepErrors?: string[];
  beforeCropUrl: string | null;
  afterCropUrl: string | null;
  diffUrl: string | null;
  diagnostics?: DiagnosticItem[];
};
export type GraphGroup = {
  id: string;
  label: string;
};
export type DeclaredFlowEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
};
export type Variant = {
  id: string;
  name: string;
  url: string;
  viewport?: Size;
  snapshot?: SnapshotMeta;
  deviceSnapshots?: Record<string, SnapshotMeta>;
  colorScheme?: "light" | "dark";
  group?: string;
  source?: string;
  kind?: "page" | "modal" | "state";
};
export type PageView = { scroll: Point; href: string };
export type Measure = {
  selector: string;
  tag: string;
  rect: Size & Point;
  display: string;
  layout: string;
  gap: string;
  padding: string;
  margin: string;
  font: string;
  color: string;
  source?: string;
  fixed?: boolean;
};
export const shapeKinds = ["rectangle", "ellipse", "arrow"] as const;
export type ShapeKind = (typeof shapeKinds)[number];
/** One figure of an annotation. Extra figures share the mark's coordinate space. */
export type Shape = {
  id?: string;
  kind: ShapeKind;
  start: Point;
  end: Point;
  /** Optional linked connector endpoints (part 0 = main shape, part i+1 = extra[i]). */
  fromPart?: number;
  toPart?: number;
};
/** Display label for part `partIndex` (0 = main, i+1 = extra[i]), skipping auto-linked connector arrows. */
export function displayPartLabel(
  mark: { num: number; extra?: Shape[] },
  partIndex: number,
): string {
  if (partIndex === 0) return String(mark.num);
  let visibleIdx = 0;
  for (let i = 0; i < (mark.extra?.length ?? 0); i++) {
    if (!isConnectorShape(mark.extra![i])) visibleIdx++;
    if (i + 1 === partIndex) return partLabel(mark.num, visibleIdx);
  }
  return partLabel(mark.num, partIndex);
}
export type Mark = {
  id: string;
  deviceId?: string;
  num: number;
  variant: string | null;
  /** Canvas annotations store start and end in unscaled board coordinates. */
  surface?: "canvas";
  viewport?: Size;
  kind: Kind;
  start: Point;
  end: Point;
  /** Additional figures that belong to the same comment, e.g. "move this (1) to here (2)". */
  extra?: Shape[];
  color: string;
  body: string;
  resolution?: { body: string; at: string };
  status?: WorkStatus;
  view?: PageView;
  target?: Measure;
  diagnostics?: DiagnosticItem[];
  recipe?: ReplayStep[];
  lastExportId?: string;
  lastExportSeq?: number;
  verification?: MarkVerification;
};
/** Applies one point transform to every figure of a mark. */
export function mapMarkPoints<T extends { start: Point; end: Point; extra?: Shape[] }>(
  mark: T,
  f: (p: Point) => Point,
): T {
  return {
    ...mark,
    start: f(mark.start),
    end: f(mark.end),
    extra: mark.extra?.map((s) => ({ ...s, start: f(s.start), end: f(s.end) })),
  };
}
/** Every point of a mark, for bounding boxes. */
export function markPoints(mark: { start: Point; end: Point; extra?: Shape[] }) {
  return [mark.start, mark.end, ...(mark.extra ?? []).flatMap((s) => [s.start, s.end])];
}
/** The label of an extra figure: #3 has figures 3, 3-2, 3-3 … */
export function partLabel(num: number, index: number) {
  return index ? num + "-" + (index + 1) : String(num);
}
export function isOuterMark(m: Mark) {
  return m.variant === null && m.surface !== "canvas";
}
export function boardMarkLabel(m: Mark) {
  return m.surface === "canvas" ? "無限キャンバス" : "外側の Scope";
}
export type Board = {
  variants: Variant[];
  marks: Mark[];
  preferred: string | null;
  canvasPositions?: Record<string, Point>;
  kanbanOrder?: string[];
  previewWidth?: number;
  previewHeight?: number;
  responsiveDevices?: string[];
  updatedAt?: string;
  appliedFeedbackResolutions?: string[];
  appliedAgentUpdates?: string[];
  previewDefaultsRevision?: string;
};
export const colors = ["#7652df", "#e88b27", "#168c83", "#d64e76"];
export const names: Record<Tool, string> = {
  select: "選択",
  rectangle: "四角形",
  comment: "コメント",
  arrow: "矢印",
  ellipse: "楕円",
  text: "テキスト",
};
export const defaultKeys: Record<Action, string> = {
  select: "v",
  rectangle: "r",
  comment: "c",
  arrow: "a",
  ellipse: "o",
  text: "",
  toggle: "m",
  inspect: "i",
};
export type Config = {
  project: string;
  initialMarks?: Mark[];
  viewport: Size;
  variants: Variant[];
  shortcuts: Record<Action, string>;
  responsive?: ResponsiveDevice[];
  feedbackResolutions?: FeedbackResolution[];
  genreIcons?: Record<string, GenreIcon>;
  previousPreviewDefaults?: { revision: string; variants: Variant[] };
  baseUrl?: string;
  cwd?: string;
  groups?: GraphGroup[];
  edges?: DeclaredFlowEdge[];
  specSlug?: string;
};
export function validUrl(raw: string) {
  try {
    return ["http:", "https:"].includes(
      new URL(raw, typeof location !== "undefined" ? location.href : "http://127.0.0.1/").protocol,
    );
  } catch {
    return false;
  }
}
function isVariant(v: Variant) {
  return (
    v &&
    typeof v.id === "string" &&
    v.id.length > 0 &&
    typeof v.name === "string" &&
    !!v.name.trim() &&
    typeof v.url === "string" &&
    validUrl(v.url)
  );
}
type ResponsiveInput = {
  id: string;
  name: string;
  badge?: string;
  width: number;
  height: number;
};
function parseResponsiveDevices(raw: unknown): ResponsiveDevice[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: ResponsiveDevice[] = [];
  const seen = new Set<string>();
  for (const item of raw as Partial<ResponsiveInput>[]) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (
      !item ||
      !id ||
      seen.has(id) ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      !Number.isInteger(item.width) ||
      !Number.isInteger(item.height) ||
      item.width! < 240 ||
      item.width! > 8192 ||
      item.height! < 240 ||
      item.height! > 8192
    )
      continue;
    seen.add(id);
    const name = item.name.trim();
    const badge = (typeof item.badge === "string" && item.badge.trim()) || name;
    items.push({
      id,
      badge,
      name,
      label: `${name} · ${item.width} × ${item.height}`,
      size: { width: item.width!, height: item.height! },
    });
  }
  return items.length ? items : undefined;
}
type GraphNodeInput = {
  id?: string;
  label?: string;
  name?: string;
  url?: string;
  group?: string;
  source?: string;
  kind?: "page" | "modal" | "state";
  viewport?: Size;
  colorScheme?: "light" | "dark";
};
type GraphEdgeInput = {
  id?: string;
  source?: string;
  target?: string;
  from?: string;
  to?: string;
  label?: string;
};
type ConfigInput = Omit<Partial<Config>, "shortcuts" | "responsive" | "edges"> & {
  shortcuts?: false | Partial<Record<Action, string | null>>;
  responsive?: ResponsiveInput[];
  nodes?: GraphNodeInput[];
  edges?: GraphEdgeInput[];
  flows?: GraphEdgeInput[];
};
function resolveSpecNodeUrl(rawUrl: string, baseUrl?: string, baseConfigUrl?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    try {
      return new URL(trimmed, baseUrl).href;
    } catch {
      return "";
    }
  }
  if (trimmed.startsWith("/")) return trimmed;
  if (baseConfigUrl) {
    try {
      const origin = typeof location !== "undefined" ? location.origin : "http://127.0.0.1";
      const resolved = new URL(trimmed, new URL(baseConfigUrl, origin));
      return resolved.origin === origin
        ? resolved.pathname + resolved.search + resolved.hash
        : resolved.href;
    } catch {
      return "";
    }
  }
  return trimmed;
}
export function parseConfig(
  raw: ConfigInput,
  options?: { baseConfigUrl?: string; specSlug?: string },
): Config {
  const viewport = raw.viewport ?? { width: 1920, height: 1080 };
  const baseUrl =
    typeof raw.baseUrl === "string" && /^https?:\/\//i.test(raw.baseUrl.trim())
      ? raw.baseUrl.trim()
      : undefined;
  const cwd = typeof raw.cwd === "string" && raw.cwd.trim() ? raw.cwd.trim() : undefined;
  const parsedFromNodes: Variant[] | undefined = Array.isArray(raw.nodes)
    ? raw.nodes.map((n) => {
        const id = typeof n?.id === "string" ? n.id.trim() : "";
        const name =
          (typeof n?.label === "string" && n.label.trim()) ||
          (typeof n?.name === "string" && n.name.trim()) ||
          id;
        const url =
          typeof n?.url === "string"
            ? resolveSpecNodeUrl(n.url, baseUrl, options?.baseConfigUrl)
            : "";
        return {
          id,
          name,
          url,
          ...(typeof n?.group === "string" && n.group.trim() ? { group: n.group.trim() } : {}),
          ...(typeof n?.source === "string" && n.source.trim() ? { source: n.source.trim() } : {}),
          ...(n?.kind === "page" || n?.kind === "modal" || n?.kind === "state"
            ? { kind: n.kind }
            : {}),
          ...(n?.viewport ? { viewport: n.viewport } : {}),
          ...(n?.colorScheme === "light" || n?.colorScheme === "dark"
            ? { colorScheme: n.colorScheme }
            : {}),
        };
      })
    : undefined;
  const variants =
    parsedFromNodes ??
    raw.variants ??
    Array.from("abcd", (id) => ({
      id,
      name: "Tally",
      url: "/counter/",
    }));
  if (
    !variants.length ||
    !variants.every(isVariant) ||
    new Set(variants.map((v) => v.id)).size !== variants.length
  )
    throw new Error("variants には一意な id、名前、HTTP(S) URL を指定してください。");
  if (![viewport.width, viewport.height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192))
    throw new Error("viewport は 1〜8192 px の整数で設定してください。");
  const variantIds = new Set(variants.map((v) => v.id));
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : Array.isArray(raw.flows) ? raw.flows : [];
  const edges: DeclaredFlowEdge[] = [];
  const seenEdges = new Set<string>();
  for (const e of rawEdges) {
    const from = (e?.source ?? e?.from ?? "").trim();
    const to = (e?.target ?? e?.to ?? "").trim();
    if (!from || !to || from === to || !variantIds.has(from) || !variantIds.has(to)) continue;
    const label = typeof e?.label === "string" ? e.label.trim() : "";
    const id =
      (typeof e?.id === "string" && e.id.trim()) || `${from}->${to}${label ? ":" + label : ""}`;
    if (seenEdges.has(id)) continue;
    seenEdges.add(id);
    edges.push({ id, from, to, label });
  }
  const groups: GraphGroup[] = [];
  if (Array.isArray(raw.groups)) {
    const seenGroups = new Set<string>();
    for (const g of raw.groups) {
      const id = typeof g?.id === "string" ? g.id.trim() : "";
      const label = (typeof g?.label === "string" && g.label.trim()) || id;
      if (!id || seenGroups.has(id)) continue;
      seenGroups.add(id);
      groups.push({ id, label });
    }
  }
  const shortcuts = { ...defaultKeys };
  for (const key of Object.keys(defaultKeys) as Action[]) {
    const value = raw.shortcuts === false ? null : raw.shortcuts?.[key];
    if (value === null || value === "") shortcuts[key] = "";
    else if (typeof value === "string") shortcuts[key] = value.toLowerCase();
  }
  return {
    project: raw.project?.trim() || (raw.variants || raw.nodes ? "Workspace" : "Tally"),
    viewport,
    variants,
    shortcuts,
    responsive: parseResponsiveDevices(raw.responsive),
    genreIcons: raw.genreIcons,
    feedbackResolutions: Array.isArray(raw.feedbackResolutions)
      ? raw.feedbackResolutions
      : undefined,
    ...(baseUrl ? { baseUrl } : {}),
    ...(cwd ? { cwd } : {}),
    ...(groups.length ? { groups } : {}),
    ...(edges.length ? { edges } : {}),
    ...(options?.specSlug ? { specSlug: options.specSlug } : {}),
  };
}
export const emptyView = { scroll: { x: 0, y: 0 }, href: "" };
export function initialBoard(config: Config): Board {
  const demo =
    config.variants.every(
      (v, i) => v.id === "abcd"[i] && v.url === "/demo/index.html?variant=" + v.id,
    ) && config.variants.length === 4;
  const samples: Mark[] = demo
    ? [
        {
          id: "sample-1",
          num: 1,
          variant: "a",
          kind: "rectangle",
          start: { x: 0.052, y: 0.33 },
          end: { x: 0.605, y: 0.72 },
          color: colors[0],
          body: "見出しの周りに、もう少し余白を持たせたい。",
        },
        {
          id: "sample-2",
          num: 2,
          variant: "b",
          kind: "comment",
          start: { x: 0.58, y: 0.42 },
          end: { x: 0.58, y: 0.42 },
          color: colors[1],
          body: "写真とテキストのバランスは、この案を参考に。",
        },
        {
          id: "sample-3",
          num: 3,
          variant: "d",
          kind: "comment",
          start: { x: 0.735, y: 0.66 },
          end: { x: 0.735, y: 0.66 },
          color: colors[2],
          body: "背景が明るい部分で文字の視認性を確認する。",
        },
      ]
    : [];
  return {
    variants: config.variants,
    previewDefaultsRevision: config.previousPreviewDefaults?.revision,
    preferred: null,
    marks: (config.initialMarks ?? samples).map((m) => ({
      ...m,
      view: {
        scroll: { x: 0, y: 0 },
        href: new URL(config.variants.find((v) => v.id === m.variant)!.url, location.href).href,
      },
    })),
  };
}
function migratePreviewDefaults(board: Board, config: Config): Board {
  const previous = config.previousPreviewDefaults;
  if (!previous || board.previewDefaultsRevision === previous.revision) return board;
  const oldPages = new Map<string, string>();
  const variants = board.variants.map((v) => {
    const old = previous.variants.find(
      (item) => item.id === v.id && item.name === v.name && item.url === v.url,
    );
    const next = config.variants.find((item) => item.id === v.id);
    if (!old || !next || old.url === next.url) return v;
    oldPages.set(v.id, new URL(old.url, location.href).href);
    return { ...v, url: next.url };
  });
  const marks = board.marks.map((m) => {
    const href = m.variant && oldPages.get(m.variant);
    return href && !m.view ? { ...m, view: { href, scroll: { x: 0, y: 0 } } } : m;
  });
  return { ...board, variants, marks, previewDefaultsRevision: previous.revision };
}
export function reconcileGraphSpec(board: Board, config: Config): Board {
  if (!config.specSlug) return board;
  const existingById = new Map(board.variants.map((v) => [v.id, v]));
  let changed = board.variants.length !== config.variants.length;
  const nextVariants = config.variants.map((specV, idx) => {
    const prev = existingById.get(specV.id);
    if (!prev) {
      changed = true;
      return specV;
    }
    const merged: Variant = {
      ...prev,
      id: specV.id,
      name: specV.name,
      url: specV.url,
      ...(specV.group !== undefined ? { group: specV.group } : {}),
      ...(specV.source !== undefined ? { source: specV.source } : {}),
      ...(specV.kind !== undefined ? { kind: specV.kind } : {}),
      ...(specV.viewport !== undefined ? { viewport: specV.viewport } : {}),
      ...(specV.colorScheme !== undefined ? { colorScheme: specV.colorScheme } : {}),
    };
    if (
      board.variants[idx]?.id !== merged.id ||
      prev.name !== merged.name ||
      prev.url !== merged.url ||
      prev.group !== merged.group ||
      prev.source !== merged.source ||
      prev.kind !== merged.kind
    ) {
      changed = true;
    }
    return merged;
  });
  if (!changed) return board;
  const nextIds = new Set(nextVariants.map((v) => v.id));
  return {
    ...board,
    variants: nextVariants,
    preferred: board.preferred && nextIds.has(board.preferred) ? board.preferred : null,
  };
}
export function loadBoard(key: string, config: Config, raw?: string | null): Board {
  try {
    const board = JSON.parse(
      (raw === undefined ? localStorage.getItem(key) : raw) || "null",
    ) as Board | null;
    if (
      board?.variants?.length &&
      board.variants.every(isVariant) &&
      Array.isArray(board.marks) &&
      board.marks.every(
        (m) =>
          m &&
          (config.specSlug ||
            m.variant === null ||
            board.variants.some((v) => v.id === m.variant)) &&
          m.kind in names &&
          m.start &&
          m.end &&
          typeof m.body === "string",
      )
    ) {
      const normalized: Board =
        board.preferred && !board.variants.some((v) => v.id === board.preferred)
          ? { ...board, preferred: null }
          : board;
      const specMerged = reconcileGraphSpec(migratePreviewDefaults(normalized, config), config);
      return reconcileFeedback(
        specMerged,
        key,
        config.viewport,
        config.feedbackResolutions,
        config.project,
      );
    }
  } catch {
    /* A new board can still operate without storage. */
  }
  return initialBoard(config);
}
export function letter(index: number) {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}
export function visibleMark(mark: Mark, view: PageView, size: Size): Mark | null {
  if (mark.view?.href && view.href && mark.view.href !== view.href) return null;
  const isFixed = !!mark.target?.fixed;
  const offset = isFixed
    ? { x: 0, y: 0 }
    : {
        x: ((mark.view?.scroll.x ?? 0) - view.scroll.x) / size.width,
        y: ((mark.view?.scroll.y ?? 0) - view.scroll.y) / size.height,
      };
  const recorded = mark.viewport ?? size;
  const shift = (p: Point) => ({
    x: (p.x * recorded.width) / size.width + offset.x,
    y: (p.y * recorded.height) / size.height + offset.y,
  });
  const shown = mapMarkPoints(mark, shift);
  const xs = markPoints(shown).map((p) => p.x),
    ys = markPoints(shown).map((p) => p.y);
  if (Math.max(...xs) < 0 || Math.min(...xs) > 1 || Math.max(...ys) < 0 || Math.min(...ys) > 1)
    return null;
  return shown;
}
/** Inverse of visibleMark for one point: a point drawn in the current view, in the mark's own units. */
export function toMarkSpace(mark: Mark, p: Point, view: PageView, size: Size): Point {
  const recorded = mark.viewport ?? size;
  const dx = mark.target?.fixed ? 0 : (mark.view?.scroll.x ?? 0) - view.scroll.x;
  const dy = mark.target?.fixed ? 0 : (mark.view?.scroll.y ?? 0) - view.scroll.y;
  return {
    x: (p.x * size.width - dx) / recorded.width,
    y: (p.y * size.height - dy) / recorded.height,
  };
}
