import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Crosshair,
  Link2,
  Lock,
  MessageSquare,
  MousePointer2,
  Pin,
  Plus,
  ScanLine,
  Square,
  Stethoscope,
  Unlock,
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
} from "./layoutCoexistData";
import { MockLayoutScene } from "./layout-coexist/MockLayoutScene";

export const geminiLayoutOptions = [
  {
    id: "gemini-1",
    name: "Gemini 案1 · ドック計測 I ＋ 右2段構成",
    summary:
      "右タブを「注釈 / 診断」の2つに整理し、下部ドックの要素計測(I)と右インスペクター上部の常駐プロパティ枠で同時表示する。",
  },
  {
    id: "gemini-2",
    name: "Gemini 案2 · プレビュー上フローティング HUD",
    summary:
      "右パネルは注釈・診断に専念し、調べた要素の CSS はプレビュー隅のコンパクトなピン留め HUD に表示する。",
  },
  {
    id: "gemini-3",
    name: "Gemini 案3 · 注釈・診断カード内インライン埋め込み",
    summary:
      "注釈や診断カードの中に該当要素のレイアウト情報を自動展開し、タブ移動なしで寸法・余白・色を確認できる。",
  },
  {
    id: "gemini-4",
    name: "Gemini 案4 · ホバー即時計測＋1行ミニバー展開",
    summary:
      "計測トグル ON でホバーするだけで外側ラベル枠と1行 CSS サマリーを更新。クリックでロック＆ボックスモデル展開できる。",
  },
] as const;

export type GeminiLayoutId = (typeof geminiLayoutOptions)[number]["id"];

function pct(r: { x: number; y: number; width: number; height: number }) {
  return {
    left: `${(r.x / LAYOUT_VIEWPORT.width) * 100}%`,
    top: `${(r.y / LAYOUT_VIEWPORT.height) * 100}%`,
    width: `${(r.width / LAYOUT_VIEWPORT.width) * 100}%`,
    height: `${(r.height / LAYOUT_VIEWPORT.height) * 100}%`,
  };
}

function OutsideHighlight({
  el,
  tone = "teal",
  locked = false,
}: {
  el: MockElementMeasure;
  tone?: "teal" | "error";
  locked?: boolean;
}) {
  return (
    <div className={"gl-el-highlight " + tone} style={pct(el.rect)}>
      <span className="gl-el-tag">
        {locked ? "🔒 " : ""}
        {el.tag} · {el.rect.width} × {el.rect.height}
      </span>
    </div>
  );
}

function RectNotesOverlay({ dimmed = false }: { dimmed?: boolean }) {
  return (
    <>
      {MOCK_LAYOUT_NOTES.map((n) => (
        <div
          key={n.id}
          className={"gl-rect-mark" + (dimmed ? " is-dimmed" : "")}
          style={{ ...pct(n.rect), borderColor: n.color }}
        >
          <span className="gl-rect-pin" style={{ background: n.color }}>
            {n.num}
          </span>
        </div>
      ))}
    </>
  );
}

function AvailabilitySwitch({
  value,
  onChange,
}: {
  value: DomInspectAvailability;
  onChange: (v: DomInspectAvailability) => void;
}) {
  const keys: DomInspectAvailability[] = ["same-origin", "bridge", "snapshot", "unavailable"];
  return (
    <div className="gl-avail-switch" role="group" aria-label="DOM 解析可否シミュレーション">
      <span className="gl-avail-label">事前判定:</span>
      {keys.map((k) => {
        const meta = AVAILABILITY_META[k];
        return (
          <button
            key={k}
            type="button"
            className={"gl-avail-btn" + (value === k ? " is-active" : "") + " tone-" + meta.tone}
            onClick={() => onChange(k)}
          >
            <i className={"gl-dot " + meta.tone} />
            {meta.short}
          </button>
        );
      })}
    </div>
  );
}

function UnavailableBanner({
  onSwitchSnapshot,
  onShowBridge,
}: {
  onSwitchSnapshot: () => void;
  onShowBridge: () => void;
}) {
  return (
    <div className="gl-unavail-card">
      <div className="gl-unavail-head">
        <AlertTriangle size={14} />
        <strong>別オリジンのため直接 DOM を読めません</strong>
      </div>
      <p>クリック前に判定済みです。静止画＋DOM 解析に切り替えるか、ブリッジを追加してください。</p>
      <div className="gl-unavail-actions">
        <button type="button" className="gl-btn gl-btn-primary" onClick={onSwitchSnapshot}>
          <Camera size={12} /> 静止画＋DOM 解析に切替
        </button>
        <button type="button" className="gl-btn" onClick={onShowBridge}>
          <Code2 size={12} /> ブリッジ設定
        </button>
      </div>
    </div>
  );
}

export function GeminiLayoutView({ mode }: { mode: GeminiLayoutId }) {
  if (mode === "gemini-1") return <GeminiLayoutProposal1 />;
  if (mode === "gemini-2") return <GeminiLayoutProposal2 />;
  if (mode === "gemini-3") return <GeminiLayoutProposal3 />;
  return <GeminiLayoutProposal4 />;
}

/**
 * Gemini 案1: 下部ドック計測 I ＋ 右2段構成（常駐プロパティ枠）
 */
