import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Rect } from "../../lib/geometry";
import type { DiagnosticItem, Measure, PageView, Size } from "../../lib/model";

type HighlightPlacement = {
  vertical: "top" | "bottom" | "inside";
  left: number;
  top?: number;
};

const HIGHLIGHT_OUTLINE = 2;

function HighlightBox({
  rect,
  label,
  className = "element-highlight",
  size,
  overlayRef,
}: {
  rect: Rect;
  label: string;
  className?: string;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  const r = rect;
  const labelRef = useRef<HTMLSpanElement>(null);
  const [placement, setPlacement] = useState<HighlightPlacement>({
    vertical: "top",
    left: -HIGHLIGHT_OUTLINE,
  });

  useLayoutEffect(() => {
    const update = () => {
      const overlay = overlayRef.current;
      const labelEl = labelRef.current;
      if (!overlay || !labelEl || !size.width || !size.height) return;

      const ow = overlay.clientWidth;
      const oh = overlay.clientHeight;
      if (!ow || !oh) return;

      const bw = labelEl.offsetWidth;
      const bh = labelEl.offsetHeight;
      const boxLeft = (r.x / size.width) * ow;
      const boxTop = (r.y / size.height) * oh;
      const boxRight = ((r.x + r.width) / size.width) * ow;
      const boxBottom = ((r.y + r.height) / size.height) * oh;

      let vertical: HighlightPlacement["vertical"] = "top";
      let top: number | undefined;
      if (boxTop >= bh + HIGHLIGHT_OUTLINE && boxTop - HIGHLIGHT_OUTLINE <= oh) {
        vertical = "top";
      } else if (oh - boxBottom >= bh + HIGHLIGHT_OUTLINE && boxBottom + HIGHLIGHT_OUTLINE >= 0) {
        vertical = "bottom";
      } else {
        vertical = "inside";
        const clampedTop = Math.min(Math.max(0, boxTop), Math.max(0, oh - bh));
        top = clampedTop - boxTop;
      }

      const edgeOffset = vertical === "inside" ? 0 : HIGHLIGHT_OUTLINE;
      let desiredLeft = boxLeft - edgeOffset;
      if (desiredLeft + bw > ow) {
        desiredLeft = boxRight + edgeOffset - bw;
      }
      const clampedLeft = Math.min(Math.max(0, desiredLeft), Math.max(0, ow - bw));
      const left = clampedLeft - boxLeft;

      setPlacement((prev) =>
        prev.vertical === vertical && prev.left === left && prev.top === top
          ? prev
          : { vertical, left, top },
      );
    };

    update();
    const overlay = overlayRef.current;
    if (!overlay || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, [overlayRef, r.x, r.y, r.width, r.height, label, size.width, size.height]);

  return (
    <div
      className={className}
      style={{
        left: (r.x / size.width) * 100 + "%",
        top: (r.y / size.height) * 100 + "%",
        width: (r.width / size.width) * 100 + "%",
        height: (r.height / size.height) * 100 + "%",
      }}
    >
      <span
        ref={labelRef}
        data-placement={placement.vertical}
        style={{
          left: placement.left + "px",
          ...(placement.top !== undefined ? { top: placement.top + "px" } : {}),
        }}
      >
        {label}
      </span>
    </div>
  );
}

export function ElementHighlight({
  measurement,
  measurementView,
  currentView,
  size,
  overlayRef,
}: {
  measurement: Measure;
  measurementView?: PageView;
  currentView: PageView;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  const dx =
    measurement.fixed || !measurementView ? 0 : measurementView.scroll.x - currentView.scroll.x;
  const dy =
    measurement.fixed || !measurementView ? 0 : measurementView.scroll.y - currentView.scroll.y;
  const r = {
    x: measurement.rect.x + dx,
    y: measurement.rect.y + dy,
    width: measurement.rect.width,
    height: measurement.rect.height,
  };
  return (
    <HighlightBox
      rect={r}
      label={`${measurement.tag} · ${r.width} × ${r.height}`}
      size={size}
      overlayRef={overlayRef}
    />
  );
}

export function DiagnosticHighlight({
  diagnostic,
  currentView,
  size,
  overlayRef,
}: {
  diagnostic: DiagnosticItem;
  currentView: PageView;
  size: Size;
  overlayRef: RefObject<HTMLDivElement | null>;
}) {
  if (!diagnostic.rect || diagnostic.rect.width <= 0 || diagnostic.rect.height <= 0) return null;
  const dx = diagnostic.view ? diagnostic.view.scroll.x - currentView.scroll.x : 0;
  const dy = diagnostic.view ? diagnostic.view.scroll.y - currentView.scroll.y : 0;
  const r = {
    x: diagnostic.rect.x + dx,
    y: diagnostic.rect.y + dy,
    width: diagnostic.rect.width,
    height: diagnostic.rect.height,
  };
  const sev =
    diagnostic.severity === "error" ? "ERR" : diagnostic.severity === "warning" ? "WARN" : "INFO";
  return (
    <HighlightBox
      rect={r}
      label={`${sev} · ${diagnostic.kind} · ${Math.round(r.width)} × ${Math.round(r.height)}`}
      className={"element-highlight diag-highlight " + diagnostic.severity}
      size={size}
      overlayRef={overlayRef}
    />
  );
}
