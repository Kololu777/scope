import type { Board } from "./model";
import type { BoardOp } from "./boardOps";

export type InFlightOp = { opId: string; op: BoardOp; clientId?: string; clientSeq?: number };
export type UndoEntry = { undoOp: BoardOp; redoOp: BoardOp };

export const MAX_UNDO_HISTORY = 30;
const historyStorageKey = (key: string) => "scope.history.v1." + key;
const pendingStorageKey = (key: string) => "scope.pending.v1." + key;
const clientMetaStorageKey = (key: string) => "scope.clientMeta.v1." + key;

export function loadClientMeta(key: string): { clientId: string; seq: number } {
  try {
    const raw = JSON.parse(sessionStorage.getItem(clientMetaStorageKey(key)) ?? "null") as {
      clientId?: string;
      seq?: number;
    } | null;
    if (raw?.clientId && typeof raw.seq === "number" && Number.isInteger(raw.seq) && raw.seq >= 0) {
      return { clientId: raw.clientId, seq: raw.seq };
    }
  } catch {
    /* Ignore sessionStorage errors. */
  }
  const created = { clientId: crypto.randomUUID(), seq: 0 };
  saveClientMeta(key, created);
  return created;
}

export function saveClientMeta(key: string, meta: { clientId: string; seq: number }) {
  try {
    sessionStorage.setItem(clientMetaStorageKey(key), JSON.stringify(meta));
  } catch {
    /* Ignore sessionStorage errors. */
  }
}

export function loadPendingOps(key: string): InFlightOp[] {
  try {
    const raw = JSON.parse(localStorage.getItem(pendingStorageKey(key)) ?? "null");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is InFlightOp =>
        !!item &&
        typeof item === "object" &&
        typeof (item as InFlightOp).opId === "string" &&
        typeof (item as InFlightOp).op?.type === "string",
    );
  } catch {
    return [];
  }
}

export function savePendingOps(key: string, ops: InFlightOp[]) {
  try {
    if (ops.length) localStorage.setItem(pendingStorageKey(key), JSON.stringify(ops));
    else localStorage.removeItem(pendingStorageKey(key));
  } catch {
    /* Ignore storage quota errors. */
  }
}

export function appendPendingBoardOp(key: string, opId: string, op: BoardOp) {
  const list = loadPendingOps(key);
  list.push({ opId, op });
  savePendingOps(key, list);
}

export function clearPendingBoardOp(key: string, opId: string) {
  const next = loadPendingOps(key).filter((item) => item.opId !== opId);
  savePendingOps(key, next);
}

export function loadHistoryStacks(key: string): { undo: UndoEntry[]; redo: UndoEntry[] } {
  try {
    const raw = JSON.parse(sessionStorage.getItem(historyStorageKey(key)) ?? "null");
    const valid = (list: unknown): UndoEntry[] =>
      Array.isArray(list)
        ? list
            .filter(
              (item): item is UndoEntry =>
                !!item &&
                typeof item === "object" &&
                typeof (item as UndoEntry).undoOp?.type === "string" &&
                typeof (item as UndoEntry).redoOp?.type === "string",
            )
            .slice(-MAX_UNDO_HISTORY)
        : [];
    return { undo: valid(raw?.undo), redo: valid(raw?.redo) };
  } catch {
    return { undo: [], redo: [] };
  }
}

export function saveHistoryStacks(key: string, undo: UndoEntry[], redo: UndoEntry[]) {
  try {
    sessionStorage.setItem(
      historyStorageKey(key),
      JSON.stringify({
        undo: undo.slice(-MAX_UNDO_HISTORY),
        redo: redo.slice(0, MAX_UNDO_HISTORY),
      }),
    );
  } catch {
    /* Ignore sessionStorage quota or privacy errors. */
  }
}

export function layoutSignature(board: Board): string {
  return JSON.stringify([
    board.canvasPositions ?? null,
    board.previewWidth ?? null,
    board.previewHeight ?? null,
  ]);
}

export function mirrorBoardCache(key: string, board: Board) {
  try {
    localStorage.setItem(key, JSON.stringify(board));
    return true;
  } catch {
    return false;
  }
}
