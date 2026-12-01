import { useViewState } from "../common/WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  Ellipsis,
  Globe,
  Maximize2,
  Trophy,
  Pencil,
  Minimize2,
  Check,
  Stethoscope,
} from "lucide-react";
import { localWindow, readView } from "../../lib/frame-api";
import {
  createDoubleRightClickHandler,
  toggleKeyPressed,
  listenForViewChanges,
  pageView,
} from "../../lib/inspect";
import { diagnosticKey, validUrl } from "../../lib/model";
import { Overlay } from "./Overlay";
import type { ComponentProps } from "react";
import type { DiagnosticItem, InspectCapability, PageView, Size, Variant } from "../../lib/model";

type Props = Omit<ComponentProps<typeof Overlay>, "variant" | "size"> & {
  surfaceKey?: string;
  variant: Variant;
  size: Size;
  letter: string;
  selectedCard: boolean;
  focus: boolean;
  preferred: boolean;
  annotate: boolean;
  toggleKey: string;
  diagnostics?: DiagnosticItem[];
  diagnosticsMode?: boolean;
  selectedDiagnosticKeys?: Set<string>;
  hoveredDiagnosticKey?: string | null;
  snapshotting?: boolean;
  onSnapshot?: () => void;
  onRevertLive?: () => void;
  onRunDiagnostics?: () => void;
  onOpenDiagnostics?: () => void;
  onAnnotateDiagnostic?: (d: DiagnosticItem) => void;
  onToggleDiagnosticSelect?: (d: DiagnosticItem) => void;
  onHoverDiagnostic?: (key: string | null) => void;
  onToggle: () => void;
  onActivate: () => void;
  onFocus: () => void;
  onReady?: (frame: HTMLIFrameElement) => void;
  onEdit: () => void;
  onPrefer: () => void;
  onView: (v: PageView) => void;
  onFrame: (el: HTMLIFrameElement | null) => void;
  onInspectCapability?: (cap: InspectCapability) => void;
};
export function Preview(p: Props) {
  const holder = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLIFrameElement | null>(null);
  const [width, setWidth] = useState(0),
    [epoch, reloaded] = useState(0),
    [menu, setMenu] = useViewState("preview.menu." + (p.surfaceKey ?? p.variant.id), false);
  useEffect(() => {
    reloaded(0);
  }, [p.variant.url]);
  const menuRef = useRef<HTMLDivElement>(null),
    popupRef = useRef<HTMLDivElement>(null),
    probeEpochRef = useRef(0),
    loadedUrlRef = useRef<string | null>(null),
    [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null),
    latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    const el = holder.current!;
    const resize = new ResizeObserver(() => setWidth(el.clientWidth));
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  const snapshot = p.variant.snapshot;
  useEffect(() => {
    const myEpoch = ++probeEpochRef.current;
    const reportCap = (cap: InspectCapability) => {
      if (probeEpochRef.current === myEpoch) latest.current.onInspectCapability?.(cap);
    };
    if (snapshot) {
      loadedUrlRef.current = null;
      latest.current.onFrame(null);
      latest.current.onView({
        href: snapshot.url || new URL(p.variant.url, location.href).href,
        scroll: snapshot.scroll ?? { x: 0, y: 0 },
      });
      reportCap(
        snapshot.domMapUrl
          ? { state: "ready", source: "snapshot" }
          : { state: "unavailable", source: null },
      );
      return;
    }
    const el = frame.current;
    if (!el) return;
    latest.current.onFrame(el);
    const scope = new AbortController(),
      options = { signal: scope.signal };
    const loadedCurrent = loadedUrlRef.current === p.variant.url && epoch > 0;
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
      ) {
        latest.current.onView(e.data.view);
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
      el.contentWindow?.postMessage(
        { channel: "scope:bind-toggle", key: latest.current.toggleKey },
        origin,
      );
      void readView(el)
        .then((v) => {
          if (scope.signal.aborted) return;
          latest.current.onView(v);
          reportCap({ state: "ready", source: "bridge" });
        })
        .catch(() => {
          if (scope.signal.aborted) return;
          reportCap({ state: "unavailable", source: null });
        });
    }
    if (win) listenForViewChanges(win, update, scope.signal);
    window.addEventListener("message", msg, options);
    return () => {
      scope.abort();
      latest.current.onFrame(null);
    };
  }, [epoch, p.variant.url, snapshot]);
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
  useLayoutEffect(() => {
    if (!menu) {
      setMenuPos(null);
      return;
    }
    const updatePos = () => {
      const trigger = menuRef.current?.getBoundingClientRect();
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
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !popupRef.current?.contains(target)) setMenu(false);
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
      data-scope-source="src/components/board/Preview.tsx"
      className={"candidate " + (p.selectedCard ? "is-selected" : "")}
      aria-label={"候補 " + p.letter + " " + p.variant.name}
      onPointerDownCapture={p.onActivate}
    >
      <div className="candidate-head">
        <div className="candidate-identity">
          <button className="candidate-title" onClick={p.onActivate}>
            <span className={"letter " + (p.selectedCard ? "chosen" : "")}>{p.letter}</span>
            <span className="candidate-name">{p.variant.name}</span>
            {snapshot && (
              <span className="snapshot-badge" title="静止画＋DOM マップ解析モード">
                静止画
              </span>
            )}
            {p.diagnostics?.length || snapshot?.errorCount ? (
              <span
                role="button"
                tabIndex={0}
                className="diag-count-badge"
                title={`自動診断 ${p.diagnostics?.length || snapshot?.errorCount} 件（クリックで診断タブを開く）`}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onOpenDiagnostics?.();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    p.onOpenDiagnostics?.();
                  }
                }}
              >
                <AlertTriangle size={11} />
                {p.diagnostics?.length || snapshot?.errorCount}
              </span>
            ) : null}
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
            {menu &&
              createPortal(
                <div
                  className="popup-menu popup-menu-portal"
                  ref={popupRef}
                  style={
                    menuPos
                      ? { position: "fixed", top: menuPos.top, left: menuPos.left, right: "auto" }
                      : { position: "fixed", visibility: "hidden", top: 0, left: 0 }
                  }
                >
                  <button
                    onClick={() => {
                      p.onEdit();
                      setMenu(false);
                    }}
                  >
                    <Pencil />
                    候補を編集
                  </button>
                  {p.onSnapshot && (
                    <button
                      disabled={p.snapshotting}
                      onClick={() => {
                        p.onSnapshot?.();
                        setMenu(false);
                      }}
                    >
                      <Camera />
                      {p.snapshotting
                        ? "撮影中…"
                        : snapshot
                          ? "最新を再撮影"
                          : "静止画＋DOM 解析に切替"}
                    </button>
                  )}
                  {snapshot && p.onRevertLive && (
                    <button
                      onClick={() => {
                        p.onRevertLive?.();
                        setMenu(false);
                      }}
                    >
                      <Globe />
                      ライブ表示に戻す
                    </button>
                  )}
                  {p.onRunDiagnostics && (
                    <button
                      onClick={() => {
                        p.onRunDiagnostics?.();
                        setMenu(false);
                      }}
                    >
                      <Stethoscope />
                      この画面を診断
                    </button>
                  )}
                  <button
                    onClick={() => {
                      p.onPrefer();
                      setMenu(false);
                    }}
                  >
                    {p.preferred ? <Check /> : <Trophy />}
                    {p.preferred ? "採用候補を解除" : "採用候補にする"}
                  </button>
                </div>,
                document.body,
              )}
          </div>
        </div>
      </div>
      <div
        ref={holder}
        className="preview-window"
        style={{
          aspectRatio: snapshot
            ? snapshot.width + "/" + snapshot.height
            : p.size.width + "/" + p.size.height,
        }}
      >
        {snapshot ? (
          <img
            className="snapshot-surface"
            src={snapshot.imageUrl}
            alt={p.letter + " · " + p.variant.name + " スナップショット"}
            draggable={false}
          />
        ) : (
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
              loadedUrlRef.current = p.variant.url;
              const win = localWindow(e.currentTarget);
              if (win) {
                p.onView(pageView(win));
              } else if (epoch === 0) {
                p.onView({ href: e.currentTarget.src, scroll: { x: 0, y: 0 } });
              } else {
                // Subsequent cross-origin navigation cannot be read without a bridge message;
                // mark as unconfirmed so old-page pins hide and new marks are not attributed to the old URL.
                p.onView({ href: "about:unconfirmed", scroll: { x: 0, y: 0 } });
              }
              reloaded((n) => n + 1);
            }}
          />
        )}
        {p.annotate && (
          <Overlay
            key={p.tool + ":" + p.inspect + ":" + epoch}
            {...p}
            size={snapshot ? { width: snapshot.width, height: snapshot.height } : p.size}
            variant={p.variant.id}
            highlightedDiagnostic={
              p.diagnosticsMode && p.hoveredDiagnosticKey
                ? (p.diagnostics?.find((d) => diagnosticKey(d) === p.hoveredDiagnosticKey) ?? null)
                : null
            }
          />
        )}
        {p.annotate &&
          p.diagnosticsMode &&
          p.diagnostics
            ?.filter((d) => d.rect && d.rect.width > 0 && d.rect.height > 0)
            .slice(0, 12)
            .map((d, idx) => {
              const surfSize = snapshot
                ? { width: snapshot.width, height: snapshot.height }
                : p.size;
              const key = diagnosticKey(d);
              const checked = p.selectedDiagnosticKeys?.has(key) ?? false;
              const hovered = p.hoveredDiagnosticKey === key;
              const dx = d.view ? d.view.scroll.x - p.view.scroll.x : 0;
              const dy = d.view ? d.view.scroll.y - p.view.scroll.y : 0;
              const pinX = ((d.rect!.x + d.rect!.width + dx) / surfSize.width) * 100;
              const pinY = ((d.rect!.y + dy) / surfSize.height) * 100;
              return (
                <button
                  key={`${key}-${idx}`}
                  type="button"
                  className={
                    "diag-pin " +
                    d.severity +
                    (checked ? " is-checked" : "") +
                    (hovered ? " is-hovered" : "")
                  }
                  aria-pressed={checked}
                  title={`[${d.severity.toUpperCase()}/${d.kind}] ${d.message}（クリックでプロンプト対象を切替）`}
                  style={{
                    left: Math.min(98, Math.max(2, pinX)) + "%",
                    top: Math.min(98, Math.max(2, pinY)) + "%",
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseEnter={() => p.onHoverDiagnostic?.(key)}
                  onMouseLeave={() => p.onHoverDiagnostic?.(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (p.onToggleDiagnosticSelect) p.onToggleDiagnosticSelect(d);
                    else p.onAnnotateDiagnostic?.(d);
                  }}
                >
                  {checked ? <Check size={10} strokeWidth={3} /> : "!"}
                </button>
              );
            })}
      </div>
    </article>
  );
}
