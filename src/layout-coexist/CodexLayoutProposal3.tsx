import { useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Code2,
  Copy,
  CornerDownRight,
  Folder,
  Link2,
  LockKeyhole,
  MessageSquare,
  Monitor,
  MousePointer2,
  Pencil,
  Scan,
  ScanLine,
  ScanSearch,
  Unplug,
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
  id: "codex-3",
  name: "Codex 案3 · 選択に連動する要素バー",
  summary: "注釈・診断・画面要素のどこを選んでも、プレビュー直下に対象の寸法とスタイルが揃います。",
} as const;

const modes: DomInspectAvailability[] = ["same-origin", "bridge", "snapshot", "unavailable"];
const diagCode = (id: string) => id.replace("diag-", "d");
const kindNames = { a11y: "アクセシビリティ", console: "コンソール", network: "ネットワーク" };

function ElementOutline({
  element,
  hover = false,
}: {
  element: MockElementMeasure;
  hover?: boolean;
}) {
  const { rect, tag } = element;
  return (
    <div
      className="lc3-outline"
      data-hover={hover}
      aria-hidden="true"
      style={{
        left: `${(rect.x / LAYOUT_VIEWPORT.width) * 100}%`,
        top: `${(rect.y / LAYOUT_VIEWPORT.height) * 100}%`,
        width: `${(rect.width / LAYOUT_VIEWPORT.width) * 100}%`,
        height: `${(rect.height / LAYOUT_VIEWPORT.height) * 100}%`,
      }}
    >
      <span>
        {tag} · {rect.width} × {rect.height}
      </span>
    </div>
  );
}

