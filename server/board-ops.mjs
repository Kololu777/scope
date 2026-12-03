// Shared pure domain helpers and BoardOp reducer used by both the browser client
// (optimistic updates) and the Node server (SSOT persistence).
import { acceptsVerification } from "./verification.mjs";

export function statusOf(mark) {
  return mark.status ?? (mark.resolution ? "done" : "todo");
}

export function markContentFingerprint(mark) {
  return JSON.stringify([
    mark.body,
    mark.color,
    mark.start,
    mark.end,
    mark.extra ?? [],
    mark.target?.selector ?? null,
  ]);
}

export function nextMarkNumber(marks) {
  return Math.max(0, ...marks.map((note) => note.num ?? 0)) + 1;
}

export function renumberBodyMarkRefs(body, oldNum, newNum) {
  if (!body || oldNum === newNum) return body;
  const re = new RegExp(`(^|[^\\d#])(#?)${oldNum}(-\\d+)?(?=[^\\d-]|$)`, "g");
  return body.replace(re, (_m, lead, hash, suffix) => {
    // Only rewrite explicit `#N` or `N-k` part references so plain numbers in prose stay intact.
    if (!hash && !suffix) return `${lead}${oldNum}`;
    return `${lead}${hash}${newNum}${suffix ?? ""}`;
  });
}

export function isConnectorShape(shape) {
  return Boolean(
    shape && shape.kind === "arrow" && shape.fromPart !== undefined && shape.toPart !== undefined,
  );
}

