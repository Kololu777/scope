import { useViewState } from "./WorkspaceView";
import { useEffect, useRef, useState } from "react";
import { Ellipsis, Maximize2, Trophy, Pencil, Minimize2, Check } from "lucide-react";
import { localWindow, readView } from "./frame-api";
import { toggleKeyPressed, listenForViewChanges, pageView } from "./inspect";
import { validUrl } from "./model";
import { Overlay } from "./Overlay";
import type { ComponentProps } from "react";
import type { PageView, Size, Variant } from "./model";

type Props = Omit<ComponentProps<typeof Overlay>, "variant" | "size"> & {
  variant: Variant;
  size: Size;
  letter: string;
  selectedCard: boolean;
  focus: boolean;
  preferred: boolean;
  annotate: boolean;
  toggleKey: string;
  onToggle: () => void;
  onActivate: () => void;
  onFocus: () => void;
  onReady?: (frame: HTMLIFrameElement) => void;
  onEdit: () => void;
  onPrefer: () => void;
  onView: (v: PageView) => void;
  onFrame: (el: HTMLIFrameElement | null) => void;
};
export function Preview(p: Props) {
  const holder = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLIFrameElement | null>(null);
  const [width, setWidth] = useState(0),
    [epoch, reloaded] = useState(0),
    [menu, setMenu] = useViewState("preview.menu." + p.variant.id, false);
  const menuRef = useRef<HTMLDivElement>(null),
    latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    const el = holder.current!;
    const resize = new ResizeObserver(() => setWidth(el.clientWidth));
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    const el = frame.current!;
    latest.current.onFrame(el);
    const scope = new AbortController(),
      options = { signal: scope.signal };
    const win = localWindow(el);
    const update = () =>
      void readView(el)
        .then((v) => {
          if (!scope.signal.aborted) latest.current.onView(v);
        })
        .catch(() => {});
    const origin = new URL(el.src, location.href).origin;
    const activate = () => latest.current.onActivate();
    const toggle = () => {
      if (!document.querySelector("dialog[open]")) {
        window.focus();
        el.blur();
        latest.current.onToggle();
      }
    };
    const shortcut = (event: KeyboardEvent) => {
      if (toggleKeyPressed(event, latest.current.toggleKey)) {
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
      )
        latest.current.onView(e.data.view);
      if (e.data?.channel === "scope:toggle") toggle();
      if (e.data?.channel === "scope:active") activate();
    };
    win?.addEventListener("pointerdown", activate, { ...options, capture: true });
    // An embedded Scope owns its own shortcuts when it has keyboard focus.
    if (win && !win.document.documentElement.hasAttribute("data-scope-app"))
      win.addEventListener("keydown", shortcut, options);
    if (!win && epoch)
      el.contentWindow?.postMessage(
        { channel: "scope:bind-toggle", key: latest.current.toggleKey },
        origin,
      );
    if (win) listenForViewChanges(win, update, scope.signal);
    window.addEventListener("message", msg, options);
    return () => {
      scope.abort();
      latest.current.onFrame(null);
    };
  }, [epoch, p.variant.url]);
  useEffect(() => {
    if (!epoch) return;
    const timer = requestAnimationFrame(() => {
      if (frame.current) latest.current.onReady?.(frame.current);
    });
    return () => cancelAnimationFrame(timer);
  }, [epoch]);
  useEffect(() => {
    const el = frame.current;
    let current = true;
    if (el && epoch)
      void readView(el)
        .then((v) => {
          if (current) latest.current.onView(v);
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [p.annotate, epoch]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);
  const configured = new URL(p.variant.url, location.href);
  const address =
    p.view.href && validUrl(p.view.href) ? new URL(p.view.href, configured).href : configured.href;
  return (
    <article
      data-scope-component="Preview"
      data-scope-source="src/Preview.tsx"
      className={"candidate " + (p.selectedCard ? "is-selected" : "")}
      aria-label={"候補 " + p.letter + " " + p.variant.name}
      onPointerDownCapture={p.onActivate}
    >
      <div className="candidate-head">
        <div className="candidate-identity">
          <button className="candidate-title" onClick={p.onActivate}>
            <span className={"letter " + (p.selectedCard ? "chosen" : "")}>{p.letter}</span>
            <span className="candidate-name">{p.variant.name}</span>
            {p.preferred && <Trophy size={14} className="preferred-icon" />}
          </button>
          <a
            className="candidate-url"
            title={address}
            aria-label={address + " を別タブで開く"}
            href={address}
            target="_blank"
            rel="noopener noreferrer"
          >
            {address}
          </a>
        </div>
        <div className="card-actions">
          <button
            className="icon tiny expand"
            onClick={p.onFocus}
            title={p.focus ? "比較に戻る" : "単体で表示"}
            aria-label={p.focus ? "比較に戻る" : "単体で表示"}
          >
            {p.focus ? <Minimize2 /> : <Maximize2 />}
          </button>
          <div className="menu-wrap" ref={menuRef}>
            <button
              className="icon tiny"
              title="候補メニュー"
              aria-label={"候補 " + p.letter + " のメニュー"}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis />
            </button>
            {menu && (
              <div className="popup-menu">
                <button
                  onClick={() => {
                    p.onEdit();
                    setMenu(false);
                  }}
                >
                  <Pencil />
                  候補を編集
                </button>
                <button
                  onClick={() => {
                    p.onPrefer();
                    setMenu(false);
                  }}
                >
                  {p.preferred ? <Check /> : <Trophy />}
                  {p.preferred ? "採用候補を解除" : "採用候補にする"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div
        ref={holder}
        className="preview-window"
        style={{ aspectRatio: p.size.width + "/" + p.size.height }}
      >
        <iframe
          ref={frame}
          src={p.variant.url}
          title={p.letter + " · " + p.variant.name + " プレビュー"}
          tabIndex={p.annotate ? -1 : 0}
          inert={p.annotate}
          style={{
            width: p.size.width,
            height: p.size.height,
            transform: "scale(" + width / p.size.width + ")",
            visibility: width ? "visible" : "hidden",
          }}
          onLoad={(e) => {
            const win = localWindow(e.currentTarget);
            p.onView(win ? pageView(win) : { href: e.currentTarget.src, scroll: { x: 0, y: 0 } });
            reloaded((n) => n + 1);
          }}
        />
        {p.annotate && (
          <Overlay key={p.tool + ":" + p.inspect + ":" + epoch} {...p} variant={p.variant.id} />
        )}
      </div>
    </article>
  );
}
