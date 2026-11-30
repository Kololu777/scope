import type { Measure, PageView, Point, Size } from "./model";

export function isEditableEventTarget(event: Event): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    const tag = node.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if ((node as HTMLElement).isContentEditable) return true;
    const ce = node.getAttribute("contenteditable");
    if (ce !== null && ce.toLowerCase() !== "false") return true;
  }
  const target = event.target as Element | null;
  return !!target?.closest?.(
    "input,textarea,select,[contenteditable]:not([contenteditable=false])",
  );
}

export function toggleKeyPressed(event: KeyboardEvent, key: string) {
  return (
    key &&
    event.key.toLowerCase() === key &&
    !event.isComposing &&
    !event.repeat &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !isEditableEventTarget(event)
  );
}
export function createDoubleRightClickHandler(win: Window, onTrigger: () => void) {
  let last: { at: number; x: number; y: number } | null = null;
  return (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.shiftKey ||
      isEditableEventTarget(event) ||
      win.getSelection()?.toString()
    )
      return;
    event.preventDefault();
    if (
      last &&
      event.timeStamp - last.at < 500 &&
      Math.hypot(event.clientX - last.x, event.clientY - last.y) < 30
    ) {
      last = null;
      onTrigger();
    } else {
      last = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    }
  };
}
export function pageView(win: Window): PageView {
  return { scroll: { x: win.scrollX, y: win.scrollY }, href: win.location.href };
}
export function listenForViewChanges(win: Window, notify: () => void, signal?: AbortSignal) {
  win.addEventListener("scroll", notify, { signal, passive: true });
  win.addEventListener("hashchange", notify, { signal });
  win.addEventListener("popstate", notify, { signal });
  // Also covers same-document pushState / replaceState in supporting browsers.
  const navigation = (win as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", notify, { signal });
}
function selectorFor(el: Element): string {
  const path = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node.id) {
      const idSel = "#" + CSS.escape(node.id);
      if (node.ownerDocument.querySelectorAll(idSel).length === 1) {
        path.unshift(idSel);
        break;
      }
    }
    const tag = node.localName;
    const siblings = [...(node.parentElement?.children || [])].filter((s) => s.localName === tag);
    path.unshift(
      tag + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")" : ""),
    );
    if (node.hasAttribute("data-scope-component")) {
      const value = node.getAttribute("data-scope-component") || "";
      const selector = '[data-scope-component="' + CSS.escape(value) + '"]';
      if (value && node.ownerDocument.querySelectorAll(selector).length === 1) {
        path[0] = selector;
        break;
      }
    }
  }
  return path.join(" > ");
}
function isFixedPosition(win: Window, el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (win.getComputedStyle(node).position === "fixed") return true;
  }
  return false;
}
export function measure(win: Window, p: Point): Measure | null {
  const el = win.document.elementFromPoint(p.x, p.y);
  if (!el) return null;
  const css = win.getComputedStyle(el),
    rect = el.getBoundingClientRect();
  const round = Math.round;
  const fixed = isFixedPosition(win, el) || undefined;
  return {
    selector: selectorFor(el),
    tag: el.localName,
    rect: {
      x: round(rect.x),
      y: round(rect.y),
      width: round(rect.width),
      height: round(rect.height),
    },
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
    fixed,
  };
}
export type PageLink = {
  href: string;
  label: string;
  globalNav: boolean;
};

export function pageLinks(win: Window): PageLink[] {
  const origin = win.location.origin;
  const out: PageLink[] = [];
  for (const anchor of Array.from(win.document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const raw = anchor.getAttribute("href")?.trim() ?? "";
    if (
      !raw ||
      raw === "#" ||
      raw.startsWith("mailto:") ||
      raw.startsWith("tel:") ||
      raw.startsWith("javascript:")
    )
      continue;
    let resolved: URL;
    try {
      resolved = new URL(raw, win.location.href);
    } catch {
      continue;
    }
    if (resolved.origin !== origin) continue;
    const text = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
    const aria = (anchor.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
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
}

export async function capture(win: Window, size: Size, outerReview = false) {
  const { domToPng } = await import("modern-screenshot");
  await win.document.fonts.ready;
  return domToPng(win.document.documentElement, {
    width: size.width,
    height: size.height,
    scale: Math.min(1, 1600 / size.width),
    features: { restoreScrollPosition: true },
    filter: (node) =>
      !(
        outerReview &&
        node.ownerDocument === win.document &&
        node.nodeType === 1 &&
        (node as Element).matches("dialog,[data-outer-annotations]")
      ) &&
      !["SCRIPT", "HEAD"].includes(node.nodeName) &&
      !(node.nodeName === "IFRAME" && (node as Element).id.startsWith("__SANDBOX__")),
  });
}
