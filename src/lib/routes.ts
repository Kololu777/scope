import { cardWidth } from "./canvas-layout";
import { readLinks } from "./frame-api";
import type { PageLink } from "./inspect";
import { validUrl, type Point, type Size, type Variant } from "./model";

export type RouteEntry = {
  name: string;
  url: string;
};

export type FlowEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
};

export function mergeFlowEdges(
  variants: Variant[],
  declared: FlowEdge[] | undefined,
  discovered: FlowEdge[],
): FlowEdge[] {
  const ids = new Set(variants.map((v) => v.id));
  const out: FlowEdge[] = [];
  const seenPairs = new Set<string>();
  const seenIds = new Set<string>();
  for (const e of declared ?? []) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    if (seenIds.has(e.id)) continue;
    seenIds.add(e.id);
    seenPairs.add(`${e.from}->${e.to}`);
    out.push(e);
  }
  for (const e of discovered) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    const pair = `${e.from}->${e.to}`;
    if (seenPairs.has(pair) || seenIds.has(e.id)) continue;
    seenPairs.add(pair);
    seenIds.add(e.id);
    out.push(e);
  }
  return out;
}

export type ParsedRoutes = {
  items: RouteEntry[];
  invalid: string[];
};

const FLOW_GAP_X = 48;
const FLOW_GAP_Y = 56;
const FLOW_COLS = 4;

export function originOf(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (/^https?:\/\//i.test(trimmed)) return new URL(trimmed).origin;
  } catch {
    /* Ignore invalid URL. */
  }
  return "";
}

export function routeLabel(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed, "http://scope.local");
    const path = parsed.pathname + parsed.search + parsed.hash;
    if (!path || path === "/") return "/";
    return path;
  } catch {
    return trimmed;
  }
}

