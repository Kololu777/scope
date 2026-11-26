import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { GripVertical } from "lucide-react";
import { Dialog } from "./Dialog";
import {
  boardMarkLabel,
  orderedFeedback,
  statusLabels,
  statusOf,
  letter,
  type Board,
  type Mark,
  type WorkStatus,
} from "./model";

type Destination = { status: WorkStatus; before: string | null };
type Drag = {
  pointer: number;
  mark: Mark;
  x: number;
  y: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  active: boolean;
  over: Destination | null;
};
const columns = Object.keys(statusLabels) as WorkStatus[];

function destination(board: HTMLElement, x: number, y: number, id: string): Destination | null {
  const column = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-kanban-status]");
  if (!column || !board.contains(column)) return null;
  const cards = column.querySelectorAll<HTMLElement>("[data-note-id]");
  for (const card of cards) {
    if (card.dataset.noteId === id) continue;
    const r = card.getBoundingClientRect();
    if (y < r.top + r.height / 2)
      return { status: column.dataset.kanbanStatus as WorkStatus, before: card.dataset.noteId! };
  }
  return { status: column.dataset.kanbanStatus as WorkStatus, before: null };
}
function edgeScroll(p: number, start: number, end: number) {
  const zone = 36;
  if (p < start || p > end) return 0;
  return p < start + zone
    ? -12 * (1 - (p - start) / zone)
    : p > end - zone
      ? 12 * (1 - (end - p) / zone)
      : 0;
}
function CardContents({ mark, board }: { mark: Mark; board: Board }) {
  const i = board.variants.findIndex((v) => v.id === mark.variant);
  return (
    <>
      <div className="kanban-meta">
        <GripVertical size={14} className="drag-grip" aria-hidden="true" />
        <span style={{ background: mark.color }}>#{mark.num}</span>
        {i < 0 ? boardMarkLabel(mark) : letter(i) + " · " + board.variants[i].name}
      </div>
      <p>{mark.body || "マークした位置を確認"}</p>
      {statusOf(mark) === "done" && mark.resolution?.body && (
        <p className="kanban-resolution">
          <strong>対応内容</strong>
          {mark.resolution.body}
        </p>
      )}
    </>
  );
}
type Props = {
  board: Board;
  onClose: () => void;
  onMove: (mark: Mark, status: WorkStatus, before?: string | null) => void;
  onResolution: (m: Mark) => void;
};
export function Kanban({ board, onClose, onMove, onResolution }: Props) {
  const root = useRef<HTMLDivElement>(null),
    ghost = useRef<HTMLDivElement>(null),
    session = useRef<Drag | null>(null);
  const [moving, setMoving] = useState<Mark | null>(null),
    [over, setOver] = useState<Destination | null>(null);
  const [last, setLast] = useState<{ id: string; status: WorkStatus } | null>(null);
  const moved = board.marks.find((m) => m.id === last?.id);
  const shown = orderedFeedback(board);

  function end() {
    const drag = session.current;
    session.current = null;
    if (drag && root.current?.hasPointerCapture(drag.pointer))
      root.current.releasePointerCapture(drag.pointer);
    setMoving(null);
    setOver(null);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && session.current) {
        e.preventDefault();
        e.stopPropagation();
        end();
      }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", end);
    };
  }, []);
  useLayoutEffect(() => {
    if (!moving) return;
    let frame = 0;
    function paint() {
      const g = session.current,
        el = root.current,
        preview = ghost.current;
      if (!g || !el || !preview) return;
      preview.style.transform =
        "translate3d(" + (g.x - g.offsetX) + "px," + (g.y - g.offsetY) + "px,0)";
      const r = el.getBoundingClientRect();
      if (g.y >= r.top && g.y <= r.bottom) el.scrollLeft += edgeScroll(g.x, r.left, r.right);
      const lane = document
        .elementFromPoint(g.x, g.y)
        ?.closest(".kanban-column")
        ?.querySelector<HTMLElement>(".kanban-list");
      if (lane && el.contains(lane)) {
        const bounds = lane.getBoundingClientRect();
        lane.scrollTop += edgeScroll(g.y, bounds.top, bounds.bottom);
      }
      const next = destination(el, g.x, g.y, g.mark.id);
      if (next?.status !== g.over?.status || next?.before !== g.over?.before) {
        g.over = next;
        setOver(next);
      }
      frame = requestAnimationFrame(paint);
    }
    paint();
    return () => cancelAnimationFrame(frame);
  }, [moving]);
  function start(e: ReactPointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || session.current) return;
    const target = e.target as Element;
    if (
      target.closest("button,select,input,a") ||
      (e.pointerType === "touch" && !target.closest(".drag-grip"))
    )
      return;
    const card = target.closest<HTMLElement>("[data-note-id]"),
      mark = board.marks.find((m) => m.id === card?.dataset.noteId);
    if (!card || !mark) return;
    const r = card.getBoundingClientRect();
    session.current = {
      pointer: e.pointerId,
      mark,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - r.left,
      offsetY: e.clientY - r.top,
      width: r.width,
      height: r.height,
      active: false,
      over: null,
    };
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const g = session.current;
    if (!g || g.pointer !== e.pointerId) return;
    g.x = e.clientX;
    g.y = e.clientY;
    if (!g.active && Math.hypot(g.x - g.startX, g.y - g.startY) >= 4) {
      g.active = true;
      setMoving(g.mark);
    }
  }
  function commit(mark: Mark, status: WorkStatus, before: string | null = null) {
    onMove(mark, status, before);
    setLast({ id: mark.id, status });
  }
  function drop(e: ReactPointerEvent<HTMLDivElement>) {
    const g = session.current;
    if (!g || g.pointer !== e.pointerId) return;
    const next = g.active ? destination(e.currentTarget, e.clientX, e.clientY, g.mark.id) : null;
    end();
    if (next) commit(g.mark, next.status, next.before);
  }
  return (
    <Dialog wide title="フィードバックのカンバン" onClose={onClose}>
      <div className="kanban-tools">
        <span>カードをドラッグして移動</span>
      </div>
      <div
        className={"kanban" + (moving ? " dragging" : "")}
        ref={root}
        data-scope-component="Kanban"
        data-scope-source="src/Kanban.tsx"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={end}
        onLostPointerCapture={(e) => {
          if (e.pointerId === session.current?.pointer) end();
        }}
      >
        {columns.map((status) => {
          const marks = shown.filter((m) => statusOf(m) === status),
            target = over?.status === status;
          return (
            <section
              key={status}
              data-kanban-status={status}
              aria-label={statusLabels[status]}
              className={"kanban-column " + status + (target ? " drop-target" : "")}
            >
              <h3>
                {statusLabels[status]} <span>{marks.length}</span>
              </h3>
              <div className="kanban-list">
                {marks.map((m) => (
                  <article
                    key={m.id}
                    data-note-id={m.id}
                    className={
                      "kanban-card" +
                      (moving?.id === m.id ? " origin" : "") +
                      (target && over.before === m.id ? " insert-before" : "") +
                      (moved?.id === m.id && !moving ? " landed" : "")
                    }
                  >
                    <CardContents mark={m} board={board} />
                    <div className="kanban-card-actions">
                      <select
                        aria-label={"注釈 #" + m.num + " の状態"}
                        value={status}
                        onChange={(e) => commit(m, e.target.value as WorkStatus)}
                      >
                        {columns.map((s) => (
                          <option key={s} value={s}>
                            {statusLabels[s]}
                          </option>
                        ))}
                      </select>
                      {status === "done" && (
                        <button onClick={() => onResolution(m)}>対応内容を編集</button>
                      )}
                    </div>
                  </article>
                ))}
                {target && over.before === null && (
                  <div className="insert-end" aria-hidden="true" />
                )}
                {!marks.length && (
                  <div className="empty-lane">{moving ? "ここにドロップ" : "カードなし"}</div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {moving && session.current && (
        <div
          ref={ghost}
          className="kanban-card kanban-ghost"
          aria-hidden="true"
          style={{ width: session.current.width, height: session.current.height }}
        >
          <CardContents mark={moving} board={board} />
          <span className="ghost-status">{statusLabels[statusOf(moving)]}</span>
        </div>
      )}
      <div className="kanban-result" role="status">
        {moved && last && (
          <>
            #{moved.num} を「{statusLabels[last.status]}」に移動しました。
            {statusOf(moved) === "done" && (
              <button onClick={() => onResolution(moved)}>対応内容を記録</button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
