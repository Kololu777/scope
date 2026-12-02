import { useCallback, useRef, useState } from "react";
import type { BoardOp } from "../lib/boardOps";
import {
  loadHistoryStacks,
  MAX_UNDO_HISTORY,
  saveHistoryStacks,
  type UndoEntry,
} from "../lib/pendingOpsStorage";

export function useUndoRedo(key: string, sendOp: (op: BoardOp) => void) {
  const [initialStacks] = useState(() => loadHistoryStacks(key));
  const [undoCount, setUndoCount] = useState(initialStacks.undo.length);
  const [redoCount, setRedoCount] = useState(initialStacks.redo.length);
  const undoStackRef = useRef<UndoEntry[]>(initialStacks.undo);
  const redoStackRef = useRef<UndoEntry[]>(initialStacks.redo);

  const push = useCallback(
    (redoOp: BoardOp, undoOp: BoardOp) => {
      undoStackRef.current = [
        ...undoStackRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
        { undoOp, redoOp },
      ];
      redoStackRef.current = [];
      saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
      setUndoCount(undoStackRef.current.length);
      setRedoCount(0);
    },
    [key],
  );

  const patchLastRedoOp = useCallback(
    (updater: (redoOp: BoardOp) => BoardOp | null) => {
      const last = undoStackRef.current.at(-1);
      if (!last) return;
      const nextRedo = updater(last.redoOp);
      if (!nextRedo || nextRedo === last.redoOp) return;
      undoStackRef.current = [...undoStackRef.current.slice(0, -1), { ...last, redoOp: nextRedo }];
      saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    },
    [key],
  );

  const undo = useCallback(() => {
    const entry = undoStackRef.current.at(-1);
    if (!entry) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [entry, ...redoStackRef.current].slice(0, MAX_UNDO_HISTORY);
    saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    sendOp(entry.undoOp);
  }, [key, sendOp]);

  const redo = useCallback(() => {
    const entry = redoStackRef.current[0];
    if (!entry) return;
    redoStackRef.current = redoStackRef.current.slice(1);
    undoStackRef.current = [...undoStackRef.current, entry].slice(-MAX_UNDO_HISTORY);
    saveHistoryStacks(key, undoStackRef.current, redoStackRef.current);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    sendOp(entry.redoOp);
  }, [key, sendOp]);

  return {
    push,
    patchLastRedoOp,
    undo,
    redo,
    canUndo: undoCount > 0,
    canRedo: redoCount > 0,
  };
}
