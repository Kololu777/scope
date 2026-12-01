// Server-side Single Source of Truth (SSOT) board store with monotonic rev,
// opId/clientSeq idempotency, and durable atomic file persistence.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { acceptsVerification } from "./verification.mjs";

const MAX_OP_LOG = 500;

function statusOf(mark) {
  return mark.status ?? (mark.resolution ? "done" : "todo");
}

function markContentFingerprint(mark) {
  return JSON.stringify([
    mark.body,
    mark.color,
    mark.start,
    mark.end,
    mark.extra ?? [],
    mark.target?.selector ?? null,
  ]);
}

function renumberBodyMarkRefs(body, oldNum, newNum) {
  if (!body || oldNum === newNum) return body;
  const re = new RegExp(`(^|[^\\d#])(#?)${oldNum}(-\\d+)?(?=[^\\d-]|$)`, "g");
  return body.replace(re, (_m, lead, hash, suffix) => {
    if (!hash && !suffix) return `${lead}${oldNum}`;
    return `${lead}${hash}${newNum}${suffix ?? ""}`;
  });
}

function isConnectorShape(shape) {
  return (
    shape && shape.kind === "arrow" && shape.fromPart !== undefined && shape.toPart !== undefined
  );
}

function rayBoxEdge(box, target) {
  const minX = Math.min(box.start.x, box.end.x);
  const maxX = Math.max(box.start.x, box.end.x);
  const minY = Math.min(box.start.y, box.end.y);
  const maxY = Math.max(box.start.y, box.end.y);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  const hw = Math.max(1e-6, (maxX - minX) / 2);
  const hh = Math.max(1e-6, (maxY - minY) / 2);
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: maxX, y: cy };
  const scale =
    box.kind === "ellipse"
      ? 1 / Math.hypot(dx / hw, dy / hh)
      : 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function syncMarkConnectors(mark) {
  if (!Array.isArray(mark.extra) || !mark.extra.some(isConnectorShape)) return mark;
  const span = (part) => (part === 0 ? mark : mark.extra[part - 1]);
  return {
    ...mark,
    extra: mark.extra.map((s) => {
      if (!isConnectorShape(s)) return s;
      const from = span(s.fromPart);
      const to = span(s.toPart);
      if (!from || !to) return s;
      const start = rayBoxEdge(from, {
        x: (to.start.x + to.end.x) / 2,
        y: (to.start.y + to.end.y) / 2,
      });
      const end = rayBoxEdge(to, start);
      return { ...s, start, end };
    }),
  };
}

function removeMarkShapeServer(mark, extraIndex) {
  const extra = mark.extra;
  if (!Array.isArray(extra) || extraIndex < 0 || extraIndex >= extra.length) return extra;
  const removedPart = extraIndex + 1;
  const kept = [];
  extra.forEach((shape, i) => {
    const part = i + 1;
    if (part === removedPart) return;
    if (isConnectorShape(shape) && (shape.fromPart === removedPart || shape.toPart === removedPart))
      return;
    kept.push({ shape, oldPart: part });
  });
  const partMap = new Map([[0, 0]]);
  kept.forEach((item, newIdx) => partMap.set(item.oldPart, newIdx + 1));
  const remapped = kept.map(({ shape }) =>
    isConnectorShape(shape)
      ? {
          ...shape,
          fromPart: partMap.get(shape.fromPart) ?? shape.fromPart,
          toPart: partMap.get(shape.toPart) ?? shape.toPart,
        }
      : shape,
  );
  return remapped.length ? syncMarkConnectors({ ...mark, extra: remapped }).extra : undefined;
}

