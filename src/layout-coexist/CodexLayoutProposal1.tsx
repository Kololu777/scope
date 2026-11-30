import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Crosshair,
  Focus,
  Image,
  Link2,
  MessageSquare,
  Monitor,
  MousePointer2,
  PanelRight,
  Paperclip,
  Plus,
  ScanLine,
  SlidersHorizontal,
  SquareMousePointer,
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
  id: "codex-1",
  name: "Codex 案1 · 計測ドック",
  summary: "下部ドックで要素を選び、右側に計測値を留めたまま注釈と診断を行き来できます。",
} as const;

const sources: { id: DomInspectAvailability; label: string }[] = [
  { id: "same-origin", label: "同一オリジン" },
  { id: "bridge", label: "ブリッジ" },
  { id: "snapshot", label: "DOM マップ" },
  { id: "unavailable", label: "未接続" },
];
type Note = Pick<(typeof MOCK_LAYOUT_NOTES)[number], "id" | "num" | "body" | "color"> & {
  elementId: string | null;
};
type Tab = "notes" | "diagnostics";

function ReviewCanvas({
  inspect,
  measured,
  notes,
  onMeasure,
  onNote,
}: {
  inspect: boolean;
  measured: MockElementMeasure | null;
  notes: Note[];
  onMeasure: (element: MockElementMeasure) => void;
  onNote: (note: Note) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [hovered, setHovered] = useState<MockElementMeasure | null>(null);
  const marked = (inspect && hovered) || measured;
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const resize = () =>
      setScale(
        Math.max(
          0,
          Math.min(
            1,
            (node.clientWidth - 2) / LAYOUT_VIEWPORT.width,
            (node.clientHeight - 32) / LAYOUT_VIEWPORT.height,
          ),
        ),
      );
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Notes on the same element share a pin. The newest note is the one it opens.
  const pins = new Map<string, Note>();
  for (const note of notes) if (note.elementId) pins.set(note.elementId, note);

  return (
    <div ref={host} className="lc1-viewport">
      <div className="lc1-browser" style={{ width: LAYOUT_VIEWPORT.width * scale + 2 }}>
        <div className="lc1-chrome">
          <span className="lc1-lights" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="lc1-address">
            <span>nordic-desk.store</span>/checkout
          </span>
        </div>
        <div style={{ height: LAYOUT_VIEWPORT.height * scale }}>
          <div className="lc1-scene" style={{ ...LAYOUT_VIEWPORT, transform: `scale(${scale})` }}>
            <MockLayoutScene
              inspectActive={inspect}
              canInspect={!!measured}
              onHoverElement={setHovered}
              onPickElement={onMeasure}
            >
              {marked && (
                <div
                  className="lc1-frame"
                  data-hover={inspect && hovered && hovered.id !== measured?.id ? true : undefined}
                  style={{
                    left: marked.rect.x,
                    top: marked.rect.y,
                    width: marked.rect.width,
                    height: marked.rect.height,
                  }}
                >
                  <span className="lc1-frame-label">
                    {marked.tag} · {marked.rect.width} × {marked.rect.height}
                  </span>
                </div>
              )}
              {Array.from(pins, ([id, note]) => {
                const element = elementById(id);
                if (!element) return null;
                return (
                  <button
                    key={id}
                    className="lc1-pin"
                    aria-label={`注釈 ${note.num} を表示`}
                    style={{
                      left: element.rect.x + element.rect.width + 5,
                      top: element.rect.y - 6,
                      background: note.color,
                    }}
                    onMouseEnter={() => setHovered(null)}
                    onClick={() => onNote(note)}
                  >
                    {note.num}
                  </button>
                );
              })}
            </MockLayoutScene>
          </div>
        </div>
      </div>
    </div>
  );
}

function LayoutSlot({
  element,
  open,
  onToggle,
}: {
  element: MockElementMeasure | null;
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <section className="lc1-slot" aria-label="レイアウト解析">
      <button
        className="lc1-slot-toggle"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
      >
        <span className="lc1-slot-icon">
          <ScanLine size={16} />
        </span>
        <strong>レイアウト解析</strong>
        {!open && element && (
          <code>
            {element.rect.width} × {element.rect.height}
          </code>
        )}
        <ChevronDown className="lc1-chevron" size={16} />
      </button>
      <div id={id} hidden={!open}>
        {element ? (
          <div className="lc1-measure">
            <div className="lc1-selector">
              <Code2 size={15} />
              <code>{element.selector}</code>
            </div>
            <div className="lc1-dimensions">
              <div>
                <small>サイズ</small>
                <strong>
                  {element.rect.width} <i>×</i> {element.rect.height} <em>px</em>
                </strong>
              </div>
              <div>
                <small>display</small>
                <code>{element.display}</code>
              </div>
            </div>
            <dl className="lc1-properties">
              <div>
                <dt>padding</dt>
                <dd>{element.padding}</dd>
              </div>
              <div>
                <dt>margin</dt>
                <dd>{element.margin}</dd>
              </div>
              <div>
                <dt>font</dt>
                <dd>{element.font}</dd>
              </div>
              <div>
                <dt>gap</dt>
                <dd>{element.gap}</dd>
              </div>
              {[
                ["color", element.color],
                ["background", element.background],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd title={value}>
                    <span className="lc1-swatch" style={{ background: value }} />
                    <span className="lc1-color-value">{value}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="lc1-source">
              <Code2 size={12} />
              {element.source}
            </div>
          </div>
        ) : (
          <p className="lc1-empty">
            <Link2 size={15} />
            DOM 未接続です。ドックから静止画に切り替えると、要素の CSS を確認できます。
          </p>
        )}
      </div>
    </section>
  );
}

export default function CodexLayoutProposal1() {
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [inspect, setInspect] = useState(true);
  const [element, setElement] = useState(MOCK_ELEMENTS[0]);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("notes");
  const [notes, setNotes] = useState<Note[]>(MOCK_LAYOUT_NOTES);
  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState<MockElementMeasure | null>(null);
  const [checked, setChecked] = useState<string[]>([MOCK_LAYOUT_DIAGS[0].id]);
  const [withLayout, setWithLayout] = useState(true);
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null);
  const meta = AVAILABILITY_META[availability];
  const measured = meta.canInspect ? element : null;
  const active = meta.canInspect && inspect;
  const selected = MOCK_LAYOUT_DIAGS.filter((diag) => checked.includes(diag.id));
  const prompt = buildCoexistPrompt(selected, measured, withLayout);

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        !meta.canInspect ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.key.toLowerCase() !== "i"
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest("input,textarea,select") ||
          (e.target !== document.body && !root.current?.contains(e.target)))
      )
        return;
      e.preventDefault();
      setInspect((value) => !value);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [meta.canInspect]);

  function measure(next: MockElementMeasure) {
    if (!meta.canInspect) return;
    setElement(next);
    setOpen(true);
  }

  function openNote(note: Note) {
    setTab("notes");
    const linked = elementById(note.elementId);
    if (linked) measure(linked);
    requestAnimationFrame(() => document.getElementById(`${id}-${note.id}`)?.focus());
  }

  function addNote() {
    const body = draft.trim();
    if (!body) return;
    const num = notes.length + 1;
    const note = {
      id: `note-${num}`,
      num,
      body,
      color: "#7652df",
      elementId: attachment?.id ?? null,
    };
    setNotes([...notes, note]);
    setDraft("");
    setAttachment(null);
    openNote(note);
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyResult({ text: prompt, ok: true });
    } catch {
      // Comparison iframes can allow a user-initiated copy without Clipboard API permission.
      const previousFocus = document.activeElement;
      const field = document.createElement("textarea");
      field.value = prompt;
      field.className = "lc1-clipboard";
      root.current?.append(field);
      try {
        field.select();
        setCopyResult({ text: prompt, ok: document.execCommand("copy") });
      } catch {
        setCopyResult({ text: prompt, ok: false });
      } finally {
        field.remove();
        if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
      }
    }
  }

  return (
    <div className="lc1-root" ref={root}>
      <style>{styles}</style>
      <header className="lc1-header">
        <div className="lc1-brand">
          <span>
            <Focus size={21} />
          </span>
          Scope
        </div>
        <span className="lc1-slash" aria-hidden="true">
          /
        </span>
        <span className="lc1-project">ストアレビュー</span>
        <div className="lc1-demo" role="group" aria-label="接続状態のデモ切替">
          <span className="lc1-demo-title">
            <SlidersHorizontal size={14} />
            接続デモ
          </span>
          <div className="lc1-segment">
            {sources.map((source) => (
              <button
                key={source.id}
                aria-pressed={source.id === availability}
                title={AVAILABILITY_META[source.id].detail}
                onClick={() => setAvailability(source.id)}
              >
                {source.label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <main className="lc1-workspace">
        <section className="lc1-canvas" aria-label="レビューキャンバス">
          <div className="lc1-canvas-head">
            <div className="lc1-screen">
              <Monitor size={18} />
            </div>
            <h1>チェックアウト画面</h1>
            <span className="lc1-view-size">
              {LAYOUT_VIEWPORT.width} × {LAYOUT_VIEWPORT.height}
            </span>
          </div>
          <ReviewCanvas
            key={`${availability}-${active}`}
            inspect={active}
            measured={measured}
            notes={notes}
            onMeasure={measure}
            onNote={openNote}
          />
          <div className="lc1-tools">
            <div className="lc1-dock" role="group" aria-label="キャンバスツール">
              <button className="lc1-tool" aria-pressed={!active} onClick={() => setInspect(false)}>
                <MousePointer2 size={16} />
                選択
              </button>
              <button
                className="lc1-tool"
                aria-pressed={active}
                disabled={!meta.canInspect}
                aria-keyshortcuts="I"
                onClick={() => setInspect((value) => !value)}
              >
                <SquareMousePointer size={16} />
                要素を調べる<kbd>I</kbd>
              </button>
              <span role="status" className="lc1-status" data-tone={meta.tone} title={meta.detail}>
                <i />
                {meta.canInspect ? "解析可能" : "DOM 未接続"}
              </span>
              {!meta.canInspect && (
                <button
                  className="lc1-reconnect"
                  onClick={() => {
                    setAvailability("snapshot");
                    setInspect(true);
                  }}
                >
                  <Image size={14} />
                  静止画＋DOM 解析に切替
                </button>
              )}
            </div>
          </div>
        </section>
        <aside className="lc1-inspector" aria-label="インスペクター">
          <h2>
            <PanelRight size={16} />
            インスペクター
          </h2>
          <div className="lc1-tabs" role="tablist" aria-label="レビュー内容">
            {(["notes", "diagnostics"] as const).map((key) => (
              <button
                key={key}
                id={`${id}-${key}-tab`}
                role="tab"
                aria-controls={`${id}-${key}`}
                aria-selected={tab === key}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={(event) => {
                  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? "notes"
                      : event.key === "End"
                        ? "diagnostics"
                        : key === "notes"
                          ? "diagnostics"
                          : "notes";
                  setTab(next);
                  document.getElementById(`${id}-${next}-tab`)?.focus();
                }}
              >
                {key === "notes" ? <MessageSquare size={15} /> : <Activity size={16} />}
                {key === "notes" ? "注釈" : "診断"}
                <span>{key === "notes" ? notes.length : MOCK_LAYOUT_DIAGS.length}</span>
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${id}-notes`}
            aria-labelledby={`${id}-notes-tab`}
            className="lc1-pane"
            hidden={tab !== "notes"}
          >
            <div className="lc1-list" aria-label="注釈一覧">
              {notes.map((note) => {
                const linked = elementById(note.elementId);
                return (
                  <article className="lc1-note" key={note.id} tabIndex={-1} id={`${id}-${note.id}`}>
                    <div className="lc1-note-head">
                      <span className="lc1-num" style={{ background: note.color }}>
                        {note.num}
                      </span>
                      <strong>{linked?.label ?? "画面全体"}</strong>
                      {linked && (
                        <button
                          title="添付した要素を調べる"
                          aria-label={`${linked.label}の計測値を表示`}
                          disabled={!meta.canInspect}
                          onClick={() => measure(linked)}
                        >
                          <Crosshair size={15} />
                        </button>
                      )}
                    </div>
                    <p>{note.body}</p>
                  </article>
                );
              })}
            </div>
            <form
              className="lc1-composer"
              onSubmit={(e) => {
                e.preventDefault();
                addNote();
              }}
            >
              <textarea
                aria-label="新しい注釈"
                placeholder="注釈を書く…"
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="lc1-compose-foot">
                {attachment ? (
                  <button
                    type="button"
                    className="lc1-attachment"
                    title={`${attachment.selector} の添付を解除`}
                    onClick={() => setAttachment(null)}
                  >
                    <Paperclip size={12} />
                    {attachment.label}
                    <X size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="lc1-attach"
                    disabled={!measured}
                    onClick={() => setAttachment(measured)}
                  >
                    <Paperclip size={14} />
                    要素を添付
                  </button>
                )}
                <button className="lc1-add" disabled={!draft.trim()}>
                  <Plus size={13} />
                  追加
                </button>
              </div>
            </form>
          </div>
          <div
            role="tabpanel"
            id={`${id}-diagnostics`}
            aria-labelledby={`${id}-diagnostics-tab`}
            className="lc1-pane"
            hidden={tab !== "diagnostics"}
          >
            <div className="lc1-list lc1-diags" aria-label="診断一覧">
              {MOCK_LAYOUT_DIAGS.map((diag) => {
                const linked = elementById(diag.elementId);
                return (
                  <div key={diag.id} className="lc1-diag">
                    <input
                      type="checkbox"
                      aria-label={`${diag.title}を選択`}
                      checked={checked.includes(diag.id)}
                      onChange={(e) =>
                        setChecked(
                          e.target.checked
                            ? [...checked, diag.id]
                            : checked.filter((i) => i !== diag.id),
                        )
                      }
                    />
                    <div>
                      <span className="lc1-kind" data-severity={diag.severity}>
                        <TriangleAlert size={11} />
                        {diag.severity === "error" ? "エラー" : "警告"}
                        <em> / {diag.kind}</em>
                      </span>
                      <strong>{diag.title}</strong>
                      <p>{diag.message}</p>
                    </div>
                    {linked && (
                      <button
                        className="lc1-locate"
                        disabled={!meta.canInspect}
                        aria-label={`${diag.title}の要素を調べる`}
                        title={linked.selector}
                        onClick={() => measure(linked)}
                      >
                        <Crosshair size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="lc1-export">
              <label>
                <input
                  type="checkbox"
                  checked={withLayout && !!measured}
                  disabled={!measured}
                  onChange={(e) => setWithLayout(e.target.checked)}
                />
                計測中の CSS を含める
              </label>
              <button
                className="lc1-copy"
                onClick={() => void copyPrompt()}
                disabled={!selected.length}
              >
                {copyResult?.ok && copyResult.text === prompt ? (
                  <>
                    <Check size={15} />
                    コピーしました
                  </>
                ) : (
                  <>
                    <Copy size={15} />
                    プロンプトをコピー
                  </>
                )}
                <span>{selected.length} 件</span>
              </button>
              {copyResult?.ok === false && copyResult.text === prompt && (
                <label className="lc1-manual">
                  テキストを選択してコピー
                  <textarea readOnly value={prompt} onFocus={(e) => e.target.select()} />
                </label>
              )}
            </div>
          </div>
          <LayoutSlot element={measured} open={open} onToggle={() => setOpen((value) => !value)} />
        </aside>
      </main>
    </div>
  );
}

const styles = `
.lc1-root {
  --lc1-ink: #292734; --lc1-muted: #686975; --lc1-line: #e4e4eb;
  --lc1-purple: #7652df; --lc1-teal: #137d9d;
  --lc1-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  width: 100%; height: 100vh; overflow: hidden; display: flex; flex-direction: column;
  color: var(--lc1-ink); background: #f5f6f8;
  font: 13px/1.5 Inter, "Noto Sans CJK JP", "Hiragino Sans", Meiryo, system-ui, sans-serif;
}
.lc1-root *, .lc1-root *::before, .lc1-root *::after { box-sizing: border-box; }
.lc1-root :is(h1,h2,p,dl,dd) { margin: 0; }
.lc1-root [hidden] { display: none; }
.lc1-root button, .lc1-root textarea, .lc1-root input { font: inherit; color: inherit; }
.lc1-root button { border: 0; background: transparent; cursor: pointer; }
.lc1-root button:disabled { cursor: default; opacity: .48; }
.lc1-root :is(button,input,textarea,article):focus-visible { outline: 2px solid #8a70de; outline-offset: 2px; }
.lc1-root svg { flex: 0 0 auto; stroke-width: 1.8; }
.lc1-root code, .lc1-root kbd { font-family: var(--lc1-mono); }
.lc1-header {
  display: flex; align-items: center; gap: 16px; min-height: 59px; padding: 0 23px;
  border-bottom: 1px solid var(--lc1-line); background: white; z-index: 1;
}
.lc1-brand { display: flex; align-items: center; gap: 9px; font: 730 22px/1 system-ui,sans-serif; letter-spacing: -1.1px; }
.lc1-brand > span { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; color: white; background: var(--lc1-purple); }
.lc1-slash { color: #bdbcc7; font-size: 20px; font-weight: 300; }
.lc1-project { color: #54525f; font-weight: 600; }
.lc1-demo, .lc1-demo-title, .lc1-segment { display: flex; align-items: center; }
.lc1-demo { margin-left: auto; gap: 12px; }
.lc1-demo-title { gap: 7px; color: var(--lc1-muted); font-size: 12px; }
.lc1-segment { gap: 2px; padding: 3px; border: 1px solid #e6e5ec; background: #f5f5f8; border-radius: 8px; }
.lc1-segment button { border: 1px solid transparent; border-radius: 5px; padding: 3px 11px; min-height: 26px; color: #64626e; font-size: 11px; }
.lc1-segment button:hover { color: var(--lc1-purple); }
.lc1-segment button[aria-pressed=true] { color: #6245bb; border-color: #dfd9ed; background: white; box-shadow: 0 1px 3px #30294214; font-weight: 650; }
.lc1-workspace { display: grid; grid-template-columns: minmax(0,1fr) clamp(314px,29.5%,382px); flex: 1; min-height: 0; }
.lc1-canvas {
  display: grid; grid-template-rows: auto minmax(0,1fr) auto; min-width: 0; min-height: 0;
  padding: 0 26px; background-color: #f5f6f8; background-image: radial-gradient(#dcdde5 .8px, transparent .9px); background-size: 14px 14px;
}
.lc1-canvas-head { display: flex; align-items: center; gap: 10px; padding: 23px 0 14px; }
.lc1-screen { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: #eae6f8; color: #674bbb; }
.lc1-canvas h1 { font-size: 19px; line-height: 1.3; font-weight: 700; letter-spacing: -.6px; }
.lc1-view-size { margin-left: auto; font: 11px var(--lc1-mono); color: var(--lc1-muted); }
.lc1-viewport { display: grid; place-items: center; min-height: 0; min-width: 0; }
.lc1-browser { overflow: hidden; border: 1px solid #d9d9e3; border-radius: 11px; background: white; box-shadow: 0 10px 26px -13px #24213b36, 0 2px 4px #24213b08; }
.lc1-chrome { display: flex; align-items: center; gap: 13px; padding: 0 13px; height: 30px; background: #fafafd; border-bottom: 1px solid var(--lc1-line); }
.lc1-lights { display: flex; gap: 4px; }
.lc1-lights i { width: 6px; height: 6px; border-radius: 50%; background: #cccad5; }
.lc1-address { border-left: 1px solid #dcdbe4; padding-left: 12px; color: #807d8d; font: 10px var(--lc1-mono); }
.lc1-address span { color: #53515e; margin-right: 2px; }
.lc1-scene { transform-origin: top left; }
.lc1-scene > div { border: none !important; }
/* Place the shared fixture's visible controls at its DOM-map coordinates before scaling. */
.lc1-scene > div > div:is(:nth-child(3),:nth-child(4)) { top: 130px !important; height: 300px !important; }
.lc1-scene > div > div:nth-child(3) { left: 26px !important; padding: 10px 12px !important; }
.lc1-scene > div > div:nth-child(3) > div:nth-child(2) { left: 11px !important; top: 31px !important; width: 88px !important; height: 88px !important; }
.lc1-scene > div > div:nth-child(3) > div:nth-child(3) { margin: 13px 0 0 100px !important; }
.lc1-scene > div > div:nth-child(3) > div:nth-child(3) > div:nth-child(3) > div {
  position: absolute; left: 247px; top: 79px; width: 78px; height: 30px; justify-content: center; align-items: center;
}
.lc1-scene > div > div:nth-child(4) { left: 418px !important; padding: 23px !important; }
.lc1-scene > div > div:nth-child(4) > div:is(:nth-child(2),:nth-child(3),:nth-child(4)) { position: absolute; margin: 0 !important; }
.lc1-scene > div > div:nth-child(4) > div:nth-child(2) { left: 23px; top: 61px; width: 256px; height: 64px; gap: 2px !important; line-height: 1.15; }
.lc1-scene > div > div:nth-child(4) > div:nth-child(3) { left: 25px; top: 147px; width: 252px; height: 44px !important; }
.lc1-scene > div > div:nth-child(4) > div:nth-child(4) { top: 201px; left: 0; width: 100%; }
.lc1-frame { position: absolute; border: 2px solid var(--lc1-teal); border-radius: 3px; background: #137d9d0a; z-index: 4; pointer-events: none; }
.lc1-frame[data-hover] { border-style: dashed; }
.lc1-frame-label {
  position: absolute; left: -2px; bottom: calc(100% + 3px); white-space: nowrap;
  background: var(--lc1-teal); color: white; padding: 4px 7px; border-radius: 4px 4px 4px 0;
  font: 600 11px/1 var(--lc1-mono); box-shadow: 0 1px 3px #0d435021;
}
.lc1-root .lc1-pin { position: absolute; z-index: 5; display: grid; place-items: center; padding: 0; width: 22px; height: 22px;
  border: 2px solid white; border-radius: 8px 8px 8px 2px; color: white; box-shadow: 0 1px 4px #31244e30; font: 700 11px var(--lc1-mono); }
.lc1-tools { display: flex; justify-content: center; padding: 18px 0 21px; }
.lc1-dock { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 3px; padding: 6px; border: 1px solid #dcdbe6;
  border-radius: 13px; background: white; box-shadow: 0 6px 15px -6px #2a204d2b, 0 1px 3px #2723310d; }
.lc1-tool, .lc1-reconnect { display: inline-flex; gap: 7px; align-items: center; min-height: 34px; padding: 0 10px; border-radius: 7px; white-space: nowrap; }
.lc1-root .lc1-tool { font-size: 12px; font-weight: 600; }
.lc1-tool:hover:not(:disabled), .lc1-attach:hover:not(:disabled), .lc1-locate:hover:not(:disabled) { background: #f2effb; }
.lc1-root .lc1-tool[aria-pressed=true], .lc1-root .lc1-copy { color: white; background: var(--lc1-purple); }
.lc1-tool kbd { display: grid; place-items: center; min-width: 17px; height: 18px; border: 1px solid #d9d6e2; border-radius: 4px; background: transparent; padding: 0; font: 11px/1 var(--lc1-mono); }
.lc1-tool[aria-pressed=true] kbd { border-color: #ffffff69; background: #ffffff18; }
.lc1-status { display: inline-flex; align-items: center; gap: 7px; padding: 2px 10px 2px 14px; margin-left: 6px; border-left: 1px solid var(--lc1-line); color: #306c58; white-space: nowrap; font-size: 11px; font-weight: 650; }
.lc1-status i { width: 7px; height: 7px; border-radius: 50%; background: #298865; box-shadow: 0 0 0 3px #e8f5ef; }
.lc1-status[data-tone=warn] { color: #936018; }
.lc1-status[data-tone=warn] i { background: #be8120; box-shadow: 0 0 0 3px #fbf2dc; }
.lc1-root .lc1-reconnect { background: #f1edfc; color: #6541c4; font-size: 11px; font-weight: 650; }
.lc1-inspector { min-height: 0; display: flex; flex-direction: column; border-left: 1px solid var(--lc1-line); background: white; }
.lc1-inspector h2 { display: flex; align-items: center; gap: 9px; padding: 19px 19px 13px; font-size: 14px; }
.lc1-inspector h2 svg { color: #777481; }
.lc1-tabs { display: flex; border-bottom: 1px solid var(--lc1-line); padding: 0 16px; gap: 9px; }
.lc1-tabs button { display: flex; flex: 1; align-items: center; justify-content: center; gap: 7px; margin-bottom: -1px; padding: 9px 4px 10px; border-bottom: 2px solid transparent; color: #74717f; font-weight: 650; }
.lc1-tabs span { font: 600 10px/16px var(--lc1-mono); min-width: 19px; border-radius: 5px; color: #676573; background: #f0eff3; }
.lc1-tabs [aria-selected=true] { border-color: var(--lc1-purple); color: #6643c4; }
.lc1-tabs [aria-selected=true] span { background: #eee8fc; color: #6845c4; }
.lc1-pane { min-height: 0; flex: 1; display: flex; flex-direction: column; }
.lc1-list { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; padding: 14px 16px 4px; scrollbar-width: thin; }
.lc1-note { border: 1px solid var(--lc1-line); border-radius: 9px; padding: 10px 12px; margin-bottom: 8px; }
.lc1-note:focus { border-color: #bca9ec; }
.lc1-note-head { display: flex; align-items: center; gap: 8px; }
.lc1-num { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 7px 7px 7px 2px; color: white; font: 650 11px var(--lc1-mono); }
.lc1-note-head strong { font-size: 12px; }
.lc1-note-head button, .lc1-locate { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 5px; color: #777381; }
.lc1-note-head button { margin-left: auto; }
.lc1-note-head button:hover:not(:disabled) { background: #eaf3f6; color: var(--lc1-teal); }
.lc1-note p { margin-top: 5px; color: #4c4957; font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; white-space: pre-wrap; }
.lc1-composer { margin: 8px 16px 16px; border: 1px solid #d9d7e2; border-radius: 9px; padding: 9px; }
.lc1-composer:focus-within { border-color: #a38ace; }
.lc1-composer textarea { display: block; width: 100%; resize: none; border: none; background: transparent; padding: 2px 2px 6px; line-height: 1.45; font-size: 12px; }
.lc1-composer textarea:focus-visible { outline: none; }
.lc1-compose-foot, .lc1-attach, .lc1-attachment, .lc1-add { display: flex; align-items: center; gap: 5px; }
.lc1-compose-foot { justify-content: space-between; }
.lc1-compose-foot button { padding: 4px 7px; border-radius: 5px; font-size: 11px; }
.lc1-root .lc1-attach { color: #665a7f; }
.lc1-root .lc1-attachment { color: var(--lc1-teal); background: #eaf3f6; }
.lc1-root .lc1-add { background: #6b4bc9; color: white; }
.lc1-diags { padding-top: 2px; }
.lc1-diag { display: grid; grid-template-columns: auto 1fr auto; align-items: start; gap: 8px; padding: 11px 0; border-bottom: 1px solid var(--lc1-line); }
.lc1-root input[type=checkbox] { accent-color: var(--lc1-purple); width: 14px; height: 14px; margin: 2px 0 0; }
.lc1-kind { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 650; color: #aa4559; }
.lc1-kind[data-severity=warning] { color: #916511; }
.lc1-kind em { color: #6e6a78; font: 10px var(--lc1-mono); }
.lc1-diag strong { display: block; margin: 2px 0; font-size: 12px; overflow-wrap: anywhere; }
.lc1-diag p, .lc1-export label { font-size: 11px; color: var(--lc1-muted); }
.lc1-export { padding: 9px 16px 14px; border-top: 1px solid var(--lc1-line); }
.lc1-export label { display: flex; align-items: center; gap: 7px; }
.lc1-root .lc1-copy { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 8px; padding: 8px; border-radius: 7px; font-size: 12px; font-weight: 650; }
.lc1-copy span { border-left: 1px solid #ffffff60; padding-left: 8px; font-size: 11px; }
.lc1-export .lc1-manual { display: grid; margin-top: 5px; gap: 2px; }
.lc1-manual textarea { resize: vertical; min-height: 40px; width: 100%; }
.lc1-clipboard { position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none; }
.lc1-slot { flex: 0 1 auto; min-height: 0; max-height: 60%; overflow: auto; scrollbar-width: thin; border-top: 1px solid #d5dfe3; padding: 0 16px 15px; background: #f7f9fa; }
.lc1-slot:has([aria-expanded=false]) { padding-bottom: 0; }
.lc1-slot-toggle { width: 100%; display: flex; align-items: center; gap: 8px; padding: 12px 0; text-align: left; }
.lc1-slot-icon { display: grid; place-items: center; width: 25px; height: 25px; background: #dfedf1; color: var(--lc1-teal); border-radius: 7px; }
.lc1-slot-toggle code { margin-left: auto; font-size: 11px; color: #45636c; }
.lc1-chevron { margin-left: auto; color: #6d7480; }
.lc1-slot-toggle[aria-expanded=false] .lc1-chevron { transform: rotate(-90deg); margin-left: 0; }
.lc1-slot-toggle[aria-expanded=false] strong { margin-right: auto; }
.lc1-measure { border: 1px solid #d8e2e6; border-radius: 9px; overflow: hidden; background: white; }
.lc1-selector { display: flex; align-items: center; gap: 7px; color: #26677a; padding: 10px 12px 0; font-size: 12px; font-weight: 650; }
.lc1-dimensions { display: grid; grid-template-columns: 1.35fr 1fr; align-items: center; margin: 9px 12px 0; padding-bottom: 10px; border-bottom: 1px solid #e2e8ea; }
.lc1-dimensions > div + div { border-left: 1px solid #e2e8ea; padding-left: 16px; }
.lc1-dimensions small, .lc1-properties dt { display: block; font-size: 10px; color: #66707a; }
.lc1-dimensions strong { font: 650 22px/1.4 var(--lc1-mono); letter-spacing: -1px; white-space: nowrap; }
.lc1-dimensions i, .lc1-dimensions em { color: #77848b; font-size: 13px; font-style: normal; font-weight: 450; }
.lc1-dimensions em { font-size: 11px; }
.lc1-dimensions code { font-size: 14px; }
.lc1-properties { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 13px; padding: 10px 12px; }
.lc1-properties > div { min-width: 0; }
.lc1-properties dd { display: flex; align-items: center; gap: 5px; font: 12px/1.5 var(--lc1-mono); }
.lc1-swatch { border: 1px solid #0002; width: 11px; height: 11px; border-radius: 3px; flex-shrink: 0; }
.lc1-color-value { overflow-wrap: anywhere; }
.lc1-source { display: flex; align-items: center; gap: 6px; background: #f5f8f9; padding: 7px 12px; color: #67727c; border-top: 1px solid #e2e8ea; font: 10px var(--lc1-mono); }
.lc1-empty { display: flex; gap: 8px; color: #66626d; font-size: 12px; }
@media (max-width: 820px) {
  .lc1-header { padding: 0 14px; gap: 10px; }
  .lc1-canvas { padding: 0 12px; }
  .lc1-demo { gap: 6px; }
  .lc1-segment button { padding: 3px 6px; }
}
@media (max-height: 660px) {
  .lc1-canvas-head { padding: 13px 0 8px; }
  .lc1-tools { padding: 10px 0 12px; }
  .lc1-slot { max-height: 48%; }
}
`;
