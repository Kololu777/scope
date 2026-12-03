import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { writeAtomic } from "./fs-utils.mjs";

const VALID_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const VALID_REV = /^[a-z0-9-]{8,64}$/i;
const MAX_FILES = 128;
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 10_000;

export const ARTIFACT_CONFIG_NAMES = ["scope.graph.json", "scope.config.json", "board.config.json"];

/** @type {Map<string, Promise<unknown>>} */
const inProcessLocks = new Map();

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return "";
  return decodeEntities(m[1].replace(/\s+/g, " ").trim());
}

function isValidHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function isValidRelativeOrHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return isValidHttpUrl(trimmed);
  }
  try {
    const u = new URL(trimmed, "http://127.0.0.1/");
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function validVariant(v) {
  return (
    v &&
    typeof v.id === "string" &&
    v.id.trim().length > 0 &&
    typeof v.name === "string" &&
    v.name.trim().length > 0 &&
    typeof v.url === "string" &&
    isValidRelativeOrHttpUrl(v.url)
  );
}

function validViewport(v) {
  return (
    v &&
    typeof v.width === "number" &&
    Number.isFinite(v.width) &&
    v.width >= 240 &&
    v.width <= 8192 &&
    typeof v.height === "number" &&
    Number.isFinite(v.height) &&
    v.height >= 240 &&
    v.height <= 8192
  );
}

export function isValidArtifactSlug(slug) {
  return typeof slug === "string" && VALID_SLUG.test(slug);
}

export function isGraphSpecPayload(cfgName, raw) {
  return Boolean(
    cfgName === "scope.graph.json" ||
    (raw && typeof raw === "object" && (Array.isArray(raw.nodes) || raw.version === 1)),
  );
}

function resolveNodeUrl(rawUrl, baseUrl, slug) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    if (!isValidHttpUrl(trimmed)) return "";
    return new URL(trimmed).href;
  }
  if (typeof baseUrl === "string" && isValidHttpUrl(baseUrl)) {
    try {
      const resolved = new URL(trimmed, baseUrl.trim());
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
      return resolved.href;
    } catch {
      return "";
    }
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return "";
    return isValidRelativeOrHttpUrl(trimmed) ? trimmed : "";
  }
  const cleanRel = trimmed.replace(/^\.\//, "");
  const resolved = `/artifacts/${encodeURIComponent(slug)}/${cleanRel}`;
  return isValidRelativeOrHttpUrl(resolved) ? resolved : "";
}