export function resolveRouteUrl(input: string, baseUrl?: string): string | null {
  const token = input.trim();
  if (!token) return null;
  if (/^https?:\/\//i.test(token)) return validUrl(token) ? token : null;
  const base = (baseUrl ?? "").trim();
  if (base && /^https?:\/\//i.test(base)) {
    try {
      const normalized =
        token.startsWith("/") || token.startsWith("?") || token.startsWith("#")
          ? token
          : "/" + token;
      const resolved = new URL(normalized, base).href;
      return validUrl(resolved) ? resolved : null;
    } catch {
      return null;
    }
  }
  if (base && base.startsWith("/") && validUrl(base)) {
    try {
      const normalized =
        token.startsWith("/") || token.startsWith("?") || token.startsWith("#")
          ? token
          : "/" + token;
      const parsed = new URL(normalized, new URL(base, "http://scope.local"));
      const resolved = parsed.pathname + parsed.search + parsed.hash;
      return validUrl(resolved) ? resolved : null;
    } catch {
      return null;
    }
  }
  const path = token.startsWith("/") || token.startsWith("?") ? token : "/" + token;
  return validUrl(path) ? path : null;
}

export function parseBulkRoutes(text: string, baseUrl?: string): ParsedRoutes {
  const items: RouteEntry[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    let customName = "";
    let target = line;
    const pipe = line.indexOf("|");
    if (pipe > 0) {
      const left = line.slice(0, pipe).trim();
      const right = line.slice(pipe + 1).trim();
      if (left && right) {
        customName = left;
        target = right;
      }
    }
    const resolved = resolveRouteUrl(target, baseUrl);
    if (!resolved) {
      invalid.push(line);
      continue;
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    items.push({ name: customName || routeLabel(resolved), url: resolved });
  }
  return { items, invalid };
}

export function mergeWorkspaceRoutes(primaryUrl: string, routesText: string): ParsedRoutes {
  const base = primaryUrl.trim();
  const parsed = parseBulkRoutes(routesText, base);
  if (!parsed.items.length) return parsed;
  // If the primary URL points to a specific non-root page (e.g. /home) and isn't already listed,
  // include it first so users can enter primary=/home and additional=/work, /settings.
  const hasSpecificPath = (() => {
    if (!base || !validUrl(base)) return false;
    try {
      const u = new URL(base, "http://scope.local");
      return u.pathname !== "/" || !!u.search || !!u.hash;
    } catch {
      return false;
    }
  })();
  if (hasSpecificPath && !parsed.items.some((r) => r.url === base)) {
    return {
      items: [{ name: routeLabel(base), url: base }, ...parsed.items],
      invalid: parsed.invalid,
    };
  }
  return parsed;
}

export function flowPositions(
  variants: Variant[],
  viewport: Size,
  existing?: Record<string, Point>,
  header = 44,
): Record<string, Point> {
  const cardHeight = Math.round(header + ((cardWidth - 2) * viewport.height) / viewport.width);
  const next: Record<string, Point> = { ...existing };
  const placed = Object.values(next).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  let startY = 0;
  if (placed.length) {
    const maxY = Math.max(...placed.map((p) => p.y));
    startY = Math.round(maxY + cardHeight + FLOW_GAP_Y);
  }
  let idx = 0;
  for (const v of variants) {
    if (next[v.id] && Number.isFinite(next[v.id].x) && Number.isFinite(next[v.id].y)) continue;
    const col = idx % FLOW_COLS;
    const row = Math.floor(idx / FLOW_COLS);
    next[v.id] = {
      x: col * (cardWidth + FLOW_GAP_X),
      y: startY + row * (cardHeight + FLOW_GAP_Y),
    };
    idx++;
  }
  return next;
}

export function autoFlowLayout(
  variants: Variant[],
  edges: FlowEdge[],
  viewport: Size,
  header = 44,
): Record<string, Point> {
  if (!variants.length) return {};
  const cardHeight = Math.round(header + ((cardWidth - 2) * viewport.height) / viewport.width);
  const out = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const v of variants) {
    out.set(v.id, []);
    inDeg.set(v.id, 0);
  }
  let validEdgeCount = 0;
  for (const e of edges) {
    if (!out.has(e.from) || !out.has(e.to) || e.from === e.to) continue;
    out.get(e.from)!.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    validEdgeCount++;
  }
  // When no transition links exist between variants, arrange in a clean multi-row grid
  // instead of collapsing every card into a single horizontal strip.
  if (validEdgeCount === 0) {
    const cols = viewport.height > viewport.width ? Math.min(4, Math.max(1, variants.length)) : 2;
    const gap = 32;
    const positions: Record<string, Point> = {};
    variants.forEach((v, i) => {
      positions[v.id] = {
        x: (i % cols) * (cardWidth + gap),
        y: Math.floor(i / cols) * (cardHeight + gap),
      };
    });
    return positions;
  }
  // Pick root: prefer node with highest (out-degree - in-degree), tie-break by original order.
  let rootId = variants[0].id;
  let bestScore = -Infinity;
  for (const v of variants) {
    const o = out.get(v.id)!.length;
    const i = inDeg.get(v.id) ?? 0;
    const score = o * 2 - i;
    if (o > 0 && score > bestScore) {
      bestScore = score;
      rootId = v.id;
    }
  }
  // BFS layering from root (then any disconnected components).
  const depth = new Map<string, number>();
  const queue: string[] = [rootId];
  depth.set(rootId, 0);
  while (queue.length) {
    const cur = queue.shift()!;
    const d = depth.get(cur)!;
    for (const nxt of out.get(cur) ?? []) {
      if (!depth.has(nxt)) {
        depth.set(nxt, d + 1);
        queue.push(nxt);
      }
    }
  }
  const maxReached = depth.size ? Math.max(...depth.values()) : 0;
  for (const v of variants) {
    if (!depth.has(v.id)) depth.set(v.id, maxReached + (edges.length ? 1 : 0));
  }
  const layers: Variant[][] = [];
  for (const v of variants) {
    const d = depth.get(v.id) ?? 0;
    while (layers.length <= d) layers.push([]);
    layers[d].push(v);
  }
  const maxLayerSize = Math.max(...layers.map((l) => l.length));
  const positions: Record<string, Point> = {};

  // Fan-out hub (e.g. 1 root -> 4 screens): lay out top-to-bottom so widescreen monitors fit cleanly with zero crossings.
  if (maxLayerSize > layers.length) {
    const gapX = 96;
    const gapY = 170;
    const maxW = maxLayerSize * cardWidth + (maxLayerSize - 1) * gapX;
    layers.forEach((layer, rowIdx) => {
      const rowW = layer.length * cardWidth + (layer.length - 1) * gapX;
      const startX = Math.round((maxW - rowW) / 2);
      const y = rowIdx * (cardHeight + gapY);
      layer.forEach((v, colIdx) => {
        positions[v.id] = { x: startX + colIdx * (cardWidth + gapX), y };
      });
    });
    return positions;
  }

  // Linear / multi-step flow (e.g. /home -> /work -> /detail -> /settings): lay out left-to-right.
  const gapX = 160;
  const gapY = 96;
  const maxH = maxLayerSize * cardHeight + (maxLayerSize - 1) * gapY;
  layers.forEach((layer, colIdx) => {
    const colH = layer.length * cardHeight + (layer.length - 1) * gapY;
    const startY = Math.round((maxH - colH) / 2);
    const x = colIdx * (cardWidth + gapX);
    layer.forEach((v, rowIdx) => {
      positions[v.id] = { x, y: startY + rowIdx * (cardHeight + gapY) };
    });
  });
  return positions;
}

async function fetchServerLinks(targetUrl: string): Promise<PageLink[]> {
  if (!/^https?:\/\//i.test(targetUrl)) return [];
  try {
    const res = await fetch(
      "/api/agent/links?url=" + encodeURIComponent(targetUrl) + "&fallback=pw",
      {
        cache: "no-store",
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { links?: PageLink[] };
    return Array.isArray(data.links) ? data.links : [];
  } catch {
    return [];
  }
}

async function resolveFrameOrServerLinks(
  frame: HTMLIFrameElement | undefined,
  fallbackUrl?: string,
): Promise<PageLink[]> {
  if (frame) {
    try {
      const links = await readLinks(frame);
      if (links.length) return links;
    } catch {
      /* Cross-origin without bridge: fall back to server HTML crawl below. */
    }
  }
  if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
    return await fetchServerLinks(fallbackUrl);
  }
  return [];
}

export async function discoverFramePaths(
  frame: HTMLIFrameElement | undefined,
  fallbackUrl?: string,
): Promise<string[]> {
  const links = await resolveFrameOrServerLinks(frame, fallbackUrl);
  const currentKey = fallbackUrl
    ? normalizeRouteKey(
        fallbackUrl,
        typeof location !== "undefined" ? location.href : "http://127.0.0.1/",
      )
    : null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const link of links) {
    try {
      const u = new URL(link.href);
      const key = normalizeRouteKey(u.href, u.href);
      if (currentKey && key === currentKey) continue;
      const path = u.pathname === "/" && u.hash ? "/" + u.hash : u.pathname + u.search + u.hash;
      if (!seen.has(path)) {
        seen.add(path);
        out.push(path);
      }
    } catch {
      /* Ignore invalid URLs. */
    }
  }
  return out;
}

function docBaseKey(rawUrl: string, baseHref: string): { base: string; hash: string } | null {
  try {
    const u = new URL(rawUrl, baseHref);
    const pathname = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname;
    const params = Array.from(u.searchParams.entries()).sort(
      ([ak, av], [bk, bv]) => ak.localeCompare(bk) || av.localeCompare(bv),
    );
    const encoded = new URLSearchParams(params).toString();
    const search = encoded ? "?" + encoded : "";
    return { base: u.origin + pathname + search, hash: u.hash.length > 1 ? u.hash : "" };
  } catch {
    return null;
  }
}

export async function detectFlowEdgesAsync(
  variants: Variant[],
  frames: Map<string, HTMLIFrameElement>,
  baseHref = typeof location !== "undefined" ? location.href : "http://127.0.0.1/",
): Promise<FlowEdge[]> {
  const byRoute = new Map<string, string>();
  const metaById = new Map<string, { base: string; hash: string }>();
  for (const v of variants) {
    const key = normalizeRouteKey(v.url, baseHref);
    if (key && !byRoute.has(key)) byRoute.set(key, v.id);
    const info = docBaseKey(v.url, baseHref);
    if (info) metaById.set(v.id, info);
  }
  const results = await Promise.allSettled(
    variants.map(async (v) => ({
      id: v.id,
      links: await resolveFrameOrServerLinks(frames.get(v.id), v.url),
    })),
  );

  const collect = (allowGlobalNav: boolean, onlyRootId?: string) => {
    const edges: FlowEdge[] = [];
    const seenPairs = new Set<string>();
    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      const { id: fromId, links } = res.value;
      if (onlyRootId && fromId !== onlyRootId) continue;
      const fromMeta = metaById.get(fromId);
      for (const link of links) {
        if (!allowGlobalNav && link.globalNav) continue;
        const key = normalizeRouteKey(link.href, baseHref);
        if (!key) continue;
        const to = byRoute.get(key);
        if (!to || to === fromId) continue;
        const toMeta = metaById.get(to);
        if (fromMeta && toMeta && fromMeta.base === toMeta.base && toMeta.hash && fromMeta.hash)
          continue;
        const pair = fromId + "->" + to;
        if (seenPairs.has(pair)) continue;
        seenPairs.add(pair);
        edges.push({ id: pair, from: fromId, to, label: link.label });
      }
    }
    return edges;
  };

  const primary = collect(false);
  if (primary.length) return primary;
  const rootId = variants.find((v) => !metaById.get(v.id)?.hash)?.id ?? variants[0]?.id;
  return rootId ? collect(true, rootId) : [];
}

export function collectFrameLinks(frame: HTMLIFrameElement | undefined): string[] {
  if (!frame) return [];
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) return [];
  const origin = win.location.origin;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const anchor of Array.from(doc.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const raw = anchor.getAttribute("href")?.trim() ?? "";
    if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("javascript:"))
      continue;
    try {
      const resolved = new URL(raw, win.location.href);
      if (resolved.origin !== origin) continue;
      const path = resolved.pathname + resolved.search;
      if (!seen.has(path)) {
        seen.add(path);
        out.push(path);
      }
    } catch {
      /* Ignore invalid hrefs. */
    }
  }
  return out;
}

