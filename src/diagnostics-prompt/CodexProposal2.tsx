import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  Accessibility,
  Activity,
  Check,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  Copy,
  FileCode2,
  FileText,
  Globe2,
  Layers,
  Link2,
  ListPlus,
  LockKeyhole,
  MapPin,
  Monitor,
  Network,
  PanelsTopLeft,
  Plus,
  Scan,
  ScanLine,
  SquareDashed,
  Terminal,
  X,
} from "lucide-react";
import {
  MOCK_DIAGNOSTICS,
  MOCK_RECT_ANNOTATIONS,
  MOCK_VIEWPORT,
  buildDiagnosticsPrompt,
  type MockDiagnostic,
} from "../diagnosticsPromptData";
import { MockCheckoutScene } from "./MockCheckoutScene";

export const proposalMeta = {
  id: "codex-2",
  name: "Codex 案2 · 外周ドッキング",
  summary:
    "注釈と重なる診断を枠の外周に連結し、画面上のバッジと画面なし診断のストリップからプロンプトを出力します。",
} as const;

type Layer = "annotations" | "diagnostics" | "both";
type Rect = NonNullable<MockDiagnostic["rect"]>;
const { width, height } = MOCK_VIEWPORT;
const kinds = {
  console: { label: "Console", Icon: Terminal },
  network: { label: "Network", Icon: Network },
  a11y: { label: "A11y", Icon: Accessibility },
};
const layers = [
  { id: "annotations", label: "注釈", Icon: SquareDashed },
  { id: "diagnostics", label: "診断", Icon: ScanLine },
  { id: "both", label: "両方（衝突回避）", Icon: Layers },
] as const;
const withoutRect = MOCK_DIAGNOSTICS.filter((d) => !d.rect);
const errorCount = MOCK_DIAGNOSTICS.filter((d) => d.severity === "error").length;

