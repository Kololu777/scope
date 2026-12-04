// Frontend client for Scope's local Playwright Worker (/api/pw/*) and DOM-map hit-testing.
import type { DiagnosticItem, Measure, Point, ReplayStep, Size, SnapshotMeta } from "./model";

export type PwWorkerStatus = {
  workerState: "Stopped" | "Starting" | "Idle" | "Busy" | "Crashed";
  activePages: number;
  maxPages: number;
  queued: number;
  chromePath: string | null;
};

export type PwJobEvent = {
  jobId: string;
  kind: string;
  state: "Queued" | "Running" | "Done" | "Failed";
  error?: string;
};

export type PwStepError = {
  index: number;
  action: string;
  selector?: string;
  message: string;
};

export type PwCaptureResult = {
  dataUrl: string;
  width: number;
  height: number;
  finalUrl: string;
  title: string;
  scroll: Point;
  diagnostics: DiagnosticItem[];
  stepErrors?: PwStepError[];
};

export type PwSnapshotResponse = {
  meta: SnapshotMeta;
  diagnostics: DiagnosticItem[];
  links: { href: string; label: string; globalNav: boolean }[];
  stepErrors?: PwStepError[];
};

export type PwMatrixProfile = {
  id: string;
  name: string;
  viewport: Size;
  colorScheme?: "light" | "dark";
  steps?: ReplayStep[];
};

export type PwMatrixResponse = {
  url: string;
  items: {
    profileId: string;
    name: string;
    url: string;
    snapshot: SnapshotMeta;
    diagnostics: DiagnosticItem[];
    stepErrors?: PwStepError[];
  }[];
};

export type PwCrawlResponse = {
  startUrl: string;
  pages: {
    url: string;
    title: string;
    links: { href: string; label: string; globalNav: boolean }[];
    snapshot: SnapshotMeta | null;
    diagnosticsCount: number;
    stepErrors?: PwStepError[];
  }[];
  edges: { from: string; to: string; label: string; globalNav: boolean }[];
};

export type VerificationMarkReport = {
  markId: string;
  markNum: number | null;
  label: string;
  diffRatio: number | null;
  changedPixels?: number;
  cleanComparison?: boolean;
  stepErrors?: string[];
  width: number;
  height: number;
  beforeCropUrl: string | null;
  afterCropUrl: string | null;
  diffUrl: string | null;
  diagnostics?: DiagnosticItem[];
};

export type VerificationReport = {
  exportId: string;
  rev: number;
  verifiedAt: string;
  screens: {
    surfaceId: string;
    label: string;
    url: string;
    width: number;
    height: number;
    imageUrl: string;
    diagnosticsCount: number;
  }[];
  marks: VerificationMarkReport[];
  diagnostics: DiagnosticItem[];
};

