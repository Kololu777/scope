import { moveKanbanCard, type Board, type WorkStatus } from "../../lib/model";
import { appendPendingBoardOp, clearPendingBoardOp } from "../../lib/pendingOpsStorage";
import { postBoardOpHttp } from "../../lib/scopeSocket";

export function persistMovedBoardNote(
  boardKey: string,
  board: Board,
  markId: string,
  nextStatus: WorkStatus,
  onSyncResult?: (ok: boolean, error?: string) => void,
) {
  const next = moveKanbanCard(board, markId, nextStatus);
  if (next === board) return false;
  const op = { type: "moveKanban" as const, id: markId, status: nextStatus, beforeId: null };
  const opId = crypto.randomUUID();
  localStorage.setItem(boardKey, JSON.stringify({ ...next, updatedAt: new Date().toISOString() }));
  appendPendingBoardOp(boardKey, opId, op);
  void postBoardOpHttp(boardKey, op, opId, board).then((res) => {
    if (res.ok && !res.deferred) {
      clearPendingBoardOp(boardKey, opId);
      try {
        localStorage.setItem(boardKey, JSON.stringify(res.board));
      } catch {
        /* Ignore storage errors. */
      }
      onSyncResult?.(true);
    } else if (!res.ok) {
      onSyncResult?.(false, res.error);
    }
  });
  return true;
}
