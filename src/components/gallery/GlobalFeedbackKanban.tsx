import { useState } from "react";
import { ArrowLeft, CheckCircle2, ExternalLink } from "lucide-react";
import {
  colors,
  moveKanbanCard,
  names,
  statusLabels,
  statusOf,
  type Board,
  type Mark,
  type WorkStatus,
} from "../../lib/model";
import type { Workspace } from "../../lib/workspaces";
import { postBoardOpHttp } from "../../lib/scopeSocket";

export type GlobalBoardEntry = {
  w: Workspace;
  board: Board;
  boardKey: string;
  genre: string;
};

type GlobalNoteItem = {
  key: string;
  mark: Mark;
  status: WorkStatus;
  workspace: Workspace;
  board: Board;
  boardKey: string;
  color: string;
};

const COLUMNS: WorkStatus[] = ["todo", "sent", "doing", "done"];

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatTime(iso?: string) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  return ts ? dateFormat.format(ts) : "";
}

function noteLinkHref(item: GlobalNoteItem) {
  try {
    const u = new URL(item.workspace.href, location.href);
    if (item.mark.variant) u.searchParams.set("candidate", item.mark.variant);
    u.searchParams.set("mark", item.mark.id);
    if (item.status === "done") u.searchParams.set("feedback", "done");
    return u.pathname + u.search + u.hash;
  } catch {
    return item.workspace.href;
  }
}

