import { verificationDiffLabel } from "../../../server/verification.mjs";
import { useMemo, useState } from "react";
import { useViewState } from "../common/viewSession";
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileCode2,
  Layers2,
  MessageSquare,
  PanelRight,
  Plus,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  Star,
  Stethoscope,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  boardMarkLabel,
  diagnosticKey,
  inFeedbackView,
  letter,
  names,
  statusLabels,
  statusOf,
} from "../../lib/model";
import { sameSize } from "../../lib/responsive";
import { downloadRegressionSpec } from "../../lib/testExport";
import { useBoardStore } from "../../store/boardStore";
import { inspectCapabilityLabel } from "../../store/derived";
import { selectedDiagnosticKeysFor } from "../../store/diagnosticsSlice";
import { FeedbackFilter } from "../common/FeedbackFilter";
import { icons } from "./toolIcons";

export function Inspector() {
  const renderGuide = useBoardStore((s) => s.renderGuide);
  const board = useBoardStore((s) => s.board);
  const config = useBoardStore((s) => s.config);
  const current = useBoardStore((s) => s.current);
  const activeSurface = useBoardStore((s) => s.activeSurface);
  const tab = useBoardStore((s) => s.tab);
  const markId = useBoardStore((s) => s.markId);
  const view = useBoardStore((s) => s.feedbackView);
  const measure = useBoardStore((s) => s.measure);
  const layoutError = useBoardStore((s) => s.layoutError);
  const inspectMode = useBoardStore((s) => s.inspectMode);
  const inspectCapability = useBoardStore((s) => s.activeInspectCap);
  const diagnosticsByVariant = useBoardStore((s) => s.diagnosticsByVariant);
  const selectedDiagByVariant = useBoardStore((s) => s.selectedDiagByVariant);
  const hoveredDiagnosticKey = useBoardStore((s) => s.hoveredDiagKey);
  const diagnosingId = useBoardStore((s) => s.diagnosingId);
  const verifyingId = useBoardStore((s) => s.verifyingId);
  const responsive = useBoardStore((s) => s.isResponsiveCanvas);
  const responsiveDevices = useBoardStore((s) => s.catalogDevices);
  const activeDeviceIds = useBoardStore((s) => s.activeResponsiveIds);

  const setInspector = useBoardStore((s) => s.setInspector);
  const setTab = useBoardStore((s) => s.setTab);
  const openDiagnosticsTab = useBoardStore((s) => s.openDiagnosticsTab);
  const filterFeedback = useBoardStore((s) => s.filterFeedback);
  const setModal = useBoardStore((s) => s.setModal);
  const prefer = useBoardStore((s) => s.prefer);
  const clearMeasure = useBoardStore((s) => s.clearMeasure);
  const annotateElement = useBoardStore((s) => s.annotateElement);
  const snapshotVariant = useBoardStore((s) => s.snapshotVariant);
  const runDiagnostics = useBoardStore((s) => s.runDiagnostics);
  const editMark = useBoardStore((s) => s.editMark);
  const deleteMark = useBoardStore((s) => s.deleteMark);
  const verifyMark = useBoardStore((s) => s.verifyMark);
  const annotateDiagnostic = useBoardStore((s) => s.annotateDiagnostic);
  const toggleDiagnosticSelect = useBoardStore((s) => s.toggleDiagnosticSelect);
  const setDiagnosticSelection = useBoardStore((s) => s.setDiagnosticSelection);
  const setHoveredDiagKey = useBoardStore((s) => s.setHoveredDiagKey);
  const copyDiagnosticsPrompt = useBoardStore((s) => s.copyDiagnosticsPrompt);
  const exportDiagnosticsPrompt = useBoardStore((s) => s.exportDiagnosticsPrompt);

  const guide = renderGuide?.(current);
  const activeMeasure = measure?.id === current.id ? measure.value : null;
  const diagnostics = diagnosticsByVariant[current.id] ?? [];
  const selectedDiagnosticKeys = useMemo(
    () => selectedDiagnosticKeysFor(diagnosticsByVariant, selectedDiagByVariant, current.id),
    [diagnosticsByVariant, selectedDiagByVariant, current.id],
  );
  const diagnosing = diagnosingId === current.id;

  const [filter, setFilter] = useViewState("inspector.scope", guide ? "current" : "all");
  const visible = board.marks.filter((m) => inFeedbackView(m, view));
  const listed = visible.filter((m) => filter === "all" || m.variant === current.id);
  const activeIndex = board.variants.indexOf(current);
  const preferred = board.variants.find((v) => v.id === board.preferred);
  const listedDiagnostics = diagnostics.slice(0, 20);
  const errorDiagnostics = listedDiagnostics.filter((d) => d.severity === "error");
  const selectedDiagnostics = listedDiagnostics.filter((d) =>
    selectedDiagnosticKeys.has(diagnosticKey(d)),
  );
  const layoutAutoKey = `${activeMeasure?.selector ?? ""}:${inspectMode ? "1" : "0"}:${layoutError ?? ""}`;
  const hasLayoutAuto = Boolean(activeMeasure || inspectMode || layoutError);
  const [layoutToggle, setLayoutToggle] = useState<{ key: string; open: boolean }>({
    key: "",
    open: false,
  });
  const layoutOpen =
    layoutToggle.key === layoutAutoKey ? layoutToggle.open : hasLayoutAuto || layoutToggle.open;
  const capLabel = inspectCapabilityLabel(inspectCapability, true);

  return (
    <aside
      className="inspector"
      data-scope-component="Inspector"
      data-scope-source="src/Inspector.tsx"
    >
      <div className="inspector-head">
        <div>
          <SlidersHorizontal size={18} />
          <h2>インスペクター</h2>
        </div>
        <button
          className="icon tiny"
          aria-label="インスペクターを閉じる"
          title="インスペクターを閉じる"
          onClick={() => setInspector(false)}
        >
          <PanelRight />
        </button>
      </div>
      <section className="layout-slot" aria-label="レイアウト解析">
        <button
          type="button"
          className="layout-slot-head"
          aria-expanded={layoutOpen}
          onClick={() => setLayoutToggle({ key: layoutAutoKey, open: !layoutOpen })}
        >
          <span className="layout-slot-title">
            <ScanLine size={13} />
            レイアウト
            {activeMeasure ? (
              <code className="layout-slot-badge">
                {activeMeasure.tag} · {activeMeasure.rect.width} × {activeMeasure.rect.height}
              </code>
            ) : (
              <span className={"layout-slot-status " + inspectCapability.state}>{capLabel}</span>
            )}
          </span>
          {layoutOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        {layoutOpen && (
          <div className="layout-slot-body">
            {activeMeasure ? (
              <div className="measurement">
                <div className="measurement-head">
                  <div className="element-tag">
                    <Code2 size={15} />
                    {activeMeasure.tag}
                  </div>
                  <button
                    type="button"
                    className="icon tiny"
                    aria-label="解析結果をクリア"
                    title="解析結果をクリア"
                    onClick={clearMeasure}
                  >
                    <X size={13} />
                  </button>
                </div>
                <code>{activeMeasure.selector}</code>
                <dl>
                  {Object.entries({
                    ソース: activeMeasure.source,
                    サイズ: activeMeasure.rect.width + " × " + activeMeasure.rect.height + " px",
                    位置: activeMeasure.rect.x + ", " + activeMeasure.rect.y,
                    display: activeMeasure.display,
                    レイアウト: activeMeasure.layout,
                    gap: activeMeasure.gap,
                    padding: activeMeasure.padding,
                    margin: activeMeasure.margin,
                    "文字サイズ / 行高": activeMeasure.font,
                    文字色: activeMeasure.color,
                  })
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                </dl>
                <button className="btn full" onClick={() => annotateElement(activeMeasure)}>
                  <Plus size={15} />
                  この要素に注釈
                </button>
              </div>
            ) : inspectCapability.state === "unavailable" ? (
              <div className="layout-unavailable">
                <p>別オリジン・ブリッジ未接続のため直接 DOM を読み取れません。</p>
                <div className="layout-unavailable-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => activeSurface && void snapshotVariant(activeSurface)}
                  >
                    <Camera size={13} />
                    静止画＋DOM 解析に切替
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setModal({ type: "variant", variant: current })}
                  >
                    <Code2 size={13} />
                    ブリッジ設定
                  </button>
                </div>
              </div>
            ) : (
              <p className="layout-slot-hint">
                {layoutError ||
                  (inspectCapability.state === "ready"
                    ? "下部ツールドックの「要素を調べる (I)」を選んで候補内をクリックすると、寸法・余白・CSS を表示します。"
                    : "DOM 接続を確認しています…")}
              </p>
            )}
          </div>
        )}
      </section>
      <div className="side-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")}>
          <MessageSquare />
          注釈 <span>{filter === "all" ? visible.length : listed.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={tab === "diagnostics"}
          onClick={() => openDiagnosticsTab()}
        >
          <Stethoscope />
          診断{diagnostics.length > 0 && <span>{diagnostics.length}</span>}
        </button>
      </div>
      <div className="side-scroll">
        {tab === "notes" ? (
          <>
            {guide}
            <div className="section-heading feedback-heading">
              <h3>フィードバック</h3>{" "}
              <label className="filter-select">
                <select
                  aria-label="注釈の絞り込み"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">すべて</option>
                  <option value="current">選択中</option>
                </select>
                <ChevronDown size={12} />
              </label>
            </div>
            <div className="feedback-controls">
              <FeedbackFilter value={view} onChange={filterFeedback} />
              <button className="open-kanban" onClick={() => setModal({ type: "kanban" })}>
                カンバン
              </button>
            </div>
            <div className="notes-list">
              {listed.map((m) => {
                const variant = board.variants.find((v) => v.id === m.variant);
                const Icon = icons[m.kind];
                const device =
                  (m.deviceId
                    ? responsiveDevices.find((d) => d.id === m.deviceId)
                    : m.viewport
                      ? responsiveDevices.find((d) => sameSize(m.viewport, d.size))
                      : undefined) ?? undefined;
                const hiddenDevice = responsive && device && !activeDeviceIds.includes(device.id);
                return (
                  <div className="note-row" key={m.id}>
                    <button
                      className={"note-card " + (markId === m.id ? "active" : "")}
                      onClick={() => editMark(m)}
                    >
                      <div className="note-meta">
                        <span className="note-number" style={{ background: m.color }}>
                          {m.num}
                        </span>
                        <span className="note-kind">
                          <Icon size={13} />
                          {names[m.kind]}
                          {m.extra?.length ? " +" + m.extra.length + " 図形" : ""}
                        </span>
                        <span className="note-letter">
                          {variant
                            ? letter(board.variants.indexOf(variant))
                            : m.surface === "canvas"
                              ? "面"
                              : "外"}
                        </span>
                      </div>
                      <p>{m.body || "マークした位置を確認"}</p>
                      <span className="note-source">
                        <Layers2 size={12} />
                        {variant?.name ?? boardMarkLabel(m)}
                        {device ? ` · ${device.name}${hiddenDevice ? "（現在非表示）" : ""}` : ""}
                      </span>
                    </button>
                    {statusOf(m) === "done" && (
                      <div className="resolution-note">
                        <strong>対応内容</strong>
                        <p>{m.resolution?.body || "未記入"}</p>
                      </div>
                    )}
                    {m.verification && (
                      <div className="note-verify-strip">
                        <span
                          className={
                            "verify-badge" +
                            (m.verification.diffUrl && m.verification.diffRatio === 0
                              ? " is-unchanged"
                              : "")
                          }
                        >
                          After 検証 rev #{m.verification.rev} ·{" "}
                          {verificationDiffLabel(m.verification)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setModal({ type: "kanban", compareMarkId: m.id })}
                        >
                          比較を見る
                        </button>
                      </div>
                    )}
                    <div className="note-workflow">
                      <span>{statusLabels[statusOf(m)]}</span>
                      {(m.lastExportId || m.verification) && (
                        <button
                          type="button"
                          disabled={verifyingId === m.id}
                          title="修正後の画面を再撮影して Before/After 差分を検証"
                          onClick={() => void verifyMark(m)}
                        >
                          <RefreshCw size={12} />
                          {verifyingId === m.id ? "検証中…" : "After 検証"}
                        </button>
                      )}
                      <button
                        type="button"
                        title="この注釈から Playwright 回帰テスト (.spec.ts) を書き出す"
                        onClick={() => downloadRegressionSpec(board, m, config.viewport)}
                      >
                        <FileCode2 size={12} />
                        .spec.ts
                      </button>
                      {statusOf(m) === "done" && (
                        <button onClick={() => setModal({ type: "resolution", mark: m })}>
                          対応内容を編集
                        </button>
                      )}
                    </div>
                    <button
                      className="icon tiny note-delete"
                      aria-label={"注釈 #" + m.num + " を削除"}
                      title="この注釈を削除"
                      onClick={() => deleteMark(m.id)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                );
              })}
              {listed.length === 0 && (
                <div className="empty-state">
                  <MessageSquare />
                  <p>
                    {board.marks.length
                      ? "この表示条件のフィードバックはありません。"
                      : "注釈はまだありません。ツールを選んで候補に書き込めます。"}
                  </p>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="section-heading">
              <h3>画面の自動診断</h3>
              <span className="letter">{letter(activeIndex)}</span>
            </div>
            <button
              type="button"
              className="btn full diag-run-btn"
              disabled={diagnosing}
              onClick={() => activeSurface && void runDiagnostics(activeSurface)}
            >
              <Stethoscope size={14} />
              {diagnosing ? "Console / Network / A11y を診断中…" : "この画面を診断"}
            </button>
            {listedDiagnostics.length > 0 ? (
              <>
                <div className="diag-select-bar" role="group" aria-label="診断の一括選択">
                  {errorDiagnostics.length > 0 && (
                    <button
                      type="button"
                      className="diag-select-chip"
                      onClick={() =>
                        setDiagnosticSelection(current.id, errorDiagnostics.map(diagnosticKey))
                      }
                    >
                      Error のみ ({errorDiagnostics.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="diag-select-chip"
                    onClick={() =>
                      setDiagnosticSelection(current.id, listedDiagnostics.map(diagnosticKey))
                    }
                  >
                    すべて選択
                  </button>
                  <button
                    type="button"
                    className="diag-select-chip"
                    onClick={() => setDiagnosticSelection(current.id, [])}
                  >
                    解除
                  </button>
                </div>
                <ul className="diagnostics-list">
                  {listedDiagnostics.map((d) => {
                    const key = diagnosticKey(d);
                    const checked = selectedDiagnosticKeys.has(key);
                    const hovered = hoveredDiagnosticKey === key;
                    return (
                      <li
                        key={`${key}:${d.rect ? `${d.rect.x},${d.rect.y}` : (d.selector ?? "")}`}
                        className={
                          "diag-item " +
                          d.severity +
                          (checked ? " is-selected" : "") +
                          (hovered ? " is-hovered" : "")
                        }
                        onMouseEnter={() => setHoveredDiagKey(key)}
                        onMouseLeave={() => setHoveredDiagKey(null)}
                      >
                        <div className="diag-item-head">
                          <label className="diag-item-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleDiagnosticSelect(current.id, d)}
                            />
                            <span className="diag-tag">
                              {d.severity} / {d.kind}
                            </span>
                            {(!d.rect || d.rect.width <= 0 || d.rect.height <= 0) && (
                              <span className="diag-nodom-badge">DOMなし</span>
                            )}
                          </label>
                          <button
                            type="button"
                            title="補足コメント付きの四角形注釈として追加"
                            onClick={() => annotateDiagnostic(current.id, d)}
                          >
                            注釈にする
                          </button>
                        </div>
                        <p>{d.message}</p>
                        {d.selector && <code>{d.selector}</code>}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <div className="empty-state">
                <AlertTriangle />
                <p>
                  Console エラー・API 失敗（4xx/5xx）・アクセシビリティ問題を自動検出して、
                  注釈を汚さずに Agent プロンプトへ直接出力できます。
                </p>
              </div>
            )}
          </>
        )}
      </div>
      {tab === "diagnostics" && listedDiagnostics.length > 0 && (
        <div className="diag-prompt-dock" aria-label="診断プロンプト出力">
          <div className="diag-prompt-dock-summary">
            <strong>{selectedDiagnostics.length} 件</strong>を選択中（注釈・カンバン非破壊）
          </div>
          <div className="diag-prompt-dock-actions">
            <button
              type="button"
              className="btn primary"
              disabled={selectedDiagnostics.length === 0}
              onClick={() => void copyDiagnosticsPrompt(current, selectedDiagnostics)}
            >
              <Copy size={13} />
              即コピー
            </button>
            <button
              type="button"
              className="btn"
              disabled={selectedDiagnostics.length === 0}
              onClick={() => exportDiagnosticsPrompt(current.id, selectedDiagnostics)}
            >
              <Terminal size={13} />
              確認・送信
            </button>
          </div>
        </div>
      )}
      <div className="decision">
        <h3>
          <Star size={15} />
          採用候補
        </h3>
        <div className={"decision-select " + (preferred ? "has-choice" : "")}>
          <select
            aria-label="採用候補"
            value={board.preferred ?? ""}
            onChange={(e) => prefer(e.target.value || null)}
          >
            <option value="">候補を選択…</option>
            {board.variants.map((v, i) => (
              <option key={v.id} value={v.id}>
                {letter(i)} · {v.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>
    </aside>
  );
}
