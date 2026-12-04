import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, CSSProperties } from "react";
import type {
  DiagnosticItem,
  Mark,
  Point,
  Shape,
  Tool,
  PageView,
  Size,
  Measure,
} from "../../lib/model";
import { isConnectorShape, rayBoxEdge, visibleMark } from "../../lib/model";
import {
  findOuterPerimeter,
  hitMarkBox,
  markBoxes,
  pointInBox,
  resolveDraggedMarkBase,
  sameSizeBoxAt,
  sourceSpanFor,
  transformMark,
  type OuterHit,
  type OuterSide,
  type Part,
} from "./overlayGeometry";
import { Graphic } from "./OverlayShapes";
import { DiagnosticHighlight, ElementHighlight } from "./OverlayHighlights";

export { Graphic };

type Props = {
  paintTo?: HTMLElement;
  nextNumber?: number;
  marks: Mark[];
  view: PageView;
  size: Size;
  tool: Tool;
  color: string;
  selected: string | null;
  editingMarkId?: string | null;
  variant: string | null;
  inspect: boolean;
  diagnosticsMode?: boolean;
  highlightedDiagnostic?: DiagnosticItem | null;
  measurement: Measure | null;
  measurementView?: PageView;
  onSelect: (id: string | null) => void;
  onDisarm: () => void;
  onInspect?: (p: Point) => void;
  onCreate?: (kind: Exclude<Tool, "select">, a: Point, b: Point) => void;
  onConnect?: (
    fromPart: number,
    tip: Point,
    toPart: number | null,
    box?: { start: Point; end: Point },
    boxKind?: "rectangle" | "ellipse",
  ) => void;
  onPendingConnectChange?: (pending: boolean) => void;
  onInteractingChange?: (interacting: boolean) => void;
  onGeometry: (
    id: string,
    start: Point,
    end: Point,
    extra?: Shape[],
    part?: number | "all",
    shapeId?: string,
  ) => void;
  onEditMark: (mark: Mark) => void;
};

type PendingConnect = {
  markId: string;
  fromPart: number;
  targetKind: "rectangle" | "ellipse";
  tip: Point;
};

type Gesture =
  | { mode: "pendingBox"; id: number; start: Point }
  | {
      mode: "connect";
      id: number;
      start: Point;
      fromPart: number;
      targetKind: "rectangle" | "ellipse";
    }
  | {
      mode: "moveMark";
      id: number;
      start: Point;
      mark: Mark;
      part: Part;
      shapeId?: string;
      pin: boolean;
      wasSelected: boolean;
      corner?: string;
      editingDrag?: boolean;
    }
  | { mode: "draw"; id: number; start: Point };

