import { useViewState, SyncViewButton } from "./WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowRight, Check, Trash2, X } from "lucide-react";
import { AnnotationButtons, NewlineHint, submitAnnotation } from "./AnnotationKeys";
import { icons } from "./DrawingTools";
import { colors, displayPartLabel, isConnectorShape, names, shapeKinds } from "./model";
import type { Kind, Mark, ShapeKind, Size } from "./model";

export const rectangleOptions = [
  { id: "side", name: "右パネル", description: "入力欄をインスペクターに置く" },
  { id: "bar", name: "下部バー", description: "キャンバスの下でコメントする" },
  { id: "edge", name: "枠外ポップアップ", description: "描いた枠のすぐ外で入力する" },
  {
    id: "later",
    name: "枠を先に保存",
    description: "枠を確定し、必要なものだけ後からコメントする",
  },
] as const;
export type RectangleMode = (typeof rectangleOptions)[number]["id"];

type Props = {
  mode: RectangleMode;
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
function anchorSelectors(kind: Kind) {
  switch (kind) {
    case "rectangle":
      return [".shape.rectangle"];
    case "ellipse":
      return [".shape.ellipse"];
    case "comment":
      return [".mark-pin"];
    case "arrow":
      return [".arrow-layer line", ".mark-pin"];
    case "text":
      return [".canvas-text", ".mark-pin"];
  }
}

function anchorRect(elements: Element[]) {
  const rects = elements
    .map((node) => node.getBoundingClientRect())
    .filter((r) => r.width > 0 || r.height > 0 || r.left > 0 || r.top > 0);
  if (!rects.length) return undefined;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function AnchoredMarkEditor({
  mode,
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
  const isRectangle = mark.kind === "rectangle";
  const hasDimensions = mark.kind === "rectangle" || mark.kind === "ellipse";
  const requiresBody = mark.kind === "comment" || mark.kind === "text";
  const label = names[mark.kind];
  const Icon = icons[mark.kind];
  const outlineOnly = isRectangle && mode === "later" && !existing;
  const placement = isRectangle ? (mode === "later" ? (existing ? "side" : "bar") : mode) : "edge";
  const width = Math.round(
    Math.abs(mark.start.x - mark.end.x) * (mark.surface === "canvas" ? 1 : size.width),
  );
  const height = Math.round(
    Math.abs(mark.start.y - mark.end.y) * (mark.surface === "canvas" ? 1 : size.height),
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
    const anchors = Array.from(
      new Set(
        selectors.flatMap((selector) =>
          Array.from(document.querySelectorAll(selector + '[data-hit="' + escapedId + '"]')),
        ),
      ),
    );
    const side = document.querySelector(".inspector .side-scroll");
    const dock = document.querySelector(".tool-area")!;
    if (!el.open) el.show();
    function place() {
      const gap = 10,
        clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
      const dockRect = dock.getBoundingClientRect(),
        sideRect = side?.getBoundingClientRect();
      const sideVisible = sideRect && sideRect.top < innerHeight - 130 && sideRect.width > 190;
      let layout = placement;
      if (layout === "side" && !sideVisible) layout = "bar";
      el.dataset.layout = layout;
      el.style.width =
        Math.min(
          innerWidth - gap * 2,
          layout === "side"
            ? sideRect!.width - 24
            : layout === "bar"
              ? Math.min(830, dockRect.width - 16)
              : 288,
        ) + "px";
      if (manualPosRef.current) {
        const mx = clamp(manualPosRef.current.x, gap, innerWidth - el.offsetWidth - gap);
        const my = clamp(manualPosRef.current.y, gap, innerHeight - el.offsetHeight - gap);
        el.style.left = mx + "px";
        el.style.top = my + "px";
        return;
      }
      const boxRects = anchors
        .filter((node) => node.matches(".shape"))
        .map((node) => ({
          part: Number(node.getAttribute("data-part") ?? 0),
          rect: node.getBoundingClientRect(),
        }))
        .filter((item) => item.rect.width > 0 || item.rect.height > 0);
      // Anchor beside the most recently added box figure instead of a diagonal connector or giant union box.
      boxRects.sort((a, b) => b.part - a.part);
      const primary = boxRects[0]?.rect ?? anchorRect(anchors);
      const allRects = boxRects.length
        ? boxRects.map((item) => item.rect)
        : primary
          ? [primary]
          : [];
      const w = el.offsetWidth,
        h = el.offsetHeight;
      let x = layout === "side" ? sideRect!.left + 12 : dockRect.left + (dockRect.width - w) / 2;
      let y =
        layout === "side" ? sideRect!.top + 14 : Math.min(innerHeight, dockRect.bottom) - h - 6;
      if (layout === "edge" && primary) {
        const previewCard = anchors[0]?.closest<HTMLElement>(".preview-window");
        const rawCardRect =
          drawKind && previewCard && mark.variant !== null
            ? previewCard.getBoundingClientRect()
            : null;
        // On small multi-card tiles, step just outside the card so the user can draw a 2nd shape freely.
        // On wide/single previews, anchor directly beside the latest rectangle so the editor stays close.
        const cardRect = rawCardRect && rawCardRect.width < 680 ? rawCardRect : null;
        const maxRight =
          sideVisible && sideRect
            ? Math.min(innerWidth - gap, sideRect.left - gap)
            : innerWidth - gap;
        const placesFor = (target: {
          left: number;
          top: number;
          right: number;
          bottom: number;
        }): [number, number][] => {
          const by = clamp(target.top, gap, innerHeight - h - gap);
          const bx = clamp(target.left, gap, innerWidth - w - gap);
          return [
            [target.right + gap, by],
            [target.left - w - gap, by],
            [bx, target.bottom + gap],
            [bx, target.top - h - gap],
          ];
        };
        const cardPlaces: [number, number][] = cardRect
          ? [
              [cardRect.right + gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
              [cardRect.left - w - gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
              [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.bottom + gap],
              [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.top - h - gap],
            ]
          : [];
        const primaryPlaces = placesFor(primary);
        const otherPlaces = allRects.slice(1).flatMap(placesFor);
        const fitsInStage = ([left, top]: [number, number]) =>
          left >= gap && top >= gap && left + w <= maxRight && top + h <= innerHeight - gap;
        const fitsViewport = ([left, top]: [number, number]) =>
          left >= gap && top >= gap && left + w <= innerWidth - gap && top + h <= innerHeight - gap;
        const clearOf = (
          [left, top]: [number, number],
          boxes: { left: number; top: number; right: number; bottom: number }[],
        ) =>
          boxes.every(
            (b) =>
              left + w <= b.left - 4 ||
              left >= b.right + 4 ||
              top + h <= b.top - 4 ||
              top >= b.bottom + 4,
          );
        const fit =
          cardPlaces.find(fitsInStage) ??
          primaryPlaces.find((p) => fitsInStage(p) && clearOf(p, allRects)) ??
          primaryPlaces.find((p) => fitsInStage(p) && clearOf(p, [primary])) ??
          otherPlaces.find((p) => fitsInStage(p) && clearOf(p, allRects)) ??
          cardPlaces.find(fitsViewport) ??
          primaryPlaces.find((p) => fitsViewport(p) && clearOf(p, [primary]));
        if (fit) [x, y] = fit;
        else {
          el.dataset.layout = "bar";
          el.style.width = Math.min(innerWidth - 20, 830, dockRect.width - 16) + "px";
          x = dockRect.left + (dockRect.width - el.offsetWidth) / 2;
          y = Math.min(innerHeight, dockRect.bottom) - el.offsetHeight - 6;
        }
      }
      // A short or scrolled viewport can put the dock next to the frame.
      // Use the opposite viewport edge if the clamped editor would cover the primary figure.
      x = clamp(x, gap, innerWidth - el.offsetWidth - gap);
      y = clamp(y, gap, innerHeight - el.offsetHeight - gap);
      if (
        primary &&
        x < primary.right + 4 &&
        x + el.offsetWidth > primary.left - 4 &&
        y < primary.bottom + 4 &&
        y + el.offsetHeight > primary.top - 4
      ) {
        if (primary.top >= el.offsetHeight + 2 * gap) y = primary.top - el.offsetHeight - gap;
        else if (innerHeight - primary.bottom >= el.offsetHeight + 2 * gap)
          y = primary.bottom + gap;
      }
      el.style.left = x + "px";
      el.style.top = y + "px";
    }
    placeRef.current = place;
    place();
    const raf = requestAnimationFrame(place);
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(dock);
    if (side) observer.observe(side);
    for (const anchor of anchors) observer.observe(anchor);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      placeRef.current = null;
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [mark.id, mark.kind, mark.variant, placement, extraCount, drawKind]);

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
          {!outlineOnly && onDrawKindChange && (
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
        {!outlineOnly && extraCount > 0 && (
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
              return (
                <span className="shape-chip-wrap" key={i}>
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
                        // Rewrite inserted figure labels in body that shift down after deletion (e.g. 1-3 -> 1-2).
                        const nextExtra = mark.extra?.filter((_, idx) => idx !== i);
                        const rewrites = new Map<string, string>();
                        if (mark.extra && nextExtra) {
                          let nextIdx = 0;
                          for (let j = 0; j < mark.extra.length; j++) {
                            if (j === i) continue;
                            if (!isConnectorShape(mark.extra[j])) {
                              const oldLbl = displayPartLabel(mark, j + 1);
                              const newLbl = displayPartLabel(
                                { num: mark.num, extra: nextExtra },
                                nextIdx + 1,
                              );
                              if (oldLbl !== newLbl) rewrites.set(oldLbl, newLbl);
                            }
                            nextIdx++;
                          }
                        }
                        let nextBody = body;
                        if (rewrites.size) {
                          for (const [oldLbl, newLbl] of rewrites) {
                            const escaped = oldLbl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                            nextBody = nextBody.replace(
                              new RegExp(`(^|[^\\d-])${escaped}(?=[^\\d-]|$)`, "g"),
                              `$1${newLbl}`,
                            );
                          }
                          setBody(nextBody);
                        }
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
        {!outlineOnly && (pendingConnect || drawKind || mark.kind === "comment") && (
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
        {!outlineOnly && (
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
        )}
        {!outlineOnly && mark.target && (
          <code className="target-code" title={mark.target.selector}>
            {mark.target.selector}
          </code>
        )}
        <SyncViewButton />
        <div className="rect-edit-actions">
          {!outlineOnly && (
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
          )}
          {existing && (
            <button type="button" className="icon tiny" onClick={onDelete} aria-label="削除">
              <Trash2 size={15} />
            </button>
          )}
          {!outlineOnly && <NewlineHint />}
          <AnnotationButtons
            onCancel={onClose}
            outlineOnly={outlineOnly}
            disabled={requiresBody && !body.trim()}
          />
        </div>
      </form>
    </dialog>
  );
}

export function RectangleReplay({ option }: { option: (typeof rectangleOptions)[number] }) {
  const image = "/reviews/rectangles/" + option.id + ".gif";
  return (
    <main className="rectangle-replay">
      <img src={image} alt={option.description + "操作 GIF"} />
      <footer>
        <span>{option.description}</span>
        <a target="_parent" href={image}>
          GIF を開く
        </a>
        <a className="btn primary" target="_parent" href={"/?review=scope&rect=" + option.id}>
          この案を試す
        </a>
      </footer>
    </main>
  );
}
