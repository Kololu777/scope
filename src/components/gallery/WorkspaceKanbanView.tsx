import { useState, type DragEvent } from "react";
import { AppWindow, Check, CheckCircle2, Hash, Pencil } from "lucide-react";
import { statusOf } from "../../lib/model";
import {
  galleryUrl,
  type GalleryLayout,
  type KanbanBucket,
  type WorkspaceGalleryEntry,
} from "./galleryState";

type KanbanColumnSpec = {
  id: "agent" | "compare" | "check" | "idle";
  title: string;
  tone: "doing" | "compare" | "check" | "idle";
  bucket: KanbanBucket;
  match: (b: KanbanBucket) => boolean;
};

const KANBAN_COLS: KanbanColumnSpec[] = [
  {
    id: "agent",
    title: "Agent 対応中",
    tone: "doing",
    bucket: { column: "agent" },
    match: (b) => b.column === "agent",
  },
  {
    id: "compare",
    title: "候補選定",
    tone: "compare",
    bucket: { column: "review", reviewKind: "compare" },
    match: (b) => b.column === "review" && b.reviewKind === "compare",
  },
  {
    id: "check",
    title: "レビュー待ち",
    tone: "check",
    bucket: { column: "review", reviewKind: "check" },
    match: (b) => b.column === "review" && b.reviewKind === "check",
  },
  {
    id: "idle",
    title: "アーカイブ",
    tone: "idle",
    bucket: { column: "idle" },
    match: (b) => b.column === "idle",
  },
];

