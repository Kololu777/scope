import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileCode2,
  Focus,
  Layers2,
  Link2,
  Link2Off,
  MessageSquare,
  Monitor,
  MousePointer2,
  PanelBottom,
  Paperclip,
  Plus,
  ScanLine,
  SquareTerminal,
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
  id: "codex-4",
  name: "Codex 案4 · 下部レイアウトドロワー",
  summary: "プレビュー下で要素を計測しながら、右側で注釈と診断をプロンプトにまとめます。",
} as const;

type Note = { id: string; num: number; body: string; elementId: string | null };
type Property = { name: string; value: string };
type Attachment = Property & { element: MockElementMeasure };
type ReviewTab = "notes" | "diagnostics";

function properties(el: MockElementMeasure): Property[] {
  const [fontSize, lineHeight] = el.font.split(" / ");
  return [
    { name: "padding", value: el.padding },
    { name: "margin", value: el.margin },
    { name: "display", value: el.display },
    { name: "gap", value: el.gap },
    { name: "font-size", value: fontSize },
    { name: "line-height", value: lineHeight },
    { name: "color", value: el.color },
    { name: "background", value: el.background },
    { name: "border-radius", value: el.borderRadius },
  ];
}

function BoxEdges({ value }: { value: string }) {
  const [top, right = top, bottom = top, left = right] = value.replaceAll("px", "").split(" ");
  return (
    <>
      {[top, right, bottom, left].map((edge, i) => (
        <span key={i} className={`lc4-edge lc4-edge-${i}`}>
          {edge}
        </span>
      ))}
    </>
  );
}

function MeasureBox({ element }: { element: MockElementMeasure }) {
  return (
    <div
      className="lc4-box-model"
      aria-label={`margin ${element.margin}、padding ${element.padding}`}
    >
      <span className="lc4-band-name">margin</span>
      <BoxEdges value={element.margin} />
      <div className="lc4-padding">
        <span className="lc4-band-name">padding</span>
        <BoxEdges value={element.padding} />
        <div className="lc4-content">content</div>
      </div>
    </div>
  );
}

