// On-demand Playwright Worker implementing model/PlaywrightEngine.tla:
//   - Bounded page concurrency (<= maxPages) with FIFO queue
//   - Lazy Chromium startup + automatic idle shutdown (no zombie browser)
//   - Crash recovery (fails running jobs cleanly, resets activePages to 0)
//   - Atomic file persistence (temp + rename) for Universal Snapshots & Before/After Verifications
//   - Monotonic verification revisions (stale jobs never regress verifiedRev)
import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { VALID_RESOURCE_ID, writeAtomic } from "./fs-utils.mjs";
import { crawlVisit, dedupDiagnostics } from "./pw-geometry.mjs";
import { collectDomMapAndA11y, runReplaySteps } from "./pw-page-scripts.mjs";
import { buildMatrixProfiles } from "./pw-profiles.mjs";
import { runVerificationJob } from "./pw-verify.mjs";

const DEFAULT_MAX_PAGES = 2;
const DEFAULT_IDLE_MS = 3 * 60 * 1000;
const NAV_TIMEOUT_MS = 20_000;
const DEFAULT_JOB_TIMEOUT_MS = 35_000;

function normalizeUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw Object.assign(new Error("Only http(s) URLs are supported"), { status: 400 });
  }
  return u.href;
}

function originHash(rawUrl) {
  try {
    const origin = new URL(rawUrl).origin;
    return createHash("sha256").update(origin).digest("hex").slice(0, 16);
  } catch {
    return "default";
  }
}

function clampViewport(vp) {
  const width = Math.min(8192, Math.max(240, Math.round(Number(vp?.width) || 1280)));
  const height = Math.min(8192, Math.max(240, Math.round(Number(vp?.height) || 800)));
  return { width, height };
}

function shortId() {
  return randomBytes(4).toString("hex");
}

async function fileExists(p) {
  if (!p) return false;
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function resolveChromeExecutable(chromium) {
  if (process.env.SCOPE_CHROME && (await fileExists(process.env.SCOPE_CHROME))) {
    return process.env.SCOPE_CHROME;
  }
  try {
    const bundled = chromium.executablePath();
    if (await fileExists(bundled)) return bundled;
  } catch {
    /* Bundled binary not installed; fall back to system browsers. */
  }
  const pathDirs = (process.env.PATH || "").split(":").filter(Boolean);
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
  for (const dir of pathDirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (await fileExists(candidate)) return candidate;
    }
  }
  const fallbacks = [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const candidate of fallbacks) {
    if (await fileExists(candidate)) return candidate;
  }
  return undefined;
}

async function loadPlaywright() {
  for (const pkg of ["playwright-core", "@playwright/test", "playwright"]) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod.chromium;
    } catch {
      /* Try next package candidate. */
    }
  }
  throw Object.assign(
    new Error(
      "Playwright が見つかりません。npm ci と npx playwright install chromium（または SCOPE_CHROME 設定）を確認してください。",
    ),
    { status: 503 },
  );
}

