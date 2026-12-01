import { capture, measure, pageLinks, pageView, type PageLink } from "./inspect";
import type { Point, Size, PageView, Measure } from "./model";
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
export function readView(frame: HTMLIFrameElement) {
  const win = localWindow(frame);
  return win ? Promise.resolve(pageView(win)) : remote<PageView>(frame, "view");
}
export function inspectAt(frame: HTMLIFrameElement, point: Point) {
  const win = localWindow(frame);
  return win
    ? Promise.resolve(measure(win, point))
    : remote<Measure | null>(frame, "measure", point);
}
export function captureFrame(frame: HTMLIFrameElement, size: Size) {
  const win = localWindow(frame);
  return win ? capture(win, size) : remote<string>(frame, "capture");
}
export function readLinks(frame: HTMLIFrameElement): Promise<PageLink[]> {
  const win = localWindow(frame);
  return win ? Promise.resolve(pageLinks(win)) : remote<PageLink[]>(frame, "links");
}
