// Local-only bridge connecting Scope boards, PTY TUI wrappers, Playwright worker, and the MCP server.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAgentRegistryStore,
  inferAgentKind,
  normalizeCwd,
  resolveBindingForContext,
  routingKeyForBinding,
} from "./agent-registry-store.mjs";
import { createAgentDispatcher } from "./agent-dispatcher.mjs";
import { reconcileGraphVariants } from "./board-ops.mjs";
import { createBoardStore } from "./board-store.mjs";
import { listExports, readExportMeta, saveExportArtifacts } from "./export-store.mjs";
import { VALID_RESOURCE_ID, writeAtomic } from "./fs-utils.mjs";
import { extractSameOriginLinks } from "./html-links.mjs";
import {
  isAllowedBrowserGet,
  isAllowedOrigin,
  openSse,
  parseOpMeta,
  readJsonBody,
  requestOrigin,
  requireTrimmedUrl,
  sendJson,
  sendSafeFile,
  writeSse,
} from "./http-utils.mjs";
import {
  deleteLocalArtifact,
  listLocalArtifacts,
  publishLocalArtifact,
  readArtifactGraphSpec,
} from "./local-artifacts.mjs";
import { createPlaywrightWorker } from "./pw-worker.mjs";
import { attachWebSocketPath } from "./ws-server.mjs";

const SCOPE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_UPDATES = 500;
const KEEPALIVE_MS = 15_000;
const VALID_STATUS = new Set(["doing", "done"]);

function shortExportId() {
  return randomBytes(4).toString("hex");
}

export function makeDispatchInstruction(exportId) {
  return `Scope MCP の get_export("${exportId}") を呼んでレビュー内容と画像を確認し、対応してください。修正後は verify_export("${exportId}") で Before/After 画像を自己確認し、問題なければ report_feedback_status で exportId "${exportId}" の完了報告をしてください。`;
}

function matchesAgentPref(agent, pref) {
  if (!pref || typeof pref !== "object") return false;
  const cwd = typeof pref.cwd === "string" ? pref.cwd : "";
  const name = typeof pref.name === "string" ? pref.name : "";
  const label = typeof pref.label === "string" ? pref.label : "";
  if (label && agent.label === label && (!cwd || agent.cwd === cwd)) return true;
  if (cwd && agent.cwd === cwd && (!name || agent.name === name)) return true;
  return !cwd && !label && Boolean(name) && agent.name === name;
}

