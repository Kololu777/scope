import { reconcileFeedback, type FeedbackResolution } from "./releasedFeedback";
import type { GenreIcon } from "./genre-icons";
import type { ResponsiveDevice } from "./responsive";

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
export function statusOf(mark: Mark): WorkStatus {
  return mark.status ?? (mark.resolution ? "done" : "todo");
}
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
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Variant = { id: string; name: string; url: string };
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
};
export const shapeKinds = ["rectangle", "ellipse", "arrow"] as const;
export type ShapeKind = (typeof shapeKinds)[number];
/** One figure of an annotation. Extra figures share the mark's coordinate space. */
export type Shape = { kind: ShapeKind; start: Point; end: Point };
export type Mark = {
  id: string;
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
export function orderedFeedback(board: Board) {
  const ranks = new Map((board.kanbanOrder ?? []).map((id, i) => [id, i]));
  return [...board.marks].sort(
    (a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
  );
}
export function moveKanbanCard(
  board: Board,
  id: string,
  status: WorkStatus,
  beforeId: string | null = null,
): Board {
  const mark = board.marks.find((m) => m.id === id);
  if (!mark || beforeId === id) return board;
  const ordered = orderedFeedback(board);
  const column = ordered.filter((m) => statusOf(m) === status).map((m) => m.id);
  const next = column.filter((key) => key !== id);
  const index = beforeId === null ? -1 : next.indexOf(beforeId);
  next.splice(index < 0 ? next.length : index, 0, id);
  if (statusOf(mark) === status && column.every((key, i) => key === next[i])) return board;
  const rest = ordered.filter((m) => statusOf(m) !== status && m.id !== id);
  const resolution =
    status === "done" && statusOf(mark) !== "done"
      ? { body: mark.resolution?.body ?? "", at: new Date().toISOString() }
      : mark.resolution;
  return {
    ...board,
    kanbanOrder: [...rest.map((m) => m.id), ...next],
    marks: board.marks.map((m) => (m.id === id ? { ...m, status, resolution } : m)),
  };
}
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
  text: "t",
  toggle: "m",
  inspect: "i",
};
export type Config = {
  project: string;
  viewport: Size;
  variants: Variant[];
  shortcuts: Record<Action, string>;
  responsive?: ResponsiveDevice[];
  feedbackResolutions?: FeedbackResolution[];
  genreIcons?: Record<string, GenreIcon>;
  previousPreviewDefaults?: { revision: string; variants: Variant[] };
};
export function validUrl(raw: string) {
  try {
    return ["http:", "https:"].includes(new URL(raw, location.href).protocol);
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
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      seen.has(item.id) ||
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
    seen.add(item.id);
    const name = item.name.trim();
    const badge = (typeof item.badge === "string" && item.badge.trim()) || name;
    items.push({
      id: item.id.trim(),
      badge,
      name,
      label: `${name} · ${item.width} × ${item.height}`,
      size: { width: item.width!, height: item.height! },
    });
  }
  return items.length ? items : undefined;
}
type ConfigInput = Omit<Partial<Config>, "shortcuts" | "responsive"> & {
  shortcuts?: false | Partial<Record<Action, string | null>>;
  responsive?: ResponsiveInput[];
};
export function parseConfig(raw: ConfigInput): Config {
  const viewport = raw.viewport ?? { width: 1920, height: 1080 };
  const variants =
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
  const shortcuts = { ...defaultKeys };
  for (const key of Object.keys(defaultKeys) as Action[]) {
    const value = raw.shortcuts === false ? null : raw.shortcuts?.[key];
    if (value === null || value === "") shortcuts[key] = "";
    else if (typeof value === "string") shortcuts[key] = value.toLowerCase();
  }
  return {
    project: raw.project?.trim() || (raw.variants ? "Workspace" : "Tally"),
    viewport,
    variants,
    shortcuts,
    responsive: parseResponsiveDevices(raw.responsive),
    genreIcons: raw.genreIcons,
    feedbackResolutions: Array.isArray(raw.feedbackResolutions)
      ? raw.feedbackResolutions
      : undefined,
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
    marks: samples.map((m) => ({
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
          (m.variant === null || board.variants.some((v) => v.id === m.variant)) &&
          m.kind in names &&
          m.start &&
          m.end &&
          typeof m.body === "string",
      )
    )
      return reconcileFeedback(
        migratePreviewDefaults(board, config),
        key,
        config.viewport,
        config.feedbackResolutions,
        config.project,
      );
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
  const offset = {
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
  return {
    x: (p.x * size.width - ((mark.view?.scroll.x ?? 0) - view.scroll.x)) / recorded.width,
    y: (p.y * size.height - ((mark.view?.scroll.y ?? 0) - view.scroll.y)) / recorded.height,
  };
}
