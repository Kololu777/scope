import { useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Code2,
  Copy,
  Crosshair,
  FileCode2,
  Focus,
  Frame,
  Image,
  Link2,
  Link2Off,
  LockKeyhole,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  Monitor,
  MousePointer2,
  PanelRight,
  Pin,
  ScanLine,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  AVAILABILITY_META,
  LAYOUT_VIEWPORT,
  MOCK_ELEMENTS,
  MOCK_LAYOUT_DIAGS,
  MOCK_LAYOUT_NOTES,
  buildCoexistPrompt,
  elementById,
  type DomInspectAvailability,
  type MockElementMeasure,
} from "../layoutCoexistData";
import { MockLayoutScene } from "./MockLayoutScene";

export const proposalMeta = {
  id: "codex-2",
  name: "Codex 案2 · 計測フロート",
  summary: "プレビューに浮かぶ計測パネルで余白とCSSを見ながら、同じ要素の注釈と診断を扱えます。",
} as const;

type InspectorTab = "notes" | "diagnostics";
type Draft = { elementId: string; body: string };
type Diagnostic = (typeof MOCK_LAYOUT_DIAGS)[number];

// The scene scales horizontally. Convert logical pixels to units of its container.
function sceneLengths(shorthand: string, direction = 1) {
  return shorthand
    .split(" ")
    .map((value) => `${(parseFloat(value) * direction * 100) / LAYOUT_VIEWPORT.width}cqw`)
    .join(" ");
}

function Highlight({ element }: { element: MockElementMeasure }) {
  const { rect, tag, margin, padding } = element;
  return (
    <div
      className="lc2-highlight"
      aria-hidden="true"
      style={{
        left: `${(100 * rect.x) / LAYOUT_VIEWPORT.width}%`,
        top: `${(100 * rect.y) / LAYOUT_VIEWPORT.height}%`,
        width: `${(100 * rect.width) / LAYOUT_VIEWPORT.width}%`,
        height: `${(100 * rect.height) / LAYOUT_VIEWPORT.height}%`,
      }}
    >
      <i
        className="lc2-margin-overlay"
        style={{ inset: sceneLengths(margin, -1), borderWidth: sceneLengths(margin) }}
      />
      <i className="lc2-padding-overlay" style={{ borderWidth: sceneLengths(padding) }} />
      <span className="lc2-outside-label">
        {tag} · {rect.width} × {rect.height}
      </span>
    </div>
  );
}

function Measurements({ element }: { element: MockElementMeasure }) {
  return (
    <div className="lc2-measurements">
      <div>
        <div className="lc2-section-label">
          <BoxSelect size={13} /> ボックスモデル <small>px</small>
        </div>
        <div className="lc2-box-margin">
          <div className="lc2-box-caption">
            <span>margin</span>
            <b>{element.margin.replaceAll("px", "")}</b>
          </div>
          <div className="lc2-box-padding">
            <div className="lc2-box-caption">
              <span>padding</span>
              <b>{element.padding.replaceAll("px", "")}</b>
            </div>
            <div className="lc2-box-size">
              <span>外寸</span>
              {element.rect.width} × {element.rect.height}
            </div>
          </div>
        </div>
      </div>
      <div className="lc2-properties">
        <div className="lc2-section-label">
          <Code2 size={14} /> CSS プロパティ
        </div>
        <dl>
          <dt>display</dt>
          <dd>{element.display}</dd>
          <dt>font</dt>
          <dd>{element.font}</dd>
          <dt>color</dt>
          <dd>
            <i style={{ background: element.color }} />
            {element.color}
          </dd>
          <dt>bg</dt>
          <dd>
            <i style={{ background: element.background }} />
            <span>{element.background}</span>
          </dd>
        </dl>
      </div>
    </div>
  );
}

