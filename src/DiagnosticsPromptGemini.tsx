import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Layers2,
  ListChecks,
  MessageSquare,
  Plus,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Stethoscope,
  Terminal,
  X,
} from "lucide-react";
import {
  MOCK_DIAGNOSTICS,
  MOCK_RECT_ANNOTATIONS,
  MOCK_VIEWPORT,
  buildDiagnosticsPrompt,
  type MockDiagKind,
  type MockDiagnostic,
} from "./diagnosticsPromptData";
import { MockCheckoutScene } from "./diagnostics-prompt/MockCheckoutScene";

export const geminiProposalOptions = [
  {
    id: "gemini-1",
    name: "Gemini 案1 · タブ分離＋診断内チェック出力",
    summary:
      "診断ピンは診断タブ表示中だけ出現させ、チェック選択した項目を注釈化せずに直接コピー／モーダル連携する。",
  },
  {
    id: "gemini-2",
    name: "Gemini 案2 · 下部ミニ・トリアージバー型",
    summary:
      "四角形ツールを邪魔しない下部バーから診断フィルタ・枠オーバーレイ切替・即プロンプト出力を行う。",
  },
  {
    id: "gemini-3",
    name: "Gemini 案3 · プロンプト出力モーダル統合レイヤー型",
    summary:
      "既存の「プロンプト出力」モーダルを注釈／診断／両方のレイヤー選択に拡張し、画像焼き込みや Agent 送信と統一する。",
  },
  {
    id: "gemini-4",
    name: "Gemini 案4 · 種別グループ＋診断プロンプトトレイ型",
    summary:
      "Console / Network / A11y ごとに束ねて専用トレイへ追加。四角形と重なる項目は枠外マージンへ退避表示する。",
  },
] as const;

export type GeminiProposalId = (typeof geminiProposalOptions)[number]["id"];

function pctRect(r: { x: number; y: number; width: number; height: number }) {
  return {
    left: `${(r.x / MOCK_VIEWPORT.width) * 100}%`,
    top: `${(r.y / MOCK_VIEWPORT.height) * 100}%`,
    width: `${(r.width / MOCK_VIEWPORT.width) * 100}%`,
    height: `${(r.height / MOCK_VIEWPORT.height) * 100}%`,
  };
}

function RectMarksOverlay({ dimmed = false }: { dimmed?: boolean }) {
  return (
    <>
      {MOCK_RECT_ANNOTATIONS.map((m) => (
        <div
          key={m.id}
          className={"gp-rect-mark" + (dimmed ? " is-dimmed" : "")}
          style={{
            ...pctRect(m.rect),
            borderColor: m.color,
            background: dimmed ? "transparent" : `${m.color}12`,
          }}
        >
          <span className="gp-rect-pin" style={{ background: m.color }}>
            {m.num}
          </span>
        </div>
      ))}
    </>
  );
}

function DiagHighlightBox({ item }: { item: MockDiagnostic }) {
  if (!item.rect) return null;
  const isError = item.severity === "error";
  return (
    <div
      className={"gp-diag-highlight " + item.severity}
      style={pctRect(item.rect)}
      aria-label={`診断ハイライト ${item.title}`}
    >
      <span className="gp-diag-highlight-tag">
        {isError ? "ERR" : "WARN"} · {item.kind} · {item.rect.width}×{item.rect.height}
      </span>
    </div>
  );
}

export function GeminiProposalView({ mode }: { mode: GeminiProposalId }) {
  if (mode === "gemini-1") return <GeminiProposal1 />;
  if (mode === "gemini-2") return <GeminiProposal2 />;
  if (mode === "gemini-3") return <GeminiProposal3 />;
  return <GeminiProposal4 />;
}

/**
 * Gemini 案1: タブ分離＋診断内チェック出力
 * - 診断タブ表示中だけ診断ハイライト・ピンを出し、手描き四角形は薄いガイド表示に退避。
 * - 注釈タブに戻すと診断ピンが完全に消え、四角形 UI と 100% 干渉しない。
 */
