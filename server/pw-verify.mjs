// Before/After export verification pipeline (implements PlaywrightEngine.tla VerifiedRevMonotonic).
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomic } from "./fs-utils.mjs";
import { buildCropRect, dedupDiagnostics } from "./pw-geometry.mjs";
import { renderDiffsInPage } from "./pw-page-scripts.mjs";
import { verificationSurface } from "./verification.mjs";

export function afterArtifactUrl(exportId, jobRev, fileName) {
  return `/api/agent/exports/${encodeURIComponent(exportId)}/after/${jobRev}/${encodeURIComponent(fileName)}`;
}

export function beforeCropUrl(exportId, markId, surfaceId) {
  return `/api/agent/exports/${encodeURIComponent(exportId)}/before-crop/${encodeURIComponent(markId)}?surface=${encodeURIComponent(surfaceId ?? "")}`;
}

export function resolveMarkCropRect(mark, savedCrop, natW, natH, projectPt) {
  if (
    savedCrop &&
    Number.isFinite(savedCrop.x) &&
    Number.isFinite(savedCrop.y) &&
    savedCrop.width > 0 &&
    savedCrop.height > 0
  ) {
    const left = Math.max(0, Math.min(natW - 1, Math.floor(savedCrop.x)));
    const top = Math.max(0, Math.min(natH - 1, Math.floor(savedCrop.y)));
    const right = Math.max(left + 1, Math.min(natW, Math.ceil(savedCrop.x + savedCrop.width)));
    const bottom = Math.max(top + 1, Math.min(natH, Math.ceil(savedCrop.y + savedCrop.height)));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  const pts = [
    mark.start,
    mark.end,
    ...(Array.isArray(mark.extra) ? mark.extra.flatMap((s) => [s.start, s.end]) : []),
  ]
    .filter(Boolean)
    .map(projectPt);
  const xs = pts.map((p) => p.x * natW);
  const ys = pts.map((p) => p.y * natH);
  return buildCropRect(
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
    140,
    Math.min(natW, 320),
    Math.min(natH, 220),
    natW,
    natH,
  );
}

async function prepareSurfaceMarks(surfaceMarks, recipe, visited, meta) {
  const natW = visited.viewport.width;
  const natH = visited.viewport.height;
  const hasStepFailure = Boolean(visited.stepErrors?.length);
  const prepared = [];

  for (const mark of surfaceMarks) {
    const recorded = mark.viewport ?? { width: natW, height: natH };
    const scrollDx = mark.target?.fixed
      ? 0
      : (mark.view?.scroll?.x ?? 0) - (visited.scroll?.x ?? 0);
    const scrollDy = mark.target?.fixed
      ? 0
      : (mark.view?.scroll?.y ?? 0) - (visited.scroll?.y ?? 0);
    const projectPt = (p) => ({
      x: (p.x * recorded.width + scrollDx) / natW,
      y: (p.y * recorded.height + scrollDy) / natH,
    });
    const rect = resolveMarkCropRect(mark, recipe.cropRects?.[mark.id], natW, natH, projectPt);
    const beforeCropMeta = (meta.crops ?? []).find(
      (c) => c.markId === mark.id && (c.surfaceId == null || c.surfaceId === recipe.surfaceId),
    );
    const hasCleanPath = Boolean(beforeCropMeta?.cleanPath);
    let beforeCropB64 = null;
    if (hasCleanPath) {
      const buf = await readFile(beforeCropMeta.cleanPath).catch(() => null);
      if (buf) beforeCropB64 = buf.toString("base64");
    }
    const urlMismatch =
      !beforeCropMeta &&
      Boolean(mark.view?.href && visited.finalUrl && mark.view.href !== visited.finalUrl);
    const projectedOverlay =
      mark.start && mark.end
        ? { ...mark, start: projectPt(mark.start), end: projectPt(mark.end) }
        : mark;
    prepared.push({
      mark,
      beforeCropMeta,
      hasCleanBefore: Boolean(hasCleanPath && beforeCropB64),
      hasLegacyAnnotatedOnly: Boolean(beforeCropMeta && !hasCleanPath),
      hasStepFailure,
      urlMismatch,
      batchItem: {
        beforeB64: hasStepFailure ? null : beforeCropB64,
        cropRect: rect,
        markOverlay: projectedOverlay,
      },
    });
  }
  return prepared;
}

async function commitMonotonicVerification(
  exportDir,
  exportId,
  jobRev,
  report,
  verificationWrites,
) {
  // Monotonic commit guard (matches PlaywrightEngine.tla VerifiedRevMonotonic & Lean commitVerify):
  // Frozen Before files are NEVER mutated; stale jobRev never regresses latestVerificationRev.
  const previousWrite = verificationWrites.get(exportId) ?? Promise.resolve();
  const write = previousWrite
    .catch(() => {})
    .then(async () => {
      const freshMeta = JSON.parse(await readFile(join(exportDir, "meta.json"), "utf8"));
      const existingRev = Number(freshMeta.latestVerificationRev) || 0;
      if (jobRev > existingRev) {
        freshMeta.latestVerificationRev = jobRev;
        freshMeta.latestVerification = report;
        await writeAtomic(join(exportDir, "meta.json"), JSON.stringify(freshMeta, null, 2), "utf8");
      }
    });
  verificationWrites.set(exportId, write);
  try {
    await write;
  } finally {
    if (verificationWrites.get(exportId) === write) verificationWrites.delete(exportId);
  }
}

export async function runVerificationJob({
  browser,
  jobContexts,
  exportDir,
  meta,
  jobRev,
  markIds,
  waitMs,
  visitPage,
  verificationWrites,
}) {
  const exportId = meta.id;
  const recipes = Array.isArray(meta.recipes) ? meta.recipes : [];
  if (!recipes.length) {
    throw Object.assign(
      new Error("このエクスポートには再現レシピ（URL・ビューポート情報）がありません。"),
      { status: 400 },
    );
  }
  const filterMarkIds = Array.isArray(markIds) && markIds.length ? new Set(markIds) : null;
  const markDetails = Array.isArray(meta.markDetails) ? meta.markDetails : [];
  const revDir = join(exportDir, "verifications", `rev-${jobRev}`);
  await mkdir(revDir, { recursive: true });

  const screens = [];
  const markResults = [];
  const allDiagnostics = [];

  for (const [idx, recipe] of recipes.entries()) {
    if (!recipe?.url) continue;
    const surfaceMarks = markDetails.filter((m) => {
      if (filterMarkIds && !filterMarkIds.has(m.id)) return false;
      return verificationSurface(m, recipes, meta.crops ?? []) === recipe;
    });
    if (filterMarkIds && !surfaceMarks.length) continue;

    const visited = await visitPage(
      browser,
      {
        url: recipe.url,
        viewport: recipe.viewport,
        scroll: recipe.scroll,
        colorScheme: recipe.colorScheme,
        steps: recipe.steps,
        waitMs: waitMs ?? 250,
      },
      jobContexts,
    );
    allDiagnostics.push(...visited.diagnostics);

    const safeId =
      String(recipe.surfaceId || idx)
        .replace(/[^a-z0-9_-]/gi, "-")
        .slice(0, 40) || String(idx);
    const screenFile = `after-${idx}-${safeId}.png`;
    await writeAtomic(join(revDir, screenFile), visited.pngBuffer);
    const afterBase64 = visited.pngBuffer.toString("base64");

    screens.push({
      surfaceId: recipe.surfaceId,
      label: recipe.label || safeId,
      url: visited.finalUrl,
      width: visited.viewport.width,
      height: visited.viewport.height,
      file: screenFile,
      imageUrl: afterArtifactUrl(exportId, jobRev, screenFile),
      diagnosticsCount: visited.diagnostics.length,
      ...(visited.stepErrors?.length ? { stepErrors: visited.stepErrors } : {}),
    });

    const prepared = await prepareSurfaceMarks(surfaceMarks, recipe, visited, meta);
    const diffs = await renderDiffsInPage(
      browser,
      prepared.map((p) => p.batchItem),
      afterBase64,
      jobContexts,
    );

    for (let i = 0; i < prepared.length; i++) {
      const {
        mark,
        beforeCropMeta,
        hasCleanBefore,
        hasLegacyAnnotatedOnly,
        hasStepFailure,
        urlMismatch,
      } = prepared[i];
      const diff = diffs[i];
      const safeMark = mark.id.replace(/[^a-z0-9_-]/gi, "-").slice(0, 64);
      let afterCropFile = null;
      if (!urlMismatch) {
        afterCropFile = `crop-after-${idx}-${safeId}-${safeMark}.png`;
        await writeAtomic(join(revDir, afterCropFile), Buffer.from(diff.afterCropBase64, "base64"));
      }
      let diffFile = null;
      if (!hasStepFailure && hasCleanBefore && diff.diffHighlightBase64) {
        diffFile = `crop-diff-${idx}-${safeId}-${safeMark}.png`;
        await writeAtomic(join(revDir, diffFile), Buffer.from(diff.diffHighlightBase64, "base64"));
      }

      markResults.push({
        surfaceId: recipe.surfaceId,
        markId: mark.id,
        markNum: mark.num,
        label: recipe.label || safeId,
        diffRatio: hasStepFailure || !hasCleanBefore ? null : diff.diffRatio,
        changedPixels: hasStepFailure || !hasCleanBefore ? null : diff.changedPixels,
        cleanComparison: hasLegacyAnnotatedOnly ? false : hasCleanBefore,
        ...(hasStepFailure ? { stepErrors: visited.stepErrors.map((e) => e.message) } : {}),
        width: diff.width,
        height: diff.height,
        beforeCropPath: beforeCropMeta?.path ?? null,
        beforeCropUrl: beforeCropMeta ? beforeCropUrl(exportId, mark.id, recipe.surfaceId) : null,
        afterCropPath: afterCropFile ? join(revDir, afterCropFile) : null,
        afterCropUrl: afterCropFile ? afterArtifactUrl(exportId, jobRev, afterCropFile) : null,
        diffPath: diffFile ? join(revDir, diffFile) : null,
        diffUrl: diffFile ? afterArtifactUrl(exportId, jobRev, diffFile) : null,
        diagnostics: visited.diagnostics,
      });
    }
  }

  const report = {
    exportId,
    rev: jobRev,
    verifiedAt: new Date().toISOString(),
    screens,
    marks: markResults,
    diagnostics: dedupDiagnostics(allDiagnostics),
  };
  await writeAtomic(join(revDir, "report.json"), JSON.stringify(report, null, 2), "utf8");
  await commitMonotonicVerification(exportDir, exportId, jobRev, report, verificationWrites);
  return report;
}
