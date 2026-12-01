import { readdir, readFile, stat } from "node:fs/promises";
import { join, sep } from "node:path";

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
    typeof v.height === "number" &&
    Number.isFinite(v.height) &&
    v.height >= 240
  );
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

    // 1. Prefer board config (scope.config.json or board.config.json) when present.
    let loaded = false;
    for (const cfgName of ["scope.config.json", "board.config.json"]) {
      const cfgPath = join(dir, cfgName);
      const cfgStat = await stat(cfgPath).catch(() => null);
      if (!cfgStat?.isFile()) continue;
      try {
        const raw = JSON.parse(await readFile(cfgPath, "utf8"));
        const variants = Array.isArray(raw?.variants) ? raw.variants.filter(validVariant) : [];
        if (!variants.length) continue;
        mtimeMs = Math.max(mtimeMs, cfgStat.mtimeMs);
        const indexStat = await stat(join(dir, "index.html")).catch(() => null);
        if (indexStat?.isFile()) mtimeMs = Math.max(mtimeMs, indexStat.mtimeMs);
        const project =
          typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : name;
        const viewport = validViewport(raw.viewport)
          ? { width: Math.round(raw.viewport.width), height: Math.round(raw.viewport.height) }
          : { width: 1920, height: 1080 };
        const configUrl = `/artifacts/${encodeURIComponent(name)}/${cfgName}`;
        const description =
          variants.length > 1
            ? `${variants.length} 候補 · ${variants.map((v) => v.name).join(" / ")}`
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