function GeminiProposal1() {
  const [tab, setTab] = useState<"notes" | "diagnostics">("diagnostics");
  const [selectedIds, setSelectedIds] = useState<string[]>(["d1", "d2", "d4"]);
  const [hoveredId, setHoveredId] = useState<string | null>("d1");
  const [showPrompt, setShowPrompt] = useState(false);
  const [promotedIds, setPromotedIds] = useState<string[]>([]);
  const [toast, setToast] = useState("");

  const selectedItems = useMemo(
    () => MOCK_DIAGNOSTICS.filter((d) => selectedIds.includes(d.id)),
    [selectedIds],
  );
  const promptText = useMemo(() => buildDiagnosticsPrompt(selectedItems), [selectedItems]);
  const hovered = MOCK_DIAGNOSTICS.find((d) => d.id === hoveredId) ?? null;

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2000);
  }

  function toggleId(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <div className="gp-shell">
      <GeminiStyles />
      <header className="gp-topbar">
        <div className="gp-brand">
          <span className="gp-badge-origin">Gemini 案1</span>
          <strong>タブ分離 ＋ 診断内チェック出力</strong>
          <span className="gp-sub">
            診断タブ時のみハイライト表示 / 注釈タブでは四角形と完全分離
          </span>
        </div>
        <div className="gp-top-actions">
          <button
            type="button"
            className="gp-btn"
            onClick={() => setTab((t) => (t === "diagnostics" ? "notes" : "diagnostics"))}
          >
            {tab === "diagnostics" ? "注釈タブで四角形を確認" : "診断タブへ戻る"}
          </button>
          <button
            type="button"
            className="gp-btn gp-btn-primary"
            onClick={() => setShowPrompt(true)}
          >
            <Code2 size={14} /> プロンプト出力
          </button>
        </div>
      </header>

      <div className="gp-body">
        <main className="gp-stage">
          <div className="gp-card-head">
            <span className="gp-letter">A</span>
            <strong>チェックアウト画面</strong>
            <span className="gp-pill-state">
              {tab === "diagnostics"
                ? "診断レイヤー表示中（四角形は半透明退避）"
                : "注釈レイヤー表示中（診断ピン非表示）"}
            </span>
          </div>
          <MockCheckoutScene>
            <RectMarksOverlay dimmed={tab === "diagnostics"} />
            {tab === "diagnostics" && hovered && <DiagHighlightBox item={hovered} />}
            {tab === "diagnostics" &&
              MOCK_DIAGNOSTICS.filter((d) => d.rect).map((d) => {
                const checked = selectedIds.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={
                      "gp-diag-dot " +
                      d.severity +
                      (checked ? " is-checked" : "") +
                      (hoveredId === d.id ? " is-active" : "")
                    }
                    style={{
                      left: `${((d.rect!.x + d.rect!.width) / MOCK_VIEWPORT.width) * 100}%`,
                      top: `${(d.rect!.y / MOCK_VIEWPORT.height) * 100}%`,
                    }}
                    onMouseEnter={() => setHoveredId(d.id)}
                    onClick={() => toggleId(d.id)}
                    title={`${d.title}（クリックでプロンプト対象を切替）`}
                  >
                    {checked ? <Check size={10} /> : "!"}
                  </button>
                );
              })}
          </MockCheckoutScene>
          <div className="gp-foot-note">
            <span>
              ポイント: 四角形 #1 と診断 d1 は同座標ですが、タブ切替で操作対象を分離。
              診断ドットは右肩オフセット配置で左上の番号ピンと衝突しません。
            </span>
          </div>
        </main>

        <aside className="gp-inspector">
          <div className="gp-tabs">
            <button
              type="button"
              className={tab === "notes" ? "is-active" : ""}
              onClick={() => setTab("notes")}
            >
              <MessageSquare size={13} /> 注釈 ({MOCK_RECT_ANNOTATIONS.length + promotedIds.length})
            </button>
            <button
              type="button"
              className={tab === "diagnostics" ? "is-active" : ""}
              onClick={() => setTab("diagnostics")}
            >
              <Stethoscope size={13} /> 診断 ({MOCK_DIAGNOSTICS.length})
            </button>
          </div>

          {tab === "notes" ? (
            <div className="gp-panel-scroll">
              <div className="gp-info-banner">
                診断ピンを自動非表示にしているため、四角形のリサイズや接続線がそのまま操作できます。
              </div>
              {MOCK_RECT_ANNOTATIONS.map((m) => (
                <div key={m.id} className="gp-note-item">
                  <span className="gp-note-num" style={{ background: m.color }}>
                    {m.num}
                  </span>
                  <div>
                    <div className="gp-note-body">{m.body}</div>
                    <div className="gp-note-meta">四角形 · 未出力</div>
                  </div>
                </div>
              ))}
              {promotedIds.map((id, i) => {
                const d = MOCK_DIAGNOSTICS.find((x) => x.id === id);
                if (!d) return null;
                return (
                  <div key={id} className="gp-note-item">
                    <span className="gp-note-num" style={{ background: "#d64e76" }}>
                      {MOCK_RECT_ANNOTATIONS.length + i + 1}
                    </span>
                    <div>
                      <div className="gp-note-body">
                        [{d.severity.toUpperCase()}/{d.kind}] {d.title}
                      </div>
                      <div className="gp-note-meta">診断から昇格 · 未出力</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <div className="gp-diag-toolbar">
                <button
                  type="button"
                  className="gp-chip"
                  onClick={() =>
                    setSelectedIds(
                      MOCK_DIAGNOSTICS.filter((d) => d.severity === "error").map((d) => d.id),
                    )
                  }
                >
                  Error のみ (3)
                </button>
                <button
                  type="button"
                  className="gp-chip"
                  onClick={() => setSelectedIds(MOCK_DIAGNOSTICS.map((d) => d.id))}
                >
                  すべて選択
                </button>
                <button type="button" className="gp-chip" onClick={() => setSelectedIds([])}>
                  解除
                </button>
              </div>
              <div className="gp-panel-scroll">
                {MOCK_DIAGNOSTICS.map((d) => {
                  const checked = selectedIds.includes(d.id);
                  const promoted = promotedIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      className={
                        "gp-diag-row " +
                        d.severity +
                        (hoveredId === d.id ? " is-hovered" : "") +
                        (checked ? " is-selected" : "")
                      }
                      onMouseEnter={() => setHoveredId(d.id)}
                    >
                      <label className="gp-diag-check">
                        <input type="checkbox" checked={checked} onChange={() => toggleId(d.id)} />
                        <span className={"gp-sev-tag " + d.severity}>
                          {d.severity} / {d.kind}
                        </span>
                        {d.overlapsRectId && <span className="gp-overlap-chip">枠と重複</span>}
                      </label>
                      <div className="gp-diag-title">{d.title}</div>
                      <div className="gp-diag-msg">{d.message}</div>
                      <div className="gp-diag-row-foot">
                        <code>{d.selector ?? d.source ?? "画面全体"}</code>
                        <button
                          type="button"
                          className="gp-link-btn"
                          disabled={promoted}
                          onClick={() => {
                            setPromotedIds((p) => (p.includes(d.id) ? p : [...p, d.id]));
                            flash("補足コメント用に注釈へ昇格しました");
                          }}
                        >
                          {promoted ? "注釈済み" : "+ 注釈に昇格"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="gp-sticky-dock">
                <div className="gp-dock-summary">
                  <strong>{selectedItems.length} 件</strong>を選択中（注釈・カンバン非破壊）
                </div>
                <div className="gp-dock-actions">
                  <button
                    type="button"
                    className="gp-btn gp-btn-primary"
                    disabled={selectedItems.length === 0}
                    onClick={() => {
                      void navigator.clipboard?.writeText(promptText).catch(() => {});
                      flash(`${selectedItems.length} 件の診断プロンプトをコピーしました`);
                    }}
                  >
                    <Copy size={13} /> 即コピー
                  </button>
                  <button
                    type="button"
                    className="gp-btn"
                    disabled={selectedItems.length === 0}
                    onClick={() => setShowPrompt(true)}
                  >
                    <Terminal size={13} /> 確認・送信
                  </button>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {showPrompt && (
        <div className="gp-modal-backdrop" onClick={() => setShowPrompt(false)}>
          <div className="gp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gp-modal-head">
              <strong>診断プロンプト出力（選択 {selectedItems.length} 件）</strong>
              <button type="button" className="gp-icon-btn" onClick={() => setShowPrompt(false)}>
                <X size={15} />
              </button>
            </div>
            <textarea readOnly value={promptText} rows={10} />
            <div className="gp-modal-foot">
              <button
                type="button"
                className="gp-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(promptText).catch(() => {});
                  flash("クリップボードにコピーしました");
                }}
              >
                <Copy size={14} /> 本文をコピー
              </button>
              <button
                type="button"
                className="gp-btn gp-btn-primary"
                onClick={() => {
                  setShowPrompt(false);
                  flash("Agent へ診断プロンプトを送信しました");
                }}
              >
                <Send size={14} /> Agent に送信
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="gp-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案2: 下部ミニ・トリアージバー型
 * - 既存のツールバー（選択・四角形・矢印）と競合しないよう、
 *   プレビュー直下にコンパクトな診断トリアージバーを配置。
 * - ピンを画面に常設せず、選択した診断1件だけを外側ラベル枠で表示。
 */
function GeminiProposal2() {
  const [kindFilter, setKindFilter] = useState<"all" | MockDiagKind>("all");
  const [showLocation, setShowLocation] = useState(true);
  const [showRects, setShowRects] = useState(true);
  const [pickedIds, setPickedIds] = useState<string[]>(["d1", "d4"]);
  const [focusId, setFocusId] = useState<string>("d1");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [toast, setToast] = useState("");

  const filtered = useMemo(
    () =>
      kindFilter === "all"
        ? MOCK_DIAGNOSTICS
        : MOCK_DIAGNOSTICS.filter((d) => d.kind === kindFilter),
    [kindFilter],
  );
  const pickedItems = useMemo(
    () => MOCK_DIAGNOSTICS.filter((d) => pickedIds.includes(d.id)),
    [pickedIds],
  );
  const focused = MOCK_DIAGNOSTICS.find((d) => d.id === focusId) ?? null;
  const promptText = useMemo(() => buildDiagnosticsPrompt(pickedItems), [pickedItems]);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2000);
  }

  return (
    <div className="gp-shell">
      <GeminiStyles />
      <header className="gp-topbar">
        <div className="gp-brand">
          <span className="gp-badge-origin">Gemini 案2</span>
          <strong>下部ミニ・トリアージバー型</strong>
          <span className="gp-sub">
            常駐ピン廃止・選択中の1件だけ外側ラベル強調・下部バーから即出力
          </span>
        </div>
        <div className="gp-top-actions">
          <button type="button" className="gp-btn" onClick={() => setShowRects((v) => !v)}>
            {showRects ? <Eye size={14} /> : <EyeOff size={14} />}
            四角形注釈 {showRects ? "表示" : "非表示"}
          </button>
        </div>
      </header>

      <div className="gp-body">
        <main className="gp-stage">
          <div className="gp-card-head">
            <span className="gp-letter">A</span>
            <strong>チェックアウト画面</strong>
            <span className="gp-pill-state">ピン非表示で四角形操作を最優先</span>
          </div>

          <MockCheckoutScene>
            {showRects && <RectMarksOverlay />}
            {showLocation && focused && <DiagHighlightBox item={focused} />}
          </MockCheckoutScene>

          {/* Compact floating triage bar below preview */}
          <div className="gp-triage-bar">
            <div className="gp-triage-left">
              <span className="gp-triage-title">
                <Stethoscope size={14} /> 診断 {MOCK_DIAGNOSTICS.length}
              </span>
              {(["all", "console", "network", "a11y"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={"gp-chip" + (kindFilter === k ? " is-active" : "")}
                  onClick={() => setKindFilter(k)}
                >
                  {k === "all" ? "すべて" : k}
                </button>
              ))}
              <button
                type="button"
                className={"gp-chip" + (showLocation ? " is-active" : "")}
                onClick={() => setShowLocation((v) => !v)}
              >
                <Square size={11} /> 位置枠 {showLocation ? "ON" : "OFF"}
              </button>
            </div>
            <div className="gp-triage-right">
              <button
                type="button"
                className="gp-btn"
                onClick={() => setPreviewOpen((v) => !v)}
                disabled={pickedItems.length === 0}
              >
                <Terminal size={13} /> {previewOpen ? "プレビュー閉じる" : "プロンプト確認"}
              </button>
              <button
                type="button"
                className="gp-btn gp-btn-primary"
                disabled={pickedItems.length === 0}
                onClick={() => {
                  void navigator.clipboard?.writeText(promptText).catch(() => {});
                  flash(`選んだ ${pickedItems.length} 件の診断プロンプトをコピーしました`);
                }}
              >
                <Copy size={13} /> 選択 {pickedItems.length} 件を出力
              </button>
            </div>
          </div>

          {previewOpen && (
            <div className="gp-inline-preview">
              <div className="gp-inline-preview-head">
                <strong>生成された診断プロンプト</strong>
                <span>四角形注釈とは独立したクリーンな本文</span>
              </div>
              <pre>{promptText}</pre>
            </div>
          )}
        </main>

        <aside className="gp-inspector">
          <div className="gp-inspector-head">
            <ListChecks size={15} />
            <strong>診断トリアージ ({filtered.length})</strong>
          </div>
          <div className="gp-panel-scroll">
            {filtered.map((d) => {
              const picked = pickedIds.includes(d.id);
              const isFocus = focusId === d.id;
              return (
                <div
                  key={d.id}
                  className={
                    "gp-diag-row " +
                    d.severity +
                    (isFocus ? " is-hovered" : "") +
                    (picked ? " is-selected" : "")
                  }
                  onClick={() => setFocusId(d.id)}
                >
                  <div className="gp-diag-check">
                    <input
                      type="checkbox"
                      checked={picked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() =>
                        setPickedIds((prev) =>
                          prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                        )
                      }
                    />
                    <span className={"gp-sev-tag " + d.severity}>
                      {d.severity} / {d.kind}
                    </span>
                    {!d.rect && <span className="gp-nodom-chip">DOMなし</span>}
                  </div>
                  <div className="gp-diag-title">{d.title}</div>
                  <div className="gp-diag-msg">{d.message}</div>
                </div>
              );
            })}
          </div>
        </aside>
      </div>
      {toast && <div className="gp-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案3: プロンプト出力モーダル統合レイヤー型
 * - 普段のキャンバスは一切複雑にせず、既存の「プロンプト出力」モーダル内で
 *   「注釈のみ / 診断のみ / 注釈＋診断」と個別診断のチェックを統合。
 */
function GeminiProposal3() {
  const [layer, setLayer] = useState<"annotations" | "diagnostics" | "both">("diagnostics");
  const [checkedDiagIds, setCheckedDiagIds] = useState<string[]>(["d1", "d2", "d4"]);
  const [bakeDiagMarkers, setBakeDiagMarkers] = useState(true);
  const [toast, setToast] = useState("");

  const selectedDiagnostics = useMemo(
    () => MOCK_DIAGNOSTICS.filter((d) => checkedDiagIds.includes(d.id)),
    [checkedDiagIds],
  );
  const promptText = useMemo(
    () =>
      buildDiagnosticsPrompt(layer === "annotations" ? [] : selectedDiagnostics, {
        includeAnnotations: layer !== "diagnostics",
        annotations: MOCK_RECT_ANNOTATIONS,
        includeScreenshotNote: true,
      }),
    [layer, selectedDiagnostics],
  );

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2000);
  }

  return (
    <div className="gp-shell">
      <GeminiStyles />
      <header className="gp-topbar">
        <div className="gp-brand">
          <span className="gp-badge-origin">Gemini 案3</span>
          <strong>プロンプト出力モーダル統合レイヤー型</strong>
          <span className="gp-sub">
            出力モーダルに「注釈 / 診断 / 両方」切替を集約し、スクショ添付・Agent 送信と完全統一
          </span>
        </div>
      </header>

      <div className="gp-modal-workspace">
        <div className="gp-export-sheet">
          <div className="gp-export-sheet-head">
            <div>
              <strong style={{ fontSize: 15 }}>プロンプト出力</strong>
              <span className="gp-sub" style={{ marginLeft: 10 }}>
                診断タブの「診断を出力」からもこのタブが直接開きます
              </span>
            </div>
            <div className="gp-seg-control" role="tablist" aria-label="出力レイヤー">
              <button
                type="button"
                className={layer === "annotations" ? "is-active" : ""}
                onClick={() => setLayer("annotations")}
              >
                <Square size={12} /> 注釈のみ ({MOCK_RECT_ANNOTATIONS.length})
              </button>
              <button
                type="button"
                className={layer === "diagnostics" ? "is-active" : ""}
                onClick={() => setLayer("diagnostics")}
              >
                <Stethoscope size={12} /> 診断のみ ({selectedDiagnostics.length})
              </button>
              <button
                type="button"
                className={layer === "both" ? "is-active" : ""}
                onClick={() => setLayer("both")}
              >
                <Layers2 size={12} /> 注釈 ＋ 診断
              </button>
            </div>
          </div>

          <div className="gp-export-grid">
            {/* Left: Export image preview */}
            <div className="gp-export-left">
              <div className="gp-section-label">
                <span>出力される比較画像プレビュー</span>
                {layer !== "annotations" && (
                  <label className="gp-inline-toggle">
                    <input
                      type="checkbox"
                      checked={bakeDiagMarkers}
                      onChange={(e) => setBakeDiagMarkers(e.target.checked)}
                    />
                    画像に診断枠を焼き込む
                  </label>
                )}
              </div>
              <MockCheckoutScene>
                {layer !== "diagnostics" && <RectMarksOverlay />}
                {layer !== "annotations" &&
                  bakeDiagMarkers &&
                  selectedDiagnostics
                    .filter((d) => d.rect)
                    .map((d) => <DiagHighlightBox key={d.id} item={d} />)}
              </MockCheckoutScene>
              <div className="gp-foot-note">
                <span>
                  {layer === "diagnostics"
                    ? "「診断のみ」なら手描き四角形が画像に入らないため、Agent が診断箇所だけに集中できます。"
                    : layer === "both"
                      ? "「注釈＋診断」は四角形注釈と選択診断を1回の送信でまとめて渡せます。"
                      : "従来の注釈のみの出力と同じ見た目です。"}
                </span>
              </div>
            </div>

            {/* Right: Selective diagnostics + live prompt */}
            <div className="gp-export-right">
              {layer !== "annotations" && (
                <div className="gp-export-diag-box">
                  <div className="gp-section-label">
                    <span>含める自動診断 ({selectedDiagnostics.length} / 6)</span>
                    <button
                      type="button"
                      className="gp-link-btn"
                      onClick={() =>
                        setCheckedDiagIds(
                          checkedDiagIds.length === MOCK_DIAGNOSTICS.length
                            ? MOCK_DIAGNOSTICS.filter((d) => d.severity === "error").map(
                                (d) => d.id,
                              )
                            : MOCK_DIAGNOSTICS.map((d) => d.id),
                        )
                      }
                    >
                      {checkedDiagIds.length === MOCK_DIAGNOSTICS.length
                        ? "Error だけに絞る"
                        : "すべて含める"}
                    </button>
                  </div>
                  <div className="gp-mini-diag-list">
                    {MOCK_DIAGNOSTICS.map((d) => {
                      const on = checkedDiagIds.includes(d.id);
                      return (
                        <label key={d.id} className={"gp-mini-diag" + (on ? " is-on" : "")}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setCheckedDiagIds((prev) =>
                                prev.includes(d.id)
                                  ? prev.filter((x) => x !== d.id)
                                  : [...prev, d.id],
                              )
                            }
                          />
                          <span className={"gp-sev-dot " + d.severity} />
                          <span className="gp-mini-diag-text">{d.title}</span>
                          <span className="gp-mini-kind">{d.kind}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="gp-section-label" style={{ marginTop: 8 }}>
                <span>
                  <Terminal size={13} /> Agent へのプロンプト
                </span>
              </div>
              <textarea className="gp-export-textarea" readOnly value={promptText} />

              <div className="gp-export-actions">
                <button
                  type="button"
                  className="gp-btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(promptText).catch(() => {});
                    flash("プロンプト本文をコピーしました");
                  }}
                >
                  <Copy size={14} /> 本文をコピー
                </button>
                <button
                  type="button"
                  className="gp-btn gp-btn-primary"
                  onClick={() => flash("画像＋プロンプトを接続中の Agent に送信しました")}
                >
                  <Sparkles size={14} /> Agent に直接送信 (MCP)
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      {toast && <div className="gp-toast">{toast}</div>}
    </div>
  );
}

/**
 * Gemini 案4: 種別グループ＋診断プロンプトトレイ型
 * - Console / Network / A11y ごとに整理し、直したいものだけ「プロンプトトレイ」に投入。
 * - 四角形と重なる診断は、四角形の外周（右外マージン）に連結バッジで退避表示。
 */
function GeminiProposal4() {
  const [trayIds, setTrayIds] = useState<string[]>(["d1", "d4"]);
  const [activeId, setActiveId] = useState<string | null>("d1");
  const [overlayOn, setOverlayOn] = useState(true);
  const [trayOpen, setTrayOpen] = useState(true);
  const [toast, setToast] = useState("");

  const groups: { kind: MockDiagKind; label: string; desc: string }[] = [
    { kind: "network", label: "Network (API 失敗)", desc: "画面外の通信エラー" },
    { kind: "console", label: "Console (JS 例外)", desc: "ランタイム・警告" },
    { kind: "a11y", label: "A11y (アクセシビリティ)", desc: "要素に紐づく UI 改善" },
  ];

  const trayItems = useMemo(
    () => MOCK_DIAGNOSTICS.filter((d) => trayIds.includes(d.id)),
    [trayIds],
  );
  const promptText = useMemo(() => buildDiagnosticsPrompt(trayItems), [trayItems]);
  const activeItem = MOCK_DIAGNOSTICS.find((d) => d.id === activeId) ?? null;

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2000);
  }

  function toggleTray(id: string) {
    setTrayIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function addGroup(kind: MockDiagKind) {
    const ids = MOCK_DIAGNOSTICS.filter((d) => d.kind === kind).map((d) => d.id);
    setTrayIds((prev) => Array.from(new Set([...prev, ...ids])));
    flash(`${kind} グループをトレイに追加しました`);
  }

  return (
    <div className="gp-shell">
      <GeminiStyles />
      <header className="gp-topbar">
        <div className="gp-brand">
          <span className="gp-badge-origin">Gemini 案4</span>
          <strong>種別グループ ＋ 診断プロンプトトレイ型</strong>
          <span className="gp-sub">
            重複する診断は四角形の外周に連結バッジ表示・専用トレイに貯めて一括出力
          </span>
        </div>
        <div className="gp-top-actions">
          <button type="button" className="gp-btn" onClick={() => setOverlayOn((v) => !v)}>
            <SlidersHorizontal size={13} /> 診断オーバーレイ {overlayOn ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            className="gp-btn gp-btn-primary"
            onClick={() => setTrayOpen((v) => !v)}
          >
            <Terminal size={13} /> 診断トレイ ({trayItems.length})
          </button>
        </div>
      </header>

      <div className="gp-body">
        <main className="gp-stage">
          <div className="gp-card-head">
            <span className="gp-letter">A</span>
            <strong>チェックアウト画面</strong>
            <span className="gp-pill-state">
              四角形と重なる診断は右下外に退避バッジ表示（ピン同士が重ならない）
            </span>
          </div>

          <MockCheckoutScene>
            <RectMarksOverlay />
            {overlayOn && activeItem && <DiagHighlightBox item={activeItem} />}
            {overlayOn &&
              MOCK_DIAGNOSTICS.filter((d) => d.rect).map((d) => {
                const inTray = trayIds.includes(d.id);
                const overlapRect = d.overlapsRectId
                  ? MOCK_RECT_ANNOTATIONS.find((m) => m.id === d.overlapsRectId)?.rect
                  : null;
                const anchorLeft = overlapRect
                  ? ((overlapRect.x + overlapRect.width) / MOCK_VIEWPORT.width) * 100
                  : ((d.rect!.x + d.rect!.width) / MOCK_VIEWPORT.width) * 100;
                const anchorTop = overlapRect
                  ? ((overlapRect.y + overlapRect.height) / MOCK_VIEWPORT.height) * 100
                  : (d.rect!.y / MOCK_VIEWPORT.height) * 100;
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={
                      "gp-docked-chip " +
                      d.severity +
                      (inTray ? " is-in-tray" : "") +
                      (overlapRect ? " is-docked-bottom" : "")
                    }
                    style={{ left: `${anchorLeft}%`, top: `${anchorTop}%` }}
                    onMouseEnter={() => setActiveId(d.id)}
                    onClick={() => toggleTray(d.id)}
                  >
                    <AlertTriangle size={10} />
                    <span>{d.kind}</span>
                    {inTray ? <Check size={10} /> : <Plus size={10} />}
                  </button>
                );
              })}
          </MockCheckoutScene>

          {trayOpen && (
            <div className="gp-tray-card">
              <div className="gp-tray-head">
                <strong>診断プロンプトトレイ ({trayItems.length} 件)</strong>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="gp-btn"
                    disabled={trayItems.length === 0}
                    onClick={() => setTrayIds([])}
                  >
                    空にする
                  </button>
                  <button
                    type="button"
                    className="gp-btn gp-btn-primary"
                    disabled={trayItems.length === 0}
                    onClick={() => {
                      void navigator.clipboard?.writeText(promptText).catch(() => {});
                      flash(`トレイの ${trayItems.length} 件をプロンプト出力しました`);
                    }}
                  >
                    <Copy size={13} /> トレイをコピー
                  </button>
                </div>
              </div>
              <pre className="gp-tray-pre">{promptText}</pre>
            </div>
          )}
        </main>

        <aside className="gp-inspector">
          <div className="gp-inspector-head">
            <Stethoscope size={15} />
            <strong>種別ごとの診断</strong>
          </div>
          <div className="gp-panel-scroll">
            {groups.map((g) => {
              const items = MOCK_DIAGNOSTICS.filter((d) => d.kind === g.kind);
              return (
                <div key={g.kind} className="gp-group-card">
                  <div className="gp-group-head">
                    <div>
                      <strong>{g.label}</strong>
                      <div className="gp-group-desc">{g.desc}</div>
                    </div>
                    <button type="button" className="gp-chip" onClick={() => addGroup(g.kind)}>
                      + 一括追加
                    </button>
                  </div>
                  {items.map((d) => {
                    const inTray = trayIds.includes(d.id);
                    return (
                      <div
                        key={d.id}
                        className={"gp-group-item" + (activeId === d.id ? " is-active" : "")}
                        onMouseEnter={() => setActiveId(d.id)}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="gp-group-item-title">
                            <span className={"gp-sev-dot " + d.severity} />
                            <span>{d.title}</span>
                          </div>
                          <div className="gp-group-item-meta">
                            {d.selector ?? d.source ?? "画面全体"}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={"gp-tray-toggle" + (inTray ? " is-in" : "")}
                          onClick={() => toggleTray(d.id)}
                        >
                          {inTray ? "トレイ済" : "+ 追加"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </aside>
      </div>
      {toast && <div className="gp-toast">{toast}</div>}
    </div>
  );
}

function GeminiStyles() {
  return (
    <style>{`
      .gp-shell {
        width: 100%;
        height: 100vh;
        display: flex;
        flex-direction: column;
        background: #f5f6f8;
        color: #1d1b29;
        font-family: system-ui, -apple-system, sans-serif;
        overflow: hidden;
      }
      .gp-topbar {
        height: 50px;
        flex-shrink: 0;
        background: #ffffff;
        border-bottom: 1px solid #e4e2ec;
        padding: 0 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .gp-brand {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .gp-badge-origin {
        background: #ebe5fd;
        color: #5b38bf;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .gp-sub {
        font-size: 11.5px;
        color: #6b677c;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .gp-top-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .gp-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 30px;
        padding: 0 11px;
        border-radius: 7px;
        border: 1px solid #d9d6e4;
        background: #ffffff;
        color: #2b273a;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .gp-btn:hover:not(:disabled) { background: #f4f2fa; }
      .gp-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .gp-btn-primary {
        background: #7652df;
        border-color: #7652df;
        color: #ffffff;
      }
      .gp-btn-primary:hover:not(:disabled) { background: #6441cc; }
      .gp-body {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 340px;
      }
      .gp-stage {
        padding: 14px 18px;
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .gp-card-head {
        display: flex;
        align-items: center;
        gap: 8px;
        background: #ffffff;
        border: 1px solid #e4e2ec;
        border-radius: 8px 8px 0 0;
        padding: 8px 12px;
        font-size: 12.5px;
        margin-bottom: -10px;
      }
      .gp-letter {
        width: 20px;
        height: 20px;
        border-radius: 5px;
        background: #282438;
        color: #ffffff;
        display: grid;
        place-items: center;
        font-size: 11px;
        font-weight: 700;
      }
      .gp-pill-state {
        margin-left: auto;
        font-size: 11px;
        color: #5b38bf;
        background: #f2eefc;
        padding: 2px 8px;
        border-radius: 999px;
      }
      .gp-rect-mark {
        position: absolute;
        border: 2px solid #7652df;
        border-radius: 3px;
        pointer-events: none;
        transition: opacity 0.15s ease;
      }
      .gp-rect-mark.is-dimmed {
        opacity: 0.28;
        border-style: dashed;
      }
      .gp-rect-pin {
        position: absolute;
        left: 8px;
        top: 0;
        transform: translateY(-60%);
        width: 20px;
        height: 20px;
        border-radius: 6px;
        border: 1.5px solid #ffffff;
        color: #ffffff;
        font-size: 11px;
        font-weight: 700;
        display: grid;
        place-items: center;
        box-shadow: 0 1px 4px rgba(35, 26, 64, 0.22);
      }
      .gp-diag-highlight {
        position: absolute;
        z-index: 4;
        outline: 2px solid #178cb0;
        background: rgba(33, 154, 187, 0.14);
        pointer-events: none;
      }
      .gp-diag-highlight.error {
        outline-color: #d64e76;
        background: rgba(214, 78, 118, 0.12);
      }
      .gp-diag-highlight-tag {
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
      .gp-diag-highlight.error .gp-diag-highlight-tag {
        background: #c83d66;
      }
      .gp-diag-dot {
        position: absolute;
        z-index: 5;
        transform: translate(-50%, -50%);
        width: 22px;
        height: 22px;
        border-radius: 999px;
        border: 2px solid #ffffff;
        background: #d97706;
        color: #ffffff;
        font-size: 11px;
        font-weight: 800;
        display: grid;
        place-items: center;
        cursor: pointer;
        box-shadow: 0 2px 6px rgba(24, 18, 43, 0.25);
      }
      .gp-diag-dot.error { background: #d64e76; }
      .gp-diag-dot.is-checked { box-shadow: 0 0 0 2px #7652df, 0 2px 6px rgba(24, 18, 43, 0.25); }
      .gp-docked-chip {
        position: absolute;
        z-index: 6;
        transform: translate(-100%, -100%);
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 7px;
        border-radius: 999px;
        border: 1.5px solid #ffffff;
        background: #d97706;
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 2px 6px rgba(20, 16, 36, 0.22);
      }
      .gp-docked-chip.is-docked-bottom {
        transform: translate(-100%, 4px);
      }
      .gp-docked-chip.error { background: #d64e76; }
      .gp-docked-chip.is-in-tray {
        background: #5b38bf;
      }
      .gp-foot-note {
        font-size: 11.5px;
        color: #656178;
        background: #ffffff;
        border: 1px solid #e5e3ee;
        border-radius: 7px;
        padding: 7px 11px;
      }
      .gp-inspector {
        background: #ffffff;
        border-left: 1px solid #e4e2ec;
        display: flex;
        flex-direction: column;
        min-height: 0;
      }
      .gp-inspector-head {
        padding: 11px 14px;
        border-bottom: 1px solid #eceaf3;
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 13px;
      }
      .gp-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        border-bottom: 1px solid #eceaf3;
        padding: 6px 8px;
        gap: 6px;
        background: #faf9fd;
      }
      .gp-tabs button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 30px;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: #656178;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .gp-tabs button.is-active {
        background: #ffffff;
        color: #5b38bf;
        box-shadow: 0 1px 3px rgba(32, 24, 56, 0.1);
      }
      .gp-diag-toolbar {
        padding: 8px 10px;
        border-bottom: 1px solid #f0eef6;
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .gp-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        font-weight: 600;
        padding: 3px 8px;
        border-radius: 999px;
        border: 1px solid #dcd9e7;
        background: #ffffff;
        color: #4a465c;
        cursor: pointer;
      }
      .gp-chip.is-active {
        background: #ebe5fd;
        border-color: #c5b5f6;
        color: #5b38bf;
      }
      .gp-panel-scroll {
        flex: 1;
        overflow: auto;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .gp-info-banner {
        font-size: 11.5px;
        color: #136884;
        background: #eef8fb;
        border: 1px solid #cce7f0;
        border-radius: 7px;
        padding: 8px 10px;
      }
      .gp-note-item {
        display: flex;
        gap: 9px;
        padding: 9px 10px;
        border: 1px solid #e7e5f0;
        border-radius: 8px;
        background: #fcfbfd;
      }
      .gp-note-num {
        width: 20px;
        height: 20px;
        border-radius: 6px;
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        display: grid;
        place-items: center;
        flex-shrink: 0;
      }
      .gp-note-body { font-size: 12px; font-weight: 600; }
      .gp-note-meta { font-size: 10.5px; color: #757089; margin-top: 2px; }
      .gp-diag-row {
        border: 1px solid #e6e4ef;
        border-left: 3px solid #d97706;
        border-radius: 8px;
        padding: 8px 10px;
        background: #ffffff;
        cursor: pointer;
      }
      .gp-diag-row.error { border-left-color: #d64e76; }
      .gp-diag-row.is-hovered { background: #f9f8fe; border-color: #c9bdf5; }
      .gp-diag-row.is-selected { box-shadow: inset 0 0 0 1px #d7ccf8; }
      .gp-diag-check {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        cursor: pointer;
      }
      .gp-sev-tag {
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        padding: 1px 6px;
        border-radius: 4px;
        background: #fef3c7;
        color: #b45309;
      }
      .gp-sev-tag.error {
        background: #fde8ef;
        color: #be2a56;
      }
      .gp-overlap-chip,
      .gp-nodom-chip {
        margin-left: auto;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: #f1eefb;
        color: #5b38bf;
        font-weight: 600;
      }
      .gp-nodom-chip { background: #f1f5f9; color: #475569; }
      .gp-diag-title { font-size: 12px; font-weight: 700; margin-top: 4px; }
      .gp-diag-msg { font-size: 11px; color: #5f5b70; margin-top: 2px; line-height: 1.35; }
      .gp-diag-row-foot {
        margin-top: 6px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .gp-diag-row-foot code {
        font-size: 10px;
        color: #5f5b70;
        background: #f4f3f8;
        padding: 1px 5px;
        border-radius: 4px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .gp-link-btn {
        border: none;
        background: transparent;
        color: #6b47ce;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .gp-link-btn:disabled { color: #9c97ad; cursor: default; }
      .gp-sticky-dock {
        border-top: 1px solid #e4e2ec;
        background: #faf9fd;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .gp-dock-summary { font-size: 11.5px; color: #4a465c; }
      .gp-dock-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .gp-dock-actions .gp-btn { justify-content: center; }
      .gp-triage-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        background: #ffffff;
        border: 1px solid #dfdceb;
        border-radius: 10px;
        padding: 8px 12px;
        box-shadow: 0 3px 10px rgba(34, 25, 51, 0.06);
      }
      .gp-triage-left,
      .gp-triage-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .gp-triage-title {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        font-weight: 700;
        margin-right: 4px;
      }
      .gp-inline-preview {
        background: #1d1b29;
        color: #eef0f7;
        border-radius: 9px;
        padding: 10px 12px;
      }
      .gp-inline-preview-head {
        display: flex;
        justify-content: space-between;
        font-size: 11px;
        color: #b7b3c9;
        margin-bottom: 6px;
      }
      .gp-inline-preview pre {
        margin: 0;
        font: 11px/1.45 ui-monospace, monospace;
        white-space: pre-wrap;
        max-height: 120px;
        overflow: auto;
      }
      .gp-modal-workspace {
        flex: 1;
        min-height: 0;
        padding: 16px 20px;
        display: flex;
        justify-content: center;
        overflow: auto;
      }
      .gp-export-sheet {
        width: 100%;
        max-width: 1120px;
        background: #ffffff;
        border: 1px solid #dfdceb;
        border-radius: 12px;
        box-shadow: 0 10px 30px rgba(32, 24, 56, 0.08);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .gp-export-sheet-head {
        padding: 12px 16px;
        border-bottom: 1px solid #eceaf3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .gp-seg-control {
        display: inline-flex;
        background: #f2f1f7;
        padding: 3px;
        border-radius: 8px;
        gap: 2px;
      }
      .gp-seg-control button {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border: none;
        background: transparent;
        padding: 5px 10px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 600;
        color: #5b576e;
        cursor: pointer;
      }
      .gp-seg-control button.is-active {
        background: #ffffff;
        color: #5b38bf;
        box-shadow: 0 1px 3px rgba(32, 24, 56, 0.12);
      }
      .gp-export-grid {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 1.2fr 1fr;
        gap: 16px;
        padding: 14px 16px;
      }
      .gp-export-left,
      .gp-export-right {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 0;
      }
      .gp-section-label {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 12px;
        font-weight: 700;
        color: #3a364b;
      }
      .gp-inline-toggle {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11.5px;
        font-weight: 500;
        color: #5d5870;
      }
      .gp-export-diag-box {
        border: 1px solid #e6e4ef;
        border-radius: 8px;
        padding: 8px 10px;
        background: #faf9fd;
      }
      .gp-mini-diag-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 6px;
        max-height: 170px;
        overflow: auto;
      }
      .gp-mini-diag {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 6px;
        border-radius: 6px;
        font-size: 11.5px;
        cursor: pointer;
      }
      .gp-mini-diag.is-on { background: #ffffff; box-shadow: 0 1px 2px rgba(32, 24, 56, 0.06); }
      .gp-sev-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #d97706;
        flex-shrink: 0;
      }
      .gp-sev-dot.error { background: #d64e76; }
      .gp-mini-diag-text {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .gp-mini-kind {
        font-size: 10px;
        color: #746f87;
        background: #efedf6;
        padding: 1px 5px;
        border-radius: 4px;
      }
      .gp-export-textarea {
        flex: 1;
        min-height: 140px;
        resize: none;
        border: 1px solid #dcd9e7;
        border-radius: 8px;
        padding: 9px 10px;
        font: 11.5px/1.45 ui-monospace, monospace;
        background: #fbfbfd;
        color: #211f2e;
      }
      .gp-export-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .gp-group-card {
        border: 1px solid #e6e4ef;
        border-radius: 9px;
        padding: 9px 10px;
        background: #ffffff;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .gp-group-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 12px;
      }
      .gp-group-desc { font-size: 10.5px; color: #757089; }
      .gp-group-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 7px;
        border-radius: 7px;
        background: #faf9fd;
      }
      .gp-group-item.is-active { background: #f0ebfe; }
      .gp-group-item-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11.5px;
        font-weight: 600;
      }
      .gp-group-item-meta {
        font-size: 10px;
        color: #746f87;
        margin-left: 13px;
      }
      .gp-tray-toggle {
        flex-shrink: 0;
        border: 1px solid #d7d3e6;
        background: #ffffff;
        color: #4a455d;
        border-radius: 6px;
        padding: 3px 7px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .gp-tray-toggle.is-in {
        background: #ebe5fd;
        border-color: #c6b5f8;
        color: #5b38bf;
      }
      .gp-tray-card {
        background: #ffffff;
        border: 1px solid #dcd8eb;
        border-radius: 10px;
        padding: 10px 12px;
        box-shadow: 0 4px 14px rgba(32, 24, 56, 0.06);
      }
      .gp-tray-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: 12.5px;
      }
      .gp-tray-pre {
        margin: 0;
        background: #f8f7fc;
        border: 1px solid #eceaf4;
        border-radius: 7px;
        padding: 8px 10px;
        font: 11px/1.4 ui-monospace, monospace;
        max-height: 112px;
        overflow: auto;
        white-space: pre-wrap;
      }
      .gp-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(24, 20, 40, 0.35);
        display: grid;
        place-items: center;
        z-index: 40;
      }
      .gp-modal {
        width: min(560px, 90vw);
        background: #ffffff;
        border-radius: 12px;
        border: 1px solid #dfdceb;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-shadow: 0 16px 40px rgba(20, 14, 40, 0.2);
      }
      .gp-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13.5px;
      }
      .gp-modal textarea {
        border: 1px solid #dcd9e7;
        border-radius: 8px;
        padding: 9px 10px;
        font: 11.5px/1.45 ui-monospace, monospace;
        background: #faf9fd;
      }
      .gp-modal-foot {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .gp-icon-btn {
        border: none;
        background: transparent;
        cursor: pointer;
        color: #656178;
        padding: 4px;
      }
      .gp-toast {
        position: fixed;
        right: 16px;
        bottom: 16px;
        background: #1f1c2e;
        color: #ffffff;
        padding: 8px 13px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 600;
        box-shadow: 0 6px 20px rgba(20, 16, 40, 0.25);
        z-index: 60;
      }
    `}</style>
  );
}
