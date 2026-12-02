import { matchesFeedbackReceipt, reconcileFeedbackCore } from "../../server/board-ops.mjs";
import type { Board, Kind, Size } from "./model";

type ExportedMark = {
  num: number;
  kind: Kind;
  variant: string | null;
  href: string;
  bounds: [number, number, number, number];
};

export type FeedbackResolution = {
  id: string;
  boardKey?: string;
  workspace?: { project: string; href: string };
  expectedBody: string;
  match: { markId: string } | ExportedMark;
  resolution: { body: string; at: string };
};

export function hasOtherMatchingWorkspace(
  currentKey: string,
  receipt: FeedbackResolution,
  viewport: Size,
): boolean {
  if (typeof localStorage === "undefined" || receipt.boardKey !== undefined) return false;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k === currentKey || !k.startsWith("scope.board.")) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<Board> | null;
      if (!parsed || !Array.isArray(parsed.marks)) continue;
      const hits = parsed.marks.filter(
        (m) =>
          matchesFeedbackReceipt(m, receipt, viewport) && m.view?.href === receipt.workspace?.href,
      );
      if (hits.length === 1) return true;
    }
  } catch {
    /* Storage inspection is best-effort. */
  }
  return false;
}

export function reconcileFeedback(
  board: Board,
  key: string,
  viewport: Size,
  receipts: FeedbackResolution[] = [],
  project?: string,
): Board {
  return reconcileFeedbackCore(board, key, viewport, receipts, project, hasOtherMatchingWorkspace);
}

// Fetch only together with the published config. Other release changes stay pinned until navigation.
export function watchReleasedFeedback(receive: (receipts: FeedbackResolution[]) => void) {
  let request: AbortController | undefined;
  async function refresh() {
    if (document.visibilityState !== "visible") return;
    request?.abort();
    const current = new AbortController();
    request = current;
    try {
      const response = await fetch("/scope.config.json", {
        cache: "no-store",
        signal: current.signal,
      });
      if (!response.ok) return;
      const config = await response.json();
      if (!current.signal.aborted && Array.isArray(config.feedbackResolutions))
        receive(config.feedbackResolutions);
    } catch {
      /* An offline tab keeps its board; retry when it is visible again. */
    }
  }
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) void refresh();
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pageshow", restored);
  return () => {
    request?.abort();
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", restored);
  };
}