function Preview({
  selected,
  availability,
  pickActive,
  onPick,
}: {
  selected: MockElementMeasure;
  availability: DomInspectAvailability;
  pickActive: boolean;
  onPick: (el: MockElementMeasure) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [hovered, setHovered] = useState<MockElementMeasure | null>(null);
  const canInspect = AVAILABILITY_META[availability].canInspect;
  const highlight = (pickActive && hovered) || selected;
  const { x, y, width, height } = highlight.rect;
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    const resize = () =>
      setScale(
        Math.max(
          0.05,
          Math.min(
            (node.clientWidth - 2) / LAYOUT_VIEWPORT.width,
            (node.clientHeight - 27) / LAYOUT_VIEWPORT.height,
            1,
          ),
        ),
      );
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="lc4-canvas">
      <div className="lc4-fit" ref={area}>
        <div className="lc4-browser" style={{ width: LAYOUT_VIEWPORT.width * scale + 2 }}>
          <div className="lc4-browser-bar">
            <span className="lc4-traffic" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="lc4-address">
              nordic-desk.store<span>/checkout</span>
            </span>
            <span className="lc4-zoom">{Math.round(scale * 100)}%</span>
          </div>
          <div style={{ height: LAYOUT_VIEWPORT.height * scale }}>
            <div
              className="lc4-scene"
              style={{ width: LAYOUT_VIEWPORT.width, transform: `scale(${scale})` }}
            >
              <MockLayoutScene
                inspectActive={pickActive && canInspect}
                canInspect={canInspect}
                onHoverElement={setHovered}
                onPickElement={onPick}
              >
                {canInspect && (
                  <div className="lc4-outline" style={{ left: x, top: y, width, height }}>
                    <span className="lc4-target-label" style={{ transform: `scale(${1 / scale})` }}>
                      {highlight.tag} · {width} × {height}
                    </span>
                  </div>
                )}
              </MockLayoutScene>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ToggleCheck({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <input
      className="lc4-check"
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={onChange}
    />
  );
}

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

export default function CodexLayoutProposal4() {
  const uid = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const output = useRef<HTMLTextAreaElement>(null);
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [inspected, setInspected] = useState(MOCK_ELEMENTS[0]);
  const [expanded, setExpanded] = useState(true);
  const [picking, setPicking] = useState(true);
  const [tab, setTab] = useState<ReviewTab>("diagnostics");
  const [notes, setNotes] = useState<Note[]>(MOCK_LAYOUT_NOTES);
  const [draft, setDraft] = useState<{ body: string; elementId: string | null } | null>(null);
  const [noteIds, setNoteIds] = useState<string[]>([]);
  const [diagIds, setDiagIds] = useState([MOCK_LAYOUT_DIAGS[0].id]);
  const [includeLayout, setIncludeLayout] = useState(true);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [notice, setNotice] = useState("");
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const meta = AVAILABILITY_META[availability];
  const selectedDiags = MOCK_LAYOUT_DIAGS.filter((diag) => diagIds.includes(diag.id));
  const selectedNotes = notes.filter((note) => noteIds.includes(note.id));

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const parts = [buildCoexistPrompt(selectedDiags, inspected, meta.canInspect && includeLayout)];
  if (selectedNotes.length) {
    parts.push(
      `## 注釈 (${selectedNotes.length} 件)\n` +
        selectedNotes
          .map((note) => {
            const el = elementById(note.elementId);
            return `- #${note.num} ${note.body}${el ? ` (${el.selector})` : ""}`;
          })
          .join("\n"),
    );
  }
  if (attachments.length) {
    parts.push(
      "## 添付した CSS\n" +
        attachments
          .map(
            ({ element, name, value }) =>
              `- ${element.selector} (${element.source}) — ${name}: ${value};`,
          )
          .join("\n"),
    );
  }
  const prompt = parts.join("\n\n");

  async function copyText(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(message);
    } catch {
      if (!modal.current?.open) {
        setManualCopy(value);
        modal.current?.showModal();
      }
      requestAnimationFrame(() => output.current?.select());
      setNotice("テキストを選択しました。コピー操作で取得できます");
    }
  }

  function toggleAttachment(property: Property) {
    setAttachments((previous) => {
      const keep = previous.filter(
        (a) => a.element.id !== inspected.id || a.name !== property.name,
      );
      return keep.length === previous.length
        ? [...previous, { ...property, element: inspected }]
        : keep;
    });
  }

  function inspectButton(elementId?: string | null) {
    const el = elementById(elementId);
    if (!el) return null;
    return (
      <button
        type="button"
        className="lc4-selector-link"
        disabled={!meta.canInspect}
        aria-label={`${el.selector} をレイアウトで表示`}
        onClick={() => {
          setInspected(el);
          setExpanded(true);
        }}
      >
        <ScanLine size={12} />
        <code>{el.selector}</code>
      </button>
    );
  }

  function saveNote() {
    if (!draft?.body.trim()) return;
    const id = `added-${notes.length + 1}`;
    setNotes([
      ...notes,
      { id, num: notes.length + 1, body: draft.body.trim(), elementId: draft.elementId },
    ]);
    setNoteIds([...noteIds, id]);
    setDraft(null);
  }

  return (
    <main className="lc4-root">
      <style>{styles}</style>
      <header className="lc4-top">
        <div className="lc4-brand">
          <span className="lc4-logo">
            <Focus size={20} />
          </span>
          Scope
        </div>
        <span className="lc4-divider" />
        <span className="lc4-crumb">レビュー</span>
        <span className="lc4-slash">/</span>
        <h1>チェックアウト画面</h1>
        <label className="lc4-environment">
          <span>解析環境</span>
          <span className="lc4-select-wrap">
            <Link2 size={14} />
            <select
              aria-label="DOM 解析環境"
              value={availability}
              onChange={(e) => setAvailability(e.target.value as DomInspectAvailability)}
            >
              {(Object.keys(AVAILABILITY_META) as DomInspectAvailability[]).map((key) => (
                <option key={key} value={key}>
                  {
                    {
                      "same-origin": "同一オリジン",
                      bridge: "ブリッジ接続",
                      snapshot: "静止画＋DOM マップ",
                      unavailable: "別オリジン・未接続",
                    }[key]
                  }
                </option>
              ))}
            </select>
            <ChevronDown size={12} />
          </span>
        </label>
      </header>

      <div className="lc4-workspace">
        <section className="lc4-workbench" aria-label="プレビューとレイアウト解析">
          <div className="lc4-preview-bar">
            <h2>
              <Monitor size={16} />
              プレビュー
            </h2>
            <span className="lc4-viewport">
              {LAYOUT_VIEWPORT.width} × {LAYOUT_VIEWPORT.height}
            </span>
            <button
              type="button"
              className="lc4-pick"
              disabled={!meta.canInspect}
              aria-pressed={picking && meta.canInspect}
              onClick={() => setPicking(!picking)}
            >
              <MousePointer2 size={14} />
              要素ピック
            </button>
          </div>
          <Preview
            key={`${availability}-${picking}`}
            selected={inspected}
            availability={availability}
            pickActive={picking}
            onPick={setInspected}
          />

          <section className="lc4-drawer" aria-label="レイアウト解析">
            <div className="lc4-drawer-bar">
              <button
                type="button"
                className="lc4-drawer-title"
                aria-expanded={expanded}
                aria-controls={`${uid}-drawer`}
                aria-label={expanded ? "レイアウトドロワーを最小化" : "レイアウトドロワーを展開"}
                onClick={() => setExpanded(!expanded)}
              >
                <PanelBottom size={16} />
                レイアウト{expanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
              <span
                className={`lc4-status${meta.canInspect ? "" : " lc4-offline"}`}
                title={meta.detail}
              >
                <i />
                {meta.canInspect ? `解析可 · ${meta.short}` : "解析不可 · DOM 未接続"}
              </span>
              {!expanded && meta.canInspect && (
                <code className="lc4-mini-selector">
                  {inspected.selector} · {inspected.rect.width} × {inspected.rect.height}
                </code>
              )}
              {!meta.canInspect && (
                <button
                  type="button"
                  className="lc4-recover"
                  onClick={() => setAvailability("snapshot")}
                >
                  <ScanLine size={14} />
                  静止画＋DOM 解析に切替
                </button>
              )}
            </div>
            <div id={`${uid}-drawer`} hidden={!expanded}>
              {meta.canInspect ? (
                <>
                  <div className="lc4-element">
                    <span className="lc4-element-icon">
                      <Code2 size={17} />
                    </span>
                    <h3>{inspected.selector}</h3>
                    <span className="lc4-size">
                      {inspected.rect.width} × {inspected.rect.height} px
                    </span>
                    <span className="lc4-source">
                      <FileCode2 size={13} />
                      {inspected.source}
                    </span>
                  </div>
                  <div className="lc4-measurements">
                    <section className="lc4-box-section">
                      <div className="lc4-subhead">
                        <h4>ボックスモデル</h4>
                        <span>px</span>
                      </div>
                      <MeasureBox element={inspected} />
                    </section>
                    <section className="lc4-css-section">
                      <div className="lc4-subhead">
                        <h4>CSS プロパティ</h4>
                        <span>
                          <Copy size={10} />
                          値をコピー <Paperclip size={11} />
                          添付
                        </span>
                      </div>
                      <div className="lc4-props">
                        {properties(inspected).map((property) => {
                          const attached = attachments.some(
                            (a) => a.element.id === inspected.id && a.name === property.name,
                          );
                          return (
                            <div className="lc4-prop" key={property.name}>
                              <code>{property.name}</code>
                              <button
                                type="button"
                                className="lc4-value"
                                title={`${property.value} をコピー`}
                                aria-label={`${property.name} の値をコピー`}
                                onClick={() =>
                                  void copyText(
                                    property.value,
                                    `${property.name} の値をコピーしました`,
                                  )
                                }
                              >
                                {["color", "background"].includes(property.name) && (
                                  <i style={{ background: property.value }} />
                                )}
                                <span>{property.value}</span>
                              </button>
                              <button
                                type="button"
                                className="lc4-attach"
                                aria-pressed={attached}
                                aria-label={`${property.name} をプロンプトへ添える`}
                                title={attached ? "添付を解除" : "プロンプトへ添える"}
                                onClick={() => toggleAttachment(property)}
                              >
                                {attached ? <Check size={12} /> : <Paperclip size={12} />}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                </>
              ) : (
                <div className="lc4-disconnected">
                  <Link2Off size={22} />
                  <div>
                    <h3>この画面の DOM は未接続です</h3>
                    <p>{meta.detail}</p>
                  </div>
                </div>
              )}
            </div>
          </section>
        </section>

        <aside className="lc4-review">
          <header className="lc4-review-head">
            <Layers2 size={17} />
            <h2>レビュー項目</h2>
          </header>
          <div className="lc4-tabs" role="tablist" aria-label="レビューの種類">
            {(["notes", "diagnostics"] as const).map((key) => {
              const isNotes = key === "notes";
              return (
                <button
                  type="button"
                  key={key}
                  id={`${uid}-${key}`}
                  role="tab"
                  aria-selected={tab === key}
                  tabIndex={tab === key ? 0 : -1}
                  aria-controls={`${uid}-list`}
                  onKeyDown={(e) => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                    e.preventDefault();
                    const next =
                      e.key === "Home"
                        ? "notes"
                        : e.key === "End"
                          ? "diagnostics"
                          : isNotes
                            ? "diagnostics"
                            : "notes";
                    setTab(next);
                    document.getElementById(`${uid}-${next}`)?.focus();
                  }}
                  onClick={() => setTab(key)}
                >
                  {isNotes ? <MessageSquare size={14} /> : <ScanLine size={14} />}
                  {isNotes ? "注釈" : "診断"}
                  <b>{isNotes ? notes.length : MOCK_LAYOUT_DIAGS.length}</b>
                </button>
              );
            })}
          </div>
          <div
            className="lc4-list"
            role="tabpanel"
            id={`${uid}-list`}
            aria-labelledby={`${uid}-${tab}`}
          >
            {tab === "diagnostics" ? (
              <>
                <div className="lc4-list-head">
                  <h3>自動診断</h3>
                  <span>出力する項目を選択</span>
                </div>
                {MOCK_LAYOUT_DIAGS.map((diag) => {
                  const isError = diag.severity === "error";
                  const checked = diagIds.includes(diag.id);
                  return (
                    <article key={diag.id} className="lc4-card" data-checked={checked}>
                      <div className="lc4-card-meta">
                        <span className={isError ? "lc4-error" : "lc4-warning"}>
                          {isError ? <AlertCircle size={12} /> : <AlertTriangle size={12} />}
                          {isError ? "エラー" : "警告"}
                        </span>
                        <span className="lc4-channel">{diag.kind}</span>
                        <ToggleCheck
                          label={`${diag.title} を出力`}
                          checked={checked}
                          onChange={() => setDiagIds(toggleId(diagIds, diag.id))}
                        />
                      </div>
                      <h4>{diag.title}</h4>
                      <p>{diag.message}</p>
                      {inspectButton(diag.elementId)}
                    </article>
                  );
                })}
              </>
            ) : (
              <>
                <div className="lc4-list-head">
                  <h3>注釈一覧</h3>
                  <button
                    type="button"
                    className="lc4-add"
                    disabled={!!draft}
                    onClick={() =>
                      setDraft({ body: "", elementId: meta.canInspect ? inspected.id : null })
                    }
                  >
                    <Plus size={13} />
                    注釈を追加
                  </button>
                </div>
                {draft && (
                  <form
                    className="lc4-editor"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveNote();
                    }}
                  >
                    <label>
                      新しい注釈
                      <textarea
                        autoFocus
                        value={draft.body}
                        placeholder="気づいた点を記入…"
                        onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                      />
                    </label>
                    <code>{elementById(draft.elementId)?.selector ?? "画面全体"}</code>
                    <div>
                      <button type="button" onClick={() => setDraft(null)}>
                        取消
                      </button>
                      <button type="submit" disabled={!draft.body.trim()}>
                        保存
                      </button>
                    </div>
                  </form>
                )}
                {notes.map((note) => (
                  <article
                    key={note.id}
                    className="lc4-card"
                    data-checked={noteIds.includes(note.id)}
                  >
                    <div className="lc4-card-meta">
                      <span className="lc4-note-num">#{String(note.num).padStart(2, "0")}</span>
                      <ToggleCheck
                        checked={noteIds.includes(note.id)}
                        label={`注釈 ${note.num} を出力`}
                        onChange={() => setNoteIds(toggleId(noteIds, note.id))}
                      />
                    </div>
                    <h4>{note.body}</h4>
                    {inspectButton(note.elementId)}
                  </article>
                ))}
              </>
            )}
          </div>
          <footer className="lc4-export">
            <label>
              <input
                type="checkbox"
                checked={includeLayout && meta.canInspect}
                disabled={!meta.canInspect}
                onChange={(e) => setIncludeLayout(e.target.checked)}
              />
              選択要素の計測値を同梱
            </label>
            <div className="lc4-counts">
              <span>
                注釈 <b>{noteIds.length}</b>
              </span>
              <span>
                診断 <b>{diagIds.length}</b>
              </span>
              <span>
                添付 CSS <b>{attachments.length}</b>
              </span>
            </div>
            <button
              type="button"
              className="lc4-primary"
              disabled={
                !noteIds.length &&
                !diagIds.length &&
                !attachments.length &&
                !(includeLayout && meta.canInspect)
              }
              onClick={() => {
                setManualCopy(null);
                modal.current?.showModal();
              }}
            >
              <SquareTerminal size={16} />
              プロンプトを出力
            </button>
          </footer>
        </aside>
      </div>
      <dialog ref={modal} className="lc4-modal" aria-labelledby={`${uid}-output`}>
        <header>
          <h2 id={`${uid}-output`}>
            <SquareTerminal size={17} />
            {manualCopy === null ? "出力プロンプト" : "CSS 値をコピー"}
          </h2>
          <button type="button" aria-label="閉じる" onClick={() => modal.current?.close()}>
            <X size={17} />
          </button>
        </header>
        <textarea
          ref={output}
          aria-label="コピーするテキスト"
          readOnly
          value={manualCopy ?? prompt}
        />
        <footer>
          <button
            type="button"
            className="lc4-primary"
            onClick={() => void copyText(manualCopy ?? prompt, "コピーしました")}
          >
            <Copy size={14} />
            コピー
          </button>
        </footer>
        {notice && (
          <span className="lc4-modal-notice" role="status">
            {notice}
          </span>
        )}
      </dialog>
      <div role="status" className="lc4-notice">
        {notice}
      </div>
    </main>
  );
}

const styles = `
.lc4-root {
  --lc4-accent: #7652df; --lc4-purple-ink: #6240c1; --lc4-teal: #137d9d;
  --lc4-ink: #292934; --lc4-muted: #696b77; --lc4-line: #e2e3e9;
  --lc4-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  display: flex; flex-direction: column; width: 100%; height: 100vh; overflow: hidden;
  font: 13px/1.45 Inter, "Noto Sans CJK JP", "Hiragino Sans", Meiryo, sans-serif;
  background: #f5f6f8; color: var(--lc4-ink); text-align: left; isolation: isolate;
}
.lc4-root *, .lc4-root *::before { box-sizing: border-box; }
.lc4-root :is(h1,h2,h3,h4,p) { margin: 0; }
.lc4-root button, .lc4-root select, .lc4-root textarea { font: inherit; color: inherit; }
.lc4-root button { cursor: pointer; border: 0; background: none; }
.lc4-root button:disabled { cursor: default; opacity: .46; }
.lc4-root :is(button,input,select,textarea):focus-visible { outline: 2px solid var(--lc4-accent); outline-offset: 2px; }
.lc4-root code { font-family: var(--lc4-mono); }
.lc4-root svg { flex: none; stroke-width: 1.7; }
.lc4-root h1, .lc4-root h2, .lc4-root h3, .lc4-root h4 { color: inherit; }
.lc4-top, .lc4-brand, .lc4-environment, .lc4-select-wrap, .lc4-preview-bar, .lc4-review-head,
.lc4-drawer-bar, .lc4-element, .lc4-subhead, .lc4-list-head, .lc4-card-meta, .lc4-tabs,
.lc4-root h2, .lc4-root button, .lc4-status, .lc4-source, .lc4-subhead span, .lc4-export label,
.lc4-error, .lc4-warning, .lc4-counts, .lc4-modal header, .lc4-modal footer { display: flex; align-items: center; }
.lc4-top { flex: none; height: 52px; padding: 0 20px; gap: 12px; background: #fff; border-bottom: 1px solid var(--lc4-line); }
.lc4-brand { gap: 8px; font-size: 21px; font-weight: 730; letter-spacing: -1.1px; }
.lc4-logo, .lc4-element-icon { display: grid; place-items: center; }
.lc4-logo { width: 28px; height: 28px; border-radius: 8px; color: white; background: var(--lc4-accent); }
.lc4-divider { height: 16px; width: 1px; background: var(--lc4-line); margin: 0 3px; }
.lc4-crumb, .lc4-environment { color: var(--lc4-muted); font-size: 11px; }
.lc4-slash { color: #b8b7c1; }
.lc4-root h1 { font-size: 13px; font-weight: 700; }
.lc4-environment { margin-left: auto; gap: 9px; }
.lc4-select-wrap { position: relative; }
.lc4-select-wrap svg { position: absolute; pointer-events: none; left: 9px; color: var(--lc4-purple-ink); }
.lc4-select-wrap svg:last-child { left: auto; right: 8px; color: var(--lc4-muted); }
.lc4-select-wrap select { appearance: none; cursor: pointer; background: #fff; border: 1px solid #dcdde4; border-radius: 7px; padding: 6px 26px; color: var(--lc4-ink); font-size: 11px; }
.lc4-workspace { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0,1fr) clamp(292px,28%,352px); gap: 12px; padding: 12px; }
.lc4-workbench, .lc4-review { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: white; border: 1px solid #dcdde5; border-radius: 12px; box-shadow: 0 2px 4px #28233c05; }
.lc4-preview-bar, .lc4-review-head { flex: none; height: 43px; padding: 0 16px; gap: 10px; border-bottom: 1px solid var(--lc4-line); }
.lc4-root h2 { gap: 8px; font-size: 13px; font-weight: 710; }
.lc4-preview-bar h2 svg, .lc4-review-head > svg { color: #66647a; }
.lc4-viewport { padding-left: 10px; border-left: 1px solid var(--lc4-line); color: var(--lc4-muted); font: 11px var(--lc4-mono); }
.lc4-root .lc4-pick { margin-left: auto; gap: 6px; font-size: 11px; font-weight: 650; border: 1px solid #d9dae1; border-radius: 6px; padding: 4px 9px; }
.lc4-root .lc4-pick[aria-pressed=true] { color: var(--lc4-purple-ink); border-color: #d9cdfb; background: #f3effd; }
.lc4-canvas { flex: 1; min-height: 0; padding: 10px 14px; overflow: hidden; background-color: #f3f4f7; background-image: radial-gradient(#d2d4de .8px,transparent .9px); background-size: 12px 12px; }
.lc4-fit { display: grid; place-items: center; height: 100%; }
.lc4-browser { overflow: hidden; border: 1px solid #d9dbe4; border-radius: 8px; background: white; box-shadow: 0 5px 17px #30314212, 0 1px 2px #3031420a; }
.lc4-browser-bar { position: relative; display: flex; align-items: center; justify-content: space-between; height: 25px; padding: 0 10px; background: #fcfcfd; border-bottom: 1px solid #e2e3e9; }
.lc4-traffic { display: flex; gap: 4px; }
.lc4-traffic i { width: 6px; height: 6px; border-radius: 50%; background: #cdd0da; }
.lc4-address { position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; color: #60616e; font: 10px var(--lc4-mono); }
.lc4-address span, .lc4-zoom { color: #7c7c88; }
.lc4-zoom { font: 10px var(--lc4-mono); }
.lc4-scene { transform-origin: top left; line-height: normal; }
.lc4-scene > div { border: 0 !important; border-radius: 0 !important; }
/* Align the shared checkout illustration with its fixed 760 × 520 DOM map. */
.lc4-scene > div > div:nth-child(3),
.lc4-scene > div > div:nth-child(4) { top: 25% !important; height: 60% !important; padding-top: 9px !important; }
.lc4-scene > div > div:nth-child(3) > div:nth-child(2) { left: 5px !important; top: 31px !important; width: 88px !important; height: 88px !important; }
.lc4-scene > div > div:nth-child(3) > div:nth-child(3) > div:nth-child(3) > div { position: absolute; left: 241px; top: 79px; width: 78px; height: 30px; align-items: center; justify-content: space-evenly; }
.lc4-scene > div > div:nth-child(4) > div:nth-child(2),
.lc4-scene > div > div:nth-child(4) > div:nth-child(3) { position: absolute; margin-top: 0 !important; }
.lc4-scene > div > div:nth-child(4) > div:nth-child(2) { left: 23px; top: 61px; width: 256px; height: 64px; gap: 2px !important; }
.lc4-scene > div > div:nth-child(4) > div:nth-child(3) { left: 25px; top: 147px; width: 252px; height: 44px !important; }
.lc4-scene > div > div:nth-child(4) > div:nth-child(4) { position: absolute; left: 0; right: 0; top: 195px; }
.lc4-outline { position: absolute; z-index: 4; outline: 2px solid var(--lc4-teal); pointer-events: none; background: #137d9d09; }
.lc4-target-label { position: absolute; left: -2px; bottom: calc(100% + 2px); transform-origin: bottom left; padding: 3px 6px; border-radius: 4px 4px 0 0; background: var(--lc4-teal); color: white; white-space: nowrap; font: 600 10.5px/1.1 var(--lc4-mono); }
.lc4-drawer { flex: none; max-height: 51%; overflow: auto; border-top: 1px solid #c8cbd5; }
.lc4-drawer-bar { min-height: 39px; padding: 5px 14px; gap: 12px; background: #fafafd; border-bottom: 1px solid var(--lc4-line); }
.lc4-root .lc4-drawer-title { gap: 7px; padding: 4px 0; white-space: nowrap; font-size: 12px; font-weight: 700; }
.lc4-drawer-title svg:first-child { color: var(--lc4-accent); }
.lc4-drawer-title svg:last-child { color: var(--lc4-muted); }
.lc4-status { flex: none; gap: 5px; padding: 3px 7px; border-radius: 5px; background: #e8f4ee; color: #286a50; font-size: 10px; font-weight: 650; }
.lc4-status i { width: 6px; height: 6px; border-radius: 50%; background: #38956f; }
.lc4-offline { color: #8d5614; background: #fff0d8; }
.lc4-offline i { background: #bf7c24; }
.lc4-mini-selector { margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #456575; font-size: 11px; }
.lc4-root .lc4-recover, .lc4-root .lc4-add { gap: 4px; color: var(--lc4-purple-ink); font-weight: 650; font-size: 11px; }
.lc4-root .lc4-recover { margin-left: auto; padding: 4px 8px; border-radius: 5px; background: #efe9fd; }
.lc4-element { padding: 10px 15px 8px; gap: 8px; }
.lc4-element-icon { background: #eaf4f7; color: #187590; width: 25px; height: 25px; border-radius: 6px; }
.lc4-element h3 { font: 650 14px var(--lc4-mono); }
.lc4-size { padding: 2px 6px; background: #f2f3f6; border-radius: 4px; color: #5b606d; font: 10px/1.5 var(--lc4-mono); white-space: nowrap; }
.lc4-source { margin-left: auto; gap: 4px; color: var(--lc4-muted); font: 10px var(--lc4-mono); }
.lc4-measurements { display: grid; grid-template-columns: minmax(155px,24%) minmax(0,1fr); gap: 16px; padding: 2px 15px 13px; }
.lc4-box-section, .lc4-css-section { min-width: 0; }
.lc4-subhead { height: 23px; justify-content: space-between; gap: 5px; margin-bottom: 3px; }
.lc4-subhead h4 { font-weight: 650; font-size: 11px; }
.lc4-subhead span { gap: 4px; font-size: 10px; color: var(--lc4-muted); }
.lc4-subhead svg:not(:first-child) { margin-left: 5px; }
.lc4-box-model, .lc4-padding { position: relative; border-radius: 5px; font: 10px/1 var(--lc4-mono); }
.lc4-box-model { height: 112px; margin-top: 3px; background: #f9e9d9; color: #775031; border: 1px dashed #cdaa89; }
.lc4-padding { position: absolute; inset: 19px 17px; background: #deeee0; color: #396047; border: 1px solid #a8c9af; }
.lc4-content { position: absolute; inset: 19px 19px; border: 1px solid #99bece; border-radius: 3px; background: #d7eaf2; color: #305d73; display: grid; place-items: center; }
.lc4-band-name { position: absolute; top: 5px; left: 6px; font-size: 9px; }
.lc4-edge { position: absolute; }
.lc4-edge-0, .lc4-edge-2 { left: 50%; transform: translateX(-50%); }
.lc4-edge-0 { top: 4px; } .lc4-edge-2 { bottom: 4px; }
.lc4-edge-1, .lc4-edge-3 { top: 50%; transform: translateY(-50%); }
.lc4-edge-1 { right: 2px; } .lc4-edge-3 { left: 2px; }
.lc4-props { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); column-gap: 12px; }
.lc4-prop { display: flex; align-items: center; min-width: 0; gap: 4px; min-height: 25px; border-top: 1px solid #eff0f4; }
.lc4-prop > code { font-size: 10.5px; color: #626474; }
.lc4-root .lc4-value { min-width: 0; margin-left: auto; gap: 4px; background: #f5f5f8; border-radius: 4px; padding: 2px 5px; font: 10.5px/1.3 var(--lc4-mono); }
.lc4-value span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.lc4-value i { width: 10px; height: 10px; border: 1px solid #0002; border-radius: 3px; flex: none; }
.lc4-root .lc4-attach { padding: 4px; color: #757384; border-radius: 4px; }
.lc4-root :is(.lc4-attach[aria-pressed=true],.lc4-attach:hover,.lc4-value:hover,.lc4-selector-link:hover) { color: var(--lc4-purple-ink); background: #f0eafd; }
.lc4-disconnected { min-height: 139px; display: flex; align-items: center; justify-content: center; gap: 13px; padding: 20px; color: #8c632e; }
.lc4-disconnected h3 { font-size: 14px; }
.lc4-disconnected p { max-width: 470px; color: var(--lc4-muted); font-size: 12px; margin-top: 4px; }
.lc4-review-head { border-bottom: 0; }
.lc4-tabs { flex: none; margin: 0 13px 2px; padding: 3px; border-radius: 8px; background: #f1f1f5; gap: 3px; }
.lc4-root .lc4-tabs button { flex: 1; justify-content: center; gap: 6px; font-size: 12px; font-weight: 650; color: #646372; border-radius: 5px; padding: 5px; }
.lc4-root .lc4-tabs [aria-selected=true] { color: var(--lc4-purple-ink); background: white; box-shadow: 0 1px 4px #24203420; }
.lc4-tabs b { font: 600 10px/15px var(--lc4-mono); min-width: 18px; border-radius: 5px; background: #e6e6ed; }
.lc4-tabs [aria-selected=true] b { background: #eee7ff; }
.lc4-list { flex: 1; min-height: 0; padding: 0 13px 10px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #d9d8e2 transparent; }
.lc4-list-head { justify-content: space-between; margin: 13px 1px 9px; }
.lc4-list-head h3 { font-size: 12px; font-weight: 700; }
.lc4-list-head > span { font-size: 10px; color: var(--lc4-muted); }
.lc4-card { padding: 10px 11px; border: 1px solid var(--lc4-line); border-radius: 8px; margin-bottom: 7px; background: #fff; }
.lc4-card[data-checked=true] { background: #faf8ff; border-color: #c7b7ee; }
.lc4-card-meta { gap: 7px; min-height: 16px; margin-bottom: 5px; }
.lc4-error, .lc4-warning { gap: 4px; font-size: 10px; font-weight: 680; }
.lc4-error { color: #b54555; } .lc4-warning { color: #986217; }
.lc4-channel { border-left: 1px solid #d6d5de; padding-left: 7px; color: #666674; font: 10px/1 var(--lc4-mono); }
.lc4-check, .lc4-export input { accent-color: var(--lc4-accent); width: 14px; height: 14px; margin: 0; cursor: pointer; }
.lc4-check { margin-left: auto; }
.lc4-card h4 { font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.lc4-card p { font-size: 10.5px; line-height: 1.5; color: var(--lc4-muted); margin-top: 3px; overflow-wrap: anywhere; }
.lc4-root .lc4-selector-link { max-width: 100%; gap: 5px; margin-top: 6px; padding: 3px 5px; font-size: 10px; background: #f2f2f6; border-radius: 4px; color: #535666; }
.lc4-note-num { color: var(--lc4-purple-ink); font: 650 11px var(--lc4-mono); }
.lc4-editor { padding: 11px; margin-bottom: 8px; border: 1px solid #c8baf1; border-radius: 8px; }
.lc4-editor label { font-size: 11px; font-weight: 650; }
.lc4-editor textarea { display: block; resize: vertical; width: 100%; min-height: 65px; margin: 5px 0; padding: 7px; border: 1px solid var(--lc4-line); border-radius: 5px; }
.lc4-editor code { color: var(--lc4-muted); font-size: 10px; }
.lc4-editor > div { display: flex; justify-content: flex-end; gap: 6px; }
.lc4-editor button { font-size: 11px; padding: 4px 8px; border-radius: 4px; }
.lc4-editor button[type=submit] { background: var(--lc4-accent); color: white; }
.lc4-export { flex: none; padding: 11px 14px 13px; border-top: 1px solid var(--lc4-line); background: #fcfbfe; }
.lc4-export label { gap: 7px; font-size: 11px; cursor: pointer; }
.lc4-counts { gap: 12px; margin: 8px 0; color: #6b6878; font-size: 10px; }
.lc4-counts b { color: #383547; margin-left: 2px; font-family: var(--lc4-mono); }
.lc4-root .lc4-primary { width: 100%; justify-content: center; gap: 7px; padding: 9px 14px; background: var(--lc4-accent); border-radius: 7px; color: white; font-size: 12px; font-weight: 650; }
.lc4-root .lc4-primary:hover { background: var(--lc4-purple-ink); }
.lc4-modal { width: min(640px,90vw); padding: 0; color: var(--lc4-ink); background: white; border: 1px solid var(--lc4-line); border-radius: 12px; box-shadow: 0 18px 80px #201c3440; }
.lc4-modal::backdrop { background: #24223555; }
.lc4-modal header, .lc4-modal footer { justify-content: space-between; padding: 14px 18px; }
.lc4-modal textarea { display: block; width: calc(100% - 36px); height: min(300px,50vh); margin: 0 18px; padding: 12px; resize: vertical; background: #f8f8fb; border: 1px solid var(--lc4-line); border-radius: 7px; font: 12px/1.65 var(--lc4-mono); }
.lc4-modal footer { justify-content: flex-end; }
.lc4-modal .lc4-primary { width: auto; }
.lc4-modal-notice { display: block; padding: 0 18px 12px; font-size: 12px; }
.lc4-notice:not(:empty) { position: fixed; bottom: 18px; left: 20px; z-index: 8; padding: 8px 12px; background: #302d40; color: white; border-radius: 7px; font-size: 12px; box-shadow: 0 3px 10px #2222; pointer-events: none; }
@media (max-width: 950px) {
  .lc4-workspace { grid-template-columns: minmax(0,1fr) 270px; padding: 8px; gap: 8px; }
  .lc4-measurements { grid-template-columns: 138px minmax(0,1fr); gap: 10px; }
  .lc4-source { display: none; }
  .lc4-props { column-gap: 6px; }
}
@media (max-width: 760px) {
  .lc4-workspace { grid-template-columns: minmax(0,1fr) minmax(180px,35%); }
  .lc4-top { padding: 0 10px; gap: 6px; }
  .lc4-environment > span:first-child, .lc4-crumb, .lc4-slash, .lc4-viewport { display: none; }
  .lc4-measurements { grid-template-columns: minmax(0,1fr); }
  .lc4-box-section { order: 1; max-width: 190px; }
  .lc4-props { grid-template-columns: 1fr; }
  .lc4-element, .lc4-drawer-bar { flex-wrap: wrap; gap: 5px; }
  .lc4-drawer-bar { padding-inline: 8px; }
  .lc4-element h3 { font-size: 12px; }
}
`;
