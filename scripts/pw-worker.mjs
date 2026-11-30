// On-demand Playwright Worker implementing model/PlaywrightEngine.tla:
//   - Bounded page concurrency (<= maxPages) with FIFO queue
//   - Lazy Chromium startup + automatic idle shutdown (no zombie browser)
//   - Crash recovery (fails running jobs cleanly, resets activePages to 0)
//   - Atomic file persistence (temp + rename) for Universal Snapshots & Before/After Verifications
//   - Monotonic verification revisions (stale jobs never regress verifiedRev)
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { verificationSurface } from "./verification.mjs";
import { buildCropRect, crawlVisit, dedupDiagnostics } from "./pw-geometry.mjs";

const DEFAULT_MAX_PAGES = 2;
const DEFAULT_IDLE_MS = 3 * 60 * 1000;
const NAV_TIMEOUT_MS = 20_000;
const DEFAULT_JOB_TIMEOUT_MS = 35_000;
const VALID_SNAPSHOT_ID = /^[a-z0-9][a-z0-9_-]{1,63}$/i;

async function writeAtomic(filePath, data, options) {
  const temp = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temp, data, options);
  await rename(temp, filePath);
}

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

async function collectDomMapAndA11y(page, maxNodes = 600) {
  return await page.evaluate((limit) => {
    const round = Math.round;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    function selectorFor(el) {
      const path = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          const idSel = "#" + CSS.escape(node.id);
          if (document.querySelectorAll(idSel).length === 1) {
            path.unshift(idSel);
            break;
          }
        }
        const tag = node.localName;
        const siblings = [...(node.parentElement?.children || [])].filter(
          (s) => s.localName === tag,
        );
        path.unshift(
          tag + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")" : ""),
        );
        if (node.hasAttribute("data-scope-component")) {
          const val = node.getAttribute("data-scope-component") || "";
          const sel = '[data-scope-component="' + CSS.escape(val) + '"]';
          if (val && document.querySelectorAll(sel).length === 1) {
            path[0] = sel;
            break;
          }
        }
      }
      return path.join(" > ");
    }

    function isNodeVisibleForA11y(node) {
      if (!node || node.nodeType !== 1) return true;
      if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return false;
      const st = getComputedStyle(node);
      return st.display !== "none" && st.visibility !== "hidden";
    }

    function visibleTextContent(root) {
      if (!root) return "";
      let text = "";
      const walk = (n) => {
        if (n.nodeType === 3) {
          text += n.textContent || "";
          return;
        }
        if (n.nodeType !== 1 || !isNodeVisibleForA11y(n)) return;
        if (n.localName === "img") {
          const alt = (n.getAttribute("alt") || "").trim();
          if (alt) text += " " + alt + " ";
          return;
        }
        for (const child of n.childNodes) walk(child);
      };
      walk(root);
      return text.replace(/\s+/g, " ").trim();
    }

    function accessibleName(el) {
      const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
      if (labelledBy) {
        const parts = labelledBy
          .split(/\s+/)
          .map((id) => {
            const ref = document.getElementById(id);
            return ref ? visibleTextContent(ref) : "";
          })
          .filter(Boolean);
        if (parts.length) return parts.join(" ");
      }
      const ariaLabel = (el.getAttribute("aria-label") || "").trim();
      if (ariaLabel) return ariaLabel;
      const content = visibleTextContent(el);
      if (content) return content;
      const title = (el.getAttribute("title") || "").trim();
      if (title) return title;
      return "";
    }

    function isFixedPosition(el) {
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (getComputedStyle(node).position === "fixed") return true;
      }
      return false;
    }

    function isOccluded(el, rect) {
      const x1 = Math.max(0, rect.left);
      const y1 = Math.max(0, rect.top);
      const x2 = Math.min(vw - 1, rect.right - 0.5);
      const y2 = Math.min(vh - 1, rect.bottom - 0.5);
      if (x2 < x1 || y2 < y1) return true;
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const qx = (x2 - x1) * 0.25;
      const qy = (y2 - y1) * 0.25;
      const samples = [
        [cx, cy],
        [x1 + qx, y1 + qy],
        [x2 - qx, y1 + qy],
        [x1 + qx, y2 - qy],
        [x2 - qx, y2 - qy],
      ];
      for (const [sx, sy] of samples) {
        const top = document.elementFromPoint(sx, sy);
        if (top && (top === el || el.contains(top))) return false;
      }
      return true;
    }

    function parseRgb(str) {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(
        str || "",
      );
      if (!m) return null;
      return {
        r: Number(m[1]),
        g: Number(m[2]),
        b: Number(m[3]),
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }

    function luminance(c) {
      const ch = [c.r, c.g, c.b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    }

    function contrastRatio(fg, bg) {
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    function effectiveBg(el) {
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const c = parseRgb(getComputedStyle(cur).backgroundColor);
        if (c && c.a > 0.2) return c;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    }

    const domMap = [];
    const a11y = [];
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const tag = el.localName;
      if (tag === "script" || tag === "style" || tag === "meta" || tag === "link" || tag === "head")
        continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh) continue;
      const css = getComputedStyle(el);
      if (css.display === "none" || css.visibility === "hidden" || Number(css.opacity) === 0)
        continue;

      const selector = selectorFor(el);
      const box = {
        x: round(rect.x),
        y: round(rect.y),
        width: round(rect.width),
        height: round(rect.height),
      };

      if (domMap.length < limit) {
        const occluded = isOccluded(el, rect);
        const fixed = isFixedPosition(el) || undefined;
        domMap.push({
          selector,
          tag,
          rect: box,
          display: css.display,
          layout: css.display.includes("grid")
            ? css.gridTemplateColumns
            : css.display.includes("flex")
              ? css.flexDirection + " / " + css.alignItems
              : "",
          gap: css.gap,
          padding: css.padding,
          margin: css.margin,
          font: css.fontSize + " / " + css.lineHeight,
          color: css.color,
          source: el.closest("[data-scope-source]")?.getAttribute("data-scope-source") || undefined,
          ...(occluded ? { occluded: true } : {}),
          ...(fixed ? { fixed: true } : {}),
        });
      }

      if (a11y.length < 40) {
        if (
          tag === "img" &&
          !el.hasAttribute("alt") &&
          el.getAttribute("role") !== "presentation"
        ) {
          a11y.push({
            severity: "warning",
            kind: "a11y",
            message: "<img> に alt 属性がありません",
            selector,
            rect: box,
          });
        }
        if ((tag === "button" || tag === "a") && !accessibleName(el)) {
          a11y.push({
            severity: "error",
            kind: "a11y",
            message: `<${tag}> にアクセシブルな名前（テキストまたは aria-label）がありません`,
            selector,
            rect: box,
          });
        }
        if (
          (tag === "input" || tag === "select" || tag === "textarea") &&
          el.getAttribute("type") !== "hidden" &&
          !el.getAttribute("aria-label") &&
          !el.getAttribute("aria-labelledby") &&
          !(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) &&
          !el.closest("label")
        ) {
          a11y.push({
            severity: "warning",
            kind: "a11y",
            message: `<${tag}> に紐づく <label> または aria-label がありません`,
            selector,
            rect: box,
          });
        }
        const directText = [...el.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent || "")
          .join("")
          .trim();
        if (directText.length >= 2) {
          const fg = parseRgb(css.color);
          const bg = effectiveBg(el);
          if (fg && bg) {
            const ratio = contrastRatio(fg, bg);
            const sizePx = parseFloat(css.fontSize) || 14;
            const threshold = sizePx >= 18.66 ? 3.0 : 4.5;
            if (ratio < threshold) {
              a11y.push({
                severity: "warning",
                kind: "a11y",
                message: `文字コントラスト比が低めです (${ratio.toFixed(2)}:1 < ${threshold}:1)`,
                selector,
                rect: box,
              });
            }
          }
        }
      }
    }

    const links = [];
    const origin = location.origin;
    const seenHref = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      const raw = (a.getAttribute("href") || "").trim();
      if (
        !raw ||
        raw === "#" ||
        raw.startsWith("mailto:") ||
        raw.startsWith("tel:") ||
        raw.startsWith("javascript:")
      )
        continue;
      let resolved;
      try {
        resolved = new URL(raw, location.href);
      } catch {
        continue;
      }
      if (resolved.origin !== origin) continue;
      if (seenHref.has(resolved.href)) continue;
      seenHref.add(resolved.href);
      const text = (a.textContent || "").replace(/\s+/g, " ").trim();
      const aria = (a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      const picked = text && text.length <= 22 ? text : aria || text;
      const label = picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
      const aside = a.closest("aside");
      const nav = a.closest("nav");
      const globalNav =
        !!a.closest(".wf-sidebar") ||
        (!!aside && !aside.closest("main") && aside.querySelectorAll("a[href]").length >= 3) ||
        (!!nav && nav.querySelectorAll("a[href]").length >= 3);
      links.push({ href: resolved.href, label, globalNav });
    }

    return {
      domMap,
      a11y,
      links,
      scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
      href: location.href,
      title: document.title || "",
    };
  }, maxNodes);
}

