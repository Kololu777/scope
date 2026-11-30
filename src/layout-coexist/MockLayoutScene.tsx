import type { ReactNode } from "react";
import { LAYOUT_VIEWPORT, MOCK_ELEMENTS, type MockElementMeasure } from "../layoutCoexistData";
import { MockCheckoutScene } from "../diagnostics-prompt/MockCheckoutScene";

/**
 * Wraps MockCheckoutScene with interactive hit-targets for the 4 inspectable DOM elements,
 * so any prototype can support clicking/hovering elements for live layout inspection.
 */
export function MockLayoutScene({
  inspectActive = false,
  canInspect = true,
  onPickElement,
  onHoverElement,
  children,
}: {
  inspectActive?: boolean;
  canInspect?: boolean;
  onPickElement?: (el: MockElementMeasure) => void;
  onHoverElement?: (el: MockElementMeasure | null) => void;
  children?: ReactNode;
}) {
  return (
    <MockCheckoutScene>
      {inspectActive &&
        MOCK_ELEMENTS.map((el) => (
          <button
            key={el.id}
            type="button"
            aria-label={`要素 ${el.label} (${el.selector}) を解析`}
            onMouseEnter={() => canInspect && onHoverElement?.(el)}
            onMouseLeave={() => onHoverElement?.(null)}
            onClick={(e) => {
              e.stopPropagation();
              if (canInspect) onPickElement?.(el);
            }}
            style={{
              position: "absolute",
              left: `${(el.rect.x / LAYOUT_VIEWPORT.width) * 100}%`,
              top: `${(el.rect.y / LAYOUT_VIEWPORT.height) * 100}%`,
              width: `${(el.rect.width / LAYOUT_VIEWPORT.width) * 100}%`,
              height: `${(el.rect.height / LAYOUT_VIEWPORT.height) * 100}%`,
              background: "transparent",
              border: "none",
              padding: 0,
              cursor: canInspect ? "crosshair" : "not-allowed",
              zIndex: 3,
            }}
          />
        ))}
      {children}
    </MockCheckoutScene>
  );
}
