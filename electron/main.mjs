import { app, BrowserWindow, ipcMain, session } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const START_URL = process.env.SCOPE_URL || "http://127.0.0.1:5173/";

if (process.env.SCOPE_ELECTRON_USER_DATA) {
  app.setPath("userData", process.env.SCOPE_ELECTRON_USER_DATA);
}
if (process.env.SCOPE_ELECTRON_NO_SANDBOX === "1" || process.env.CI) {
  app.commandLine.appendSwitch("no-sandbox");
}

function findFrame(webContents, frameName) {
  if (!webContents || typeof frameName !== "string" || !frameName) return null;
  const frames = webContents.mainFrame?.framesInSubtree ?? [];
  return frames.find((f) => f !== webContents.mainFrame && f.name === frameName) ?? null;
}

const MEASURE_SCRIPT = (x, y) => `(() => {
  const el = document.elementFromPoint(${Number(x)}, ${Number(y)});
  if (!el) return null;
  const path = [];
  for (let node = el; node; node = node.parentElement) {
    if (node.id) {
      const idSel = "#" + CSS.escape(node.id);
      if (node.ownerDocument.querySelectorAll(idSel).length === 1) {
        path.unshift(idSel);
        break;
      }
    }
    const tag = node.localName;
    const siblings = [...(node.parentElement?.children || [])].filter((s) => s.localName === tag);
    path.unshift(tag + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")" : ""));
    if (node.hasAttribute("data-scope-component")) {
      const value = node.getAttribute("data-scope-component") || "";
      const sel = '[data-scope-component="' + CSS.escape(value) + '"]';
      if (value && node.ownerDocument.querySelectorAll(sel).length === 1) {
        path[0] = sel;
        break;
      }
    }
  }
  let fixed = false;
  for (let node = el; node; node = node.parentElement) {
    if (getComputedStyle(node).position === "fixed") { fixed = true; break; }
  }
  const css = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return {
    selector: path.join(" > "),
    tag: el.localName,
    rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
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
    fixed: fixed || undefined,
  };
})()`;

const LINKS_SCRIPT = `(() => {
  const origin = location.origin;
  const out = [];
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    const raw = anchor.getAttribute("href")?.trim() ?? "";
    if (!raw || raw === "#" || raw.startsWith("mailto:") || raw.startsWith("tel:") || raw.startsWith("javascript:")) continue;
    let resolved;
    try { resolved = new URL(raw, location.href); } catch { continue; }
    if (resolved.origin !== origin) continue;
    const text = (anchor.textContent ?? "").replace(/\\s+/g, " ").trim();
    const aria = (anchor.getAttribute("aria-label") ?? "").replace(/\\s+/g, " ").trim();
    const picked = text && text.length <= 22 ? text : aria || text;
    const label = picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
    const aside = anchor.closest("aside");
    const nav = anchor.closest("nav");
    const globalNav =
      !!anchor.closest(".wf-sidebar") ||
      (!!aside && !aside.closest("main") && aside.querySelectorAll("a[href]").length >= 3) ||
      (!!nav && nav.querySelectorAll("a[href]").length >= 3);
    out.push({ href: resolved.href, label, globalNav });
  }
  return out;
})()`;

function stripFrameBlockingHeaders(ses) {
  ses.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== "subFrame") {
      callback({ cancel: false });
      return;
    }
    const headers = { ...details.responseHeaders };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === "x-frame-options") {
        delete headers[key];
      } else if (lower === "content-security-policy") {
        headers[key] = (headers[key] ?? [])
          .map((val) => val.replace(/frame-ancestors\s+[^;]*(;|$)/gi, "").trim())
          .filter(Boolean);
        if (!headers[key].length) delete headers[key];
      }
    }
    callback({ cancel: false, responseHeaders: headers });
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: Number(process.env.SCOPE_WINDOW_WIDTH) || 1440,
    height: Number(process.env.SCOPE_WINDOW_HEIGHT) || 900,
    show: process.env.SCOPE_ELECTRON_HIDDEN !== "1",
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  stripFrameBlockingHeaders(win.webContents.session);
  void win.loadURL(START_URL);
  return win;
}

ipcMain.handle("scope:readView", async (event, frameName) => {
  const frame = findFrame(event.sender, frameName);
  if (!frame) throw new Error("対象フレームが見つかりませんでした。");
  return await frame.executeJavaScript(
    "({ href: location.href, scroll: { x: window.scrollX, y: window.scrollY } })",
    true,
  );
});

ipcMain.handle("scope:inspectAt", async (event, frameName, point) => {
  const frame = findFrame(event.sender, frameName);
  if (!frame) throw new Error("対象フレームが見つかりませんでした。");
  if (!point || typeof point.x !== "number" || typeof point.y !== "number") return null;
  return await frame.executeJavaScript(MEASURE_SCRIPT(point.x, point.y), true);
});

ipcMain.handle("scope:readLinks", async (event, frameName) => {
  const frame = findFrame(event.sender, frameName);
  if (!frame) return [];
  try {
    return await frame.executeJavaScript(LINKS_SCRIPT, true);
  } catch {
    return [];
  }
});

ipcMain.handle("scope:captureRect", async (event, rect) => {
  if (
    !rect ||
    typeof rect.x !== "number" ||
    typeof rect.y !== "number" ||
    typeof rect.width !== "number" ||
    typeof rect.height !== "number" ||
    rect.width < 1 ||
    rect.height < 1
  ) {
    throw new Error("無効なキャプチャ領域です。");
  }
  const clipped = {
    x: Math.max(0, Math.round(rect.x)),
    y: Math.max(0, Math.round(rect.y)),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
  const image = await event.sender.capturePage(clipped);
  if (image.isEmpty()) throw new Error("画面キャプチャが空でした。");
  return image.toDataURL();
});

app.whenReady().then(() => {
  stripFrameBlockingHeaders(session.defaultSession);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