function Preview({
  element,
  mode,
  onPick,
}: {
  element: MockElementMeasure | null;
  mode: DomInspectAvailability;
  onPick: (element: MockElementMeasure) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [hovered, setHovered] = useState<MockElementMeasure | null>(null);
  const available = AVAILABILITY_META[mode].canInspect;
  const { width, height } = LAYOUT_VIEWPORT;
  const chromeHeight = 32;

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setScale(
        Math.max(
          0,
          Math.min(1, contentRect.width / width, contentRect.height / (height + chromeHeight)),
        ),
      );
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [height, width]);

  return (
    <>
      <div className="lc3-preview-head">
        <h1>
          <Monitor size={17} />
          画面プレビュー
        </h1>
        <span>
          <MousePointer2 size={13} />
          {available
            ? `クリックで要素を選択（${MOCK_ELEMENTS.length}件）`
            : "静止画＋DOM で要素を選択"}
        </span>
      </div>
      <div ref={stage} className="lc3-stage">
        <div
          className="lc3-window"
          style={{ width: width * scale, height: (height + chromeHeight) * scale }}
        >
          <div className="lc3-window-inner" style={{ width, transform: `scale(${scale})` }}>
            <div className="lc3-chrome" style={{ height: chromeHeight }}>
              <span className="lc3-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="lc3-url">
                <LockKeyhole size={11} /> nordic-desk.store<b>/checkout</b>
              </span>
              <span>
                {width} × {height}
              </span>
            </div>
            <div className="lc3-scene">
              <MockLayoutScene
                inspectActive={available}
                canInspect={available}
                onPickElement={onPick}
                onHoverElement={setHovered}
              >
                {element && <ElementOutline element={element} />}
                {available && hovered && hovered.id !== element?.id && (
                  <ElementOutline element={hovered} hover />
                )}
              </MockLayoutScene>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Swatch({ value }: { value: string }) {
  return (
    <span className="lc3-color" title={value}>
      <i style={{ background: value }} />
      {value.startsWith("#") ? value : "グラデーション"}
    </span>
  );
}

function ContextStrip({
  element,
  mode,
  changeMode,
}: {
  element: MockElementMeasure | null;
  mode: DomInspectAvailability;
  changeMode: (value: DomInspectAvailability) => void;
}) {
  const meta = AVAILABILITY_META[mode];
  const details = useRef<HTMLDetailsElement>(null);
  const detailId = useId();

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (
        details.current?.open &&
        event.target instanceof Node &&
        !details.current.contains(event.target)
      ) {
        details.current.open = false;
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && details.current?.open) {
        details.current.open = false;
        details.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  return (
    <section className="lc3-strip" aria-label="要素コンテキスト" data-offline={!meta.canInspect}>
      <div className="lc3-strip-head">
        <span className="lc3-element-icon">
          {meta.canInspect ? <ScanSearch size={21} /> : <Unplug size={20} />}
        </span>
        <div className="lc3-element-title">
          <h2>要素コンテキスト</h2>
          {element ? (
            <code>{element.selector}</code>
          ) : (
            <strong>
              {meta.canInspect ? "対応する画面要素なし" : "別オリジンの DOM に未接続"}
            </strong>
          )}
        </div>
        <label className="lc3-status" title={meta.detail}>
          <i aria-hidden="true" />
          <select
            aria-label="DOM 解析の接続状態"
            value={mode}
            onChange={(e) => changeMode(e.currentTarget.value as DomInspectAvailability)}
          >
            {modes.map((value) => (
              <option key={value} value={value}>
                {AVAILABILITY_META[value].canInspect
                  ? `解析可 · ${AVAILABILITY_META[value].short}`
                  : AVAILABILITY_META[value].short}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
        {element && (
          <details className="lc3-disclosure" ref={details}>
            <summary aria-controls={detailId}>
              詳細 <ChevronUp size={14} />
            </summary>
            <section id={detailId} className="lc3-pop" aria-label="レイアウト詳細">
              <header>
                <Braces size={16} />
                <h3>レイアウト詳細</h3>
              </header>
              <div className="lc3-pop-target">
                <span>{element.label}</span>
                <code>{element.selector}</code>
              </div>
              <dl>
                {Object.entries({
                  size: `${element.rect.width} × ${element.rect.height} px`,
                  display: element.display,
                  layout: element.layout,
                  gap: element.gap,
                  padding: element.padding,
                  margin: element.margin,
                  font: element.font,
                  color: element.color,
                  background: element.background,
                  "border-radius": element.borderRadius,
                }).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <footer>
                <Code2 size={14} />
                {element.source}
              </footer>
            </section>
          </details>
        )}
      </div>
      {element ? (
        <dl className="lc3-metrics">
          <div>
            <dt>サイズ</dt>
            <dd>
              {element.rect.width} × {element.rect.height}
            </dd>
          </div>
          <div>
            <dt>padding</dt>
            <dd>{element.padding}</dd>
          </div>
          <div>
            <dt>font</dt>
            <dd>{element.font}</dd>
          </div>
          <div>
            <dt>color</dt>
            <dd>
              <Swatch value={element.color} />
            </dd>
          </div>
          <div>
            <dt>background</dt>
            <dd>
              <Swatch value={element.background} />
            </dd>
          </div>
        </dl>
      ) : (
        <div className="lc3-empty">
          {meta.canInspect ? (
            "この診断はネットワークに関するものです。プレビューから別の要素を選択できます。"
          ) : (
            <>
              <span>静止画と DOM マップを使って解析できます。</span>
              <button onClick={() => changeMode("snapshot")}>
                <ScanLine size={14} />
                静止画＋DOM 解析に切替
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export default function CodexLayoutProposal3() {
  const [mode, setMode] = useState<DomInspectAvailability>("same-origin");
  const [selectedId, setSelectedId] = useState(MOCK_LAYOUT_NOTES[0].id);
  const [notes, setNotes] = useState(MOCK_LAYOUT_NOTES);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const manualCopy = useRef<HTMLDialogElement>(null);
  const note = notes.find((item) => item.id === selectedId);
  const diag = MOCK_LAYOUT_DIAGS.find((item) => item.id === selectedId);
  const target = elementById(note?.elementId ?? diag?.elementId ?? selectedId);
  const element = AVAILABILITY_META[mode].canInspect ? target : null;
  const linkedNote = notes.find((item) => item.elementId === target?.id);
  const linkedDiag = diag ?? MOCK_LAYOUT_DIAGS.find((item) => item.id === target?.linkedDiagId);
  const prompt = [
    buildCoexistPrompt(linkedDiag ? [linkedDiag] : [], element, !!element),
    ...(linkedNote ? ["", `## 注釈 #${linkedNote.num}`, linkedNote.body] : []),
  ].join("\n");

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function select(id: string) {
    setSelectedId(id);
    setEditing(false);
    setCopied(false);
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      manualCopy.current?.showModal();
      manualCopy.current?.querySelector("textarea")?.select();
      if (document.execCommand("copy")) {
        manualCopy.current?.close();
        setCopied(true);
      }
    }
  }

  return (
    <main className="lc3-root">
      <style>{styles}</style>
      <header className="lc3-top">
        <div className="lc3-brand">
          <span>
            <Scan size={23} />
            <i />
          </span>
          Scope
        </div>
        <span className="lc3-top-rule" />
        <div className="lc3-crumb">
          <Folder size={15} />
          <span>Nordic Desk Store</span>
          <ChevronRight size={13} />
          <b>チェックアウト</b>
        </div>
        <button
          className="lc3-copy"
          onClick={copyPrompt}
          title="選択に関連する注釈・診断と取得できたレイアウトをコピー"
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          <span aria-live="polite">{copied ? "コピーしました" : "プロンプトをコピー"}</span>
        </button>
      </header>
      <div className="lc3-workspace">
        <section className="lc3-preview" aria-label="チェックアウトのプレビュー">
          <Preview element={element} mode={mode} onPick={(item) => select(item.id)} />
          <ContextStrip
            element={element}
            mode={mode}
            changeMode={(value) => {
              setMode(value);
              setCopied(false);
            }}
          />
        </section>
        <aside className="lc3-inspector" aria-label="レビューインスペクター">
          <div className="lc3-inspector-head">
            <h2>インスペクター</h2>
            <Link2 size={16} />
            選択に連動
          </div>
          <div className="lc3-list">
            <section aria-label="注釈一覧">
              <h3 className="lc3-group">
                <MessageSquare size={15} />
                注釈 <span>{notes.length}</span>
              </h3>
              {notes.map((item) => (
                <div
                  className="lc3-note"
                  key={item.id}
                  data-selected={selectedId === item.id}
                  data-linked={linkedNote?.id === item.id}
                >
                  <button
                    className="lc3-note-select"
                    aria-pressed={selectedId === item.id}
                    onClick={() => select(item.id)}
                  >
                    <span className="lc3-note-line">
                      <b style={{ color: item.color }}>#{item.num}</b>
                      <span>{elementById(item.elementId)?.label}</span>
                    </span>
                    {!(editing && note?.id === item.id) && (
                      <span className="lc3-note-body">{item.body || "（空の注釈）"}</span>
                    )}
                  </button>
                  {editing && note?.id === item.id ? (
                    <div className="lc3-edit">
                      <textarea
                        autoFocus
                        aria-label={`注釈 #${item.num} の本文`}
                        value={item.body}
                        onChange={(e) => {
                          const body = e.currentTarget.value;
                          setNotes((current) =>
                            current.map((n) => (n.id === item.id ? { ...n, body } : n)),
                          );
                          setCopied(false);
                        }}
                      />
                      <button onClick={() => setEditing(false)}>
                        <Check size={12} />
                        完了
                      </button>
                    </div>
                  ) : (
                    <button
                      className="lc3-pencil"
                      aria-label={`注釈 #${item.num} を編集`}
                      onClick={() => {
                        select(item.id);
                        setEditing(true);
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                  )}
                </div>
              ))}
            </section>
            <section aria-label="自動診断一覧">
              <h3 className="lc3-group">
                <Activity size={16} />
                自動診断 <span>{MOCK_LAYOUT_DIAGS.length}</span>
              </h3>
              {MOCK_LAYOUT_DIAGS.map((item) => (
                <button
                  key={item.id}
                  className="lc3-diag"
                  data-selected={selectedId === item.id}
                  data-linked={linkedDiag?.id === item.id}
                  aria-pressed={selectedId === item.id}
                  title={item.message}
                  onClick={() => select(item.id)}
                >
                  <span className="lc3-severity" data-error={item.severity === "error"}>
                    <CircleAlert size={14} />
                    <span className="lc3-sr">{item.severity === "error" ? "エラー" : "警告"}</span>
                  </span>
                  <span className="lc3-diag-text">
                    <span className="lc3-diag-meta">
                      <b>{diagCode(item.id)}</b>
                      {kindNames[item.kind]}
                      {linkedDiag?.id === item.id && target && <Link2 size={12} />}
                    </span>
                    <strong>{item.title}</strong>
                    {selectedId === item.id && (
                      <span className="lc3-diag-message">{item.message}</span>
                    )}
                  </span>
                </button>
              ))}
            </section>
          </div>
          <section className="lc3-relations" aria-label="選択中のつながり">
            <h3>
              <Link2 size={14} />
              選択中のつながり
            </h3>
            <div className="lc3-path">
              {linkedNote && (
                <button onClick={() => select(linkedNote.id)}>
                  <MessageSquare size={12} />
                  注釈 #{linkedNote.num}
                </button>
              )}
              {linkedNote && linkedDiag && <ArrowLeftRight size={13} />}
              {linkedDiag && (
                <button onClick={() => select(linkedDiag.id)}>
                  <Activity size={12} />
                  診断 {diagCode(linkedDiag.id)}
                </button>
              )}
            </div>
            <div className="lc3-relation-target">
              <CornerDownRight size={13} />
              {target ? <code>{target.selector}</code> : "画面要素なし"}
            </div>
          </section>
        </aside>
      </div>
      <dialog ref={manualCopy} className="lc3-manual" aria-label="プロンプトの手動コピー">
        <header>
          <b>プロンプトを選択してコピー</b>
          <button aria-label="閉じる" onClick={() => manualCopy.current?.close()}>
            <X size={16} />
          </button>
        </header>
        <textarea aria-label="コピー用プロンプト" readOnly value={prompt} />
      </dialog>
    </main>
  );
}

const styles = `
.lc3-root {
  --violet: #7652df;
  --ink: #282635;
  --muted: #696779;
  --line: #e3e2e9;
  --teal: #137d9d;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: #f5f6f8;
  color: var(--ink);
  font:
    13px/1.45 Inter,
    "Noto Sans CJK JP",
    Meiryo,
    system-ui,
    sans-serif;
  color-scheme: light;
}
.lc3-root * {
  box-sizing: border-box;
}
.lc3-root :is(h1, h2, h3, p, dl, dd) {
  margin: 0;
}
.lc3-root button,
.lc3-root summary,
.lc3-root select {
  font: inherit;
  cursor: pointer;
  color: inherit;
}
.lc3-root button {
  border: 0;
  background: transparent;
}
.lc3-root :is(button, summary, select, textarea):focus-visible {
  outline: 2px solid var(--violet);
  outline-offset: 2px;
}
.lc3-root svg {
  flex-shrink: 0;
  stroke-width: 1.8;
}
.lc3-root code,
.lc3-metrics dd,
.lc3-pop dl,
.lc3-chrome,
.lc3-outline span {
  font-family:
    "IBM Plex Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
}
.lc3-top {
  height: 58px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 20px;
  background: white;
  border-bottom: 1px solid var(--line);
}
.lc3-brand,
.lc3-brand > span,
.lc3-crumb,
.lc3-copy,
.lc3-preview-head,
.lc3-preview-head h1,
.lc3-preview-head > span,
.lc3-inspector-head,
.lc3-group,
.lc3-strip-head,
.lc3-status,
.lc3-element-icon,
.lc3-disclosure summary,
.lc3-color,
.lc3-pop header,
.lc3-pop footer,
.lc3-relations h3,
.lc3-path,
.lc3-path button,
.lc3-relation-target,
.lc3-empty button,
.lc3-manual header,
.lc3-edit button {
  display: flex;
  align-items: center;
}
.lc3-brand {
  gap: 9px;
  font-size: 23px;
  font-weight: 750;
  letter-spacing: -1.4px;
}
.lc3-brand > span {
  position: relative;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--violet);
  color: #fff;
}
.lc3-brand i {
  position: absolute;
  width: 6px;
  height: 6px;
  background: white;
  border-radius: 2px;
}
.lc3-top-rule {
  width: 1px;
  height: 21px;
  background: var(--line);
}
.lc3-crumb {
  gap: 10px;
  font-size: 12px;
  color: var(--muted);
}
.lc3-crumb b {
  color: var(--ink);
}
.lc3-root .lc3-copy {
  margin-left: auto;
  gap: 8px;
  padding: 8px 14px;
  border: 1px solid #6946d1;
  border-radius: 7px;
  background: var(--violet);
  color: white;
  font-size: 12px;
  font-weight: 650;
  box-shadow: 0 1px 2px #39236a1a;
}
.lc3-root .lc3-copy:hover {
  background: #6944ce;
}
.lc3-workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(290px, 28%, 342px);
  gap: 14px;
  padding: 15px;
}
.lc3-preview,
.lc3-inspector {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid #dbdbe3;
  background: white;
  border-radius: 12px;
  box-shadow: 0 2px 5px #27203205;
  overflow: hidden;
}
.lc3-preview-head,
.lc3-inspector-head {
  min-height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
  flex: none;
  gap: 7px;
}
.lc3-preview-head h1,
.lc3-inspector-head h2 {
  gap: 8px;
  font-size: 14px;
  font-weight: 720;
  letter-spacing: 0.015em;
}
.lc3-preview-head h1 svg {
  color: #656472;
}
.lc3-preview-head > span,
.lc3-inspector-head {
  font-size: 11px;
  color: var(--muted);
}
.lc3-preview-head > span {
  gap: 4px;
  margin-left: auto;
}
.lc3-inspector-head h2 {
  margin-right: auto;
  color: var(--ink);
}
.lc3-inspector-head > svg {
  color: var(--violet);
}
.lc3-stage {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 12px 16px;
  background-color: #f0f1f5;
  background-image: radial-gradient(#d2d4de 0.8px, transparent 0.9px);
  background-size: 12px 12px;
}
.lc3-window {
  position: relative;
  border-radius: 8px;
  overflow: hidden;
  outline: 1px solid #d8d8e2;
  box-shadow:
    0 7px 20px #2a254013,
    0 1px 4px #2a254015;
  background: white;
}
.lc3-window-inner {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: top left;
}
.lc3-chrome {
  background: #393747;
  color: #d5d3e0;
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 0 13px;
  font-size: 10px;
}
.lc3-chrome > span:last-child {
  margin-left: auto;
  color: #c4c1d1;
}
.lc3-dots,
.lc3-url {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.lc3-dots i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #9996a8;
}
.lc3-dots i:nth-child(2) {
  opacity: 0.73;
}
.lc3-dots i:last-child {
  opacity: 0.5;
}
.lc3-url {
  gap: 0;
}
.lc3-url svg {
  margin-right: 6px;
}
.lc3-url b {
  font-weight: 550;
  color: white;
}
/* Register the visible checkout controls with the shared scene's logical hit rectangles. */
.lc3-scene {
  line-height: normal;
}
.lc3-scene > div > div:nth-child(3) > div:first-child {
  margin-left: 86px;
}
.lc3-scene > div > div:nth-child(3) > div:nth-child(2) {
  left: 5px !important;
  top: 10px !important;
  width: 88px !important;
  height: 88px !important;
}
.lc3-scene > div > div:nth-child(3) > div:nth-child(3) {
  margin-left: 86px !important;
}
.lc3-scene
  > div
  > div:nth-child(3)
  > div:nth-child(3)
  > div:nth-child(3)
  > div {
  position: absolute;
  left: 241px;
  top: 58px;
  width: 78px;
  height: 30px;
  justify-content: center;
}
.lc3-scene > div > div:nth-child(4) > div:nth-child(2),
.lc3-scene > div > div:nth-child(4) > div:nth-child(3) {
  position: absolute;
  left: 23px;
  top: 40px;
  width: 256px;
  height: 64px;
  margin: 0 !important;
}
.lc3-scene > div > div:nth-child(4) > div:nth-child(2) {
  gap: 3px !important;
  line-height: 1.1;
}
.lc3-scene > div > div:nth-child(4) > div:nth-child(2) > div:last-child {
  padding-top: 2px !important;
}
.lc3-scene > div > div:nth-child(4) > div:nth-child(3) {
  left: 25px;
  top: 126px;
  width: 252px;
  height: 44px !important;
}
.lc3-scene > div > div:nth-child(4) > div:nth-child(4) {
  position: absolute;
  top: 171px;
  left: 0;
  right: 0;
}
.lc3-outline {
  position: absolute;
  z-index: 4;
  pointer-events: none;
  outline: 2px solid var(--teal);
  border-radius: 4px;
  background: #137d9d08;
}
.lc3-outline span {
  position: absolute;
  left: -2px;
  bottom: calc(100% + 3px);
  padding: 3px 7px;
  border-radius: 4px 4px 4px 0;
  background: var(--teal);
  color: white;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 650;
  line-height: 15px;
}
.lc3-outline[data-hover="true"] {
  outline-style: dashed;
  background: transparent;
}
.lc3-strip {
  position: relative;
  z-index: 5;
  flex: none;
  border-top: 2px solid var(--teal);
  background: white;
}
.lc3-strip-head {
  gap: 10px;
  padding: 10px 14px;
}
.lc3-element-icon {
  justify-content: center;
  width: 35px;
  height: 35px;
  border: 1px solid #c8e3e9;
  border-radius: 8px;
  background: #eaf6f8;
  color: var(--teal);
}
.lc3-element-title {
  min-width: 0;
  margin-right: auto;
}
.lc3-element-title h2 {
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
}
.lc3-element-title code,
.lc3-element-title strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 650;
  font-size: 14px;
}
.lc3-status {
  position: relative;
  flex: none;
  gap: 6px;
  border: 1px solid #c7e2d7;
  border-radius: 20px;
  background: #edf8f3;
  color: #256e54;
}
.lc3-status i {
  position: absolute;
  pointer-events: none;
  left: 9px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #399472;
}
.lc3-status select {
  appearance: none;
  border: 0;
  background: transparent;
  border-radius: inherit;
  padding: 4px 23px 4px 21px;
  font-size: 11px;
  font-weight: 600;
}
.lc3-status svg {
  position: absolute;
  right: 7px;
  pointer-events: none;
}
.lc3-disclosure {
  margin: 0;
}
.lc3-disclosure summary {
  gap: 3px;
  padding: 4px 7px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 650;
  list-style: none;
}
.lc3-disclosure summary::-webkit-details-marker {
  display: none;
}
.lc3-disclosure summary:hover,
.lc3-disclosure[open] summary {
  background: #f1eff8;
}
.lc3-disclosure[open] summary svg {
  transform: rotate(180deg);
}
.lc3-metrics {
  display: grid;
  grid-template-columns: 0.9fr 1fr 1.25fr 1fr 1.08fr;
  border-top: 1px solid #e9e8ee;
  background: #fbfbfd;
  padding: 9px 3px 10px;
}
.lc3-metrics > div {
  min-width: 0;
  padding: 0 13px;
  border-left: 1px solid var(--line);
}
.lc3-metrics > div:first-child {
  border: 0;
}
.lc3-metrics dt {
  color: var(--muted);
  font-size: 10px;
  margin-bottom: 3px;
}
.lc3-metrics dd {
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.lc3-color {
  gap: 5px;
}
.lc3-color i {
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px #24203322;
}
.lc3-pop {
  position: absolute;
  right: 10px;
  bottom: calc(100% + 8px);
  width: min(370px, 95%);
  max-height: 65vh;
  overflow: auto;
  border: 1px solid #d5d8e0;
  border-radius: 10px;
  background: white;
  box-shadow: 0 10px 32px #2c29342b;
}
.lc3-pop header,
.lc3-pop footer {
  gap: 7px;
  padding: 9px 14px;
  background: #f6f8fa;
  color: #49626d;
}
.lc3-pop h3,
.lc3-relations h3 {
  font-size: 12px;
}
.lc3-pop-target {
  display: grid;
  gap: 1px;
  padding: 9px 14px 5px;
  font-size: 11px;
  color: var(--muted);
}
.lc3-pop-target code {
  font-size: 14px;
  font-weight: bold;
  color: var(--ink);
}
.lc3-pop dl {
  padding: 0 14px 8px;
}
.lc3-pop dl > div {
  display: grid;
  grid-template-columns: 95px 1fr;
  gap: 7px;
  padding: 3px 0;
  border-bottom: 1px solid #efeff3;
  font-size: 11px;
}
.lc3-pop dt {
  color: var(--muted);
}
.lc3-pop dd {
  overflow-wrap: anywhere;
}
.lc3-pop footer {
  font:
    11px ui-monospace,
    monospace;
}
.lc3-strip[data-offline="true"] {
  border-color: #ba8437;
}
.lc3-strip[data-offline="true"] :is(.lc3-element-icon, .lc3-status) {
  background: #fff7e8;
  color: #865817;
  border-color: #ecd9b5;
}
.lc3-strip[data-offline="true"] .lc3-status i {
  background: #bb812f;
}
.lc3-empty {
  min-height: 51px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-top: 1px solid var(--line);
  padding: 7px 14px;
  font-size: 12px;
  color: var(--muted);
  background: #fcfbfd;
}
.lc3-root .lc3-empty button {
  gap: 5px;
  flex: none;
  background: #7652df;
  color: white;
  padding: 7px 11px;
  border-radius: 6px;
  font-weight: 650;
}
.lc3-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 15px 13px;
  scrollbar-width: thin;
}
.lc3-list > section + section {
  margin-top: 19px;
}
.lc3-group {
  gap: 7px;
  color: #454252;
  font-size: 13px;
  margin-bottom: 8px !important;
}
.lc3-group > svg {
  color: #797488;
}
.lc3-group > span {
  font:
    600 10px/17px ui-monospace,
    monospace;
  padding: 0 5px;
  background: #f0eff4;
  color: #686475;
  border-radius: 5px;
}
.lc3-note,
.lc3-root .lc3-diag {
  position: relative;
  width: 100%;
  text-align: left;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: white;
}
.lc3-note + .lc3-note,
.lc3-diag + .lc3-diag {
  margin-top: 5px;
}
.lc3-root :is(.lc3-note, .lc3-diag)[data-linked="true"] {
  border-color: #c8b9f1;
  background: #faf8ff;
}
.lc3-root :is(.lc3-note, .lc3-diag)[data-selected="true"] {
  border-color: #a085ea;
  background: #f5f1ff;
  box-shadow: inset 3px 0 var(--violet);
}
.lc3-root :is(.lc3-note, .lc3-diag):hover {
  border-color: #aea4c9;
}
.lc3-note-select {
  display: grid;
  gap: 5px;
  width: 100%;
  text-align: left;
  padding: 9px 11px;
  border-radius: inherit;
}
.lc3-note-line {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-right: 17px;
  font-size: 10px;
  color: var(--muted);
}
.lc3-note-line b {
  font:
    700 11px/17px ui-monospace,
    monospace;
  background: white;
  border: 1px solid #dedbe9;
  border-radius: 4px;
  padding: 0 4px;
}
.lc3-note-body {
  font-size: 12px;
  font-weight: 550;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.lc3-root .lc3-pencil {
  position: absolute;
  top: 5px;
  right: 6px;
  padding: 4px;
  display: grid;
  place-items: center;
  color: #7b7489;
  border-radius: 4px;
}
.lc3-pencil:hover {
  background: #ebe6f8;
}
.lc3-edit {
  padding: 0 10px 8px;
}
.lc3-edit textarea,
.lc3-manual textarea {
  width: 100%;
  font: inherit;
  resize: vertical;
  border: 1px solid #bba8ed;
  border-radius: 5px;
  padding: 6px;
}
.lc3-edit button {
  gap: 4px;
  margin-left: auto;
  font-size: 11px;
  color: #6242b2;
}
.lc3-root .lc3-diag {
  display: flex;
  gap: 8px;
  padding: 7px 10px;
}
.lc3-severity {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  color: #9b6923;
  background: #fff2d8;
}
.lc3-severity[data-error="true"] {
  color: #b44959;
  background: #fcebed;
}
.lc3-diag-text {
  display: grid;
  min-width: 0;
  gap: 3px;
  flex: 1;
}
.lc3-diag-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: 10px;
}
.lc3-diag-meta b {
  font:
    650 10px ui-monospace,
    monospace;
  color: #4e4a5f;
}
.lc3-diag-meta svg {
  margin-left: auto;
  color: var(--violet);
}
.lc3-diag-text strong {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.lc3-diag-message {
  font-size: 11px;
  color: #625a74;
  line-height: 1.5;
}
.lc3-relations {
  flex: none;
  padding: 10px 15px 12px;
  background: #faf9fd;
  border-top: 1px solid var(--line);
}
.lc3-relations h3 {
  gap: 6px;
  color: #625771;
  font-size: 11px;
  margin-bottom: 8px;
}
.lc3-path,
.lc3-relation-target {
  gap: 7px;
  color: #898398;
}
.lc3-root .lc3-path button {
  gap: 5px;
  padding: 3px 7px;
  border: 1px solid #dcd3f1;
  background: white;
  color: #64499e;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
}
.lc3-root .lc3-path button:hover {
  background: #f3effc;
}
.lc3-relation-target {
  margin: 5px 0 0 7px;
  font-size: 11px;
}
.lc3-relation-target code {
  color: #226d82;
}
.lc3-manual {
  width: min(490px, 90%);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 16px;
  color: var(--ink);
}
.lc3-manual::backdrop {
  background: #26233760;
}
.lc3-manual header {
  justify-content: space-between;
  margin-bottom: 8px;
}
.lc3-manual textarea {
  min-height: 230px;
}
.lc3-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
  overflow: hidden;
  white-space: nowrap;
}
@media (max-width: 920px) {
  .lc3-workspace {
    gap: 8px;
    padding: 8px;
    grid-template-columns: minmax(0, 1fr) 265px;
  }
  .lc3-metrics > div {
    padding: 0 6px;
  }
  .lc3-metrics dd {
    font-size: 10px;
  }
  .lc3-strip-head {
    gap: 6px;
    padding: 9px;
  }
  .lc3-element-title code {
    font-size: 12px;
  }
}
@media (max-width: 700px) {
  .lc3-workspace {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 3fr) minmax(0, 2fr);
  }
  .lc3-relations {
    display: none;
  }
  .lc3-list {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .lc3-list > section + section {
    margin-top: 0;
  }
  .lc3-crumb > span,
  .lc3-crumb > svg,
  .lc3-top-rule {
    display: none;
  }
  .lc3-top {
    padding: 0 10px;
    gap: 10px;
  }
  .lc3-stage {
    padding: 6px;
  }
  .lc3-element-icon {
    display: none;
  }
  .lc3-metrics {
    padding-block: 5px;
  }
  .lc3-metrics > div {
    padding: 0 3px;
  }
}
`;
