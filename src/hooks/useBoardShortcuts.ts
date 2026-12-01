import { useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import { isEditableEventTarget } from "../lib/inspect";
import { shapeKinds } from "../lib/model";
import type { Action, Config, Mark, Tool } from "../lib/model";
import type { Modal } from "../components/board/BoardModals";

export type UseBoardShortcutsOptions = {
  modal: Modal;
  setModal: Dispatch<SetStateAction<Modal>>;
  shortcuts: Config["shortcuts"];
  undo: () => void;
  redo: () => void;
  undoDraftGeometry: () => void;
  redoDraftGeometry: () => void;
  annotate: boolean;
  tab: "notes" | "diagnostics";
  selectedMark: Mark | undefined;
  deleteMark: (id: string) => void;
  setHand: Dispatch<SetStateAction<boolean>>;
  setInspectMode: Dispatch<SetStateAction<boolean>>;
  setTool: Dispatch<SetStateAction<Tool>>;
  setMarkId: Dispatch<SetStateAction<string | null>>;
  toggleAnnotate: () => void;
  toggleInspectMode: () => void;
  choose: (tool: Tool) => void;
};

export function useBoardShortcuts({
  modal,
  setModal,
  shortcuts,
  undo,
  redo,
  undoDraftGeometry,
  redoDraftGeometry,
  annotate,
  tab,
  selectedMark,
  deleteMark,
  setHand,
  setInspectMode,
  setTool,
  setMarkId,
  toggleAnnotate,
  toggleInspectMode,
  choose,
}: UseBoardShortcutsOptions) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const inInput = isEditableEventTarget(e);
      if (modal?.type === "mark") {
        if (e.isComposing || e.repeat || inInput) return;
        const k = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && k === "z") {
          if (e.shiftKey) {
            if (modal.geometryFuture?.length) {
              e.preventDefault();
              redoDraftGeometry();
            }
          } else if (modal.geometryHistory?.length) {
            e.preventDefault();
            undoDraftGeometry();
          }
          return;
        }
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const shapeAction = shapeKinds.find((a) => shortcuts[a] && shortcuts[a] === k);
        if (shapeAction) {
          e.preventDefault();
          setHand(false);
          setModal((old) => (old?.type === "mark" ? { ...old, adding: shapeAction } : old));
        }
        return;
      }
      if (modal || e.isComposing || e.repeat || inInput) return;
      const k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        }
        return;
      }
      if (e.altKey) return;
      if ((k === "delete" || k === "backspace") && annotate && tab === "notes" && selectedMark) {
        e.preventDefault();
        deleteMark(selectedMark.id);
        return;
      }
      if (k === "?") {
        e.preventDefault();
        setModal({ type: "keys" });
        return;
      }
      if (k === "escape") {
        setHand(false);
        setInspectMode(false);
        setTool("select");
        setMarkId(null);
        return;
      }
      const action = (Object.keys(shortcuts) as Action[]).find(
        (a) => shortcuts[a] && shortcuts[a] === k,
      );
      if (!action) return;
      e.preventDefault();
      if (action === "toggle") toggleAnnotate();
      else if (action === "inspect") toggleInspectMode();
      else choose(action);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    modal,
    setModal,
    shortcuts,
    redo,
    undo,
    undoDraftGeometry,
    redoDraftGeometry,
    selectedMark,
    annotate,
    tab,
    deleteMark,
    setHand,
    setInspectMode,
    setTool,
    setMarkId,
    toggleAnnotate,
    toggleInspectMode,
    choose,
  ]);
}
