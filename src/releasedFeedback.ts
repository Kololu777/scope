import type { Board, Kind, Mark, Size } from "./model";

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

function matches(mark: Mark, receipt: FeedbackResolution, viewport: Size) {
  if (mark.body !== receipt.expectedBody) return false;
  const target = receipt.match;
  if ("markId" in target) return mark.id === target.markId;
  // Older exported prompts contain rounded coordinates instead of a stable ID.
  if (
    mark.num !== target.num ||
    mark.kind !== target.kind ||
    mark.variant !== target.variant ||
    mark.view?.href !== target.href
  )
    return false;
  const size = mark.surface === "canvas" ? { width: 1, height: 1 } : (mark.viewport ?? viewport);
  const bounds = [
    mark.start.x * size.width,
    mark.start.y * size.height,
    mark.end.x * size.width,
    mark.end.y * size.height,
  ];
  return target.bounds?.length === 4 && bounds.every((v, i) => Math.round(v) === target.bounds[i]);
}

function hasOtherMatchingWorkspace(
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
        (m) => matches(m, receipt, viewport) && m.view?.href === receipt.workspace?.href,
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
  let result = board;
  for (const r of receipts) {
    if (
      !r?.id ||
      !r.match ||
      typeof r.match !== "object" ||
      typeof r.resolution?.body !== "string" ||
      typeof r.resolution.at !== "string" ||
      result.appliedFeedbackResolutions?.includes(r.id)
    )
      continue;
    // A custom workspace's local ID is private to the browser. Its exported UUID,
    // exact body, project name and recorded page can still identify one saved note.
    if (
      r.boardKey !== undefined
        ? r.boardKey !== key
        : !r.workspace?.project ||
          r.workspace.project !== project ||
          !r.workspace.href ||
          !("markId" in r.match) ||
          !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(r.match.markId)
    )
      continue;
    const hits = result.marks.filter(
      (m) =>
        matches(m, r, viewport) && (r.boardKey !== undefined || m.view?.href === r.workspace!.href),
    );
    if (hits.length !== 1) continue;
    if (r.boardKey === undefined && hasOtherMatchingWorkspace(key, r, viewport)) continue;
    const mark = hits[0];
    // Keep an existing explanation, including a user's explicit decision to reopen it.
    const hasDecision =
      mark.resolution && (mark.resolution.body.trim() || (mark.status && mark.status !== "done"));
    result = {
      ...result,
      appliedFeedbackResolutions: [...(result.appliedFeedbackResolutions ?? []), r.id],
      marks: hasDecision
        ? result.marks
        : result.marks.map((m) =>
            m.id === mark.id ? { ...m, status: "done", resolution: { ...r.resolution } } : m,
          ),
    };
  }
  return result;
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