function intersects(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// Reserve space for the entire chip and its leader in logical scene coordinates.
function dockFor(diagnostic: MockDiagnostic) {
  const mark = MOCK_RECT_ANNOTATIONS.find(
    (item) => diagnostic.rect && intersects(item.rect, diagnostic.rect),
  );
  if (!mark) return;
  const gap = 6;
  const chipWidth = 38;
  const end = mark.rect.x + mark.rect.width;
  const right = end + gap + chipWidth <= width;
  return {
    mark,
    right,
    x: right ? end + gap : mark.rect.x - gap - chipWidth,
    y: mark.rect.y + mark.rect.height / 2 - 12,
    width: chipWidth,
  };
}

function rectStyle(r: Rect): CSSProperties {
  return { left: r.x, top: r.y, width: r.width, height: r.height };
}

function diagnosticLabel(d: MockDiagnostic) {
  return `${d.id.toUpperCase()} ${kinds[d.kind].label}・${d.title}`;
}

export default function CodexProposal2() {
  const [layer, setLayer] = useState<Layer>("both");
  const [filter, setFilter] = useState<"all" | MockDiagnostic["kind"]>("all");
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [scale, setScale] = useState(1);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<{ items: MockDiagnostic[]; manual: boolean } | null>(null);
  const scene = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const promptText = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const dialogId = useId();
  const activeDiag = MOCK_DIAGNOSTICS.find((d) => d.id === active);
  const activeMark = MOCK_RECT_ANNOTATIONS.find((m) => m.id === active);
  const dock = activeDiag && layer === "both" ? dockFor(activeDiag) : undefined;
  const visible = MOCK_DIAGNOSTICS.filter((d) => filter === "all" || d.kind === filter);
  const selectedItems = MOCK_DIAGNOSTICS.filter((d) => selected.includes(d.id));

  useLayoutEffect(() => {
    const element = scene.current;
    if (!element) return;
    const resize = () => setScale(element.clientWidth / width);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const area = canvas.current;
    const popup = card.current;
    const anchor = area?.querySelector<HTMLElement>(`[data-cx2-anchor="${active}"]`);
    if (!area || !popup || !anchor) return;
    function place() {
      if (!area || !popup || !anchor) return;
      const bounds = area.getBoundingClientRect();
      const target = anchor.getBoundingClientRect();
      const w = popup.offsetWidth;
      const h = popup.offsetHeight;
      const below = target.bottom - bounds.top + 8;
      const y = below + h <= bounds.height - 8 ? below : target.top - bounds.top - h - 8;
      const x = target.left - bounds.left + target.width / 2 - w / 2;
      popup.style.left = `${Math.max(8, Math.min(x, bounds.width - w - 8))}px`;
      popup.style.top = `${Math.max(8, Math.min(y, bounds.height - h - 8))}px`;
    }
    place();
    popup.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(area);
    observer.observe(popup);
    return () => observer.disconnect();
  }, [active, layer, scale]);

  useEffect(() => {
    if (!active) return;
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        !card.current?.contains(event.target) &&
        !event.target.closest("[data-cx2-trigger]")
      )
        setActive(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !dialog.current?.open) {
        setActive(null);
        opener.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [active]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useLayoutEffect(() => {
    if (!preview) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    if (preview.manual) {
      promptText.current?.focus();
      promptText.current?.select();
    }
  }, [preview]);

  function activate(id: string, button: HTMLButtonElement) {
    opener.current = button;
    setActive((current) => (current === id ? null : id));
  }

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((key) => key !== id) : [...current, id],
    );
  }

  async function copy(items: MockDiagnostic[]) {
    try {
      await navigator.clipboard.writeText(buildDiagnosticsPrompt(items));
      if (dialog.current?.open) dialog.current.close();
      setNotice(`${items.length} 件の診断プロンプトをコピーしました`);
    } catch {
      setPreview({ items, manual: true });
    }
  }

  return (
    <div className="cx2-root">
      <style>{styles}</style>
      <header className="cx2-header">
        <div className="cx2-brand">
          <span className="cx2-logo">
            <Scan size={22} />
          </span>
          Scope
        </div>
        <span className="cx2-divider" />
        <div className="cx2-crumb">
          <PanelsTopLeft size={15} />
          チェックアウト
          <ChevronRight size={13} />
          <strong>診断レビュー</strong>
        </div>
        <span className="cx2-run">
          <CircleCheck size={14} />
          診断完了
        </span>
      </header>

      <main className="cx2-layout">
        <section className="cx2-preview" aria-label="キャンバスプレビュー">
          <div className="cx2-tools">
            <h2>
              <Monitor size={17} />
              プレビュー
            </h2>
            <div className="cx2-layers" role="group" aria-label="表示レイヤー">
              {layers.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={layer === id}
                  onClick={() => {
                    setActive(null);
                    setLayer(id);
                  }}
                >
                  <Icon size={14} />
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="cx2-canvas" ref={canvas}>
            <div className="cx2-browser">
              <div className="cx2-chrome">
                <span className="cx2-lights" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <div className="cx2-address">
                  <LockKeyhole size={11} />
                  127.0.0.1:5174<span>/checkout</span>
                </div>
                <Globe2 size={13} />
              </div>
              {layer !== "annotations" && (
                <div className="cx2-strip">
                  <span className="cx2-strip-label">
                    <Activity size={14} />
                    画面なし
                  </span>
                  {withoutRect.map((d) => (
                    <button
                      key={d.id}
                      data-cx2-anchor={d.id}
                      data-cx2-trigger=""
                      aria-expanded={active === d.id}
                      aria-label={diagnosticLabel(d)}
                      title={d.title}
                      onClick={(e) => activate(d.id, e.currentTarget)}
                    >
                      <i className="cx2-dot" data-severity={d.severity} />
                      <b>{d.id.toUpperCase()}</b>
                      {d.statusCode ? `${kinds[d.kind].label} ${d.statusCode}` : d.title}
                    </button>
                  ))}
                </div>
              )}
              <div
                className="cx2-scene"
                ref={scene}
                style={{ aspectRatio: `${width} / ${height}` }}
              >
                <div
                  className="cx2-logical"
                  style={{ width, height, transform: `scale(${scale})` }}
                >
                  <MockCheckoutScene>
                    {layer !== "diagnostics" &&
                      MOCK_RECT_ANNOTATIONS.map((m) => (
                        <div
                          key={m.id}
                          className="cx2-mark"
                          style={{ ...rectStyle(m.rect), "--cx2-ink": m.color } as CSSProperties}
                        >
                          <button
                            className="cx2-number"
                            data-cx2-anchor={m.id}
                            data-cx2-trigger=""
                            aria-label={`注釈 #${m.num} を表示`}
                            aria-expanded={active === m.id}
                            onClick={(e) => activate(m.id, e.currentTarget)}
                          >
                            #{m.num}
                          </button>
                        </div>
                      ))}
                    {layer !== "annotations" &&
                      MOCK_DIAGNOSTICS.map((d) => {
                        if (!d.rect) return null;
                        const linked = layer === "both" ? dockFor(d) : undefined;
                        const button = (
                          <button
                            className={linked ? "cx2-dock" : "cx2-pin"}
                            aria-label={diagnosticLabel(d)}
                            title={d.title}
                            data-cx2-anchor={d.id}
                            data-cx2-trigger=""
                            aria-expanded={active === d.id}
                            data-side={linked?.right ? "right" : "left"}
                            style={
                              linked
                                ? { left: linked.x, top: linked.y, width: linked.width }
                                : undefined
                            }
                            onClick={(e) => activate(d.id, e.currentTarget)}
                          >
                            {linked && <Link2 size={11} />}
                            {d.id.toUpperCase()}
                          </button>
                        );
                        return linked ? (
                          <span key={d.id}>{button}</span>
                        ) : (
                          <div key={d.id} className="cx2-hit" style={rectStyle(d.rect)}>
                            {button}
                          </div>
                        );
                      })}
                  </MockCheckoutScene>
                </div>
              </div>
            </div>

            {(activeDiag || activeMark) && (
              <div
                className="cx2-pop"
                ref={card}
                role="dialog"
                aria-labelledby={titleId}
                tabIndex={-1}
              >
                <div className="cx2-pop-head">
                  <span className="cx2-meta">
                    {activeDiag ? (
                      <>
                        <b>{activeDiag.id.toUpperCase()}</b>
                        {kinds[activeDiag.kind].label}
                        <i className="cx2-dot" data-severity={activeDiag.severity} />
                        {activeDiag.severity === "error" ? "エラー" : "警告"}
                      </>
                    ) : (
                      <>
                        <SquareDashed size={14} />
                        注釈 #{activeMark?.num}
                      </>
                    )}
                  </span>
                  <button
                    className="cx2-close"
                    aria-label="詳細を閉じる"
                    onClick={() => {
                      setActive(null);
                      opener.current?.focus();
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <h3 id={titleId}>{activeDiag?.title ?? activeMark?.body}</h3>
                {activeDiag && (
                  <>
                    <p>{activeDiag.message}</p>
                    <div className="cx2-source">
                      <FileCode2 size={13} />
                      {activeDiag.source}
                    </div>
                    {dock && (
                      <div className="cx2-link-note">
                        <Link2 size={13} />
                        注釈 #{dock.mark.num} の外周に表示中
                      </div>
                    )}
                    <div className="cx2-pop-actions">
                      <button className="cx2-primary" onClick={() => void copy([activeDiag])}>
                        <Copy size={14} />
                        この診断だけプロンプトをコピー
                      </button>
                      <button
                        className="cx2-secondary"
                        aria-pressed={selected.includes(activeDiag.id)}
                        onClick={() => toggle(activeDiag.id)}
                      >
                        {selected.includes(activeDiag.id) ? (
                          <Check size={15} />
                        ) : (
                          <ListPlus size={15} />
                        )}
                        {selected.includes(activeDiag.id)
                          ? "まとめてプロンプトから外す"
                          : "まとめてプロンプトに追加"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="cx2-legend">
            {layer !== "diagnostics" && (
              <span>
                <SquareDashed size={13} color="#7652df" />
                四角形注釈
              </span>
            )}
            {layer !== "annotations" && (
              <span>
                <ScanLine size={14} color="#137d9d" />
                診断位置
              </span>
            )}
            {layer === "both" && (
              <span>
                <Link2 size={14} color="#137d9d" />
                外周に退避 <b>{MOCK_DIAGNOSTICS.filter(dockFor).length}</b>
              </span>
            )}
            <code>
              {width} × {height}
            </code>
          </div>
        </section>

        <aside className="cx2-inspector" aria-label="診断インスペクター">
          <div className="cx2-inspector-head">
            <h1>
              <span className="cx2-pulse">
                <Activity size={18} />
              </span>
              自動診断<span className="cx2-count">{MOCK_DIAGNOSTICS.length}</span>
            </h1>
            <div className="cx2-totals">
              <span>
                <i className="cx2-dot" data-severity="error" />
                エラー <b>{errorCount}</b>
              </span>
              <span>
                <i className="cx2-dot" data-severity="warning" />
                警告 <b>{MOCK_DIAGNOSTICS.length - errorCount}</b>
              </span>
            </div>
            <div className="cx2-filters" role="group" aria-label="診断種別">
              {(["all", "console", "network", "a11y"] as const).map((key) => (
                <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {key === "all" ? "すべて" : kinds[key].label}
                </button>
              ))}
            </div>
          </div>
          <div className="cx2-list">
            {[true, false].map((onScreen) => {
              const items = visible.filter((d) => Boolean(d.rect) === onScreen);
              if (!items.length) return null;
              return (
                <section className="cx2-group" key={String(onScreen)}>
                  <h2>
                    {onScreen ? <MapPin size={13} /> : <Activity size={13} />}
                    {onScreen ? "画面上" : "画面なし"}
                    <span>{items.length}</span>
                  </h2>
                  {items.map((d) => {
                    const { Icon, label } = kinds[d.kind];
                    const isSelected = selected.includes(d.id);
                    return (
                      <div className="cx2-row" key={d.id} data-active={active === d.id}>
                        <button
                          className="cx2-row-detail"
                          data-cx2-trigger=""
                          aria-label={diagnosticLabel(d)}
                          aria-expanded={active === d.id}
                          onClick={(e) => {
                            if (layer === "annotations") setLayer("both");
                            activate(d.id, e.currentTarget);
                          }}
                        >
                          <span className="cx2-kind" data-kind={d.kind}>
                            <Icon size={17} />
                          </span>
                          <span className="cx2-row-text">
                            <span className="cx2-row-meta">
                              <b>{d.id.toUpperCase()}</b>
                              <span>{label}</span>
                              <i
                                className="cx2-dot"
                                data-severity={d.severity}
                                aria-label={d.severity === "error" ? "エラー" : "警告"}
                              />
                            </span>
                            <strong title={d.title}>{d.title}</strong>
                          </span>
                        </button>
                        <button
                          className="cx2-add"
                          aria-pressed={isSelected}
                          aria-label={`${d.id.toUpperCase()} をまとめてプロンプト${isSelected ? "から外す" : "に追加"}`}
                          title={isSelected ? "出力から外す" : "まとめて出力に追加"}
                          onClick={() => toggle(d.id)}
                        >
                          {isSelected ? <Check size={15} /> : <Plus size={15} />}
                        </button>
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
          <div className="cx2-batch">
            <div>
              <h2>
                <FileText size={16} />
                まとめてプロンプト
              </h2>
              <span>
                選択 <b>{selected.length}</b> 件
              </span>
            </div>
            <p>
              {selected.length
                ? selectedItems.map((d) => d.id.toUpperCase()).join(" ・ ")
                : "各診断の ＋ で出力に追加"}
            </p>
            <button
              className="cx2-primary"
              disabled={!selected.length}
              onClick={() => {
                setActive(null);
                setPreview({ items: selectedItems, manual: false });
              }}
            >
              プロンプトをプレビュー
              <ChevronRight size={15} />
            </button>
          </div>
        </aside>
      </main>

      <div role="status" className="cx2-toast" data-visible={Boolean(notice)}>
        {notice && (
          <>
            <CheckCheck size={16} />
            {notice}
          </>
        )}
      </div>
      <dialog
        className="cx2-dialog"
        ref={dialog}
        aria-labelledby={dialogId}
        onClose={() => setPreview(null)}
      >
        {preview && (
          <>
            <div className="cx2-dialog-head">
              <h2 id={dialogId}>
                <FileText size={18} />
                プロンプトのプレビュー
              </h2>
              <button
                className="cx2-close"
                aria-label="プレビューを閉じる"
                onClick={() => dialog.current?.close()}
              >
                <X size={17} />
              </button>
            </div>
            <p className="cx2-dialog-meta">
              選択した診断 {preview.items.length} 件{" "}
              <span>{preview.items.map((d) => d.id.toUpperCase()).join(" · ")}</span>
            </p>
            <textarea
              ref={promptText}
              readOnly
              aria-label="生成したプロンプト"
              value={buildDiagnosticsPrompt(preview.items)}
            />
            {preview.manual && (
              <p role="status">テキストを選択しました。標準のコピー操作で取得できます。</p>
            )}
            <div className="cx2-dialog-foot">
              <button className="cx2-primary" onClick={() => void copy(preview.items)}>
                <Copy size={15} />
                プロンプトをコピー
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}

const styles = `
.cx2-root {
  --cx2-purple: #7652df;
  --cx2-teal: #137d9d;
  --cx2-line: #e3e4e9;
  --cx2-muted: #656a77;
  width: 100%; height: 100vh; overflow: hidden; display: flex; flex-direction: column;
  background: #f5f6f8; color: #262835; isolation: isolate;
  font: 13px/1.45 Inter, "Noto Sans CJK JP", "Hiragino Sans", Meiryo, system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cx2-root, .cx2-root * { box-sizing: border-box; }
.cx2-root :is(h1,h2,h3,p) { margin: 0; }
.cx2-root button { font: inherit; color: inherit; border: 0; padding: 0; cursor: pointer; background: transparent; }
.cx2-root button:focus-visible, .cx2-root textarea:focus-visible { outline: 2px solid #7652df; outline-offset: 2px; z-index: 4; }
.cx2-root button:disabled { cursor: default; opacity: 1; }
.cx2-root svg { flex: none; stroke-width: 1.8; }
.cx2-header, .cx2-brand, .cx2-crumb, .cx2-run, .cx2-tools, .cx2-layers, .cx2-root h2,
.cx2-chrome, .cx2-lights, .cx2-address, .cx2-strip, .cx2-strip-label, .cx2-strip button,
.cx2-legend, .cx2-legend span, .cx2-inspector h1, .cx2-totals, .cx2-totals span, .cx2-filters,
.cx2-row, .cx2-row-detail, .cx2-row-meta, .cx2-batch > div, .cx2-pop-head, .cx2-meta,
.cx2-source, .cx2-link-note, .cx2-dialog-head, .cx2-dialog-foot, .cx2-toast { display: flex; align-items: center; }
.cx2-header { flex: 0 0 55px; padding: 0 22px; gap: 18px; background: white; border-bottom: 1px solid var(--cx2-line); }
.cx2-brand { gap: 8px; color: #282533; font-size: 23px; letter-spacing: -1.3px; font-weight: 750; }
.cx2-logo { position: relative; display: grid; place-items: center; width: 29px; height: 29px; border-radius: 8px; background: var(--cx2-purple); color: white; }
.cx2-logo::after { content: ""; position: absolute; width: 6px; height: 6px; border-radius: 2px; background: currentColor; }
.cx2-divider { width: 1px; height: 19px; background: var(--cx2-line); }
.cx2-crumb { gap: 9px; color: var(--cx2-muted); font-size: 12px; }
.cx2-crumb strong { color: #43434e; font-weight: 600; }
.cx2-run { margin-left: auto; gap: 6px; border: 1px solid #d3e9df; color: #277557; background: #f2faf5; padding: 4px 9px; border-radius: 20px; font-size: 11px; font-weight: 650; }
.cx2-layout { flex: 1; min-height: 0; padding: 16px; display: grid; grid-template-columns: minmax(0,1fr) clamp(286px,27vw,346px); gap: 14px; }
.cx2-preview, .cx2-inspector { display: flex; flex-direction: column; overflow: hidden; min-width: 0; min-height: 0; background: white; border: 1px solid #dedfe6; border-radius: 13px; box-shadow: 0 2px 5px #29293405; }
.cx2-tools { flex: none; min-height: 58px; padding: 8px 17px; justify-content: space-between; gap: 10px; border-bottom: 1px solid var(--cx2-line); }
.cx2-root h2 { font-size: 14px; gap: 8px; font-weight: 680; }
.cx2-tools h2 svg { color: #565b6b; }
.cx2-layers { padding: 3px; gap: 2px; background: #f3f3f6; border: 1px solid #e6e6ed; border-radius: 9px; }
.cx2-layers button { display: inline-flex; align-items: center; gap: 5px; border: 1px solid transparent; padding: 5px 9px; border-radius: 6px; color: #656571; font-size: 11.5px; white-space: nowrap; }
.cx2-layers button:hover { color: #5434ad; }
.cx2-layers button[aria-pressed="true"] { background: white; border-color: #dfd6f8; color: #6542c0; font-weight: 650; box-shadow: 0 1px 3px #31294d13; }
.cx2-canvas { position: relative; flex: 1; min-height: 0; display: grid; place-items: center; container-type: size; background: radial-gradient(circle,#d9dce5 .85px,transparent 1px) 1px 1px / 15px 15px, #f3f4f7; }
.cx2-browser { width: min(calc(100cqw - 30px), calc((100cqh - 94px) * 1.46154), 1060px); background: white; border: 1px solid #cfd2dc; border-radius: 10px; overflow: hidden; box-shadow: 0 9px 24px -12px #30344845, 0 2px 5px #252a380c; }
.cx2-chrome { position: relative; height: 30px; padding: 0 12px; justify-content: space-between; color: #9295a3; border-bottom: 1px solid var(--cx2-line); background: #fafbfc; }
.cx2-lights { gap: 4px; }
.cx2-lights i { width: 6px; height: 6px; border-radius: 50%; background: #ced0d9; }
.cx2-address { position: absolute; left: 50%; transform: translateX(-50%); gap: 5px; color: #666b79; font: 10px/1.2 ui-monospace, monospace; white-space: nowrap; }
.cx2-address span { color: #343746; margin-left: -5px; }
.cx2-strip { min-height: 38px; padding: 5px 12px; gap: 7px; background: #f0f7f9; border-bottom: 1px solid #d5e5e9; }
.cx2-strip-label { gap: 5px; color: #365c6b; font-size: 10.5px; font-weight: 650; padding-right: 8px; border-right: 1px solid #c7dce2; white-space: nowrap; }
.cx2-strip button { gap: 5px; padding: 3px 7px; border: 1px solid #cbdde2; border-radius: 5px; font-size: 10.5px; background: white; color: #394b55; white-space: nowrap; }
.cx2-strip button:hover, .cx2-strip button[aria-expanded="true"] { border-color: var(--cx2-teal); background: #e5f4f8; }
.cx2-strip button b, .cx2-meta b, .cx2-row-meta b { font: 700 10px/1.2 ui-monospace, monospace; letter-spacing: .035em; }
.cx2-dot { display: inline-block; flex: none; width: 6px; height: 6px; border-radius: 50%; background: #c48a29; }
.cx2-dot[data-severity="error"] { background: #d05c65; }
.cx2-scene { position: relative; width: 100%; }
.cx2-logical { position: absolute; left: 0; top: 0; transform-origin: top left; }
.cx2-mark, .cx2-hit { position: absolute; pointer-events: none; border-radius: 5px; }
.cx2-mark { border: 2px solid var(--cx2-ink); box-shadow: inset 0 0 0 1px #ffffff80; background: color-mix(in srgb,var(--cx2-ink) 3%,transparent); }
.cx2-mark::before, .cx2-mark::after { content: ""; position: absolute; width: 5px; height: 5px; background: white; border: 1px solid var(--cx2-ink); bottom: -3px; }
.cx2-mark::before { left: -3px; }
.cx2-mark::after { right: -3px; }
.cx2-root .cx2-number, .cx2-root .cx2-pin, .cx2-root .cx2-dock { position: absolute; display: inline-flex; align-items: center; justify-content: center; pointer-events: auto; height: 24px; border-radius: 6px; font: 700 12px/1 ui-monospace, monospace; box-shadow: 0 1px 3px #28354625; }
.cx2-root .cx2-number { left: -3px; top: -12px; padding: 0 6px; color: white; background: var(--cx2-ink); border: 1.5px solid white; }
.cx2-hit { border: 1.5px dashed #2589a4; background: #1687a30a; }
.cx2-root .cx2-pin { top: -12px; right: -2px; padding: 0 6px; background: #e8f8fc; border: 1px solid var(--cx2-teal); color: #075b78; }
.cx2-root .cx2-dock { gap: 2px; color: white; background: #13738e; border: 1px solid #0b657f; }
.cx2-dock::before { content: ""; position: absolute; width: 7px; border-top: 2px solid var(--cx2-teal); right: 100%; pointer-events: none; }
.cx2-dock[data-side="left"]::before { left: 100%; right: auto; }
.cx2-root :is(.cx2-pin,.cx2-dock,.cx2-number):is(:hover,[aria-expanded="true"]) { outline: 2px solid #163e4a; outline-offset: 2px; }
.cx2-legend { flex: none; height: 36px; padding: 0 15px; gap: 16px; border-top: 1px solid var(--cx2-line); color: var(--cx2-muted); font-size: 10.5px; }
.cx2-legend span { gap: 5px; }
.cx2-legend b { color: #226a80; font-size: 10px; padding: 0 4px; border-radius: 3px; background: #ebf6f9; }
.cx2-legend code { margin-left: auto; font: 10px/1 ui-monospace, monospace; color: #757887; }
.cx2-inspector-head { flex: none; padding: 18px 17px 12px; border-bottom: 1px solid var(--cx2-line); }
.cx2-inspector h1 { gap: 9px; font-size: 18px; font-weight: 700; letter-spacing: -.04em; }
.cx2-pulse, .cx2-kind { display: grid; place-items: center; border-radius: 8px; }
.cx2-pulse { width: 31px; height: 31px; color: #7152bf; background: #f0eafb; }
.cx2-count { margin-left: auto; background: #f3f3f6; border: 1px solid #e6e6ec; border-radius: 6px; padding: 2px 7px; font: 600 12px/1.35 ui-monospace, monospace; color: #5c5e6b; }
.cx2-totals { gap: 14px; color: var(--cx2-muted); margin: 10px 0 14px; font-size: 11px; }
.cx2-totals span { gap: 5px; }
.cx2-totals b { color: #454753; }
.cx2-filters { gap: 4px; }
.cx2-filters button { font-size: 11px; font-weight: 570; padding: 4px 10px; border-radius: 6px; border: 1px solid transparent; color: #656875; }
.cx2-filters button:hover, .cx2-close:hover { background: #f2f2f6; }
.cx2-filters button[aria-pressed="true"] { background: #f1edfc; border-color: #e5dcfa; color: #6643b8; }
.cx2-list { flex: 1; min-height: 0; padding: 5px 10px 10px; overflow: auto; scrollbar-width: thin; }
.cx2-group h2 { gap: 5px; margin: 12px 6px 4px; font-size: 11px; font-weight: 650; color: #696c79; }
.cx2-group h2 span { margin-left: 1px; padding: 0 4px; border-radius: 4px; font: 10px/15px ui-monospace, monospace; color: #6e7180; background: #f0f1f5; }
.cx2-row { gap: 4px; padding: 0 5px; border: 1px solid transparent; border-radius: 7px; }
.cx2-row:hover { background: #f7f8fa; }
.cx2-row[data-active="true"] { border-color: #cbe2e9; background: #f0f8fa; }
.cx2-root .cx2-row-detail { min-width: 0; flex: 1; gap: 9px; padding: 9px 0; text-align: left; align-self: stretch; }
.cx2-kind { width: 31px; height: 31px; flex: none; background: #e8f4f4; color: #227978; }
.cx2-kind[data-kind="console"] { background: #f0ecfa; color: #7655ac; }
.cx2-kind[data-kind="network"] { background: #ecf1fc; color: #4e72a5; }
.cx2-row-text { min-width: 0; }
.cx2-row-meta { gap: 6px; color: #727581; font-size: 10px; line-height: 1.2; }
.cx2-row-meta b { color: #444956; padding-right: 6px; border-right: 1px solid #d9dbe2; }
.cx2-row-meta .cx2-dot { width: 5px; height: 5px; }
.cx2-row-text strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 4px; color: #343642; font-size: 12px; font-weight: 600; }
.cx2-root .cx2-add, .cx2-root .cx2-close { display: grid; place-items: center; width: 26px; height: 26px; flex: none; border-radius: 6px; color: #646a77; }
.cx2-root .cx2-add { border: 1px solid #dfe1e8; background: white; }
.cx2-root .cx2-add:hover, .cx2-root .cx2-add[aria-pressed="true"] { background: #f0eafb; border-color: #c5b5ed; color: #6d49c5; }
.cx2-batch { margin-top: auto; padding: 15px 17px; border-top: 1px solid #e4deef; background: #faf9fd; }
.cx2-batch > div { justify-content: space-between; gap: 3px; }
.cx2-batch h2 { font-size: 13px; gap: 6px; }
.cx2-batch h2 svg { color: #7652ba; }
.cx2-batch > div > span { color: #6748ad; font-size: 10px; padding: 2px 6px; border: 1px solid #e7dff7; border-radius: 5px; background: #f3effa; }
.cx2-batch p { margin: 7px 0 11px; color: var(--cx2-muted); font-size: 11px; }
.cx2-root .cx2-primary, .cx2-root .cx2-secondary { display: flex; justify-content: center; align-items: center; gap: 7px; min-height: 34px; border-radius: 7px; padding: 6px 10px; font-weight: 650; font-size: 12px; }
.cx2-root .cx2-primary { background: var(--cx2-purple); color: white; }
.cx2-root .cx2-primary:hover:not(:disabled) { background: #6744c9; }
.cx2-root .cx2-primary:disabled { background: #e7e2f2; color: #70667e; }
.cx2-batch .cx2-primary { width: 100%; }
.cx2-root .cx2-secondary { color: #5e468c; background: white; border: 1px solid #dcd5e8; }
.cx2-root .cx2-secondary:hover { background: #f8f5fc; }
.cx2-pop { position: absolute; z-index: 3; width: min(286px,calc(100% - 16px)); max-height: calc(100% - 16px); overflow: auto; padding: 12px 14px 14px; border: 1px solid #b8d2da; border-radius: 11px; background: white; box-shadow: 0 7px 26px #22344826, 0 2px 7px #22344812; outline: none; }
.cx2-pop-head, .cx2-dialog-head { justify-content: space-between; }
.cx2-meta { gap: 6px; color: #636978; font-size: 11px; }
.cx2-meta b { background: #e6f4f8; color: #116882; border-radius: 4px; padding: 3px 5px; }
.cx2-meta .cx2-dot { margin-left: 2px; }
.cx2-pop h3 { margin: 7px 0; font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
.cx2-pop p { font-size: 11.5px; line-height: 1.65; color: #555c69; overflow-wrap: anywhere; }
.cx2-source, .cx2-link-note { gap: 5px; font-size: 10px; margin-top: 7px; }
.cx2-source { color: #5f6674; font-family: ui-monospace, monospace; }
.cx2-link-note { color: #166e86; }
.cx2-pop-actions { display: grid; gap: 6px; margin-top: 12px; }
.cx2-dialog { width: min(580px,92vw); max-height: 90vh; margin: auto; padding: 20px; background: white; color: #2d303b; border: 1px solid #d8d6e0; border-radius: 13px; box-shadow: 0 18px 64px #2322332e; }
.cx2-dialog::backdrop { background: #24253555; }
.cx2-dialog h2 { font-size: 17px; }
.cx2-dialog p { color: var(--cx2-muted); font-size: 12px; margin: 10px 0; }
.cx2-dialog-meta span { margin-left: 8px; color: #126d89; font: 600 11px ui-monospace, monospace; }
.cx2-dialog textarea { width: 100%; height: min(290px,45vh); resize: vertical; padding: 13px; border-radius: 7px; border: 1px solid #dcdee6; color: #383947; background: #f8f8fb; font: 12px/1.75 ui-monospace, monospace; }
.cx2-dialog-foot { justify-content: flex-end; margin-top: 12px; }
.cx2-toast { position: fixed; left: 50%; bottom: 19px; transform: translateX(-50%); z-index: 5; gap: 8px; padding: 8px 14px; background: #243d45; color: white; border-radius: 8px; font-size: 12px; pointer-events: none; opacity: 0; }
.cx2-toast[data-visible="true"] { opacity: 1; }
@media (max-width: 900px) {
  .cx2-layout { grid-template-columns: minmax(0,1fr) 270px; padding: 10px; gap: 9px; }
  .cx2-tools { flex-wrap: wrap; padding: 8px 10px; }
  .cx2-legend { gap: 8px; }
}
@media (max-width: 680px) {
  .cx2-header { padding: 0 10px; gap: 9px; }
  .cx2-crumb { gap: 5px; font-size: 10px; }
  .cx2-layout { grid-template-columns: 1fr; grid-template-rows: minmax(280px,3fr) minmax(170px,2fr); overflow: auto; }
  .cx2-inspector-head { padding: 8px 12px; }
  .cx2-inspector h1 { font-size: 15px; }
  .cx2-totals { float: right; margin: 5px 0 0; }
  .cx2-filters { margin-top: 4px; gap: 1px; }
  .cx2-filters button { padding-inline: 5px; }
  .cx2-batch { padding: 8px 12px; }
  .cx2-batch p { margin: 3px 0; }
  .cx2-browser { width: min(calc(100cqw - 12px), calc((100cqh - 78px) * 1.46154)); }
  .cx2-strip { padding-inline: 4px; gap: 3px; flex-wrap: wrap; }
}
`;
