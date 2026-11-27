import { useViewState } from "./WorkspaceView";
import {
  ChevronDown,
  Code2,
  Layers2,
  MessageSquare,
  PanelRight,
  Plus,
  ScanLine,
  SlidersHorizontal,
  Star,
  Trash2,
} from "lucide-react";
import { boardMarkLabel, letter, names, statusOf, statusLabels } from "./model";
import type { Board, Mark, Measure, Variant } from "./model";
import { icons } from "./DrawingTools";
import { FeedbackFilter } from "./FeedbackFilter";
import { inFeedbackView, type FeedbackView } from "./model";
type Props = {
  board: Board;
  current: Variant;
  tab: "notes" | "layout";
  markId: string | null;
  activeMeasure: Measure | null;
  layoutError: string;
  onClose: () => void;
  onNotes: () => void;
  onLayout: () => void;
  onEdit: (m: Mark) => void;
  onDelete: (id: string) => void;
  onResolve: (m: Mark) => void;
  view: FeedbackView;
  onView: (v: FeedbackView) => void;
  onKanban: () => void;
  onAnnotate: (m: Measure) => void;
  prefer: (id: string | null) => void;
};
export function Inspector({
  board,
  current,
  tab,
  markId,
  activeMeasure,
  layoutError,
  onClose,
  onNotes,
  onLayout,
  onEdit,
  onDelete,
  onResolve,
  view,
  onView,
  onKanban,
  onAnnotate,
  prefer,
}: Props) {
  const [filter, setFilter] = useViewState("inspector.scope", "all");
  const visible = board.marks.filter((m) => inFeedbackView(m, view));
  const listed = visible.filter((m) => filter === "all" || m.variant === current.id);
  const activeIndex = board.variants.indexOf(current),
    preferred = board.variants.find((v) => v.id === board.preferred);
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
          onClick={onClose}
        >
          <PanelRight />
        </button>
      </div>
      <div className="side-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "notes"} onClick={onNotes}>
          <MessageSquare />
          注釈 <span>{visible.length}</span>
        </button>
        <button role="tab" aria-selected={tab === "layout"} onClick={onLayout}>
          <ScanLine />
          レイアウト
        </button>
      </div>
      <div className="side-scroll">
        {tab === "notes" ? (
          <>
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
              <FeedbackFilter value={view} onChange={onView} />
              <button className="open-kanban" onClick={onKanban}>
                カンバン
              </button>
            </div>
            <div className="notes-list">
              {listed.map((m) => {
                const variant = board.variants.find((v) => v.id === m.variant);
                const Icon = icons[m.kind];
                return (
                  <div className="note-row" key={m.id}>
                    <button
                      className={"note-card " + (markId === m.id ? "active" : "")}
                      onClick={() => {
                        onEdit(m);
                      }}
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
                      </span>
                    </button>
                    {statusOf(m) === "done" && (
                      <div className="resolution-note">
                        <strong>対応内容</strong>
                        <p>{m.resolution?.body || "未記入"}</p>
                      </div>
                    )}
                    <div className="note-workflow">
                      <span>{statusLabels[statusOf(m)]}</span>
                      {statusOf(m) === "done" && (
                        <button onClick={() => onResolve(m)}>対応内容を編集</button>
                      )}
                    </div>
                    <button
                      className="icon tiny note-delete"
                      aria-label={"注釈 #" + m.num + " を削除"}
                      title="この注釈を削除"
                      onClick={() => onDelete(m.id)}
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
              <h3>要素の解析</h3>
              <span className="letter">{letter(activeIndex)}</span>
            </div>
            {activeMeasure ? (
              <div className="measurement">
                <div className="element-tag">
                  <Code2 size={16} />
                  {activeMeasure.tag}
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
                <button className="btn full" onClick={() => onAnnotate(activeMeasure)}>
                  <Plus size={15} />
                  この要素に注釈
                </button>
              </div>
            ) : (
              <div className="empty-state">
                <ScanLine />
                <p>
                  {layoutError ||
                    "候補内の要素をクリックすると、寸法・余白・CSS レイアウトを確認できます。"}
                </p>
              </div>
            )}
          </>
        )}
      </div>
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
