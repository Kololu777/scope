import { captureFrame } from "./frame-api";
import type { Size, SnapshotMeta } from "./model";
import { type Config, validUrl } from "./model";
import { keyOptions } from "./ShortcutSamples";
import { rectangleOptions } from "./RectangleEditor";
import { annotationMoveComparisonBoard } from "./annotationMoveBoard";
export type Workspace = {
  id: string;
  name: string;
  description: string;
  href: string;
  cover?: string;
  config: Config;
  genre: string;
  createdAt?: string;
  updatedAt?: string;
  selfReview?: boolean;
  custom?: boolean;
  defaultView?: "canvas" | "single";
  defaultAnnotate?: boolean;
  flowLayout?: boolean;
};
export type LocalWorkspace = {
  id: string;
  name: string;
  description: string;
  url: string;
  snapshot?: SnapshotMeta;
  routes?: { name: string; url: string; snapshot?: SnapshotMeta; colorScheme?: "light" | "dark" }[];
  defaultView?: "grid" | "single" | "canvas";
  cover?: string;
  genre?: string;
  createdAt?: string;
  updatedAt?: string;
};
export const workspaceListKey = "scope.workspaces.v1";
export const unclassified = "未分類";
export function normalizeGenre(value?: string) {
  return (typeof value === "string" ? value.normalize("NFC").trim() : "") || unclassified;
}

export function readWorkspaces(): LocalWorkspace[] {
  try {
    const value = JSON.parse(localStorage.getItem(workspaceListKey) ?? "[]");
    return Array.isArray(value)
      ? value.filter(
          (w) =>
            w &&
            typeof w.id === "string" &&
            typeof w.name === "string" &&
            typeof w.url === "string" &&
            validUrl(w.url),
        )
      : [];
  } catch {
    return [];
  }
}
export async function updateWorkspaces(edit: (workspaces: LocalWorkspace[]) => LocalWorkspace[]) {
  const save = () => {
    const before = readWorkspaces(),
      after = edit(before);
    if (after !== before) localStorage.setItem(workspaceListKey, JSON.stringify(after));
  };
  if (navigator.locks) await navigator.locks.request(workspaceListKey, save);
  else save();
}
export function catalog(config: Config, custom = readWorkspaces()): Workspace[] {
  const items: Workspace[] = [
    {
      id: "home",
      genre: "プロジェクト",
      name: config.project,
      description: "ページとコンポーネントのデザイン比較",
      href: "/",
      cover: config.variants[0]?.url === "/counter/" ? "/covers/tally.webp" : undefined,
      config,
    },
    {
      id: "scope",
      genre: "Scope 開発",
      selfReview: true,
      name: "Scope",
      description: "ワークスペース一覧から開いた画面を Scope の中でレビュー",
      href: "/?review=scope",
      cover: "/covers/scope.webp",
      config: {
        ...config,
        project: "Scope",
        variants: [{ id: "scope", name: "Scope", url: "/?workspaces" }],
        previousPreviewDefaults: {
          revision: "scope-gallery",
          variants: [{ id: "scope", name: "Scope", url: "/" }],
        },
      },
    },
    {
      id: "rectangles",
      genre: "デザイン比較",
      name: "四角形の注釈",
      description: "枠を残したまま入力する4通りの操作",
      href: "/?review=rectangles",
      cover: "/covers/rectangles.webp",
      config: {
        ...config,
        project: "四角形の注釈",
        variants: rectangleOptions.map((o) => ({
          id: o.id,
          name: o.name,
          url: "/?replay=" + o.id,
        })),
      },
    },
    {
      id: "keys",
      genre: "デザイン比較",
      name: "注釈の操作ボタン",
      description: "保存・キャンセルとショートカットの見せ方",
      href: "/?review=keys",
      cover: "/covers/keys.webp",
      config: {
        ...config,
        project: "注釈の操作ボタン",
        viewport: { width: 620, height: 360 },
        variants: keyOptions.map((o) => ({ id: o.id, name: o.name, url: "/?key-sample=" + o.id })),
      },
    },
    {
      id: "gallery",
      name: "ワークスペース一覧",
      genre: "Scope 開発",
      selfReview: true,
      description: "新着タイムラインとジャンル別の一覧をレビュー",
      href: "/?review=gallery",
      cover: "/covers/gallery.webp",
      config: {
        ...config,
        project: "ワークスペース一覧",
        variants: [{ id: "gallery", name: "ワークスペース一覧", url: "/?workspaces" }],
      },
    },
    {
      id: "annotation-move",
      name: "注釈の移動デモ",
      genre: "Scope 開発",
      description: "四角形・コメント移動のバグ5件・正常1件・仕様確認1件を比較＆操作検証",
      href: "/?review=annotation-move",
      cover: "/covers/annotation-move.webp",
      defaultView: "canvas",
      defaultAnnotate: false,
      config: annotationMoveComparisonBoard(config),
    },
  ];
  for (const w of custom) {
    const customRoutes = Array.isArray(w.routes)
      ? w.routes.filter(
          (r) => r && typeof r.name === "string" && typeof r.url === "string" && validUrl(r.url),
        )
      : [];
    const variants = customRoutes.length
      ? customRoutes.map((r, i) => ({
          id: "r" + (i + 1),
          name: r.name,
          url: r.url,
          snapshot: r.snapshot,
          colorScheme: r.colorScheme,
        }))
      : [{ id: "a", name: w.name, url: w.url, snapshot: w.snapshot }];
    items.push({
      id: w.id,
      custom: true,
      defaultView:
        w.defaultView === "single"
          ? "single"
          : w.defaultView === "canvas" || variants.length > 1
            ? "canvas"
            : undefined,
      flowLayout: customRoutes.length > 1,
      genre: normalizeGenre(w.genre),
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      name: w.name,
      description: w.description,
      cover: w.cover,
      href: "/?workspace=" + encodeURIComponent(w.id),
      config: { ...config, project: w.name, variants },
    });
  }
  return items;
}
export type LocalArtifactSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  href: string;
  viewport: Size;
  variants: { id: string; name: string; url: string }[];
  updatedAt?: string;
};