export default function CodexLayoutProposal2() {
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [tab, setTab] = useState<InspectorTab>("diagnostics");
  const [elementId, setElementId] = useState<string | null>(MOCK_ELEMENTS[0].id);
  const [diagnosticId, setDiagnosticId] = useState(MOCK_LAYOUT_DIAGS[0].id);
  const [hudOpen, setHudOpen] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [hoverMode, setHoverMode] = useState(false);
  const [showBridge, setShowBridge] = useState(false);
  const [notes, setNotes] = useState(MOCK_LAYOUT_NOTES);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manualCopy, setManualCopy] = useState("");
  const [notice, setNotice] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const notesList = useRef<HTMLDivElement>(null);
  const copyDialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const meta = AVAILABILITY_META[availability];
  const element = meta.canInspect ? elementById(elementId) : null;
  const diagnostic = MOCK_LAYOUT_DIAGS.find((item) => item.id === diagnosticId)!;
  const linkedDiagnostic = MOCK_LAYOUT_DIAGS.find(
    (item) => element && item.elementId === element.id,
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const editingTarget = draft?.elementId;
  useEffect(() => {
    if (editingTarget && tab === "notes") editor.current?.focus();
  }, [editingTarget, tab]);

  useEffect(() => {
    if (manualCopy) copyDialog.current?.showModal();
  }, [manualCopy]);

  function openHud() {
    setHudOpen(true);
    setCollapsed(false);
  }

  function changeAvailability(next: DomInspectAvailability) {
    setAvailability(next);
    setShowBridge(false);
    setNotice("");
    if (next === "unavailable" || !meta.canInspect) openHud();
  }

  function pickElement(target: MockElementMeasure) {
    setElementId(target.id);
    if (target.linkedDiagId) setDiagnosticId(target.linkedDiagId);
  }

  function selectDiagnostic(item: Diagnostic) {
    setDiagnosticId(item.id);
    setElementId(item.elementId ?? null);
  }

  function beginNote() {
    if (!element) return;
    setTab("notes");
    if (draft && draft.elementId !== element.id && draft.body.trim()) {
      setNotice("編集中の注釈を保存するか、キャンセルしてください");
    } else {
      setDraft({ elementId: element.id, body: draft?.elementId === element.id ? draft.body : "" });
    }
    editor.current?.focus();
  }

  function saveNote() {
    const target = elementById(draft?.elementId);
    const body = draft?.body.trim();
    if (!target || !body) return;
    setNotes((items) => {
      const num = Math.max(0, ...items.map((item) => item.num)) + 1;
      return [
        ...items,
        { id: `note-${num}`, num, color: "#7652df", body, rect: target.rect, elementId: target.id },
      ];
    });
    setDraft(null);
    pickElement(target);
    setNotice("注釈を追加しました");
    requestAnimationFrame(() =>
      notesList.current?.scrollTo({ top: notesList.current.scrollHeight }),
    );
  }

  async function copyPrompt(item: Diagnostic, target: MockElementMeasure | null) {
    const prompt = buildCoexistPrompt([item], target, Boolean(target));
    try {
      await navigator.clipboard.writeText(prompt);
      setNotice(target ? "診断とレイアウト情報をコピーしました" : "診断プロンプトをコピーしました");
    } catch {
      setManualCopy(prompt);
    }
  }

  const diagElement = meta.canInspect ? elementById(diagnostic.elementId) : null;
  const bridgeTag = `<script defer\n  src="${window.location.origin}/scope-bridge.js"\n  data-scope-origin="${window.location.origin}"\n></script>`;

  return (
    <div className="lc2-root">
      <style>{styles}</style>
      <header className="lc2-top">
        <div className="lc2-brand">
          <span>
            <Focus size={21} />
          </span>
          Scope
        </div>
        <div className="lc2-crumb">
          <span>レビュー</span>
          <ChevronRight size={13} />
          <strong>チェックアウト画面</strong>
        </div>
        <label className="lc2-connection" title={meta.detail}>
          <span className="lc2-connection-caption">DOM 接続</span>
          <span className="lc2-select" data-ok={meta.canInspect}>
            {meta.canInspect ? <Link2 size={15} /> : <Link2Off size={15} />}
            <strong>{meta.canInspect ? "解析可能" : "解析不可"}</strong>
            <span className="lc2-connection-source">{meta.short}</span>
            <ChevronDown size={13} />
            <select
              aria-label="DOM 解析の接続状態"
              value={availability}
              onChange={(event) => changeAvailability(event.target.value as DomInspectAvailability)}
            >
              {Object.entries(AVAILABILITY_META).map(([value, entry]) => (
                <option key={value} value={value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </span>
        </label>
      </header>

      <main className="lc2-workspace">
        <section className="lc2-canvas" aria-label="プレビュー">
          <div className="lc2-canvas-toolbar">
            <h1>
              <Monitor size={18} />
              プレビュー
            </h1>
            <div className="lc2-tools">
              <button
                className="lc2-tool"
                disabled={!meta.canInspect}
                aria-pressed={hoverMode}
                onClick={() => {
                  setHoverMode(!hoverMode);
                  if (!hoverMode) openHud();
                }}
              >
                <Crosshair size={15} />
                ホバー計測
              </button>
              <button
                className="lc2-tool"
                aria-pressed={hudOpen}
                onClick={() => (hudOpen ? setHudOpen(false) : openHud())}
              >
                <Frame size={15} />
                計測 HUD
              </button>
            </div>
          </div>
          <div className="lc2-stage">
            <div className="lc2-page">
              <div className="lc2-browser-bar">
                <span className="lc2-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="lc2-address">
                  <LockKeyhole size={12} />
                  nordic-desk.local<span>/checkout</span>
                </span>
                <span className="lc2-viewport">
                  <Monitor size={12} />
                  {LAYOUT_VIEWPORT.width} × {LAYOUT_VIEWPORT.height}
                </span>
              </div>
              <div className="lc2-scene">
                <MockLayoutScene
                  inspectActive={meta.canInspect}
                  canInspect={meta.canInspect}
                  onPickElement={(target) => {
                    pickElement(target);
                    if (!hudOpen) openHud();
                  }}
                  onHoverElement={(target) => {
                    if (target && hudOpen && hoverMode && !pinned) pickElement(target);
                  }}
                >
                  {hudOpen && element && <Highlight element={element} />}
                </MockLayoutScene>
              </div>
            </div>

            {hudOpen && (
              <section
                className="lc2-hud"
                aria-label="レイアウト計測 HUD"
                data-collapsed={collapsed}
              >
                <div className="lc2-hud-head">
                  <span className="lc2-hud-icon">
                    <ScanLine size={18} />
                  </span>
                  <div className="lc2-hud-heading">
                    <span>レイアウト計測</span>
                    <strong>
                      {!meta.canInspect ? "DOM 未接続" : (element?.selector ?? "対象要素なし")}
                    </strong>
                  </div>
                  <div className="lc2-window-tools">
                    {meta.canInspect && (
                      <button
                        className="lc2-icon"
                        disabled={!element}
                        aria-label="対象をピン留め"
                        title="対象をピン留め（ホバー追従を停止）"
                        aria-pressed={pinned}
                        onClick={() => setPinned(!pinned)}
                      >
                        <Pin size={14} />
                      </button>
                    )}
                    <button
                      className="lc2-icon"
                      aria-label={collapsed ? "HUD を展開" : "HUD を折りたたむ"}
                      aria-expanded={!collapsed}
                      onClick={() => setCollapsed(!collapsed)}
                    >
                      {collapsed ? <ChevronUp size={16} /> : <Minus size={16} />}
                    </button>
                    <button
                      className="lc2-icon"
                      aria-label="HUD を閉じる"
                      onClick={() => setHudOpen(false)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
                {!collapsed &&
                  (meta.canInspect ? (
                    element ? (
                      <>
                        <Measurements element={element} />
                        <div className="lc2-hud-actions">
                          <button className="lc2-button" onClick={beginNote}>
                            <MessageSquarePlus size={14} />
                            この要素に注釈
                          </button>
                          <button
                            className="lc2-button lc2-soft"
                            disabled={!linkedDiagnostic}
                            onClick={() =>
                              linkedDiagnostic && void copyPrompt(linkedDiagnostic, element)
                            }
                          >
                            <Copy size={14} />
                            診断と合わせてコピー
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="lc2-help">
                        この診断に対応する DOM
                        要素はありません。画面内の要素をクリックして計測できます。
                      </p>
                    )
                  ) : (
                    <div className="lc2-recovery">
                      <p>
                        別オリジンの画面です。静止画の DOM
                        マップに切り替えるか、対象サイトにブリッジタグを追加してください。
                      </p>
                      <div className="lc2-recovery-actions">
                        <button
                          className="lc2-button lc2-primary"
                          onClick={() => changeAvailability("snapshot")}
                        >
                          <Image size={14} />
                          静止画＋DOM 解析に切替
                        </button>
                        <button
                          className="lc2-button"
                          aria-expanded={showBridge}
                          onClick={() => setShowBridge(!showBridge)}
                        >
                          <FileCode2 size={14} />
                          {showBridge ? "タグを隠す" : "ブリッジタグを表示"}
                        </button>
                      </div>
                      {showBridge && <pre className="lc2-snippet">{bridgeTag}</pre>}
                    </div>
                  ))}
              </section>
            )}
          </div>
          <footer className="lc2-statusbar">
            <span>
              <i data-ok={meta.canInspect} />
              {availability === "snapshot"
                ? "静止画＋DOM マップ"
                : meta.canInspect
                  ? "ライブ DOM"
                  : "DOM 未接続"}
            </span>
            <span>
              {meta.canInspect ? `解析対象 ${MOCK_ELEMENTS.length} 要素` : "解析対象なし"}
            </span>
            {meta.canInspect && (
              <span className="lc2-pointer-hint">
                <MousePointer2 size={12} />
                {pinned
                  ? "ホバー追従を固定中"
                  : hoverMode && hudOpen
                    ? "ホバーで計測"
                    : "クリックで要素を選択"}
              </span>
            )}
          </footer>
        </section>

        <aside className="lc2-inspector">
          <h2>
            <PanelRight size={17} />
            インスペクター
          </h2>
          <div className="lc2-tabs" role="tablist" aria-label="インスペクター">
            {(["notes", "diagnostics"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                id={`${id}-${value}`}
                aria-selected={tab === value}
                aria-controls={`${id}-panel`}
                tabIndex={tab === value ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    const next = value === "notes" ? "diagnostics" : "notes";
                    setTab(next);
                    document.getElementById(`${id}-${next}`)?.focus();
                  }
                }}
                onClick={() => setTab(value)}
              >
                {value === "notes" ? <MessageSquare size={15} /> : <Activity size={15} />}
                {value === "notes" ? "注釈" : "診断"}
                <span>{value === "notes" ? notes.length : MOCK_LAYOUT_DIAGS.length}</span>
              </button>
            ))}
          </div>
          <div
            className="lc2-panel"
            role="tabpanel"
            id={`${id}-panel`}
            aria-labelledby={`${id}-${tab}`}
          >
            {tab === "diagnostics" ? (
              <>
                <div className="lc2-list-heading">
                  <h3>診断結果</h3>
                  <span className="lc2-tally">
                    <i />
                    エラー {MOCK_LAYOUT_DIAGS.filter((d) => d.severity === "error").length}
                    <i />
                    警告 {MOCK_LAYOUT_DIAGS.filter((d) => d.severity === "warning").length}
                  </span>
                </div>
                <div className="lc2-list">
                  {MOCK_LAYOUT_DIAGS.map((item) => {
                    const active = item.id === diagnosticId;
                    const error = item.severity === "error";
                    return (
                      <button
                        key={item.id}
                        className="lc2-diagnostic"
                        data-active={active}
                        aria-pressed={active}
                        onClick={() => selectDiagnostic(item)}
                      >
                        <span className="lc2-diagnostic-meta">
                          <span className="lc2-severity" data-error={error}>
                            {error ? <CircleAlert size={12} /> : <TriangleAlert size={12} />}
                            {error ? "エラー" : "警告"}
                          </span>
                          <span>{item.kind.toUpperCase()}</span>
                          {active && <Check size={13} />}
                        </span>
                        <strong>{item.title}</strong>
                        {active && <span className="lc2-diagnostic-detail">{item.message}</span>}
                        {item.selector && <code>{item.selector}</code>}
                      </button>
                    );
                  })}
                </div>
                <div className="lc2-export">
                  <div>
                    <strong>プロンプト出力</strong>
                    <span>{diagElement ? "診断 ＋ レイアウト" : "診断 1 件"}</span>
                  </div>
                  <button
                    className="lc2-button lc2-primary"
                    onClick={() => void copyPrompt(diagnostic, diagElement)}
                  >
                    <Copy size={15} />
                    プロンプトをコピー
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="lc2-list-heading">
                  <h3>注釈一覧</h3>
                  <span>{notes.length} 件</span>
                </div>
                <div className="lc2-list" ref={notesList}>
                  {notes.map((note) => (
                    <button
                      key={note.id}
                      className="lc2-note"
                      data-active={note.elementId === elementId}
                      onClick={() => {
                        const target = elementById(note.elementId);
                        if (target) pickElement(target);
                      }}
                    >
                      <span className="lc2-note-meta">
                        <b style={{ background: note.color }}>{note.num}</b>
                        {elementById(note.elementId)?.label}
                      </span>
                      <strong>{note.body}</strong>
                      <code>{elementById(note.elementId)?.selector}</code>
                    </button>
                  ))}
                </div>
                <div className="lc2-export">
                  {draft ? (
                    <form
                      className="lc2-composer"
                      onSubmit={(event) => {
                        event.preventDefault();
                        saveNote();
                      }}
                    >
                      <label htmlFor={`${id}-draft`}>注釈を追加</label>
                      <code>{elementById(draft.elementId)?.selector}</code>
                      <textarea
                        id={`${id}-draft`}
                        ref={editor}
                        placeholder="この要素への注釈を書く…"
                        rows={3}
                        value={draft.body}
                        onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                      />
                      <div>
                        <button className="lc2-button" type="button" onClick={() => setDraft(null)}>
                          キャンセル
                        </button>
                        <button className="lc2-button lc2-primary" disabled={!draft.body.trim()}>
                          保存
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      className="lc2-button lc2-primary"
                      disabled={!element}
                      onClick={beginNote}
                    >
                      <MessageSquarePlus size={15} />
                      選択要素に注釈を追加
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </aside>
      </main>
      <div className="lc2-toast" role="status">
        {notice && (
          <>
            <Check size={14} />
            {notice}
          </>
        )}
      </div>
      {manualCopy && (
        <dialog className="lc2-dialog" ref={copyDialog} onClose={() => setManualCopy("")}>
          <div>
            <strong>プロンプトを選択してコピー</strong>
            <button
              className="lc2-icon"
              aria-label="閉じる"
              onClick={() => copyDialog.current?.close()}
            >
              <X size={16} />
            </button>
          </div>
          <textarea
            aria-label="診断プロンプト"
            readOnly
            value={manualCopy}
            autoFocus
            onFocus={(event) => event.target.select()}
          />
        </dialog>
      )}
    </div>
  );
}

// MockCheckoutScene lays these controls out in flow. Align their visible boxes with
// MockLayoutScene's logical hit targets, including when the preview is scaled.
const cartCard = ".lc2-scene > div > div:nth-child(3)";
const summaryCard = ".lc2-scene > div > div:nth-child(4)";
const visualNodes: Record<string, string> = {
  "el-thumb": `${cartCard} > div:nth-child(2)`,
  "el-qty": `${cartCard} > div:nth-child(3) > div:nth-child(3) > div`,
  "el-price": `${summaryCard} > div:nth-child(2)`,
  "el-btn": `${summaryCard} > div:nth-child(3)`,
};
const alignedBoxes = MOCK_ELEMENTS.filter((el) => visualNodes[el.id])
  .map(
    ({ id, rect }) => `
  ${visualNodes[id]} {
    position: absolute !important; margin: 0 !important;
    left: calc(${sceneLengths(String(rect.x))} - var(--lc2-card-x) - 1px) !important;
    top: calc(${sceneLengths(String(rect.y))} - var(--lc2-card-y) - 1px) !important;
    width: ${sceneLengths(String(rect.width))} !important;
    height: ${sceneLengths(String(rect.height))} !important;
  }`,
  )
  .join("\n");

const styles = `
.lc2-root {
  --lc2-ink: #292736; --lc2-muted: #656575; --lc2-edge: #e1e1e9;
  --lc2-violet: #7652df; --lc2-soft: #f1edfd; --lc2-teal: #137d9d;
  width: 100%; height: 100vh; overflow: hidden; display: flex; flex-direction: column;
  background: #f5f6f8; color: var(--lc2-ink); font: 13px/1.5 Inter, "Noto Sans CJK JP", system-ui, sans-serif;
}
.lc2-root *, .lc2-root *::before, .lc2-root *::after { box-sizing: border-box; }
.lc2-root :is(h1,h2,h3,p,dl,dd,pre) { margin: 0; }
.lc2-root :is(button,select,textarea) { font: inherit; color: inherit; }
.lc2-root button { border: 0; padding: 0; background: none; cursor: pointer; }
.lc2-root button:disabled { opacity: .44; cursor: default; }
.lc2-root :is(button,select,textarea):focus-visible { outline: 2px solid var(--lc2-violet); outline-offset: 2px; }
.lc2-root svg { flex-shrink: 0; stroke-width: 1.8; }
.lc2-root code, .lc2-hud-heading strong, .lc2-box-caption, .lc2-box-size, .lc2-properties dl, .lc2-outside-label, .lc2-viewport, .lc2-address, .lc2-snippet {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}
.lc2-top, .lc2-brand, .lc2-brand > span, .lc2-crumb, .lc2-connection, .lc2-select,
.lc2-canvas-toolbar, .lc2-tools, .lc2-tool, .lc2-canvas-toolbar h1, .lc2-address,
.lc2-viewport, .lc2-browser-bar, .lc2-dots, .lc2-statusbar, .lc2-statusbar span,
.lc2-hud-head, .lc2-window-tools, .lc2-icon, .lc2-hud-icon, .lc2-section-label,
.lc2-hud-actions, .lc2-button, .lc2-recovery-actions, .lc2-inspector h2, .lc2-tabs,
.lc2-tabs button, .lc2-list-heading, .lc2-tally, .lc2-diagnostic-meta, .lc2-severity,
.lc2-note-meta, .lc2-export > div, .lc2-composer > div, .lc2-toast, .lc2-dialog > div {
  display: flex; align-items: center;
}
.lc2-top { height: 56px; flex: none; padding: 0 22px; gap: 21px; border-bottom: 1px solid var(--lc2-edge); background: white; }
.lc2-brand { gap: 8px; font-size: 22px; line-height: 1; font-weight: 750; letter-spacing: -1.3px; }
.lc2-brand > span { justify-content: center; width: 29px; height: 29px; border-radius: 9px; color: white; background: var(--lc2-violet); }
.lc2-crumb { gap: 10px; padding-left: 21px; border-left: 1px solid var(--lc2-edge); color: var(--lc2-muted); font-size: 12px; }
.lc2-crumb strong { color: var(--lc2-ink); font-weight: 600; }
.lc2-connection { margin-left: auto; gap: 10px; font-size: 11px; color: var(--lc2-muted); }
.lc2-select { position: relative; border: 1px solid #b6d9d1; border-radius: 7px; background: #f1faf7; color: #226b60; padding: 5px 8px; gap: 6px; }
.lc2-select[data-ok=false] { background: #fff7eb; color: #905910; border-color: #e9cda2; }
.lc2-select select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.lc2-select:focus-within { outline: 2px solid var(--lc2-violet); outline-offset: 2px; }
.lc2-connection-source { padding-left: 7px; border-left: 1px solid currentColor; }
.lc2-workspace { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0,1fr) clamp(280px,26vw,324px); }
.lc2-canvas { display: flex; flex-direction: column; min-width: 0; min-height: 0; background-color: #f5f6f8; background-image: radial-gradient(#d3d5df .8px, transparent .9px); background-size: 14px 14px; }
.lc2-canvas-toolbar { justify-content: space-between; flex-shrink: 0; padding: 14px 24px; height: 59px; }
.lc2-canvas-toolbar h1, .lc2-inspector h2 { gap: 9px; font-size: 14px; font-weight: 700; }
.lc2-canvas-toolbar h1 svg, .lc2-inspector h2 svg { color: #656175; }
.lc2-tools { gap: 6px; }
.lc2-root .lc2-tool { gap: 6px; padding: 5px 9px; background: #fff; color: #575466; border: 1px solid #dcdce6; border-radius: 6px; font-size: 11px; font-weight: 600; }
.lc2-root .lc2-tool[aria-pressed=true], .lc2-root .lc2-icon[aria-pressed=true] { border-color: #c8b9ed; background: var(--lc2-soft); color: #6542c2; }
.lc2-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.lc2-page { width: min(760px,calc(100% - 60px),calc((100vh - 162px) * 1.46)); margin: 6px auto 0; border-radius: 10px; box-shadow: 0 8px 24px #29243e0a, 0 1px 4px #29243e0c; }
.lc2-browser-bar { height: 35px; gap: 14px; padding: 0 13px; border: 1px solid #dcdce5; border-radius: 10px 10px 0 0; background: #fafafb; }
.lc2-dots { gap: 4px; }
.lc2-dots i { width: 7px; height: 7px; border-radius: 50%; background: #d3d2dd; }
.lc2-address, .lc2-viewport { gap: 6px; color: var(--lc2-muted); font-size: 10px; }
.lc2-address { color: #555364; }
.lc2-address span { margin-left: -5px; color: #898697; }
.lc2-viewport { margin-left: auto; }
.lc2-scene { container-type: inline-size; }
.lc2-scene > div { container-type: inline-size; }
${cartCard}, ${summaryCard} { --lc2-card-y: 18cqw; top: var(--lc2-card-y) !important; padding-top: 1% !important; }
${cartCard} { --lc2-card-x: 4.2cqw; }
${summaryCard} { --lc2-card-x: 55cqw; }
${alignedBoxes}
${visualNodes["el-qty"]} { justify-content: space-around; align-items: center; }
${visualNodes["el-price"]} { justify-content: space-between; gap: 0 !important; line-height: 1.1; }
${summaryCard} > div:nth-child(4) { position: absolute; top: calc(44cqw - var(--lc2-card-y)); left: 0; right: 0; margin: 0 !important; }
.lc2-highlight { pointer-events: none; position: absolute; z-index: 4; outline: 2px solid var(--lc2-teal); background: #6ac5dd18; }
.lc2-highlight i { position: absolute; border-style: solid; }
.lc2-margin-overlay { border-color: #e9a66540; }
.lc2-padding-overlay { inset: 0; border-color: #7ebf9d52; }
.lc2-outside-label { position: absolute; bottom: calc(100% + 2px); left: -2px; padding: 2px 6px; border-radius: 4px 4px 0 0; background: var(--lc2-teal); color: white; font-size: 11px; font-weight: 600; line-height: 17px; white-space: nowrap; }
.lc2-statusbar { padding: 0 19px; gap: 12px; height: 29px; flex: none; background: #fafafc; border-top: 1px solid var(--lc2-edge); font-size: 10px; color: var(--lc2-muted); }
.lc2-statusbar span { gap: 6px; }
.lc2-statusbar span + span { border-left: 1px solid var(--lc2-edge); padding-left: 12px; }
.lc2-statusbar i, .lc2-tally i { width: 6px; height: 6px; border-radius: 50%; background: #429282; }
.lc2-statusbar i[data-ok=false] { background: #bf8a40; }
.lc2-statusbar .lc2-pointer-hint { border: 0; margin-left: auto; }
.lc2-hud { position: absolute; bottom: 16px; left: max(18px,calc((100% - 784px) / 2)); width: min(452px,calc(100% - 36px)); max-height: calc(100% - 8px); overflow: auto; background: #fff; border: 1px solid #cfc8e0; border-radius: 12px; box-shadow: 0 12px 32px #34284922, 0 2px 7px #34284912; z-index: 6; }
.lc2-hud[data-collapsed=true] { width: min(305px,calc(100% - 36px)); }
.lc2-hud-head { gap: 10px; padding: 9px 11px 9px 13px; background: #faf9fd; border-bottom: 1px solid #e8e4ef; }
.lc2-hud[data-collapsed=true] .lc2-hud-head { border: 0; }
.lc2-hud-icon { width: 31px; height: 31px; justify-content: center; border-radius: 8px; background: #eae2fc; color: #714bc8; }
.lc2-hud-heading { display: grid; min-width: 0; }
.lc2-hud-heading > span { font-size: 10px; font-weight: 600; color: var(--lc2-muted); }
.lc2-hud-heading strong { font-size: 13px; letter-spacing: -.25px; overflow-wrap: anywhere; }
.lc2-window-tools { gap: 2px; margin-left: auto; }
.lc2-root .lc2-icon { width: 25px; height: 25px; justify-content: center; color: #676474; border-radius: 5px; }
.lc2-root .lc2-icon:hover, .lc2-root .lc2-tool:hover { background: #eeeaf7; }
.lc2-measurements { display: grid; grid-template-columns: .98fr 1.02fr; padding: 11px 14px; gap: 15px; }
.lc2-section-label { gap: 5px; margin-bottom: 6px; font-size: 10px; font-weight: 650; color: #656172; }
.lc2-section-label small { margin-left: auto; font: 10px monospace; color: #746f7e; }
.lc2-box-margin { border: 1px dashed #d7b28a; border-radius: 5px; padding: 2px 7px 6px; background: #fbebd9; color: #79532a; }
.lc2-box-padding { border: 1px solid #9ac5aa; border-radius: 3px; background: #e1efe3; color: #3c6b4d; padding: 1px 8px 6px; }
.lc2-box-caption { display: flex; justify-content: space-between; align-items: center; gap: 5px; font-size: 10px; line-height: 16px; }
.lc2-box-caption b { font-weight: 600; }
.lc2-box-size { background: #dbeef6; border: 1px solid #9cc5d6; color: #245b72; display: flex; gap: 7px; align-items: center; justify-content: center; border-radius: 2px; padding: 2px; font-size: 12px; font-weight: 700; }
.lc2-box-size span { font: 9px system-ui,sans-serif; }
.lc2-properties { min-width: 0; border-left: 1px solid var(--lc2-edge); padding-left: 14px; }
.lc2-properties dl { display: grid; grid-template-columns: 45px minmax(0,1fr); gap: 3px 5px; font-size: 10.5px; line-height: 16px; }
.lc2-properties dt { color: #747080; }
.lc2-properties dd { display: flex; align-items: baseline; gap: 5px; overflow-wrap: anywhere; }
.lc2-properties dd i { width: 10px; height: 10px; border: 1px solid #0002; border-radius: 3px; flex-shrink: 0; }
.lc2-hud-actions { gap: 8px; border-top: 1px solid #efedf3; padding: 8px 13px; }
.lc2-root .lc2-button { justify-content: center; gap: 7px; padding: 6px 10px; border-radius: 6px; border: 1px solid #dcd9e5; background: #fff; font-size: 11px; font-weight: 600; }
.lc2-root .lc2-button:hover { background: #f7f5fc; }
.lc2-hud-actions .lc2-button { flex: 1; }
.lc2-root .lc2-soft { background: var(--lc2-soft); color: #6944bf; border-color: #ded3f5; }
.lc2-root .lc2-primary { background: var(--lc2-violet); color: white; border-color: var(--lc2-violet); }
.lc2-root .lc2-primary:hover { background: #6745c6; }
.lc2-recovery, .lc2-help { padding: 14px; }
.lc2-recovery p, .lc2-help { color: var(--lc2-muted); font-size: 12px; line-height: 1.7; }
.lc2-recovery-actions { flex-wrap: wrap; margin-top: 10px; gap: 7px; }
.lc2-root .lc2-snippet { margin-top: 10px; padding: 9px; background: #f5f4f8; border-radius: 5px; font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; }
.lc2-inspector { min-height: 0; min-width: 0; display: flex; flex-direction: column; border-left: 1px solid var(--lc2-edge); background: #fff; }
.lc2-inspector h2 { padding: 0 19px; height: 54px; flex-shrink: 0; }
.lc2-tabs { margin: 0 16px 2px; gap: 3px; padding: 3px; border: 1px solid #e6e4eb; border-radius: 8px; background: #f4f3f7; }
.lc2-tabs button { justify-content: center; gap: 7px; flex: 1; padding: 5px; color: #686475; border: 1px solid transparent; border-radius: 5px; font-size: 12px; font-weight: 650; }
.lc2-tabs button[aria-selected=true] { color: #6845c3; background: #fff; border-color: #e4dfef; box-shadow: 0 1px 3px #3324480e; }
.lc2-tabs button span { font: 10px/16px monospace; min-width: 17px; border-radius: 4px; background: #e8e6ed; }
.lc2-tabs button[aria-selected=true] span { background: #eee8fc; }
.lc2-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.lc2-list-heading { padding: 15px 17px 9px; justify-content: space-between; gap: 5px; color: var(--lc2-muted); font-size: 10px; }
.lc2-list-heading h3 { color: var(--lc2-ink); font-size: 12px; }
.lc2-tally { gap: 4px; }
.lc2-tally i { width: 5px; height: 5px; background: #d26965; }
.lc2-tally i:nth-child(2) { background: #c29246; margin-left: 5px; }
.lc2-list { flex: 1; min-height: 0; overflow: auto; padding: 2px 16px 12px; scrollbar-width: thin; }
.lc2-root .lc2-diagnostic, .lc2-root .lc2-note { display: grid; gap: 5px; width: 100%; text-align: left; margin-bottom: 7px; padding: 9px 11px; background: #fff; border: 1px solid var(--lc2-edge); border-radius: 8px; }
.lc2-root :is(.lc2-diagnostic,.lc2-note):hover { border-color: #bcb0d8; }
.lc2-root :is(.lc2-diagnostic,.lc2-note)[data-active=true] { background: #f8f6ff; border-color: #b6a2e7; box-shadow: inset 2px 0 #8767d8; }
.lc2-diagnostic-meta { gap: 7px; font: 9px/1.4 monospace; letter-spacing: .5px; color: #7a7486; }
.lc2-diagnostic-meta > svg { margin-left: auto; color: var(--lc2-violet); }
.lc2-severity { gap: 4px; font: 600 10px/1.4 system-ui,sans-serif; letter-spacing: 0; color: #926213; }
.lc2-severity[data-error=true] { color: #ae494b; }
.lc2-diagnostic strong, .lc2-note strong { font-size: 12px; font-weight: 650; line-height: 1.5; overflow-wrap: anywhere; }
.lc2-diagnostic-detail { color: var(--lc2-muted); font-size: 11px; line-height: 1.6; }
.lc2-diagnostic code, .lc2-note code, .lc2-composer code { font-size: 10.5px; color: #736a85; }
.lc2-note-meta { gap: 7px; font-size: 10px; color: var(--lc2-muted); }
.lc2-note-meta b { color: white; width: 18px; line-height: 18px; border-radius: 5px; text-align: center; }
.lc2-export { border-top: 1px solid var(--lc2-edge); padding: 12px 16px 15px; }
.lc2-export > div { justify-content: space-between; margin-bottom: 8px; }
.lc2-export strong, .lc2-composer label { font-size: 12px; font-weight: 650; }
.lc2-export > div > span { font-size: 10px; color: #6c568c; }
.lc2-export > .lc2-button { width: 100%; min-height: 35px; font-size: 12px; }
.lc2-composer { display: grid; gap: 6px; }
.lc2-composer textarea, .lc2-dialog textarea { width: 100%; resize: vertical; border: 1px solid #c6b8df; border-radius: 7px; background: #fff; padding: 8px; font-size: 12px; }
.lc2-composer textarea { max-height: 20vh; }
.lc2-composer > div, .lc2-dialog > div { justify-content: flex-end; gap: 6px; }
.lc2-toast { position: fixed; bottom: 15px; left: 50%; transform: translateX(-50%); z-index: 10; gap: 6px; padding: 7px 12px; border-radius: 7px; background: #353041; color: white; font-size: 12px; box-shadow: 0 3px 12px #2420311a; pointer-events: none; }
.lc2-toast:empty { display: none; }
.lc2-dialog { width: min(480px,90%); padding: 15px; border: 1px solid var(--lc2-edge); border-radius: 12px; color: var(--lc2-ink); }
.lc2-dialog::backdrop { background: #26233255; }
.lc2-dialog > div { justify-content: space-between; margin-bottom: 10px; }
.lc2-dialog textarea { height: 220px; }
@media (max-width: 850px) {
  .lc2-workspace { grid-template-columns: minmax(0,1fr) 260px; }
  .lc2-page { width: calc(100% - 24px); }
  .lc2-canvas-toolbar { padding-inline: 12px; }
  .lc2-hud { left: 10px; width: min(452px,calc(100% - 20px)); }
}
`;