export function createPlaywrightWorker(options = {}) {
  const maxPages = Math.max(1, Number(options.maxPages) || DEFAULT_MAX_PAGES);
  const idleTimeoutMs = Math.max(5_000, Number(options.idleTimeoutMs) || DEFAULT_IDLE_MS);
  const jobTimeoutMs = Math.max(5_000, Number(options.jobTimeoutMs) || DEFAULT_JOB_TIMEOUT_MS);
  const runtimeDir = resolve(options.runtimeDir ?? ".scope-local");
  const snapshotsDir = resolve(options.snapshotsDir ?? join(runtimeDir, "snapshots"));
  const authDir = join(
    process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
    "scope",
    "pw-auth",
    createHash("sha256").update(runtimeDir).digest("hex"),
  );
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};

  /** @type {"Stopped" | "Starting" | "Idle" | "Busy" | "Crashed"} */
  let workerState = "Stopped";
  /** @type {Set<{ id: string }>} */
  const activeSlots = new Set();
  /** @type {import("@playwright/test").Browser | null} */
  let browser = null;
  /** @type {Promise<import("@playwright/test").Browser> | null} */
  let launchPromise = null;
  let idleTimer = null;
  /** @type {string | null} */
  let detectedChromePath = process.env.SCOPE_CHROME || null;
  // Eagerly resolve system Chrome path without launching a browser so /api/pw/status reports reality.
  void loadPlaywright()
    .then((c) => resolveChromeExecutable(c))
    .then((p) => {
      if (p) detectedChromePath = p;
    })
    .catch(() => {});
  /** @type {Array<{ id: string, kind: string, fn: (b: any, jobContexts: Set<any>) => Promise<any>, resolve: Function, reject: Function }>} */
  const queue = [];
  /** @type {Map<string, number>} */
  const latestVerifyRevs = new Map();
  const verificationWrites = new Map();

  function emitJob(payload) {
    try {
      onEvent("pw.job", payload);
    } catch {
      /* Ignore listener errors. */
    }
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleShutdown() {
    clearIdleTimer();
    if (workerState !== "Idle" || activeSlots.size > 0 || queue.length > 0) return;
    idleTimer = setTimeout(() => {
      void shutdown();
    }, idleTimeoutMs);
    if (typeof idleTimer.unref === "function") idleTimer.unref();
  }

  async function ensureBrowser() {
    if (browser && browser.isConnected()) return browser;
    if (launchPromise) return await launchPromise;
    clearIdleTimer();
    workerState = "Starting";
    launchPromise = (async () => {
      try {
        const chromium = await loadPlaywright();
        const launchOptions = { headless: true };
        const executablePath = await resolveChromeExecutable(chromium);
        if (executablePath) {
          detectedChromePath = executablePath;
          launchOptions.executablePath = executablePath;
        }
        const launched = await chromium.launch(launchOptions);
        launched.on("disconnected", () => {
          if (browser === launched) {
            browser = null;
            workerState = "Crashed";
            activeSlots.clear();
            clearIdleTimer();
            // WorkerRecover: return to Stopped immediately after cleanup.
            workerState = "Stopped";
          }
        });
        browser = launched;
        workerState = activeSlots.size > 0 ? "Busy" : "Idle";
        return launched;
      } catch (err) {
        browser = null;
        workerState = "Stopped";
        throw err;
      } finally {
        launchPromise = null;
      }
    })();
    return await launchPromise;
  }

  function pumpQueue() {
    while (activeSlots.size < maxPages && queue.length > 0) {
      const job = queue.shift();
      const slot = { id: job.id };
      activeSlots.add(slot);
      workerState = "Busy";
      clearIdleTimer();
      emitJob({ jobId: job.id, kind: job.kind, state: "Running" });
      void (async () => {
        const jobContexts = new Set();
        let timeoutHandle = null;
        try {
          const b = await ensureBrowser();
          const result = await Promise.race([
            job.fn(b, jobContexts),
            new Promise((_, reject) => {
              timeoutHandle = setTimeout(() => {
                for (const ctx of jobContexts) {
                  void ctx.close().catch(() => {});
                }
                jobContexts.clear();
                reject(
                  Object.assign(
                    new Error(`Playwright ${job.kind} がタイムアウトしました (${jobTimeoutMs}ms)`),
                    { status: 504 },
                  ),
                );
              }, jobTimeoutMs);
              if (typeof timeoutHandle.unref === "function") timeoutHandle.unref();
            }),
          ]);
          emitJob({ jobId: job.id, kind: job.kind, state: "Done" });
          job.resolve(result);
        } catch (err) {
          emitJob({
            jobId: job.id,
            kind: job.kind,
            state: "Failed",
            error: err instanceof Error ? err.message : String(err),
          });
          job.reject(err);
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          for (const ctx of jobContexts) {
            void ctx.close().catch(() => {});
          }
          jobContexts.clear();
          activeSlots.delete(slot);
          if (browser && browser.isConnected()) {
            workerState = activeSlots.size === 0 ? "Idle" : "Busy";
          } else {
            workerState = "Stopped";
          }
          if (queue.length > 0) pumpQueue();
          else scheduleIdleShutdown();
        }
      })();
    }
  }

  function enqueue(kind, fn) {
    const id = shortId();
    emitJob({ jobId: id, kind, state: "Queued" });
    return new Promise((resolve, reject) => {
      queue.push({ id, kind, fn, resolve, reject });
      pumpQueue();
    });
  }

  async function resolveStorageState(rawUrl) {
    const name = `${originHash(rawUrl)}.json`;
    const file = join(authDir, name);
    if (await fileExists(file)) return file;
    const legacy = join(runtimeDir, "pw-auth", name);
    return (await fileExists(legacy)) ? legacy : undefined;
  }

  async function visitPage(b, opts, jobContexts) {
    const url = normalizeUrl(opts.url);
    const viewport = clampViewport(opts.viewport);
    const colorScheme = opts.colorScheme === "dark" ? "dark" : "light";
    const storageState = await resolveStorageState(url);
    const context = await b.newContext({
      viewport,
      colorScheme,
      deviceScaleFactor: 1,
      storageState,
    });
    jobContexts?.add(context);
    const page = await context.newPage();
    const rawDiagnostics = [];
    page.on("console", (msg) => {
      const type = msg.type();
      if (type === "error" || type === "warning") {
        rawDiagnostics.push({
          severity: type === "error" ? "error" : "warning",
          kind: "console",
          message: msg.text(),
          selector: null,
        });
      }
    });
    page.on("pageerror", (err) => {
      rawDiagnostics.push({
        severity: "error",
        kind: "console",
        message: err?.message || String(err),
        selector: null,
      });
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        rawDiagnostics.push({
          severity: res.status() >= 500 ? "error" : "warning",
          kind: "network",
          message: `HTTP ${res.status()} ${res.url()}`,
          url: res.url(),
          status: res.status(),
          selector: null,
        });
      }
    });
    page.on("requestfailed", (req) => {
      rawDiagnostics.push({
        severity: "error",
        kind: "network",
        message: `Request failed: ${req.url()} (${req.failure()?.errorText || "network error"})`,
        url: req.url(),
        selector: null,
      });
    });

    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
      await page
        .waitForLoadState("networkidle", { timeout: opts.lightweight ? 1200 : 4000 })
        .catch(() => {});
      const stepErrors = await runReplaySteps(page, opts.steps);
      if (opts.scroll && (opts.scroll.x || opts.scroll.y)) {
        await page.evaluate(
          ([x, y]) => window.scrollTo(x, y),
          [Math.max(0, Number(opts.scroll.x) || 0), Math.max(0, Number(opts.scroll.y) || 0)],
        );
      }
      const waitMs = Math.min(
        3000,
        Math.max(0, Number(opts.waitMs) || (opts.lightweight ? 80 : 180)),
      );
      if (waitMs > 0) await page.waitForTimeout(waitMs);

      let inspected;
      let pngBuffer;
      if (opts.lightweight) {
        pngBuffer = await page.screenshot({
          type: "png",
          fullPage: Boolean(opts.fullPage),
        });
        const meta = await page
          .evaluate(() => ({
            href: location.href,
            title: document.title,
            scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
          }))
          .catch(() => ({ href: url, title: "", scroll: { x: 0, y: 0 } }));
        inspected = { ...meta, domMap: [], links: [], a11y: [] };
      } else {
        inspected = await collectDomMapAndA11y(page);
        pngBuffer = await page.screenshot({
          type: "png",
          fullPage: Boolean(opts.fullPage),
        });
        // If animated/moving elements shifted between DOM collection and screenshot, re-collect once
        // after screenshot so DOM map matches the captured frame.
        const postCheck = await collectDomMapAndA11y(page);
        const drifted =
          postCheck.domMap?.length === inspected.domMap?.length &&
          postCheck.domMap?.some((n, i) => {
            const prev = inspected.domMap[i];
            return (
              prev &&
              prev.selector === n.selector &&
              (Math.abs(prev.rect.x - n.rect.x) > 2 || Math.abs(prev.rect.y - n.rect.y) > 2)
            );
          });
        if (drifted) {
          inspected = postCheck;
        }
      }
      const pngDims =
        pngBuffer.length >= 24 && pngBuffer[0] === 0x89 && pngBuffer[1] === 0x50
          ? { width: pngBuffer.readUInt32BE(16), height: pngBuffer.readUInt32BE(20) }
          : viewport;
      const diagnostics = dedupDiagnostics([...rawDiagnostics, ...(inspected.a11y ?? [])]);
      return {
        pngBuffer,
        viewport,
        imageSize: opts.fullPage ? pngDims : viewport,
        colorScheme,
        finalUrl: inspected.href || url,
        title: inspected.title || "",
        scroll: inspected.scroll || { x: 0, y: 0 },
        steps: Array.isArray(opts.steps) && opts.steps.length ? opts.steps : undefined,
        domMap: inspected.domMap || [],
        links: inspected.links || [],
        diagnostics,
        stepErrors,
      };
    } finally {
      jobContexts?.delete(context);
      await context.close().catch(() => {});
    }
  }

  async function capture(opts) {
    return await enqueue("Capture", async (b, jobContexts) => {
      const res = await visitPage(b, opts, jobContexts);
      return {
        dataUrl: "data:image/png;base64," + res.pngBuffer.toString("base64"),
        width: res.imageSize?.width ?? res.viewport.width,
        height: res.imageSize?.height ?? res.viewport.height,
        viewportWidth: res.viewport.width,
        viewportHeight: res.viewport.height,
        finalUrl: res.finalUrl,
        title: res.title,
        scroll: res.scroll,
        diagnostics: res.diagnostics,
        stepErrors: res.stepErrors,
      };
    });
  }

  async function persistSnapshot(res, rawUrl) {
    const id = shortId();
    const dir = join(snapshotsDir, id);
    await mkdir(dir, { recursive: true });
    const capturedAt = new Date().toISOString();
    const meta = {
      id,
      url: res.finalUrl || rawUrl,
      ...(rawUrl && rawUrl !== res.finalUrl ? { startUrl: rawUrl } : {}),
      title: res.title,
      width: res.viewport.width,
      height: res.viewport.height,
      colorScheme: res.colorScheme,
      scroll: res.scroll,
      ...(res.steps?.length ? { steps: res.steps } : {}),
      capturedAt,
      imageUrl: `/api/pw/snapshots/${id}/image.png`,
      domMapUrl: `/api/pw/snapshots/${id}/dom-map.json`,
      diagnosticsUrl: `/api/pw/snapshots/${id}/diagnostics.json`,
      diagnosticsCount: res.diagnostics.length,
      errorCount: res.diagnostics.filter((d) => d.severity === "error").length,
    };
    await writeAtomic(join(dir, "image.png"), res.pngBuffer);
    await writeAtomic(join(dir, "dom-map.json"), JSON.stringify(res.domMap), "utf8");
    await writeAtomic(
      join(dir, "diagnostics.json"),
      JSON.stringify(res.diagnostics, null, 2),
      "utf8",
    );
    await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
    return { meta, diagnostics: res.diagnostics, links: res.links, stepErrors: res.stepErrors };
  }

  async function snapshot(opts) {
    return await enqueue("Snapshot", async (b, jobContexts) => {
      const res = await visitPage(b, opts, jobContexts);
      return await persistSnapshot(res, opts.url);
    });
  }

  async function matrix(opts) {
    const url = normalizeUrl(opts.url);
    const profiles =
      Array.isArray(opts.profiles) && opts.profiles.length
        ? opts.profiles.slice(0, 12)
        : buildMatrixProfiles();
    const items = [];
    for (const profile of profiles) {
      const created = await snapshot({
        url,
        viewport: profile.viewport,
        colorScheme: profile.colorScheme,
        steps: profile.steps,
        waitMs: opts.waitMs,
      });
      items.push({
        profileId: profile.id || shortId(),
        name: profile.name || `${created.meta.width}×${created.meta.height}`,
        url: created.meta.url,
        snapshot: created.meta,
        diagnostics: created.diagnostics,
        stepErrors: created.stepErrors ?? [],
      });
    }
    return { url, items };
  }

  async function crawl(opts) {
    const startUrl = normalizeUrl(opts.url);
    const maxPages = Math.min(12, Math.max(1, Number(opts.maxPages) || 6));
    const rawDepth = opts.maxDepth;
    const parsedDepth =
      rawDepth === undefined || rawDepth === null || rawDepth === "" ? 1 : Number(rawDepth);
    const maxDepth = Math.min(2, Math.max(0, Number.isFinite(parsedDepth) ? parsedDepth : 1));
    const viewport = clampViewport(opts.viewport);
    const captureSnapshots = opts.captureSnapshots !== false;

    return await enqueue("Capture", async (b, jobContexts) => {
      let state = { visited: [], edges: [], maxPages };
      const bfs = [{ url: startUrl, depth: 0 }];
      const queued = new Set([startUrl]);
      const redirectMap = new Map();
      const pages = [];

      while (bfs.length > 0 && state.visited.length < maxPages) {
        const current = bfs.shift();
        if (state.visited.includes(current.url)) continue;
        let res;
        try {
          res = await visitPage(
            b,
            { url: current.url, viewport, waitMs: opts.waitMs ?? 150, steps: opts.steps },
            jobContexts,
          );
        } catch {
          continue;
        }
        const canonical = res.finalUrl || current.url;
        redirectMap.set(current.url, canonical);
        if (state.visited.includes(canonical)) continue;
        state = crawlVisit(state, canonical, res.links);
        let snapMeta = null;
        if (captureSnapshots) {
          const saved = await persistSnapshot(res, current.url);
          snapMeta = saved.meta;
        }
        pages.push({
          url: canonical,
          title: res.title,
          links: res.links,
          snapshot: snapMeta,
          diagnosticsCount: res.diagnostics.length,
          stepErrors: res.stepErrors ?? [],
        });
        if (current.depth < maxDepth) {
          for (const link of res.links) {
            if (!queued.has(link.href) && state.visited.length + bfs.length < maxPages * 2) {
              queued.add(link.href);
              bfs.push({ url: link.href, depth: current.depth + 1 });
            }
          }
        }
      }

      const visitedSet = new Set(state.visited);
      const seenEdgePairs = new Set();
      const edges = [];
      for (const e of state.edges) {
        const from = redirectMap.get(e.from) ?? e.from;
        const to = redirectMap.get(e.to) ?? e.to;
        if (from === to || !visitedSet.has(from) || !visitedSet.has(to)) continue;
        const pair = `${from}->${to}`;
        if (seenEdgePairs.has(pair)) continue;
        seenEdgePairs.add(pair);
        edges.push({ ...e, from, to });
      }
      return { startUrl, pages, edges };
    });
  }

  async function verify(opts) {
    const { exportDir, meta } = opts;
    if (!meta || !exportDir) {
      throw Object.assign(new Error("exportDir and meta are required"), { status: 400 });
    }
    const exportId = meta.id;
    const prevRev = Math.max(
      latestVerifyRevs.get(exportId) ?? 0,
      Number(meta.latestVerificationRev) || 0,
    );
    const jobRev = prevRev + 1;
    latestVerifyRevs.set(exportId, jobRev);

    return await enqueue("Verify", async (b, jobContexts) =>
      runVerificationJob({
        browser: b,
        jobContexts,
        exportDir,
        meta,
        jobRev,
        markIds: opts.markIds,
        waitMs: opts.waitMs,
        visitPage,
        verificationWrites,
      }),
    );
  }

  async function deleteSnapshot(id) {
    if (typeof id !== "string" || !VALID_RESOURCE_ID.test(id)) return false;
    const target = resolve(snapshotsDir, id);
    if (!target.startsWith(snapshotsDir + sep)) return false;
    await rm(target, { recursive: true, force: true });
    return true;
  }

  async function pruneSnapshots(keepIds = new Set(), opts = {}) {
    const maxUnreferenced = Math.max(0, Number(opts.maxUnreferenced ?? 24));
    const maxAgeMs = Math.max(0, Number(opts.maxAgeMs ?? 6 * 3600 * 1000));
    let entries = [];
    try {
      entries = await readdir(snapshotsDir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === "ENOENT") return { removed: 0, kept: 0 };
      throw err;
    }
    const now = Date.now();
    const unreferenced = [];
    let kept = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || !VALID_RESOURCE_ID.test(entry.name)) continue;
      if (keepIds.has(entry.name)) {
        kept++;
        continue;
      }
      const dir = join(snapshotsDir, entry.name);
      const info = await stat(dir).catch(() => null);
      unreferenced.push({ id: entry.name, dir, mtimeMs: info?.mtimeMs ?? 0 });
    }
    unreferenced.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let removed = 0;
    for (let i = 0; i < unreferenced.length; i++) {
      const item = unreferenced[i];
      const expired = maxAgeMs > 0 && now - item.mtimeMs > maxAgeMs;
      if (i >= maxUnreferenced || expired) {
        await rm(item.dir, { recursive: true, force: true }).catch(() => {});
        removed++;
      } else {
        kept++;
      }
    }
    return { removed, kept };
  }

  async function saveAuthState(rawUrl, storageState) {
    const normalized = normalizeUrl(rawUrl);
    await mkdir(authDir, { recursive: true, mode: 0o700 });
    const file = join(authDir, `${originHash(normalized)}.json`);
    await writeAtomic(file, JSON.stringify(storageState, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    return { origin: new URL(normalized).origin, saved: true };
  }

  async function shutdown() {
    clearIdleTimer();
    const b = browser;
    browser = null;
    if (b) {
      await b.close().catch(() => {});
    }
    activeSlots.clear();
    workerState = "Stopped";
  }

  function status() {
    return {
      workerState,
      activePages: activeSlots.size,
      maxPages,
      queued: queue.length,
      chromePath: detectedChromePath,
    };
  }

  return {
    status,
    capture,
    snapshot,
    matrix,
    crawl,
    verify,
    deleteSnapshot,
    pruneSnapshots,
    saveAuthState,
    shutdown,
    snapshotsDir,
  };
}
