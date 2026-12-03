import { Rect } from "./geometry";
import { capture, measure, pageLinks, pageView, type PageLink } from "./inspect";
import type { Point, Size, PageView, Measure } from "./model";

type ScopeDesktopApi = {
  isElectron: true;
  readView: (frameName: string) => Promise<PageView>;
  inspectAt: (frameName: string, point: Point) => Promise<Measure | null>;
  readLinks: (frameName: string) => Promise<PageLink[]>;
  captureRect: (rect: { x: number; y: number; width: number; height: number }) => Promise<string>;
};

declare global {
  interface Window {
    scopeDesktop?: ScopeDesktopApi;
  }
}

export function isElectronDesktop(): boolean {
  return typeof window !== "undefined" && Boolean(window.scopeDesktop?.isElectron);
}

export function ensureFrameName(frame: HTMLIFrameElement): string {
  if (!frame.name) {
    frame.name = "scope-frame-" + crypto.randomUUID();
  }
  return frame.name;
}

export function localWindow(frame: HTMLIFrameElement): Window | null {
  try {
    const win = frame.contentWindow;
    return win && win.document.URL !== "about:blank" ? win : null;
  } catch {
    return null;
  }
}

function remote<T>(frame: HTMLIFrameElement, op: string, point?: Point): Promise<T> {
  const origin = new URL(frame.src, location.href).origin,
    id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    function finish() {
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
    }
    function receive(e: MessageEvent) {
      if (
        e.origin !== origin ||
        e.source !== frame.contentWindow ||
        e.data?.channel !== "scope:reply" ||
        e.data.id !== id
      )
        return;
      finish();
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.result);
    }
    const timeout = setTimeout(
      () => {
        finish();
        reject(
          new Error(
            "対象アプリに Scope ブリッジを追加してください。設定方法は「候補を編集」で確認できます。",
          ),
        );
      },
      op === "capture" ? 12000 : 1700,
    );
    window.addEventListener("message", receive);
    frame.contentWindow?.postMessage({ channel: "scope:request", op, id, point }, origin);
  });
}

function waitPaintFrames(ms = 100): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.setTimeout(resolve, ms);
      });
    });
  });
}

// Enforce DesktopFrameBridge.tla NoOverlap: serialize native Electron captures so overlay hiding never collides.
let captureQueue: Promise<unknown> = Promise.resolve();

async function captureFrameElectron(frame: HTMLIFrameElement): Promise<string> {
  const api = window.scopeDesktop!;
  const task = captureQueue.then(async () => {
    const boxEl = frame.closest<HTMLElement>(".preview-window") ?? frame;
    const rawRect = boxEl.getBoundingClientRect();
    const visible = Rect.clipTo(rawRect, { width: window.innerWidth, height: window.innerHeight });
    if (visible.width < 4 || visible.height < 4) {
      throw new Error("画面に表示中のプレビュー領域が見つかりませんでした。");
    }
    const root = document.documentElement;
    root.classList.add("scope-tab-capturing");
    try {
      await waitPaintFrames();
      return await api.captureRect({
        x: Math.floor(visible.x),
        y: Math.floor(visible.y),
        width: Math.max(1, Math.ceil(visible.width)),
        height: Math.max(1, Math.ceil(visible.height)),
      });
    } finally {
      root.classList.remove("scope-tab-capturing");
    }
  });
  captureQueue = task.catch(() => {});
  return task;
}

export function readView(frame: HTMLIFrameElement): Promise<PageView> {
  const win = localWindow(frame);
  if (win) return Promise.resolve(pageView(win));
  if (isElectronDesktop()) return window.scopeDesktop!.readView(ensureFrameName(frame));
  return remote<PageView>(frame, "view");
}

export function inspectAt(frame: HTMLIFrameElement, point: Point): Promise<Measure | null> {
  const win = localWindow(frame);
  if (win) return Promise.resolve(measure(win, point));
  if (isElectronDesktop()) return window.scopeDesktop!.inspectAt(ensureFrameName(frame), point);
  return remote<Measure | null>(frame, "measure", point);
}

export function captureFrame(frame: HTMLIFrameElement, size: Size): Promise<string> {
  const win = localWindow(frame);
  if (win) return capture(win, size);
  if (isElectronDesktop()) return captureFrameElectron(frame);
  return remote<string>(frame, "capture");
}

export function readLinks(frame: HTMLIFrameElement): Promise<PageLink[]> {
  const win = localWindow(frame);
  if (win) return Promise.resolve(pageLinks(win));
  if (isElectronDesktop()) return window.scopeDesktop!.readLinks(ensureFrameName(frame));
  return remote<PageLink[]>(frame, "links");
}
