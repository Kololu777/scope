// Local-only bridge connecting Scope boards, PTY TUI wrappers, Playwright worker, and the MCP server.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { createBoardStore } from "./board-store.mjs";
import { createPlaywrightWorker } from "./pw-worker.mjs";
import { attachWebSocketPath } from "./ws-server.mjs";

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const MAX_UPDATES = 500;
const KEEPALIVE_MS = 15_000;
const VALID_ID = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const VALID_STATUS = new Set(["doing", "done"]);

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function isAllowedBrowserGet(req) {
  const fetchSite = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  if (!isAllowedOrigin(req)) return false;
  const referer = req.headers.referer;
  if (referer) {
    try {
      if (!isLoopbackHost(new URL(referer).hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function writeSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Payload too large"), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 });
  }
}

function shortExportId() {
  return randomBytes(4).toString("hex");
}

function requestOrigin(req) {
  if (typeof req.headers.origin === "string" && req.headers.origin) return req.headers.origin;
  const host = req.headers.host || "127.0.0.1:5173";
  return `http://${host}`;
}

export function makeDispatchInstruction(exportId) {
  return `Scope MCP の get_export("${exportId}") を呼んでレビュー内容と画像を確認し、対応してください。修正後は verify_export("${exportId}") で Before/After 画像を自己確認し、問題なければ report_feedback_status で exportId "${exportId}" の完了報告をしてください。`;
}

function dedupeRepeatedPhrase(text) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    for (let len = 1; len <= Math.floor(words.length / 2); len++) {
      if (words.length % len !== 0) continue;
      const chunk = words.slice(0, len).join(" ");
      let repeated = true;
      for (let i = len; i < words.length; i += len) {
        if (
          words
            .slice(i, i + len)
            .join(" ")
            .toLowerCase() !== chunk.toLowerCase()
        ) {
          repeated = false;
          break;
        }
      }
      if (repeated) return chunk;
    }
  }
  return text;
}

function cleanHtmlLabel(rawInner, ariaLabel) {
  const plain = rawInner
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  const deduped = dedupeRepeatedPhrase(plain);
  const aria = (ariaLabel ?? "").replace(/\s+/g, " ").trim();
  const picked = deduped && deduped.length <= 22 ? deduped : aria || deduped;
  if (!picked) return "";
  return picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
}

function extractSameOriginLinks(html, finalUrl) {
  const base = new URL(finalUrl);
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

  const navRanges = [];
  const navRe = /<nav\b[^>]*>[\s\S]*?<\/nav>/gi;
  for (const m of stripped.matchAll(navRe)) {
    const body = m[0];
    const count = (body.match(/<a\b[^>]*href=/gi) ?? []).length;
    if (count >= 3 && typeof m.index === "number") {
      navRanges.push([m.index, m.index + body.length]);
    }
  }
  const inGlobalNav = (idx) => navRanges.some(([a, b]) => idx >= a && idx < b);

  const byHref = new Map();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of stripped.matchAll(anchorRe)) {
    const attrs = m[1];
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "").trim();
    if (
      !rawHref ||
      rawHref === "#" ||
      rawHref.startsWith("mailto:") ||
      rawHref.startsWith("tel:") ||
      rawHref.startsWith("javascript:")
    )
      continue;
    let resolved;
    try {
      resolved = new URL(rawHref, base.href);
    } catch {
      continue;
    }
    if (resolved.origin !== base.origin) continue;
    const ariaMatch = /\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const label = cleanHtmlLabel(m[2], ariaMatch?.[1] ?? ariaMatch?.[2] ?? "");
    const globalNav = typeof m.index === "number" ? inGlobalNav(m.index) : false;
    const existing = byHref.get(resolved.href);
    if (!existing) {
      byHref.set(resolved.href, { href: resolved.href, label, globalNav });
    } else {
      if (existing.globalNav && !globalNav) existing.globalNav = false;
      if (!existing.label && label) existing.label = label;
    }
  }
  return Array.from(byHref.values());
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
    options.rootDir ?? process.env.SCOPE_HANDOFF_DIR ?? join(".scope-local", "handoff"),
  );
  const exportsDir = join(rootDir, "exports");
  const updatesFile = join(rootDir, "updates.json");
  const runtimeDir = resolve(options.runtimeDir ?? dirname(rootDir));
  const boardStore = createBoardStore({ boardsDir: options.boardsDir });
  const pwWorker = createPlaywrightWorker({
    runtimeDir,
    snapshotsDir: options.snapshotsDir,
    onEvent: (type, payload) => {
      for (const ws of wsClients) {
        if (!ws.conn.send({ type, ...payload })) {
          clearInterval(ws.timer);
          wsClients.delete(ws);
        }
      }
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
    const payload = { agents: serializeAgents() };
    for (const client of browsers) {
      if (!writeSse(client.res, "agents", payload)) {
        clearInterval(client.timer);
        browsers.delete(client);
      }
    }
    for (const ws of wsClients) {
      if (!ws.conn.send({ type: "agents", agents: payload.agents })) {
        clearInterval(ws.timer);
        wsClients.delete(ws);
      }
    }
  }

  function broadcastStatus(update) {
    for (const client of browsers) {
      if (client.boardKey && update.boardKey && client.boardKey !== update.boardKey) continue;
      if (!writeSse(client.res, "status", { update })) {
        clearInterval(client.timer);
        browsers.delete(client);
      }
    }
    for (const ws of wsClients) {
      if (ws.boardKey && update.boardKey && ws.boardKey !== update.boardKey) continue;
      if (!ws.conn.send({ type: "status", update })) {
        clearInterval(ws.timer);
        wsClients.delete(ws);
      }
    }
  }

  function broadcastBoardSync(profileId, boardKey, rev, board, ackOpId = null) {
    for (const ws of wsClients) {
      if (ws.profileId !== profileId || ws.boardKey !== boardKey) continue;
      if (!ws.conn.send({ type: "board.sync", boardKey, rev, board, ackOpId })) {
        clearInterval(ws.timer);
        wsClients.delete(ws);
      }
    }
  }

  function broadcastVerified(boardKey, report) {
    for (const ws of wsClients) {
      if (ws.boardKey && boardKey && ws.boardKey !== boardKey) continue;
      if (!ws.conn.send({ type: "export.verified", boardKey, report })) {
        clearInterval(ws.timer);
        wsClients.delete(ws);
      }
    }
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
          const boardKey = typeof msg.boardKey === "string" ? msg.boardKey : session.boardKey;
          const opId = typeof msg.opId === "string" ? msg.opId : "";
          const clientId = typeof msg.clientId === "string" ? msg.clientId : "";
          const clientSeq = typeof msg.clientSeq === "number" ? msg.clientSeq : 0;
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
      const temp = `${updatesFile}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(next, null, 2));
      await rename(temp, updatesFile);
      return update;
    });
    updateQueue = task.catch(() => {});
    return task;
  }

  async function readExportMeta(id) {
    if (!VALID_ID.test(id)) return null;
    try {
      return JSON.parse(await readFile(join(exportsDir, id, "meta.json"), "utf8"));
    } catch (error) {
      if (error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  async function listExports() {
    let entries = [];
    try {
      entries = await readdir(exportsDir, { withFileTypes: true });
    } catch (error) {
      if (error && error.code === "ENOENT") return [];
      throw error;
    }
    const items = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const meta = await readExportMeta(entry.name);
      if (meta) items.push(meta);
    }
    items.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
    return items;
  }

  function openSse(res) {
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();
  }

  async function sendSafeFile(res, baseDir, filePath, contentType) {
    const resolvedBase = resolve(baseDir);
    const resolvedTarget = resolve(filePath);
    if (!resolvedTarget.startsWith(resolvedBase + sep)) {
      sendJson(res, 403, { error: "Forbidden path" });
      return;
    }
    const info = await stat(resolvedTarget).catch(() => null);
    if (!info || !info.isFile()) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const data = await readFile(resolvedTarget);
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "no-cache");
    res.end(data);
  }

  async function middleware(req, res, next) {
    const rawUrl = req.url ?? "/";
    if (
      !rawUrl.startsWith("/api/agent") &&
      !rawUrl.startsWith("/api/board") &&
      !rawUrl.startsWith("/api/pw")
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
      if (method === "GET" && path === "/api/pw/status") {
        sendJson(res, 200, pwWorker.status());
        return;
      }

      if (method === "POST" && path === "/api/pw/capture") {
        const body = await readJsonBody(req);
        if (typeof body.url !== "string" || !body.url.trim()) {
          sendJson(res, 400, { error: "url is required" });
          return;
        }
        const captured = await pwWorker.capture({
          url: body.url.trim(),
          viewport: body.viewport,
          scroll: body.scroll,
          fullPage: body.fullPage === true,
          colorScheme: body.colorScheme,
          waitMs: body.waitMs,
          steps: body.steps,
        });
        sendJson(res, 200, captured);
        return;
      }

      if (method === "POST" && path === "/api/pw/snapshot") {
        const body = await readJsonBody(req);
        if (typeof body.url !== "string" || !body.url.trim()) {
          sendJson(res, 400, { error: "url is required" });
          return;
        }
        const snap = await pwWorker.snapshot({
          url: body.url.trim(),
          viewport: body.viewport,
          scroll: body.scroll,
          colorScheme: body.colorScheme,
          waitMs: body.waitMs,
          steps: body.steps,
        });
        void pruneSnapshotsNow([snap.meta?.id]).catch(() => {});
        sendJson(res, 200, snap);
        return;
      }

      if (method === "POST" && path === "/api/pw/snapshots/prune") {
        const body = await readJsonBody(req);
        const keep = Array.isArray(body.keepIds) ? body.keepIds : [];
        const result = await pruneSnapshotsNow(keep);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === "DELETE" && path.startsWith("/api/pw/snapshots/")) {
        const snapId = decodeURIComponent(path.slice("/api/pw/snapshots/".length));
        if (!VALID_ID.test(snapId)) {
          sendJson(res, 400, { error: "Invalid snapshot id" });
          return;
        }
        if ((await collectReferencedSnapshotIds()).has(snapId)) {
          sendJson(res, 409, { error: "ボードまたは取り消し履歴で使用中の静止画です。" });
          return;
        }
        const deleted = await pwWorker.deleteSnapshot(snapId);
        sendJson(res, 200, { ok: deleted, id: snapId });
        return;
      }

      if (method === "GET" && path.startsWith("/api/pw/snapshots/")) {
        const parts = path.slice("/api/pw/snapshots/".length).split("/");
        if (parts.length !== 2 || !VALID_ID.test(parts[0])) {
          sendJson(res, 400, { error: "Invalid snapshot path" });
          return;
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
          return;
        }
        await sendSafeFile(
          res,
          pwWorker.snapshotsDir,
          join(pwWorker.snapshotsDir, snapId, fileName),
          mime,
        );
        return;
      }

      if (method === "POST" && path === "/api/pw/matrix") {
        const body = await readJsonBody(req);
        if (typeof body.url !== "string" || !body.url.trim()) {
          sendJson(res, 400, { error: "url is required" });
          return;
        }
        const result = await pwWorker.matrix({
          url: body.url.trim(),
          profiles: body.profiles,
          waitMs: body.waitMs,
        });
        void pruneSnapshotsNow(result.items.map((it) => it.snapshot?.id)).catch(() => {});
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/pw/crawl") {
        const body = await readJsonBody(req);
        if (typeof body.url !== "string" || !body.url.trim()) {
          sendJson(res, 400, { error: "url is required" });
          return;
        }
        const result = await pwWorker.crawl({
          url: body.url.trim(),
          maxPages: body.maxPages,
          maxDepth: body.maxDepth,
          viewport: body.viewport,
          captureSnapshots: body.captureSnapshots !== false,
          steps: body.steps,
          waitMs: body.waitMs,
        });
        void pruneSnapshotsNow(result.pages.map((p) => p.snapshot?.id)).catch(() => {});
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/pw/auth") {
        const body = await readJsonBody(req);
        if (
          typeof body.url !== "string" ||
          !body.storageState ||
          typeof body.storageState !== "object"
        ) {
          sendJson(res, 400, { error: "url and storageState are required" });
          return;
        }
        const saved = await pwWorker.saveAuthState(body.url.trim(), body.storageState);
        sendJson(res, 200, saved);
        return;
      }

      if (method === "POST" && path === "/api/pw/verify") {
        const body = await readJsonBody(req);
        const exportId = typeof body.exportId === "string" ? body.exportId.trim() : "";
        const meta = exportId ? await readExportMeta(exportId) : null;
        if (!meta) {
          sendJson(res, 404, { error: "Export not found" });
          return;
        }
        const report = await pwWorker.verify({
          exportDir: join(exportsDir, exportId),
          meta,
          markIds: Array.isArray(body.markIds) ? body.markIds : undefined,
          waitMs: body.waitMs,
        });
        broadcastVerified(meta.boardKey || "", report);
        sendJson(res, 200, { ok: true, report });
        return;
      }
      if (method === "POST" && path === "/api/board/op") {
        const body = await readJsonBody(req);
        const profileId =
          typeof body.profileId === "string" && body.profileId
            ? body.profileId.slice(0, 80)
            : "default";
        const boardKey = typeof body.boardKey === "string" ? body.boardKey : "";
        const opId = typeof body.opId === "string" ? body.opId : "";
        const clientId = typeof body.clientId === "string" ? body.clientId : "";
        const clientSeq = typeof body.clientSeq === "number" ? body.clientSeq : 0;
        if (!boardKey || !body.op) {
          sendJson(res, 400, { error: "boardKey and op are required" });
          return;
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
          return;
        }
        if (!result) {
          sendJson(res, 404, { error: "Board not initialized" });
          return;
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
        return;
      }

      if (method === "GET" && path === "/api/agent/agents") {
        sendJson(res, 200, { agents: serializeAgents() });
        return;
      }

      if (method === "GET" && path === "/api/agent/links") {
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
        return;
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
        return;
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

        req.on("close", () => {
          clearInterval(timer);
          if (agents.get(id) === agent) {
            agents.delete(id);
            broadcastAgents();
          }
        });
        return;
      }

      if (method === "POST" && path === "/api/agent/bind") {
        const body = await readJsonBody(req);
        const boardKey = typeof body.boardKey === "string" ? body.boardKey : "";
        const agentId = typeof body.agentId === "string" && body.agentId ? body.agentId : null;
        const auto = body.auto === true;
        if (!boardKey) {
          sendJson(res, 400, { error: "boardKey is required" });
          return;
        }
        if (agentId && !agents.has(agentId)) {
          sendJson(res, 404, { error: "選択した Agent はすでに切断されています。" });
          return;
        }
        if (auto && agentId) {
          const target = agents.get(agentId);
          const boardAlreadyBound = [...agents.values()].some((a) => a.boundBoardKey === boardKey);
          if (boardAlreadyBound || target.boundBoardKey !== null || !target.autoBindEligible) {
            sendJson(res, 200, { ok: true, skipped: true, agents: serializeAgents() });
            return;
          }
          target.boundBoardKey = boardKey;
          target.boundSource = "AutoFallback";
          target.autoBindEligible = false;
          broadcastAgents();
          sendJson(res, 200, { ok: true, agents: serializeAgents() });
          return;
        }
        manualBind(boardKey, agentId);
        sendJson(res, 200, { ok: true, agents: serializeAgents() });
        return;
      }

      if (method === "GET" && path === "/api/agent/exports") {
        sendJson(res, 200, { exports: await listExports() });
        return;
      }

      if (method === "GET" && path.startsWith("/api/agent/exports/")) {
        const rest = path.slice("/api/agent/exports/".length);
        const afterMatch = /^([^/]+)\/after\/(\d+)\/([^/]+)$/.exec(rest);
        if (afterMatch) {
          const [, rawId, rev, rawFile] = afterMatch;
          const id = decodeURIComponent(rawId);
          const fileName = decodeURIComponent(rawFile);
          if (!VALID_ID.test(id)) {
            sendJson(res, 400, { error: "Invalid export id" });
            return;
          }
          const mime = fileName.endsWith(".png")
            ? "image/png"
            : fileName.endsWith(".json")
              ? "application/json; charset=utf-8"
              : null;
          if (!mime) {
            sendJson(res, 404, { error: "Not found" });
            return;
          }
          const targetDir = join(exportsDir, id, "verifications", `rev-${rev}`);
          await sendSafeFile(res, targetDir, join(targetDir, fileName), mime);
          return;
        }
        const beforeCropMatch = /^([^/]+)\/before-crop\/([^/]+)$/.exec(rest);
        if (beforeCropMatch) {
          const id = decodeURIComponent(beforeCropMatch[1]);
          const markId = decodeURIComponent(beforeCropMatch[2]);
          const meta = await readExportMeta(id);
          const surface = url.searchParams.get("surface");
          const crop = meta?.crops?.find(
            (c) =>
              c.markId === markId && (!surface || c.surfaceId == null || c.surfaceId === surface),
          );
          const targetPath =
            url.searchParams.get("clean") === "1" && crop?.cleanPath ? crop.cleanPath : crop?.path;
          if (!targetPath) {
            sendJson(res, 404, { error: "Crop not found" });
            return;
          }
          await sendSafeFile(res, join(exportsDir, id, "crops"), targetPath, "image/png");
          return;
        }
        const id = decodeURIComponent(rest);
        const meta = await readExportMeta(id);
        if (!meta) {
          sendJson(res, 404, { error: "Export not found" });
          return;
        }
        const prompt = await readFile(join(exportsDir, id, "prompt.md"), "utf8").catch(() => "");
        sendJson(res, 200, { meta, prompt });
        return;
      }

      if (method === "POST" && path === "/api/agent/exports") {
        const body = await readJsonBody(req);
        const prompt = typeof body.prompt === "string" ? body.prompt : "";
        if (!prompt.trim()) {
          sendJson(res, 400, { error: "prompt is required" });
          return;
        }
        const agentId = typeof body.agentId === "string" && body.agentId ? body.agentId : null;
        const targetAgent = agentId ? agents.get(agentId) : null;
        if (agentId && !targetAgent) {
          sendJson(res, 409, { error: "接続中の Agent が見つかりません。再接続してください。" });
          return;
        }

        const id = shortExportId();
        const dir = join(exportsDir, id);
        await mkdir(dir, { recursive: true });
        const promptPath = join(dir, "prompt.md");
        await writeFile(promptPath, prompt, "utf8");

        let hasImage = false;
        let imagePath = null;
        if (typeof body.imageBase64 === "string" && body.imageBase64) {
          const base64 = body.imageBase64.replace(/^data:image\/[a-z+.-]+;base64,/i, "");
          imagePath = join(dir, "image.png");
          await writeFile(imagePath, Buffer.from(base64, "base64"));
          hasImage = true;
        }

        const savedImages = [];
        if (Array.isArray(body.images) && body.images.length) {
          const imagesDir = join(dir, "images");
          await mkdir(imagesDir, { recursive: true });
          for (const [idx, item] of body.images.entries()) {
            if (!item || typeof item.data !== "string" || !item.data) continue;
            const mimeType = item.mimeType === "image/png" ? "image/png" : "image/jpeg";
            const ext = mimeType === "image/png" ? "png" : "jpg";
            const safeId =
              String(item.id || idx)
                .replace(/[^a-z0-9_-]/gi, "-")
                .slice(0, 40) || String(idx);
            const file = join(imagesDir, `${idx}-${safeId}.${ext}`);
            await writeFile(
              file,
              Buffer.from(item.data.replace(/^data:image\/[a-z+.-]+;base64,/i, ""), "base64"),
            );
            savedImages.push({
              id: String(item.id || safeId),
              label: typeof item.label === "string" ? item.label : safeId,
              mimeType,
              width: typeof item.width === "number" ? item.width : null,
              height: typeof item.height === "number" ? item.height : null,
              hasMarks: Boolean(item.hasMarks),
              path: file,
            });
            hasImage = true;
          }
        }

        const savedCrops = [];
        if (Array.isArray(body.crops) && body.crops.length) {
          const cropsDir = join(dir, "crops");
          await mkdir(cropsDir, { recursive: true });
          for (const [idx, item] of body.crops.entries()) {
            if (!item || typeof item.markId !== "string" || typeof item.data !== "string") continue;
            const safeMark =
              item.markId.replace(/[^a-z0-9_-]/gi, "-").slice(0, 64) || `mark-${idx}`;
            const file = join(cropsDir, `${idx}-${safeMark}.png`);
            await writeFile(
              file,
              Buffer.from(item.data.replace(/^data:image\/[a-z+.-]+;base64,/i, ""), "base64"),
            );
            let cleanPath = null;
            if (typeof item.cleanData === "string" && item.cleanData) {
              cleanPath = join(cropsDir, `clean-${idx}-${safeMark}.png`);
              await writeFile(
                cleanPath,
                Buffer.from(
                  item.cleanData.replace(/^data:image\/[a-z+.-]+;base64,/i, ""),
                  "base64",
                ),
              );
            }
            savedCrops.push({
              surfaceId: typeof item.surfaceId === "string" ? item.surfaceId : undefined,
              markId: item.markId,
              markNum: typeof item.markNum === "number" ? item.markNum : null,
              label: typeof item.label === "string" ? item.label : "",
              mimeType: "image/png",
              width: typeof item.width === "number" ? item.width : null,
              height: typeof item.height === "number" ? item.height : null,
              path: file,
              cleanPath,
            });
          }
        }

        const marks = Array.isArray(body.marks)
          ? body.marks
              .filter((m) => m && typeof m.id === "string")
              .map((m) => ({
                id: m.id,
                num: typeof m.num === "number" ? m.num : null,
                body: typeof m.body === "string" ? m.body : "",
              }))
          : [];

        const recipes = Array.isArray(body.recipes)
          ? body.recipes.filter((r) => r && typeof r.url === "string")
          : [];
        const markDetails = Array.isArray(body.markDetails)
          ? body.markDetails.filter((m) => m && typeof m.id === "string")
          : [];
        const diagnostics = Array.isArray(body.diagnostics) ? body.diagnostics : [];

        const exportSeq = nextExportSeq();
        const meta = {
          id,
          exportSeq,
          createdAt: new Date().toISOString(),
          origin: requestOrigin(req),
          boardKey: typeof body.boardKey === "string" ? body.boardKey : "",
          workspaceUrl: typeof body.workspaceUrl === "string" ? body.workspaceUrl : "",
          project: typeof body.project === "string" ? body.project : "",
          preferred: typeof body.preferred === "string" ? body.preferred : null,
          markIds: marks.map((m) => m.id),
          marks,
          markDetails,
          recipes,
          diagnostics,
          agentId: targetAgent ? targetAgent.id : null,
          agentName: targetAgent ? targetAgent.name : null,
          hasImage,
          promptPath,
          imagePath,
          images: savedImages,
          crops: savedCrops,
          latestVerificationRev: 0,
          latestVerification: null,
        };
        await writeFile(join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");

        const instruction = makeDispatchInstruction(id);
        let dispatched = false;
        if (targetAgent) {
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
            return;
          }
          targetAgent.busy = true;
          targetAgent.lastExportId = id;
          broadcastAgents();
        }

        sendJson(res, 200, {
          id,
          exportSeq,
          dispatched,
          agent: targetAgent ? serializeAgent(targetAgent) : null,
          instruction,
          promptPath,
          imagePath,
        });
        return;
      }

      if (method === "GET" && path === "/api/agent/status") {
        const boardKey = url.searchParams.get("boardKey") ?? "";
        const all = await readUpdates();
        const updates = boardKey ? all.filter((u) => !u.boardKey || u.boardKey === boardKey) : all;
        sendJson(res, 200, { agents: serializeAgents(), updates });
        return;
      }

      if (method === "POST" && path === "/api/agent/status") {
        const body = await readJsonBody(req);
        const status = typeof body.status === "string" ? body.status : "";
        if (!VALID_STATUS.has(status)) {
          sendJson(res, 400, { error: 'status must be "doing" or "done"' });
          return;
        }
        const exportId = typeof body.exportId === "string" ? body.exportId : "";
        const meta = exportId ? await readExportMeta(exportId) : null;
        const boardKey =
          (typeof body.boardKey === "string" && body.boardKey) || meta?.boardKey || "";
        const markIds = Array.isArray(body.markIds)
          ? body.markIds.filter((x) => typeof x === "string" && x.trim())
          : (meta?.markIds ?? []);
        if (!markIds.length) {
          sendJson(res, 400, { error: "markIds (or valid exportId) are required" });
          return;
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
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      const code = typeof error?.status === "number" ? error.status : 500;
      sendJson(res, code, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  return { middleware, attachWebSocket, rootDir };
}