async function runReplaySteps(page, steps) {
  const stepErrors = [];
  if (!Array.isArray(steps) || !steps.length) return stepErrors;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== "object") continue;
    try {
      if (step.action === "click" && typeof step.selector === "string") {
        await page.locator(step.selector).first().click({ timeout: 5000 });
      } else if (
        step.action === "fill" &&
        typeof step.selector === "string" &&
        typeof step.value === "string"
      ) {
        await page.locator(step.selector).first().fill(step.value, { timeout: 5000 });
      } else if (step.action === "wait" && typeof step.ms === "number") {
        await page.waitForTimeout(Math.min(5000, Math.max(0, step.ms)));
      } else if (step.action === "scroll") {
        const sx = Math.max(0, Number(step.x) || 0);
        const sy = Math.max(0, Number(step.y) || 0);
        await page.evaluate(([x, y]) => window.scrollTo(x, y), [sx, sy]);
      }
    } catch (err) {
      stepErrors.push({
        index: i,
        action: String(step.action || "unknown"),
        selector: typeof step.selector === "string" ? step.selector : undefined,
        message: err instanceof Error ? err.message.split("\n")[0] : String(err),
      });
    }
  }
  return stepErrors;
}

async function renderDiffsInPage(browser, items, afterBase64, jobContexts) {
  if (!items.length) return [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  jobContexts?.add(ctx);
  const page = await ctx.newPage();
  try {
    return await page.evaluate(
      async ({ afterB64, batch }) => {
        function loadImg(b64) {
          return new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = () => rej(new Error("Image decode failed"));
            img.src = b64.startsWith("data:") ? b64 : "data:image/png;base64," + b64;
          });
        }
        const afterImg = await loadImg(afterB64);
        const natW = afterImg.naturalWidth || 1;
        const natH = afterImg.naturalHeight || 1;
        const results = [];

        for (const item of batch) {
          const { beforeB64, cropRect, markOverlay } = item;
          const left = cropRect ? cropRect.left : 0;
          const top = cropRect ? cropRect.top : 0;
          const srcW = cropRect ? cropRect.width : natW;
          const srcH = cropRect ? cropRect.height : natH;
          const scale = Math.min(1, 960 / srcW, 720 / srcH);
          const outW = Math.max(1, Math.round(srcW * scale));
          const outH = Math.max(1, Math.round(srcH * scale));

          // Clean (unannotated) After crop for accurate pixel diff.
          const rawAfter = document.createElement("canvas");
          rawAfter.width = outW;
          rawAfter.height = outH;
          const rctx = rawAfter.getContext("2d");
          rctx.fillStyle = "white";
          rctx.fillRect(0, 0, outW, outH);
          rctx.drawImage(afterImg, left, top, srcW, srcH, 0, 0, outW, outH);

          // Display After crop (with optional subtle mark outline).
          const afterCanvas = document.createElement("canvas");
          afterCanvas.width = outW;
          afterCanvas.height = outH;
          const actx = afterCanvas.getContext("2d");
          actx.drawImage(rawAfter, 0, 0);

          if (markOverlay) {
            const sx = (p) => ((p.x * natW - left) / srcW) * outW;
            const sy = (p) => ((p.y * natH - top) / srcH) * outH;
            actx.strokeStyle = markOverlay.color || "#7652df";
            actx.lineWidth = 3;
            const ax = sx(markOverlay.start);
            const ay = sy(markOverlay.start);
            const bx = sx(markOverlay.end);
            const by = sy(markOverlay.end);
            if (markOverlay.kind === "rectangle") {
              actx.strokeRect(
                Math.min(ax, bx),
                Math.min(ay, by),
                Math.abs(bx - ax),
                Math.abs(by - ay),
              );
            } else if (markOverlay.kind === "ellipse") {
              actx.beginPath();
              actx.ellipse(
                (ax + bx) / 2,
                (ay + by) / 2,
                Math.abs(bx - ax) / 2,
                Math.abs(by - ay) / 2,
                0,
                0,
                Math.PI * 2,
              );
              actx.stroke();
            } else if (markOverlay.kind === "arrow") {
              actx.beginPath();
              actx.moveTo(ax, ay);
              actx.lineTo(bx, by);
              actx.stroke();
            }
          }
          const afterCropUrl = afterCanvas.toDataURL("image/png");

          let diffRatio = null;
          let changedPixels = null;
          let diffHighlightBase64 = null;
          if (beforeB64) {
            const beforeImg = await loadImg(beforeB64);
            const beforeCanvas = document.createElement("canvas");
            beforeCanvas.width = outW;
            beforeCanvas.height = outH;
            const bctx = beforeCanvas.getContext("2d");
            bctx.fillStyle = "white";
            bctx.fillRect(0, 0, outW, outH);
            bctx.drawImage(beforeImg, 0, 0, outW, outH);

            const aData = rctx.getImageData(0, 0, outW, outH).data;
            const bData = bctx.getImageData(0, 0, outW, outH).data;
            const diffCanvas = document.createElement("canvas");
            diffCanvas.width = outW;
            diffCanvas.height = outH;
            const dctx = diffCanvas.getContext("2d");
            const dImg = dctx.createImageData(outW, outH);
            const out = dImg.data;
            let changed = 0;
            const total = outW * outH;
            for (let i = 0; i < aData.length; i += 4) {
              const dr = Math.abs(aData[i] - bData[i]);
              const dg = Math.abs(aData[i + 1] - bData[i + 1]);
              const db = Math.abs(aData[i + 2] - bData[i + 2]);
              if (dr + dg + db > 36) {
                changed++;
                out[i] = 225;
                out[i + 1] = 45;
                out[i + 2] = 138;
                out[i + 3] = 235;
              } else {
                out[i] = Math.round(aData[i] * 0.35 + 165);
                out[i + 1] = Math.round(aData[i + 1] * 0.35 + 165);
                out[i + 2] = Math.round(aData[i + 2] * 0.35 + 165);
                out[i + 3] = 255;
              }
            }
            dctx.putImageData(dImg, 0, 0);
            diffRatio = Number(((changed / Math.max(1, total)) * 100).toFixed(2));
            changedPixels = changed;
            const diffUrl = diffCanvas.toDataURL("image/png");
            diffHighlightBase64 = diffUrl.slice(diffUrl.indexOf(",") + 1);
          }

          results.push({
            afterCropBase64: afterCropUrl.slice(afterCropUrl.indexOf(",") + 1),
            diffHighlightBase64,
            diffRatio,
            changedPixels,
            width: outW,
            height: outH,
          });
        }
        return results;
      },
      { afterB64: afterBase64, batch: items },
    );
  } finally {
    jobContexts?.delete(ctx);
    await ctx.close().catch(() => {});
  }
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
      await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
      const stepErrors = await runReplaySteps(page, opts.steps);
      if (opts.scroll && (opts.scroll.x || opts.scroll.y)) {
        await page.evaluate(
          ([x, y]) => window.scrollTo(x, y),
          [Math.max(0, Number(opts.scroll.x) || 0), Math.max(0, Number(opts.scroll.y) || 0)],
        );
      }
      const waitMs = Math.min(3000, Math.max(0, Number(opts.waitMs) || 180));
      if (waitMs > 0) await page.waitForTimeout(waitMs);

      let inspected = await collectDomMapAndA11y(page);
      let pngBuffer = await page.screenshot({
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
        : [
            {
              id: "mobile",
              name: "Mobile (390×844)",
              viewport: { width: 390, height: 844 },
              colorScheme: "light",
            },
            {
              id: "tablet",
              name: "Tablet (820×1180)",
              viewport: { width: 820, height: 1180 },
              colorScheme: "light",
            },
            {
              id: "desktop",
              name: "Desktop (1440×900)",
              viewport: { width: 1440, height: 900 },
              colorScheme: "light",
            },
            {
              id: "desktop-dark",
              name: "Desktop Dark (1440×900)",
              viewport: { width: 1440, height: 900 },
              colorScheme: "dark",
            },
          ];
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

    return await enqueue("Verify", async (b, jobContexts) => {
      const recipes = Array.isArray(meta.recipes) ? meta.recipes : [];
      if (!recipes.length) {
        throw Object.assign(
          new Error("このエクスポートには再現レシピ（URL・ビューポート情報）がありません。"),
          { status: 400 },
        );
      }
      const filterMarkIds =
        Array.isArray(opts.markIds) && opts.markIds.length ? new Set(opts.markIds) : null;
      const markDetails = Array.isArray(meta.markDetails) ? meta.markDetails : [];
      const revDir = join(exportDir, "verifications", `rev-${jobRev}`);
      await mkdir(revDir, { recursive: true });

      const screens = [];
      const markResults = [];
      const allDiagnostics = [];

      for (const [idx, recipe] of recipes.entries()) {
        if (!recipe?.url) continue;
        const surfaceMarks = markDetails.filter((m) => {
          if (filterMarkIds && !filterMarkIds.has(m.id)) return false;
          return verificationSurface(m, recipes, meta.crops ?? []) === recipe;
        });
        if (filterMarkIds && !surfaceMarks.length) continue;

        const visited = await visitPage(
          b,
          {
            url: recipe.url,
            viewport: recipe.viewport,
            scroll: recipe.scroll,
            colorScheme: recipe.colorScheme,
            steps: recipe.steps,
            waitMs: opts.waitMs ?? 250,
          },
          jobContexts,
        );
        allDiagnostics.push(...visited.diagnostics);

        const safeId =
          String(recipe.surfaceId || idx)
            .replace(/[^a-z0-9_-]/gi, "-")
            .slice(0, 40) || String(idx);
        const screenFile = `after-${idx}-${safeId}.png`;
        await writeAtomic(join(revDir, screenFile), visited.pngBuffer);
        const afterBase64 = visited.pngBuffer.toString("base64");

        screens.push({
          surfaceId: recipe.surfaceId,
          label: recipe.label || safeId,
          url: visited.finalUrl,
          width: visited.viewport.width,
          height: visited.viewport.height,
          file: screenFile,
          imageUrl: `/api/agent/exports/${encodeURIComponent(exportId)}/after/${jobRev}/${encodeURIComponent(screenFile)}`,
          diagnosticsCount: visited.diagnostics.length,
          ...(visited.stepErrors?.length ? { stepErrors: visited.stepErrors } : {}),
        });

        const prepared = [];
        for (const mark of surfaceMarks) {
          const natW = visited.viewport.width;
          const natH = visited.viewport.height;
          const recorded = mark.viewport ?? { width: natW, height: natH };
          const scrollDx = mark.target?.fixed
            ? 0
            : (mark.view?.scroll?.x ?? 0) - (visited.scroll?.x ?? 0);
          const scrollDy = mark.target?.fixed
            ? 0
            : (mark.view?.scroll?.y ?? 0) - (visited.scroll?.y ?? 0);
          const projectPt = (p) => ({
            x: (p.x * recorded.width + scrollDx) / natW,
            y: (p.y * recorded.height + scrollDy) / natH,
          });
          const savedCrop = recipe.cropRects?.[mark.id];
          let rect;
          if (
            savedCrop &&
            Number.isFinite(savedCrop.x) &&
            Number.isFinite(savedCrop.y) &&
            savedCrop.width > 0 &&
            savedCrop.height > 0
          ) {
            const left = Math.max(0, Math.min(natW - 1, Math.floor(savedCrop.x)));
            const top = Math.max(0, Math.min(natH - 1, Math.floor(savedCrop.y)));
            const right = Math.max(
              left + 1,
              Math.min(natW, Math.ceil(savedCrop.x + savedCrop.width)),
            );
            const bottom = Math.max(
              top + 1,
              Math.min(natH, Math.ceil(savedCrop.y + savedCrop.height)),
            );
            rect = { left, top, right, bottom, width: right - left, height: bottom - top };
          } else {
            const pts = [
              mark.start,
              mark.end,
              ...(Array.isArray(mark.extra) ? mark.extra.flatMap((s) => [s.start, s.end]) : []),
            ]
              .filter(Boolean)
              .map(projectPt);
            const xs = pts.map((p) => p.x * natW);
            const ys = pts.map((p) => p.y * natH);
            rect = buildCropRect(
              Math.min(...xs),
              Math.min(...ys),
              Math.max(...xs),
              Math.max(...ys),
              140,
              Math.min(natW, 320),
              Math.min(natH, 220),
              natW,
              natH,
            );
          }

          const beforeCropMeta = (meta.crops ?? []).find(
            (c) =>
              c.markId === mark.id && (c.surfaceId == null || c.surfaceId === recipe.surfaceId),
          );
          const hasCleanPath = Boolean(beforeCropMeta?.cleanPath);
          const diffBeforePath = hasCleanPath ? beforeCropMeta.cleanPath : null;
          let beforeCropB64 = null;
          if (diffBeforePath) {
            const buf = await readFile(diffBeforePath).catch(() => null);
            if (buf) beforeCropB64 = buf.toString("base64");
          }
          const hasStepFailure = Boolean(visited.stepErrors?.length);
          const urlMismatch =
            !beforeCropMeta &&
            Boolean(mark.view?.href && visited.finalUrl && mark.view.href !== visited.finalUrl);
          const projectedOverlay =
            mark.start && mark.end
              ? { ...mark, start: projectPt(mark.start), end: projectPt(mark.end) }
              : mark;
          prepared.push({
            mark,
            beforeCropMeta,
            hasCleanBefore: Boolean(hasCleanPath && beforeCropB64),
            hasLegacyAnnotatedOnly: Boolean(beforeCropMeta && !hasCleanPath),
            hasStepFailure,
            urlMismatch,
            batchItem: {
              beforeB64: hasStepFailure ? null : beforeCropB64,
              cropRect: rect,
              markOverlay: projectedOverlay,
            },
          });
        }

        const diffs = await renderDiffsInPage(
          b,
          prepared.map((p) => p.batchItem),
          afterBase64,
          jobContexts,
        );

        for (let i = 0; i < prepared.length; i++) {
          const {
            mark,
            beforeCropMeta,
            hasCleanBefore,
            hasLegacyAnnotatedOnly,
            hasStepFailure,
            urlMismatch,
          } = prepared[i];
          const diff = diffs[i];
          const safeMark = mark.id.replace(/[^a-z0-9_-]/gi, "-").slice(0, 64);
          let afterCropFile = null;
          if (!urlMismatch) {
            afterCropFile = `crop-after-${idx}-${safeId}-${safeMark}.png`;
            await writeAtomic(
              join(revDir, afterCropFile),
              Buffer.from(diff.afterCropBase64, "base64"),
            );
          }
          let diffFile = null;
          if (!hasStepFailure && hasCleanBefore && diff.diffHighlightBase64) {
            diffFile = `crop-diff-${idx}-${safeId}-${safeMark}.png`;
            await writeAtomic(
              join(revDir, diffFile),
              Buffer.from(diff.diffHighlightBase64, "base64"),
            );
          }

          markResults.push({
            surfaceId: recipe.surfaceId,
            markId: mark.id,
            markNum: mark.num,
            label: recipe.label || safeId,
            diffRatio: hasStepFailure || !hasCleanBefore ? null : diff.diffRatio,
            changedPixels: hasStepFailure || !hasCleanBefore ? null : diff.changedPixels,
            cleanComparison: hasLegacyAnnotatedOnly ? false : hasCleanBefore,
            ...(hasStepFailure ? { stepErrors: visited.stepErrors.map((e) => e.message) } : {}),
            width: diff.width,
            height: diff.height,
            beforeCropPath: beforeCropMeta?.path ?? null,
            beforeCropUrl: beforeCropMeta
              ? `/api/agent/exports/${encodeURIComponent(exportId)}/before-crop/${encodeURIComponent(mark.id)}?surface=${encodeURIComponent(recipe.surfaceId ?? "")}`
              : null,
            afterCropPath: afterCropFile ? join(revDir, afterCropFile) : null,
            afterCropUrl: afterCropFile
              ? `/api/agent/exports/${encodeURIComponent(exportId)}/after/${jobRev}/${encodeURIComponent(afterCropFile)}`
              : null,
            diffPath: diffFile ? join(revDir, diffFile) : null,
            diffUrl: diffFile
              ? `/api/agent/exports/${encodeURIComponent(exportId)}/after/${jobRev}/${encodeURIComponent(diffFile)}`
              : null,
            diagnostics: visited.diagnostics,
          });
        }
      }

      const diagnostics = dedupDiagnostics(allDiagnostics);
      const report = {
        exportId,
        rev: jobRev,
        verifiedAt: new Date().toISOString(),
        screens,
        marks: markResults,
        diagnostics,
      };
      await writeAtomic(join(revDir, "report.json"), JSON.stringify(report, null, 2), "utf8");

      // Monotonic commit guard (matches PlaywrightEngine.tla VerifiedRevMonotonic & Lean commitVerify):
      // Frozen Before files are NEVER mutated; stale jobRev never regresses latestVerificationRev.
      const previousWrite = verificationWrites.get(exportId) ?? Promise.resolve();
      const write = previousWrite
        .catch(() => {})
        .then(async () => {
          const freshMeta = JSON.parse(await readFile(join(exportDir, "meta.json"), "utf8"));
          const existingRev = Number(freshMeta.latestVerificationRev) || 0;
          if (jobRev > existingRev) {
            freshMeta.latestVerificationRev = jobRev;
            freshMeta.latestVerification = report;
            await writeAtomic(
              join(exportDir, "meta.json"),
              JSON.stringify(freshMeta, null, 2),
              "utf8",
            );
          }
        });
      verificationWrites.set(exportId, write);
      try {
        await write;
      } finally {
        if (verificationWrites.get(exportId) === write) verificationWrites.delete(exportId);
      }

      return report;
    });
  }

  async function deleteSnapshot(id) {
    if (typeof id !== "string" || !VALID_SNAPSHOT_ID.test(id)) return false;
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
      if (!entry.isDirectory() || !VALID_SNAPSHOT_ID.test(entry.name)) continue;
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
