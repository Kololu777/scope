import {
  moveKanbanCard,
  statusOf,
  type Board,
  type Mark,
  type Point,
  type Variant,
  type WorkStatus,
} from "./model";
import type { AgentStatusUpdate } from "./agentBridge";

export type BoardOp =
  | { type: "addMark"; mark: Mark }
  | { type: "updateMark"; id: string; patch: Partial<Mark> }
  | { type: "deleteMark"; id: string }
  | { type: "restoreMark"; mark: Mark; index?: number }
  | { type: "moveKanban"; id: string; status: WorkStatus; beforeId?: string | null }
  | { type: "setPreferred"; preferred: string | null }
  | { type: "setViewport"; previewWidth?: number; previewHeight?: number }
  | { type: "setResponsiveDevices"; responsiveDevices?: string[] }
  | {
      type: "setCanvasPosition";
      id: string;
      at: Point;
      basePositions?: Record<string, Point>;
    }
  | { type: "setCanvasPositions"; positions: Record<string, Point> | null }
  | { type: "upsertVariant"; variant: Variant }
  | { type: "removeVariant"; id: string }
  | { type: "addVariants"; variants: Variant[]; canvasPositions?: Record<string, Point> }
  | { type: "setMarksSent"; ids: string[] }
  | { type: "applyAgentUpdates"; updates: AgentStatusUpdate[] }
  | { type: "replaceBoard"; board: Board };

export function applyBoardOp(board: Board, op: BoardOp): Board {
  const stamp = () => new Date().toISOString();
  switch (op.type) {
    case "addMark": {
      const m = op.mark;
      if (board.marks.some((note) => note.id === m.id)) return board;
      if (m.variant !== null && !board.variants.some((v) => v.id === m.variant)) return board;
      const num = board.marks.some((note) => note.num === m.num)
        ? Math.max(0, ...board.marks.map((note) => note.num)) + 1
        : m.num;
      return { ...board, marks: [...board.marks, { ...m, num }], updatedAt: stamp() };
    }
    case "updateMark": {
      if (!board.marks.some((m) => m.id === op.id)) return board;
      return {
        ...board,
        marks: board.marks.map((m) => (m.id === op.id ? { ...m, ...op.patch } : m)),
        updatedAt: stamp(),
      };
    }
    case "deleteMark": {
      if (!board.marks.some((m) => m.id === op.id)) return board;
      return {
        ...board,
        marks: board.marks.filter((m) => m.id !== op.id),
        updatedAt: stamp(),
      };
    }
    case "restoreMark": {
      const m = op.mark;
      if (board.marks.some((note) => note.id === m.id)) return board;
      if (m.variant !== null && !board.variants.some((v) => v.id === m.variant)) return board;
      const index =
        typeof op.index === "number" && op.index >= 0 && op.index <= board.marks.length
          ? op.index
          : board.marks.length;
      const next = [...board.marks];
      next.splice(index, 0, m);
      return { ...board, marks: next, updatedAt: stamp() };
    }
    case "moveKanban": {
      const next = moveKanbanCard(board, op.id, op.status, op.beforeId ?? null);
      return next === board ? board : { ...next, updatedAt: stamp() };
    }
    case "setPreferred":
      return board.preferred === op.preferred
        ? board
        : { ...board, preferred: op.preferred, updatedAt: stamp() };
    case "setViewport":
      return {
        ...board,
        previewWidth: op.previewWidth,
        previewHeight: op.previewHeight,
        updatedAt: stamp(),
      };
    case "setResponsiveDevices":
      return {
        ...board,
        responsiveDevices: op.responsiveDevices,
        updatedAt: stamp(),
      };
    case "setCanvasPosition":
      return {
        ...board,
        canvasPositions: {
          ...(board.canvasPositions ?? op.basePositions),
          [op.id]: op.at,
        },
        updatedAt: stamp(),
      };
    case "setCanvasPositions": {
      const next: Board = { ...board, updatedAt: stamp() };
      if (op.positions) next.canvasPositions = op.positions;
      else delete next.canvasPositions;
      return next;
    }
    case "upsertVariant": {
      const old = board.variants.find((candidate) => candidate.id === op.variant.id);
      return {
        ...board,
        variants: old
          ? board.variants.map((item) => (item.id === op.variant.id ? op.variant : item))
          : [...board.variants, op.variant],
        marks:
          old && old.url !== op.variant.url
            ? board.marks.filter((m) => m.variant !== op.variant.id)
            : board.marks,
        updatedAt: stamp(),
      };
    }
    case "removeVariant": {
      if (board.variants.length <= 1 || !board.variants.some((v) => v.id === op.id)) return board;
      return {
        ...board,
        variants: board.variants.filter((v) => v.id !== op.id),
        marks: board.marks.filter((m) => m.variant !== op.id),
        preferred: board.preferred === op.id ? null : board.preferred,
        updatedAt: stamp(),
      };
    }
    case "addVariants": {
      if (!op.variants.length) return board;
      const seen = new Set(board.variants.map((v) => v.id));
      const added = op.variants.filter((v) => !seen.has(v.id));
      if (!added.length) return board;
      return {
        ...board,
        variants: [...board.variants, ...added],
        canvasPositions: op.canvasPositions ?? board.canvasPositions,
        updatedAt: stamp(),
      };
    }
    case "setMarksSent": {
      if (!board.marks.some((m) => op.ids.includes(m.id) && statusOf(m) === "todo")) return board;
      return {
        ...board,
        marks: board.marks.map((m) =>
          op.ids.includes(m.id) && statusOf(m) === "todo" ? { ...m, status: "sent" } : m,
        ),
        updatedAt: stamp(),
      };
    }
    case "applyAgentUpdates": {
      let result = board;
      for (const update of op.updates) {
        if (
          !update?.id ||
          !Array.isArray(update.markIds) ||
          !update.markIds.length ||
          result.appliedAgentUpdates?.includes(update.id)
        )
          continue;
        const ids = new Set(update.markIds);
        let touched = false;
        const marks = result.marks.map((mark) => {
          if (!ids.has(mark.id)) return mark;
          const current = statusOf(mark);
          if (update.status === "doing") {
            if (current === "done" || current === "doing") return mark;
            touched = true;
            return { ...mark, status: "doing" as const };
          }
          if (update.status === "done") {
            const body = update.resolution?.trim() || mark.resolution?.body || "";
            const resolution = { body, at: update.at || stamp() };
            if (current === "done" && mark.resolution?.body === resolution.body) return mark;
            touched = true;
            return { ...mark, status: "done" as const, resolution };
          }
          return mark;
        });
        const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), update.id];
        result = touched
          ? { ...result, marks, appliedAgentUpdates, updatedAt: stamp() }
          : { ...result, appliedAgentUpdates };
      }
      return result;
    }
    case "replaceBoard":
      return { ...op.board, updatedAt: stamp() };
  }
}
