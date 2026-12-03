import { applyBoardOperation, statusOf } from "../../server/board-ops.mjs";
import type { Board, Mark, Measure, Point, Shape, Size, Variant, WorkStatus } from "./model";
import { hasOtherMatchingWorkspace, type FeedbackResolution } from "./releasedFeedback";
import type { AgentStatusUpdate } from "./agentBridge";

export type ExtraShapesDiff = {
  removedIds?: string[];
  updated?: Shape[];
  added?: Shape[];
  addedEntries?: { shape: Shape; index: number }[];
};

export type MarkPatch = Omit<Partial<Mark>, "target" | "extra"> & {
  target?: Measure | null;
  extra?: Shape[] | null;
  extraDiff?: ExtraShapesDiff;
};

export type BoardOp =
  | { type: "addMark"; mark: Mark }
  | { type: "updateMark"; id: string; patch: MarkPatch }
  | {
      type: "moveMarkPart";
      id: string;
      part: number | "all";
      shapeId?: string;
      start: Point;
      end: Point;
      extra?: Shape[];
      target?: Measure;
      clearTarget?: boolean;
      status?: WorkStatus;
    }
  | { type: "deleteMark"; id: string }
  | { type: "restoreMark"; mark: Mark; index?: number }
  | {
      type: "moveKanban";
      id: string;
      status: WorkStatus;
      beforeId?: string | null;
      restoreResolution?: { body: string; at: string } | null;
    }
  | { type: "setPreferred"; preferred: string | null }
  | { type: "setViewport"; previewWidth?: number; previewHeight?: number }
  | { type: "setResponsiveDevices"; responsiveDevices?: string[] }
  | {
      type: "setCanvasPosition";
      id: string;
      at: Point | null;
      basePositions?: Record<string, Point>;
    }
  | { type: "setCanvasPositions"; positions: Record<string, Point> | null }
  | {
      type: "patchVariant";
      id: string;
      patch: Partial<
        Pick<Variant, "name" | "url" | "viewport" | "snapshot" | "deviceSnapshots">
      > & { colorScheme?: Variant["colorScheme"] | null };
    }
  | { type: "syncGraphSpec"; variants: Variant[] }
  | {
      type: "upsertVariant";
      variant: Variant;
      updateOnly?: boolean;
      insertIndex?: number;
      restorePreferred?: boolean;
      restoreMarks?: Mark[];
    }
  | { type: "removeVariant"; id: string }
  | { type: "removeVariants"; ids: string[]; canvasPositions?: Record<string, Point> | null }
  | { type: "addVariants"; variants: Variant[]; canvasPositions?: Record<string, Point> }
  | {
      type: "setMarksSent";
      ids: string[];
      exportId?: string;
      exportSeq?: number;
      fingerprints?: Record<string, string>;
      sourceStatuses?: Record<string, WorkStatus>;
    }
  | { type: "applyAgentUpdates"; updates: AgentStatusUpdate[] }
  | {
      type: "applyReleasedFeedback";
      boardKey: string;
      viewport: Size;
      receipts: FeedbackResolution[];
      project?: string;
    }
  | { type: "replaceBoard"; board: Board };

export function applyBoardOp(board: Board, op: BoardOp): Board {
  return applyBoardOperation(board, op, { hasOtherMatchingWorkspace });
}

export function buildMarkPatch(
  m: Mark,
  old: Mark,
  baseline: Mark,
): { patch: MarkPatch; inverse: MarkPatch } | null {
  const extra = m.extra?.length ? m.extra : undefined;
  const baseExtra = baseline.extra?.length ? baseline.extra : undefined;
  const bodyChanged = m.body !== baseline.body;
  const colorChanged = m.color !== baseline.color;
  const startChanged = JSON.stringify(m.start) !== JSON.stringify(baseline.start);
  const endChanged = JSON.stringify(m.end) !== JSON.stringify(baseline.end);
  const extraChanged = JSON.stringify(extra ?? []) !== JSON.stringify(baseExtra ?? []);
  const targetChanged =
    JSON.stringify(m.target ?? null) !== JSON.stringify(baseline.target ?? null);
  if (
    !bodyChanged &&
    !colorChanged &&
    !startChanged &&
    !endChanged &&
    !extraChanged &&
    !targetChanged
  ) {
    return null;
  }
  const patch: MarkPatch = {};
  const inverse: MarkPatch = {};
  if (bodyChanged) {
    patch.body = m.body;
    inverse.body = old.body;
  }
  if (colorChanged) {
    patch.color = m.color;
    inverse.color = old.color;
  }
  if (startChanged) {
    patch.start = m.start;
    inverse.start = old.start;
  }
  if (endChanged) {
    patch.end = m.end;
    inverse.end = old.end;
  }
  if (extraChanged) {
    const baseList = baseExtra ?? [];
    const curList = extra ?? [];
    const allHaveIds = baseList.every((s) => !!s.id) && curList.every((s) => !!s.id);
    if (allHaveIds) {
      const baseById = new Map(baseList.map((s) => [s.id!, s]));
      const curById = new Map(curList.map((s) => [s.id!, s]));
      const oldExtra = old.extra ?? [];
      const oldById = new Map(oldExtra.filter((s) => s.id).map((s) => [s.id!, s]));
      const oldIdxById = new Map(oldExtra.map((s, idx) => [s.id ?? "", idx]));
      const removedIds = baseList.filter((s) => !curById.has(s.id!)).map((s) => s.id!);
      const added = curList.filter((s) => !baseById.has(s.id!));
      const updated = curList.filter(
        (s) => baseById.has(s.id!) && JSON.stringify(s) !== JSON.stringify(baseById.get(s.id!)),
      );
      patch.extraDiff = { removedIds, updated, added };
      const addedEntries = removedIds
        .map((rid) => {
          const shape = oldById.get(rid);
          const index = oldIdxById.get(rid);
          return shape && index !== undefined ? { shape, index } : null;
        })
        .filter((e): e is { shape: Shape; index: number } => e !== null);
      inverse.extraDiff = {
        removedIds: added.map((s) => s.id!),
        updated: updated.map((s) => oldById.get(s.id!)).filter((s): s is Shape => !!s),
        added: addedEntries.map((e) => e.shape),
        addedEntries,
      };
    } else {
      // Send explicit empty array so JSON serialization over WS clears the server's `extra`.
      patch.extra = extra ?? [];
      inverse.extra = old.extra ?? [];
    }
  }
  if (targetChanged) {
    patch.target = m.target ?? null;
    inverse.target = old.target ?? null;
  }
  if (statusOf(old) === "sent") {
    patch.status = "todo";
    inverse.status = old.status;
  }
  return { patch, inverse };
}
