import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { VALID_RESOURCE_ID } from "./fs-utils.mjs";
import { decodeBase64Image, requestOrigin } from "./http-utils.mjs";

export async function readExportMeta(exportsDir, id) {
  if (!VALID_RESOURCE_ID.test(id)) return null;
  try {
    return JSON.parse(await readFile(join(exportsDir, id, "meta.json"), "utf8"));
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function listExports(exportsDir) {
  let entries = [];
  try {
    entries = await readdir(exportsDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const items = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meta = await readExportMeta(exportsDir, entry.name);
    if (meta) items.push(meta);
  }
  items.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  return items;
}

export async function saveExportArtifacts({
  exportsDir,
  id,
  prompt,
  body,
  req,
  targetAgent,
  nextExportSeq,
}) {
  const dir = join(exportsDir, id);
  await mkdir(dir, { recursive: true });
  const promptPath = join(dir, "prompt.md");
  await writeFile(promptPath, prompt, "utf8");

  let hasImage = false;
  let imagePath = null;
  if (typeof body.imageBase64 === "string" && body.imageBase64) {
    imagePath = join(dir, "image.png");
    await writeFile(imagePath, decodeBase64Image(body.imageBase64));
    hasImage = true;
  }

  const savedImages = [];
  if (Array.isArray(body.images) && body.images.length) {
    const imagesDir = join(dir, "images");
    await mkdir(imagesDir, { recursive: true });
    for (const [idx, item] of body.images.entries()) {
      if (!item || typeof item.data !== "string" || !item.data) continue;
      const mimeType = item.mimeType === "image/png" ? "image/png" : "image/jpeg";
      const ext = mimeType === "image/png" ? "png" : "jpg";
      const safeId =
        String(item.id || idx)
          .replace(/[^a-z0-9_-]/gi, "-")
          .slice(0, 40) || String(idx);
      const file = join(imagesDir, `${idx}-${safeId}.${ext}`);
      await writeFile(file, decodeBase64Image(item.data));
      savedImages.push({
        id: String(item.id || safeId),
        label: typeof item.label === "string" ? item.label : safeId,
        mimeType,
        width: typeof item.width === "number" ? item.width : null,
        height: typeof item.height === "number" ? item.height : null,
        hasMarks: Boolean(item.hasMarks),
        path: file,
      });
      hasImage = true;
    }
  }

  const savedCrops = [];
  if (Array.isArray(body.crops) && body.crops.length) {
    const cropsDir = join(dir, "crops");
    await mkdir(cropsDir, { recursive: true });
    for (const [idx, item] of body.crops.entries()) {
      if (!item || typeof item.markId !== "string" || typeof item.data !== "string") continue;
      const safeMark = item.markId.replace(/[^a-z0-9_-]/gi, "-").slice(0, 64) || `mark-${idx}`;
      const file = join(cropsDir, `${idx}-${safeMark}.png`);
      await writeFile(file, decodeBase64Image(item.data));
      let cleanPath = null;
      if (typeof item.cleanData === "string" && item.cleanData) {
        cleanPath = join(cropsDir, `clean-${idx}-${safeMark}.png`);
        await writeFile(cleanPath, decodeBase64Image(item.cleanData));
      }
      savedCrops.push({
        surfaceId: typeof item.surfaceId === "string" ? item.surfaceId : undefined,
        markId: item.markId,
        markNum: typeof item.markNum === "number" ? item.markNum : null,
        label: typeof item.label === "string" ? item.label : "",
        mimeType: "image/png",
        width: typeof item.width === "number" ? item.width : null,
        height: typeof item.height === "number" ? item.height : null,
        path: file,
        cleanPath,
      });
    }
  }

  const marks = Array.isArray(body.marks)
    ? body.marks
        .filter((m) => m && typeof m.id === "string")
        .map((m) => ({
          id: m.id,
          num: typeof m.num === "number" ? m.num : null,
          body: typeof m.body === "string" ? m.body : "",
        }))
    : [];

  const recipes = Array.isArray(body.recipes)
    ? body.recipes.filter((r) => r && typeof r.url === "string")
    : [];
  const markDetails = Array.isArray(body.markDetails)
    ? body.markDetails.filter((m) => m && typeof m.id === "string")
    : [];
  const diagnostics = Array.isArray(body.diagnostics) ? body.diagnostics : [];

  const exportSeq = nextExportSeq();
  const meta = {
    id,
    exportSeq,
    createdAt: new Date().toISOString(),
    origin: requestOrigin(req),
    boardKey: typeof body.boardKey === "string" ? body.boardKey : "",
    workspaceUrl: typeof body.workspaceUrl === "string" ? body.workspaceUrl : "",
    project: typeof body.project === "string" ? body.project : "",
    preferred: typeof body.preferred === "string" ? body.preferred : null,
    markIds: marks.map((m) => m.id),
    marks,
    markDetails,
    recipes,
    diagnostics,
    agentId: targetAgent ? targetAgent.id : null,
    agentName: targetAgent ? targetAgent.name : null,
    hasImage,
    promptPath,
    imagePath,
    images: savedImages,
    crops: savedCrops,
    latestVerificationRev: 0,
    latestVerification: null,
  };
  await writeFile(join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
  return { meta, promptPath, imagePath };
}
