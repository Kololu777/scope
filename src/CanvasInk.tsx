import { Overlay } from "./Overlay";
import { emptyView, type Mark, type Size } from "./model";
import { canvasToOverlay, overlayToCanvas, type Camera } from "./canvas-layout";
import type { ComponentProps } from "react";

export type CanvasInkProps = Pick<
  ComponentProps<typeof Overlay>,
  | "marks"
  | "onSelect"
  | "onEditMark"
  | "onCreate"
  | "onGeometry"
  | "onDisarm"
  | "color"
  | "tool"
  | "selected"
  | "nextNumber"
> & { enabled: boolean; editing: Mark | null };
export function CanvasInk({
  ink,
  camera,
  size,
  host,
}: {
  ink: CanvasInkProps;
  camera: Camera;
  size: Size;
  host: HTMLElement;
}) {
  const fromScreen = (p: { x: number; y: number }) => overlayToCanvas(p, camera, size);
  const projected = ink.marks.map((m) => ({
    ...m,
    start: canvasToOverlay(m.start, camera, size),
    end: canvasToOverlay(m.end, camera, size),
  }));
  return (
    <div className="canvas-paper">
      <Overlay
        key={ink.tool}
        {...ink}
        marks={projected}
        variant={null}
        paintTo={host}
        size={size}
        view={emptyView}
        inspect={false}
        measurement={null}
        onInspect={() => {}}
        onCreate={(kind, a, b) => ink.onCreate(kind, fromScreen(a), fromScreen(b))}
        onGeometry={(id, a, b) => ink.onGeometry(id, fromScreen(a), fromScreen(b))}
        onEditMark={(projectedMark) => {
          const original = ink.marks.find((m) => m.id === projectedMark.id);
          if (original) ink.onEditMark(original);
        }}
      />
    </div>
  );
}