function GeminiLayoutProposal1() {
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [tool, setTool] = useState<"select" | "rectangle" | "inspect">("inspect");
  const [tab, setTab] = useState<"notes" | "diagnostics">("diagnostics");
  const [selectedEl, setSelectedEl] = useState<MockElementMeasure>(MOCK_ELEMENTS[0]);
  const [propOpen, setPropOpen] = useState(true);
  const [checkedDiagIds, setCheckedDiagIds] = useState<string[]>(["diag-1", "diag-2", "diag-4"]);
  const [toast, setToast] = useState("");

  const meta = AVAILABILITY_META[availability];
  const selectedDiags = useMemo(
    () => MOCK_LAYOUT_DIAGS.filter((d) => checkedDiagIds.includes(d.id)),
    [checkedDiagIds],
  );

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? "" : c)), 2000);
  }

  return (
    <div className="gl-shell">
      <GeminiLayoutStyles />
      <header className="gl-topbar">
        <div className="gl-brand">
          <span className="gl-origin-pill">Gemini 案1</span>
          <strong>ドック計測 I ＋ 右インスペクター2段構成</strong>
        </div>
        <AvailabilitySwitch value={availability} onChange={setAvailability} />
      </header>

      <div className="gl-body">
        <main className="gl-stage">
          <div className="gl-card-head">
            <span className="gl-letter">A</span>
            <strong>チェックアウト画面</strong>
            <span className={"gl-status-pill " + meta.tone}>
              <i className={"gl-dot " + meta.tone} />
              {meta.label}
            </span>
          </div>

          <MockLayoutScene
            inspectActive={tool === "inspect"}
            canInspect={meta.canInspect}
            onPickElement={(el) => {
              setSelectedEl(el);
              setPropOpen(true);
            }}
          >
            <RectNotesOverlay dimmed={tab === "diagnostics"} />
            {meta.canInspect && <OutsideHighlight el={selectedEl} />}
          </MockLayoutScene>

          {/* Bottom tool dock with Inspect (I) + pre-check dot */}
          <div className="gl-dock-wrap">
            <div className="gl-tool-dock">
              <button
                type="button"
                className={"gl-dock-btn" + (tool === "select" ? " is-active" : "")}
                onClick={() => setTool("select")}
              >
                <MousePointer2 size={14} /> 選択 (V)
              </button>
              <button
                type="button"
                className={"gl-dock-btn" + (tool === "rectangle" ? " is-active" : "")}
                onClick={() => setTool("rectangle")}
              >
                <Square size={14} /> 四角形 (R)
              </button>
              <span className="gl-dock-sep" />
              <button
                type="button"
                className={
                  "gl-dock-btn" +
                  (tool === "inspect" ? " is-active" : "") +
                  (!meta.canInspect ? " is-warn" : "")
                }
                onClick={() => setTool((t) => (t === "inspect" ? "select" : "inspect"))}
              >
                <ScanLine size={14} /> 要素を調べる (I)
                <i className={"gl-dot " + meta.tone} />
              </button>
            </div>
          </div>
        </main>

        <aside className="gl-inspector">
          {/* Top persistent collapsible layout slot */}
          <div className="gl-layout-slot">
            <button type="button" className="gl-slot-head" onClick={() => setPropOpen((v) => !v)}>
              <span className="gl-slot-title">
                <ScanLine size={13} />
                レイアウト
                {meta.canInspect ? (
                  <code>
                    {selectedEl.tag} · {selectedEl.rect.width}×{selectedEl.rect.height}
                  </code>
                ) : (
                  <span className="gl-warn-chip">未接続</span>
                )}
              </span>
              {propOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {propOpen &&
              (meta.canInspect ? (
                <div className="gl-slot-body">
                  <div className="gl-selector-line">
                    <code>{selectedEl.selector}</code>
                    <span>{selectedEl.source}</span>
                  </div>
                  <div className="gl-kv-grid">
                    <div>
                      <span>display</span>
                      <strong>{selectedEl.display}</strong>
                    </div>
                    <div>
                      <span>padding</span>
                      <strong>{selectedEl.padding}</strong>
                    </div>
                    <div>
                      <span>font</span>
                      <strong>{selectedEl.font}</strong>
                    </div>
                    <div>
                      <span>color / bg</span>
                      <strong className="gl-swatch-row">
                        <i style={{ background: selectedEl.color }} />
                        {selectedEl.color}
                      </strong>
                    </div>
                  </div>
                  <div className="gl-slot-actions">
                    <button
                      type="button"
                      className="gl-mini-btn"
                      onClick={() =>
                        flash(`${selectedEl.selector} の四角形注釈エディタを開きました`)
                      }
                    >
                      <Plus size={11} /> この要素に注釈
                    </button>
                    <button
                      type="button"
                      className="gl-mini-btn"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(buildCoexistPrompt(selectedDiags, selectedEl, true))
                          .catch(() => {});
                        flash("レイアウト情報＋診断プロンプトをコピーしました");
                      }}
                    >
                      <Copy size={11} /> レイアウト付きコピー
                    </button>
                  </div>
                </div>
              ) : (
                <div className="gl-slot-body">
                  <UnavailableBanner
                    onSwitchSnapshot={() => {
                      setAvailability("snapshot");
                      flash("静止画＋DOM 解析に切り替えました");
                    }}
                    onShowBridge={() => flash("候補の編集から scope-bridge.js タグを確認できます")}
                  />
                </div>
              ))}
          </div>

          {/* 2-tab worklist: Notes / Diagnostics */}
          <div className="gl-tabs">
            <button
              type="button"
              className={tab === "notes" ? "is-active" : ""}
              onClick={() => setTab("notes")}
            >
              <MessageSquare size={13} /> 注釈 ({MOCK_LAYOUT_NOTES.length})
            </button>
            <button
              type="button"
              className={tab === "diagnostics" ? "is-active" : ""}
              onClick={() => setTab("diagnostics")}
            >
              <Stethoscope size={13} /> 診断 ({MOCK_LAYOUT_DIAGS.length})
            </button>
          </div>

          <div className="gl-scroll">
            {tab === "notes"
              ? MOCK_LAYOUT_NOTES.map((n) => (
                  <div
                    key={n.id}
                    className={"gl-list-card" + (selectedEl.id === n.elementId ? " is-linked" : "")}
                    onClick={() => {
                      const el = elementById(n.elementId);
                      if (el && meta.canInspect) setSelectedEl(el);
                    }}
                  >
                    <div className="gl-list-head">
                      <span className="gl-num" style={{ background: n.color }}>
                        {n.num}
                      </span>
                      <strong>{n.body}</strong>
                    </div>
                  </div>
                ))
              : MOCK_LAYOUT_DIAGS.map((d) => {
                  const checked = checkedDiagIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      className={
                        "gl-list-card diag " +
                        d.severity +
                        (selectedEl.id === d.elementId ? " is-linked" : "")
                      }
                      onMouseEnter={() => {
                        const el = elementById(d.elementId);
                        if (el && meta.canInspect) setSelectedEl(el);
                      }}
                    >
                      <label className="gl-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setCheckedDiagIds((prev) =>
                              prev.includes(d.id)
                                ? prev.filter((x) => x !== d.id)
                                : [...prev, d.id],
                            )
                          }
                        />
                        <span className={"gl-sev " + d.severity}>
                          {d.severity} / {d.kind}
                        </span>
                        {d.elementId && meta.canInspect && (
                          <span className="gl-link-pill">要素連動</span>
                        )}
                      </label>
                      <div className="gl-card-title">{d.title}</div>
                      <div className="gl-card-msg">{d.message}</div>
                    </div>
                  );
                })}
          </div>

          {tab === "diagnostics" && (
            <div className="gl-dock-foot">
              <span>
                <strong>{selectedDiags.length} 件</strong>選択（注釈非破壊）
              </span>
              <button
                type="button"
                className="gl-btn gl-btn-primary"
                disabled={selectedDiags.length === 0}
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(buildCoexistPrompt(selectedDiags, selectedEl, meta.canInspect))
                    .catch(() => {});
                  flash(`診断 ${selectedDiags.length} 件を即コピーしました`);
                }}
              >
                <Copy size={12} /> 即コピー
              </button>
            </div>
          )}
        </aside>
      </div>
      {toast && <div className="gl-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案2: プレビュー上フローティング HUD（右パネル非占有）
 */
function GeminiLayoutProposal2() {
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [tab, setTab] = useState<"notes" | "diagnostics">("notes");
  const [inspectOn, setInspectOn] = useState(true);
  const [hudOpen, setHudOpen] = useState(true);
  const [pinned, setPinned] = useState(true);
  const [selectedEl, setSelectedEl] = useState<MockElementMeasure>(MOCK_ELEMENTS[0]);
  const [checkedDiagIds, setCheckedDiagIds] = useState<string[]>(["diag-1", "diag-2"]);
  const [toast, setToast] = useState("");

  const meta = AVAILABILITY_META[availability];

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? "" : c)), 2000);
  }

  return (
    <div className="gl-shell">
      <GeminiLayoutStyles />
      <header className="gl-topbar">
        <div className="gl-brand">
          <span className="gl-origin-pill">Gemini 案2</span>
          <strong>プレビュー上フローティング HUD（ピン留め計測カード）</strong>
        </div>
        <AvailabilitySwitch value={availability} onChange={setAvailability} />
      </header>

      <div className="gl-body">
        <main className="gl-stage">
          <div className="gl-card-head">
            <span className="gl-letter">A</span>
            <strong>チェックアウト画面</strong>
            <button
              type="button"
              className={"gl-mini-btn" + (inspectOn ? " is-on" : "")}
              onClick={() => {
                setInspectOn((v) => !v);
                setHudOpen(true);
              }}
              style={{ marginLeft: "auto" }}
            >
              <Crosshair size={12} /> レイアウト HUD {inspectOn ? "ON" : "OFF"}
              <i className={"gl-dot " + meta.tone} />
            </button>
          </div>

          <div className="gl-scene-wrap">
            <MockLayoutScene
              inspectActive={inspectOn}
              canInspect={meta.canInspect}
              onPickElement={(el) => {
                setSelectedEl(el);
                setHudOpen(true);
              }}
            >
              <RectNotesOverlay dimmed={tab === "diagnostics"} />
              {inspectOn && meta.canInspect && <OutsideHighlight el={selectedEl} />}

              {/* Floating HUD docked in bottom-left of preview */}
              {hudOpen && (
                <div className="gl-hud" onClick={(e) => e.stopPropagation()}>
                  <div className="gl-hud-head">
                    <span className="gl-hud-title">
                      <ScanLine size={12} />
                      {meta.canInspect ? selectedEl.selector : "レイアウト解析"}
                    </span>
                    <div className="gl-hud-icons">
                      <button
                        type="button"
                        title="ピン留め"
                        className={pinned ? "is-on" : ""}
                        onClick={() => setPinned((p) => !p)}
                      >
                        <Pin size={11} />
                      </button>
                      <button type="button" title="閉じる" onClick={() => setHudOpen(false)}>
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  {meta.canInspect ? (
                    <>
                      <div className="gl-hud-metrics">
                        <span>
                          <b>サイズ</b> {selectedEl.rect.width}×{selectedEl.rect.height}
                        </span>
                        <span>
                          <b>pad</b> {selectedEl.padding}
                        </span>
                        <span>
                          <b>font</b> {selectedEl.font}
                        </span>
                        <span>
                          <b>color</b>{" "}
                          <i className="gl-swatch" style={{ background: selectedEl.color }} />
                          {selectedEl.color}
                        </span>
                      </div>
                      <div className="gl-hud-foot">
                        <span className="gl-hud-src">{selectedEl.source}</span>
                        <button
                          type="button"
                          className="gl-hud-cta"
                          onClick={() => flash(`${selectedEl.selector} に注釈を作成しました`)}
                        >
                          + 注釈
                        </button>
                      </div>
                    </>
                  ) : (
                    <UnavailableBanner
                      onSwitchSnapshot={() => {
                        setAvailability("snapshot");
                        flash("静止画＋DOM マップに切り替えました");
                      }}
                      onShowBridge={() => flash("scope-bridge.js タグをコピーできます")}
                    />
                  )}
                </div>
              )}
            </MockLayoutScene>
          </div>
          <div className="gl-hint">
            右インスペクターの領域を一切削らず、プレビュー左下の HUD に CSS
            を常時確認できます（各要素クリックで即更新）。
          </div>
        </main>

        <aside className="gl-inspector">
          <div className="gl-tabs">
            <button
              type="button"
              className={tab === "notes" ? "is-active" : ""}
              onClick={() => setTab("notes")}
            >
              <MessageSquare size={13} /> 注釈 ({MOCK_LAYOUT_NOTES.length})
            </button>
            <button
              type="button"
              className={tab === "diagnostics" ? "is-active" : ""}
              onClick={() => setTab("diagnostics")}
            >
              <Stethoscope size={13} /> 診断 ({MOCK_LAYOUT_DIAGS.length})
            </button>
          </div>
          <div className="gl-scroll">
            {tab === "notes"
              ? MOCK_LAYOUT_NOTES.map((n) => (
                  <div
                    key={n.id}
                    className={"gl-list-card" + (selectedEl.id === n.elementId ? " is-linked" : "")}
                    onClick={() => {
                      const el = elementById(n.elementId);
                      if (el) {
                        setSelectedEl(el);
                        setHudOpen(true);
                      }
                    }}
                  >
                    <div className="gl-list-head">
                      <span className="gl-num" style={{ background: n.color }}>
                        {n.num}
                      </span>
                      <strong>{n.body}</strong>
                    </div>
                  </div>
                ))
              : MOCK_LAYOUT_DIAGS.map((d) => {
                  const checked = checkedDiagIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      className={"gl-list-card diag " + d.severity}
                      onClick={() => {
                        const el = elementById(d.elementId);
                        if (el) {
                          setSelectedEl(el);
                          setHudOpen(true);
                        }
                      }}
                    >
                      <label className="gl-check-row" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setCheckedDiagIds((prev) =>
                              prev.includes(d.id)
                                ? prev.filter((x) => x !== d.id)
                                : [...prev, d.id],
                            )
                          }
                        />
                        <span className={"gl-sev " + d.severity}>
                          {d.severity} / {d.kind}
                        </span>
                      </label>
                      <div className="gl-card-title">{d.title}</div>
                      <div className="gl-card-msg">{d.message}</div>
                    </div>
                  );
                })}
          </div>
          {tab === "diagnostics" && (
            <div className="gl-dock-foot">
              <span>
                <strong>{checkedDiagIds.length} 件</strong>選択中
              </span>
              <button
                type="button"
                className="gl-btn gl-btn-primary"
                onClick={() => {
                  const items = MOCK_LAYOUT_DIAGS.filter((d) => checkedDiagIds.includes(d.id));
                  void navigator.clipboard
                    ?.writeText(buildCoexistPrompt(items, selectedEl, true))
                    .catch(() => {});
                  flash("HUD の要素情報を含めてコピーしました");
                }}
              >
                <Copy size={12} /> 診断コピー
              </button>
            </div>
          )}
        </aside>
      </div>
      {toast && <div className="gl-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案3: 注釈・診断カード内インライン埋め込み（コンテキスト統合）
 */
function GeminiLayoutProposal3() {
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [tab, setTab] = useState<"notes" | "diagnostics">("diagnostics");
  const [expandedId, setExpandedId] = useState<string>("diag-1");
  const [pickedEl, setPickedEl] = useState<MockElementMeasure>(MOCK_ELEMENTS[0]);
  const [toast, setToast] = useState("");

  const meta = AVAILABILITY_META[availability];

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? "" : c)), 2000);
  }

  return (
    <div className="gl-shell">
      <GeminiLayoutStyles />
      <header className="gl-topbar">
        <div className="gl-brand">
          <span className="gl-origin-pill">Gemini 案3</span>
          <strong>注釈・診断カード内へレイアウト情報を自動埋め込み</strong>
        </div>
        <AvailabilitySwitch value={availability} onChange={setAvailability} />
      </header>

      <div className="gl-body">
        <main className="gl-stage">
          <div className="gl-card-head">
            <span className="gl-letter">A</span>
            <strong>チェックアウト画面</strong>
            <span className={"gl-status-pill " + meta.tone}>
              <i className={"gl-dot " + meta.tone} />
              {meta.short}
            </span>
          </div>

          <MockLayoutScene
            inspectActive={true}
            canInspect={meta.canInspect}
            onPickElement={(el) => {
              setPickedEl(el);
              if (tab === "notes" && el.linkedNoteId) setExpandedId(el.linkedNoteId);
              if (tab === "diagnostics" && el.linkedDiagId) setExpandedId(el.linkedDiagId);
            }}
          >
            <RectNotesOverlay dimmed={tab === "diagnostics"} />
            {meta.canInspect && <OutsideHighlight el={pickedEl} />}
          </MockLayoutScene>

          <div className="gl-hint">
            「レイアウト」タブ自体をなくし、注釈や診断カードの中にその要素の寸法・padding・font・color
            を自動で折り込みます。
          </div>
        </main>

        <aside className="gl-inspector">
          <div className="gl-tabs">
            <button
              type="button"
              className={tab === "notes" ? "is-active" : ""}
              onClick={() => {
                setTab("notes");
                setExpandedId("note-1");
              }}
            >
              <MessageSquare size={13} /> 注釈 ({MOCK_LAYOUT_NOTES.length})
            </button>
            <button
              type="button"
              className={tab === "diagnostics" ? "is-active" : ""}
              onClick={() => {
                setTab("diagnostics");
                setExpandedId("diag-1");
              }}
            >
              <Stethoscope size={13} /> 診断 ({MOCK_LAYOUT_DIAGS.length})
            </button>
          </div>

          <div className="gl-scroll">
            {!meta.canInspect && (
              <UnavailableBanner
                onSwitchSnapshot={() => {
                  setAvailability("snapshot");
                  flash("静止画＋DOM 解析に切り替えてカード内 CSS を復元しました");
                }}
                onShowBridge={() => flash("候補編集ダイアログでブリッジタグを確認できます")}
              />
            )}

            {tab === "notes"
              ? MOCK_LAYOUT_NOTES.map((n) => {
                  const el = elementById(n.elementId);
                  const open = expandedId === n.id;
                  return (
                    <div
                      key={n.id}
                      className={"gl-list-card" + (open ? " is-linked" : "")}
                      onClick={() => {
                        setExpandedId(n.id);
                        if (el) setPickedEl(el);
                      }}
                    >
                      <div className="gl-list-head">
                        <span className="gl-num" style={{ background: n.color }}>
                          {n.num}
                        </span>
                        <strong>{n.body}</strong>
                      </div>
                      {el && meta.canInspect && (
                        <div className="gl-inline-css">
                          <div className="gl-inline-css-head">
                            <ScanLine size={11} />
                            <code>
                              {el.selector} · {el.rect.width}×{el.rect.height}
                            </code>
                          </div>
                          {open && (
                            <div className="gl-inline-css-grid">
                              <span>display: {el.display}</span>
                              <span>pad: {el.padding}</span>
                              <span>font: {el.font}</span>
                              <span>color: {el.color}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              : MOCK_LAYOUT_DIAGS.map((d) => {
                  const el = elementById(d.elementId);
                  const open = expandedId === d.id;
                  return (
                    <div
                      key={d.id}
                      className={"gl-list-card diag " + d.severity + (open ? " is-linked" : "")}
                      onClick={() => {
                        setExpandedId(d.id);
                        if (el) setPickedEl(el);
                      }}
                    >
                      <div className="gl-check-row">
                        <span className={"gl-sev " + d.severity}>
                          {d.severity} / {d.kind}
                        </span>
                        {el && <span className="gl-link-pill">CSS 付随</span>}
                      </div>
                      <div className="gl-card-title">{d.title}</div>
                      <div className="gl-card-msg">{d.message}</div>
                      {el && meta.canInspect && (
                        <div className="gl-inline-css">
                          <div className="gl-inline-css-head">
                            <ScanLine size={11} />
                            <code>
                              {el.tag} · {el.rect.width}×{el.rect.height}
                            </code>
                          </div>
                          {open && (
                            <div className="gl-inline-css-grid">
                              <span>color: {el.color}</span>
                              <span>bg: {el.background}</span>
                              <span>font: {el.font}</span>
                              <span>pad: {el.padding}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
          </div>

          <div className="gl-dock-foot">
            <span>カード内 CSS ごとプロンプト出力</span>
            <button
              type="button"
              className="gl-btn gl-btn-primary"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(buildCoexistPrompt(MOCK_LAYOUT_DIAGS.slice(0, 2), pickedEl, true))
                  .catch(() => {});
                flash("CSS 付きの診断プロンプトをコピーしました");
              }}
            >
              <Copy size={12} /> コピー
            </button>
          </div>
        </aside>
      </div>
      {toast && <div className="gl-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案4: ホバー即時計測＋1行ミニバー展開（Alt / I トグル型）
 */
function GeminiLayoutProposal4() {
  const [availability, setAvailability] = useState<DomInspectAvailability>("same-origin");
  const [tab, setTab] = useState<"notes" | "diagnostics">("diagnostics");
  const [hoverInspect, setHoverInspect] = useState(true);
  const [lockedEl, setLockedEl] = useState<MockElementMeasure | null>(MOCK_ELEMENTS[0]);
  const [hoveredEl, setHoveredEl] = useState<MockElementMeasure | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [toast, setToast] = useState("");

  const meta = AVAILABILITY_META[availability];
  const activeEl = hoveredEl ?? lockedEl ?? MOCK_ELEMENTS[0];

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? "" : c)), 2000);
  }

  return (
    <div className="gl-shell">
      <GeminiLayoutStyles />
      <header className="gl-topbar">
        <div className="gl-brand">
          <span className="gl-origin-pill">Gemini 案4</span>
          <strong>ホバー即時計測 ＋ 1行ミニバー展開</strong>
        </div>
        <AvailabilitySwitch value={availability} onChange={setAvailability} />
      </header>

      <div className="gl-body">
        <main className="gl-stage">
          <div className="gl-card-head">
            <span className="gl-letter">A</span>
            <strong>チェックアウト画面</strong>
            <button
              type="button"
              className={"gl-mini-btn" + (hoverInspect ? " is-on" : "")}
              style={{ marginLeft: "auto" }}
              onClick={() => setHoverInspect((v) => !v)}
            >
              <ScanLine size={12} /> ホバー計測 {hoverInspect ? "ON" : "OFF"}
            </button>
          </div>

          <MockLayoutScene
            inspectActive={hoverInspect}
            canInspect={meta.canInspect}
            onHoverElement={(el) => setHoveredEl(el)}
            onPickElement={(el) => {
              setLockedEl(el);
              flash(`${el.selector} をロックしました`);
            }}
          >
            <RectNotesOverlay dimmed={tab === "diagnostics"} />
            {meta.canInspect && (
              <OutsideHighlight el={activeEl} locked={!hoveredEl && lockedEl?.id === activeEl.id} />
            )}
          </MockLayoutScene>

          {/* Compact 1-line summary bar below preview */}
          <div className="gl-minibar">
            {meta.canInspect ? (
              <>
                <div className="gl-minibar-row">
                  <span className="gl-minibar-tag">
                    {lockedEl?.id === activeEl.id && !hoveredEl ? (
                      <Lock size={11} />
                    ) : (
                      <Unlock size={11} />
                    )}
                    {activeEl.tag}
                  </span>
                  <code className="gl-minibar-sel">{activeEl.selector}</code>
                  <span className="gl-minibar-chip">
                    {activeEl.rect.width}×{activeEl.rect.height}
                  </span>
                  <span className="gl-minibar-chip">pad {activeEl.padding}</span>
                  <span className="gl-minibar-chip">{activeEl.font}</span>
                  <button
                    type="button"
                    className="gl-mini-btn"
                    style={{ marginLeft: "auto" }}
                    onClick={() => setExpanded((v) => !v)}
                  >
                    {expanded ? "折りたたむ" : "詳細・ボックス図"}
                  </button>
                </div>
                {expanded && (
                  <div className="gl-minibar-expand">
                    <div className="gl-boxmodel">
                      <div className="gl-bm-margin">
                        <span>margin: {activeEl.margin}</span>
                        <div className="gl-bm-pad">
                          <span>padding: {activeEl.padding}</span>
                          <div className="gl-bm-core">
                            {activeEl.rect.width} × {activeEl.rect.height}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="gl-kv-grid" style={{ flex: 1 }}>
                      <div>
                        <span>display / layout</span>
                        <strong>
                          {activeEl.display} ({activeEl.layout})
                        </strong>
                      </div>
                      <div>
                        <span>source</span>
                        <strong>{activeEl.source}</strong>
                      </div>
                      <div>
                        <span>color</span>
                        <strong className="gl-swatch-row">
                          <i style={{ background: activeEl.color }} />
                          {activeEl.color}
                        </strong>
                      </div>
                      <div>
                        <span>radius</span>
                        <strong>{activeEl.borderRadius}</strong>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="gl-minibar-row">
                <AlertTriangle size={14} color="#b45309" />
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  別オリジン・DOM 未接続のため計測不可
                </span>
                <button
                  type="button"
                  className="gl-btn gl-btn-primary"
                  style={{ marginLeft: "auto", height: 26 }}
                  onClick={() => {
                    setAvailability("snapshot");
                    flash("静止画＋DOM 解析に切り替えました");
                  }}
                >
                  <Camera size={12} /> 静止画＋DOM 解析に切替
                </button>
              </div>
            )}
          </div>
        </main>

        <aside className="gl-inspector">
          <div className="gl-tabs">
            <button
              type="button"
              className={tab === "notes" ? "is-active" : ""}
              onClick={() => setTab("notes")}
            >
              <MessageSquare size={13} /> 注釈 ({MOCK_LAYOUT_NOTES.length})
            </button>
            <button
              type="button"
              className={tab === "diagnostics" ? "is-active" : ""}
              onClick={() => setTab("diagnostics")}
            >
              <Stethoscope size={13} /> 診断 ({MOCK_LAYOUT_DIAGS.length})
            </button>
          </div>

          <div className="gl-scroll">
            {tab === "notes"
              ? MOCK_LAYOUT_NOTES.map((n) => (
                  <div
                    key={n.id}
                    className={"gl-list-card" + (activeEl.id === n.elementId ? " is-linked" : "")}
                    onClick={() => setLockedEl(elementById(n.elementId))}
                  >
                    <div className="gl-list-head">
                      <span className="gl-num" style={{ background: n.color }}>
                        {n.num}
                      </span>
                      <strong>{n.body}</strong>
                    </div>
                  </div>
                ))
              : MOCK_LAYOUT_DIAGS.map((d) => (
                  <div
                    key={d.id}
                    className={
                      "gl-list-card diag " +
                      d.severity +
                      (activeEl.id === d.elementId ? " is-linked" : "")
                    }
                    onMouseEnter={() => {
                      const el = elementById(d.elementId);
                      if (el) setHoveredEl(el);
                    }}
                    onMouseLeave={() => setHoveredEl(null)}
                    onClick={() => {
                      const el = elementById(d.elementId);
                      if (el) setLockedEl(el);
                    }}
                  >
                    <div className="gl-check-row">
                      <span className={"gl-sev " + d.severity}>
                        {d.severity} / {d.kind}
                      </span>
                      {d.elementId && (
                        <span className="gl-link-pill">
                          <Link2 size={10} /> 計測連動
                        </span>
                      )}
                    </div>
                    <div className="gl-card-title">{d.title}</div>
                    <div className="gl-card-msg">{d.message}</div>
                  </div>
                ))}
          </div>

          <div className="gl-dock-foot">
            <span>ロック中要素を添えて出力</span>
            <button
              type="button"
              className="gl-btn gl-btn-primary"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(buildCoexistPrompt(MOCK_LAYOUT_DIAGS.slice(0, 2), activeEl, true))
                  .catch(() => {});
                flash("ロック中レイアウト＋診断をコピーしました");
              }}
            >
              <Check size={12} /> コピー
            </button>
          </div>
        </aside>
      </div>
      {toast && <div className="gl-toast">{toast}</div>}
    </div>
  );
}

function GeminiLayoutStyles() {
  return (
    <style>{`
      .gl-shell {
        width: 100%;
        height: 100vh;
        display: flex;
        flex-direction: column;
        background: #f5f6f8;
        color: #1d1b29;
        font-family: system-ui, -apple-system, sans-serif;
        overflow: hidden;
      }
      .gl-topbar {
        height: 48px;
        flex-shrink: 0;
        background: #ffffff;
        border-bottom: 1px solid #e4e2ec;
        padding: 0 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .gl-brand {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        min-width: 0;
      }
      .gl-origin-pill {
        background: #ebe5fd;
        color: #5b38bf;
        font-size: 11px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .gl-avail-switch {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }
      .gl-avail-label {
        font-size: 11px;
        color: #6b677c;
        margin-right: 2px;
      }
      .gl-avail-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 25px;
        padding: 0 8px;
        border-radius: 999px;
        border: 1px solid #dcd9e7;
        background: #ffffff;
        font-size: 11px;
        font-weight: 600;
        color: #4f4b61;
        cursor: pointer;
      }
      .gl-avail-btn.is-active {
        background: #f1ecfe;
        border-color: #7652df;
        color: #5432b5;
      }
      .gl-avail-btn.is-active.tone-warn {
        background: #fef3c7;
        border-color: #d97706;
        color: #92400e;
      }
      .gl-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        display: inline-block;
        background: #16a34a;
      }
      .gl-dot.warn { background: #dc2626; }
      .gl-body {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 348px;
      }
      .gl-stage {
        padding: 12px 16px;
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .gl-card-head {
        display: flex;
        align-items: center;
        gap: 8px;
        background: #ffffff;
        border: 1px solid #e4e2ec;
        border-radius: 8px 8px 0 0;
        padding: 7px 11px;
        font-size: 12px;
        margin-bottom: -8px;
      }
      .gl-letter {
        width: 20px;
        height: 20px;
        border-radius: 5px;
        background: #282438;
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        display: grid;
        place-items: center;
      }
      .gl-status-pill {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 600;
        padding: 2px 8px;
        border-radius: 999px;
        background: #ecfdf3;
        color: #166534;
      }
      .gl-status-pill.warn {
        background: #fef2f2;
        color: #b91c1c;
      }
      .gl-rect-mark {
        position: absolute;
        border: 2px solid #7652df;
        border-radius: 3px;
        pointer-events: none;
      }
      .gl-rect-mark.is-dimmed { opacity: 0.25; border-style: dashed; }
      .gl-rect-pin {
        position: absolute;
        left: 8px;
        top: 0;
        transform: translateY(-60%);
        width: 19px;
        height: 19px;
        border-radius: 5px;
        border: 1.5px solid #fff;
        color: #fff;
        font-size: 10.5px;
        font-weight: 700;
        display: grid;
        place-items: center;
      }
      .gl-el-highlight {
        position: absolute;
        z-index: 4;
        outline: 2px solid #178cb0;
        background: rgba(33, 154, 187, 0.14);
        pointer-events: none;
      }
      .gl-el-tag {
        position: absolute;
        left: -2px;
        bottom: calc(100% + 2px);
        background: #137d9d;
        color: #ffffff;
        font: 600 10.5px/1.3 ui-monospace, monospace;
        padding: 2px 6px;
        border-radius: 3px 3px 0 0;
        white-space: nowrap;
      }
      .gl-dock-wrap {
        display: flex;
        justify-content: center;
        margin-top: 2px;
      }
      .gl-tool-dock {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #ffffff;
        border: 1px solid #dbd8e6;
        border-radius: 10px;
        padding: 4px 6px;
        box-shadow: 0 3px 10px rgba(32, 24, 56, 0.08);
      }
      .gl-dock-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 29px;
        padding: 0 10px;
        border-radius: 7px;
        border: none;
        background: transparent;
        color: #545066;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .gl-dock-btn.is-active {
        background: #ebe5fd;
        color: #5b38bf;
      }
      .gl-dock-btn.is-warn {
        background: #fef2f2;
        color: #b91c1c;
      }
      .gl-dock-sep {
        width: 1px;
        height: 18px;
        background: #e4e2ec;
        margin: 0 2px;
      }
      .gl-inspector {
        background: #ffffff;
        border-left: 1px solid #e4e2ec;
        display: flex;
        flex-direction: column;
        min-height: 0;
      }
      .gl-layout-slot {
        border-bottom: 1px solid #e4e2ec;
        background: #fbfafe;
      }
      .gl-slot-head {
        width: 100%;
        border: none;
        background: transparent;
        padding: 9px 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        cursor: pointer;
        color: #252236;
        font-size: 12px;
        font-weight: 700;
      }
      .gl-slot-title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .gl-slot-title code {
        font-size: 10.5px;
        background: #e8f5f9;
        color: #0e6985;
        padding: 1px 6px;
        border-radius: 4px;
      }
      .gl-warn-chip {
        font-size: 10px;
        background: #fee2e2;
        color: #b91c1c;
        padding: 1px 6px;
        border-radius: 999px;
      }
      .gl-slot-body {
        padding: 0 12px 10px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .gl-selector-line {
        display: flex;
        justify-content: space-between;
        gap: 6px;
        font-size: 10.5px;
        color: #6c687c;
      }
      .gl-selector-line code {
        color: #137d9d;
        font-weight: 600;
      }
      .gl-kv-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 5px;
      }
      .gl-kv-grid div {
        background: #ffffff;
        border: 1px solid #eceaf3;
        border-radius: 6px;
        padding: 4px 7px;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .gl-kv-grid span {
        font-size: 9.5px;
        color: #7c778f;
      }
      .gl-kv-grid strong {
        font-size: 11px;
        color: #262336;
        font-family: ui-monospace, monospace;
      }
      .gl-swatch-row {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .gl-swatch-row i,
      .gl-swatch {
        width: 10px;
        height: 10px;
        border-radius: 3px;
        border: 1px solid #cfd3dc;
        display: inline-block;
      }
      .gl-slot-actions {
        display: flex;
        gap: 6px;
      }
      .gl-mini-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 1px solid #dcd8e8;
        background: #ffffff;
        color: #3f3b52;
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .gl-mini-btn.is-on {
        background: #ebe5fd;
        border-color: #c2b2f5;
        color: #5b38bf;
      }
      .gl-unavail-card {
        background: #fffbeb;
        border: 1px solid #fde68a;
        border-radius: 8px;
        padding: 8px 10px;
        font-size: 11px;
        color: #78350f;
      }
      .gl-unavail-head {
        display: flex;
        align-items: center;
        gap: 5px;
        margin-bottom: 3px;
      }
      .gl-unavail-card p { margin: 0 0 7px; line-height: 1.4; }
      .gl-unavail-actions { display: flex; gap: 6px; flex-wrap: wrap; }
      .gl-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 5px;
        padding: 6px 8px;
        background: #faf9fd;
        border-bottom: 1px solid #eceaf3;
      }
      .gl-tabs button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 28px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: #656178;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .gl-tabs button.is-active {
        background: #ffffff;
        color: #5b38bf;
        box-shadow: 0 1px 3px rgba(32, 24, 56, 0.1);
      }
      .gl-scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 9px 10px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .gl-list-card {
        border: 1px solid #e6e4ef;
        border-radius: 8px;
        padding: 8px 9px;
        background: #ffffff;
        cursor: pointer;
      }
      .gl-list-card.diag { border-left: 3px solid #d97706; }
      .gl-list-card.diag.error { border-left-color: #d64e76; }
      .gl-list-card.is-linked {
        border-color: #b7a4f3;
        background: #faf8ff;
      }
      .gl-list-head {
        display: flex;
        align-items: flex-start;
        gap: 7px;
        font-size: 11.5px;
      }
      .gl-num {
        width: 19px;
        height: 19px;
        border-radius: 5px;
        color: #fff;
        font-size: 10.5px;
        font-weight: 700;
        display: grid;
        place-items: center;
        flex-shrink: 0;
      }
      .gl-check-row {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 10.5px;
      }
      .gl-sev {
        font-size: 9.5px;
        font-weight: 700;
        text-transform: uppercase;
        padding: 1px 5px;
        border-radius: 4px;
        background: #fef3c7;
        color: #b45309;
      }
      .gl-sev.error { background: #fde8ef; color: #be2a56; }
      .gl-link-pill {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 9.5px;
        font-weight: 700;
        color: #0e6985;
        background: #e8f5f9;
        padding: 1px 6px;
        border-radius: 999px;
      }
      .gl-card-title { font-size: 11.5px; font-weight: 700; margin-top: 3px; }
      .gl-card-msg { font-size: 10.5px; color: #615d73; margin-top: 1px; }
      .gl-dock-foot {
        border-top: 1px solid #e4e2ec;
        background: #faf9fd;
        padding: 8px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        color: #545066;
      }
      .gl-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 28px;
        padding: 0 10px;
        border-radius: 7px;
        border: 1px solid #d9d6e4;
        background: #ffffff;
        color: #2b273a;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .gl-btn-primary {
        background: #7652df;
        border-color: #7652df;
        color: #ffffff;
      }
      .gl-scene-wrap { position: relative; }
      .gl-hud {
        position: absolute;
        left: 12px;
        bottom: 12px;
        z-index: 12;
        width: 310px;
        background: rgba(255, 255, 255, 0.97);
        border: 1px solid #d7d3e6;
        border-radius: 10px;
        padding: 8px 10px;
        box-shadow: 0 8px 24px rgba(24, 18, 43, 0.16);
        backdrop-filter: blur(6px);
      }
      .gl-hud-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
      }
      .gl-hud-title {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font: 700 11px/1.2 ui-monospace, monospace;
        color: #137d9d;
      }
      .gl-hud-icons { display: flex; gap: 3px; }
      .gl-hud-icons button {
        border: none;
        background: transparent;
        color: #6b677c;
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 4px;
      }
      .gl-hud-icons button.is-on { color: #7652df; background: #ebe5fd; }
      .gl-hud-metrics {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px 8px;
        font-size: 10.5px;
      }
      .gl-hud-metrics b { color: #6c687c; font-weight: 600; margin-right: 3px; }
      .gl-hud-foot {
        margin-top: 7px;
        padding-top: 6px;
        border-top: 1px solid #eceaf3;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .gl-hud-src { font-size: 10px; color: #746f87; }
      .gl-hud-cta {
        border: none;
        background: #7652df;
        color: #fff;
        font-size: 10.5px;
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 5px;
        cursor: pointer;
      }
      .gl-hint {
        font-size: 11px;
        color: #656178;
        background: #ffffff;
        border: 1px solid #e5e3ee;
        border-radius: 7px;
        padding: 6px 10px;
      }
      .gl-inline-css {
        margin-top: 6px;
        padding: 6px 7px;
        border-radius: 6px;
        background: #f1f8fb;
        border: 1px solid #d4eaf2;
      }
      .gl-inline-css-head {
        display: flex;
        align-items: center;
        gap: 4px;
        color: #0e6985;
        font-size: 10.5px;
        font-weight: 700;
      }
      .gl-inline-css-grid {
        margin-top: 4px;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 3px 8px;
        font: 10px/1.35 ui-monospace, monospace;
        color: #294652;
      }
      .gl-minibar {
        background: #ffffff;
        border: 1px solid #dcd8eb;
        border-radius: 9px;
        padding: 7px 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .gl-minibar-row {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-wrap: wrap;
      }
      .gl-minibar-tag {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #137d9d;
        color: #fff;
        font: 700 10.5px/1.2 ui-monospace, monospace;
        padding: 2px 7px;
        border-radius: 5px;
      }
      .gl-minibar-sel { font-size: 11px; font-weight: 700; color: #262336; }
      .gl-minibar-chip {
        font: 10.5px/1.2 ui-monospace, monospace;
        background: #f3f2f8;
        color: #4c485e;
        padding: 2px 6px;
        border-radius: 5px;
      }
      .gl-minibar-expand {
        display: flex;
        gap: 10px;
        border-top: 1px solid #eceaf3;
        padding-top: 8px;
      }
      .gl-boxmodel {
        width: 190px;
        flex-shrink: 0;
        font: 9.5px/1.2 ui-monospace, monospace;
      }
      .gl-bm-margin {
        background: #fef3c7;
        border: 1px dashed #d97706;
        border-radius: 6px;
        padding: 5px;
        color: #92400e;
      }
      .gl-bm-pad {
        margin-top: 4px;
        background: #dcfce7;
        border: 1px dashed #16a34a;
        border-radius: 5px;
        padding: 5px;
        color: #166534;
      }
      .gl-bm-core {
        margin-top: 4px;
        background: #dbeafe;
        border: 1px solid #2563eb;
        border-radius: 4px;
        padding: 5px;
        text-align: center;
        font-weight: 700;
        color: #1e40af;
      }
      .gl-toast {
        position: fixed;
        right: 14px;
        bottom: 14px;
        background: #1f1c2e;
        color: #ffffff;
        padding: 7px 12px;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 600;
        z-index: 60;
      }
    `}</style>
  );
}
