import { createContext, use } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { deviceCatalog } from "../lib/responsive";
import { createBoardActionsSlice } from "./boardActionsSlice";
import { computeDerived } from "./derived";
import { createDiagnosticsSlice } from "./diagnosticsSlice";
import { createInspectSlice } from "./inspectSlice";
import type { BoardHistoryBridge, BoardInit, BoardRuntimeRefs, BoardStoreState } from "./types";
import { createUiSlice, type SliceSet } from "./uiSlice";

export type BoardStore = StoreApi<BoardStoreState>;

export const VIEW_STATE_BINDINGS: ReadonlyArray<{
  key: string;
  read: (s: BoardStoreState) => unknown;
  write: (s: BoardStoreState, value: unknown) => Partial<BoardStoreState>;
}> = [
  {
    key: "grid.scale",
    read: (s) => s.displayScale,
    write: (_s, v) => ({ displayScale: v as BoardStoreState["displayScale"] }),
  },
  {
    key: "feedbackView",
    read: (s) => s.feedbackView,
    write: (_s, v) => ({ feedbackView: v as BoardStoreState["feedbackView"] }),
  },
  { key: "candidate", read: (s) => s.selected, write: (_s, v) => ({ selected: v as string }) },
  { key: "mark", read: (s) => s.markId, write: (_s, v) => ({ markId: v as string | null }) },
  { key: "tool", read: (s) => s.tool, write: (_s, v) => ({ tool: v as BoardStoreState["tool"] }) },
  { key: "annotate", read: (s) => s.annotate, write: (_s, v) => ({ annotate: Boolean(v) }) },
  {
    key: "tab",
    read: (s) => s.tab,
    write: (_s, v) => ({ tab: v === "diagnostics" ? "diagnostics" : "notes" }),
  },
  { key: "view", read: (s) => s.view, write: (_s, v) => ({ view: v as BoardStoreState["view"] }) },
  {
    key: "canvas.responsive",
    read: (s) => s.responsiveCanvas,
    write: (_s, v) => ({ responsiveCanvas: Boolean(v) }),
  },
  {
    key: "canvas.flowLines",
    read: (s) => s.showFlowLines,
    write: (_s, v) => ({ showFlowLines: Boolean(v) }),
  },
  {
    key: "modal",
    read: (s) => s.modal,
    write: (_s, v) => ({ modal: v as BoardStoreState["modal"] }),
  },
  { key: "hand", read: (s) => s.hand, write: (_s, v) => ({ hand: Boolean(v) }) },
  { key: "inspector", read: (s) => s.inspector, write: (_s, v) => ({ inspector: Boolean(v) }) },
  { key: "color", read: (s) => s.color, write: (_s, v) => ({ color: v as string }) },
  {
    key: "measure",
    read: (s) => s.measure,
    write: (_s, v) => ({ measure: v as BoardStoreState["measure"] }),
  },
];

export function createBoardStore(
  init: BoardInit,
  initialHistory: BoardHistoryBridge,
  pendingView: Map<string, unknown> | undefined,
): BoardStore {
  const defaultDeviceId = deviceCatalog(init.baseConfig.responsive)[0].id;
  const refs: BoardRuntimeRefs = {
    frames: new Map(),
    responsiveFrames: new Map(),
    measureToken: 0,
  };

  return createStore<BoardStoreState>()((rawSet, get) => {
    const set: SliceSet = (partial) => {
      rawSet((prev) => {
        const patch = typeof partial === "function" ? partial(prev) : partial;
        if (!patch || Object.keys(patch).length === 0) return prev;
        const merged = { ...prev, ...patch };
        const derived = computeDerived(merged, prev);
        return { ...merged, ...derived };
      });
    };

    const ui = createUiSlice(
      set,
      get,
      init,
      initialHistory.rawBoard.variants,
      pendingView,
      defaultDeviceId,
    );
    const diagnostics = createDiagnosticsSlice(set, get);
    const inspect = createInspectSlice(set, get, pendingView);
    const boardActions = createBoardActionsSlice(set, get);

    const base = {
      ...init,
      ...initialHistory,
      ...ui,
      ...diagnostics,
      ...inspect,
      ...boardActions,
      refs,
      _syncHistory: (history: BoardHistoryBridge) => {
        set((prev) => {
          const changed = (Object.keys(history) as Array<keyof BoardHistoryBridge>).some(
            (k) => prev[k] !== history[k],
          );
          return changed ? history : {};
        });
      },
      _syncInit: (nextInit: BoardInit) => {
        set((prev) => {
          const changed = (Object.keys(nextInit) as Array<keyof BoardInit>).some(
            (k) => prev[k] !== nextInit[k],
          );
          return changed ? nextInit : {};
        });
      },
    };

    const derived = computeDerived(base);
    return { ...base, ...derived };
  });
}

export const BoardStoreContext = createContext<BoardStore | null>(null);

export function useBoardStoreApi(): BoardStore {
  const store = use(BoardStoreContext);
  if (!store) throw new Error("useBoardStoreApi must be used within BoardStoreProvider");
  return store;
}

export function useBoardStore<T>(selector: (state: BoardStoreState) => T): T {
  const store = useBoardStoreApi();
  return useStore(store, selector);
}