/** Ray from box center toward `target`, intersecting the rectangle or ellipse boundary. */
export function rayBoxEdge(box, target) {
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

export function connectorEndpoints(a, b) {
  const bcx = (b.start.x + b.end.x) / 2;
  const bcy = (b.start.y + b.end.y) / 2;
  const start = rayBoxEdge(a, { x: bcx, y: bcy });
  const end = rayBoxEdge(b, start);
  return { start, end };
}

/** Recomputes start/end of every linked connector arrow so connectors follow moved/resized boxes. */
export function syncMarkConnectors(mark) {
  if (!Array.isArray(mark.extra) || !mark.extra.some(isConnectorShape)) return mark;
  const span = (part) => (part === 0 ? mark : mark.extra[part - 1]);
  return {
    ...mark,
    extra: mark.extra.map((s) => {
      if (!isConnectorShape(s)) return s;
      const from = span(s.fromPart);
      const to = span(s.toPart);
      if (!from || !to) return s;
      const { start, end } = connectorEndpoints(from, to);
      return { ...s, start, end };
    }),
  };
}

/** Removes extra[extraIndex], drops connectors attached to it, and remaps remaining connector indices. */
export function removeMarkShape(mark, extraIndex) {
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

export function applyExtraDiff(mark, diff) {
  let working = { ...mark, extra: Array.isArray(mark.extra) ? [...mark.extra] : undefined };
  if (Array.isArray(diff.removedIds) && diff.removedIds.length && Array.isArray(working.extra)) {
    for (const rid of diff.removedIds) {
      const idx = working.extra?.findIndex((s) => s && s.id === rid) ?? -1;
      if (idx >= 0) {
        working = { ...working, extra: removeMarkShape(working, idx) };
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
  if (Array.isArray(diff.addedEntries) && diff.addedEntries.length) {
    const existingIds = new Set(extra.map((s) => s?.id).filter(Boolean));
    const ordered = [...diff.addedEntries]
      .filter((e) => e && e.shape)
      .sort((a, b) => (a.index ?? extra.length) - (b.index ?? extra.length));
    for (const entry of ordered) {
      const a = entry.shape;
      if (a.id && existingIds.has(a.id)) continue;
      const idx =
        typeof entry.index === "number" && entry.index >= 0 && entry.index <= extra.length
          ? entry.index
          : extra.length;
      extra.splice(idx, 0, a);
      if (a.id) existingIds.add(a.id);
    }
  } else if (Array.isArray(diff.added)) {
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

export function matchesFeedbackReceipt(mark, receipt, viewport) {
  if (mark.body !== receipt.expectedBody) return false;
  const target = receipt.match;
  if ("markId" in target) return mark.id === target.markId;
  // Older exported prompts contain rounded coordinates instead of a stable ID.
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

export function reconcileFeedbackCore(
  board,
  key,
  viewport,
  receipts = [],
  project,
  hasOtherMatchingWorkspace,
) {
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
    if (
      r.boardKey === undefined &&
      typeof hasOtherMatchingWorkspace === "function" &&
      hasOtherMatchingWorkspace(key, r, viewport)
    )
      continue;
    const mark = hits[0];
    // Keep an existing explanation, including a user's explicit decision to reopen it.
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

export function orderedFeedback(board) {
  const ranks = new Map((board.kanbanOrder ?? []).map((id, i) => [id, i]));
  return [...(board.marks ?? [])].sort(
    (a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
  );
}

export function moveKanbanCard(board, id, status, beforeId = null) {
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

export function applyAgentUpdatesCore(board, updates, stamp) {
  if (!Array.isArray(updates) || !updates.length) return board;
  let result = board;
  for (const update of updates) {
    if (!update?.id || !Array.isArray(update.markIds) || !update.markIds.length) continue;
    const appliedSet = new Set(result.appliedAgentUpdates ?? []);
    if (appliedSet.has(update.id)) continue;
    const ids = new Set(update.markIds);
    let touched = false;
    const newlyAppliedKeys = [];
    const nextMarks = (result.marks ?? []).map((mark) => {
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
        const resolution = { body, at: update.at || (stamp ? stamp() : new Date().toISOString()) };
        if (current === "done" && mark.resolution?.body === resolution.body) return mark;
        touched = true;
        return { ...mark, status: "done", resolution };
      }
      return mark;
    });
    const allPresent = update.markIds.every((mid) =>
      (result.marks ?? []).some((m) => m.id === mid),
    );
    const additions = allPresent ? [...newlyAppliedKeys, update.id] : newlyAppliedKeys;
    if (!additions.length && !touched) continue;
    const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), ...additions];
    result = touched
      ? {
          ...result,
          marks: nextMarks,
          appliedAgentUpdates,
          ...(stamp ? { updatedAt: stamp() } : {}),
        }
      : { ...result, appliedAgentUpdates };
  }
  return result;
}

export function reconcileGraphVariants(board, specVariants) {
  if (
    !board ||
    !Array.isArray(board.variants) ||
    !Array.isArray(specVariants) ||
    !specVariants.length
  ) {
    return board;
  }
  const specSignature = JSON.stringify(
    specVariants.map((v) => ({
      id: v.id,
      name: v.name,
      url: v.url,
      group: v.group ?? null,
      source: v.source ?? null,
      kind: v.kind ?? null,
      viewport: v.viewport ?? null,
      colorScheme: v.colorScheme ?? null,
    })),
  );
  // Only reconcile when the published Graph JSON spec itself changed; never clobber manual user edits
  // (e.g., renaming a candidate) when the underlying spec signature is unchanged.
  if (board.specSignature === specSignature) {
    return board;
  }
  const existingById = new Map(board.variants.map((v) => [v.id, v]));
  let changed = board.variants.length !== specVariants.length;
  const nextVariants = specVariants.map((specV, idx) => {
    const prev = existingById.get(specV.id);
    if (!prev) {
      changed = true;
      return specV;
    }
    const urlChanged = prev.url !== specV.url;
    const merged = {
      ...prev,
      id: specV.id,
      name: specV.name,
      url: specV.url,
    };
    if (specV.group !== undefined) merged.group = specV.group;
    else delete merged.group;
    if (specV.source !== undefined) merged.source = specV.source;
    else delete merged.source;
    if (specV.kind !== undefined) merged.kind = specV.kind;
    else delete merged.kind;
    if (specV.viewport !== undefined) merged.viewport = specV.viewport;
    else delete merged.viewport;
    if (specV.colorScheme !== undefined) merged.colorScheme = specV.colorScheme;
    else delete merged.colorScheme;
    if (urlChanged) {
      delete merged.snapshot;
      delete merged.deviceSnapshots;
    }
    if (
      board.variants[idx]?.id !== merged.id ||
      prev.name !== merged.name ||
      urlChanged ||
      prev.group !== merged.group ||
      prev.source !== merged.source ||
      prev.kind !== merged.kind ||
      prev.colorScheme !== merged.colorScheme ||
      prev.viewport?.width !== merged.viewport?.width ||
      prev.viewport?.height !== merged.viewport?.height
    ) {
      changed = true;
    }
    return merged;
  });
  const nextIds = new Set(nextVariants.map((v) => v.id));
  if (!changed) {
    return { ...board, specSignature };
  }
  return {
    ...board,
    specSignature,
    variants: nextVariants,
    preferred: board.preferred && nextIds.has(board.preferred) ? board.preferred : null,
  };
}

export function applyBoardOperation(board, op, options = {}) {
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
      const num = marks.some((note) => note.num === m.num) ? nextMarkNumber(marks) : m.num;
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
          const mergedExtra = applyExtraDiff(next, extraDiff);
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
      const num = marks.some((note) => note.num === m.num) ? nextMarkNumber(marks) : m.num;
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
    case "syncGraphSpec": {
      if (!Array.isArray(op.variants) || !op.variants.length) return board;
      const merged = reconcileGraphVariants(board, op.variants);
      return merged === board ? board : { ...merged, updatedAt: stamp() };
    }
    case "patchVariant": {
      if (!op.id || !op.patch || typeof op.patch !== "object") return board;
      const old = variants.find((c) => c.id === op.id);
      if (!old) return board;
      const nextVariant = { ...old, ...op.patch };
      if ("colorScheme" in op.patch && op.patch.colorScheme == null) {
        delete nextVariant.colorScheme;
      }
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
      return applyAgentUpdatesCore(board, op.updates, stamp);
    }
    case "applyReleasedFeedback": {
      if (!Array.isArray(op.receipts) || !op.receipts.length) return board;
      // Note: cross-workspace localStorage ambiguity (hasOtherMatchingWorkspace) is checked
      // client-side before sending this op; the server omits that callback.
      const reconciled = reconcileFeedbackCore(
        board,
        op.boardKey ?? "",
        op.viewport ?? { width: 1920, height: 1080 },
        op.receipts,
        op.project,
        options.hasOtherMatchingWorkspace,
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
