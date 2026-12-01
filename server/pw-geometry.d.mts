export type AxisRange = { lo: number; hi: number };
export type CropRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export function clampAxis(
  x1: number,
  x2: number,
  pad: number,
  minSpan: number,
  limit: number,
): AxisRange;

export function buildCropRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pad: number,
  minW: number,
  minH: number,
  imgW: number,
  imgH: number,
): CropRect;

export function hitTestDomMap<
  T extends {
    rect?: { x: number; y: number; width: number; height: number };
    occluded?: boolean;
  },
>(nodes: T[], px: number, py: number): T | null;

export function crawlVisit(
  state: {
    visited: string[];
    edges: { from: string; to: string; label?: string; globalNav?: boolean }[];
    maxPages: number;
  },
  page: string,
  targets: (string | { href: string; label?: string; globalNav?: boolean })[],
): {
  visited: string[];
  edges: { from: string; to: string; label: string; globalNav: boolean }[];
  maxPages: number;
};

export function dedupDiagnostics<
  T extends {
    severity?: string;
    kind?: string;
    message: string;
    selector?: string | null;
    url?: string;
    status?: number;
    rect?: { x: number; y: number; width: number; height: number };
  },
>(
  list: T[],
): {
  severity: "error" | "warning" | "info";
  kind: string;
  message: string;
  selector: string | null;
  url?: string;
  status?: number;
  rect?: { x: number; y: number; width: number; height: number };
}[];