function applyExtraDiffServer(mark, diff) {
  let working = { ...mark, extra: Array.isArray(mark.extra) ? [...mark.extra] : undefined };
  if (Array.isArray(diff.removedIds) && diff.removedIds.length && Array.isArray(working.extra)) {
    for (const rid of diff.removedIds) {
      const idx = working.extra?.findIndex((s) => s && s.id === rid) ?? -1;
      if (idx >= 0) {
        working = { ...working, extra: removeMarkShapeServer(working, idx) };
      }
    }
  }
  const extra = Array.isArray(working.extra) ? [...working.extra] : [];
  if (Array.isArray(diff.updated)) {
    for (const u of diff.updated) {
      if (!u?.id) continue;
      const idx = extra.findIndex((s) => s && s.id === u.id);
      if (idx >= 0) extra[idx] = u;
    }
  }
  if (Array.isArray(diff.added)) {
    const existingIds = new Set(extra.map((s) => s?.id).filter(Boolean));
    for (const a of diff.added) {
      if (!a) continue;
      if (a.id && existingIds.has(a.id)) continue;
      extra.push(a);
      if (a.id) existingIds.add(a.id);
    }
  }
  if (!extra.length) return undefined;
  return syncMarkConnectors({ ...working, extra }).extra;
}

function matchesFeedbackReceipt(mark, receipt, viewport) {
  if (mark.body !== receipt.expectedBody) return false;
  const target = receipt.match;
  if ("markId" in target) return mark.id === target.markId;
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
  return (
    Array.isArray(target.bounds) &&
    target.bounds.length === 4 &&
    bounds.every((v, i) => Math.round(v) === target.bounds[i])
  );
}

