import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  Accessibility,
  Activity,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Copy,
  Globe2,
  Layers,
  Layers2,
  Monitor,
  Scan,
  Send,
  SquareDashed,
  SquareTerminal,
  Terminal,
  TriangleAlert,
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
  id: "codex-1",
  name: "Codex 案1 · 診断ドック",
  summary:
    "手描き注釈を透かして診断対象を示し、選んだ診断だけをインスペクターからプロンプトにします。",
} as const;

const kinds = {
  a11y: { label: "A11y", Icon: Accessibility },
  console: { label: "Console", Icon: Terminal },
  network: { label: "Network", Icon: Globe2 },
};
const severities = { all: "すべて", error: "エラー", warning: "警告" } as const;
type Severity = keyof typeof severities;
type Layer = "diagnostics" | "annotations";
const layers = ["diagnostics", "annotations"] as const;

function bounds(rect: NonNullable<MockDiagnostic["rect"]>): CSSProperties {
  return {
    left: `${(rect.x / MOCK_VIEWPORT.width) * 100}%`,
    top: `${(rect.y / MOCK_VIEWPORT.height) * 100}%`,
    width: `${(rect.width / MOCK_VIEWPORT.width) * 100}%`,
    height: `${(rect.height / MOCK_VIEWPORT.height) * 100}%`,
  };
}