export function WorkspaceKanbanView({
  entries,
  layout,
  selecting,
  selectedIds,
  reuseParent,
  onToggleSelect,
  onMoveBucket,
  onMarkReviewed,
  onEditGenre,
}: {
  entries: WorkspaceGalleryEntry[];
  layout: GalleryLayout;
  selecting: boolean;
  selectedIds: string[];
  reuseParent: boolean;
  onToggleSelect: (id: string) => void;
  onMoveBucket: (id: string, bucket: KanbanBucket) => void;
  onMarkReviewed: (id: string) => void;
  onEditGenre: (id: string) => void;
}) {
  const [dragWorkspaceId, setDragWorkspaceId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const dragging = dragWorkspaceId !== null;
  const shownCols = KANBAN_COLS.map((col) => ({
    ...col,
    items: entries.filter((e) => col.match(e.bucket)),
  })).filter((col) => dragging || col.items.length > 0);
  const colTemplate = `repeat(${Math.max(1, shownCols.length)}, minmax(0, 1fr))`;

  const handleDrop = (targetKey: string, bucket: KanbanBucket) => ({
    onDragOver: (e: DragEvent) => {
      if (selecting) return;
      e.preventDefault();
      e.stopPropagation();
      if (dropTarget !== targetKey) setDropTarget(targetKey);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        if (dropTarget === targetKey) setDropTarget(null);
      }
    },
    onDrop: (e: DragEvent) => {
      if (selecting) return;
      e.preventDefault();
      e.stopPropagation();
      const id = e.dataTransfer.getData("text/plain") || dragWorkspaceId;
      if (id) onMoveBucket(id, bucket);
      setDragWorkspaceId(null);
      setDropTarget(null);
    },
  });

  const renderKanbanCard = (entry: WorkspaceGalleryEntry) => {
    const { w, board, genre: category, agent, bucket } = entry;
    const isSelected = selecting && selectedIds.includes(w.id);
    const isDragging = dragWorkspaceId === w.id;
    const counts = { todo: 0, sent: 0, doing: 0, done: 0 };
    for (const m of board.marks) {
      const s = statusOf(m);
      if (s === "todo") counts.todo++;
      else if (s === "sent") counts.sent++;
      else if (s === "doing") counts.doing++;
      else counts.done++;
    }
    const canAck =
      !selecting && bucket.column === "review" && counts.todo === 0 && counts.sent === 0;
    const body = (
      <>
        {w.cover ? (
          <img className="workspace-cover" src={w.cover} alt="" draggable={false} />
        ) : (
          <div className="cover-placeholder">
            <AppWindow />
            <strong>{new URL(w.config.variants[0].url, location.href).host}</strong>
          </div>
        )}
        <div className="workspace-summary">
          <div className="ws-kanban-title">
            <h2>{w.name}</h2>
            {bucket.column === "review" && (
              <span className={"ws-review-badge " + bucket.reviewKind}>
                {bucket.reviewKind === "compare"
                  ? `候補選定 · ${board.variants.length}案`
                  : "レビュー待ち"}
              </span>
            )}
          </div>
          <div className="gk-counts">
            {counts.doing > 0 && <span className="gk-pill doing">対応中 {counts.doing}</span>}
            {counts.sent > 0 && <span className="gk-pill sent">出力済み {counts.sent}</span>}
            {counts.todo > 0 && <span className="gk-pill todo">未出力 {counts.todo}</span>}
            {counts.done > 0 && <span className="gk-pill done">完了 {counts.done}</span>}
            {counts.doing + counts.sent + counts.todo + counts.done === 0 && (
              <span className="gk-pill idle">{board.variants.length} 候補</span>
            )}
          </div>
          {agent && (
            <div className="gk-agent-row">
              <i className={"agent-dot " + (agent.busy ? "busy" : "online")} />
              <span>
                {agent.label || agent.name} · {agent.busy ? "対応中" : "待機中"}
              </span>
            </div>
          )}
        </div>
      </>
    );
    return (
      <article
        className={
          "feed-entry ws-kanban-card" +
          (!selecting ? " ws-kanban-draggable" : "") +
          (isDragging ? " dragging" : "") +
          (selecting ? " gallery-selectable" : "") +
          (isSelected ? " gallery-selected" : "")
        }
        key={w.id}
        data-workspace-card={w.id}
        draggable={!selecting}
        onDragStart={
          selecting
            ? undefined
            : (e) => {
                setDragWorkspaceId(w.id);
                e.dataTransfer.setData("text/plain", w.id);
                e.dataTransfer.effectAllowed = "move";
              }
        }
        onDragEnd={() => {
          setDragWorkspaceId(null);
          setDropTarget(null);
        }}
      >
        {selecting ? (
          <div
            className="entry-byline"
            role="button"
            tabIndex={0}
            aria-pressed={isSelected}
            onClick={() => onToggleSelect(w.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onToggleSelect(w.id);
              }
            }}
          >
            <span className="genre-link">
              <Hash size={13} />
              {category}
            </span>
            <span className={"gd-check" + (isSelected ? " checked" : "")} aria-hidden="true">
              {isSelected && <Check size={13} />}
            </span>
          </div>
        ) : (
          <header className="entry-byline">
            <a className="genre-link" href={galleryUrl(category, layout)} draggable={false}>
              <Hash size={13} />
              {category}
            </a>
            {canAck && (
              <button
                type="button"
                className="ws-ack-btn"
                aria-label={w.name + " を確認OKにする"}
                title="確認OK（アーカイブへ移動）"
                onClick={() => onMarkReviewed(w.id)}
              >
                <CheckCircle2 size={13} />
                確認OK
              </button>
            )}
            <button
              className="icon tiny"
              aria-label={w.name + " のジャンルを変更"}
              title="ジャンルを変更"
              onClick={() => onEditGenre(w.id)}
            >
              <Pencil size={13} />
            </button>
          </header>
        )}
        {selecting ? (
          <button
            type="button"
            className="workspace-card gallery-card-select"
            aria-pressed={isSelected}
            aria-label={w.name + " を選択"}
            onClick={() => onToggleSelect(w.id)}
          >
            {body}
          </button>
        ) : (
          <a
            className="workspace-card"
            href={w.href}
            target={reuseParent ? "_parent" : undefined}
            aria-label={w.name + " を開く"}
            draggable={false}
          >
            {body}
          </a>
        )}
      </article>
    );
  };

  return (
    <div className="gallery-kanban" style={{ ["--kanban-cols" as string]: colTemplate }}>
      {shownCols.map((col) => (
        <section
          className={"ws-kanban-col tone-" + col.tone + (dropTarget === col.id ? " is-over" : "")}
          data-kanban-col={col.id}
          key={col.id}
          {...handleDrop(col.id, col.bucket)}
        >
          <header className="ws-kanban-head">
            <h3>{col.title}</h3>
            <span className="counter">{col.items.length}</span>
          </header>
          <div className="ws-kanban-body">
            {col.items.length > 0 ? (
              col.items.map(renderKanbanCard)
            ) : (
              <p className="ws-kanban-empty">ここにドロップ</p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
