import type { ReplayStep, Size } from "../src/lib/model";

export type MatrixProfileSpec = {
  id: string;
  name: string;
  viewport: Size;
  colorScheme: "light" | "dark";
  steps?: ReplayStep[];
};

export const DEFAULT_MATRIX_PROFILES: readonly MatrixProfileSpec[];

export function buildMatrixProfiles(options?: {
  includeDark?: boolean;
  steps?: ReplayStep[];
}): MatrixProfileSpec[];