export function normalizeGraphSpec(raw, slug) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.baseUrl !== undefined && raw.baseUrl !== null && raw.baseUrl !== "") {
    if (typeof raw.baseUrl !== "string" || !isValidHttpUrl(raw.baseUrl)) return null;
  }
  const baseUrl =
    typeof raw.baseUrl === "string" && isValidHttpUrl(raw.baseUrl) ? raw.baseUrl.trim() : undefined;
  const cwd = typeof raw.cwd === "string" && raw.cwd.trim() ? raw.cwd.trim() : undefined;
  const project = typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : slug;
  const viewport = validViewport(raw.viewport)
    ? { width: Math.round(raw.viewport.width), height: Math.round(raw.viewport.height) }
    : { width: 1280, height: 800 };

  const rawNodes = Array.isArray(raw.nodes)
    ? raw.nodes
    : Array.isArray(raw.variants)
      ? raw.variants
      : [];
  const seenNodeIds = new Set();
  const nodes = [];
  for (const item of rawNodes) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const label =
      (typeof item.label === "string" && item.label.trim()) ||
      (typeof item.name === "string" && item.name.trim()) ||
      id;
    const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
    if (!id || !label || !rawUrl || seenNodeIds.has(id)) continue;
    const resolvedUrl = resolveNodeUrl(rawUrl, baseUrl, slug);
    if (!resolvedUrl) return null;
    seenNodeIds.add(id);
    nodes.push({
      id,
      label,
      url: rawUrl,
      resolvedUrl,
      ...(typeof item.group === "string" && item.group.trim() ? { group: item.group.trim() } : {}),
      ...(item.kind === "page" || item.kind === "modal" || item.kind === "state"
        ? { kind: item.kind }
        : {}),
      ...(typeof item.source === "string" && item.source.trim()
        ? { source: item.source.trim() }
        : {}),
      ...(validViewport(item.viewport)
        ? {
            viewport: {
              width: Math.round(item.viewport.width),
              height: Math.round(item.viewport.height),
            },
          }
        : {}),
      ...(item.colorScheme === "light" || item.colorScheme === "dark"
        ? { colorScheme: item.colorScheme }
        : {}),
    });
  }
  if (!nodes.length) return null;

  const groups = [];
  const seenGroups = new Set();
  if (Array.isArray(raw.groups)) {
    for (const g of raw.groups) {
      if (!g || typeof g !== "object") continue;
      const id = typeof g.id === "string" ? g.id.trim() : "";
      const label = (typeof g.label === "string" && g.label.trim()) || id;
      if (!id || seenGroups.has(id)) continue;
      seenGroups.add(id);
      groups.push({ id, label });
    }
  }

  // Enforce TLA+ ValidEdgesOnly: source and target must be distinct existing nodes.
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : Array.isArray(raw.flows) ? raw.flows : [];
  const edges = [];
  const seenEdges = new Set();
  for (const e of rawEdges) {
    if (!e || typeof e !== "object") continue;
    const source =
      (typeof e.source === "string" && e.source.trim()) ||
      (typeof e.from === "string" && e.from.trim()) ||
      "";
    const target =
      (typeof e.target === "string" && e.target.trim()) ||
      (typeof e.to === "string" && e.to.trim()) ||
      "";
    if (!source || !target || source === target) continue;
    if (!seenNodeIds.has(source) || !seenNodeIds.has(target)) continue;
    const label = typeof e.label === "string" ? e.label.trim() : "";
    const id =
      (typeof e.id === "string" && e.id.trim()) ||
      `${source}->${target}${label ? ":" + label : ""}`;
    if (seenEdges.has(id)) continue;
    seenEdges.add(id);
    edges.push({ id, source, target, label });
  }

  return {
    version: 1,
    project,
    ...(baseUrl ? { baseUrl } : {}),
    ...(cwd ? { cwd } : {}),
    viewport,
    ...(groups.length ? { groups } : {}),
    nodes: nodes.map(({ resolvedUrl: _resolvedUrl, ...node }) => node),
    variants: nodes.map((n) => ({
      id: n.id,
      name: n.label,
      url: n.resolvedUrl,
      ...(n.group ? { group: n.group } : {}),
      ...(n.kind ? { kind: n.kind } : {}),
      ...(n.source ? { source: n.source } : {}),
      ...(n.viewport ? { viewport: n.viewport } : {}),
      ...(n.colorScheme ? { colorScheme: n.colorScheme } : {}),
    })),
    ...(edges.length ? { edges } : {}),
  };
}

function sanitizeRelativeFilePath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\") || trimmed.startsWith("/")) {
    return null;
  }
  const normalized = normalize(trimmed);
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith(".." + sep) ||
    normalized.startsWith("/")
  ) {
    return null;
  }
  const segments = normalized.split(sep);
  if (segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))) {
    return null;
  }
  return segments.join("/");
}

function decodeFileContent(value) {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value && typeof value === "object" && typeof value.base64 === "string") {
    return Buffer.from(value.base64, "base64");
  }
  return null;
}

function headPointerPath(absRoot, slug) {
  return join(absRoot, ".heads", `${slug}.json`);
}

function slugRevsDir(absRoot, slug) {
  return join(absRoot, ".revs", slug);
}

