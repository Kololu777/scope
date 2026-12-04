import { verificationDiffLabel } from "../../../server/verification.mjs";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { FileCode2, GripVertical, RefreshCw, SplitSquareHorizontal } from "lucide-react";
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
} from "../../lib/model";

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
      {mark.verification && (
        <div className="kanban-verify-preview">
          <span className="verify-badge">
            Before/After rev #{mark.verification.rev} · {verificationDiffLabel(mark.verification)}
          </span>
          <div className="kanban-verify-thumbs">
            {mark.verification.beforeCropUrl && (
              <img src={mark.verification.beforeCropUrl} alt="Before" />
            )}
            {mark.verification.afterCropUrl && (
              <img src={mark.verification.afterCropUrl} alt="After" />
            )}
          </div>
        </div>
      )}
    </>
  );
}
type Props = {
  board: Board;
  verifyingId?: string | null;
  initialCompareMarkId?: string | null;
  onClose: () => void;
  onMove: (mark: Mark, status: WorkStatus, before?: string | null) => void;
  onResolution: (m: Mark) => void;
  onVerify?: (m: Mark) => void;
  onExportTest?: (m: Mark) => void;
};
export function Kanban({
  board,
  verifyingId,
  initialCompareMarkId = null,
  onClose,
  onMove,
  onResolution,
  onVerify,
  onExportTest,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null),
    ghostRef = useRef<HTMLDivElement>(null),
    sessionRef = useRef<Drag | null>(null);
  const [moving, setMoving] = useState<Mark | null>(null),
    [over, setOver] = useState<Destination | null>(null);
  const [last, setLast] = useState<{ id: string; status: WorkStatus } | null>(null);
  const [compareMarkId, setCompareMarkId] = useState<string | null>(initialCompareMarkId);
  const compareMark = compareMarkId
    ? (board.marks.find((m) => m.id === compareMarkId) ?? null)
    : null;
  const moved = board.marks.find((m) => m.id === last?.id);
  const shown = orderedFeedback(board);

  function end() {
    const drag = sessionRef.current;
    sessionRef.current = null;
    if (drag && rootRef.current?.hasPointerCapture(drag.pointer))
      rootRef.current.releasePointerCapture(drag.pointer);
    setMoving(null);
    setOver(null);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && sessionRef.current) {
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
      const g = sessionRef.current,
        el = rootRef.current,
        preview = ghostRef.current;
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
    if (!e.isPrimary || e.button !== 0 || sessionRef.current) return;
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
    sessionRef.current = {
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
    const g = sessionRef.current;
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
    const g = sessionRef.current;
    if (!g || g.pointer !== e.pointerId) return;
    const next = g.active ? destination(e.currentTarget, e.clientX, e.clientY, g.mark.id) : null;
    end();
    if (next) {
      const latest = board.marks.find((m) => m.id === g.mark.id) ?? g.mark;
      commit(latest, next.status, next.before);
    }
  }
  return (
    <Dialog wide title="フィードバックのカンバン" onClose={onClose}>
      <div className="kanban-tools">
        <span>カードをドラッグして移動</span>
      </div>
      <div
        className={"kanban" + (moving ? " dragging" : "")}
        ref={rootRef}
        data-scope-component="Kanban"
        data-scope-source="src/Kanban.tsx"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={(e) => {
          if (e.pointerId === sessionRef.current?.pointer) end();
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === sessionRef.current?.pointer) end();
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
                      {m.verification && (
                        <button
                          type="button"
                          title="Before / After / 差分ハイライトを比較"
                          onClick={() => setCompareMarkId(m.id)}
                        >
                          <SplitSquareHorizontal size={12} />
                          比較
                        </button>
                      )}
                      {onVerify && (m.verification || m.lastExportId) && (
                        <button
                          type="button"
                          disabled={verifyingId === m.id}
                          title="修正後の画面を再撮影して Before/After 差分を検証"
                          onClick={() => onVerify(m)}
                        >
                          <RefreshCw size={12} />
                          {verifyingId === m.id
                            ? "検証中…"
                            : m.verification
                              ? "再検証"
                              : "After を検証"}
                        </button>
                      )}
                      {onExportTest && (
                        <button
                          type="button"
                          title="Playwright 回帰テスト (.spec.ts) をダウンロード"
                          onClick={() => onExportTest(m)}
                        >
                          <FileCode2 size={12} />
                          .spec.ts
                        </button>
                      )}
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
      {moving && sessionRef.current && (
        <div
          ref={ghostRef}
          className="kanban-card kanban-ghost"
          aria-hidden="true"
          style={{ width: sessionRef.current.width, height: sessionRef.current.height }}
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
      {compareMark?.verification && (
        <Dialog
          wide
          title={`Before / After 検証 — #${compareMark.num} (rev #${compareMark.verification.rev} · ${verificationDiffLabel(compareMark.verification)})`}
          onClose={() => setCompareMarkId(null)}
        >
          <div className="verify-compare-grid">
            {compareMark.verification.beforeCropUrl && (
              <figure>
                <figcaption>Before（指摘時）</figcaption>
                <img src={compareMark.verification.beforeCropUrl} alt="Before crop" />
              </figure>
            )}
            {compareMark.verification.afterCropUrl && (
              <figure>
                <figcaption>After（修正後 rev #{compareMark.verification.rev}）</figcaption>
                <img src={compareMark.verification.afterCropUrl} alt="After crop" />
              </figure>
            )}
            {compareMark.verification.diffUrl && (
              <figure>
                <figcaption>差分ハイライト（{compareMark.verification.diffRatio}%）</figcaption>
                <img src={compareMark.verification.diffUrl} alt="Diff highlight" />
              </figure>
            )}
          </div>
          <div className="dialog-actions">
            {onVerify && (
              <button
                type="button"
                className="btn"
                disabled={verifyingId === compareMark.id}
                onClick={() => onVerify(compareMark)}
              >
                <RefreshCw size={14} />
                {verifyingId === compareMark.id ? "再撮影中…" : "After を再撮影"}
              </button>
            )}
            {onExportTest && (
              <button type="button" className="btn" onClick={() => onExportTest(compareMark)}>
                <FileCode2 size={14} />
                回帰テスト (.spec.ts) を書き出す
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                commit(compareMark, "doing");
                setCompareMarkId(null);
              }}
            >
              対応中へ戻す（要再修正）
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                commit(compareMark, "done");
                setCompareMarkId(null);
              }}
            >
              確認OK（完了）
            </button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
