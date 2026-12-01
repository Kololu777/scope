import type { Mark } from "../src/lib/model";
import type { ExportSurfaceRecipe } from "../src/lib/agentBridge";
export function acceptsVerification(
  mark: Pick<Mark, "lastExportId" | "verification">,
  report: { exportId: string; rev: number },
): boolean;
export function verificationDiffLabel(result: {
  diffRatio: number | null;
  diffUrl: string | null;
  changedPixels?: number | null;
  cleanComparison?: boolean;
  stepErrors?: string[];
}): string;
export function verificationSurface(
  mark: Mark,
  recipes: ExportSurfaceRecipe[],
  crops: { markId: string; label: string }[],
): ExportSurfaceRecipe | null;