async function readHeadRev(absRoot, slug) {
  try {
    const parsed = JSON.parse(await readFile(headPointerPath(absRoot, slug), "utf8"));
    if (parsed && typeof parsed.rev === "string" && VALID_REV.test(parsed.rev)) {
      return parsed.rev;
    }
  } catch {
    /* No head pointer yet. */
  }
  return null;
}

/**
 * Resolve the active live directory for a slug (immutable rev pointer first, legacy plain dir fallback).
 * Never follows symlinks.
 */
export async function resolveArtifactDir(rootDir, slug) {
  if (!isValidArtifactSlug(slug)) return null;
  const absRoot = resolve(rootDir);
  const rev = await readHeadRev(absRoot, slug);
  if (rev) {
    const revDir = resolve(slugRevsDir(absRoot, slug), rev);
    if (revDir.startsWith(slugRevsDir(absRoot, slug) + sep)) {
      const info = await lstat(revDir).catch(() => null);
      if (info && info.isDirectory() && !info.isSymbolicLink()) return revDir;
    }
  }
  const legacyDir = resolve(absRoot, slug);
  if (legacyDir.startsWith(absRoot + sep)) {
    const info = await lstat(legacyDir).catch(() => null);
    if (info && info.isDirectory() && !info.isSymbolicLink()) return legacyDir;
  }
  return null;
}

/**
 * Find the preferred config filename inside an artifact directory (regular non-symlink file only).
 */
export async function findArtifactConfig(dir) {
  for (const cfgName of ARTIFACT_CONFIG_NAMES) {
    const cfgPath = join(dir, cfgName);
    const info = await lstat(cfgPath).catch(() => null);
    if (info && info.isFile() && !info.isSymbolicLink()) {
      return { cfgName, cfgPath, stat: info };
    }
  }
  return null;
}

/**
 * Safely copy only regular files and real subdirectories (refusing all symlinks).
 */
async function copyRegularTree(srcDir, dstDir) {
  const realSrcRoot = await realpath(srcDir);
  async function walk(curSrc, curDst) {
    const entries = await readdir(curSrc, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const srcPath = join(curSrc, entry.name);
      const dstPath = join(curDst, entry.name);
      const info = await lstat(srcPath).catch(() => null);
      if (!info || info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        const realChild = await realpath(srcPath).catch(() => null);
        if (!realChild || !realChild.startsWith(realSrcRoot + sep)) continue;
        await mkdir(dstPath, { recursive: true });
        await walk(srcPath, dstPath);
      } else if (info.isFile()) {
        const realChild = await realpath(srcPath).catch(() => null);
        if (!realChild || !realChild.startsWith(realSrcRoot + sep)) continue;
        const data = await readFile(srcPath);
        await writeFile(dstPath, data);
      }
    }
  }
  await walk(srcDir, dstDir);
}

/**
 * Cross-process + in-process per-slug lock to serialize merge/publish/delete (TLA+ GraphBoardMerge).
 */
async function withSlugLock(absRoot, slug, fn) {
  const lockKey = `${absRoot}::${slug}`;
  const prev = inProcessLocks.get(lockKey) ?? Promise.resolve();
  const run = prev.then(async () => {
    const locksRoot = join(absRoot, ".locks");
    const lockDir = join(locksRoot, `${slug}.lock`);
    await mkdir(locksRoot, { recursive: true });
    const deadline = Date.now() + LOCK_WAIT_MS;
    while (true) {
      try {
        await mkdir(lockDir);
        break;
      } catch (err) {
        if (!err || err.code !== "EEXIST") throw err;
        const info = await stat(lockDir).catch(() => null);
        if (info && Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await rm(lockDir, { recursive: true, force: true }).catch(() => {});
          continue;
        }
        if (Date.now() > deadline) {
          throw Object.assign(
            new Error(`Artifact "${slug}" の更新ロック待機がタイムアウトしました。`),
            {
              status: 409,
            },
          );
        }
        await new Promise((r) => setTimeout(r, 15));
      }
    }
    try {
      return await fn();
    } finally {
      await rm(lockDir, { recursive: true, force: true }).catch(() => {});
    }
  });
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  inProcessLocks.set(lockKey, settled);
  return run;
}