function reconcileFeedbackServer(board, key, viewport, receipts = [], project) {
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
    const hits = (result.marks ?? []).filter(
      (m) =>
        matchesFeedbackReceipt(m, r, viewport) &&
        (r.boardKey !== undefined || m.view?.href === r.workspace.href),
    );
    if (hits.length !== 1) continue;
    const mark = hits[0];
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

function orderedFeedback(board) {
  const ranks = new Map((board.kanbanOrder ?? []).map((id, i) => [id, i]));
  return [...(board.marks ?? [])].sort(
    (a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
  );
}

function moveKanbanCard(board, id, status, beforeId = null) {
  const mark = (board.marks ?? []).find((m) => m.id === id);
  if (!mark || beforeId === id) return board;
  const ordered = orderedFeedback(board);
  const column = ordered.filter((m) => statusOf(m) === status).map((m) => m.id);
  const next = column.filter((key) => key !== id);
  const index = beforeId === null ? -1 : next.indexOf(beforeId);
  next.splice(index < 0 ? next.length : index, 0, id);
  if (statusOf(mark) === status && column.every((key, i) => key === next[i])) return board;
  const rest = ordered.filter((m) => statusOf(m) !== status && m.id !== id);
  const resolution =
    status === "done" && statusOf(mark) !== "done"
      ? { body: mark.resolution?.body ?? "", at: new Date().toISOString() }
      : mark.resolution;
  return {
    ...board,
    kanbanOrder: [...rest.map((m) => m.id), ...next],
    marks: board.marks.map((m) => (m.id === id ? { ...m, status, resolution } : m)),
  };
}

export function applyBoardOperation(board, op) {
  if (!board || !op || typeof op !== "object") return board;
  const marks = Array.isArray(board.marks) ? board.marks : [];
  const variants = Array.isArray(board.variants) ? board.variants : [];
  const stamp = () => new Date().toISOString();

  switch (op.type) {
    case "addMark": {
      const m = op.mark;
      if (!m || typeof m.id !== "string") return board;
      if (marks.some((note) => note.id === m.id)) return board;
      if (m.variant !== null && !variants.some((v) => v.id === m.variant)) return board;
      const num = marks.some((note) => note.num === m.num)
        ? Math.max(0, ...marks.map((note) => note.num ?? 0)) + 1
        : m.num;
      const body = num !== m.num ? renumberBodyMarkRefs(m.body, m.num, num) : m.body;
      return { ...board, marks: [...marks, { ...m, num, body }], updatedAt: stamp() };
    }
    case "updateMark": {
      const { id, patch } = op;
      const mark = marks.find((m) => m.id === id);
      if (!mark || !patch || (patch.verification && !acceptsVerification(mark, patch.verification)))
        return board;
      const applyPatch = (m) => {
        const { extraDiff, ...restPatch } = patch;
        const next = { ...m, ...restPatch };
        if (extraDiff && typeof extraDiff === "object") {
          const mergedExtra = applyExtraDiffServer(next, extraDiff);
          if (mergedExtra?.length) next.extra = mergedExtra;
          else delete next.extra;
        } else if ("extra" in patch && (!Array.isArray(patch.extra) || patch.extra.length === 0)) {
          delete next.extra;
        }
        if ("target" in patch && !patch.target) {
          delete next.target;
        }
        return next;
      };
      return {
        ...board,
        marks: marks.map((m) => (m.id === id ? applyPatch(m) : m)),
        updatedAt: stamp(),
      };
    }
    case "moveMarkPart": {
      const { id, part } = op;
      const mark = marks.find((m) => m.id === id);
      if (!mark || !op.start || !op.end) return board;
      let merged;
      if (part === "all") {
        merged = {
          ...mark,
          start: op.start,
          end: op.end,
          ...(op.extra !== undefined ? { extra: op.extra } : {}),
        };
      } else if (part === 0) {
        merged = { ...mark, start: op.start, end: op.end };
      } else if (typeof part === "number" && part > 0) {
        const idx = part - 1;
        const movedShape = op.shapeId
          ? ((Array.isArray(op.extra)
              ? op.extra.find((s) => s && s.id === op.shapeId)
              : undefined) ?? (Array.isArray(op.extra) ? op.extra[idx] : undefined))
          : Array.isArray(op.extra)
            ? op.extra[idx]
            : undefined;
        if (!movedShape || !Array.isArray(mark.extra) || !mark.extra.length) return board;
        let targetIdx = -1;
        if (op.shapeId) {
          targetIdx = mark.extra.findIndex((s) => s && s.id === op.shapeId);
          if (targetIdx < 0) return board;
        } else {
          if (idx < 0 || idx >= mark.extra.length) return board;
          if (mark.extra[idx]?.kind !== movedShape.kind) return board;
          targetIdx = idx;
        }
        const nextExtra = mark.extra.map((s, i) => (i === targetIdx ? movedShape : s));
        merged = { ...mark, extra: nextExtra };
      } else {
        return board;
      }
      const synced = syncMarkConnectors(merged);
      const nextMark = {
        ...synced,
        ...(op.clearTarget ? { target: undefined } : "target" in op ? { target: op.target } : {}),
        ...(op.status !== undefined ? { status: op.status } : {}),
      };
      return {
        ...board,
        marks: marks.map((m) => (m.id === id ? nextMark : m)),
        updatedAt: stamp(),
      };
    }
    case "deleteMark": {
      const { id } = op;
      if (!id || !marks.some((m) => m.id === id)) return board;
      return {
        ...board,
        marks: marks.filter((m) => m.id !== id),
        updatedAt: stamp(),
      };
    }
    case "restoreMark": {
      const m = op.mark;
      if (!m || typeof m.id !== "string") return board;
      if (marks.some((note) => note.id === m.id)) return board;
      if (m.variant !== null && !variants.some((v) => v.id === m.variant)) return board;
      const num = marks.some((note) => note.num === m.num)
        ? Math.max(0, ...marks.map((note) => note.num ?? 0)) + 1
        : m.num;
      const body = num !== m.num ? renumberBodyMarkRefs(m.body, m.num, num) : m.body;
      const index =
        typeof op.index === "number" && op.index >= 0 && op.index <= marks.length
          ? op.index
          : marks.length;
      const next = [...marks];
      next.splice(index, 0, { ...m, num, body });
      return { ...board, marks: next, updatedAt: stamp() };
    }
    case "moveKanban": {
      let next = moveKanbanCard(board, op.id, op.status, op.beforeId ?? null);
      if ("restoreResolution" in op) {
        const nextMarks = next.marks.map((m) => {
          if (m.id !== op.id) return m;
          const updated = { ...m };
          if (op.restoreResolution) updated.resolution = op.restoreResolution;
          else delete updated.resolution;
          return updated;
        });
        next = { ...next, marks: nextMarks };
      }
      return next === board ? board : { ...next, updatedAt: stamp() };
    }
    case "setPreferred": {
      const preferred = typeof op.preferred === "string" ? op.preferred : null;
      if (preferred !== null && !variants.some((v) => v.id === preferred)) return board;
      if (board.preferred === preferred) return board;
      return { ...board, preferred, updatedAt: stamp() };
    }
    case "setViewport": {
      return {
        ...board,
        previewWidth: op.previewWidth,
        previewHeight: op.previewHeight,
        updatedAt: stamp(),
      };
    }
    case "setResponsiveDevices": {
      return {
        ...board,
        responsiveDevices: op.responsiveDevices,
        updatedAt: stamp(),
      };
    }
    case "setCanvasPosition": {
      if (!op.id) return board;
      if (op.at === null) {
        if (!board.canvasPositions || !(op.id in board.canvasPositions)) return board;
        const nextPositions = { ...board.canvasPositions };
        delete nextPositions[op.id];
        const next = { ...board, updatedAt: stamp() };
        if (Object.keys(nextPositions).length) next.canvasPositions = nextPositions;
        else delete next.canvasPositions;
        return next;
      }
      if (!op.at) return board;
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
      const next = { ...board, updatedAt: stamp() };
      if (op.positions && typeof op.positions === "object") next.canvasPositions = op.positions;
      else delete next.canvasPositions;
      return next;
    }
    case "patchVariant": {
      if (!op.id || !op.patch || typeof op.patch !== "object") return board;
      const old = variants.find((c) => c.id === op.id);
      if (!old) return board;
      const nextVariant = { ...old, ...op.patch };
      const nextMarks =
        "url" in op.patch && op.patch.url !== undefined && old.url !== op.patch.url
          ? marks.filter((m) => m.variant !== op.id)
          : marks;
      return {
        ...board,
        variants: variants.map((item) => (item.id === op.id ? nextVariant : item)),
        marks: nextMarks,
        updatedAt: stamp(),
      };
    }
    case "upsertVariant": {
      const v = op.variant;
      if (!v || typeof v.id !== "string") return board;
      const old = variants.find((c) => c.id === v.id);
      if (op.updateOnly && !old) return board;
      let nextMarks = old && old.url !== v.url ? marks.filter((m) => m.variant !== v.id) : marks;
      if (Array.isArray(op.restoreMarks) && op.restoreMarks.length) {
        const existingIds = new Set(nextMarks.map((m) => m.id));
        const usedNums = new Set(nextMarks.map((m) => m.num));
        let maxNum = Math.max(0, ...nextMarks.map((m) => m.num ?? 0));
        const restored = op.restoreMarks
          .filter((m) => m && typeof m.id === "string" && !existingIds.has(m.id))
          .map((m) => {
            if (!usedNums.has(m.num)) {
              usedNums.add(m.num);
              maxNum = Math.max(maxNum, m.num ?? 0);
              return m;
            }
            const nextNum = ++maxNum;
            usedNums.add(nextNum);
            return { ...m, num: nextNum, body: renumberBodyMarkRefs(m.body, m.num, nextNum) };
          });
        if (restored.length) nextMarks = [...nextMarks, ...restored];
      }
      let nextVariants;
      if (old) {
        nextVariants = variants.map((item) => (item.id === v.id ? v : item));
      } else if (
        typeof op.insertIndex === "number" &&
        op.insertIndex >= 0 &&
        op.insertIndex <= variants.length
      ) {
        nextVariants = [...variants];
        nextVariants.splice(op.insertIndex, 0, v);
      } else {
        nextVariants = [...variants, v];
      }
      const preferred =
        !old && op.restorePreferred && board.preferred === null ? v.id : board.preferred;
      return {
        ...board,
        variants: nextVariants,
        marks: nextMarks,
        preferred,
        updatedAt: stamp(),
      };
    }
    case "removeVariant": {
      const { id } = op;
      if (!id || variants.length <= 1 || !variants.some((v) => v.id === id)) return board;
      return {
        ...board,
        variants: variants.filter((v) => v.id !== id),
        marks: marks.filter((m) => m.variant !== id),
        preferred: board.preferred === id ? null : board.preferred,
        updatedAt: stamp(),
      };
    }
    case "removeVariants": {
      const ids = Array.isArray(op.ids) ? op.ids : [];
      if (!ids.length) return board;
      const removeSet = new Set(ids);
      const kept = variants.filter((v) => !removeSet.has(v.id));
      if (!kept.length || kept.length === variants.length) return board;
      const next = {
        ...board,
        variants: kept,
        marks: marks.filter((m) => m.variant === null || !removeSet.has(m.variant)),
        preferred: board.preferred && removeSet.has(board.preferred) ? null : board.preferred,
        updatedAt: stamp(),
      };
      if (op.canvasPositions === null) delete next.canvasPositions;
      else if (op.canvasPositions) next.canvasPositions = op.canvasPositions;
      return next;
    }
    case "addVariants": {
      const items = Array.isArray(op.variants) ? op.variants : [];
      if (!items.length) return board;
      const seen = new Set(variants.map((v) => v.id));
      const added = items.filter((v) => v && typeof v.id === "string" && !seen.has(v.id));
      if (!added.length) return board;
      return {
        ...board,
        variants: [...variants, ...added],
        canvasPositions: op.canvasPositions ?? board.canvasPositions,
        updatedAt: stamp(),
      };
    }
    case "setMarksSent": {
      const ids = Array.isArray(op.ids) ? op.ids : [];
      const exportId = typeof op.exportId === "string" && op.exportId ? op.exportId : undefined;
      const exportSeq = typeof op.exportSeq === "number" ? op.exportSeq : undefined;
      const fps = op.fingerprints && typeof op.fingerprints === "object" ? op.fingerprints : null;
      const srcStatuses =
        op.sourceStatuses && typeof op.sourceStatuses === "object" ? op.sourceStatuses : null;
      const matchesFp = (m) => {
        if (!fps || !(m.id in fps)) return true;
        return markContentFingerprint(m) === fps[m.id];
      };
      const canAdvanceStatus = (m) => {
        if (statusOf(m) !== "todo") return false;
        if (srcStatuses && m.id in srcStatuses && srcStatuses[m.id] !== "todo") return false;
        return true;
      };
      const canUpdateExport = (m) => {
        if (!exportId || m.lastExportId === exportId) return false;
        if (
          typeof exportSeq === "number" &&
          typeof m.lastExportSeq === "number" &&
          exportSeq < m.lastExportSeq
        ) {
          return false;
        }
        return true;
      };
      const needsUpdate =
        ids.length > 0 &&
        marks.some(
          (m) => ids.includes(m.id) && matchesFp(m) && (canAdvanceStatus(m) || canUpdateExport(m)),
        );
      if (!needsUpdate) return board;
      return {
        ...board,
        marks: marks.map((m) => {
          if (!ids.includes(m.id) || !matchesFp(m)) return m;
          const adv = canAdvanceStatus(m);
          const updExp = canUpdateExport(m);
          if (!adv && !updExp) return m;
          return {
            ...m,
            status: adv ? "sent" : m.status,
            lastExportId: updExp ? exportId : m.lastExportId,
            lastExportSeq: updExp && typeof exportSeq === "number" ? exportSeq : m.lastExportSeq,
            verification:
              updExp && exportId !== m.verification?.exportId ? undefined : m.verification,
          };
        }),
        updatedAt: stamp(),
      };
    }
    case "applyAgentUpdates": {
      const updates = Array.isArray(op.updates) ? op.updates : [];
      if (!updates.length) return board;
      let result = board;
      for (const update of updates) {
        if (!update?.id || !Array.isArray(update.markIds) || !update.markIds.length) continue;
        const appliedSet = new Set(result.appliedAgentUpdates ?? []);
        if (appliedSet.has(update.id)) continue;
        const ids = new Set(update.markIds);
        let touched = false;
        const newlyAppliedKeys = [];
        const nextMarks = result.marks.map((mark) => {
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
            return { ...mark, status: "doing" };
          }
          if (update.status === "done") {
            const body = update.resolution?.trim() || mark.resolution?.body || "";
            const resolution = { body, at: update.at || stamp() };
            if (current === "done" && mark.resolution?.body === resolution.body) return mark;
            touched = true;
            return { ...mark, status: "done", resolution };
          }
          return mark;
        });
        const allPresent = update.markIds.every((mid) => result.marks.some((m) => m.id === mid));
        const additions = allPresent ? [...newlyAppliedKeys, update.id] : newlyAppliedKeys;
        if (!additions.length && !touched) continue;
        const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), ...additions];
        result = touched
          ? { ...result, marks: nextMarks, appliedAgentUpdates, updatedAt: stamp() }
          : { ...result, appliedAgentUpdates };
      }
      return result;
    }
    case "applyReleasedFeedback": {
      if (!Array.isArray(op.receipts) || !op.receipts.length) return board;
      const reconciled = reconcileFeedbackServer(
        board,
        op.boardKey ?? "",
        op.viewport ?? { width: 1920, height: 1080 },
        op.receipts,
        op.project,
      );
      return reconciled === board ? board : { ...reconciled, updatedAt: stamp() };
    }
    case "replaceBoard": {
      if (!op.board || !Array.isArray(op.board.variants) || !Array.isArray(op.board.marks))
        return board;
      return { ...op.board, updatedAt: stamp() };
    }
    default:
      return board;
  }
}

