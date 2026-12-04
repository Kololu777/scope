import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isElectronDesktop, localWindow, readView } from "../lib/frame-api";
import {
  createDoubleRightClickHandler,
  listenForViewChanges,
  toggleKeyPressed,
} from "../lib/inspect";
import type { InspectCapability, PageView, SnapshotMeta } from "../lib/model";

export function usePreviewBridge({
  frameRef,
  loadedUrlRef,
  url,
  snapshot,
  epoch,
  annotate,
  toggleKey,
  onFrame,
  onView,
  onActivate,
  onToggle,
  onReady,
  onInspectCapability,
}: {
  frameRef: RefObject<HTMLIFrameElement | null>;
  loadedUrlRef: RefObject<string | null>;
  url: string;
  snapshot: SnapshotMeta | undefined;
  epoch: number;
  annotate: boolean;
  toggleKey: string;
  onFrame: (el: HTMLIFrameElement | null) => void;
  onView: (v: PageView) => void;
  onActivate: () => void;
  onToggle: () => void;
  onReady?: (frame: HTMLIFrameElement) => void;
  onInspectCapability?: (cap: InspectCapability) => void;
}) {
  const probeEpochRef = useRef(0);
  const latestRef = useRef({
    toggleKey,
    onFrame,
    onView,
    onActivate,
    onToggle,
    onReady,
    onInspectCapability,
  });
  latestRef.current = {
    toggleKey,
    onFrame,
    onView,
    onActivate,
    onToggle,
    onReady,
    onInspectCapability,
  };

  useEffect(() => {
    const myEpoch = ++probeEpochRef.current;
    const reportCap = (cap: InspectCapability) => {
      if (probeEpochRef.current === myEpoch) latestRef.current.onInspectCapability?.(cap);
    };
    if (snapshot) {
      loadedUrlRef.current = null;
      latestRef.current.onFrame(null);
      latestRef.current.onView({
        href: snapshot.url || new URL(url, location.href).href,
        scroll: snapshot.scroll ?? { x: 0, y: 0 },
      });
      reportCap(
        snapshot.domMapUrl
          ? { state: "ready", source: "snapshot" }
          : { state: "unavailable", source: null },
      );
      return;
    }
    const el = frameRef.current;
    if (!el) return;
    latestRef.current.onFrame(el);
    const scope = new AbortController(),
      options = { signal: scope.signal };
    const loadedCurrent = loadedUrlRef.current === url && epoch > 0;
    const win = loadedCurrent ? localWindow(el) : null;
    if (!loadedCurrent) {
      reportCap({ state: "loading", source: null });
    } else if (win) {
      reportCap({ state: "ready", source: "same-origin" });
    } else {
      reportCap({ state: "checking", source: null });
    }
    const update = () =>
      void readView(el)
        .then((v) => {
          if (!scope.signal.aborted) latestRef.current.onView(v);
        })
        .catch(() => {});
    const origin = new URL(el.src, location.href).origin;
    const activate = () => latestRef.current.onActivate();
    const toggle = () => {
      if (!document.querySelector("dialog[open]")) {
        window.focus();
        el.blur();
        latestRef.current.onToggle();
      }
    };
    const shortcut = (event: KeyboardEvent) => {
      if (toggleKeyPressed(event, latestRef.current.toggleKey)) {
        event.preventDefault();
        toggle();
      }
    };
    const msg = (e: MessageEvent) => {
      if (e.source !== el.contentWindow || e.origin !== origin) return;
      if (
        e.data?.channel === "scope:view" &&
        typeof e.data.view?.href === "string" &&
        Number.isFinite(e.data.view?.scroll?.x) &&
        Number.isFinite(e.data.view?.scroll?.y)
      ) {
        latestRef.current.onView(e.data.view);
        reportCap({ state: "ready", source: "bridge" });
      }
      if (e.data?.channel === "scope:toggle") toggle();
      if (e.data?.channel === "scope:active") activate();
    };
    win?.addEventListener("pointerdown", activate, { ...options, capture: true });
    // An embedded Scope board owns its own keyboard shortcuts when it has focus;
    // an embedded workspace gallery has no annotation mode so `m` delegates to the outer Scope.
    const docEl = win?.document?.documentElement;
    if (
      win &&
      (!docEl?.hasAttribute("data-scope-app") || docEl.dataset.workspaceId === "workspaces")
    ) {
      win.addEventListener("keydown", shortcut, options);
    }
    // Bubble-phase double right-click lets users return to annotation mode from any same-origin preview
    // (including /?workspaces inside /?review=scope), while yielding if an inner Scope board handles it first.
    if (win) {
      win.addEventListener("contextmenu", createDoubleRightClickHandler(win, toggle), options);
    }
    if (!win && loadedCurrent) {
      if (isElectronDesktop()) {
        void readView(el)
          .then((v) => {
            if (scope.signal.aborted) return;
            latestRef.current.onView(v);
            reportCap({ state: "ready", source: "electron" });
          })
          .catch(() => {
            if (scope.signal.aborted) return;
            reportCap({ state: "unavailable", source: null });
          });
      } else {
        el.contentWindow?.postMessage(
          { channel: "scope:bind-toggle", key: latestRef.current.toggleKey },
          origin,
        );
        void readView(el)
          .then((v) => {
            if (scope.signal.aborted) return;
            latestRef.current.onView(v);
            reportCap({ state: "ready", source: "bridge" });
          })
          .catch(() => {
            if (scope.signal.aborted) return;
            reportCap({ state: "unavailable", source: null });
          });
      }
    }
    if (win) listenForViewChanges(win, update, scope.signal);
    window.addEventListener("message", msg, options);
    return () => {
      scope.abort();
      latestRef.current.onFrame(null);
    };
  }, [epoch, url, snapshot, frameRef, loadedUrlRef]);

  useEffect(() => {
    if (!epoch) return;
    const timer = requestAnimationFrame(() => {
      if (frameRef.current) latestRef.current.onReady?.(frameRef.current);
    });
    return () => cancelAnimationFrame(timer);
  }, [epoch, frameRef]);

  useEffect(() => {
    const el = frameRef.current;
    let current = true;
    if (el && epoch)
      void readView(el)
        .then((v) => {
          if (current) latestRef.current.onView(v);
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [annotate, epoch, frameRef]);
}

export function usePopupMenuPosition(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  popupRef: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      if (!trigger) return;
      const menuEl = popupRef.current;
      const menuW = menuEl?.offsetWidth || 210;
      const menuH = menuEl?.offsetHeight || 200;
      const pad = 8;
      let left = trigger.right - menuW;
      left = Math.max(pad, Math.min(window.innerWidth - menuW - pad, left));
      let top = trigger.bottom + 4;
      if (top + menuH > window.innerHeight - pad && trigger.top - menuH - 4 >= pad) {
        top = trigger.top - menuH - 4;
      }
      top = Math.max(pad, Math.min(window.innerHeight - menuH - pad, top));
      setMenuPos({ top, left });
    };
    updatePos();
    const raf = requestAnimationFrame(updatePos);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open, triggerRef, popupRef]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [open, triggerRef, popupRef, onClose]);

  return open ? menuPos : null;
}
