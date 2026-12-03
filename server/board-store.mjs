// Server-side Single Source of Truth (SSOT) board store with monotonic rev,
// opId/clientSeq idempotency, and durable atomic file persistence.
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { applyBoardOperation } from "./board-ops.mjs";
import { writeAtomic } from "./fs-utils.mjs";

export { applyBoardOperation };

const MAX_OP_LOG = 500;

function isMissingTargetNoop(board, op) {
  if (!op || typeof op !== "object") return false;
  if (op.type === "updateMark" || op.type === "moveMarkPart") {
    return !(board.marks ?? []).some((m) => m.id === op.id);
  }
  return false;
}

export function createBoardStore(options = {}) {
  const dir = options.boardsDir ? resolve(options.boardsDir) : null;
  const reconcileBoard =
    typeof options.reconcileBoard === "function" ? options.reconcileBoard : null;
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
    await writeAtomic(fileFor(key), snapshot, "utf8");
  }

  async function getOrSeed(profileId, boardKey, seedBoard) {
    const key = compositeKey(profileId, boardKey);
    return enqueueKey(key, async () => {
      const loaded = await loadRecord(profileId, boardKey);
      const existing = cache.get(key) ?? loaded;
      if (existing) {
        if (reconcileBoard) {
          const reconciled = await reconcileBoard(boardKey, existing.board);
          if (reconciled && reconciled !== existing.board) {
            const nextRec = { ...existing, rev: existing.rev + 1, board: reconciled };
            await writeRecordAtomically(key, nextRec);
            cache.set(key, nextRec);
            return nextRec;
          }
        }
        return existing;
      }
      if (!seedBoard || !Array.isArray(seedBoard.variants) || !Array.isArray(seedBoard.marks))
        return null;
      const initialBoard = reconcileBoard
        ? (await reconcileBoard(boardKey, seedBoard)) || seedBoard
        : seedBoard;
      const rec = {
        rev: 0,
        board: initialBoard,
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
        const initialBoard = reconcileBoard
          ? (await reconcileBoard(boardKey, seedBoard)) || seedBoard
          : seedBoard;
        rec = {
          rev: 0,
          board: initialBoard,
          appliedOpIds: [],
          clientSeqs: {},
          snapshotHistory: new Set(),
        };
        await writeRecordAtomically(key, rec);
        cache.set(key, rec);
      }

      // Always reconcile latest Graph JSON spec BEFORE applying edits (TLA+ GraphBoardMerge NoRewindOnSave).
      let specChanged = false;
      if (reconcileBoard) {
        const reconciled = await reconcileBoard(boardKey, rec.board);
        if (reconciled && reconciled !== rec.board) {
          rec = { ...rec, board: reconciled };
          specChanged = true;
        }
      }

      const clientId = typeof meta?.clientId === "string" && meta.clientId ? meta.clientId : "";
      const clientSeq =
        typeof meta?.clientSeq === "number" &&
        Number.isInteger(meta.clientSeq) &&
        meta.clientSeq > 0
          ? meta.clientSeq
          : 0;

      if (clientId && clientSeq > 0 && clientSeq <= (rec.clientSeqs[clientId] ?? 0)) {
        if (specChanged) {
          const syncedRec = { ...rec, rev: rec.rev + 1 };
          await writeRecordAtomically(key, syncedRec);
          cache.set(key, syncedRec);
          return { rev: syncedRec.rev, board: syncedRec.board, duplicate: true };
        }
        return { rev: rec.rev, board: rec.board, duplicate: true };
      }
      if (opId && rec.appliedOpIds.includes(opId)) {
        if (specChanged) {
          const syncedRec = { ...rec, rev: rec.rev + 1 };
          await writeRecordAtomically(key, syncedRec);
          cache.set(key, syncedRec);
          return { rev: syncedRec.rev, board: syncedRec.board, duplicate: true };
        }
        return { rev: rec.rev, board: rec.board, duplicate: true };
      }

      const nextBoard = applyBoardOperation(rec.board, op);
      const changed = specChanged || nextBoard !== rec.board;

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