async function postJson<T>(
  path: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Playwright リクエストに失敗しました (HTTP ${res.status})`);
  }
  return data;
}

export async function getPwStatus(): Promise<PwWorkerStatus | null> {
  try {
    const res = await fetch("/api/pw/status", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as PwWorkerStatus;
  } catch {
    return null;
  }
}

export async function pwCapture(params: {
  url: string;
  viewport: Size;
  scroll?: Point;
  fullPage?: boolean;
  colorScheme?: "light" | "dark";
  steps?: ReplayStep[];
  waitMs?: number;
  lightweight?: boolean;
}): Promise<PwCaptureResult> {
  return await postJson<PwCaptureResult>("/api/pw/capture", params);
}

export async function pwCreateSnapshot(
  params: {
    url: string;
    viewport: Size;
    scroll?: Point;
    colorScheme?: "light" | "dark";
    steps?: ReplayStep[];
    waitMs?: number;
  },
  signal?: AbortSignal,
): Promise<PwSnapshotResponse> {
  return await postJson<PwSnapshotResponse>("/api/pw/snapshot", params, signal);
}

export async function pwDeleteSnapshot(id: string): Promise<boolean> {
  try {
    const res = await fetch("/api/pw/snapshots/" + encodeURIComponent(id), { method: "DELETE" });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pwGenerateMatrix(
  params: {
    url: string;
    profiles?: PwMatrixProfile[];
    waitMs?: number;
  },
  signal?: AbortSignal,
): Promise<PwMatrixResponse> {
  return await postJson<PwMatrixResponse>("/api/pw/matrix", params, signal);
}

export async function pwCrawlSpa(
  params: {
    url: string;
    maxPages?: number;
    maxDepth?: number;
    viewport?: Size;
    captureSnapshots?: boolean;
    steps?: ReplayStep[];
    waitMs?: number;
  },
  signal?: AbortSignal,
): Promise<PwCrawlResponse> {
  return await postJson<PwCrawlResponse>("/api/pw/crawl", params, signal);
}

export async function pwSaveAuth(
  url: string,
  storageState: Record<string, unknown>,
): Promise<{ origin: string; saved: boolean }> {
  return await postJson<{ origin: string; saved: boolean }>("/api/pw/auth", {
    url,
    storageState,
  });
}

/** Parses concise 1-line-per-step replay syntax:
 *  - `click <selector>`
 *  - `fill <selector> | <value>`
 *  - `wait <ms>`
 *  - `scroll <x> <y>`
 */
export function parseReplaySteps(text: string): ReplayStep[] {
  const out: ReplayStep[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const click = /^click\s+(.+)$/i.exec(line);
    if (click) {
      out.push({ action: "click", selector: click[1].trim() });
      continue;
    }
    const fill = /^fill\s+([^|]+)\|(.*)$/i.exec(line);
    if (fill) {
      out.push({ action: "fill", selector: fill[1].trim(), value: fill[2].trim() });
      continue;
    }
    const wait = /^wait\s+(\d+)$/i.exec(line);
    if (wait) {
      out.push({ action: "wait", ms: Math.min(5000, Math.max(0, Number(wait[1]))) });
      continue;
    }
    const scroll = /^scroll\s+(\d+)\s+(\d+)$/i.exec(line);
    if (scroll) {
      out.push({ action: "scroll", x: Number(scroll[1]), y: Number(scroll[2]) });
    }
  }
  return out;
}

export async function pwVerifyExport(params: {
  exportId: string;
  markIds?: string[];
  waitMs?: number;
}): Promise<VerificationReport> {
  const res = await postJson<{ ok: boolean; report: VerificationReport }>("/api/pw/verify", params);
  return res.report;
}

const domMapCache = new Map<string, Measure[]>();
const diagnosticsCache = new Map<string, DiagnosticItem[]>();

export async function loadSnapshotDomMap(domMapUrl: string): Promise<Measure[]> {
  const cached = domMapCache.get(domMapUrl);
  if (cached) return cached;
  const res = await fetch(domMapUrl, { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as Measure[];
  const list = Array.isArray(data) ? data : [];
  domMapCache.set(domMapUrl, list);
  return list;
}

export async function loadSnapshotDiagnostics(diagnosticsUrl: string): Promise<DiagnosticItem[]> {
  const cached = diagnosticsCache.get(diagnosticsUrl);
  if (cached) return cached;
  const res = await fetch(diagnosticsUrl, { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as DiagnosticItem[];
  const list = Array.isArray(data) ? data : [];
  diagnosticsCache.set(diagnosticsUrl, list);
  return list;
}

/**
 * Hit-test a Universal Snapshot's DOM map at viewport coordinates (px, py).
 * Mirrors ScopePlaywright.hitTest (proved sound & complete in model/lean/PlaywrightSpec.lean).
 */
export function hitTestDomNodes(
  nodes: (Measure & { occluded?: boolean })[],
  point: Point,
): Measure | null {
  let bestVisible: Measure | null = null;
  let bestVisibleArea = Infinity;
  let bestAny: Measure | null = null;
  let bestAnyArea = Infinity;
  for (const node of nodes) {
    const r = node.rect;
    if (point.x >= r.x && point.x <= r.x + r.width && point.y >= r.y && point.y <= r.y + r.height) {
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      if (!bestAny || area < bestAnyArea) {
        bestAny = node;
        bestAnyArea = area;
      }
      if (!node.occluded && (!bestVisible || area < bestVisibleArea)) {
        bestVisible = node;
        bestVisibleArea = area;
      }
    }
  }
  return bestVisible ?? bestAny;
}

export async function inspectSnapshotAt(
  snapshot: SnapshotMeta,
  point: Point,
): Promise<Measure | null> {
  const nodes = await loadSnapshotDomMap(snapshot.domMapUrl);
  return hitTestDomNodes(nodes, point);
}

export function formatStepError(se: PwStepError, prefix = ""): string {
  const stepText = `ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`;
  return prefix ? `${prefix} / ${stepText}` : stepText;
}
