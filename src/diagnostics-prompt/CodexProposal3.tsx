import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  Accessibility,
  Activity,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  FileText,
  Focus,
  Globe2,
  Monitor,
  PanelBottom,
  Scan,
  Send,
  SquareDashed,
  SquareTerminal,
  Terminal,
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
  id: "codex-3",
  name: "Codex 案3 · 下部プロンプトビルダー",
  summary:
    "診断箇所を一時的な破線で示し、追加指示と手描き注釈を下部ドロワーで一つのプロンプトにまとめます。",
} as const;

const kinds = {
  a11y: { name: "A11y", icon: Accessibility },
  console: { name: "Console", icon: Terminal },
  network: { name: "Network", icon: Globe2 },
};

const severityGroups = [
  { key: "error", label: "エラー" },
  { key: "warning", label: "警告" },
] as const;

function diagnosticLabel(item: MockDiagnostic) {
  if (item.id === "d2") return "小計の計算で TypeError";
  if (item.id === "d4") return "クーポン検証 API が 500 を返却";
  return item.title;
}

function rectStyle(rect: NonNullable<MockDiagnostic["rect"]>, pad = 0): CSSProperties {
  return {
    left: rect.x - pad,
    top: rect.y - pad,
    width: rect.width + 2 * pad,
    height: rect.height + 2 * pad,
  };
}

