export function acceptsVerification(mark, report) {
  if (
    typeof report?.exportId !== "string" ||
    !report.exportId ||
    !Number.isSafeInteger(report.rev) ||
    report.rev < 1
  )
    return false;
  const current = mark.verification;
  const latestId = mark.lastExportId ?? current?.exportId;
  return (
    (!latestId || latestId === report.exportId) &&
    (current?.exportId !== report.exportId || current.rev < report.rev)
  );
}

export function verificationDiffLabel(result) {
  if (Array.isArray(result.stepErrors) && result.stepErrors.length > 0) {
    return "手順の再現失敗（比較不能）";
  }
  if (result.cleanComparison === false && result.diffRatio == null) {
    return "注釈入り Before のため比較不能";
  }
  // Older reports used zero when no comparison image could be produced.
  if (result.diffRatio == null || !result.diffUrl) return "Before 画像なし（比較不能）";
  if (
    result.diffRatio === 0 &&
    typeof result.changedPixels === "number" &&
    result.changedPixels > 0
  ) {
    return "差分 0.01% 未満（微小変化あり）";
  }
  return `差分 ${result.diffRatio}%${result.diffRatio === 0 ? "（変化なし）" : ""}`;
}

export function verificationSurface(mark, recipes, crops) {
  const candidates = recipes.filter((r) => (r.variantId ?? r.surfaceId) === mark.variant);
  const assigned = candidates.filter(
    (r) => Array.isArray(r.markIds) && r.markIds.includes(mark.id),
  );
  if (candidates.some((r) => Array.isArray(r.markIds)))
    return assigned.length === 1 ? assigned[0] : null;
  // Legacy exports predate explicit per-surface mark IDs.
  if (candidates.length === 1) {
    const only = candidates[0];
    // A normal (non-responsive) export can project an older mark to a resized board.
    if (!only.variantId || only.surfaceId === only.variantId || (!mark.deviceId && !mark.viewport))
      return only;
  }
  const matches = candidates.filter((r) =>
    mark.deviceId
      ? r.surfaceId === mark.deviceId
      : mark.viewport &&
        r.viewport?.width === mark.viewport.width &&
        r.viewport?.height === mark.viewport.height,
  );
  if (matches.length === 1) return matches[0];
  const byLabel = (mark.viewport || mark.deviceId ? matches : candidates).filter((r) =>
    crops.some((c) => c.markId === mark.id && c.label === r.label),
  );
  return byLabel.length === 1 ? byLabel[0] : null;
}