function CheckoutPreview({
  diagnostics,
  activeId,
  ghost,
  layer,
  annotationId,
}: {
  diagnostics: MockDiagnostic[];
  activeId?: string;
  ghost: boolean;
  layer: Layer;
  annotationId: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const viewport = frame.current;
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      setScale(entry.contentRect.width / MOCK_VIEWPORT.width);
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="cx1-browser">
      <div className="cx1-chrome">
        <span className="cx1-lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="cx1-location">
          <Globe2 size={12} />
          127.0.0.1:5174<b>/checkout</b>
        </span>
      </div>
      <div
        className="cx1-frame"
        ref={frame}
        style={{ aspectRatio: `${MOCK_VIEWPORT.width}/${MOCK_VIEWPORT.height}` }}
      >
        <div
          style={{
            width: MOCK_VIEWPORT.width,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          <MockCheckoutScene>
            <div className="cx1-overlays" aria-hidden="true">
              {MOCK_RECT_ANNOTATIONS.map((mark) => (
                <div
                  key={mark.id}
                  className="cx1-mark"
                  style={{ ...bounds(mark.rect), color: mark.color }}
                  data-ghost={layer === "diagnostics" && ghost}
                  data-active={layer === "annotations" && annotationId === mark.id}
                >
                  <span>#{mark.num}</span>
                </div>
              ))}
              {layer === "diagnostics" &&
                diagnostics.map(
                  (item) =>
                    item.rect && (
                      <div
                        key={item.id}
                        className="cx1-target"
                        style={bounds(item.rect)}
                        data-active={item.id === activeId}
                      >
                        <span>
                          <Scan size={11} />
                          {item.id.toUpperCase()}
                          <i />
                          {kinds[item.kind].label}
                        </span>
                      </div>
                    ),
                )}
            </div>
          </MockCheckoutScene>
        </div>
      </div>
    </div>
  );
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Embedded comparison frames may only support the legacy clipboard action.
    const previousFocus = document.activeElement;
    const field = document.createElement("textarea");
    field.value = value;
    field.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none";
    document.body.append(field);
    try {
      field.select();
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      field.remove();
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    }
  }
}

export default function CodexProposal1() {
  const id = useId();
  const [layer, setLayer] = useState<Layer>("diagnostics");
  const [ghost, setGhost] = useState(true);
  const [severity, setSeverity] = useState<Severity>("all");
  const [checked, setChecked] = useState(() =>
    MOCK_DIAGNOSTICS.filter((d) => d.overlapsRectId).map((d) => d.id),
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [annotationId, setAnnotationId] = useState(MOCK_RECT_ANNOTATIONS[0].id);
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState<{ message: string; success: boolean } | null>(null);
  const isDiagnosis = layer === "diagnostics";
  const selected = MOCK_DIAGNOSTICS.filter((d) => checked.includes(d.id));
  const visible = MOCK_DIAGNOSTICS.filter((d) => severity === "all" || d.severity === severity);
  const hiddenCount = selected.filter((d) => !visible.includes(d)).length;
  const allChecked = visible.every((d) => checked.includes(d.id));
  const active =
    visible.find((d) => d.id === (hovered ?? focused)) ??
    visible.find((d) => d.id === lastChecked && checked.includes(d.id)) ??
    visible.find((d) => checked.includes(d.id));
  const marked = visible.filter((d) => d === active || checked.includes(d.id));
  const annotation = MOCK_RECT_ANNOTATIONS.find((mark) => mark.id === annotationId)!;
  const prompt = buildDiagnosticsPrompt(selected);
  const previewOpen = expanded && selected.length > 0;

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function toggleDiagnostic(item: MockDiagnostic) {
    setChecked((current) =>
      current.includes(item.id) ? current.filter((key) => key !== item.id) : [...current, item.id],
    );
    setLastChecked(item.id);
  }

  function switchLayer(next: Layer) {
    setLayer(next);
    setHovered(null);
    setFocused(null);
    setNotice(null);
  }

  async function copyPrompt() {
    const success = await copyText(prompt);
    setNotice({
      success,
      message: success
        ? `診断 ${selected.length} 件のプロンプトをコピーしました`
        : "コピーできませんでした。プレビューの本文を選択してコピーしてください。",
    });
    if (!success) setExpanded(true);
  }

  return (
    <div className="cx1-root">
      <style>{styles}</style>
      <header className="cx1-top">
        <span className="cx1-brand">
          <span className="cx1-logo">
            <Layers size={20} />
          </span>
          Scope
        </span>
        <span className="cx1-divider" />
        <span className="cx1-project">ストアフロント</span>
        <ChevronRight size={13} />
        <span>UI レビュー</span>
        <span className="cx1-local">
          <i />
          ローカルワークスペース
        </span>
      </header>
      <main className="cx1-workspace">
        <section className="cx1-canvas" aria-label="ページプレビュー">
          <header className="cx1-page-head">
            <div>
              <h1>チェックアウト</h1>
              <p>
                <Monitor size={13} />
                デスクトップ<span>·</span>
                <code>
                  {MOCK_VIEWPORT.width} × {MOCK_VIEWPORT.height}
                </code>
              </p>
            </div>
            {isDiagnosis && (
              <button
                type="button"
                className="cx1-ghost-control"
                role="switch"
                aria-checked={ghost}
                onClick={() => setGhost(!ghost)}
              >
                <Layers2 size={14} />
                注釈を薄く表示
                <span className="cx1-switch" />
              </button>
            )}
          </header>
          <div className="cx1-mat">
            <div className="cx1-fit">
              <CheckoutPreview
                diagnostics={marked}
                activeId={active?.id}
                ghost={ghost}
                layer={layer}
                annotationId={annotationId}
              />
            </div>
            <div className="cx1-legend">
              {isDiagnosis && (
                <span>
                  <i className="cx1-key-target" />
                  診断ターゲット
                </span>
              )}
              <span>
                <i className="cx1-key-mark" />
                手描き注釈
              </span>
            </div>
          </div>
          <div className="cx1-detail">
            <span className="cx1-detail-icon">
              {isDiagnosis ? <Scan size={19} /> : <SquareDashed size={19} />}
            </span>
            <div>
              {isDiagnosis ? (
                active ? (
                  <>
                    <div className="cx1-evidence">
                      <b>{active.id.toUpperCase()}</b>
                      <code>{active.selector ?? "画面上の対象なし"}</code>
                      <span>{active.source}</span>
                    </div>
                    <p>{active.message}</p>
                  </>
                ) : (
                  <p>診断項目にカーソルを合わせると、対象と詳細を確認できます。</p>
                )
              ) : (
                <>
                  <div className="cx1-evidence">
                    <b>#{annotation.num}</b>手描き注釈
                  </div>
                  <p>{annotation.body}</p>
                </>
              )}
            </div>
          </div>
        </section>

        <aside className="cx1-inspector" aria-label="インスペクター">
          <div className="cx1-tabs" role="tablist" aria-label="レビューのレイヤー">
            {layers.map((key) => {
              const diagnosticTab = key === "diagnostics";
              const Icon = diagnosticTab ? Activity : SquareDashed;
              return (
                <button
                  type="button"
                  key={key}
                  id={`${id}-${key}`}
                  role="tab"
                  aria-selected={layer === key}
                  aria-controls={`${id}-panel`}
                  tabIndex={layer === key ? 0 : -1}
                  onClick={() => switchLayer(key)}
                  onKeyDown={(event) => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                    event.preventDefault();
                    let next: Layer = diagnosticTab ? "annotations" : "diagnostics";
                    if (event.key === "Home") next = "diagnostics";
                    if (event.key === "End") next = "annotations";
                    switchLayer(next);
                    document.getElementById(`${id}-${next}`)?.focus();
                  }}
                >
                  <Icon size={16} />
                  {diagnosticTab ? "診断" : "手描き注釈"}
                  <span>
                    {diagnosticTab ? MOCK_DIAGNOSTICS.length : MOCK_RECT_ANNOTATIONS.length}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            className="cx1-panel"
            role="tabpanel"
            id={`${id}-panel`}
            aria-labelledby={`${id}-${layer}`}
          >
            {isDiagnosis ? (
              <>
                <div className="cx1-list-head">
                  <div className="cx1-heading">
                    <h2>診断結果</h2>
                    <button
                      type="button"
                      className="cx1-bulk"
                      onClick={() =>
                        setChecked((current) =>
                          allChecked
                            ? current.filter((key) => !visible.some((d) => d.id === key))
                            : [...new Set([...current, ...visible.map((d) => d.id)])],
                        )
                      }
                    >
                      <CheckCheck size={14} />
                      {allChecked ? "表示中を解除" : "表示中を全選択"}
                    </button>
                  </div>
                  <div className="cx1-filters" role="group" aria-label="重大度フィルタ">
                    {(Object.keys(severities) as Severity[]).map((key) => (
                      <button
                        type="button"
                        key={key}
                        aria-pressed={severity === key}
                        onClick={() => {
                          setSeverity(key);
                          setHovered(null);
                        }}
                      >
                        {key !== "all" && <i data-severity={key} />}
                        {severities[key]}
                        <b>
                          {
                            MOCK_DIAGNOSTICS.filter((d) => key === "all" || key === d.severity)
                              .length
                          }
                        </b>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="cx1-list" aria-label="診断項目">
                  {visible.map((item) => {
                    const { Icon, label } = kinds[item.kind];
                    const SeverityIcon = item.severity === "error" ? CircleAlert : TriangleAlert;
                    return (
                      <label
                        key={item.id}
                        className="cx1-row"
                        data-checked={checked.includes(item.id)}
                        onMouseEnter={() => setHovered(item.id)}
                        onMouseLeave={() => setHovered(null)}
                      >
                        <input
                          type="checkbox"
                          checked={checked.includes(item.id)}
                          onChange={() => toggleDiagnostic(item)}
                          aria-label={`${item.id.toUpperCase()} ${item.title}`}
                          onFocus={() => setFocused(item.id)}
                          onBlur={() => setFocused(null)}
                        />
                        <span className="cx1-row-body">
                          <span className="cx1-row-meta">
                            <b>{item.id.toUpperCase()}</b>
                            <span className="cx1-kind">
                              <Icon size={12} />
                              {label}
                            </span>
                            <span className="cx1-severity" data-severity={item.severity}>
                              <SeverityIcon size={11} />
                              {severities[item.severity]}
                            </span>
                          </span>
                          <strong>{item.title}</strong>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <section className="cx1-dock" aria-label="診断プロンプト生成バー">
                  <div className="cx1-toast-area" role="status">
                    {notice && (
                      <span className="cx1-toast">
                        {notice.success ? <Check size={15} /> : <CircleAlert size={15} />}
                        {notice.message}
                      </span>
                    )}
                  </div>
                  <div className="cx1-dock-head">
                    <span className="cx1-dock-icon">
                      <SquareTerminal size={20} />
                    </span>
                    <div>
                      <h3>診断プロンプト</h3>
                      <p aria-live="polite">
                        <b>{selected.length}</b> 件を選択中
                        {hiddenCount > 0 && `（表示外 ${hiddenCount} 件）`}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="cx1-preview-btn"
                      aria-expanded={previewOpen}
                      aria-controls={`${id}-prompt`}
                      disabled={!selected.length}
                      onClick={() => setExpanded(!previewOpen)}
                    >
                      プレビュー{previewOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    </button>
                  </div>
                  <pre
                    id={`${id}-prompt`}
                    className="cx1-prompt"
                    hidden={!previewOpen}
                    tabIndex={0}
                    aria-label="プロンプト本文"
                  >
                    {prompt}
                  </pre>
                  <div className="cx1-actions">
                    <button type="button" disabled={!selected.length} onClick={copyPrompt}>
                      <Copy size={15} />
                      コピー
                    </button>
                    <button
                      type="button"
                      disabled={!selected.length}
                      title="Agent への送信をシミュレーション"
                      onClick={() =>
                        setNotice({
                          success: true,
                          message: `Agent に診断 ${selected.length} 件を送信しました（デモ）`,
                        })
                      }
                    >
                      <Send size={15} />
                      Agent に送信
                    </button>
                  </div>
                </section>
              </>
            ) : (
              <>
                <div className="cx1-list-head">
                  <h2>手描き注釈</h2>
                </div>
                <div className="cx1-list">
                  {MOCK_RECT_ANNOTATIONS.map((mark) => (
                    <button
                      type="button"
                      className="cx1-note"
                      key={mark.id}
                      aria-pressed={annotationId === mark.id}
                      onClick={() => setAnnotationId(mark.id)}
                    >
                      <span style={{ color: mark.color }}>
                        <SquareDashed size={14} />#{mark.num}
                      </span>
                      <strong>{mark.body}</strong>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}

const styles = `
.cx1-root {
  --cx1-ink: #292734; --cx1-muted: #686674; --cx1-edge: #e1dfe8; --cx1-violet: #7652df; --cx1-teal: #137d9d;
  width: 100%; height: 100vh; overflow: hidden; display: flex; flex-direction: column;
  color: var(--cx1-ink); background: #f5f6f8; font: 13px/1.45 Inter, "Noto Sans CJK JP", "Hiragino Sans", Meiryo, system-ui, sans-serif;
}
.cx1-root *, .cx1-root *::before, .cx1-root *::after { box-sizing: border-box; }
.cx1-root :is(h1,h2,h3,p,pre) { margin: 0; }
.cx1-root button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; }
.cx1-root :is(button,input,pre):focus-visible { outline: 2px solid var(--cx1-violet); outline-offset: 2px; }
.cx1-root button:disabled { cursor: default; opacity: .45; }
.cx1-root svg { flex-shrink: 0; }
.cx1-root code, .cx1-location, .cx1-target span, .cx1-row-meta b, .cx1-kind, .cx1-evidence b, .cx1-prompt { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; }
.cx1-top, .cx1-brand, .cx1-local, .cx1-page-head, .cx1-page-head p, .cx1-ghost-control, .cx1-chrome,
.cx1-location, .cx1-lights, .cx1-legend, .cx1-legend span, .cx1-detail, .cx1-evidence, .cx1-tabs,
.cx1-tabs button, .cx1-heading, .cx1-bulk, .cx1-filters, .cx1-filters button, .cx1-row-meta, .cx1-kind, .cx1-severity,
.cx1-dock-head, .cx1-preview-btn, .cx1-actions button, .cx1-toast, .cx1-note span { display: flex; align-items: center; }
.cx1-top { flex: 0 0 53px; padding: 0 24px; gap: 11px; color: var(--cx1-muted); border-bottom: 1px solid var(--cx1-edge); background: white; font-size: 12px; }
.cx1-brand { gap: 8px; color: #262332; font-size: 22px; font-weight: 750; letter-spacing: -1.2px; }
.cx1-logo, .cx1-dock-icon, .cx1-detail-icon { display: grid; place-items: center; flex: none; border-radius: 8px; }
.cx1-logo { width: 28px; height: 28px; background: var(--cx1-violet); color: white; }
.cx1-divider { height: 17px; width: 1px; background: var(--cx1-edge); margin: 0 4px; }
.cx1-project { color: #413e4e; font-weight: 600; }
.cx1-local { margin-left: auto; gap: 7px; font-size: 11px; }
.cx1-local i { background: #619a85; width: 6px; height: 6px; border-radius: 50%; }
.cx1-workspace { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) clamp(342px, 34%, 430px); }
.cx1-canvas, .cx1-inspector, .cx1-panel, .cx1-mat { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.cx1-page-head { flex: none; justify-content: space-between; gap: 8px; padding: 18px 25px; border-bottom: 1px solid var(--cx1-edge); background: #fcfcfd; }
.cx1-page-head h1 { font-size: 21px; font-weight: 720; letter-spacing: -.045em; }
.cx1-page-head p { margin-top: 4px; gap: 6px; color: var(--cx1-muted); font-size: 11px; }
.cx1-root .cx1-ghost-control { gap: 7px; padding: 6px 9px; border: 1px solid var(--cx1-edge); border-radius: 7px; background: white; font-size: 11px; font-weight: 600; }
.cx1-ghost-control svg { color: var(--cx1-muted); }
.cx1-switch { width: 23px; height: 14px; border-radius: 10px; background: #898792; padding: 2px; }
.cx1-switch::before { display: block; content: ""; width: 10px; height: 10px; background: white; border-radius: 50%; }
.cx1-ghost-control[aria-checked=true] .cx1-switch { background: var(--cx1-violet); }
.cx1-ghost-control[aria-checked=true] .cx1-switch::before { transform: translateX(9px); }
.cx1-mat { flex: 1; padding: 18px 22px 12px; background-color: #f5f6f8; background-image: radial-gradient(#d5d5dd .8px, transparent .9px); background-size: 14px 14px; }
.cx1-fit { flex: 1; min-height: 0; container-type: size; display: grid; place-items: center; }
.cx1-browser { width: min(100cqw, calc((100cqh - 34px) * 760 / 520), 840px); background: white; border-radius: 9px; box-shadow: 0 7px 22px #2e293010, 0 1px 3px #24213017; }
.cx1-chrome { height: 33px; position: relative; justify-content: center; border: 1px solid #dfdde5; border-radius: 9px 9px 0 0; background: #fbfbfc; color: #777482; }
.cx1-lights { position: absolute; left: 12px; gap: 4px; }
.cx1-lights i { width: 7px; height: 7px; border-radius: 50%; background: #d8b4b2; }
.cx1-lights i:nth-child(2) { background: #dfcea6; } .cx1-lights i:nth-child(3) { background: #b1ccbd; }
.cx1-location { font-size: 10.5px; } .cx1-location svg { margin-right: 6px; } .cx1-location b { color: #494653; font-weight: 600; }
.cx1-frame { position: relative; overflow: hidden; border-radius: 0 0 8px 8px; line-height: 1.1; }
.cx1-overlays { position: absolute; inset: 0; pointer-events: none; }
.cx1-mark, .cx1-target { position: absolute; border-radius: 5px; }
.cx1-mark { border: 2px dashed currentColor; } .cx1-mark[data-ghost=true] { opacity: .31; }
.cx1-mark[data-active=true] { outline: 2px solid currentColor; outline-offset: 2px; }
.cx1-mark span { position: absolute; left: -2px; bottom: calc(100% + 1px); padding: 1px 5px; border: 1px solid currentColor; background: white; font: 700 11px/16px monospace; border-radius: 4px; }
.cx1-target { border: 2px solid var(--cx1-teal); background: #137d9d09; }
.cx1-target[data-active=true] { box-shadow: 0 0 0 3px #137d9d25; }
.cx1-target span { position: absolute; bottom: 100%; right: -2px; display: flex; align-items: center; gap: 5px; color: white; background: #116e8b; padding: 3px 7px; font-size: 11px; font-weight: 650; line-height: 14px; white-space: nowrap; border-radius: 4px 4px 0 0; }
.cx1-target span i { height: 9px; width: 1px; background: #ffffff66; }
.cx1-legend { padding-top: 10px; justify-content: center; gap: 18px; font-size: 10px; color: #605e6c; }
.cx1-legend span { gap: 6px; } .cx1-legend i { width: 13px; height: 9px; border-radius: 2px; }
.cx1-key-target { border: 1.5px solid var(--cx1-teal); background: #e5f2f6; } .cx1-key-mark { border: 1.5px dashed #9175c2; }
.cx1-detail { flex: none; min-height: 76px; padding: 12px 22px; gap: 11px; border-top: 1px solid var(--cx1-edge); background: #fff; }
.cx1-detail-icon { width: 32px; height: 32px; background: #edf5f7; color: #146d85; }
.cx1-detail > div { min-width: 0; }
.cx1-evidence { flex-wrap: wrap; gap: 3px 8px; font-size: 11px; font-weight: 650; }
.cx1-evidence b { padding: 1px 5px; border-radius: 3px; color: #11677e; background: #e5f2f5; }
.cx1-evidence span { color: var(--cx1-muted); font-weight: 400; overflow-wrap: anywhere; }
.cx1-detail p { margin-top: 4px; font-size: 11px; color: #575463; overflow-wrap: anywhere; }
.cx1-inspector { border-left: 1px solid var(--cx1-edge); background: white; }
.cx1-tabs { flex: none; gap: 17px; padding: 0 18px; border-bottom: 1px solid var(--cx1-edge); }
.cx1-tabs button { position: relative; height: 48px; gap: 7px; padding: 0 2px; color: var(--cx1-muted); font-weight: 650; }
.cx1-tabs button[aria-selected=true] { color: #6543c6; }
.cx1-tabs button[aria-selected=true]::after { content: ""; position: absolute; bottom: -1px; inset-inline: 0; height: 3px; border-radius: 2px 2px 0 0; background: var(--cx1-violet); }
.cx1-tabs button span { padding: 0 6px; background: #f0eff3; border-radius: 5px; font: 650 10px/16px monospace; }
.cx1-tabs button[aria-selected=true] span { background: #ece5fc; }
.cx1-panel { flex: 1; }
.cx1-list-head { flex: none; padding: 19px 17px 12px; }
.cx1-heading { justify-content: space-between; gap: 8px; }
.cx1-list-head h2 { font-size: 19px; letter-spacing: -.04em; }
.cx1-root .cx1-bulk { gap: 4px; color: #665480; font-size: 11px; }
.cx1-filters { margin-top: 12px; gap: 5px; }
.cx1-filters button { gap: 6px; padding: 4px 9px; border: 1px solid var(--cx1-edge); border-radius: 6px; color: #5d5968; font-size: 11px; }
.cx1-filters button[aria-pressed=true] { border-color: #c8b8f2; background: #f3effe; color: #6443b8; font-weight: 700; }
.cx1-filters i { width: 6px; height: 6px; border-radius: 50%; }
.cx1-filters i[data-severity=error] { background: #c46468; } .cx1-filters i[data-severity=warning] { background: #bd8b36; }
.cx1-filters b { font: 600 11px/1 monospace; }
.cx1-list { flex: 1; min-height: 0; overflow: auto; padding: 2px 17px 12px; }
.cx1-row, .cx1-root .cx1-note { display: flex; width: 100%; gap: 10px; margin-bottom: 7px; padding: 10px 11px; border: 1px solid var(--cx1-edge); border-radius: 8px; background: white; cursor: pointer; }
.cx1-row[data-checked=true], .cx1-root .cx1-note[aria-pressed=true] { background: #f8f5ff; border-color: #d0c3f0; }
.cx1-row:hover, .cx1-row:focus-within { border-color: var(--cx1-teal); }
.cx1-row input { width: 15px; height: 15px; margin: 2px 0 0; accent-color: var(--cx1-violet); flex: none; cursor: pointer; }
.cx1-row-body { flex: 1; min-width: 0; }
.cx1-row-meta { gap: 7px; font-size: 10px; color: var(--cx1-muted); }
.cx1-row-meta b { color: #5f596f; font-size: 10px; letter-spacing: .02em; border-right: 1px solid #d8d4e0; padding-right: 7px; }
.cx1-kind, .cx1-severity { gap: 4px; }
.cx1-severity { margin-left: auto; font-weight: 600; border-radius: 4px; padding: 1px 6px; line-height: 15px; }
.cx1-severity[data-severity=error] { background: #f9e9eb; color: #993f4b; }
.cx1-severity[data-severity=warning] { background: #faf0de; color: #855b19; }
.cx1-row strong, .cx1-note strong { display: block; margin-top: 4px; font-size: 12.5px; font-weight: 650; line-height: 1.45; overflow-wrap: anywhere; }
.cx1-root .cx1-note { flex-direction: column; align-items: start; gap: 1px; text-align: left; padding: 14px; }
.cx1-note span { gap: 5px; font-weight: 700; }
.cx1-dock { position: relative; flex: none; padding: 14px 17px 16px; background: #f8f6fd; border-top: 1px solid #d9d0eb; box-shadow: 0 -3px 12px #31244e06; }
.cx1-dock-head { gap: 9px; } .cx1-dock-icon { width: 34px; height: 34px; background: #ebe4fa; color: #6947c3; }
.cx1-dock h3 { font-size: 14px; } .cx1-dock p { font-size: 10.5px; color: #696072; } .cx1-dock p b { color: #6543ba; }
.cx1-root .cx1-preview-btn { gap: 4px; margin-left: auto; padding: 5px 2px; font-size: 11px; font-weight: 650; color: #6544b2; }
.cx1-prompt { overflow: auto; max-height: min(23vh, 190px); white-space: pre-wrap; overflow-wrap: anywhere; font-size: 11px; line-height: 1.65; border: 1px solid #dcd5ea; background: white; border-radius: 7px; }
.cx1-root .cx1-prompt:not([hidden]) { margin-top: 10px; padding: 10px; }
.cx1-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 11px; }
.cx1-actions button { justify-content: center; gap: 7px; min-height: 36px; background: white; border: 1px solid #d8d2e5; border-radius: 7px; font-weight: 650; font-size: 12px; }
.cx1-actions button:first-child { background: var(--cx1-violet); color: white; border-color: #6b47cf; }
.cx1-actions button:hover:enabled, .cx1-ghost-control:hover, .cx1-filters button:hover { filter: brightness(.97); }
.cx1-toast-area { position: absolute; left: 17px; right: 17px; bottom: calc(100% + 7px); pointer-events: none; }
.cx1-toast { width: fit-content; margin: auto; gap: 7px; padding: 8px 12px; background: #353141; color: white; border-radius: 7px; box-shadow: 0 2px 8px #28223326; font-size: 11px; }
@media (max-width: 800px) {
  .cx1-workspace { grid-template-columns: minmax(0, 1fr) minmax(300px, 43%); }
  .cx1-page-head { padding: 13px; flex-wrap: wrap; } .cx1-mat { padding: 12px 10px; }
  .cx1-detail { padding: 9px 12px; } .cx1-detail-icon { display: none; }
}
@media (max-width: 600px) {
  .cx1-workspace { grid-template-columns: 1fr; grid-template-rows: 36% minmax(0,1fr); }
  .cx1-top { padding: 0 12px; flex-basis: 42px; } .cx1-local { display: none; }
  .cx1-page-head { padding: 5px 12px; } .cx1-page-head h1 { font-size: 15px; } .cx1-page-head p, .cx1-legend { display: none; }
  .cx1-mat { padding: 5px; } .cx1-detail { display: none; } .cx1-inspector { border-left: 0; border-top: 1px solid var(--cx1-edge); }
  .cx1-tabs button { height: 34px; } .cx1-list-head { padding: 8px 17px; } .cx1-filters { margin-top: 5px; }
  .cx1-dock { padding-block: 8px; } .cx1-prompt { max-height: 12vh; }
}
`;
