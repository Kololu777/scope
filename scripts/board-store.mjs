// Server-side Single Source of Truth (SSOT) board store with monotonic rev,
// opId idempotency, and atomic file persistence.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const MAX_OP_LOG = 500;

function statusOf(mark) {
  return mark.status ?? (mark.resolution ? "done" : "todo");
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
      return { ...board, marks: [...marks, { ...m, num }], updatedAt: stamp() };
    }
    case "updateMark": {
      const { id, patch } = op;
      if (!id || !patch || !marks.some((m) => m.id === id)) return board;
      return {
        ...board,
        marks: marks.map((m) => (m.id === id ? { ...m, ...patch } : m)),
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
      const index =
        typeof op.index === "number" && op.index >= 0 && op.index <= marks.length
          ? op.index
          : marks.length;
      const next = [...marks];
      next.splice(index, 0, m);
      return { ...board, marks: next, updatedAt: stamp() };
    }
    case "moveKanban": {
      const next = moveKanbanCard(board, op.id, op.status, op.beforeId ?? null);
      return next === board ? board : { ...next, updatedAt: stamp() };
    }
    case "setPreferred": {
      const preferred = typeof op.preferred === "string" ? op.preferred : null;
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
      if (!op.id || !op.at) return board;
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
    case "upsertVariant": {
      const v = op.variant;
      if (!v || typeof v.id !== "string") return board;
      const old = variants.find((c) => c.id === v.id);
      return {
        ...board,
        variants: old ? variants.map((item) => (item.id === v.id ? v : item)) : [...variants, v],
        marks: old && old.url !== v.url ? marks.filter((m) => m.variant !== v.id) : marks,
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
      if (!ids.length || !marks.some((m) => ids.includes(m.id) && statusOf(m) === "todo"))
        return board;
      return {
        ...board,
        marks: marks.map((m) =>
          ids.includes(m.id) && statusOf(m) === "todo" ? { ...m, status: "sent" } : m,
        ),
        updatedAt: stamp(),
      };
    }
    case "applyAgentUpdates": {
      const updates = Array.isArray(op.updates) ? op.updates : [];
      if (!updates.length) return board;
      let result = board;
      for (const update of updates) {
        if (
          !update?.id ||
          !Array.isArray(update.markIds) ||
          !update.markIds.length ||
          result.appliedAgentUpdates?.includes(update.id)
        )
          continue;
        const ids = new Set(update.markIds);
        let touched = false;
        const nextMarks = result.marks.map((mark) => {
          if (!ids.has(mark.id)) return mark;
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
        const appliedAgentUpdates = [...(result.appliedAgentUpdates ?? []), update.id];
        result = touched
          ? { ...result, marks: nextMarks, appliedAgentUpdates, updatedAt: stamp() }
          : { ...result, appliedAgentUpdates };
      }
      return result;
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

export function createBoardStore(options = {}) {
  const dir = options.boardsDir ? resolve(options.boardsDir) : null;
  /** @type {Map<string, { rev: number, board: any, appliedOpIds: string[] }>} */
  const cache = new Map();
  /** @type {Map<string, Promise<void>>} */
  const writeQueues = new Map();

  function compositeKey(profileId, boardKey) {
    return `${profileId || "default"}::${boardKey}`;
  }

  function fileFor(key) {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return join(dir, `${hash}.json`);
  }

  async function loadRecord(profileId, boardKey) {
    const key = compositeKey(profileId, boardKey);
    if (cache.has(key)) return cache.get(key);
    if (dir) {
      try {
        const parsed = JSON.parse(await readFile(fileFor(key), "utf8"));
        if (parsed && typeof parsed.rev === "number" && parsed.board) {
          const rec = {
            rev: parsed.rev,
            board: parsed.board,
            appliedOpIds: Array.isArray(parsed.appliedOpIds) ? parsed.appliedOpIds : [],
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

  function persistRecord(key, rec) {
    if (!dir) return;
    const snapshot = JSON.stringify({
      rev: rec.rev,
      board: rec.board,
      appliedOpIds: rec.appliedOpIds,
    });
    const prev = writeQueues.get(key) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        await mkdir(dir, { recursive: true });
        const target = fileFor(key);
        const temp = `${target}.${randomUUID()}.tmp`;
        await writeFile(temp, snapshot, "utf8");
        await rename(temp, target);
      })
      .catch(() => {});
    writeQueues.set(key, next);
  }

  async function getOrSeed(profileId, boardKey, seedBoard) {
    const existing = await loadRecord(profileId, boardKey);
    if (existing) return existing;
    if (!seedBoard || !Array.isArray(seedBoard.variants) || !Array.isArray(seedBoard.marks))
      return null;
    const key = compositeKey(profileId, boardKey);
    const rec = { rev: 0, board: seedBoard, appliedOpIds: [] };
    cache.set(key, rec);
    persistRecord(key, rec);
    return rec;
  }

  async function applyOp(profileId, boardKey, opId, op, seedBoard) {
    const key = compositeKey(profileId, boardKey);
    let rec = await loadRecord(profileId, boardKey);
    if (!rec) {
      if (!seedBoard) return null;
      rec = { rev: 0, board: seedBoard, appliedOpIds: [] };
      cache.set(key, rec);
    }
    if (opId && rec.appliedOpIds.includes(opId)) {
      return { rev: rec.rev, board: rec.board, duplicate: true };
    }
    const nextBoard = applyBoardOperation(rec.board, op);
    const changed = nextBoard !== rec.board;
    if (changed) {
      rec.board = nextBoard;
      rec.rev += 1;
    }
    if (opId) {
      rec.appliedOpIds.push(opId);
      if (rec.appliedOpIds.length > MAX_OP_LOG) {
        rec.appliedOpIds = rec.appliedOpIds.slice(-MAX_OP_LOG);
      }
    }
    if (changed || opId) persistRecord(key, rec);
    return { rev: rec.rev, board: rec.board, duplicate: false };
  }

  return { getOrSeed, applyOp, loadRecord };
}