function isMissingTargetNoop(board, op) {
  if (!op || typeof op !== "object") return false;
  if (op.type === "updateMark" || op.type === "moveMarkPart") {
    return !(board.marks ?? []).some((m) => m.id === op.id);
  }
  return false;
}

export function createBoardStore(options = {}) {
  const dir = options.boardsDir ? resolve(options.boardsDir) : null;
  /** @type {Map<string, { rev: number, board: any, appliedOpIds: string[], clientSeqs: Record<string, number>, snapshotHistory: Set<string> }>} */
  const cache = new Map();
  const loading = new Map();
  /** @type {Map<string, Promise<unknown>>} */
  const opQueues = new Map();

  function compositeKey(profileId, boardKey) {
    return `${profileId || "default"}::${boardKey}`;
  }

  function fileFor(key) {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return join(dir, `${hash}.json`);
  }

  function enqueueKey(key, fn) {
    const prev = opQueues.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    opQueues.set(key, settled);
    return next;
  }

  async function loadRecord(profileId, boardKey) {
    const key = compositeKey(profileId, boardKey);
    if (cache.has(key)) return cache.get(key);
    if (!loading.has(key)) {
      loading.set(
        key,
        readRecord(key).finally(() => loading.delete(key)),
      );
    }
    return loading.get(key);
  }

  async function readRecord(key) {
    if (dir) {
      try {
        const parsed = JSON.parse(await readFile(fileFor(key), "utf8"));
        if (parsed && typeof parsed.rev === "number" && parsed.board) {
          const rec = {
            rev: parsed.rev,
            board: parsed.board,
            appliedOpIds: Array.isArray(parsed.appliedOpIds) ? parsed.appliedOpIds : [],
            clientSeqs:
              parsed.clientSeqs && typeof parsed.clientSeqs === "object"
                ? { ...parsed.clientSeqs }
                : {},
            snapshotHistory: new Set(parsed.snapshotHistory ?? []),
          };
          cache.set(key, rec);
          return rec;
        }
      } catch (err) {
        if (!err || err.code !== "ENOENT") {
          /* Corrupt or unreadable cache falls back to seed. */
        }
      }
    }
    return null;
  }

  async function writeRecordAtomically(key, rec) {
    if (!dir) return;
    const snapshot = JSON.stringify({
      rev: rec.rev,
      board: rec.board,
      appliedOpIds: rec.appliedOpIds,
      clientSeqs: rec.clientSeqs,
      snapshotHistory: [...rec.snapshotHistory],
    });
    await mkdir(dir, { recursive: true });
    const target = fileFor(key);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, snapshot, "utf8");
      await rename(temp, target);
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw err;
    }
  }

  async function getOrSeed(profileId, boardKey, seedBoard) {
    const key = compositeKey(profileId, boardKey);
    return enqueueKey(key, async () => {
      const loaded = await loadRecord(profileId, boardKey);
      const existing = cache.get(key) ?? loaded;
      if (existing) return existing;
      if (!seedBoard || !Array.isArray(seedBoard.variants) || !Array.isArray(seedBoard.marks))
        return null;
      const rec = {
        rev: 0,
        board: seedBoard,
        appliedOpIds: [],
        clientSeqs: {},
        snapshotHistory: new Set(),
      };
      await writeRecordAtomically(key, rec);
      cache.set(key, rec);
      return rec;
    });
  }

  async function applyOp(profileId, boardKey, opId, op, seedBoard, meta = {}) {
    const key = compositeKey(profileId, boardKey);
    return enqueueKey(key, async () => {
      let rec = cache.get(key) ?? (await loadRecord(profileId, boardKey));
      if (!rec) {
        if (!seedBoard || !Array.isArray(seedBoard.variants) || !Array.isArray(seedBoard.marks))
          return null;
        rec = {
          rev: 0,
          board: seedBoard,
          appliedOpIds: [],
          clientSeqs: {},
          snapshotHistory: new Set(),
        };
        await writeRecordAtomically(key, rec);
        cache.set(key, rec);
      }

      const clientId = typeof meta?.clientId === "string" && meta.clientId ? meta.clientId : "";
      const clientSeq =
        typeof meta?.clientSeq === "number" &&
        Number.isInteger(meta.clientSeq) &&
        meta.clientSeq > 0
          ? meta.clientSeq
          : 0;

      if (clientId && clientSeq > 0 && clientSeq <= (rec.clientSeqs[clientId] ?? 0)) {
        return { rev: rec.rev, board: rec.board, duplicate: true };
      }
      if (opId && rec.appliedOpIds.includes(opId)) {
        return { rev: rec.rev, board: rec.board, duplicate: true };
      }

      const nextBoard = applyBoardOperation(rec.board, op);
      const changed = nextBoard !== rec.board;

      // Do not permanently swallow an update/move whose target mark has not yet been created
      // (e.g. out-of-order HTTP fallback delivery before addMark).
      if (!changed && isMissingTargetNoop(rec.board, op)) {
        return { rev: rec.rev, board: rec.board, duplicate: false, deferred: true };
      }

      const nextSnapshotHistory = new Set(rec.snapshotHistory);
      if (changed && nextBoard.variants !== rec.board.variants) {
        for (const v of rec.board.variants) {
          if (v.snapshot?.id) nextSnapshotHistory.add(v.snapshot.id);
          if (v.deviceSnapshots && typeof v.deviceSnapshots === "object") {
            for (const snap of Object.values(v.deviceSnapshots)) {
              if (snap?.id) nextSnapshotHistory.add(snap.id);
            }
          }
        }
      }

      const nextAppliedOpIds = [...rec.appliedOpIds];
      if (opId) {
        nextAppliedOpIds.push(opId);
        if (nextAppliedOpIds.length > MAX_OP_LOG) {
          nextAppliedOpIds.splice(0, nextAppliedOpIds.length - MAX_OP_LOG);
        }
      }

      const nextClientSeqs = { ...rec.clientSeqs };
      if (clientId && clientSeq > (nextClientSeqs[clientId] ?? 0)) {
        nextClientSeqs[clientId] = clientSeq;
      }

      const nextRec = {
        rev: changed ? rec.rev + 1 : rec.rev,
        board: changed ? nextBoard : rec.board,
        appliedOpIds: nextAppliedOpIds,
        clientSeqs: nextClientSeqs,
        snapshotHistory: nextSnapshotHistory,
      };

      if (changed || opId || (clientId && clientSeq > 0)) {
        await writeRecordAtomically(key, nextRec);
      }
      cache.set(key, nextRec);
      return { rev: nextRec.rev, board: nextRec.board, duplicate: false };
    });
  }

  function referencedSnapshots() {
    const ids = new Set();
    for (const rec of cache.values()) {
      for (const id of rec.snapshotHistory) ids.add(id);
      for (const v of rec.board.variants) {
        if (v.snapshot?.id) ids.add(v.snapshot.id);
        if (v.deviceSnapshots && typeof v.deviceSnapshots === "object") {
          for (const snap of Object.values(v.deviceSnapshots)) {
            if (snap?.id) ids.add(snap.id);
          }
        }
      }
    }
    return ids;
  }

  return { loadRecord, getOrSeed, applyOp, referencedSnapshots };
}