/**
 * Resolve a safe regular file inside an artifact for static serving, rejecting any symlink escape.
 */
export async function resolveArtifactFile(rootDir, rawSubPath) {
  const cleaned = String(rawSubPath ?? "").replace(/^\/+/, "");
  const slash = cleaned.indexOf("/");
  const slug = slash === -1 ? cleaned : cleaned.slice(0, slash);
  const relRaw = slash === -1 ? "index.html" : cleaned.slice(slash + 1) || "index.html";
  if (!isValidArtifactSlug(slug)) return null;
  const rel = relRaw.endsWith("/") ? relRaw + "index.html" : relRaw;
  const safeRel = sanitizeRelativeFilePath(rel);
  if (!safeRel) return null;

  const dir = await resolveArtifactDir(rootDir, slug);
  if (!dir) return null;
  const realDir = await realpath(dir).catch(() => null);
  if (!realDir) return null;

  const candidate = resolve(dir, safeRel);
  if (!candidate.startsWith(dir + sep)) return null;
  const info = await lstat(candidate).catch(() => null);
  if (!info || !info.isFile() || info.isSymbolicLink()) return null;
  const realCandidate = await realpath(candidate).catch(() => null);
  if (!realCandidate || !realCandidate.startsWith(realDir + sep)) return null;
  return realCandidate;
}

/**
 * Resolve redirect target for `/artifacts/<slug>` or `/artifacts/<slug>/index.html` board URLs.
 */
export async function resolveArtifactRedirect(rootDir, rawSubPath, searchParams) {
  const boardMatch = /^\/([^/]+)(?:\/(?:index\.html)?)?$/.exec(String(rawSubPath ?? ""));
  if (!boardMatch) return null;
  const slug = boardMatch[1];
  const dir = await resolveArtifactDir(rootDir, slug);
  if (!dir) return null;
  const found = await findArtifactConfig(dir);
  if (!found) return null;
  const indexInfo = await lstat(join(dir, "index.html")).catch(() => null);
  const html =
    indexInfo && indexInfo.isFile() && !indexInfo.isSymbolicLink()
      ? await readFile(join(dir, "index.html"), "utf8").catch(() => null)
      : null;
  if (html !== null && !html.includes("data-scope-app")) return null;
  const target = new URL("/", "http://127.0.0.1");
  target.searchParams.set("config", `/artifacts/${encodeURIComponent(slug)}/${found.cfgName}`);
  if (searchParams) {
    for (const [k, v] of searchParams) {
      if (k !== "config") target.searchParams.set(k, v);
    }
  }
  return target.pathname + target.search;
}

/**
 * Read the normalized Graph JSON spec for a slug (used by server-side board reconcile).
 */
export async function readArtifactGraphSpec(rootDir, slug) {
  const dir = await resolveArtifactDir(rootDir, slug);
  if (!dir) return null;
  const found = await findArtifactConfig(dir);
  if (!found) return null;
  try {
    const raw = JSON.parse(await readFile(found.cfgPath, "utf8"));
    if (!isGraphSpecPayload(found.cfgName, raw)) return null;
    return normalizeGraphSpec(raw, slug);
  } catch {
    return null;
  }
}

/**
 * Atomically publish or update a local artifact (Graph JSON and/or static HTML/CSS/JS/image files).
 * Writes into an immutable revision directory and atomically swaps `.heads/<slug>.json` under a
 * per-slug lock so readers never see 404 and concurrent merges never lose files.
 */
