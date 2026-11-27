import { useViewState, SyncViewButton } from "./WorkspaceView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Check, Trash2, X } from "lucide-react";
import { AnnotationButtons, NewlineHint, submitAnnotation } from "./AnnotationKeys";
import { icons } from "./DrawingTools";
import { colors, names, partLabel, shapeKinds } from "./model";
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
  onDrawKindChange?: (kind: ShapeKind | null) => void;
  onRemoveShape?: (index: number) => void;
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
  onDrawKindChange,
  onRemoveShape,
}: Props) {
  const [body, setBody] = useViewState("note.body." + mark.id, mark.body);
  const [hoveredPart, setHoveredPart] = useState<number | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const manualPosRef = useRef<{ x: number; y: number } | null>(null);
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
      }
    };
    let outsideStart: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
      if (e.target.closest(".rect-editor,.tool-dock")) {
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
      const r = anchorRect(anchors),
        w = el.offsetWidth,
        h = el.offsetHeight;
      let x = layout === "side" ? sideRect!.left + 12 : dockRect.left + (dockRect.width - w) / 2;
      let y =
        layout === "side" ? sideRect!.top + 14 : Math.min(innerHeight, dockRect.bottom) - h - 6;
      if (layout === "edge" && r) {
        const previewCard = anchors[0]?.closest<HTMLElement>(".preview-window");
        const cardRect =
          drawKind && previewCard && mark.variant !== null
            ? previewCard.getBoundingClientRect()
            : null;
        const by = clamp(r.top, gap, innerHeight - h - gap),
          bx = clamp(r.left, gap, innerWidth - w - gap);
        const cardPlaces: [number, number][] = cardRect
          ? [
              [cardRect.right + gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
              [cardRect.left - w - gap, clamp(cardRect.top, gap, innerHeight - h - gap)],
              [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.bottom + gap],
              [clamp(cardRect.left, gap, innerWidth - w - gap), cardRect.top - h - gap],
            ]
          : [];
        const shapePlaces: [number, number][] = [
          [r.right + gap, by],
          [r.left - w - gap, by],
          [bx, r.bottom + gap],
          [bx, r.top - h - gap],
        ];
        const fits = ([left, top]: [number, number]) =>
          left >= gap && top >= gap && left + w <= innerWidth - gap && top + h <= innerHeight - gap;
        const fit = cardPlaces.find(fits) ?? shapePlaces.find(fits);
        if (fit) [x, y] = fit;
        else {
          el.dataset.layout = "bar";
          el.style.width = Math.min(innerWidth - 20, 830, dockRect.width - 16) + "px";
          x = dockRect.left + (dockRect.width - el.offsetWidth) / 2;
          y = Math.min(innerHeight, dockRect.bottom) - el.offsetHeight - 6;
        }
      }
      // A short or scrolled viewport can put the dock next to the frame.
      // Use the opposite viewport edge if the clamped editor would cover it.
      x = clamp(x, gap, innerWidth - el.offsetWidth - gap);
      y = clamp(y, gap, innerHeight - el.offsetHeight - gap);
      if (
        r &&
        x < r.right + 4 &&
        x + el.offsetWidth > r.left - 4 &&
        y < r.bottom + 4 &&
        y + el.offsetHeight > r.top - 4
      ) {
        if (r.top >= el.offsetHeight + 2 * gap) y = r.top - el.offsetHeight - gap;
        else if (innerHeight - r.bottom >= el.offsetHeight + 2 * gap) y = r.bottom + gap;
      }
      el.style.left = x + "px";
      el.style.top = y + "px";
    }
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
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      if (el.open) el.close();
    };
  }, [mark.id, mark.kind, mark.variant, placement, extraCount, drawKind]);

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
      className="rect-editor"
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
              const ShapeIcon = icons[shape.kind];
              const name = partLabel(mark.num, i + 1);
              return (
                <span
                  className="shape-chip"
                  key={i}
                  style={{ color: mark.color }}
                  onMouseEnter={() => setHoveredPart(i + 1)}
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
                      onRemoveShape?.(i);
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              );
            })}
          </div>
        )}
        {!outlineOnly && drawKind && (
          <p className="rect-draw-hint">
            開いたまま画面をドラッグで<strong>{names[drawKind]}</strong>を追加
          </p>
        )}
        {!outlineOnly && (
          <label className="rect-note">
            <span>フィードバック</span>
            <textarea
              ref={textareaRef}
              autoFocus
              aria-label="フィードバック"
              placeholder={mark.kind === "text" ? "テキストを入力…" : "コメントを入力…"}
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
