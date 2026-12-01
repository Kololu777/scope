import {
  markContentFingerprint,
  moveKanbanCard,
  removeMarkShape,
  renumberBodyMarkRefs,
  statusOf,
  syncMarkConnectors,
  type Board,
  type Mark,
  type Measure,
  type Point,
  type Shape,
  type Size,
  type Variant,
  type WorkStatus,
} from "./model";
import { reconcileFeedback, type FeedbackResolution } from "./releasedFeedback";
import type { AgentStatusUpdate } from "./agentBridge";
import { acceptsVerification } from "../../server/verification.mjs";

export type ExtraShapesDiff = {
  removedIds?: string[];
  updated?: Shape[];
  added?: Shape[];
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
        Pick<Variant, "name" | "url" | "colorScheme" | "viewport" | "snapshot" | "deviceSnapshots">
      >;
    }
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

function applyExtraDiff(mark: Mark, diff: ExtraShapesDiff): Shape[] | undefined {
  let working: Mark = { ...mark, extra: mark.extra ? [...mark.extra] : undefined };
  if (diff.removedIds?.length && working.extra?.length) {
    for (const rid of diff.removedIds) {
      const idx = working.extra?.findIndex((s) => s.id === rid) ?? -1;
      if (idx >= 0) {
        working = { ...working, extra: removeMarkShape(working, idx) };
      }
    }
  }
  const extra = working.extra ? [...working.extra] : [];
  if (diff.updated?.length) {
    for (const u of diff.updated) {
      if (!u.id) continue;
      const idx = extra.findIndex((s) => s.id === u.id);
      if (idx >= 0) extra[idx] = u;
    }
  }
  if (diff.added?.length) {
    const existingIds = new Set(extra.map((s) => s.id).filter(Boolean));
    for (const a of diff.added) {
      if (a.id && existingIds.has(a.id)) continue;
      extra.push(a);
      if (a.id) existingIds.add(a.id);
    }
  }
  if (!extra.length) return undefined;
  return syncMarkConnectors({ ...working, extra }).extra;
}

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
      const body = num !== m.num ? renumberBodyMarkRefs(m.body, m.num, num) : m.body;
      return { ...board, marks: [...board.marks, { ...m, num, body }], updatedAt: stamp() };
    }
    case "updateMark": {
      const mark = board.marks.find((m) => m.id === op.id);
      if (!mark || (op.patch.verification && !acceptsVerification(mark, op.patch.verification)))
        return board;
      const applyPatch = (m: Mark): Mark => {
        const { extraDiff, ...restPatch } = op.patch;
        const next: Mark = { ...m, ...(restPatch as Partial<Mark>) };
        if (extraDiff) {
          const mergedExtra = applyExtraDiff(next, extraDiff);
          if (mergedExtra?.length) next.extra = mergedExtra;
          else delete next.extra;
        } else if ("extra" in op.patch && (!op.patch.extra || op.patch.extra.length === 0)) {
          delete next.extra;
        }
        if ("target" in op.patch && !op.patch.target) {
          delete next.target;
        }
        return next;
      };
      return {
        ...board,
        marks: board.marks.map((m) => (m.id === op.id ? applyPatch(m) : m)),
        updatedAt: stamp(),
      };
    }
    case "moveMarkPart": {
      const mark = board.marks.find((m) => m.id === op.id);
      if (!mark) return board;
      let merged: Mark;
      if (op.part === "all") {
        merged = {
          ...mark,
          start: op.start,
          end: op.end,
          ...(op.extra !== undefined ? { extra: op.extra } : {}),
        };
      } else if (op.part === 0) {
        merged = { ...mark, start: op.start, end: op.end };
      } else {
        const idx = op.part - 1;
        const movedShape = op.shapeId
          ? (op.extra?.find((s) => s.id === op.shapeId) ?? op.extra?.[idx])
          : op.extra?.[idx];
        if (!movedShape || !mark.extra?.length) return board;
        let targetIdx = -1;
        if (op.shapeId) {
          targetIdx = mark.extra.findIndex((s) => s.id === op.shapeId);
          if (targetIdx < 0) return board;
        } else {
          if (idx < 0 || idx >= mark.extra.length) return board;
          if (mark.extra[idx].kind !== movedShape.kind) return board;
          targetIdx = idx;
        }
        const nextExtra = mark.extra.map((s, i) => (i === targetIdx ? movedShape : s));
        merged = { ...mark, extra: nextExtra };
      }
      const synced = syncMarkConnectors(merged);
      const nextMark: Mark = {
        ...synced,
        ...(op.clearTarget ? { target: undefined } : "target" in op ? { target: op.target } : {}),
        ...(op.status !== undefined ? { status: op.status } : {}),
      };
      return {
        ...board,
        marks: board.marks.map((m) => (m.id === op.id ? nextMark : m)),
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
      const num = board.marks.some((note) => note.num === m.num)
        ? Math.max(0, ...board.marks.map((note) => note.num)) + 1
        : m.num;
      const body = num !== m.num ? renumberBodyMarkRefs(m.body, m.num, num) : m.body;
      const index =
        typeof op.index === "number" && op.index >= 0 && op.index <= board.marks.length
          ? op.index
          : board.marks.length;
      const next = [...board.marks];
      next.splice(index, 0, { ...m, num, body });
      return { ...board, marks: next, updatedAt: stamp() };
    }
    case "moveKanban": {
      let next = moveKanbanCard(board, op.id, op.status, op.beforeId ?? null);
      if ("restoreResolution" in op) {
        const marks = next.marks.map((m) => {
          if (m.id !== op.id) return m;
          const updated: Mark = { ...m };
          if (op.restoreResolution) updated.resolution = op.restoreResolution;
          else delete updated.resolution;
          return updated;
        });
        next = { ...next, marks };
      }
      return next === board ? board : { ...next, updatedAt: stamp() };
    }
    case "setPreferred": {
      if (op.preferred !== null && !board.variants.some((v) => v.id === op.preferred)) return board;
      return board.preferred === op.preferred
        ? board
        : { ...board, preferred: op.preferred, updatedAt: stamp() };
    }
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
    case "setCanvasPosition": {
      if (op.at === null) {
        if (!board.canvasPositions || !(op.id in board.canvasPositions)) return board;
        const nextPositions = { ...board.canvasPositions };
        delete nextPositions[op.id];
        const next: Board = { ...board, updatedAt: stamp() };
        if (Object.keys(nextPositions).length) next.canvasPositions = nextPositions;
        else delete next.canvasPositions;
        return next;
      }
      return {
        ...board,
        canvasPositions: {
          ...(board.canvasPositions ?? op.basePositions),
          [op.id]: op.at,
        },
        updatedAt: stamp(),
      };
    }
    case "setCanvasPositions": {
      const next: Board = { ...board, updatedAt: stamp() };
      if (op.positions) next.canvasPositions = op.positions;
      else delete next.canvasPositions;
      return next;
    }
    case "patchVariant": {
      const old = board.variants.find((candidate) => candidate.id === op.id);
      if (!old) return board;
      const nextVariant: Variant = { ...old, ...op.patch };
      const nextMarks =
        "url" in op.patch && op.patch.url !== undefined && old.url !== op.patch.url
          ? board.marks.filter((m) => m.variant !== op.id)
          : board.marks;
      return {
        ...board,
        variants: board.variants.map((item) => (item.id === op.id ? nextVariant : item)),
        marks: nextMarks,
        updatedAt: stamp(),
      };
    }
    case "upsertVariant": {
      const old = board.variants.find((candidate) => candidate.id === op.variant.id);
      if (op.updateOnly && !old) return board;
      let nextMarks =
        old && old.url !== op.variant.url
          ? board.marks.filter((m) => m.variant !== op.variant.id)
          : board.marks;
      if (op.restoreMarks?.length) {
        const existingIds = new Set(nextMarks.map((m) => m.id));
        const usedNums = new Set(nextMarks.map((m) => m.num));
        let maxNum = Math.max(0, ...nextMarks.map((m) => m.num));
        const restored = op.restoreMarks
          .filter((m) => !existingIds.has(m.id))
          .map((m) => {
            if (!usedNums.has(m.num)) {
              usedNums.add(m.num);
              maxNum = Math.max(maxNum, m.num);
              return m;
            }
            const nextNum = ++maxNum;
            usedNums.add(nextNum);
            return { ...m, num: nextNum, body: renumberBodyMarkRefs(m.body, m.num, nextNum) };
          });
        if (restored.length) nextMarks = [...nextMarks, ...restored];
      }
      let nextVariants: Variant[];
      if (old) {
        nextVariants = board.variants.map((item) =>
          item.id === op.variant.id ? op.variant : item,
        );
      } else if (
        typeof op.insertIndex === "number" &&
        op.insertIndex >= 0 &&
        op.insertIndex <= board.variants.length
      ) {
        nextVariants = [...board.variants];
        nextVariants.splice(op.insertIndex, 0, op.variant);
      } else {
        nextVariants = [...board.variants, op.variant];
      }
      const preferred =
        !old && op.restorePreferred && board.preferred === null ? op.variant.id : board.preferred;
      return {
        ...board,
        variants: nextVariants,
        marks: nextMarks,
        preferred,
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
    case "removeVariants": {
      const removeSet = new Set(op.ids);
      const kept = board.variants.filter((v) => !removeSet.has(v.id));
      if (!kept.length || kept.length === board.variants.length) return board;
      const next: Board = {
        ...board,
        variants: kept,
        marks: board.marks.filter((m) => m.variant === null || !removeSet.has(m.variant)),
        preferred: board.preferred && removeSet.has(board.preferred) ? null : board.preferred,
        updatedAt: stamp(),
      };
      if (op.canvasPositions === null) delete next.canvasPositions;
      else if (op.canvasPositions) next.canvasPositions = op.canvasPositions;
      return next;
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
      const matchesFp = (m: Mark) => {
        if (!op.fingerprints || !(m.id in op.fingerprints)) return true;
        return markContentFingerprint(m) === op.fingerprints[m.id];
      };
      const canAdvanceStatus = (m: Mark) => {
        if (statusOf(m) !== "todo") return false;
        if (op.sourceStatuses && m.id in op.sourceStatuses && op.sourceStatuses[m.id] !== "todo") {
          return false;
        }
        return true;
      };
      const canUpdateExport = (m: Mark) => {
        if (!op.exportId || m.lastExportId === op.exportId) return false;
        if (
          typeof op.exportSeq === "number" &&
          typeof m.lastExportSeq === "number" &&
          op.exportSeq < m.lastExportSeq
        ) {
          return false;
        }
        return true;
      };
      const needsUpdate = board.marks.some(
        (m) => op.ids.includes(m.id) && matchesFp(m) && (canAdvanceStatus(m) || canUpdateExport(m)),
      );
      if (!needsUpdate) return board;
      return {
        ...board,
        marks: board.marks.map((m) => {
          if (!op.ids.includes(m.id) || !matchesFp(m)) return m;
          const adv = canAdvanceStatus(m);
          const updExp = canUpdateExport(m);
          if (!adv && !updExp) return m;
          return {
            ...m,
            status: adv ? "sent" : m.status,
            lastExportId: updExp ? op.exportId : m.lastExportId,
            lastExportSeq:
              updExp && typeof op.exportSeq === "number" ? op.exportSeq : m.lastExportSeq,
            verification:
              updExp && op.exportId !== m.verification?.exportId ? undefined : m.verification,
          };
        }),
        updatedAt: stamp(),
      };
    }
    case "applyAgentUpdates": {
      let result = board;
      for (const update of op.updates) {
        if (!update?.id || !Array.isArray(update.markIds) || !update.markIds.length) continue;
        const appliedSet = new Set(result.appliedAgentUpdates ?? []);
        if (appliedSet.has(update.id)) continue;
        const ids = new Set(update.markIds);
        let touched = false;
        const newlyAppliedKeys: string[] = [];
        const marks = result.marks.map((mark) => {
          if (!ids.has(mark.id)) return mark;
          const perMarkKey = `${update.id}::${mark.id}`;
          if (appliedSet.has(perMarkKey)) return mark;
          if (update.exportId && mark.lastExportId && mark.lastExportId !== update.exportId) {
            newlyAppliedKeys.push(perMarkKey);
            return mark;
          }
          newlyAppliedKeys.push(perMarkKey);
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
        const allPresent = update.markIds.every((mid) => result.marks.some((m) => m.id === mid));
        const additions = allPresent ? [...newlyAppliedKeys, update.id] : newlyAppliedKeys;
        if (!additions.length && !touched) continue;
        const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), ...additions];
        result = touched
          ? { ...result, marks, appliedAgentUpdates, updatedAt: stamp() }
          : { ...result, appliedAgentUpdates };
      }
      return result;
    }
    case "applyReleasedFeedback": {
      const reconciled = reconcileFeedback(
        board,
        op.boardKey,
        op.viewport,
        op.receipts,
        op.project,
      );
      return reconciled === board ? board : { ...reconciled, updatedAt: stamp() };
    }
    case "replaceBoard":
      return { ...op.board, updatedAt: stamp() };
  }
}
