import { useViewState } from "../common/viewSession";
import { SyncViewButton } from "../common/WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowRight, Check, Trash2, X } from "lucide-react";
import { AnnotationButtons, NewlineHint } from "./AnnotationKeys";
import { icons } from "./toolIcons";
import { submitAnnotation } from "../../lib/annotationKeys";
import { Rect } from "../../lib/geometry";
import { colors, displayPartLabel, isConnectorShape, names, shapeKinds } from "../../lib/model";
import type { Mark, ShapeKind, Size } from "../../lib/model";
import { anchorSelectors, placeAnchoredEditor, rewriteDeletedShapeLabels } from "./editorPlacement";

type Props = {
  mark: Mark;
  size: Size;
  existing: boolean;
  onClose: () => void;
  onSave: (m: Mark) => void;
  onDelete: () => void;
  onColor: (color: string) => void;
  /** Currently armed shape for continuous drawing while this editor stays open. */
  drawKind?: ShapeKind | null;
  /** True while a pulled connector arrow has landed and is waiting for the 2nd box. */
  pendingConnect?: boolean;
  /** Temporarily hides the floating editor while resizing, moving, or pulling connectors. */
  suppressed?: boolean;
  onDrawKindChange?: (kind: ShapeKind | null) => void;
  onRemoveShape?: (index: number, nextBody?: string, prevBody?: string) => void;
};
export function AnchoredMarkEditor({
  mark,
  size,
  existing,
  onClose,
  onSave,
  onDelete,
  onColor,
  drawKind = null,
  pendingConnect = false,
  suppressed = false,
  onDrawKindChange,
  onRemoveShape,
}: Props) {
  const [body, setBody] = useViewState("note.body." + mark.id, mark.body);
  const lastPropBodyRef = useRef(mark.body);
  useEffect(() => {
    if (mark.body !== lastPropBodyRef.current) {
      lastPropBodyRef.current = mark.body;
      setBody(mark.body);
    }
  }, [mark.body, setBody]);
  const [hoveredPart, setHoveredPart] = useState<number | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const manualPosRef = useRef<{ x: number; y: number } | null>(null);
  const placeRef = useRef<(() => void) | null>(null);
  const pendingConnectRef = useRef(pendingConnect);
  pendingConnectRef.current = pendingConnect;
  const hasDimensions = mark.kind === "rectangle" || mark.kind === "ellipse";
  const requiresBody = mark.kind === "comment" || mark.kind === "text";
  const label = names[mark.kind];
  const Icon = icons[mark.kind];
  const { width, height } = Rect.fromNormalized(
    mark.start,
    mark.end,
    mark.surface === "canvas" ? { width: 1, height: 1 } : size,
  );
  const extraCount = mark.extra?.length ?? 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const inInput =
        e.target instanceof Element &&
        !!e.target.closest("input,textarea,select,button,a,[contenteditable=true]");
      if (
        e.key === "Enter" &&
        !inInput &&
        !e.isComposing &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !pendingConnectRef.current &&
        textareaRef.current
      ) {
        e.preventDefault();
        textareaRef.current.focus();
      }
    };
    let outsideStart: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
      if (
        pendingConnectRef.current ||
        e.target.closest(
          ".rect-editor,.tool-dock,[data-handle],.mark-pin,.shape,.arrow-layer line,.outer-connect-anchor",
        )
      ) {
        outsideStart = null;
        return;
      }
      outsideStart = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (!outsideStart || outsideStart.id !== e.pointerId) return;
      const dist = Math.hypot(e.clientX - outsideStart.x, e.clientY - outsideStart.y);
      outsideStart = null;
      if (dist < 4) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, [onClose]);

  useEffect(() => {
    if (hoveredPart === null) return;
    const selector = `[data-hit="${CSS.escape(mark.id)}"][data-part="${hoveredPart}"]`;
    const nodes = Array.from(document.querySelectorAll(selector));
    for (const node of nodes) node.classList.add("is-part-highlight");
    return () => {
      for (const node of nodes) node.classList.remove("is-part-highlight");
    };
  }, [hoveredPart, mark.id, extraCount]);

  useLayoutEffect(() => {
    const el = ref.current!;
    if (!el.open) el.show();
    return () => {
      if (el.open) el.close();
    };
  }, [mark.id]);

  useLayoutEffect(() => {
    const el = ref.current!;
    const escapedId = CSS.escape(mark.id);
    const selectors = [
      ...anchorSelectors(mark.kind),
      ".shape",
      ".arrow-layer line",
      ".mark-pin.part-pin",
    ];
    const queryAnchors = () =>
      Array.from(
        new Set(
          selectors.flatMap((selector) =>
            Array.from(document.querySelectorAll(selector + '[data-hit="' + escapedId + '"]')),
          ),
        ),
      );
    const side = document.querySelector(".inspector .side-scroll");
    const dock = document.querySelector(".tool-area")!;
    if (!el.open) el.show();
    const observedAnchors = new Set<Element>();
    const observer = new ResizeObserver(() => place());
    observer.observe(el);
    observer.observe(dock);
    if (side) observer.observe(side);
    const syncObservedAnchors = (anchors: Element[]) => {
      const next = new Set(anchors);
      for (const node of observedAnchors) {
        if (!next.has(node) || !node.isConnected) {
          observer.unobserve(node);
          observedAnchors.delete(node);
        }
      }
      for (const node of next) {
        if (!observedAnchors.has(node)) {
          observer.observe(node);
          observedAnchors.add(node);
        }
      }
    };
    const place = () => {
      const anchors = queryAnchors();
      syncObservedAnchors(anchors);
      placeAnchoredEditor({
        el,
        anchors,
        dock,
        side,
        drawKind,
        markVariant: mark.variant,
        manualPos: manualPosRef.current,
      });
    };
    placeRef.current = place;
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      placeRef.current = null;
      cancelAnimationFrame(raf);
      observer.disconnect();
      observedAnchors.clear();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [mark.id, mark.kind, mark.variant, extraCount, drawKind]);

  useLayoutEffect(() => {
    if (!suppressed) placeRef.current?.();
  }, [mark.start.x, mark.start.y, mark.end.x, mark.end.y, mark.extra, suppressed]);

  // Comment / legacy text marks focus immediately once the dialog is opened by el.show().
  useLayoutEffect(() => {
    if (requiresBody) textareaRef.current?.focus({ preventScroll: true });
  }, [mark.id, requiresBody]);

  function insertPartRef(refText: string) {
    setBody((prev) => (prev && !/\s$/.test(prev) ? prev + " " + refText : prev + refText));
    textareaRef.current?.focus();
  }

  function startDragEditor(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const el = ref.current;
    if (!el) return;
    const startRect = el.getBoundingClientRect();
    const ox = e.clientX - startRect.left;
    const oy = e.clientY - startRect.top;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      const gap = 8;
      const x = Math.max(gap, Math.min(innerWidth - el.offsetWidth - gap, ev.clientX - ox));
      const y = Math.max(gap, Math.min(innerHeight - el.offsetHeight - gap, ev.clientY - oy));
      manualPosRef.current = { x, y };
      el.style.left = x + "px";
      el.style.top = y + "px";
    };
    const onEnd = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onEnd);
      target.removeEventListener("pointercancel", onEnd);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onEnd);
    target.addEventListener("pointercancel", onEnd);
  }

  return (
    <dialog
      ref={ref}
      className={"rect-editor" + (suppressed ? " is-suppressed" : "")}
      data-scope-component="AnchoredMarkEditor"
      data-scope-source="src/RectangleEditor.tsx"
      aria-label={label + " #" + mark.num + " の注釈"}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...mark, body: body.trim() });
        }}
      >
        <div className="rect-heading" onPointerDown={startDragEditor}>
          <Icon size={16} style={{ color: mark.color }} />
          <strong>
            {label} #{mark.num}
          </strong>
          {hasDimensions && !extraCount && (
            <code>
              {width} × {height} px
            </code>
          )}
          {onDrawKindChange && (
            <div className="rect-shape-seg" role="group" aria-label="続けて描く図形">
              {shapeKinds.map((kind) => {
                const ShapeIcon = icons[kind];
                const active = drawKind === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    className={active ? "active" : undefined}
                    aria-pressed={active}
                    aria-label={names[kind] + "を追加"}
                    title={
                      active
                        ? names[kind] + "を連続追加中（クリックで一時停止）"
                        : names[kind] + "に切り替えて続けて描く"
                    }
                    onClick={() => onDrawKindChange(active ? null : kind)}
                  >
                    <ShapeIcon size={14} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {extraCount > 0 && (
          <div className="rect-shapes" role="group" aria-label="この注釈の図形">
            <span
              className="shape-chip"
              style={{ color: mark.color }}
              onMouseEnter={() => setHoveredPart(0)}
              onMouseLeave={() => setHoveredPart(null)}
            >
              <button
                type="button"
                className="shape-chip-ref"
                title={"本文に " + mark.num + " を挿入"}
                onClick={() => insertPartRef(String(mark.num))}
              >
                <Icon size={12} />
                {mark.num}
              </button>
            </span>
            {mark.extra?.map((shape, i) => {
              if (isConnectorShape(shape)) return null;
              const ShapeIcon = icons[shape.kind];
              const name = displayPartLabel(mark, i + 1);
              const part = i + 1;
              const linked = mark.extra?.some((s) => isConnectorShape(s) && s.toPart === part);
              const shapeKey = `${shape.kind}:${shape.start.x}:${shape.start.y}:${shape.end.x}:${shape.end.y}`;
              return (
                <span className="shape-chip-wrap" key={shapeKey}>
                  {linked && (
                    <ArrowRight size={11} className="shape-chip-arrow" aria-hidden="true" />
                  )}
                  <span
                    className="shape-chip"
                    style={{ color: mark.color }}
                    onMouseEnter={() => setHoveredPart(part)}
                    onMouseLeave={() => setHoveredPart(null)}
                  >
                    <button
                      type="button"
                      className="shape-chip-ref"
                      title={"本文に " + name + " を挿入"}
                      onClick={() => insertPartRef(name)}
                    >
                      <ShapeIcon size={12} />
                      {name}
                    </button>
                    <button
                      type="button"
                      className="shape-chip-del"
                      aria-label={"図形 " + name + " を削除"}
                      title={"図形 " + name + " を削除"}
                      onClick={() => {
                        setHoveredPart(null);
                        const nextBody = rewriteDeletedShapeLabels(mark, i, body);
                        if (nextBody !== body) setBody(nextBody);
                        if (document.activeElement instanceof HTMLElement) {
                          document.activeElement.blur();
                        }
                        onRemoveShape?.(i, nextBody, body);
                      }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                </span>
              );
            })}
          </div>
        )}
        {(pendingConnect || drawKind || mark.kind === "comment") && (
          <p className="rect-draw-hint">
            {pendingConnect ? (
              <>
                ドラッグで<strong>2枠目のサイズを指定</strong> · 右クリックで同サイズ
              </>
            ) : mark.kind === "comment" && !drawKind ? (
              <>
                ピン移動 · 周囲の <strong>+</strong>（少し外）から引き出し線
              </>
            ) : drawKind === "arrow" ? (
              mark.kind === "arrow" && !extraCount ? (
                <>
                  両端の丸ハンドルで調整 · <kbd>Enter</kbd> でコメント
                </>
              ) : (
                <>
                  枠のどこからでもドラッグで<strong>矢印＋2枠目</strong> · <kbd>Enter</kbd>{" "}
                  でコメント
                </>
              )
            ) : drawKind === "rectangle" || drawKind === "ellipse" ? (
              <>
                内側移動・角リサイズ · 枠の<strong>少し外の +</strong> から線出し · <kbd>Enter</kbd>{" "}
                でコメント
              </>
            ) : (
              <>
                開いたまま画面をドラッグで<strong>{names[drawKind!]}</strong>を追加
              </>
            )}
          </p>
        )}
        <label className="rect-note">
          <span>フィードバック</span>
          <textarea
            ref={textareaRef}
            autoFocus={requiresBody}
            aria-label="フィードバック"
            placeholder={
              mark.kind === "text"
                ? "テキストを入力…"
                : requiresBody
                  ? "コメントを入力…"
                  : "Enter またはクリックでコメントを入力…"
            }
            rows={2}
            value={body}
            required={requiresBody}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={submitAnnotation}
          />
        </label>
        {mark.target && (
          <code className="target-code" title={mark.target.selector}>
            {mark.target.selector}
          </code>
        )}
        <SyncViewButton />
        <div className="rect-edit-actions">
          <div className="swatches" aria-label="注釈の色">
            {colors.map((c, i) => (
              <button
                key={c}
                type="button"
                aria-label={["パープル", "オレンジ", "グリーン", "ピンク"][i]}
                aria-pressed={c === mark.color}
                onClick={() => onColor(c)}
                style={{ background: c }}
              >
                {mark.color === c && <Check size={12} />}
              </button>
            ))}
          </div>
          {existing && (
            <button type="button" className="icon tiny" onClick={onDelete} aria-label="削除">
              <Trash2 size={15} />
            </button>
          )}
          <NewlineHint />
          <AnnotationButtons onCancel={onClose} disabled={requiresBody && !body.trim()} />
        </div>
      </form>
    </dialog>
  );
}