export function artifactWorkspaces(
  config: Config,
  artifacts: LocalArtifactSummary[],
  existing: Workspace[],
  includeSingleUrlDuplicates = false,
): Workspace[] {
  const seenHrefs = new Set(existing.map((w) => w.href));
  const seenSingleUrls = includeSingleUrlDuplicates
    ? new Set<string>()
    : new Set(
        existing
          .filter((w) => w.config.variants.length === 1)
          .map((w) => new URL(w.config.variants[0].url, location.href).href),
      );
  const out: Workspace[] = [];
  for (const a of artifacts) {
    if (!a?.id || !a.href || !Array.isArray(a.variants) || !a.variants.length) continue;
    if (seenHrefs.has(a.href)) continue;
    const singleUrl =
      a.variants.length === 1 ? new URL(a.variants[0].url, location.href).href : null;
    if (singleUrl && seenSingleUrls.has(singleUrl)) continue;
    seenHrefs.add(a.href);
    out.push({
      id: a.id,
      genre: "アーティファクト",
      name: a.name,
      description: a.description,
      href: a.href,
      updatedAt: a.updatedAt,
      defaultView: a.variants.length > 1 ? "canvas" : "single",
      config: {
        ...config,
        project: a.name,
        viewport: a.viewport ?? config.viewport,
        variants: a.variants,
      },
    });
  }
  return out;
}

export function storageKeyFor(config: Config, selfReview: boolean, customId?: string) {
  return customId
    ? "scope.workspace.board.v1." + customId
    : (selfReview ? "scope.self-review.v1." : "scope.board.v1.") +
        JSON.stringify([
          config.project,
          config.viewport,
          config.previousPreviewDefaults?.variants ?? config.variants,
        ]);
}

export async function thumbnail(file: Blob) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 640 / bitmap.width, 480 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.82);
  } finally {
    bitmap.close();
  }
}

export async function captureWorkspaceCover(id: string, frame: HTMLIFrameElement, size: Size) {
  if (!readWorkspaces().some((w) => w.id === id && !w.cover)) return;
  const source = await captureFrame(frame, size);
  const cover = await thumbnail(await (await fetch(source)).blob());
  await updateWorkspaces((items) =>
    items.some((w) => w.id === id && !w.cover)
      ? items.map((w) => (w.id === id ? { ...w, cover } : w))
      : items,
  );
}
