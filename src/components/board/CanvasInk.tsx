import { Overlay } from "./Overlay";
import { emptyView, mapMarkPoints, type Mark, type Size } from "../../lib/model";
import { canvasToOverlay, overlayToCanvas, type Camera } from "../../lib/canvas-layout";
import type { ComponentProps } from "react";

export type CanvasInkProps = Pick<
  ComponentProps<typeof Overlay>,
  | "marks"
  | "onSelect"
  | "onEditMark"
  | "onCreate"
  | "onConnect"
  | "onPendingConnectChange"
  | "onInteractingChange"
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
  const projected = ink.marks.map((m) => mapMarkPoints(m, (p) => canvasToOverlay(p, camera, size)));
  return (
    <div className="canvas-paper">
      <Overlay
        key={ink.tool}
        {...ink}
        marks={projected}
        editingMarkId={ink.editing?.id ?? null}
        variant={null}
        paintTo={host}
        size={size}
        view={emptyView}
        inspect={false}
        measurement={null}
        onCreate={
          ink.onCreate
            ? (kind, a, b) => ink.onCreate!(kind, fromScreen(a), fromScreen(b))
            : undefined
        }
        onConnect={
          ink.onConnect
            ? (fromPart, tip, toPart, box, boxKind) =>
                ink.onConnect!(
                  fromPart,
                  fromScreen(tip),
                  toPart,
                  box ? { start: fromScreen(box.start), end: fromScreen(box.end) } : undefined,
                  boxKind,
                )
            : undefined
        }
        onGeometry={(id, a, b, extra, part, shapeId) => {
          const next = mapMarkPoints({ start: a, end: b, extra }, fromScreen);
          ink.onGeometry(id, next.start, next.end, next.extra, part, shapeId);
        }}
        onEditMark={(projectedMark) => {
          const original = ink.marks.find((m) => m.id === projectedMark.id);
          if (original) ink.onEditMark(original);
        }}
      />
    </div>
  );
}
