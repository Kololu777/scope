import {
  capture,
  createDoubleRightClickHandler,
  measure,
  pageLinks,
  pageView,
  toggleKeyPressed,
  listenForViewChanges,
} from "./inspect";
import type { Point } from "./model";
const script = document.currentScript as HTMLScriptElement | null;
const configured = script?.getAttribute("data-scope-origin");
if (configured && parent !== window) {
  const origin = new URL(configured).origin;
  let toggleKey = "";
  window.addEventListener("keydown", (event) => {
    if (toggleKeyPressed(event, toggleKey)) {
      event.preventDefault();
      parent.postMessage({ channel: "scope:toggle" }, origin);
    }
  });
  window.addEventListener(
    "contextmenu",
    createDoubleRightClickHandler(window, () =>
      parent.postMessage({ channel: "scope:toggle" }, origin),
    ),
  );
  window.addEventListener(
    "pointerdown",
    () => parent.postMessage({ channel: "scope:active" }, origin),
    true,
  );
  const notify = () =>
    parent.postMessage({ channel: "scope:view", view: pageView(window) }, origin);
  listenForViewChanges(window, notify);
  window.addEventListener("message", async (event) => {
    const msg = event.data;
    if (event.source !== parent || event.origin !== origin) return;
    if (msg?.channel === "scope:bind-toggle" && typeof msg.key === "string") {
      toggleKey = msg.key;
      return;
    }
    if (msg?.channel !== "scope:request" || typeof msg.id !== "string") return;
    try {
      let result;
      if (msg.op === "measure") result = measure(window, msg.point as Point);
      else if (msg.op === "capture")
        result = await capture(window, { width: innerWidth, height: innerHeight });
      else if (msg.op === "view") result = pageView(window);
      else if (msg.op === "links") result = pageLinks(window);
      else return;
      parent.postMessage({ channel: "scope:reply", id: msg.id, result }, origin);
    } catch {
      parent.postMessage(
        { channel: "scope:reply", id: msg.id, error: "対象ページの読み取りに失敗しました。" },
        origin,
      );
    }
  });
  notify();
}
