import { capture, measure, pageLinks, pageView, type PageLink } from "./inspect";
import type { Point, Size, PageView, Measure } from "./model";

type ScopeDesktopApi = {
  isElectron: true;
  readView: (frameName: string, urlHint?: string) => Promise<PageView>;
  inspectAt: (frameName: string, point: Point, urlHint?: string) => Promise<Measure | null>;
  readLinks: (frameName: string, urlHint?: string) => Promise<PageLink[]>;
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
    if (rawRect.width < 4 || rawRect.height < 4) {
      throw new Error("画面に表示中のプレビュー領域が見つかりませんでした。");
    }
    // Intersect against both window viewport and the board stage so header/inspector chrome never bleeds in.
    const stageEl = boxEl.closest<HTMLElement>(".stage, .board-stage, main");
    const winBounds = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    const stageRect = stageEl?.getBoundingClientRect();
    const bounds = stageRect
      ? {
          left: Math.max(winBounds.x, stageRect.left),
          top: Math.max(winBounds.y, stageRect.top),
          right: Math.min(winBounds.width, stageRect.right),
          bottom: Math.min(winBounds.height, stageRect.bottom),
        }
      : { left: 0, top: 0, right: winBounds.width, bottom: winBounds.height };
    const left = Math.max(rawRect.left, bounds.left);
    const top = Math.max(rawRect.top, bounds.top);
    const right = Math.min(rawRect.right, bounds.right);
    const bottom = Math.min(rawRect.bottom, bounds.bottom);
    const visibleWidth = Math.max(0, right - left);
    const visibleHeight = Math.max(0, bottom - top);
    // Enforce DesktopFrameBridge.tla NoCorruptedClippedCapture: never stretch a clipped slice to full frame.
    if (visibleWidth < rawRect.width * 0.96 || visibleHeight < rawRect.height * 0.96) {
      throw new Error(
        "画面外または一部が見切れている候補はネイティブ撮影できません。全体表示または対象候補を表示してからお試しください。",
      );
    }
    const root = document.documentElement;
    root.classList.add("scope-tab-capturing");
    try {
      await waitPaintFrames();
      return await api.captureRect({
        x: Math.floor(left),
        y: Math.floor(top),
        width: Math.max(1, Math.ceil(visibleWidth)),
        height: Math.max(1, Math.ceil(visibleHeight)),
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
  if (isElectronDesktop())
    return window.scopeDesktop!.readView(ensureFrameName(frame), frame.src || undefined);
  return remote<PageView>(frame, "view");
}

export function inspectAt(frame: HTMLIFrameElement, point: Point): Promise<Measure | null> {
  const win = localWindow(frame);
  if (win) return Promise.resolve(measure(win, point));
  if (isElectronDesktop())
    return window.scopeDesktop!.inspectAt(ensureFrameName(frame), point, frame.src || undefined);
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
  if (isElectronDesktop())
    return window.scopeDesktop!.readLinks(ensureFrameName(frame), frame.src || undefined);
  return remote<PageLink[]>(frame, "links");
}