function CheckoutPreview({ focused }: { focused?: MockDiagnostic }) {
  const canvas = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!canvas.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setScale(
        Math.max(0, Math.min(1, width / MOCK_VIEWPORT.width, (height - 28) / MOCK_VIEWPORT.height)),
      );
    });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  const mark = MOCK_RECT_ANNOTATIONS.find(
    (annotation) => annotation.id === focused?.overlapsRectId,
  );
  // Leave room for the annotation's number tab at the right edge of its frame.
  const focusRect = mark ? { ...mark.rect, width: mark.rect.width + 28 } : focused?.rect;
  return (
    <section className="cx3-preview" aria-label="ページプレビュー">
      <div className="cx3-pane-heading">
        <h2>
          <Monitor size={16} />
          ページプレビュー
        </h2>
        <span className="cx3-legend">
          <SquareDashed size={13} />
          手描き注釈 {MOCK_RECT_ANNOTATIONS.length} 件
        </span>
      </div>
      <div className="cx3-canvas" ref={canvas}>
        <div className="cx3-browser" style={{ width: MOCK_VIEWPORT.width * scale }}>
          <div className="cx3-address">
            <span className="cx3-window-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <code>/checkout</code>
            <span>
              {MOCK_VIEWPORT.width} × {MOCK_VIEWPORT.height}
            </span>
          </div>
          <div style={{ height: MOCK_VIEWPORT.height * scale }}>
            <div
              style={{
                width: MOCK_VIEWPORT.width,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              <MockCheckoutScene>
                {MOCK_RECT_ANNOTATIONS.map((annotation) => (
                  <div
                    key={annotation.id}
                    className="cx3-mark"
                    style={{ ...rectStyle(annotation.rect), color: annotation.color }}
                    role="img"
                    aria-label={`手描き注釈 #${annotation.num}　${annotation.body}`}
                    title={annotation.body}
                  >
                    <span style={{ background: annotation.color }}>#{annotation.num}</span>
                  </div>
                ))}
                {focused && focusRect && (
                  <div className="cx3-focus" style={rectStyle(focusRect, 5)} aria-hidden="true">
                    <span data-side={focusRect.x > 130 ? "left" : "right"}>
                      <Focus size={12} />
                      {kinds[focused.kind].name} · {focused.id.toUpperCase()}
                    </span>
                  </div>
                )}
              </MockCheckoutScene>
            </div>
          </div>
        </div>
        {focused && !focusRect && (
          <span className="cx3-no-target" role="status">
            {kinds[focused.kind].name} · 対応する画面要素なし
          </span>
        )}
      </div>
    </section>
  );
}

export default function CodexProposal3() {
  const [selectedIds, setSelectedIds] = useState<string[]>(["d1", "d4"]);
  const [focus, setFocus] = useState<{ item: MockDiagnostic } | null>(null);
  const [open, setOpen] = useState(true);
  const [memo, setMemo] = useState("");
  const [includeMarks, setIncludeMarks] = useState(false);
  const [feedback, setFeedback] = useState("");
  const drawerId = useId();
  const memoId = useId();
  const previewText = useRef<HTMLPreElement>(null);
  const memoField = useRef<HTMLTextAreaElement>(null);
  const selected = MOCK_DIAGNOSTICS.filter((item) => selectedIds.includes(item.id));
  const prompt = buildDiagnosticsPrompt(selected, {
    includeAnnotations: includeMarks,
    annotations: MOCK_RECT_ANNOTATIONS,
    extraInstruction: memo,
  });
  const canExport = selected.length > 0 || includeMarks;

  useEffect(() => {
    if (!focus) return;
    const timeout = window.setTimeout(() => setFocus(null), 2800);
    return () => window.clearTimeout(timeout);
  }, [focus]);

  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  useEffect(() => {
    const pre = previewText.current;
    if (pre && document.activeElement === memoField.current) pre.scrollTop = pre.scrollHeight;
  }, [memo]);

  function toggleItem(item: MockDiagnostic) {
    setSelectedIds((ids) =>
      ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id],
    );
    setFocus({ item });
    setOpen(true);
    setFeedback("");
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setFeedback("プロンプトをコピーしました");
    } catch {
      const selection = window.getSelection();
      if (previewText.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(previewText.current);
        selection.removeAllRanges();
        selection.addRange(range);
        // Embedded previews may support a selection copy even when Clipboard API access is denied.
        try {
          if (document.execCommand("copy")) {
            selection.removeAllRanges();
            setFeedback("プロンプトをコピーしました");
            return;
          }
        } catch {
          // Keep the text selected for the browser's own copy command.
        }
        setFeedback("本文を選択しました。手動でコピーしてください");
      } else {
        setFeedback("クリップボードを利用できません");
      }
    }
  }

  return (
    <main className="cx3-root">
      <style>{styles}</style>
      <header className="cx3-top">
        <span className="cx3-brand">
          <span>
            <Scan size={23} />
          </span>
          Scope
        </span>
        <span className="cx3-top-divider" />
        <span className="cx3-project">チェックアウト</span>
        <ChevronRight className="cx3-breadcrumb-arrow" size={13} />
        <h1>診断レビュー</h1>
        <span className="cx3-scan-status">
          <CircleCheck size={14} />
          診断完了
        </span>
      </header>

      <div className="cx3-workspace">
        <CheckoutPreview focused={focus?.item} />
        <aside className="cx3-inspector" aria-label="診断結果">
          <div className="cx3-pane-heading">
            <h2>
              <Activity size={17} />
              診断結果
            </h2>
            <span className="cx3-total">{MOCK_DIAGNOSTICS.length} 件</span>
          </div>
          <div className="cx3-list">
            {severityGroups.map((group) => {
              const items = MOCK_DIAGNOSTICS.filter((item) => item.severity === group.key);
              return (
                <section key={group.key} className="cx3-group" aria-label={group.label}>
                  <h3>
                    <i data-severity={group.key} />
                    {group.label}
                    <span>{items.length}</span>
                  </h3>
                  {items.map((item) => {
                    const { name, icon: Icon } = kinds[item.kind];
                    const checked = selectedIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="cx3-item"
                        aria-pressed={checked}
                        onClick={() => toggleItem(item)}
                        title={`${item.title}\n${item.message}`}
                      >
                        <span className="cx3-check" aria-hidden="true">
                          {checked && <Check size={12} strokeWidth={3} />}
                        </span>
                        <span className="cx3-item-text">
                          <strong>{diagnosticLabel(item)}</strong>
                          <span className="cx3-origin">
                            <Icon size={12} />
                            {name}
                            <i />
                            {item.source?.replace(/^src\//, "")}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </aside>
      </div>

      <section className="cx3-drawer" aria-label="診断プロンプト" data-open={open}>
        <div className="cx3-drawer-head">
          <button
            type="button"
            className="cx3-drawer-toggle"
            aria-controls={drawerId}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span className="cx3-drawer-icon">
              <PanelBottom size={19} />
            </span>
            <strong>診断プロンプト</strong>
            <span className="cx3-count">選択 {selected.length} 件</span>
            <ChevronDown className="cx3-chevron" size={16} />
          </button>
          {open && (
            <div className="cx3-actions">
              <button type="button" className="cx3-copy" disabled={!canExport} onClick={copyPrompt}>
                <Copy size={14} />
                コピー
              </button>
              <button
                type="button"
                className="cx3-send"
                disabled={!canExport}
                title="Agent 送信をシミュレーション"
                onClick={() =>
                  setFeedback(
                    `Agent へのデモ送信が完了しました（診断 ${selected.length} 件・注釈 ${includeMarks ? MOCK_RECT_ANNOTATIONS.length : 0} 件）`,
                  )
                }
              >
                <Send size={14} />
                Agent へ送信
              </button>
            </div>
          )}
        </div>
        <div className="cx3-slide" id={drawerId} inert={!open}>
          <div className="cx3-slide-clip">
            <div className="cx3-composer">
              <div className="cx3-settings">
                <label htmlFor={memoId}>
                  <FileText size={14} />
                  追加指示<span>任意</span>
                </label>
                <textarea
                  id={memoId}
                  ref={memoField}
                  value={memo}
                  onChange={(event) => {
                    setMemo(event.target.value);
                    setFeedback("");
                  }}
                  placeholder="例：まず 500 とコントラストを優先して直して"
                />
                <button
                  className="cx3-merge"
                  type="button"
                  role="switch"
                  aria-checked={includeMarks}
                  onClick={() => {
                    setIncludeMarks(!includeMarks);
                    setFeedback("");
                  }}
                >
                  <SquareDashed size={15} />
                  <span>手描きの四角形注釈も含める</span>
                  <small>{MOCK_RECT_ANNOTATIONS.length} 件</small>
                  <i aria-hidden="true" />
                </button>
              </div>
              <div className="cx3-output">
                <div className="cx3-output-head">
                  <SquareTerminal size={14} />
                  プロンプトプレビュー
                  <span>
                    <i />
                    ライブ
                  </span>
                </div>
                <pre ref={previewText} tabIndex={0} aria-label="生成されたプロンプト">
                  {prompt.split("\n").map((line, index) => (
                    <span key={index} data-heading={line.startsWith("#")}>
                      {index > 0 && "\n"}
                      {line}
                    </span>
                  ))}
                </pre>
              </div>
            </div>
          </div>
        </div>
        <div className="cx3-feedback" role="status">
          {feedback && (
            <>
              <CheckCheck size={15} />
              {feedback}
            </>
          )}
        </div>
      </section>
    </main>
  );
}

const styles = `
.cx3-root {
  --cx3-purple: #7652df;
  --cx3-teal: #137d9d;
  --cx3-line: #e2e3e9;
  --cx3-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  width: 100%; height: 100vh; overflow: hidden; display: flex; flex-direction: column;
  background: #f5f6f8; color: #282736;
  font: 13px/1.45 Inter, "Noto Sans CJK JP", "Hiragino Sans", Meiryo, system-ui, sans-serif;
  text-align: left; isolation: isolate;
}
.cx3-root *, .cx3-root *::before, .cx3-root *::after { box-sizing: border-box; }
.cx3-root :is(h1, h2, h3, pre) { margin: 0; }
.cx3-root button { font: inherit; color: inherit; cursor: pointer; background: transparent; border: 0; }
.cx3-root :is(button, textarea, pre):focus-visible { outline: 2px solid #7652df; outline-offset: 2px; }
.cx3-root button:disabled { opacity: .45; cursor: default; }
.cx3-top, .cx3-brand, .cx3-scan-status, .cx3-pane-heading, .cx3-pane-heading h2,
.cx3-legend, .cx3-address, .cx3-window-dots, .cx3-group h3, .cx3-origin, .cx3-drawer-head,
.cx3-drawer-toggle, .cx3-actions, .cx3-actions button, .cx3-settings label,
.cx3-merge, .cx3-output-head, .cx3-output-head span, .cx3-feedback { display: flex; align-items: center; }
.cx3-top { flex: 0 0 51px; padding: 0 20px; gap: 11px; border-bottom: 1px solid var(--cx3-line); background: white; }
.cx3-brand { gap: 8px; font: 740 21px/1 Inter, system-ui, sans-serif; letter-spacing: -.9px; }
.cx3-brand > span, .cx3-drawer-icon { display: grid; place-items: center; border-radius: 7px; }
.cx3-brand > span { position: relative; height: 28px; width: 28px; background: var(--cx3-purple); color: white; }
.cx3-brand > span::after { content: ""; position: absolute; width: 6px; height: 6px; background: white; border-radius: 2px; }
.cx3-top-divider { height: 19px; width: 1px; background: var(--cx3-line); margin: 0 4px; }
.cx3-project, .cx3-top h1 { font-size: 12px; }
.cx3-project { color: #686975; }
.cx3-top h1 { font-weight: 650; }
.cx3-breadcrumb-arrow { color: #a6a6b1; }
.cx3-scan-status { margin-left: auto; gap: 6px; color: #367569; font-size: 11px; }
.cx3-workspace { display: grid; grid-template-columns: minmax(0, 1fr) clamp(295px, 29.5%, 380px); flex: 1; min-height: 0; }
.cx3-preview, .cx3-inspector { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.cx3-inspector { background: #fff; border-left: 1px solid var(--cx3-line); }
.cx3-pane-heading { flex: 0 0 42px; justify-content: space-between; gap: 8px; padding: 0 17px; background: #fff; border-bottom: 1px solid var(--cx3-line); }
.cx3-pane-heading h2 { gap: 8px; font-size: 13px; font-weight: 680; }
.cx3-pane-heading h2 svg { color: #676574; }
.cx3-inspector h2 svg { color: var(--cx3-teal); }
.cx3-legend { gap: 5px; font-size: 11px; color: #706d7e; }
.cx3-legend svg { color: var(--cx3-purple); }
.cx3-total { font-size: 11px; color: #72717f; }
.cx3-canvas {
  position: relative; flex: 1; min-height: 0; display: grid; place-items: center; padding: 15px 20px;
  background: radial-gradient(circle, #d6d8e1 0.8px, transparent 0.95px) 0 0 / 13px 13px, #f5f6f8;
}
.cx3-browser { min-width: 0; overflow: hidden; border-radius: 8px; background: #fff; box-shadow: 0 0 0 1px #dddde6, 0 5px 16px #30284b12; }
.cx3-address { height: 28px; gap: 12px; padding: 0 10px; background: #fafafd; border-bottom: 1px solid #e5e4eb; color: #6a6878; font: 10px var(--cx3-mono); }
.cx3-address > span:last-child { margin-left: auto; }
.cx3-window-dots { gap: 4px; }
.cx3-window-dots i { width: 5px; height: 5px; border-radius: 50%; background: #cfceda; }
.cx3-mark, .cx3-focus { position: absolute; border-radius: 4px; }
.cx3-mark { border: 2px solid currentColor; }
.cx3-mark span { position: absolute; left: 100%; top: -2px; margin-left: 1px; padding: 3px 5px; color: white; font: 700 12px var(--cx3-mono); border-radius: 0 4px 4px 0; }
.cx3-focus { border: 2px dashed var(--cx3-teal); pointer-events: none; }
.cx3-focus > span { display: inline-flex; gap: 4px; align-items: center; position: absolute; top: 50%; transform: translateY(-50%); white-space: nowrap; background: #116c85; color: white; padding: 3px 6px; border-radius: 4px; font: 600 12px/1.4 var(--cx3-mono); }
.cx3-focus [data-side="left"] { right: calc(100% + 4px); }
.cx3-focus [data-side="right"] { left: calc(100% + 4px); }
.cx3-no-target, .cx3-feedback:not(:empty) { padding: 7px 12px; border: 1px solid #b3d5da; border-radius: 7px; background: #f0fafb; color: #10627a; box-shadow: 0 3px 12px #25243212; font-size: 12px; }
.cx3-no-target { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); white-space: nowrap; pointer-events: none; }
.cx3-list { overflow: auto; padding: 6px 12px 10px; scrollbar-width: thin; }
.cx3-group + .cx3-group { margin-top: 5px; }
.cx3-group h3 { height: 26px; gap: 6px; padding-left: 5px; color: #676673; font-size: 11px; font-weight: 650; }
.cx3-group h3 i, .cx3-output-head i { width: 6px; height: 6px; border-radius: 50%; background: #cb5b6d; }
.cx3-group [data-severity="warning"] { background: #c68825; }
.cx3-group h3 span { color: #767382; font: 11px var(--cx3-mono); }
.cx3-root .cx3-item { width: 100%; min-height: 44px; margin: 1px 0; padding: 6px 9px; display: flex; align-items: center; text-align: left; gap: 10px; border: 1px solid transparent; border-radius: 6px; }
.cx3-item:hover { background: #f5f6f8; }
.cx3-item[aria-pressed="true"] { background: #edf7fa; border-color: #c6e2e8; }
.cx3-check { display: grid; place-items: center; flex: 0 0 15px; height: 15px; border: 1px solid #bfc1cd; border-radius: 4px; background: white; }
.cx3-item[aria-pressed="true"] .cx3-check { background: var(--cx3-teal); border-color: var(--cx3-teal); color: white; }
.cx3-item-text { min-width: 0; }
.cx3-item-text strong { display: block; font-size: 12px; font-weight: 630; line-height: 1.45; }
.cx3-origin { margin-top: 3px; gap: 5px; font: 10px/1.3 var(--cx3-mono); color: #656776; }
.cx3-origin i { width: 2px; height: 2px; border-radius: 50%; background: #91909e; }
.cx3-drawer { position: relative; flex: none; z-index: 1; border-top: 1px solid #cbc7db; background: white; box-shadow: 0 -3px 14px #352a4e09; }
.cx3-drawer::before { content: ""; position: absolute; top: 4px; left: calc(50% - 16px); width: 32px; height: 3px; border-radius: 3px; background: #d9d6e1; pointer-events: none; }
.cx3-drawer-head { min-height: 55px; justify-content: space-between; padding: 5px 18px 3px; gap: 10px; }
.cx3-root .cx3-drawer-toggle { padding: 3px 0; gap: 9px; }
.cx3-drawer-icon { width: 30px; height: 30px; background: #efebfb; color: var(--cx3-purple); }
.cx3-drawer-toggle strong { font-size: 15px; letter-spacing: .02em; }
.cx3-count { padding: 3px 8px; border-radius: 5px; color: #645095; background: #f3effc; font-size: 11px; font-weight: 650; }
.cx3-chevron { color: #7c7988; transition: transform .22s ease; }
.cx3-drawer[data-open="false"] .cx3-chevron { transform: rotate(180deg); }
.cx3-actions { gap: 8px; }
.cx3-root .cx3-actions button { justify-content: center; height: 32px; gap: 7px; padding: 0 12px; border: 1px solid #dcdbe4; border-radius: 6px; font-size: 12px; font-weight: 650; background: white; }
.cx3-root .cx3-actions .cx3-send { color: white; background: var(--cx3-purple); border-color: var(--cx3-purple); }
.cx3-root .cx3-copy:hover:enabled { background: #f5f4f8; }
.cx3-root .cx3-send:hover:enabled { background: #6442c7; }
.cx3-slide { display: grid; grid-template-rows: 1fr; transition: grid-template-rows .23s ease; }
.cx3-drawer[data-open="false"] .cx3-slide { grid-template-rows: 0fr; }
.cx3-slide-clip { min-height: 0; overflow: hidden; }
.cx3-composer { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.45fr); gap: 18px; height: clamp(156px, 25vh, 205px); padding: 0 18px 16px; }
.cx3-settings, .cx3-output { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.cx3-settings label { gap: 6px; font-size: 12px; font-weight: 650; margin: 2px 0 6px; }
.cx3-settings label svg, .cx3-merge > svg { color: #827997; }
.cx3-settings label span { color: #787482; font-size: 10px; font-weight: normal; }
.cx3-settings textarea { flex: 1; min-height: 40px; width: 100%; resize: none; border: 1px solid #d9d7e2; border-radius: 7px; padding: 9px 11px; background: #fdfcfe; color: inherit; font-family: inherit; font-size: 12px; line-height: 1.6; }
.cx3-settings textarea::placeholder { color: #777582; }
.cx3-root .cx3-merge { margin-top: 9px; min-height: 35px; gap: 7px; padding: 0 10px; text-align: left; font-size: 12px; border: 1px solid var(--cx3-line); border-radius: 6px; background: #f8f8fa; }
.cx3-merge small { font-size: 10px; color: #6d697b; }
.cx3-merge i { margin-left: auto; position: relative; flex: 0 0 27px; height: 16px; border-radius: 10px; background: #aaa8b6; }
.cx3-merge i::after { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: white; transition: transform .15s ease; }
.cx3-merge[aria-checked="true"] i { background: var(--cx3-purple); }
.cx3-merge[aria-checked="true"] i::after { transform: translateX(11px); }
.cx3-output { border-radius: 8px; overflow: hidden; background: #282735; color: #e5e3ee; }
.cx3-output-head { gap: 7px; flex: 0 0 30px; padding: 0 12px; border-bottom: 1px solid #444150; background: #32313f; font-size: 11px; font-weight: 600; }
.cx3-output-head > svg { color: #bfb3e1; }
.cx3-output-head span { gap: 5px; margin-left: auto; font-size: 10px; font-weight: 500; color: #bfddd6; }
.cx3-output-head i { background: #82c9bc; }
.cx3-output pre { flex: 1; min-height: 0; overflow: auto; padding: 8px 13px; white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.6 var(--cx3-mono); color: #dedce8; scrollbar-width: thin; scrollbar-color: #69677b transparent; }
.cx3-output pre:focus-visible { outline-offset: -3px; }
.cx3-output pre [data-heading="true"] { color: #d0bdfc; font-weight: 650; }
.cx3-feedback { position: absolute; bottom: calc(100% + 9px); right: 14px; gap: 7px; pointer-events: none; }
@media (max-width: 760px) {
  .cx3-workspace { grid-template-columns: minmax(0, 1fr) 245px; }
  .cx3-pane-heading { padding: 0 10px; }
  .cx3-legend { font-size: 10px; }
  .cx3-canvas { padding: 10px; }
  .cx3-composer { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .cx3-slide, .cx3-chevron, .cx3-merge i::after { transition: none; }
}
`;