export function GlobalFeedbackKanban({
  entries,
  backHref,
  reuseParent,
  saveError,
  onMoveNote,
}: {
  entries: GlobalBoardEntry[];
  backHref: string;
  reuseParent: boolean;
  saveError?: string;
  onMoveNote: (boardKey: string, board: Board, markId: string, nextStatus: WorkStatus) => void;
}) {
  const [wsFilter, setWsFilter] = useState<string>("all");
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<WorkStatus | null>(null);

  const allItems: GlobalNoteItem[] = [];
  entries.forEach((entry, idx) => {
    const color = colors[idx % colors.length];
    for (const mark of entry.board.marks) {
      allItems.push({
        key: `${entry.boardKey}::${mark.id}`,
        mark,
        status: statusOf(mark),
        workspace: entry.w,
        board: entry.board,
        boardKey: entry.boardKey,
        color,
      });
    }
  });

  const workspacesWithNotes = entries.filter((e) => e.board.marks.length > 0);
  const filtered = allItems.filter((item) => wsFilter === "all" || item.workspace.id === wsFilter);
  const doneCount = filtered.filter((item) => item.status === "done").length;
  const openCount = filtered.length - doneCount;

  function dropOnColumn(status: WorkStatus, key: string) {
    const found = allItems.find((item) => item.key === key);
    if (!found || found.status === status) return;
    onMoveNote(found.boardKey, found.board, found.mark.id, status);
  }

  return (
    <main className="gallery-kanban-main global-feedback-page">
      <a className="gallery-back" href={backHref}>
        <ArrowLeft size={15} />
        ワークスペース
      </a>
      <div className="global-feedback-head">
        <div className="global-feedback-title">
          <h1>全フィードバック</h1>
          <span className="counter">{filtered.length}</span>
          <span className="global-feedback-summary">
            {wsFilter === "all"
              ? `未完了 ${openCount} · 完了 ${doneCount}`
              : `表示中: 未完了 ${openCount} · 完了 ${doneCount}（全体 ${allItems.length}）`}
          </span>
        </div>
      </div>
      {saveError && (
        <p className="gallery-error" role="alert">
          {saveError}
        </p>
      )}

      {workspacesWithNotes.length > 0 && (
        <div className="gk-filter-chips" role="group" aria-label="ワークスペースで絞り込み">
          <button
            type="button"
            className={"gk-chip" + (wsFilter === "all" ? " active" : "")}
            onClick={() => setWsFilter("all")}
          >
            すべて ({allItems.length})
          </button>
          {workspacesWithNotes.map((entry) => (
            <button
              key={entry.w.id}
              type="button"
              className={"gk-chip" + (wsFilter === entry.w.id ? " active" : "")}
              onClick={() => setWsFilter(entry.w.id)}
            >
              {entry.w.name} ({entry.board.marks.length})
            </button>
          ))}
        </div>
      )}

      {!allItems.length ? (
        <p className="empty-state">どのワークスペースにもまだフィードバックはありません。</p>
      ) : (
        <div className="global-kanban-grid">
          {COLUMNS.map((col) => {
            const items = filtered.filter((item) => item.status === col);
            return (
              <section
                key={col}
                className={"ws-kanban-col global-col-" + col + (overCol === col ? " is-over" : "")}
                data-global-col={col}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (overCol !== col) setOverCol(col);
                }}
                onDragLeave={() => {
                  if (overCol === col) setOverCol(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const key = e.dataTransfer.getData("text/plain") || dragKey;
                  if (key) dropOnColumn(col, key);
                  setDragKey(null);
                  setOverCol(null);
                }}
              >
                <header className="ws-kanban-head">
                  <h3>{statusLabels[col]}</h3>
                  <span className="counter">{items.length}</span>
                </header>
                <div className="ws-kanban-body">
                  {items.length ? (
                    items.map((item) => (
                      <article
                        key={item.key}
                        className={
                          "gk-note-card global-note-card draggable" +
                          (dragKey === item.key ? " dragging" : "")
                        }
                        draggable
                        onDragStart={(e) => {
                          setDragKey(item.key);
                          e.dataTransfer.setData("text/plain", item.key);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          setDragKey(null);
                          setOverCol(null);
                        }}
                      >
                        <div className="gk-note-top">
                          <a
                            className="gk-ws-badge global-ws-link"
                            style={{ ["--ink" as string]: item.color }}
                            href={noteLinkHref(item)}
                            target={reuseParent ? "_parent" : undefined}
                            title={item.workspace.name + " の該当注釈を開く"}
                          >
                            <i />
                            <span>{item.workspace.name}</span>
                            <ExternalLink size={11} />
                          </a>
                          <span className="mono gk-note-num">
                            #{item.mark.num} · {names[item.mark.kind]}
                          </span>
                        </div>
                        <p className="gk-note-body">{item.mark.body || "（メモ未記入）"}</p>
                        {item.status === "done" && item.mark.resolution && (
                          <div className="global-note-resolution">
                            <CheckCircle2 size={12} />
                            <span>
                              {item.mark.resolution.body || "完了"}
                              {item.mark.resolution.at && (
                                <time dateTime={item.mark.resolution.at}>
                                  {" "}
                                  · {formatTime(item.mark.resolution.at)}
                                </time>
                              )}
                            </span>
                          </div>
                        )}
                        <div className="global-note-footer">
                          <select
                            aria-label={`${item.workspace.name} #${item.mark.num} の状態`}
                            value={item.status}
                            onChange={(e) =>
                              onMoveNote(
                                item.boardKey,
                                item.board,
                                item.mark.id,
                                e.target.value as WorkStatus,
                              )
                            }
                          >
                            {COLUMNS.map((s) => (
                              <option key={s} value={s}>
                                {statusLabels[s]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="ws-kanban-empty">なし</p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}

const PENDING_PREFIX = "scope.pending.v1.";

function appendPendingBoardOp(
  boardKey: string,
  opId: string,
  op: { type: "moveKanban"; id: string; status: WorkStatus; beforeId: null },
) {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + boardKey) ?? "[]");
    const list = Array.isArray(raw) ? raw : [];
    list.push({ opId, op });
    localStorage.setItem(PENDING_PREFIX + boardKey, JSON.stringify(list));
  } catch {
    /* Ignore storage quota errors. */
  }
}

function clearPendingBoardOp(boardKey: string, opId: string) {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + boardKey) ?? "[]");
    if (!Array.isArray(raw)) return;
    const next = raw.filter((item) => item?.opId !== opId);
    if (next.length) localStorage.setItem(PENDING_PREFIX + boardKey, JSON.stringify(next));
    else localStorage.removeItem(PENDING_PREFIX + boardKey);
  } catch {
    /* Ignore storage errors. */
  }
}

export function persistMovedBoardNote(
  boardKey: string,
  board: Board,
  markId: string,
  nextStatus: WorkStatus,
  onSyncResult?: (ok: boolean, error?: string) => void,
) {
  const next = moveKanbanCard(board, markId, nextStatus);
  if (next === board) return false;
  const op = { type: "moveKanban" as const, id: markId, status: nextStatus, beforeId: null };
  const opId = crypto.randomUUID();
  localStorage.setItem(boardKey, JSON.stringify({ ...next, updatedAt: new Date().toISOString() }));
  appendPendingBoardOp(boardKey, opId, op);
  void postBoardOpHttp(boardKey, op, opId, board).then((res) => {
    if (res.ok && !res.deferred) {
      clearPendingBoardOp(boardKey, opId);
      try {
        localStorage.setItem(boardKey, JSON.stringify(res.board));
      } catch {
        /* Ignore storage errors. */
      }
      onSyncResult?.(true);
    } else if (!res.ok) {
      onSyncResult?.(false, res.error);
    }
  });
  return true;
}