export async function publishLocalArtifact(rootDir, slug, payload = {}) {
  if (!isValidArtifactSlug(slug)) {
    throw Object.assign(
      new Error("slug は英数字で始まる 1〜64 文字（英数字・_・-）を指定してください。"),
      { status: 400 },
    );
  }
  const absRoot = resolve(rootDir);

  const hasGraph = payload.graph !== undefined && payload.graph !== null;
  if (
    payload.files !== undefined &&
    payload.files !== null &&
    (typeof payload.files !== "object" || Array.isArray(payload.files))
  ) {
    throw Object.assign(
      new Error("files は { 相対パス: 内容 } のオブジェクトで指定してください。"),
      {
        status: 400,
      },
    );
  }
  const rawFiles =
    payload.files && typeof payload.files === "object" && !Array.isArray(payload.files)
      ? payload.files
      : null;
  const fileEntries = rawFiles ? Object.entries(rawFiles) : [];
  if (!hasGraph && !fileEntries.length) {
    throw Object.assign(new Error("graph または files のいずれかを指定してください。"), {
      status: 400,
    });
  }
  if (fileEntries.length > MAX_FILES) {
    throw Object.assign(new Error(`1 回の登録は最大 ${MAX_FILES} ファイルまでです。`), {
      status: 400,
    });
  }

  const normalizedGraph = hasGraph ? normalizeGraphSpec(payload.graph, slug) : null;
  if (hasGraph && !normalizedGraph) {
    throw Object.assign(
      new Error(
        "graph には 1 件以上の有効な nodes（id, label/name, 有効な url）を指定してください。",
      ),
      { status: 400 },
    );
  }

  const decodedFiles = [];
  for (const [rawPath, rawVal] of fileEntries) {
    const safePath = sanitizeRelativeFilePath(rawPath);
    if (!safePath) {
      throw Object.assign(new Error(`不正なファイルパスです: ${rawPath}`), { status: 400 });
    }
    const buf = decodeFileContent(rawVal);
    if (!buf) {
      throw Object.assign(
        new Error(`ファイル内容は文字列または { base64 } で指定してください: ${rawPath}`),
        { status: 400 },
      );
    }
    decodedFiles.push({ safePath, buf });
  }

  // If caller uploaded scope.graph.json via files without explicit payload.graph, validate it too.
  if (!hasGraph) {
    const graphFile = decodedFiles.find((f) => f.safePath === "scope.graph.json");
    if (graphFile) {
      let parsed = null;
      try {
        parsed = JSON.parse(graphFile.buf.toString("utf8"));
      } catch {
        throw Object.assign(new Error("scope.graph.json は有効な JSON である必要があります。"), {
          status: 400,
        });
      }
      if (!normalizeGraphSpec(parsed, slug)) {
        throw Object.assign(
          new Error(
            "scope.graph.json には 1 件以上の有効な nodes（id, label/name, 有効な url）を指定してください。",
          ),
          { status: 400 },
        );
      }
    }
  }

  await mkdir(absRoot, { recursive: true });

  return withSlugLock(absRoot, slug, async () => {
    const revId = randomUUID();
    const revsDir = slugRevsDir(absRoot, slug);
    const revDir = join(revsDir, revId);
    const prevRev = await readHeadRev(absRoot, slug);
    const currentLiveDir = await resolveArtifactDir(absRoot, slug);
    let committed = false;

    try {
      await mkdir(revDir, { recursive: true });
      if (currentLiveDir && payload.replace !== true) {
        await copyRegularTree(currentLiveDir, revDir);
      }

      const written = [];
      for (const { safePath, buf } of decodedFiles) {
        const dest = resolve(revDir, safePath);
        if (!dest.startsWith(revDir + sep)) {
          throw Object.assign(new Error(`不正なファイルパスです: ${safePath}`), { status: 400 });
        }
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, buf);
        written.push(safePath);
      }

      if (normalizedGraph) {
        const { variants: _variants, ...specToWrite } = normalizedGraph;
        await writeFile(join(revDir, "scope.graph.json"), JSON.stringify(specToWrite, null, 2));
        if (!written.includes("scope.graph.json")) written.push("scope.graph.json");
      }

      // Single atomic rename swaps head pointer with ZERO 404 window (TLA+ NoZeroWindow).
      await mkdir(join(absRoot, ".heads"), { recursive: true });
      await writeAtomic(
        headPointerPath(absRoot, slug),
        JSON.stringify({ rev: revId, updatedAt: new Date().toISOString() }),
        "utf8",
      );
      committed = true;

      // Best-effort cleanup of superseded revisions and legacy direct folder AFTER commit.
      if (prevRev && prevRev !== revId) {
        await rm(join(revsDir, prevRev), { recursive: true, force: true }).catch(() => {});
      }
      const legacyDir = resolve(absRoot, slug);
      if (legacyDir.startsWith(absRoot + sep)) {
        const legacyInfo = await lstat(legacyDir).catch(() => null);
        if (legacyInfo) {
          await rm(legacyDir, { recursive: true, force: true }).catch(() => {});
        }
      }

      const foundCfg = await findArtifactConfig(revDir);
      const configPath = foundCfg
        ? `/artifacts/${encodeURIComponent(slug)}/${foundCfg.cfgName}`
        : null;
      const isGraph =
        foundCfg &&
        isGraphSpecPayload(
          foundCfg.cfgName,
          foundCfg.cfgName === "scope.graph.json"
            ? normalizedGraph
            : await readFile(foundCfg.cfgPath, "utf8")
                .then((t) => JSON.parse(t))
                .catch(() => null),
        );
      const boardPath = isGraph
        ? `/?spec=${encodeURIComponent(slug)}`
        : configPath
          ? "/?config=" + encodeURIComponent(configPath)
          : `/?artifact=${encodeURIComponent(slug)}`;

      return {
        slug,
        rev: revId,
        configPath,
        boardPath,
        files: written,
        graph: normalizedGraph
          ? {
              version: normalizedGraph.version,
              project: normalizedGraph.project,
              nodeCount: normalizedGraph.nodes.length,
              edgeCount: normalizedGraph.edges?.length ?? 0,
            }
          : null,
      };
    } finally {
      if (!committed) {
        await rm(revDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });
}

export async function deleteLocalArtifact(rootDir, slug) {
  if (!isValidArtifactSlug(slug)) {
    throw Object.assign(new Error("Invalid slug"), { status: 400 });
  }
  const absRoot = resolve(rootDir);
  await mkdir(absRoot, { recursive: true });
  return withSlugLock(absRoot, slug, async () => {
    const headPath = headPointerPath(absRoot, slug);
    const revsDir = slugRevsDir(absRoot, slug);
    const legacyDir = resolve(absRoot, slug);

    const hadHead = Boolean(await lstat(headPath).catch(() => null));
    const hadRevs = Boolean(await lstat(revsDir).catch(() => null));
    const hadLegacy =
      legacyDir.startsWith(absRoot + sep) && Boolean(await lstat(legacyDir).catch(() => null));

    if (!hadHead && !hadRevs && !hadLegacy) return false;
    await rm(headPath, { force: true }).catch(() => {});
    await rm(revsDir, { recursive: true, force: true }).catch(() => {});
    if (legacyDir.startsWith(absRoot + sep)) {
      await rm(legacyDir, { recursive: true, force: true }).catch(() => {});
    }
    return true;
  });
}

export async function listLocalArtifacts(rootDir) {
  const absRoot = resolve(rootDir);
  const slugs = new Set();

  // 1. Collect pointer-managed artifacts from `.heads/*.json`
  const headEntries = await readdir(join(absRoot, ".heads"), { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of headEntries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const slug = entry.name.slice(0, -".json".length);
    if (isValidArtifactSlug(slug)) slugs.add(slug);
  }

  // 2. Collect legacy direct subdirectories in `absRoot`
  const rootEntries = await readdir(absRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of rootEntries) {
    if (entry.name.startsWith(".") || !isValidArtifactSlug(entry.name)) continue;
    const info = await lstat(join(absRoot, entry.name)).catch(() => null);
    if (info && info.isDirectory() && !info.isSymbolicLink()) slugs.add(entry.name);
  }

  const items = [];
  for (const name of slugs) {
    const dir = await resolveArtifactDir(absRoot, name);
    if (!dir) continue;
    const dirStat = await lstat(dir).catch(() => null);
    let mtimeMs = dirStat?.mtimeMs ?? 0;
    const headStat = await lstat(headPointerPath(absRoot, name)).catch(() => null);
    if (headStat) mtimeMs = Math.max(mtimeMs, headStat.mtimeMs);

    // 1. Prefer Graph JSON (scope.graph.json), then board config (scope.config.json or board.config.json).
    let loaded = false;
    for (const cfgName of ARTIFACT_CONFIG_NAMES) {
      const cfgPath = join(dir, cfgName);
      const cfgStat = await lstat(cfgPath).catch(() => null);
      if (!cfgStat?.isFile() || cfgStat.isSymbolicLink()) continue;
      try {
        const raw = JSON.parse(await readFile(cfgPath, "utf8"));
        const isGraph = isGraphSpecPayload(cfgName, raw);
        const normalized = isGraph ? normalizeGraphSpec(raw, name) : null;
        const variants = normalized
          ? normalized.variants
          : Array.isArray(raw?.variants)
            ? raw.variants.filter(validVariant)
            : [];
        if (!variants.length) continue;
        mtimeMs = Math.max(mtimeMs, cfgStat.mtimeMs);
        const indexStat = await lstat(join(dir, "index.html")).catch(() => null);
        if (indexStat?.isFile() && !indexStat.isSymbolicLink()) {
          mtimeMs = Math.max(mtimeMs, indexStat.mtimeMs);
        }
        const project =
          normalized?.project ||
          (typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : name);
        const viewport =
          normalized?.viewport ??
          (validViewport(raw.viewport)
            ? { width: Math.round(raw.viewport.width), height: Math.round(raw.viewport.height) }
            : { width: 1920, height: 1080 });
        const configUrl = `/artifacts/${encodeURIComponent(name)}/${cfgName}`;
        const edgeCount = normalized?.edges?.length ?? 0;
        const description =
          variants.length > 1
            ? `${variants.length} 画面${edgeCount ? ` · ${edgeCount} 遷移` : ""} · ${variants.map((v) => v.name).join(" / ")}`
            : variants[0].name || `/artifacts/${name}/`;
        items.push({
          id: "artifact:" + name,
          slug: name,
          ...(isGraph ? { specSlug: name } : {}),
          name: project,
          description,
          href: isGraph
            ? `/?spec=${encodeURIComponent(name)}`
            : "/?config=" + encodeURIComponent(configUrl),
          viewport,
          variants: variants.map((v) => ({ id: v.id, name: v.name, url: v.url })),
          updatedAt: mtimeMs ? new Date(mtimeMs).toISOString() : undefined,
        });
        loaded = true;
        break;
      } catch {
        /* Fall through to next config or index.html */
      }
    }
    if (loaded) continue;

    // 2. Otherwise include standalone HTML artifacts with index.html.
    const indexPath = join(dir, "index.html");
    const indexStat = await lstat(indexPath).catch(() => null);
    if (!indexStat?.isFile() || indexStat.isSymbolicLink()) continue;
    mtimeMs = Math.max(mtimeMs, indexStat.mtimeMs);
    const html = await readFile(indexPath, "utf8").catch(() => "");
    const title = extractTitle(html) || name;
    const artifactUrl = `/artifacts/${encodeURIComponent(name)}/`;
    items.push({
      id: "artifact:" + name,
      slug: name,
      name: title,
      description: `/artifacts/${name}/`,
      href: `/?artifact=${encodeURIComponent(name)}&title=${encodeURIComponent(title)}`,
      viewport: { width: 1280, height: 900 },
      variants: [{ id: name, name: title, url: artifactUrl }],
      updatedAt: mtimeMs ? new Date(mtimeMs).toISOString() : undefined,
    });
  }

  items.sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""));
  return items;
}