export function createAgentBridge(options = {}) {
  const rootDir = resolve(
    options.rootDir ??
      process.env.SCOPE_HANDOFF_DIR ??
      (options.runtimeDir ? join(options.runtimeDir, "handoff") : join(".scope-local", "handoff")),
  );
  const exportsDir = join(rootDir, "exports");
  const updatesFile = join(rootDir, "updates.json");
  const runtimeDir = resolve(options.runtimeDir ?? dirname(rootDir));
  const artifactsDir = resolve(options.artifactsDir ?? join(runtimeDir, "artifacts"));
  const boardStore = createBoardStore({
    boardsDir: options.boardsDir,
    reconcileBoard: async (boardKey, board) => {
      if (typeof boardKey !== "string" || !boardKey.startsWith("scope.spec.v1.")) return board;
      const slug = boardKey.slice("scope.spec.v1.".length);
      const spec = await readArtifactGraphSpec(artifactsDir, slug).catch(() => null);
      if (!spec || !Array.isArray(spec.variants) || !spec.variants.length) return board;
      return reconcileGraphVariants(board, spec.variants);
    },
  });
  const registryStore = createAgentRegistryStore({ rootDir });

  /** @type {Map<string, any>} */
  const agents = new Map();
  /** @type {Set<{ res: any, boardKey: string, timer: any }>} */
  const browsers = new Set();
  /**
   * @type {Set<{
   *   conn: any,
   *   profileId: string,
   *   boardKey: string,
   *   visible: boolean,
   *   preferredAgent: any,
   *   timer: any,
   * }>}
   */
  const wsClients = new Set();
  /** @type {Map<string, { at: number, url: string, links: any[] }>} */
  const linkCache = new Map();

  let updateQueue = Promise.resolve();
  let lastExportSeq = 0;

  function nextExportSeq() {
    const now = Date.now();
    lastExportSeq = now > lastExportSeq ? now : lastExportSeq + 1;
    return lastExportSeq;
  }

  function broadcastWs(payload, predicate) {
    for (const ws of wsClients) {
      if (predicate && !predicate(ws)) continue;
      if (!ws.conn.send(payload)) {
        clearInterval(ws.timer);
        wsClients.delete(ws);
      }
    }
  }

  function broadcastSse(event, payload, predicate) {
    for (const client of browsers) {
      if (predicate && !predicate(client)) continue;
      if (!writeSse(client.res, event, payload)) {
        clearInterval(client.timer);
        browsers.delete(client);
      }
    }
  }

  const pwWorker = createPlaywrightWorker({
    runtimeDir,
    snapshotsDir: options.snapshotsDir,
    onEvent: (type, payload) => {
      broadcastWs({ type, ...payload });
    },
  });

  async function collectReferencedSnapshotIds() {
    const keep = new Set();
    const dirs = new Set();
    if (options.boardsDir) dirs.add(resolve(options.boardsDir));
    dirs.add(join(runtimeDir, "boards", "dev"));
    dirs.add(join(runtimeDir, "boards", "review"));
    for (const dir of dirs) {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const raw = await readFile(join(dir, entry.name), "utf8").catch(() => null);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          for (const id of parsed.snapshotHistory ?? []) keep.add(id);
          const variants = parsed?.board?.variants;
          if (Array.isArray(variants)) {
            for (const v of variants) {
              if (typeof v?.snapshot?.id === "string") keep.add(v.snapshot.id);
              if (v?.deviceSnapshots && typeof v.deviceSnapshots === "object") {
                for (const snap of Object.values(v.deviceSnapshots)) {
                  if (typeof snap?.id === "string") keep.add(snap.id);
                }
              }
            }
          }
        } catch {
          /* Ignore unreadable board JSON. */
        }
      }
    }
    for (const id of boardStore.referencedSnapshots()) keep.add(id);
    return keep;
  }

  async function pruneSnapshotsNow(extraKeep = []) {
    const keep = await collectReferencedSnapshotIds();
    for (const id of extraKeep) {
      if (typeof id === "string" && id) keep.add(id);
    }
    return await pwWorker.pruneSnapshots(keep);
  }

  // Sweep stale unreferenced snapshots on startup in background.
  void pruneSnapshotsNow().catch(() => {});

  function serializeAgent(a) {
    return {
      id: a.id,
      name: a.name,
      command: a.command,
      cwd: a.cwd,
      label: a.label,
      pid: a.pid,
      connectedAt: a.connectedAt,
      boundBoardKey: a.boundBoardKey,
      autoBindEligible: a.autoBindEligible !== false,
      busy: a.busy,
      lastExportId: a.lastExportId,
    };
  }

  function serializeAgents() {
    return [...agents.values()].map(serializeAgent);
  }

  function broadcastAgents() {
    const list = serializeAgents();
    broadcastSse("agents", { agents: list });
    broadcastWs({ type: "agents", agents: list });
  }

  function broadcastBindings() {
    const list = registryStore.listBindings();
    broadcastSse("bindings", { bindings: list });
    broadcastWs({ type: "bindings", bindings: list });
  }

  function broadcastJobs() {
    const list = registryStore.listJobs();
    broadcastSse("jobs", { jobs: list });
    broadcastWs({ type: "jobs", jobs: list });
  }

  function findLiveTuiForBinding(binding) {
    if (!binding) return null;
    if (binding.connectedTuiId && agents.has(binding.connectedTuiId)) {
      return agents.get(binding.connectedTuiId);
    }
    const targetCwd = normalizeCwd(binding.cwd);
    if (!targetCwd) return null;
    for (const a of agents.values()) {
      if (normalizeCwd(a.cwd) !== targetCwd) continue;
      const kind = inferAgentKind(a.agentKind || a.name);
      if (!kind || kind === binding.agentKind) return a;
    }
    return null;
  }

  function pushJobToTui(liveTui, job, binding) {
    const ok = writeSse(liveTui.res, "dispatch", {
      exportId: job.exportId,
      jobId: job.id,
      attempt: job.attempt,
      bindingId: binding.id,
      project: job.project,
      instruction: job.instruction,
    });
    if (!ok) {
      clearInterval(liveTui.timer);
      agents.delete(liveTui.id);
      broadcastAgents();
      return false;
    }
    liveTui.busy = true;
    liveTui.lastExportId = job.exportId;
    broadcastAgents();
    return true;
  }

  const dispatcher = createAgentDispatcher({
    store: registryStore,
    findLiveTuiForBinding,
    pushToTui: pushJobToTui,
    getLiveTuiIds: () => new Set(agents.keys()),
    onBindingsChanged: broadcastBindings,
    onJobsChanged: broadcastJobs,
    onMockComplete: (job, summary) => {
      if (!job.markIds?.length) return;
      const update = {
        id: randomUUID(),
        exportId: job.exportId,
        boardKey: job.boardKey || "",
        markIds: job.markIds,
        status: "done",
        resolution: summary,
        at: new Date().toISOString(),
      };
      void recordUpdate(update)
        .then(() => broadcastStatus(update))
        .catch(() => {});
    },
  });
  dispatcher.recoverOnStartup();
  dispatcher.startReaper();

  function broadcastStatus(update) {
    const matchBoard = (c) => !c.boardKey || !update.boardKey || c.boardKey === update.boardKey;
    broadcastSse("status", { update }, matchBoard);
    broadcastWs({ type: "status", update }, matchBoard);
  }

  function broadcastBoardSync(profileId, boardKey, rev, board, ackOpId = null) {
    broadcastWs(
      { type: "board.sync", boardKey, rev, board, ackOpId },
      (ws) => ws.profileId === profileId && ws.boardKey === boardKey,
    );
  }

  function broadcastVerified(boardKey, report) {
    broadcastWs(
      { type: "export.verified", boardKey, report },
      (ws) => !ws.boardKey || !boardKey || ws.boardKey === boardKey,
    );
  }

  function reconcileAutoBind() {
    let changed = false;
    const visibleSessions = [...wsClients].filter((ws) => ws.visible && ws.boardKey);
    for (const agent of agents.values()) {
      if (agent.boundSource === "Manual" || agent.autoBindEligible === false) continue;
      // 1. AutoPreferred always wins over None or AutoFallback (verified in WebSocketHub.tla).
      const preferred = visibleSessions.find(
        (ws) =>
          matchesAgentPref(agent, ws.preferredAgent) &&
          ![...agents.values()].some(
            (other) => other !== agent && other.boundBoardKey === ws.boardKey,
          ),
      );
      if (preferred) {
        if (agent.boundBoardKey !== preferred.boardKey || agent.boundSource !== "AutoPreferred") {
          agent.boundBoardKey = preferred.boardKey;
          agent.boundSource = "AutoPreferred";
          changed = true;
        }
        continue;
      }
      // 2. Fallback: bind only when agent is still unbound and there is a single unbound visible board.
      if (agent.boundSource === "None" && agent.boundBoardKey === null) {
        const boundBoards = new Set(
          [...agents.values()].map((a) => a.boundBoardKey).filter(Boolean),
        );
        const unboundBoards = [
          ...new Set(visibleSessions.map((ws) => ws.boardKey).filter((k) => !boundBoards.has(k))),
        ];
        if (unboundBoards.length === 1) {
          agent.boundBoardKey = unboundBoards[0];
          agent.boundSource = "AutoFallback";
          changed = true;
        }
      }
    }
    if (changed) broadcastAgents();
  }

  function autoFallbackBind(boardKey, agentId) {
    const target = agents.get(agentId);
    const boardAlreadyBound = [...agents.values()].some((a) => a.boundBoardKey === boardKey);
    if (!target || boardAlreadyBound || target.boundBoardKey !== null || !target.autoBindEligible) {
      return false;
    }
    target.boundBoardKey = boardKey;
    target.boundSource = "AutoFallback";
    target.autoBindEligible = false;
    broadcastAgents();
    return true;
  }

  function manualBind(boardKey, agentId) {
    for (const existing of agents.values()) {
      if (existing.boundBoardKey === boardKey) {
        existing.boundBoardKey = null;
        existing.boundSource = "None";
        existing.autoBindEligible = false;
      }
    }
    if (agentId) {
      const target = agents.get(agentId);
      if (target) {
        target.boundBoardKey = boardKey;
        target.boundSource = "Manual";
        target.autoBindEligible = false;
      }
    }
    broadcastAgents();
  }

  async function readUpdates() {
    try {
      const parsed = JSON.parse(await readFile(updatesFile, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      if (error && error.code === "ENOENT") return [];
      throw error;
    }
  }

  function recordUpdate(update) {
    const task = updateQueue.then(async () => {
      await mkdir(rootDir, { recursive: true });
      const current = await readUpdates();
      if (current.some((u) => u && u.id === update.id)) return update;
      const next = [...current.slice(-(MAX_UPDATES - 1)), update];
      await writeAtomic(updatesFile, JSON.stringify(next, null, 2));
      return update;
    });
    updateQueue = task.catch(() => {});
    return task;
  }

  function attachWebSocket(httpServer) {
    return attachWebSocketPath(httpServer, "/api/ws", (conn) => {
      const session = {
        conn,
        profileId: "default",
        boardKey: "",
        visible: false,
        preferredAgent: null,
        timer: setInterval(() => {
          if (!conn.ping()) {
            clearInterval(session.timer);
            wsClients.delete(session);
          }
        }, KEEPALIVE_MS),
      };
      wsClients.add(session);

      conn.onClose(() => {
        clearInterval(session.timer);
        wsClients.delete(session);
      });

      conn.onMessage(async (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "hello") {
          session.profileId =
            typeof msg.profileId === "string" && msg.profileId
              ? msg.profileId.slice(0, 80)
              : "default";
          session.boardKey = typeof msg.boardKey === "string" ? msg.boardKey : "";
          session.visible = msg.visible !== false;
          session.preferredAgent = msg.preferredAgent ?? null;

          reconcileAutoBind();

          const allUpdates = await readUpdates();
          const updates = session.boardKey
            ? allUpdates.filter((u) => !u.boardKey || u.boardKey === session.boardKey)
            : allUpdates;

          let rev = 0;
          let board = null;
          if (session.boardKey) {
            const rec = await boardStore.getOrSeed(session.profileId, session.boardKey, msg.seed);
            if (rec) {
              rev = rec.rev;
              board = rec.board;
            }
          }
          conn.send({
            type: "sync",
            boardKey: session.boardKey,
            rev,
            board,
            agents: serializeAgents(),
            bindings: registryStore.listBindings(),
            jobs: registryStore.listJobs(),
            updates,
          });
          return;
        }

        if (msg.type === "meta") {
          if (typeof msg.visible === "boolean") session.visible = msg.visible;
          if ("preferredAgent" in msg) session.preferredAgent = msg.preferredAgent ?? null;
          reconcileAutoBind();
          return;
        }

        if (msg.type === "board.op") {
          const { boardKey, opId, clientId, clientSeq } = parseOpMeta(msg, session.boardKey);
          if (!boardKey || !msg.op) return;
          try {
            const result = await boardStore.applyOp(
              session.profileId,
              boardKey,
              opId,
              msg.op,
              msg.seed,
              { clientId, clientSeq },
            );
            if (result && !result.deferred) {
              broadcastBoardSync(session.profileId, boardKey, result.rev, result.board, opId);
            }
          } catch (err) {
            conn.send({
              type: "board.error",
              opId,
              error: err instanceof Error ? err.message : "Board persistence failed",
            });
          }
          return;
        }

        if (msg.type === "agent.bind") {
          const boardKey = typeof msg.boardKey === "string" ? msg.boardKey : session.boardKey;
          const agentId = typeof msg.agentId === "string" && msg.agentId ? msg.agentId : null;
          if (!boardKey) return;
          if (agentId && !agents.has(agentId)) {
            conn.send({
              type: "agent.error",
              reqId: msg.reqId,
              error: "選択した Agent はすでに切断されています。",
            });
            return;
          }
          manualBind(boardKey, agentId);
          conn.send({ type: "agent.bound", reqId: msg.reqId, agents: serializeAgents() });
        }
      });
    });
  }

  async function handlePwRoute(method, path, req, res) {
    if (method === "GET" && path === "/api/pw/status") {
      sendJson(res, 200, pwWorker.status());
      return true;
    }

    if (method === "POST" && path === "/api/pw/capture") {
      const body = await readJsonBody(req);
      const targetUrl = requireTrimmedUrl(body, res);
      if (!targetUrl) return true;
      const captured = await pwWorker.capture({
        url: targetUrl,
        viewport: body.viewport,
        scroll: body.scroll,
        fullPage: body.fullPage === true,
        colorScheme: body.colorScheme,
        waitMs: body.waitMs,
        steps: body.steps,
        lightweight: body.lightweight === true,
      });
      sendJson(res, 200, captured);
      return true;
    }

    if (method === "POST" && path === "/api/pw/snapshot") {
      const body = await readJsonBody(req);
      const targetUrl = requireTrimmedUrl(body, res);
      if (!targetUrl) return true;
      const snap = await pwWorker.snapshot({
        url: targetUrl,
        viewport: body.viewport,
        scroll: body.scroll,
        colorScheme: body.colorScheme,
        waitMs: body.waitMs,
        steps: body.steps,
      });
      void pruneSnapshotsNow([snap.meta?.id]).catch(() => {});
      sendJson(res, 200, snap);
      return true;
    }

    if (method === "POST" && path === "/api/pw/snapshots/prune") {
      const body = await readJsonBody(req);
      const keep = Array.isArray(body.keepIds) ? body.keepIds : [];
      const result = await pruneSnapshotsNow(keep);
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (method === "DELETE" && path.startsWith("/api/pw/snapshots/")) {
      const snapId = decodeURIComponent(path.slice("/api/pw/snapshots/".length));
      if (!VALID_RESOURCE_ID.test(snapId)) {
        sendJson(res, 400, { error: "Invalid snapshot id" });
        return true;
      }
      if ((await collectReferencedSnapshotIds()).has(snapId)) {
        sendJson(res, 409, { error: "ボードまたは取り消し履歴で使用中の静止画です。" });
        return true;
      }
      const deleted = await pwWorker.deleteSnapshot(snapId);
      sendJson(res, 200, { ok: deleted, id: snapId });
      return true;
    }

    if (method === "GET" && path.startsWith("/api/pw/snapshots/")) {
      const parts = path.slice("/api/pw/snapshots/".length).split("/");
      if (parts.length !== 2 || !VALID_RESOURCE_ID.test(parts[0])) {
        sendJson(res, 400, { error: "Invalid snapshot path" });
        return true;
      }
      const [snapId, fileName] = parts;
      const mime =
        fileName === "image.png"
          ? "image/png"
          : fileName === "dom-map.json" ||
              fileName === "diagnostics.json" ||
              fileName === "meta.json"
            ? "application/json; charset=utf-8"
            : null;
      if (!mime) {
        sendJson(res, 404, { error: "Not found" });
        return true;
      }
      await sendSafeFile(
        res,
        pwWorker.snapshotsDir,
        join(pwWorker.snapshotsDir, snapId, fileName),
        mime,
      );
      return true;
    }

    if (method === "POST" && path === "/api/pw/matrix") {
      const body = await readJsonBody(req);
      const targetUrl = requireTrimmedUrl(body, res);
      if (!targetUrl) return true;
      const result = await pwWorker.matrix({
        url: targetUrl,
        profiles: body.profiles,
        waitMs: body.waitMs,
      });
      void pruneSnapshotsNow(result.items.map((it) => it.snapshot?.id)).catch(() => {});
      sendJson(res, 200, result);
      return true;
    }

    if (method === "POST" && path === "/api/pw/crawl") {
      const body = await readJsonBody(req);
      const targetUrl = requireTrimmedUrl(body, res);
      if (!targetUrl) return true;
      const result = await pwWorker.crawl({
        url: targetUrl,
        maxPages: body.maxPages,
        maxDepth: body.maxDepth,
        viewport: body.viewport,
        captureSnapshots: body.captureSnapshots !== false,
        steps: body.steps,
        waitMs: body.waitMs,
      });
      void pruneSnapshotsNow(result.pages.map((p) => p.snapshot?.id)).catch(() => {});
      sendJson(res, 200, result);
      return true;
    }

    if (method === "POST" && path === "/api/pw/auth") {
      const body = await readJsonBody(req);
      if (
        typeof body.url !== "string" ||
        !body.storageState ||
        typeof body.storageState !== "object"
      ) {
        sendJson(res, 400, { error: "url and storageState are required" });
        return true;
      }
      const saved = await pwWorker.saveAuthState(body.url.trim(), body.storageState);
      sendJson(res, 200, saved);
      return true;
    }

    if (method === "POST" && path === "/api/pw/verify") {
      const body = await readJsonBody(req);
      const exportId = typeof body.exportId === "string" ? body.exportId.trim() : "";
      const meta = exportId ? await readExportMeta(exportsDir, exportId) : null;
      if (!meta) {
        sendJson(res, 404, { error: "Export not found" });
        return true;
      }
      const report = await pwWorker.verify({
        exportDir: join(exportsDir, exportId),
        meta,
        markIds: Array.isArray(body.markIds) ? body.markIds : undefined,
        waitMs: body.waitMs,
      });
      broadcastVerified(meta.boardKey || "", report);
      sendJson(res, 200, { ok: true, report });
      return true;
    }

    return false;
  }

  async function handleBoardRoute(method, path, req, res) {
    if (method !== "POST" || path !== "/api/board/op") return false;
    const body = await readJsonBody(req);
    const profileId =
      typeof body.profileId === "string" && body.profileId
        ? body.profileId.slice(0, 80)
        : "default";
    const { boardKey, opId, clientId, clientSeq } = parseOpMeta(body);
    if (!boardKey || !body.op) {
      sendJson(res, 400, { error: "boardKey and op are required" });
      return true;
    }
    let result;
    try {
      result = await boardStore.applyOp(profileId, boardKey, opId, body.op, body.seed, {
        clientId,
        clientSeq,
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Board persistence failed",
      });
      return true;
    }
    if (!result) {
      sendJson(res, 404, { error: "Board not initialized" });
      return true;
    }
    if (!result.deferred) {
      broadcastBoardSync(profileId, boardKey, result.rev, result.board, opId);
    }
    sendJson(res, 200, {
      ok: true,
      rev: result.rev,
      board: result.board,
      deferred: !!result.deferred,
    });
    return true;
  }

  async function handleExportsRoute(method, path, url, req, res) {
    if (method === "GET" && path === "/api/agent/exports") {
      sendJson(res, 200, { exports: await listExports(exportsDir) });
      return true;
    }

    if (method === "GET" && path.startsWith("/api/agent/exports/")) {
      const rest = path.slice("/api/agent/exports/".length);
      const afterMatch = /^([^/]+)\/after\/(\d+)\/([^/]+)$/.exec(rest);
      if (afterMatch) {
        const [, rawId, rev, rawFile] = afterMatch;
        const id = decodeURIComponent(rawId);
        const fileName = decodeURIComponent(rawFile);
        if (!VALID_RESOURCE_ID.test(id)) {
          sendJson(res, 400, { error: "Invalid export id" });
          return true;
        }
        const mime = fileName.endsWith(".png")
          ? "image/png"
          : fileName.endsWith(".json")
            ? "application/json; charset=utf-8"
            : null;
        if (!mime) {
          sendJson(res, 404, { error: "Not found" });
          return true;
        }
        const targetDir = join(exportsDir, id, "verifications", `rev-${rev}`);
        await sendSafeFile(res, targetDir, join(targetDir, fileName), mime);
        return true;
      }
      const beforeCropMatch = /^([^/]+)\/before-crop\/([^/]+)$/.exec(rest);
      if (beforeCropMatch) {
        const id = decodeURIComponent(beforeCropMatch[1]);
        const markId = decodeURIComponent(beforeCropMatch[2]);
        const meta = await readExportMeta(exportsDir, id);
        const surface = url.searchParams.get("surface");
        const crop = meta?.crops?.find(
          (c) =>
            c.markId === markId && (!surface || c.surfaceId == null || c.surfaceId === surface),
        );
        const targetPath =
          url.searchParams.get("clean") === "1" && crop?.cleanPath ? crop.cleanPath : crop?.path;
        if (!targetPath) {
          sendJson(res, 404, { error: "Crop not found" });
          return true;
        }
        await sendSafeFile(res, join(exportsDir, id, "crops"), targetPath, "image/png");
        return true;
      }
      const id = decodeURIComponent(rest);
      const meta = await readExportMeta(exportsDir, id);
      if (!meta) {
        sendJson(res, 404, { error: "Export not found" });
        return true;
      }
      const prompt = await readFile(join(exportsDir, id, "prompt.md"), "utf8").catch(() => "");
      sendJson(res, 200, { meta, prompt });
      return true;
    }

    if (method === "POST" && path === "/api/agent/exports") {
      const body = await readJsonBody(req);
      const prompt = typeof body.prompt === "string" ? body.prompt : "";
      if (!prompt.trim()) {
        sendJson(res, 400, { error: "prompt is required" });
        return true;
      }
      const bindingId =
        typeof body.bindingId === "string" && body.bindingId.trim() ? body.bindingId.trim() : null;
      const agentId = typeof body.agentId === "string" && body.agentId ? body.agentId : null;
      const binding = bindingId ? registryStore.getBinding(bindingId) : null;
      if (bindingId && !binding) {
        sendJson(res, 404, { error: "指定された Agent 紐付けが見つかりません。" });
        return true;
      }
      const targetAgent = agentId
        ? agents.get(agentId)
        : binding
          ? findLiveTuiForBinding(binding)
          : null;
      if (agentId && !binding && !targetAgent) {
        sendJson(res, 409, { error: "接続中の Agent が見つかりません。再接続してください。" });
        return true;
      }

      const id = shortExportId();
      const { meta, promptPath, imagePath } = await saveExportArtifacts({
        exportsDir,
        id,
        prompt,
        body,
        req,
        targetAgent:
          targetAgent ??
          (binding ? { id: binding.id, name: binding.label || binding.agentKind } : null),
        nextExportSeq,
      });

      const instruction = makeDispatchInstruction(id);
      let dispatched = false;
      let queued = false;
      let route = null;
      let job = null;

      if (binding && body.dispatch !== false) {
        const pageUrls = Array.isArray(body.pageUrls)
          ? body.pageUrls.filter((u) => typeof u === "string" && u.trim())
          : [];
        const idempotencyKey =
          typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim()
            : id;
        const { job: created, deduplicated } = registryStore.enqueueJob({
          idempotencyKey,
          exportId: id,
          boardKey: meta.boardKey,
          project: meta.project,
          targetKey: binding.targetKey,
          routingKey: routingKeyForBinding(binding),
          bindingId: binding.id,
          agentInstanceId: binding.agentInstanceId,
          agentKind: binding.agentKind,
          label: binding.label,
          cwd: binding.cwd,
          pageUrls,
          markIds: meta.markIds,
          instruction,
        });
        job = deduplicated ? created : dispatcher.dispatchJob(created);
        dispatched = job.status === "pushed_to_tui" || job.status === "running";
        queued = job.status === "queued";
        route = job.route ?? null;
      } else if (targetAgent && body.dispatch !== false) {
        dispatched = writeSse(targetAgent.res, "dispatch", {
          exportId: id,
          project: meta.project,
          workspaceUrl: meta.workspaceUrl,
          instruction,
          promptPath,
          imagePath,
        });
        if (!dispatched) {
          clearInterval(targetAgent.timer);
          agents.delete(targetAgent.id);
          broadcastAgents();
          sendJson(res, 409, {
            error: "Agent との接続が切れていました。TUI を確認して再接続してください。",
            id,
          });
          return true;
        }
        targetAgent.busy = true;
        targetAgent.lastExportId = id;
        route = "tui-push";
        broadcastAgents();
      }

      sendJson(res, 200, {
        id,
        exportSeq: meta.exportSeq,
        dispatched,
        queued,
        route,
        job,
        binding,
        agent: targetAgent ? serializeAgent(targetAgent) : null,
        instruction,
        promptPath,
        imagePath,
      });
      return true;
    }

    return false;
  }

  async function handleAgentLinksRoute(url, req, res) {
    if (!isAllowedBrowserGet(req)) {
      sendJson(res, 403, { error: "Forbidden cross-site request" });
      return;
    }
    const rawTarget = url.searchParams.get("url") ?? "";
    const engine = url.searchParams.get("engine") ?? "auto";
    let target;
    try {
      target = new URL(rawTarget);
    } catch {
      sendJson(res, 400, { error: "Invalid url" });
      return;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      sendJson(res, 400, { error: "Only http(s) URLs are supported" });
      return;
    }
    const cacheKey = `${engine}::${target.origin}${target.pathname}${target.search}`;
    const cached = linkCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) {
      sendJson(res, 200, { url: cached.url, links: cached.links });
      return;
    }
    if (engine === "playwright") {
      const crawled = await pwWorker.crawl({
        url: target.origin + target.pathname + target.search,
        maxPages: 1,
        maxDepth: 0,
        captureSnapshots: false,
      });
      const first = crawled.pages[0];
      const finalUrl = first?.url || target.href;
      const links = first?.links || [];
      linkCache.set(cacheKey, { at: Date.now(), url: finalUrl, links });
      sendJson(res, 200, { url: finalUrl, links, engine: "playwright" });
      return;
    }
    const response = await fetch(target.origin + target.pathname + target.search, {
      redirect: "follow",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; ScopeWireframe/1.0)",
        accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      sendJson(res, 502, { error: `HTTP ${response.status}` });
      return;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("html")) {
      sendJson(res, 200, { url: response.url || target.href, links: [] });
      return;
    }
    const html = await response.text();
    const finalUrl = response.url || target.href;
    let links = extractSameOriginLinks(html, finalUrl);
    if (!links.length && url.searchParams.get("fallback") === "pw") {
      try {
        const crawled = await pwWorker.crawl({
          url: finalUrl,
          maxPages: 1,
          maxDepth: 0,
          captureSnapshots: false,
        });
        links = crawled.pages[0]?.links || [];
      } catch {
        /* Keep empty links if Playwright is unavailable. */
      }
    }
    linkCache.set(cacheKey, { at: Date.now(), url: finalUrl, links });
    sendJson(res, 200, { url: finalUrl, links });
  }

  async function handleAgentRoute(method, path, url, req, res) {
    if (method === "GET" && path === "/api/agent/setup") {
      if (!isAllowedBrowserGet(req)) {
        sendJson(res, 403, { error: "Forbidden cross-site request" });
        return true;
      }
      sendJson(res, 200, {
        scopeRoot: SCOPE_ROOT,
        tuiScript: join(SCOPE_ROOT, "scripts", "scope-tui"),
        mcpScript: join(SCOPE_ROOT, "scripts", "scope-mcp.mjs"),
      });
      return true;
    }

    if (method === "GET" && path === "/api/agent/agents") {
      sendJson(res, 200, { agents: serializeAgents() });
      return true;
    }

    if (method === "GET" && path === "/api/agent/bindings") {
      const bindings = registryStore.listBindings();
      const boardKey = url.searchParams.get("boardKey") ?? "";
      const rawUrl = url.searchParams.get("url") ?? "";
      const resolved =
        boardKey || rawUrl
          ? resolveBindingForContext(bindings, {
              boardKey,
              pageUrls: rawUrl ? [rawUrl] : [],
            })
          : undefined;
      sendJson(res, 200, resolved ? { bindings, resolved } : { bindings });
      return true;
    }

    if (method === "POST" && path === "/api/agent/bindings") {
      const body = await readJsonBody(req);
      const { binding, bindings } = registryStore.upsertBinding(body, requestOrigin(req));
      const liveTui = findLiveTuiForBinding(binding);
      let finalBinding = binding;
      let finalBindings = bindings;
      if (liveTui && binding.presence !== "online") {
        const linked = registryStore.linkTuiSession({
          tuiId: liveTui.id,
          bindingId: binding.id,
          cwd: liveTui.cwd,
          agentKind: liveTui.agentKind || liveTui.name,
        });
        if (linked.matched.length) {
          finalBinding = linked.matched[0];
          finalBindings = linked.bindings;
        }
      }
      dispatcher.pumpForBinding(finalBinding);
      broadcastBindings();
      sendJson(res, 200, { ok: true, binding: finalBinding, bindings: finalBindings });
      return true;
    }

    if ((method === "PATCH" || method === "DELETE") && path.startsWith("/api/agent/bindings/")) {
      const id = decodeURIComponent(path.slice("/api/agent/bindings/".length));
      if (!id) {
        sendJson(res, 400, { error: "binding id is required" });
        return true;
      }
      if (method === "DELETE") {
        const deleted = registryStore.deleteBinding(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Binding not found: ${id}` });
          return true;
        }
        broadcastBindings();
        sendJson(res, 200, { ok: true, bindings: deleted.bindings });
        return true;
      }
      const body = await readJsonBody(req);
      const updated = registryStore.updateBinding(id, body, requestOrigin(req));
      if (!updated) {
        sendJson(res, 404, { error: `Binding not found: ${id}` });
        return true;
      }
      dispatcher.pumpForBinding(updated.binding);
      broadcastBindings();
      sendJson(res, 200, { ok: true, binding: updated.binding, bindings: updated.bindings });
      return true;
    }

    if (method === "POST" && path === "/api/agent/heartbeat") {
      const body = await readJsonBody(req);
      const result = registryStore.heartbeat({
        bindingId: typeof body.bindingId === "string" ? body.bindingId.trim() : undefined,
        agentInstanceId:
          typeof body.agentInstanceId === "string" ? body.agentInstanceId.trim() : undefined,
        tuiId: typeof body.tuiId === "string" ? body.tuiId.trim() : undefined,
        presence: body.presence === "offline" ? "offline" : "online",
        heartbeatTtlMs: typeof body.heartbeatTtlMs === "number" ? body.heartbeatTtlMs : undefined,
      });
      if (!result.matched.length) {
        sendJson(res, 404, { error: "該当する登録済み Agent が見つかりません。" });
        return true;
      }
      for (const b of result.matched) dispatcher.pumpForBinding(b);
      broadcastBindings();
      sendJson(res, 200, { ok: true, matched: result.matched, bindings: result.bindings });
      return true;
    }

    if (method === "GET" && path === "/api/agent/jobs") {
      const boardKey = url.searchParams.get("boardKey") || undefined;
      const bindingId = url.searchParams.get("bindingId") || undefined;
      const status = url.searchParams.get("status") || undefined;
      sendJson(res, 200, { jobs: registryStore.listJobs({ boardKey, bindingId, status }) });
      return true;
    }

    if (method === "POST" && path.startsWith("/api/agent/jobs/")) {
      const rest = path.slice("/api/agent/jobs/".length);
      const match = /^([^/]+)\/(retry|cancel)$/.exec(rest);
      if (!match) {
        sendJson(res, 404, { error: "Not found" });
        return true;
      }
      const jobId = decodeURIComponent(match[1]);
      const action = match[2];
      const result =
        action === "retry" ? dispatcher.retryJob(jobId) : dispatcher.cancelRunningJob(jobId);
      if (!result) {
        sendJson(res, 404, { error: `Job not found: ${jobId}` });
        return true;
      }
      sendJson(res, 200, { ok: true, job: result.job, jobs: registryStore.listJobs() });
      return true;
    }

    if (method === "GET" && path === "/api/agent/links") {
      await handleAgentLinksRoute(url, req, res);
      return true;
    }

    if (method === "GET" && path === "/api/agent/events") {
      openSse(res);
      const boardKey = url.searchParams.get("boardKey") ?? "";
      const timer = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(timer);
        }
      }, KEEPALIVE_MS);
      const client = { res, boardKey, timer };
      browsers.add(client);
      writeSse(res, "agents", { agents: serializeAgents() });
      req.on("close", () => {
        clearInterval(timer);
        browsers.delete(client);
      });
      return true;
    }

    if (method === "GET" && path === "/api/agent/tui/stream") {
      openSse(res);
      const id = randomUUID();
      const name = (url.searchParams.get("name") || "agent").slice(0, 60);
      const command = (url.searchParams.get("command") || name).slice(0, 200);
      const cwd = (url.searchParams.get("cwd") || "").slice(0, 500);
      const label = (url.searchParams.get("label") || "").slice(0, 120);
      const pid = Number(url.searchParams.get("pid")) || null;
      const boardKey = url.searchParams.get("boardKey") || null;
      const bindingId = url.searchParams.get("bindingId") || null;
      const agentKind = inferAgentKind(url.searchParams.get("agentKind") || name);
      const agentInstanceId = (url.searchParams.get("agentInstanceId") || "").slice(0, 80);
      const heartbeatTtlMs = Number(url.searchParams.get("heartbeatTtlMs")) || undefined;

      if (boardKey) {
        for (const existing of agents.values()) {
          if (existing.boundBoardKey === boardKey) existing.boundBoardKey = null;
        }
      }

      const timer = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(timer);
        }
      }, KEEPALIVE_MS);

      const agent = {
        id,
        name,
        agentKind,
        command,
        cwd,
        label,
        pid,
        connectedAt: new Date().toISOString(),
        boundBoardKey: boardKey,
        boundSource: boardKey ? "Manual" : "None",
        autoBindEligible: !boardKey,
        busy: false,
        lastExportId: null,
        res,
        timer,
      };
      agents.set(id, agent);
      writeSse(res, "registered", { id, agent: serializeAgent(agent) });
      reconcileAutoBind();
      broadcastAgents();

      const linked = registryStore.linkTuiSession({
        tuiId: id,
        bindingId: bindingId || undefined,
        cwd,
        agentKind: agentKind || name,
        agentInstanceId: agentInstanceId || undefined,
        heartbeatTtlMs,
      });
      if (linked.matched.length) {
        broadcastBindings();
        // Drain any already pushed_to_tui backlog and pump queued jobs for newly online bindings.
        for (const b of linked.matched) {
          const pushedBacklog = registryStore
            .listJobs({ bindingId: b.id, status: "pushed_to_tui" })
            .reverse();
          for (const pendingJob of pushedBacklog) {
            pushJobToTui(agent, pendingJob, b);
          }
          dispatcher.pumpForBinding(b);
        }
      }

      req.on("close", () => {
        clearInterval(timer);
        if (agents.get(id) === agent) {
          agents.delete(id);
          broadcastAgents();
        }
        const unlinked = registryStore.unlinkTuiSession(id);
        if (unlinked.demoted.length) {
          broadcastBindings();
        }
      });
      return true;
    }

    if (method === "POST" && path === "/api/agent/bind") {
      const body = await readJsonBody(req);
      const boardKey = typeof body.boardKey === "string" ? body.boardKey : "";
      const agentId = typeof body.agentId === "string" && body.agentId ? body.agentId : null;
      const auto = body.auto === true;
      if (!boardKey) {
        sendJson(res, 400, { error: "boardKey is required" });
        return true;
      }
      if (agentId && !agents.has(agentId)) {
        sendJson(res, 404, { error: "選択した Agent はすでに切断されています。" });
        return true;
      }
      if (auto && agentId) {
        const bound = autoFallbackBind(boardKey, agentId);
        sendJson(
          res,
          200,
          bound
            ? { ok: true, agents: serializeAgents() }
            : { ok: true, skipped: true, agents: serializeAgents() },
        );
        return true;
      }
      manualBind(boardKey, agentId);
      sendJson(res, 200, { ok: true, agents: serializeAgents() });
      return true;
    }

    if (method === "GET" && path === "/api/agent/status") {
      const boardKey = url.searchParams.get("boardKey") ?? "";
      const all = await readUpdates();
      const updates = boardKey ? all.filter((u) => !u.boardKey || u.boardKey === boardKey) : all;
      sendJson(res, 200, { agents: serializeAgents(), updates });
      return true;
    }

    if (method === "POST" && path === "/api/agent/status") {
      const body = await readJsonBody(req);
      const status = typeof body.status === "string" ? body.status : "";
      if (!VALID_STATUS.has(status)) {
        sendJson(res, 400, { error: 'status must be "doing" or "done"' });
        return true;
      }
      const exportId = typeof body.exportId === "string" ? body.exportId : "";
      const meta = exportId ? await readExportMeta(exportsDir, exportId) : null;
      const boardKey = (typeof body.boardKey === "string" && body.boardKey) || meta?.boardKey || "";
      const markIds = Array.isArray(body.markIds)
        ? body.markIds.filter((x) => typeof x === "string" && x.trim())
        : (meta?.markIds ?? []);
      if (!markIds.length) {
        sendJson(res, 400, { error: "markIds (or valid exportId) are required" });
        return true;
      }

      const update = {
        id: typeof body.id === "string" && body.id ? body.id : randomUUID(),
        exportId: exportId || null,
        boardKey,
        markIds,
        status,
        resolution: typeof body.resolution === "string" ? body.resolution : undefined,
        at: typeof body.at === "string" && body.at ? body.at : new Date().toISOString(),
      };
      await recordUpdate(update);
      broadcastStatus(update);

      if (status === "done" && exportId && meta?.recipes?.length && body.autoVerify !== false) {
        if (body.reuseVerification === true && meta.latestVerification) {
          broadcastVerified(boardKey, meta.latestVerification);
        } else {
          // Always capture a fresh After screenshot on completion so later edits are never masked by stale verification.
          void pwWorker
            .verify({
              exportDir: join(exportsDir, exportId),
              meta,
              markIds,
            })
            .then((report) => {
              broadcastVerified(boardKey, report);
            })
            .catch(() => {
              /* Auto-verify is best-effort when Playwright is unavailable. */
            });
        }
      }

      if (exportId) {
        if (status === "doing") {
          dispatcher.onExportDoing(exportId);
        } else if (status === "done") {
          dispatcher.onExportDone(exportId, update.resolution);
        }
        let changed = false;
        for (const agent of agents.values()) {
          if (agent.lastExportId === exportId) {
            const nextBusy = status === "doing";
            if (agent.busy !== nextBusy) {
              agent.busy = nextBusy;
              changed = true;
            }
          }
        }
        if (changed) broadcastAgents();
      }

      sendJson(res, 200, { ok: true, update });
      return true;
    }

    return false;
  }

  async function handleArtifactsRoute(method, path, req, res) {
    if (method === "GET" && path === "/api/artifacts") {
      if (!isAllowedBrowserGet(req)) {
        sendJson(res, 403, { error: "Forbidden origin" });
        return true;
      }
      const artifacts = await listLocalArtifacts(artifactsDir);
      sendJson(res, 200, { artifacts });
      return true;
    }

    if (method === "PUT" && path.startsWith("/api/artifacts/")) {
      let slug;
      try {
        slug = decodeURIComponent(path.slice("/api/artifacts/".length));
      } catch {
        sendJson(res, 400, { error: "Invalid slug encoding" });
        return true;
      }
      const body = await readJsonBody(req);
      const result = await publishLocalArtifact(artifactsDir, slug, body);
      const origin = requestOrigin(req);
      broadcastWs({ type: "artifact:updated", slug: result.slug, rev: result.rev });
      sendJson(res, 200, {
        ok: true,
        ...result,
        url: origin + result.boardPath,
      });
      return true;
    }

    if (method === "DELETE" && path.startsWith("/api/artifacts/")) {
      let slug;
      try {
        slug = decodeURIComponent(path.slice("/api/artifacts/".length));
      } catch {
        sendJson(res, 400, { error: "Invalid slug encoding" });
        return true;
      }
      const deleted = await deleteLocalArtifact(artifactsDir, slug);
      if (deleted) {
        broadcastWs({ type: "artifact:deleted", slug });
      }
      sendJson(res, deleted ? 200 : 404, { ok: deleted, slug });
      return true;
    }

    return false;
  }

  async function middleware(req, res, next) {
    const rawUrl = req.url ?? "/";
    if (
      !rawUrl.startsWith("/api/agent") &&
      !rawUrl.startsWith("/api/board") &&
      !rawUrl.startsWith("/api/pw") &&
      !rawUrl.startsWith("/api/artifacts")
    )
      return next();
    const url = new URL(rawUrl, "http://127.0.0.1");
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (method !== "GET" && method !== "HEAD" && !isAllowedOrigin(req)) {
      sendJson(res, 403, { error: "Forbidden origin" });
      return;
    }

    try {
      if (path.startsWith("/api/artifacts")) {
        if (await handleArtifactsRoute(method, path, req, res)) return;
      } else if (path.startsWith("/api/pw")) {
        if (await handlePwRoute(method, path, req, res)) return;
      } else if (path.startsWith("/api/board")) {
        if (await handleBoardRoute(method, path, req, res)) return;
      } else if (path.startsWith("/api/agent/exports")) {
        if (await handleExportsRoute(method, path, url, req, res)) return;
      } else if (path.startsWith("/api/agent")) {
        if (await handleAgentRoute(method, path, url, req, res)) return;
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      const code = typeof error?.status === "number" ? error.status : 500;
      sendJson(res, code, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  return { middleware, attachWebSocket, rootDir };
}