export function Overlay(p: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [pullLine, setPullLine] = useState<{
    fromPart: number;
    targetKind: "rectangle" | "ellipse";
    end: Point;
  } | null>(null);
  const [pendingConnect, setPendingConnect] = useState<PendingConnect | null>(null);
  const [outerHover, setOuterHover] = useState<OuterHit | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const editingMark = p.editingMarkId ? p.marks.find((m) => m.id === p.editingMarkId) : undefined;
  const onPendingChange = p.onPendingConnectChange;
  const onInteractingChange = p.onInteractingChange;
  const interactionRef = useRef({
    draft: false,
    pull: false,
    pending: false,
    editing: Boolean(editingMark),
  });
  interactionRef.current.editing = Boolean(editingMark);

  const syncInteraction = useCallback(
    (patch: Partial<{ draft: boolean; pull: boolean; pending: boolean }>) => {
      const state = interactionRef.current;
      if (patch.draft !== undefined) state.draft = patch.draft;
      if (patch.pull !== undefined) state.pull = patch.pull;
      if (patch.pending !== undefined) {
        state.pending = patch.pending;
        onPendingChange?.(patch.pending);
      }
      onInteractingChange?.(state.editing && (state.draft || state.pull || state.pending));
    },
    [onPendingChange, onInteractingChange],
  );

  const updateDraft = useCallback(
    (next: Mark | null) => {
      setDraft(next);
      syncInteraction({ draft: Boolean(next) });
    },
    [syncInteraction],
  );

  const updatePullLine = useCallback(
    (
      next: {
        fromPart: number;
        targetKind: "rectangle" | "ellipse";
        end: Point;
      } | null,
    ) => {
      setPullLine(next);
      syncInteraction({ pull: Boolean(next) });
    },
    [syncInteraction],
  );

  const updatePendingConnect = useCallback(
    (next: PendingConnect | null) => {
      setPendingConnect(next);
      syncInteraction({ pending: Boolean(next) });
    },
    [syncInteraction],
  );

  const abortGesture = useCallback(() => {
    const g = gestureRef.current;
    if (g && overlayRef.current?.hasPointerCapture?.(g.id)) {
      overlayRef.current.releasePointerCapture(g.id);
    }
    gestureRef.current = null;
    updateDraft(null);
    updatePullLine(null);
    setOuterHover(null);
  }, [updateDraft, updatePullLine]);

  // Reset parent interaction flags if this overlay unmounts mid-gesture (e.g. tool switch or navigation).
  useEffect(() => {
    return () => {
      onPendingChange?.(false);
      onInteractingChange?.(false);
    };
  }, [onPendingChange, onInteractingChange]);

  // Pressing Escape during an active drag aborts the move/draw immediately and prevents commit on pointerup.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const g = gestureRef.current;
      if (!g) return;
      abortGesture();
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [abortGesture]);

  const editingVisible = editingMark ? visibleMark(editingMark, p.view, p.size) : null;
  const editingBoxes = editingVisible ? markBoxes(editingVisible) : [];
  const isArrowConnectMode =
    !!editingVisible &&
    !!p.onConnect &&
    !p.inspect &&
    p.tool === "arrow" &&
    editingBoxes.length > 0;
  const isOuterConnectMode =
    !!editingVisible &&
    !!p.onConnect &&
    !p.inspect &&
    (p.tool === "rectangle" ||
      p.tool === "ellipse" ||
      (editingVisible.kind === "comment" && p.tool === "select"));
  const canConnect = isOuterConnectMode || isArrowConnectMode;
  const activePending =
    canConnect && pendingConnect && editingVisible && pendingConnect.markId === editingVisible.id
      ? pendingConnect
      : null;
  const activeOuterHover = isOuterConnectMode ? outerHover : null;

  const onConnect = p.onConnect;
  const commitSameSizeBox = useCallback(
    (pending: PendingConnect, visible: Mark) => {
      if (!onConnect) return;
      const from = sourceSpanFor(visible, pending.fromPart);
      onConnect(
        pending.fromPart,
        pending.tip,
        null,
        sameSizeBoxAt(from, pending.tip),
        pending.targetKind,
      );
      updatePendingConnect(null);
    },
    [onConnect, updatePendingConnect],
  );

  // Escape cancels a landed arrow tip without closing the open editor; Enter places same-size box.
  useEffect(() => {
    if (!activePending || !editingVisible || !onConnect) return;
    const onKey = (e: KeyboardEvent) => {
      const inInput =
        e.target instanceof Element &&
        !!e.target.closest("input,textarea,select,[contenteditable=true]");
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        updatePendingConnect(null);
      } else if (e.key === "Enter" && !inInput && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        commitSameSizeBox(activePending, editingVisible);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activePending, editingVisible, onConnect, commitSameSizeBox, updatePendingConnect]);

  function point(e: ReactPointerEvent<HTMLDivElement>): Point {
    const r = e.currentTarget.getBoundingClientRect(),
      clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    return {
      x: clamp01((e.clientX - r.left) / r.width),
      y: clamp01((e.clientY - r.top) / r.height),
    };
  }

  function startGesture(e: ReactPointerEvent<HTMLDivElement>, next: Gesture) {
    gestureRef.current = next;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || gestureRef.current) return;
    const a = point(e);
    if (p.inspect) {
      p.onInspect?.(a);
      return;
    }

    // Mode C Step 2: arrow tip is landed -> drag draws variable-size 2nd box (click places same size).
    if (activePending && canConnect) {
      startGesture(e, { mode: "pendingBox", id: e.pointerId, start: a });
      return;
    }

    // Arrow endpoint handles work even while editing an arrow mark.
    if (editingMark && !p.inspect) {
      const targetEl = e.target as Element;
      const handleAttr = targetEl.getAttribute("data-handle") ?? undefined;
      const hitId = targetEl.closest("[data-hit]")?.getAttribute("data-hit");
      if (hitId === editingMark.id && (handleAttr === "start" || handleAttr === "end")) {
        const partAttr = targetEl.closest("[data-part]")?.getAttribute("data-part");
        const resolvedPart: Part =
          editingMark.extra?.length && partAttr != null ? Number(partAttr) : "all";
        const shapeId =
          typeof resolvedPart === "number" && resolvedPart > 0
            ? editingMark.extra?.[resolvedPart - 1]?.id
            : undefined;
        startGesture(e, {
          mode: "moveMark",
          id: e.pointerId,
          start: a,
          mark: editingMark,
          part: resolvedPart,
          shapeId,
          pin: false,
          wasSelected: true,
          corner: handleAttr,
          editingDrag: true,
        });
        return;
      }
    }

    // Excalidraw-style Arrow mode: corners are hidden, dragging anywhere strictly inside a box pulls a connector.
    if (isArrowConnectMode && editingVisible) {
      const sourceBox = hitMarkBox(editingVisible, a, 0, 0);
      if (sourceBox) {
        startGesture(e, {
          mode: "connect",
          id: e.pointerId,
          start: a,
          fromPart: sourceBox.part,
          targetKind: sourceBox.kind,
        });
        return;
      }
    }

    // Active-mark corner resize & pin/interior/arrow move (strictly separated from outer connector ring).
    if (editingMark && !p.inspect && !isArrowConnectMode) {
      const targetEl = e.target as Element;
      const handleAttr = targetEl.getAttribute("data-handle") ?? undefined;
      const hitId = targetEl.closest("[data-hit]")?.getAttribute("data-hit");
      const isPin = targetEl.matches(".mark-pin");
      const isShapeBody = targetEl.matches(".shape, .arrow-layer line");
      if (hitId === editingMark.id && (handleAttr || isPin || isShapeBody)) {
        const partAttr = targetEl.closest("[data-part]")?.getAttribute("data-part");
        const isMainPin = targetEl.matches(".mark-pin:not(.part-pin)");
        const resolvedPart: Part = isMainPin
          ? "all"
          : editingMark.extra?.length && partAttr != null
            ? Number(partAttr)
            : "all";
        const extraShape =
          typeof resolvedPart === "number" && resolvedPart > 0
            ? editingMark.extra?.[resolvedPart - 1]
            : undefined;
        if (extraShape && isConnectorShape(extraShape)) return;
        const shapeId = extraShape?.id;
        setOuterHover(null);
        startGesture(e, {
          mode: "moveMark",
          id: e.pointerId,
          start: a,
          mark: editingMark,
          part: resolvedPart,
          shapeId,
          pin: isMainPin,
          wasSelected: true,
          corner: handleAttr,
          editingDrag: true,
        });
        return;
      }
    }

    // FigJam/Miro-style outer offset ring: dragging from a visible + anchor or anywhere in the halo pulls a connector.
    if (isOuterConnectMode && editingVisible) {
      const anchorEl = (e.target as Element).closest("[data-outer-part]");
      if (anchorEl) {
        const fromPart = Number(anchorEl.getAttribute("data-outer-part"));
        const targetKind =
          anchorEl.getAttribute("data-outer-kind") === "ellipse" ? "ellipse" : "rectangle";
        setOuterHover(null);
        startGesture(e, { mode: "connect", id: e.pointerId, start: a, fromPart, targetKind });
        return;
      }
      const outer = findOuterPerimeter(editingVisible, a, e.currentTarget.getBoundingClientRect());
      if (outer) {
        setOuterHover(null);
        startGesture(e, {
          mode: "connect",
          id: e.pointerId,
          start: a,
          fromPart: outer.part,
          targetKind: outer.targetKind,
        });
        return;
      }
    }

    const id = (e.target as Element).closest("[data-hit]")?.getAttribute("data-hit");
    const mark = p.tool === "select" ? p.marks.find((m) => m.id === id) : undefined;
    if (p.tool === "select") {
      p.onSelect(mark?.id ?? null);
      if (!mark) return;
    }
    if (mark) {
      const partAttr = (e.target as Element).closest("[data-part]")?.getAttribute("data-part");
      const resolvedPart: Part = mark.extra?.length && partAttr != null ? Number(partAttr) : "all";
      const extraShape =
        typeof resolvedPart === "number" && resolvedPart > 0
          ? mark.extra?.[resolvedPart - 1]
          : undefined;
      if (extraShape && isConnectorShape(extraShape)) return;
      const shapeId = extraShape?.id;
      startGesture(e, {
        mode: "moveMark",
        id: e.pointerId,
        start: a,
        mark,
        // A single-figure mark keeps moving as one piece from any of its handles.
        part: resolvedPart,
        shapeId,
        pin: (e.target as Element).matches(".mark-pin:not(.part-pin)"),
        wasSelected: mark.id === p.selected,
        corner: (e.target as Element).getAttribute("data-handle") ?? undefined,
      });
      return;
    }
    startGesture(e, { mode: "draw", id: e.pointerId, start: a });
  }

  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    const b = point(e);
    if (!g) {
      if (isOuterConnectMode && editingVisible && !activePending) {
        setOuterHover(
          findOuterPerimeter(editingVisible, b, e.currentTarget.getBoundingClientRect()),
        );
      } else if (outerHover) {
        setOuterHover(null);
      }
      return;
    }
    if (g.id !== e.pointerId) return;
    // If capture was lost and the button was released outside, abort immediately instead of trailing the cursor.
    if (e.buttons === 0) {
      abortGesture();
      return;
    }
    switch (g.mode) {
      case "connect":
        updatePullLine({ fromPart: g.fromPart, targetKind: g.targetKind, end: b });
        return;
      case "pendingBox":
        if (activePending && editingVisible) {
          updateDraft({
            id: "draft",
            num: editingVisible.num,
            variant: p.variant,
            kind: activePending.targetKind,
            start: g.start,
            end: b,
            color: editingVisible.color,
            body: "",
          });
        }
        return;
      case "moveMark": {
        const resolved = resolveDraggedMarkBase(p.marks, g.mark, g.part, g.shapeId);
        if (!resolved) return;
        const m = visibleMark(resolved.base, p.view, p.size);
        if (!m) return;
        updateDraft(
          transformMark(m, b.x - g.start.x, b.y - g.start.y, g.corner, resolved.resolvedPart),
        );
        return;
      }
      case "draw":
        if (p.tool !== "select") {
          updateDraft({
            id: "draft",
            num: p.nextNumber ?? p.marks.length + 1,
            variant: p.variant,
            kind: p.tool,
            start: g.start,
            end: b,
            color: p.color,
            body: "",
          });
        }
        return;
    }
  }

  function up(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;
    gestureRef.current = null;
    updateDraft(null);
    updatePullLine(null);
    const b = point(e);
    const r = e.currentTarget.getBoundingClientRect();

    switch (g.mode) {
      case "connect": {
        if (!editingVisible || !p.onConnect) return;
        const fromBox = markBoxes(editingVisible).find((box) => box.part === g.fromPart);
        const distPx = Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height);
        if (distPx < 14 || (fromBox && pointInBox(b, fromBox))) return;
        const targetBox = markBoxes(editingVisible)
          .filter((box) => box.part !== g.fromPart)
          .find((box) => pointInBox(b, box));
        if (targetBox) {
          p.onConnect(g.fromPart, b, targetBox.part);
        } else {
          updatePendingConnect({
            markId: editingVisible.id,
            fromPart: g.fromPart,
            targetKind: g.targetKind,
            tip: b,
          });
        }
        return;
      }
      case "pendingBox": {
        if (!activePending || !editingVisible || !p.onConnect) return;
        const distPx = Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height);
        if (distPx < 6) {
          commitSameSizeBox(activePending, editingVisible);
        } else {
          p.onConnect(
            activePending.fromPart,
            activePending.tip,
            null,
            { start: g.start, end: b },
            activePending.targetKind,
          );
          updatePendingConnect(null);
        }
        return;
      }
      case "moveMark": {
        const dx = b.x - g.start.x,
          dy = b.y - g.start.y;
        if (Math.abs(dx) + Math.abs(dy) > 0.004) {
          const recorded = g.mark.viewport ?? p.size;
          const resolved = resolveDraggedMarkBase(p.marks, g.mark, g.part, g.shapeId, true);
          if (!resolved) return;
          const next = transformMark(
            resolved.base,
            (dx * p.size.width) / recorded.width,
            (dy * p.size.height) / recorded.height,
            g.corner,
            resolved.resolvedPart,
          );
          p.onGeometry(next.id, next.start, next.end, next.extra, resolved.resolvedPart, g.shapeId);
        } else if (g.editingDrag) return;
        else if ((g.mark.kind === "rectangle" || g.mark.kind === "ellipse") && g.pin)
          p.onEditMark(g.mark);
        else if (g.wasSelected && !g.corner) p.onSelect(null);
        return;
      }
      case "draw": {
        if (p.tool === "select") return;
        const pointTool = p.tool === "comment" || p.tool === "text";
        if (
          !pointTool &&
          Math.hypot((b.x - g.start.x) * r.width, (b.y - g.start.y) * r.height) < 4
        ) {
          p.onDisarm();
          return;
        }
        if (!p.onCreate) return;
        p.onCreate(p.tool, g.start, pointTool ? g.start : b);
        return;
      }
    }
  }

  const selected = p.marks.find((m) => m.id === p.selected),
    bubble = selected && visibleMark(selected, p.view, p.size);

  // Live preview arrow while pulling a line from a box/pin or sizing the 2nd box at a landed tip.
  const previewConnector = (() => {
    if (!editingVisible) return null;
    if (pullLine) {
      const from = sourceSpanFor(editingVisible, pullLine.fromPart);
      if (!from) return null;
      return {
        start: rayBoxEdge(from, pullLine.end),
        end: pullLine.end,
        color: editingVisible.color,
        dashed: true,
        ring: false,
      };
    }
    if (activePending) {
      const from = sourceSpanFor(editingVisible, activePending.fromPart);
      if (!from) return null;
      const end = draft
        ? rayBoxEdge(draft, {
            x: (from.start.x + from.end.x) / 2,
            y: (from.start.y + from.end.y) / 2,
          })
        : activePending.tip;
      return {
        start: rayBoxEdge(from, end),
        end,
        color: editingVisible.color,
        dashed: false,
        ring: !draft,
      };
    }
    return null;
  })();

  const draftMatchesMark = !!draft && p.marks.some((m) => m.id === draft.id);
  const graphics = (
    <>
      {p.marks.map((m) => {
        const isDraftTarget = draft?.id === m.id;
        const v = isDraftTarget ? draft : visibleMark(m, p.view, p.size);
        const isEdited = m.id === p.editingMarkId;
        return (
          v && (
            <Graphic
              key={m.id}
              mark={v}
              active={isEdited ? !isArrowConnectMode : p.selected === m.id}
              editableMove={!isDraftTarget && isEdited && isOuterConnectMode}
              arrowSource={!isDraftTarget && isEdited && isArrowConnectMode}
              glowPart={
                !isDraftTarget && isEdited && activeOuterHover ? activeOuterHover.part : null
              }
            />
          )
        );
      })}
      {draft && !draftMatchesMark && (
        <Graphic
          mark={draft}
          active={draft.id === p.editingMarkId ? !isArrowConnectMode : draft.id === p.selected}
        />
      )}
      {isOuterConnectMode && !pullLine && !draft && !activePending && editingVisible && (
        <>
          {editingBoxes.map((box) => {
            const minX = Math.min(box.start.x, box.end.x) * 100;
            const maxX = Math.max(box.start.x, box.end.x) * 100;
            const minY = Math.min(box.start.y, box.end.y) * 100;
            const maxY = Math.max(box.start.y, box.end.y) * 100;
            const midX = (minX + maxX) / 2;
            const midY = (minY + maxY) / 2;
            const anchors: { side: Exclude<OuterSide, "ring">; left: string; top: string }[] = [
              {
                side: "top",
                left: `clamp(10px, ${midX}%, calc(100% - 10px))`,
                top: `clamp(10px, calc(${minY}% - 14px), calc(100% - 10px))`,
              },
              {
                side: "right",
                left: `clamp(10px, calc(${maxX}% + 14px), calc(100% - 10px))`,
                top: `clamp(10px, ${midY}%, calc(100% - 10px))`,
              },
              {
                side: "bottom",
                left: `clamp(10px, ${midX}%, calc(100% - 10px))`,
                top: `clamp(10px, calc(${maxY}% + 14px), calc(100% - 10px))`,
              },
              {
                side: "left",
                left: `clamp(10px, calc(${minX}% - 14px), calc(100% - 10px))`,
                top: `clamp(10px, ${midY}%, calc(100% - 10px))`,
              },
            ];
            return anchors
              .filter(
                (item) =>
                  !(activeOuterHover?.part === box.part && activeOuterHover.side === item.side),
              )
              .map((item) => (
                <span
                  key={`anchor-${box.part}-${item.side}`}
                  className="outer-connect-anchor"
                  style={
                    {
                      "--ink": editingVisible.color,
                      left: item.left,
                      top: item.top,
                    } as CSSProperties
                  }
                  data-outer-part={box.part}
                  data-outer-kind={box.kind}
                  data-outer-side={item.side}
                  title="ドラッグして接続線を引く"
                  aria-hidden="true"
                >
                  +
                </span>
              ));
          })}
          {editingVisible.kind === "comment" &&
            !(activeOuterHover?.part === 0 && activeOuterHover.side === "ring") &&
            (
              [
                { side: "top", dx: 0, dy: -22 },
                { side: "right", dx: 22, dy: 0 },
                { side: "bottom", dx: 0, dy: 22 },
                { side: "left", dx: -22, dy: 0 },
              ] as const
            ).map((item) => (
              <span
                key={`comment-anchor-${item.side}`}
                className="outer-connect-anchor is-comment"
                style={
                  {
                    "--ink": editingVisible.color,
                    left: `clamp(10px, calc(${editingVisible.start.x * 100}% + ${item.dx}px), calc(100% - 10px))`,
                    top: `clamp(10px, calc(${editingVisible.start.y * 100}% + ${item.dy}px), calc(100% - 10px))`,
                  } as CSSProperties
                }
                data-outer-part={0}
                data-outer-kind="rectangle"
                data-outer-side={item.side}
                title="ドラッグして引き出し線を引く"
                aria-hidden="true"
              >
                +
              </span>
            ))}
          {activeOuterHover && (
            <span
              className="outer-connect-dot"
              style={
                {
                  "--ink": editingVisible.color,
                  left: activeOuterHover.dot.x * 100 + "%",
                  top: activeOuterHover.dot.y * 100 + "%",
                } as CSSProperties
              }
              aria-hidden="true"
            >
              +
            </span>
          )}
        </>
      )}
      {previewConnector && (
        <svg
          className="arrow-layer connect-preview-layer"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="connect-preview-head"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0 0L10 5L0 10Z" fill={previewConnector.color} />
            </marker>
          </defs>
          <line
            x1={previewConnector.start.x * 1000}
            y1={previewConnector.start.y * 1000}
            x2={previewConnector.end.x * 1000}
            y2={previewConnector.end.y * 1000}
            stroke={previewConnector.color}
            strokeWidth="2.2"
            strokeDasharray={previewConnector.dashed ? "6 4" : undefined}
            vectorEffect="non-scaling-stroke"
            markerEnd="url(#connect-preview-head)"
          />
          {previewConnector.ring && (
            <circle
              cx={previewConnector.end.x * 1000}
              cy={previewConnector.end.y * 1000}
              r="14"
              fill={previewConnector.color + "1f"}
              stroke={previewConnector.color}
              strokeWidth="2"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
      {activePending && !draft && editingVisible && p.onConnect && (
        <div
          className="connect-tip-hint"
          role="status"
          style={{
            left: "clamp(8px, calc(" + activePending.tip.x * 100 + "% + 12px), calc(100% - 210px))",
            top: "clamp(8px, calc(" + activePending.tip.y * 100 + "% + 10px), calc(100% - 28px))",
          }}
        >
          ドラッグで{activePending.targetKind === "ellipse" ? "楕円" : "枠"}を描く · 右クリックで
          {editingVisible.kind === "comment" && activePending.fromPart === 0
            ? "枠を配置"
            : "同サイズ"}
        </div>
      )}
      {!draft &&
        !p.inspect &&
        p.tool === "select" &&
        selected &&
        selected.kind !== "rectangle" &&
        selected.kind !== "ellipse" &&
        bubble && (
          <button
            className="comment-bubble"
            style={{
              left: "clamp(4px," + bubble.start.x * 100 + "%,calc(100% - 162px))",
              top: "clamp(4px,calc(" + bubble.start.y * 100 + "% + 12px),calc(100% - 62px))",
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => p.onEditMark(selected)}
          >
            <span>{selected.body || "注釈を編集"}</span>
            <Pencil size={12} />
          </button>
        )}
      {p.inspect && p.measurement && (
        <ElementHighlight
          measurement={p.measurement}
          measurementView={p.measurementView}
          currentView={p.view}
          size={p.size}
          overlayRef={overlayRef}
        />
      )}
      {p.diagnosticsMode && p.highlightedDiagnostic && (
        <DiagnosticHighlight
          diagnostic={p.highlightedDiagnostic}
          currentView={p.view}
          size={p.size}
          overlayRef={overlayRef}
        />
      )}
    </>
  );

  return (
    <div
      ref={overlayRef}
      className={
        "overlay " +
        (p.tool === "select" && !p.inspect ? "select-mode" : "draw-mode") +
        (activeOuterHover ? " outer-connect-ready" : "") +
        (p.diagnosticsMode ? " is-diagnostics-mode" : "")
      }
      aria-label="注釈レイヤー"
      onPointerDown={down}
      onPointerMove={move}
      onPointerLeave={() => {
        if (!gestureRef.current) setOuterHover(null);
      }}
      onPointerUp={up}
      onLostPointerCapture={(e) => {
        if (gestureRef.current && gestureRef.current.id === e.pointerId) {
          abortGesture();
        }
      }}
      onContextMenu={(e) => {
        if (!activePending || !editingVisible || !p.onConnect) return;
        e.preventDefault();
        e.stopPropagation();
        commitSameSizeBox(activePending, editingVisible);
      }}
      onPointerCancel={(e) => {
        if (!gestureRef.current || gestureRef.current.id !== e.pointerId) return;
        abortGesture();
      }}
    >
      {p.paintTo ? createPortal(graphics, p.paintTo) : graphics}
    </div>
  );
}
