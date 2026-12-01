// Pure geometry, DOM hit-testing, crawl budgeting, and diagnostic deduplication helpers.
// Each algorithm mirrors the formal definitions proved in model/lean/PlaywrightSpec.lean.

/**
 * Clamp a 1D pixel span [x1, x2] with padding and minimum span inside [0, limit].
 * Matches ScopePlaywright.clampAxis (proved in PlaywrightSpec.lean).
 */
export function clampAxis(x1, x2, pad, minSpan, limit) {
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeMin = Math.max(1, Math.floor(minSpan));
  const span = Math.min(safeLimit, safeMin);
  const a = Math.max(0, Math.floor(Math.min(x1, x2)));
  const b = Math.max(0, Math.ceil(Math.max(x1, x2)));
  const l0 = Math.min(safeLimit - span, Math.max(0, a - pad));
  const r0 = Math.min(safeLimit, b + pad);
  if (r0 >= l0 + span) {
    return { lo: l0, hi: r0 };
  }
  const mid = Math.floor((l0 + r0) / 2);
  const l1 = Math.min(safeLimit - span, Math.max(0, mid - Math.floor(span / 2)));
  return { lo: l1, hi: l1 + span };
}

/**
 * Compute a valid, in-bounds pixel crop rectangle around a mark.
 * Matches ScopePlaywright.buildCropRect (proved in PlaywrightSpec.lean).
 */
export function buildCropRect(x1, y1, x2, y2, pad, minW, minH, imgW, imgH) {
  const rx = clampAxis(x1, x2, pad, minW, imgW);
  const ry = clampAxis(y1, y2, pad, minH, imgH);
  return {
    left: rx.lo,
    top: ry.lo,
    right: rx.hi,
    bottom: ry.hi,
    width: rx.hi - rx.lo,
    height: ry.hi - ry.lo,
  };
}

/**
 * Hit-test serialized DOM map nodes at (px, py), preferring non-occluded matches and selecting
 * the innermost (smallest-area) match.
 * Matches ScopePlaywright.hitTest (proved sound & complete in PlaywrightSpec.lean).
 */
export function hitTestDomMap(nodes, px, py) {
  let bestVisible = null;
  let bestVisibleArea = Infinity;
  let bestAny = null;
  let bestAnyArea = Infinity;
  for (const node of nodes ?? []) {
    const r = node?.rect;
    if (!r) continue;
    if (px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height) {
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

/**
 * Register a visited page and filter self-loop edges while enforcing maxPages budget.
 * Matches ScopePlaywright.crawlVisit (proved in PlaywrightSpec.lean).
 */
export function crawlVisit(state, page, targets) {
  if (state.visited.length >= state.maxPages || state.visited.includes(page)) {
    return state;
  }
  const cleanEdges = [];
  const existingPairs = new Set(state.edges.map((e) => `${e.from}->${e.to}`));
  for (const target of targets) {
    const to = typeof target === "string" ? target : target?.href;
    if (!to || to === page) continue;
    const pair = `${page}->${to}`;
    if (existingPairs.has(pair)) continue;
    existingPairs.add(pair);
    cleanEdges.push({
      from: page,
      to,
      label: typeof target === "string" ? "" : (target?.label ?? ""),
      globalNav: typeof target === "string" ? false : Boolean(target?.globalNav),
    });
  }
  return {
    ...state,
    visited: [...state.visited, page],
    edges: [...state.edges, ...cleanEdges],
  };
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };

function shortMessageTag(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 6);
}

/**
 * Deduplicate diagnostics by (kind, full message, selector), preserving the highest severity
 * when the same message escalates (e.g. warning -> error), and sort by severity priority.
 */
export function dedupDiagnostics(list) {
  const byKey = new Map();
  const out = [];
  for (const d of list ?? []) {
    if (!d || typeof d.message !== "string") continue;
    const kind = d.kind || "console";
    const selector = d.selector ?? null;
    const key = `${kind}\0${d.message}\0${selector ?? ""}`;
    const severity = d.severity in SEVERITY_RANK ? d.severity : "info";
    const existing = byKey.get(key);
    if (existing) {
      if ((SEVERITY_RANK[severity] ?? 2) < (SEVERITY_RANK[existing.severity] ?? 2)) {
        existing.severity = severity;
      }
      if (!existing.rect && d.rect) existing.rect = d.rect;
      continue;
    }
    const displayMessage =
      d.message.length > 400
        ? `${d.message.slice(0, 388)}… [#${shortMessageTag(d.message)}]`
        : d.message;
    const entry = {
      severity,
      kind,
      message: displayMessage,
      selector,
      url: typeof d.url === "string" ? d.url : undefined,
      status: typeof d.status === "number" ? d.status : undefined,
      rect: d.rect ?? undefined,
    };
    byKey.set(key, entry);
    out.push(entry);
  }
  out.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 2) - (SEVERITY_RANK[b.severity] ?? 2));
  return out;
}