export function normalizeRouteKey(rawUrl: string, baseHref = "http://127.0.0.1/"): string | null {
  try {
    const u = new URL(rawUrl, baseHref);
    const pathname = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname;
    const params = Array.from(u.searchParams.entries()).sort(
      ([ak, av], [bk, bv]) => ak.localeCompare(bk) || av.localeCompare(bv),
    );
    const encoded = new URLSearchParams(params).toString();
    const search = encoded ? "?" + encoded : "";
    const hash = u.hash.length > 1 ? u.hash : "";
    return u.origin + pathname + search + hash;
  } catch {
    return null;
  }
}

function linkLabel(anchor: HTMLAnchorElement): string {
  const text = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
  const aria = (anchor.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
  const picked = text && text.length <= 22 ? text : aria || text;
  if (!picked) return "";
  return picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
}

function isGlobalNavContainer(anchor: HTMLAnchorElement): boolean {
  if (anchor.closest(".wf-sidebar")) return true;
  const aside = anchor.closest("aside");
  if (aside && !aside.closest("main") && aside.querySelectorAll("a[href]").length >= 3) return true;
  const nav = anchor.closest("nav");
  if (!nav) return false;
  return nav.querySelectorAll("a[href]").length >= 3;
}

export function detectFlowEdges(
  variants: Variant[],
  frames: Map<string, HTMLIFrameElement>,
  baseHref = typeof location !== "undefined" ? location.href : "http://127.0.0.1/",
): FlowEdge[] {
  const byRoute = new Map<string, string>();
  for (const v of variants) {
    const key = normalizeRouteKey(v.url, baseHref);
    if (key && !byRoute.has(key)) byRoute.set(key, v.id);
  }
  const edges: FlowEdge[] = [];
  const seenPairs = new Set<string>();
  for (const v of variants) {
    const frame = frames.get(v.id);
    let doc: Document | null = null;
    let win: Window | null = null;
    try {
      doc = frame?.contentDocument ?? null;
      win = frame?.contentWindow ?? null;
    } catch {
      continue;
    }
    if (!doc || !win) continue;
    const anchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>("a[href]"));
    for (const anchor of anchors) {
      if (isGlobalNavContainer(anchor)) continue;
      const raw = anchor.getAttribute("href")?.trim() ?? "";
      if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("javascript:"))
        continue;
      const key = normalizeRouteKey(raw, win.location.href);
      if (!key) continue;
      const to = byRoute.get(key);
      if (!to || to === v.id) continue;
      const pair = v.id + "->" + to;
      if (seenPairs.has(pair)) continue;
      seenPairs.add(pair);
      edges.push({ id: pair, from: v.id, to, label: linkLabel(anchor) });
    }
  }
  return edges;
}
