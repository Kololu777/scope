import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Graphic, Overlay } from "./Overlay";
import { pageView } from "../../lib/inspect";
import type { Mark, Point, Shape, ShapeKind } from "../../lib/model";

type Props = {
  armed: boolean;
  /** The figure being drawn. Extra figures of an outer annotation can be arrows or ellipses. */
  kind?: ShapeKind;
  /** Keep the drag in outer-screen units, also above previews and the canvas. */
  outerOnly?: boolean;
  marks: Mark[];
  selected: string | null;
  color: string;
  nextNumber: number;
  onDraw: (variant: string | null, start: Point, end: Point) => void;
  onDisarm: () => void;
  onSelect: (id: string | null) => void;
  onEdit: (m: Mark) => void;
  onGeometry: (
    id: string,
    a: Point,
    b: Point,
    extra?: Shape[],
    part?: number | "all",
    shapeId?: string,
  ) => void;
};

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}
function normalized(p: Point, r: { left: number; top: number; width: number; height: number }) {
  const fraction = (n: number) => Math.max(0, Math.min(1, n));
  return { x: fraction((p.x - r.left) / r.width), y: fraction((p.y - r.top) / r.height) };
}
function contains(r: DOMRect, p: Point) {
  return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
}

// In self-review a rectangle can cross the border of an iframe. Keep one pointer
// owner until release, then determine which coordinate system contains the drag.
export function WorkspaceRectangles(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const layer = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ a: Point; b: Point } | null>(null);
  const [size, setSize] = useState(viewport);
  const [view, setView] = useState(() => pageView(window));
  useLayoutEffect(() => {
    const resize = () => setSize(viewport()),
      scroll = () => setView(pageView(window));
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", scroll);
    };
  }, []);
  useEffect(() => {
    if (!props.armed) return;
    const host = layer.current!;
    let press: {
      id: number;
      start: Point;
      preview: HTMLElement | null;
      control: boolean;
      moved: boolean;
      owner: Element;
    } | null = null;
    function down(e: PointerEvent) {
      if (
        press ||
        !e.isPrimary ||
        e.button !== 0 ||
        !(e.target instanceof Element) ||
        e.target.closest(
          (latest.current.outerOnly ? ".rect-editor,.tool-dock," : ".infinite-stage,") +
            "dialog,input,textarea,select,[contenteditable=true]",
        )
      )
        return;
      const owner = e.target;
      press = {
        id: e.pointerId,
        start: { x: e.clientX, y: e.clientY },
        preview: owner.closest<HTMLElement>(".preview-window"),
        control: !!owner.closest("button,a,label,summary"),
        moved: false,
        owner,
      };
      owner.setPointerCapture(e.pointerId);
      e.stopPropagation();
      // Avoid native text/image dragging across the UI. A plain click still activates controls.
      e.preventDefault();
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== press?.id || !press) return;
      const b = { x: e.clientX, y: e.clientY };
      if (!press.moved && Math.hypot(b.x - press.start.x, b.y - press.start.y) < 4) return;
      if (!press.moved) {
        host.setPointerCapture(e.pointerId);
        press.moved = true;
      }
      e.stopPropagation();
      setDrag({ a: press.start, b });
    }
    function clear() {
      if (press) {
        for (const el of [host, press.owner])
          if (el.hasPointerCapture(press.id)) el.releasePointerCapture(press.id);
      }
      press = null;
      setDrag(null);
    }
    function up(e: PointerEvent) {
      if (!press || press.id !== e.pointerId) return;
      const { start, preview, control } = press,
        end = { x: e.clientX, y: e.clientY };
      const drew = Math.hypot(end.x - start.x, end.y - start.y) >= 4;
      e.stopPropagation();
      clear();
      if (!drew) {
        if (!control) latest.current.onDisarm();
        return;
      }
      const box = preview?.getBoundingClientRect(),
        id = preview?.closest<HTMLElement>("[data-variant-id]")?.dataset.variantId;
      if (!latest.current.outerOnly && box && id && contains(box, start) && contains(box, end)) {
        latest.current.onDraw(id, normalized(start, box), normalized(end, box));
      } else {
        const screen = { left: 0, top: 0, ...viewport() };
        latest.current.onDraw(null, normalized(start, screen), normalized(end, screen));
      }
    }
    function cancel(e: PointerEvent) {
      if (press?.id === e.pointerId) clear();
    }
    function lost(e: PointerEvent) {
      if (e.target === host) cancel(e);
    }
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener("pointerdown", down, options);
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", up, options);
    window.addEventListener("pointercancel", cancel, options);
    window.addEventListener("lostpointercapture", lost, options);
    window.addEventListener("blur", clear, options);
    return () => {
      listeners.abort();
      clear();
    };
  }, [props.armed]);
  const screen = { left: 0, top: 0, ...size };
  return (
    <div
      className={"outer-ink" + (props.armed ? " is-drawing" : "")}
      ref={layer}
      data-outer-annotations=""
    >
      {!!props.marks.length && (
        <Overlay
          variant={null}
          marks={props.marks}
          selected={props.selected}
          view={view}
          size={size}
          color={props.color}
          tool="select"
          inspect={false}
          measurement={null}
          onSelect={props.onSelect}
          onEditMark={props.onEdit}
          onGeometry={props.onGeometry}
          onDisarm={props.onDisarm}
          onCreate={() => {}}
          onInspect={() => {}}
        />
      )}
      {drag && (
        <Graphic
          mark={{
            id: "outer-draft",
            variant: null,
            num: props.nextNumber,
            kind: props.kind ?? "rectangle",
            start: normalized(drag.a, screen),
            end: normalized(drag.b, screen),
            color: props.color,
            body: "",
          }}
        />
      )}
    </div>
  );
}
