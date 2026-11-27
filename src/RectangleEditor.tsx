import { useViewState, SyncViewButton } from "./WorkspaceView";
import { useLayoutEffect, useRef } from "react";
import { Check, Trash2 } from "lucide-react";
import { AnnotationButtons, NewlineHint, submitAnnotation } from "./AnnotationKeys";
import { icons } from "./DrawingTools";
import { colors, names } from "./model";
import type { Kind, Mark, Size } from "./model";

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
}: Props) {
  const [body, setBody] = useViewState("note.body." + mark.id, mark.body);
  const ref = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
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

  useLayoutEffect(() => {
    const el = ref.current!;
    const escapedId = CSS.escape(mark.id);
    const anchors = anchorSelectors(mark.kind).flatMap((selector) =>
      Array.from(document.querySelectorAll(selector + '[data-hit="' + escapedId + '"]')),
    );
    const side = document.querySelector(".inspector .side-scroll");
    const dock = document.querySelector(".tool-area")!;
    el.showModal();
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
              : 268,
        ) + "px";
      const r = anchorRect(anchors),
        w = el.offsetWidth,
        h = el.offsetHeight;
      let x = layout === "side" ? sideRect!.left + 12 : dockRect.left + (dockRect.width - w) / 2;
      let y =
        layout === "side" ? sideRect!.top + 14 : Math.min(innerHeight, dockRect.bottom) - h - 6;
      if (layout === "edge" && r) {
        const by = clamp(r.top, gap, innerHeight - h - gap),
          bx = clamp(r.left, gap, innerWidth - w - gap);
        const places = [
          [r.right + gap, by],
          [r.left - w - gap, by],
          [bx, r.bottom + gap],
          [bx, r.top - h - gap],
        ];
        const fit = places.find(
          ([left, top]) =>
            left >= gap &&
            top >= gap &&
            left + w <= innerWidth - gap &&
            top + h <= innerHeight - gap,
        );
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
      el.close();
    };
  }, [mark.id, mark.kind, placement]);
  return (
    <dialog
      ref={ref}
      className="rect-editor"
      data-scope-component="AnchoredMarkEditor"
      data-scope-source="src/RectangleEditor.tsx"
      aria-label={label + " #" + mark.num + " の注釈"}
      onPointerDown={(e) => {
        outsidePress.current =
          e.target === e.currentTarget && !onEditor(e.currentTarget, e.clientX, e.clientY);
      }}
      onClick={(e) => {
        if (
          outsidePress.current &&
          e.target === e.currentTarget &&
          !onEditor(e.currentTarget, e.clientX, e.clientY)
        )
          onClose();
        outsidePress.current = false;
      }}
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
        <div className="rect-heading">
          <Icon size={16} style={{ color: mark.color }} />
          <strong>
            {label} #{mark.num}
          </strong>
          {hasDimensions && (
            <code>
              {width} × {height} px
            </code>
          )}
        </div>
        {!outlineOnly && (
          <label className="rect-note">
            <span>フィードバック</span>
            <textarea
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

function onEditor(el: HTMLDialogElement, x: number, y: number) {
  const r = el.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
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
