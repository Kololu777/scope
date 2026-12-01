import type { ConnectedAgent } from "../../lib/agentBridge";
import { statusOf, type Board } from "../../lib/model";
import { normalizeGenre, type Workspace } from "../../lib/workspaces";

export type GalleryLayout = "grid" | "timeline" | "kanban";

export type TrashRecord = { at: number; gen: string };

export type KanbanBucket =
  | { column: "agent" }
  | { column: "review"; reviewKind: "compare" | "check" }
  | { column: "idle" };

export type StoredManualBucket = {
  bucket: KanbanBucket;
  at: number;
};

export type WorkspaceGalleryEntry = {
  w: Workspace;
  board: Board;
  boardKey: string;
  genre: string;
  time: number;
  removed: number;
  removedGen: string;
  agent: ConnectedAgent | undefined;
  bucket: KanbanBucket;
};

export function galleryUrl(genre: string | null, layout: GalleryLayout, create = false) {
  const params = new URLSearchParams();
  if (genre) params.set("genre", genre);
  if (layout !== "grid") params.set("layout", layout);
  if (create) params.set("new", "1");
  return "/?workspaces" + (params.size ? "&" + params.toString() : "");
}

export const genreKey = (id: string) => "scope.workspace.genre.v1." + id;
export const trashKey = (id: string) => "scope.workspace.trash.v1." + id;
export const reviewedKey = (id: string) => "scope.workspace.reviewed.v1." + id;
export const manualBucketKey = (id: string) => "scope.workspace.kanban.v1." + id;

export function removedInfo(id: string): TrashRecord | null {
  try {
    const raw = localStorage.getItem(trashKey(id));
    if (!raw) return null;
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as Partial<TrashRecord>;
      if (typeof parsed?.at === "number" && parsed.at > 0) {
        return {
          at: parsed.at,
          gen: typeof parsed.gen === "string" ? parsed.gen : String(parsed.at),
        };
      }
    }
    const n = Number(raw);
    return n > 0 ? { at: n, gen: raw } : null;
  } catch {
    return null;
  }
}

export function reviewedAt(id: string) {
  try {
    return Number(localStorage.getItem(reviewedKey(id))) || 0;
  } catch {
    return 0;
  }
}

export function readManualBucket(id: string): StoredManualBucket | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(manualBucketKey(id)) ?? "null");
    if (!parsed || typeof parsed !== "object" || typeof parsed.at !== "number") return null;
    const b = parsed.bucket;
    if (b?.column === "agent" || b?.column === "idle") return { bucket: b, at: parsed.at };
    if (b?.column === "review" && (b.reviewKind === "compare" || b.reviewKind === "check"))
      return { bucket: b, at: parsed.at };
  } catch {
    /* Ignore invalid storage entries. */
  }
  return null;
}

export function timeOf(date?: string) {
  return date ? Date.parse(date) || 0 : 0;
}

export const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function classifyWorkspace(
  board: Board,
  agent: ConnectedAgent | undefined,
  latestTime: number,
  acknowledgedAt: number,
  manual: StoredManualBucket | null,
): KanbanBucket {
  let todo = 0,
    sent = 0,
    doing = 0,
    done = 0,
    latestDone = 0;
  for (const m of board.marks) {
    const s = statusOf(m);
    if (s === "todo") todo++;
    else if (s === "sent") sent++;
    else if (s === "doing") doing++;
    else {
      done++;
      latestDone = Math.max(latestDone, timeOf(m.resolution?.at));
    }
  }
  const freshActivity = Math.max(latestTime, latestDone);
  if (manual && !agent?.busy && freshActivity <= manual.at) return manual.bucket;
  if (agent?.busy || doing > 0) return { column: "agent" };
  const multiUnchosen = board.variants.length > 1 && !board.preferred;
  const needsAck = acknowledgedAt === 0 || freshActivity > acknowledgedAt;
  if (multiUnchosen && (todo > 0 || sent > 0 || needsAck))
    return { column: "review", reviewKind: "compare" };
  if (todo > 0 || sent > 0 || (done > 0 && needsAck))
    return { column: "review", reviewKind: "check" };
  return { column: "idle" };
}

export function genreInfo(w: Workspace): { name: string; updatedAt?: string } {
  try {
    const stored = JSON.parse(localStorage.getItem(genreKey(w.id)) ?? "null");
    if (typeof stored?.name === "string")
      return { name: normalizeGenre(stored.name), updatedAt: stored.updatedAt };
  } catch {
    /* Use the workspace default when storage is unavailable. */
  }
  return { name: w.genre };
}
