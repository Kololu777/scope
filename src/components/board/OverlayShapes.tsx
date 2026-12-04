import { Fragment, type CSSProperties } from "react";
import { Rect } from "../../lib/geometry";
import { displayPartLabel, isConnectorShape, type Mark, type Shape } from "../../lib/model";

function ShapeView({
  mark,
  shape,
  part,
  active,
  editableMove = false,
  arrowSource = false,
  outerGlow = false,
}: {
  mark: Mark;
  shape: Shape;
  part: number;
  active: boolean;
  editableMove?: boolean;
  arrowSource?: boolean;
  outerGlow?: boolean;
}) {
  const { start: a, end: b, kind } = shape;
  if (kind === "arrow") {
    const head = "head-" + mark.id + (part ? "-" + part : "");
    const showHandles = active && !isConnectorShape(shape);
    return (
      <>
        <svg className="arrow-layer" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <defs>
            <marker
              id={head}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0 0L10 5L0 10Z" fill={mark.color} />
            </marker>
          </defs>
          <line
            x1={a.x * 1000}
            y1={a.y * 1000}
            x2={b.x * 1000}
            y2={b.y * 1000}
            stroke={mark.color}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            markerEnd={"url(#" + head + ")"}
            data-hit={mark.id}
            data-part={part}
          />
        </svg>
        {showHandles && (
          <>
            <span
              className="arrow-handle"
              style={
                {
                  "--ink": mark.color,
                  left: a.x * 100 + "%",
                  top: a.y * 100 + "%",
                } as CSSProperties
              }
              data-hit={mark.id}
              data-part={part}
              data-handle="start"
            />
            <span
              className="arrow-handle"
              style={
                {
                  "--ink": mark.color,
                  left: b.x * 100 + "%",
                  top: b.y * 100 + "%",
                } as CSSProperties
              }
              data-hit={mark.id}
              data-part={part}
              data-handle="end"
            />
          </>
        )}
      </>
    );
  }
  return (
    <div
      className={
        "shape " +
        kind +
        (editableMove ? " is-editable-move" : "") +
        (arrowSource ? " is-arrow-source" : "") +
        (outerGlow ? " is-outer-glow" : "")
      }
      style={
        {
          "--ink": mark.color,
          ...Rect.toPercentStyle(a, b),
        } as CSSProperties
      }
      data-hit={mark.id}
      data-part={part}
    >
      {mark.variant === null &&
        ["top", "right", "bottom", "left"].map((edge) => (
          <span key={edge} className={"outer-edge " + edge} />
        ))}
      {active && ["nw", "ne", "sw", "se"].map((corner) => <i key={corner} data-handle={corner} />)}
    </div>
  );
}

export function Graphic({
  mark,
  active = false,
  editableMove = false,
  arrowSource = false,
  glowPart = null,
}: {
  mark: Mark;
  active?: boolean;
  editableMove?: boolean;
  arrowSource?: boolean;
  glowPart?: number | null;
}) {
  const { start: a, end: b, color, kind, num, body } = mark;
  const l = Math.min(a.x, b.x),
    t = Math.min(a.y, b.y);
  const pointStyle = {
    left: a.x * 100 + "%",
    top: a.y * 100 + "%",
    "--ink": color,
  } as CSSProperties;
  const boxed = kind === "rectangle" || kind === "ellipse";
  return (
    <div className={"graphic " + (active ? "active" : "")} aria-hidden="true">
      {(boxed || kind === "arrow") && (
        <ShapeView
          mark={mark}
          shape={{ kind, start: a, end: b }}
          part={0}
          active={active}
          editableMove={editableMove && boxed}
          arrowSource={arrowSource && boxed}
          outerGlow={glowPart === 0}
        />
      )}
      {mark.extra?.map((shape, i) => {
        const box = shape.kind !== "arrow";
        const connector = isConnectorShape(shape);
        const part = i + 1;
        const shapeKey = `${shape.kind}:${shape.start.x}:${shape.start.y}:${shape.end.x}:${shape.end.y}:${shape.fromPart ?? ""}:${shape.toPart ?? ""}`;
        return (
          <Fragment key={shapeKey}>
            <ShapeView
              mark={mark}
              shape={shape}
              part={part}
              active={active}
              editableMove={editableMove && box}
              arrowSource={arrowSource && box}
              outerGlow={glowPart === part}
            />
            {!connector && (
              <span
                className={"mark-pin part-pin" + (box ? " box-pin" : "")}
                style={
                  {
                    "--ink": color,
                    left: (box ? Math.min(shape.start.x, shape.end.x) : shape.start.x) * 100 + "%",
                    top: (box ? Math.min(shape.start.y, shape.end.y) : shape.start.y) * 100 + "%",
                  } as CSSProperties
                }
                data-hit={mark.id}
                data-part={part}
              >
                {displayPartLabel(mark, part)}
              </span>
            )}
          </Fragment>
        );
      })}
      {kind === "text" && (
        <span className="canvas-text" style={pointStyle} data-hit={mark.id} data-part={0}>
          {body || "テキスト"}
        </span>
      )}
      <span
        className={
          "mark-pin" +
          (boxed ? " box-pin" : "") +
          (kind === "comment" ? " comment-pin" : "") +
          (kind === "comment" && glowPart === 0 ? " is-outer-glow" : "")
        }
        style={{
          ...pointStyle,
          left: (boxed ? l : a.x) * 100 + "%",
          top: (boxed ? t : a.y) * 100 + "%",
        }}
        data-hit={mark.id}
      >
        {num}
      </span>
    </div>
  );
}
