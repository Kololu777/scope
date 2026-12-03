import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";

const VALID_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_FILES = 128;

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

function validVariant(v) {
  return (
    v &&
    typeof v.id === "string" &&
    v.id.trim().length > 0 &&
    typeof v.name === "string" &&
    v.name.trim().length > 0 &&
    typeof v.url === "string" &&
    v.url.trim().length > 0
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

function resolveNodeUrl(rawUrl, baseUrl, slug) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (typeof baseUrl === "string" && /^https?:\/\//i.test(baseUrl.trim())) {
    try {
      return new URL(trimmed, baseUrl.trim()).href;
    } catch {
      return "";
    }
  }
  if (trimmed.startsWith("/")) return trimmed;
  const cleanRel = trimmed.replace(/^\.\//, "");
  return `/artifacts/${encodeURIComponent(slug)}/${cleanRel}`;
}

export function normalizeGraphSpec(raw, slug) {
  if (!raw || typeof raw !== "object") return null;
  const baseUrl =
    typeof raw.baseUrl === "string" && /^https?:\/\//i.test(raw.baseUrl.trim())
      ? raw.baseUrl.trim()
      : undefined;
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
    if (!resolvedUrl) continue;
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

/**
 * Atomically publish or update a local artifact (Graph JSON and/or static HTML/CSS/JS/image files).
 * Stages into a sibling temp directory and swaps atomically so readers never observe partial state.
 */
export async function publishLocalArtifact(rootDir, slug, payload = {}) {
  if (!isValidArtifactSlug(slug)) {
    throw Object.assign(
      new Error("slug は英数字で始まる 1〜64 文字（英数字・_・-）を指定してください。"),
      { status: 400 },
    );
  }
  const absRoot = resolve(rootDir);
  const targetDir = resolve(absRoot, slug);
  if (!targetDir.startsWith(absRoot + sep)) {
    throw Object.assign(new Error("Invalid slug path"), { status: 400 });
  }

  const hasGraph = payload.graph !== undefined && payload.graph !== null;
  const rawFiles = payload.files && typeof payload.files === "object" ? payload.files : null;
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
      new Error("graph には 1 件以上の有効な nodes（id, label/name, url）を指定してください。"),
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

  await mkdir(absRoot, { recursive: true });
  const stageDir = join(absRoot, `.stage-${slug}-${randomUUID()}`);
  const backupDir = join(absRoot, `.backup-${slug}-${randomUUID()}`);
  let committed = false;

  try {
    await mkdir(stageDir, { recursive: true });
    const existingStat = await stat(targetDir).catch(() => null);
    if (existingStat?.isDirectory() && payload.replace !== true) {
      await cp(targetDir, stageDir, { recursive: true });
    }

    const written = [];
    for (const { safePath, buf } of decodedFiles) {
      const dest = resolve(stageDir, safePath);
      if (!dest.startsWith(stageDir + sep)) {
        throw Object.assign(new Error(`不正なファイルパスです: ${safePath}`), { status: 400 });
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, buf);
      written.push(safePath);
    }

    if (normalizedGraph) {
      const { variants: _variants, ...specToWrite } = normalizedGraph;
      await writeFile(join(stageDir, "scope.graph.json"), JSON.stringify(specToWrite, null, 2));
      if (!written.includes("scope.graph.json")) written.push("scope.graph.json");
    }

    const hadTarget = Boolean(await stat(targetDir).catch(() => null));
    if (hadTarget) {
      await rename(targetDir, backupDir);
    }
    try {
      await rename(stageDir, targetDir);
      committed = true;
    } catch (swapErr) {
      if (hadTarget) {
        await rename(backupDir, targetDir).catch(() => {});
      }
      throw swapErr;
    }
    if (hadTarget) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => {});
    }

    const hasGraphFile = Boolean(await stat(join(targetDir, "scope.graph.json")).catch(() => null));
    const hasConfigFile = Boolean(
      await stat(join(targetDir, "scope.config.json")).catch(() => null),
    );
    const configPath = hasGraphFile
      ? `/artifacts/${encodeURIComponent(slug)}/scope.graph.json`
      : hasConfigFile
        ? `/artifacts/${encodeURIComponent(slug)}/scope.config.json`
        : null;
    const boardPath = configPath
      ? "/?config=" + encodeURIComponent(configPath)
      : `/?artifact=${encodeURIComponent(slug)}`;

    return {
      slug,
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
      await rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function deleteLocalArtifact(rootDir, slug) {
  if (!isValidArtifactSlug(slug)) {
    throw Object.assign(new Error("Invalid slug"), { status: 400 });
  }
  const absRoot = resolve(rootDir);
  const targetDir = resolve(absRoot, slug);
  if (!targetDir.startsWith(absRoot + sep)) {
    throw Object.assign(new Error("Invalid slug path"), { status: 400 });
  }
  const existing = await stat(targetDir).catch(() => null);
  if (!existing) return false;
  await rm(targetDir, { recursive: true, force: true });
  return true;
}

export async function listLocalArtifacts(rootDir) {
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const items = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const name = entry.name;
    const dir = join(rootDir, name);
    if (!dir.startsWith(rootDir + sep)) continue;

    const dirStat = await stat(dir).catch(() => null);
    let mtimeMs = dirStat?.mtimeMs ?? 0;

    // 1. Prefer Graph JSON (scope.graph.json), then board config (scope.config.json or board.config.json).
    let loaded = false;
    for (const cfgName of ["scope.graph.json", "scope.config.json", "board.config.json"]) {
      const cfgPath = join(dir, cfgName);
      const cfgStat = await stat(cfgPath).catch(() => null);
      if (!cfgStat?.isFile()) continue;
      try {
        const raw = JSON.parse(await readFile(cfgPath, "utf8"));
        const normalized = normalizeGraphSpec(raw, name);
        const variants = normalized
          ? normalized.variants
          : Array.isArray(raw?.variants)
            ? raw.variants.filter(validVariant)
            : [];
        if (!variants.length) continue;
        mtimeMs = Math.max(mtimeMs, cfgStat.mtimeMs);
        const indexStat = await stat(join(dir, "index.html")).catch(() => null);
        if (indexStat?.isFile()) mtimeMs = Math.max(mtimeMs, indexStat.mtimeMs);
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
          name: project,
          description,
          href: "/?config=" + encodeURIComponent(configUrl),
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
    const indexStat = await stat(indexPath).catch(() => null);
    if (!indexStat?.isFile()) continue;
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
