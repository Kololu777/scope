import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createBoardStore, applyBoardOperation } from "../server/board-store.mjs";
import { applyBoardOp } from "../src/lib/boardOps";
import { createPlaywrightWorker } from "../server/pw-worker.mjs";
import { verificationDiffLabel, verificationSurface } from "../server/verification.mjs";
import config from "../vite.config";

test("cold reads, concurrent first writes and retries share a single board revision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scope-board-init-"));
  try {
    const seed = { variants: [{ id: "a" }], marks: [] };
    const store = createBoardStore({ boardsDir: dir });
    const add = (db, id) =>
      db.applyOp(
        "profile",
        "board",
        id,
        { type: "addMark", mark: { id, num: 1, variant: "a" } },
        seed,
      );
    const result = await Promise.all([
      add(store, "one"),
      add(store, "two"),
      add(store, "one"),
      store.getOrSeed("profile", "board", seed),
    ]);
    expect(result[2].duplicate).toBe(true);
    const persistedRev = async () => {
      const restored = createBoardStore({ boardsDir: dir });
      return (await restored.loadRecord("profile", "board"))?.rev;
    };
    await expect.poll(persistedRev).toBe(2);
    const reopened = createBoardStore({ boardsDir: dir });
    await Promise.all([add(reopened, "three"), add(reopened, "four")]);
    await expect.poll(persistedRev).toBe(4);
    expect(
      (await reopened.loadRecord("profile", "board")).board.marks.map((m) => m.id).sort(),
    ).toEqual(["four", "one", "three", "two"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a restarted store protects retired snapshot files during cleanup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scope-snapshot-history-"));
  try {
    const boardsDir = join(dir, "boards");
    const store = createBoardStore({ boardsDir });
    const variant = { id: "a", name: "A", url: "/counter/" };
    const original = { variants: [{ ...variant, snapshot: { id: "attached" } }], marks: [] };
    await store.applyOp("profile", "board", "live", { type: "upsertVariant", variant }, original);
    const diskReferences = async () => {
      const reopened = createBoardStore({ boardsDir });
      await reopened.loadRecord("profile", "board");
      return reopened.referencedSnapshots();
    };
    await expect.poll(async () => (await diskReferences()).has("attached")).toBe(true);
    const worker = createPlaywrightWorker({ runtimeDir: dir });
    for (const id of ["attached", "unused"])
      await mkdir(join(worker.snapshotsDir, id), { recursive: true });
    const swept = await worker.pruneSnapshots(await diskReferences(), { maxUnreferenced: 0 });
    expect(swept).toMatchObject({ removed: 1, kept: 1 });
    expect(await readdir(worker.snapshotsDir)).toEqual(["attached"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("board reducers accept the latest export and only increasing revisions within it", () => {
  for (const apply of [applyBoardOp, applyBoardOperation]) {
    const mark = {
      id: "m",
      num: 1,
      variant: "a",
      lastExportId: "old",
      verification: { exportId: "old", rev: 8 },
    };
    const sent = apply(
      { marks: [mark], variants: [{ id: "a" }] },
      { type: "setMarksSent", ids: ["m"], exportId: "new" },
    );
    expect(sent.marks[0].verification).toBeUndefined();
    const verify = (board, exportId, rev) =>
      apply(board, { type: "updateMark", id: "m", patch: { verification: { exportId, rev } } });
    const fresh = verify(sent, "new", 1);
    expect(fresh.marks[0].verification).toEqual({ exportId: "new", rev: 1 });
    expect(verify(fresh, "old", 9)).toBe(fresh);
    expect(verify(fresh, "new", 0)).toBe(fresh);
    expect(verify(verify(fresh, "new", 3), "new", 2).marks[0].verification.rev).toBe(3);
  }
  expect(verificationDiffLabel({ diffRatio: 0, diffUrl: null })).toContain("比較不能");
  const p = { id: "m", variant: "v", viewport: { width: 640, height: 480 } };
  const recipes = ["one", "two"].map((surfaceId) => ({
    surfaceId,
    variantId: "v",
    viewport: p.viewport,
  }));
  expect(verificationSurface(p, recipes, [])).toBeNull();
  expect(
    verificationSurface(p, [{ ...recipes[0], viewport: { width: 800, height: 600 } }], []),
  ).toBeNull();
  recipes[1].markIds = ["m"];
  expect(verificationSurface(p, recipes, [])).toBe(recipes[1]);
});

test("authentication state uses private user storage and the dev config excludes private files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scope-auth-state-"));
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(dir, "state");
  try {
    const runtimeDir = join(dir, "workspace", ".scope-local");
    const worker = createPlaywrightWorker({ runtimeDir });
    const state = { cookies: [], origins: [] };
    await worker.saveAuthState("https://example.invalid", state);
    const privateRoot = join(dir, "state", "scope", "pw-auth");
    const [project] = await readdir(privateRoot);
    const privateDir = join(privateRoot, project);
    const [name] = await readdir(privateDir);
    const path = join(privateDir, name);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(state);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(privateDir)).mode & 0o777).toBe(0o700);
    expect(config.server.fs.deny).toEqual(
      expect.arrayContaining(["**/.scope-local/**", "**/pw-auth/**"]),
    );
    expect(await readdir(runtimeDir).catch(() => [])).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
