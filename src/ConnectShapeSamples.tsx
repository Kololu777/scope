import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowRight,
  Bell,
  Check,
  ExternalLink,
  Film,
  MousePointerClick,
  Play,
  RotateCcw,
  Search,
  Settings,
  User,
} from "lucide-react";

export const connectShapeOptions = [
  {
    id: "perimeter-slider",
    name: "案A · 外周スライダー",
    shortName: "外周スライダー",
    description: "4辺のどこに近づけても ● が追従して線が出る（枠の内側ドラッグは移動）",
    badge: "4辺どこでも",
  },
  {
    id: "full-area",
    name: "案B · 枠内100%線出し",
    shortName: "枠内100%線出し",
    description: "枠の中も辺も面積100%どこからでも線が出る（枠移動は番号ピン）",
    badge: "面積100%",
  },
  {
    id: "pull-then-box",
    name: "案C · 線出し→可変枠",
    shortName: "線出し→可変枠",
    description: "どこからでも線を引いた後、着地先で2つ目の枠サイズを自在に描く",
    badge: "サイズ自在",
  },
  {
    id: "rubber-band",
    name: "案D · 全方位ラバーバンド",
    shortName: "全方位ラバーバンド",
    description: "どこから外へ引いても最短辺へ矢印が自動回転しながら枠が付いてくる",
    badge: "1ドラッグ＋自動回転",
  },
] as const;

export type ConnectShapeMode = (typeof connectShapeOptions)[number]["id"];

type Side = "top" | "right" | "bottom" | "left";
type Point = { x: number; y: number };

type Box = {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  dashed?: boolean;
};

type EdgeAnchor = { side: Side; ratio: number };

type Link = {
  id: string;
  from: string;
  to: string;
  /** Optional pinned edge position (for perimeter slider); omitted means auto shortest edge. */
  fromAnchor?: EdgeAnchor;
};

const INK = "#7652df";

function anchorPoint(box: Box, side: Side, ratio = 0.5): Point {
  const r = Math.max(0.06, Math.min(0.94, ratio));
  switch (side) {
    case "top":
      return { x: box.x + box.w * r, y: box.y };
    case "right":
      return { x: box.x + box.w, y: box.y + box.h * r };
    case "bottom":
      return { x: box.x + box.w * r, y: box.y + box.h };
    case "left":
      return { x: box.x, y: box.y + box.h * r };
  }
}

/** Finds the closest point on a box's 4 edges to cursor `p`. */
function nearestPerimeter(
  box: Box,
  p: Point,
): { point: Point; side: Side; ratio: number; dist: number } {
  const cx = Math.max(box.x, Math.min(box.x + box.w, p.x));
  const cy = Math.max(box.y, Math.min(box.y + box.h, p.y));
  const candidates: { side: Side; point: Point; ratio: number }[] = [
    { side: "top", point: { x: cx, y: box.y }, ratio: (cx - box.x) / Math.max(1, box.w) },
    {
      side: "bottom",
      point: { x: cx, y: box.y + box.h },
      ratio: (cx - box.x) / Math.max(1, box.w),
    },
    { side: "left", point: { x: box.x, y: cy }, ratio: (cy - box.y) / Math.max(1, box.h) },
    { side: "right", point: { x: box.x + box.w, y: cy }, ratio: (cy - box.y) / Math.max(1, box.h) },
  ];
  let best = { ...candidates[0], dist: Infinity };
  for (const c of candidates) {
    const d = Math.hypot(p.x - c.point.x, p.y - c.point.y);
    if (d < best.dist) best = { ...c, dist: d };
  }
  return best;
}

/** Ray from box center toward `target` intersecting the box boundary (gives natural edge exit). */
function rayExitPoint(box: Box, target: Point): Point {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return { x: box.x + box.w, y: cy };
  const hw = box.w / 2;
  const hh = box.h / 2;
  const scale = 1 / Math.max(Math.abs(dx) / Math.max(1, hw), Math.abs(dy) / Math.max(1, hh));
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function bestAnchors(a: Box, b: Box, fromAnchor?: EdgeAnchor): { start: Point; end: Point } {
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const start = fromAnchor
    ? anchorPoint(a, fromAnchor.side, fromAnchor.ratio)
    : rayExitPoint(a, { x: bcx, y: bcy });
  const end = rayExitPoint(b, start);
  return { start, end };
}

function isNearCorner(box: Box, p: Point, radius = 11) {
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x, y: box.y + box.h },
    { x: box.x + box.w, y: box.y + box.h },
  ];
  return corners.some((c) => Math.hypot(p.x - c.x, p.y - c.y) <= radius);
}

function hitBox(p: Point, boxes: Box[]): Box | undefined {
  return [...boxes]
    .reverse()
    .find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
}

function clampBox(x: number, y: number, w: number, h: number, stageW: number, stageH: number) {
  const cw = Math.max(38, Math.min(w, stageW - 16));
  const ch = Math.max(28, Math.min(h, stageH - 16));
  return {
    x: Math.max(8, Math.min(stageW - cw - 8, x)),
    y: Math.max(8, Math.min(stageH - ch - 8, y)),
    w: cw,
    h: ch,
  };
}

type DragState =
  | { kind: "draw-box"; start: Point; current: Point; linkFrom?: string }
  | { kind: "line-pull"; fromId: string; fromAnchor?: EdgeAnchor; start: Point; current: Point }
  | { kind: "rubber-band"; fromId: string; origin: Box; offset: Point; current: Point }
  | { kind: "move-box"; boxId: string; start: Point; origX: number; origY: number }
  | {
      kind: "resize-box";
      boxId: string;
      corner: "nw" | "ne" | "sw" | "se";
      start: Point;
      orig: { x: number; y: number; w: number; h: number };
    };

type PendingTip = {
  fromId: string;
  tip: Point;
};

export function ConnectShapeSample({
  mode,
  embedded = false,
  onSwitchToGif,
}: {
  mode: ConnectShapeMode;
  embedded?: boolean;
  onSwitchToGif?: () => void;
}) {
  const option = connectShapeOptions.find((o) => o.id === mode)!;
  const stageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [boxes, setBoxes] = useState<Box[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [pendingTip, setPendingTip] = useState<PendingTip | null>(null);
  const [perimeterHover, setPerimeterHover] = useState<{
    boxId: string;
    point: Point;
    side: Side;
    ratio: number;
  } | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [opsCount, setOpsCount] = useState(0);

  const reset = useCallback(() => {
    setBoxes([]);
    setLinks([]);
    setDrag(null);
    setPendingTip(null);
    setPerimeterHover(null);
    setCommentOpen(false);
    setComment("");
    setSavedNote(null);
    setOpsCount(0);
  }, []);

  useEffect(() => {
    reset();
  }, [mode, reset]);

  const placeAutoBoxAtTip = useCallback(
    (
      fromId: string,
      tip: Point,
      stageW: number,
      stageH: number,
      fromAnchor?: EdgeAnchor,
      dashed = false,
    ) => {
      const fromBox = boxes.find((b) => b.id === fromId);
      if (!fromBox) return;
      const w = Math.min(190, Math.max(100, fromBox.w));
      const h = Math.min(92, Math.max(54, fromBox.h));
      const placed = clampBox(tip.x - w / 2, tip.y - h / 2, w, h, stageW, stageH);
      const newBox: Box = {
        id: "b" + (boxes.length + 1),
        label: boxes.length === 0 ? "1" : "1-" + (boxes.length + 1),
        ...placed,
        dashed,
      };
      setBoxes((bs) => [...bs, newBox]);
      setLinks((ls) => [
        ...ls,
        { id: fromId + "->" + newBox.id, from: fromId, to: newBox.id, fromAnchor },
      ]);
      setOpsCount((n) => n + 1);
      setCommentOpen(true);
    },
    [boxes],
  );

  // Mode C: Enter confirms pendingTip with same-size box; Escape cancels pendingTip.
  useEffect(() => {
    if (mode !== "pull-then-box" || !pendingTip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPendingTip(null);
      } else if (e.key === "Enter" && stageRef.current) {
        e.preventDefault();
        const r = stageRef.current.getBoundingClientRect();
        placeAutoBoxAtTip(pendingTip.fromId, pendingTip.tip, r.width, r.height);
        setPendingTip(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, pendingTip, placeAutoBoxAtTip]);

  function localPoint(e: ReactPointerEvent<HTMLElement>): Point {
    const r = stageRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(r.width, e.clientX - r.left)),
      y: Math.max(0, Math.min(r.height, e.clientY - r.top)),
    };
  }

  function findPerimeterTarget(p: Point) {
    let best: { boxId: string; point: Point; side: Side; ratio: number; dist: number } | null =
      null;
    for (const b of boxes) {
      if (isNearCorner(b, p, 10)) continue;
      const np = nearestPerimeter(b, p);
      if (np.dist <= 15 && (!best || np.dist < best.dist)) {
        best = { boxId: b.id, ...np };
      }
    }
    return best;
  }

  function handleStagePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || savedNote) return;
    const target = e.target as Element;
    if (target.closest(".cs-popover,.cs-saved-banner,.cs-tip-badge")) return;

    const p = localPoint(e);
    const stage = stageRef.current!;

    // 1. Corner resize handle (common across all 4 modes)
    const resizeEl = target.closest<HTMLElement>("[data-cs-resize]");
    if (resizeEl) {
      const boxId = resizeEl.dataset.csBox!;
      const corner = resizeEl.dataset.csResize as "nw" | "ne" | "sw" | "se";
      const box = boxes.find((b) => b.id === boxId);
      if (box) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({
          kind: "resize-box",
          boxId,
          corner,
          start: p,
          orig: { x: box.x, y: box.y, w: box.w, h: box.h },
        });
      }
      return;
    }

    // 2. Pin drag -> move box (all modes, especially key for B / C / D where inside-drag draws a line)
    const pinEl = target.closest<HTMLElement>("[data-cs-pin]");
    if (pinEl) {
      const boxId = pinEl.dataset.csPin!;
      const box = boxes.find((b) => b.id === boxId);
      if (box) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({ kind: "move-box", boxId, start: p, origX: box.x, origY: box.y });
      }
      return;
    }

    // 3. Mode C: when arrow tip is waiting for 2nd box, drag draws custom-size box (or click auto-places)
    if (mode === "pull-then-box" && pendingTip) {
      e.stopPropagation();
      stage.setPointerCapture(e.pointerId);
      setDrag({ kind: "draw-box", start: p, current: p, linkFrom: pendingTip.fromId });
      return;
    }

    // 4. Mode A: Perimeter slider anywhere along any of the 4 edges (within 15px band)
    if (mode === "perimeter-slider" && boxes.length > 0) {
      const perim = findPerimeterTarget(p);
      if (perim) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({
          kind: "line-pull",
          fromId: perim.boxId,
          fromAnchor: { side: perim.side, ratio: perim.ratio },
          start: perim.point,
          current: p,
        });
        return;
      }
      const inside = hitBox(p, boxes);
      if (inside) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({ kind: "move-box", boxId: inside.id, start: p, origX: inside.x, origY: inside.y });
        return;
      }
    }

    // 5. Mode B & C: ANYWHERE inside or on edge of a box pulls out a connector line
    if ((mode === "full-area" || mode === "pull-then-box") && boxes.length > 0) {
      const hit =
        hitBox(p, boxes) ??
        (findPerimeterTarget(p)
          ? boxes.find((b) => b.id === findPerimeterTarget(p)!.boxId)
          : undefined);
      if (hit) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({
          kind: "line-pull",
          fromId: hit.id,
          start: p,
          current: p,
        });
        return;
      }
    }

    // 6. Mode D: ANYWHERE inside or on edge of a box pulls a rubber-band ghost box with auto-rotating edge arrow
    if (mode === "rubber-band" && boxes.length > 0) {
      const hit =
        hitBox(p, boxes) ??
        (findPerimeterTarget(p)
          ? boxes.find((b) => b.id === findPerimeterTarget(p)!.boxId)
          : undefined);
      if (hit) {
        e.stopPropagation();
        stage.setPointerCapture(e.pointerId);
        setDrag({
          kind: "rubber-band",
          fromId: hit.id,
          origin: hit,
          offset: { x: p.x - hit.x, y: p.y - hit.y },
          current: p,
        });
        return;
      }
    }

    // 7. Empty area: draw a new rectangle
    e.stopPropagation();
    stage.setPointerCapture(e.pointerId);
    setDrag({ kind: "draw-box", start: p, current: p });
  }

  function handleStagePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const p = localPoint(e);
    if (!drag) {
      if (mode === "perimeter-slider" && boxes.length > 0 && !savedNote) {
        const hit = findPerimeterTarget(p);
        setPerimeterHover(
          hit ? { boxId: hit.boxId, point: hit.point, side: hit.side, ratio: hit.ratio } : null,
        );
      } else if (perimeterHover) {
        setPerimeterHover(null);
      }
      return;
    }

    const r = stageRef.current!.getBoundingClientRect();
    if (drag.kind === "move-box") {
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      setBoxes((prev) =>
        prev.map((b) =>
          b.id === drag.boxId
            ? {
                ...b,
                x: Math.max(6, Math.min(r.width - b.w - 6, drag.origX + dx)),
                y: Math.max(6, Math.min(r.height - b.h - 6, drag.origY + dy)),
              }
            : b,
        ),
      );
      return;
    }
    if (drag.kind === "resize-box") {
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      setBoxes((prev) =>
        prev.map((b) => {
          if (b.id !== drag.boxId) return b;
          let { x, y, w, h } = drag.orig;
          if (drag.corner.includes("e")) w = Math.max(40, w + dx);
          if (drag.corner.includes("s")) h = Math.max(30, h + dy);
          if (drag.corner.includes("w")) {
            const nx = Math.min(x + w - 40, x + dx);
            w = w + (x - nx);
            x = nx;
          }
          if (drag.corner.includes("n")) {
            const ny = Math.min(y + h - 30, y + dy);
            h = h + (y - ny);
            y = ny;
          }
          return { ...b, x, y, w, h };
        }),
      );
      return;
    }
    setDrag({ ...drag, current: p });
  }

  function handleStagePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const stage = stageRef.current!;
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    const r = stage.getBoundingClientRect();
    const p = localPoint(e);
    const cur = drag;
    setDrag(null);
    setPerimeterHover(null);

    if (cur.kind === "move-box" || cur.kind === "resize-box") return;

    if (cur.kind === "draw-box") {
      const w = Math.abs(p.x - cur.start.x);
      const h = Math.abs(p.y - cur.start.y);
      // Mode C: simple click while pendingTip is active -> auto-place same-size box at tip
      if (cur.linkFrom && w < 14 && h < 14 && pendingTip) {
        placeAutoBoxAtTip(pendingTip.fromId, pendingTip.tip, r.width, r.height);
        setPendingTip(null);
        return;
      }
      if (w < 16 || h < 14) return;
      const newBox: Box = {
        id: "b" + (boxes.length + 1),
        label: boxes.length === 0 ? "1" : "1-" + (boxes.length + 1),
        x: Math.min(cur.start.x, p.x),
        y: Math.min(cur.start.y, p.y),
        w,
        h,
      };
      setBoxes((bs) => [...bs, newBox]);
      if (cur.linkFrom) {
        setLinks((ls) => [
          ...ls,
          { id: cur.linkFrom + "->" + newBox.id, from: cur.linkFrom!, to: newBox.id },
        ]);
        setPendingTip(null);
      }
      setOpsCount((n) => n + 1);
      setCommentOpen(true);
      return;
    }

    if (cur.kind === "line-pull") {
      const fromBox = boxes.find((b) => b.id === cur.fromId);
      if (!fromBox) return;
      // Ignore accidental micro-clicks inside the source box
      const insideSelf =
        p.x >= fromBox.x &&
        p.x <= fromBox.x + fromBox.w &&
        p.y >= fromBox.y &&
        p.y <= fromBox.y + fromBox.h;
      if (insideSelf || Math.hypot(p.x - cur.start.x, p.y - cur.start.y) < 22) return;

      const existingTarget = hitBox(
        p,
        boxes.filter((b) => b.id !== cur.fromId),
      );
      if (existingTarget) {
        setLinks((ls) =>
          ls.some((l) => l.from === cur.fromId && l.to === existingTarget.id)
            ? ls
            : [
                ...ls,
                {
                  id: cur.fromId + "->" + existingTarget.id,
                  from: cur.fromId,
                  to: existingTarget.id,
                  fromAnchor: cur.fromAnchor,
                },
              ],
        );
        setOpsCount((n) => n + 1);
        setCommentOpen(true);
        return;
      }

      if (mode === "pull-then-box") {
        // Land the arrow tip and let user draw custom-sized 2nd box (or click for same size)
        setPendingTip({ fromId: cur.fromId, tip: p });
        setOpsCount((n) => n + 1);
        setCommentOpen(false);
        return;
      }

      // Mode A & B: drop on empty space -> auto-place box 1-2 right there
      placeAutoBoxAtTip(cur.fromId, p, r.width, r.height, cur.fromAnchor);
      return;
    }

    if (cur.kind === "rubber-band") {
      const existingTarget = hitBox(
        p,
        boxes.filter((b) => b.id !== cur.fromId),
      );
      if (existingTarget) {
        setLinks((ls) =>
          ls.some((l) => l.from === cur.fromId && l.to === existingTarget.id)
            ? ls
            : [
                ...ls,
                {
                  id: cur.fromId + "->" + existingTarget.id,
                  from: cur.fromId,
                  to: existingTarget.id,
                },
              ],
        );
        setOpsCount((n) => n + 1);
        setCommentOpen(true);
        return;
      }
      const placed = clampBox(
        p.x - cur.offset.x,
        p.y - cur.offset.y,
        cur.origin.w,
        cur.origin.h,
        r.width,
        r.height,
      );
      const dist = Math.hypot(placed.x - cur.origin.x, placed.y - cur.origin.y);
      if (dist < 26) return;
      const newBox: Box = {
        id: "b" + (boxes.length + 1),
        label: boxes.length === 0 ? "1" : "1-" + (boxes.length + 1),
        ...placed,
        dashed: true,
      };
      setBoxes((bs) => [...bs, newBox]);
      setLinks((ls) => [
        ...ls,
        { id: cur.fromId + "->" + newBox.id, from: cur.fromId, to: newBox.id },
      ]);
      setOpsCount((n) => n + 1);
      setCommentOpen(true);
    }
  }

  function saveFeedback() {
    setSavedNote(comment.trim() || "通知カードをヘッダー右エリアへ移動したい");
    setCommentOpen(false);
    setPendingTip(null);
  }

  // Live preview geometry for dragging states
  const linePullPreview = (() => {
    if (drag?.kind !== "line-pull") return null;
    const fromBox = boxes.find((b) => b.id === drag.fromId);
    if (!fromBox) return null;
    const start = drag.fromAnchor
      ? anchorPoint(fromBox, drag.fromAnchor.side, drag.fromAnchor.ratio)
      : rayExitPoint(fromBox, drag.current);
    return { start, end: drag.current };
  })();

  const rubberPreview = (() => {
    if (drag?.kind !== "rubber-band" || !stageRef.current) return null;
    const snapTarget = hitBox(
      drag.current,
      boxes.filter((b) => b.id !== drag.fromId),
    );
    if (snapTarget) {
      const { start, end } = bestAnchors(drag.origin, snapTarget);
      return { snapTarget, start, end, ghost: null };
    }
    const ghost = clampBox(
      drag.current.x - drag.offset.x,
      drag.current.y - drag.offset.y,
      drag.origin.w,
      drag.origin.h,
      stageRef.current.clientWidth,
      stageRef.current.clientHeight,
    );
    const { start, end } = bestAnchors(drag.origin, { id: "ghost", label: "", ...ghost });
    return { snapTarget: null, start, end, ghost };
  })();

  const pendingLine = (() => {
    if (!pendingTip) return null;
    const fromBox = boxes.find((b) => b.id === pendingTip.fromId);
    if (!fromBox) return null;
    const end =
      drag?.kind === "draw-box" && drag.linkFrom === pendingTip.fromId
        ? rayExitPoint(
            {
              id: "draft",
              label: "",
              x: Math.min(drag.start.x, drag.current.x),
              y: Math.min(drag.start.y, drag.current.y),
              w: Math.max(2, Math.abs(drag.current.x - drag.start.x)),
              h: Math.max(2, Math.abs(drag.current.y - drag.start.y)),
            },
            { x: fromBox.x + fromBox.w / 2, y: fromBox.y + fromBox.h / 2 },
          )
        : pendingTip.tip;
    const start = rayExitPoint(fromBox, end);
    return { start, end };
  })();

  const stepGuide = (() => {
    if (savedNote) return "保存完了！ 番号ピン（案Aは枠内）で動かすと線も追従します";
    if (boxes.length === 0) return "① 左の「通知カード」をドラッグして枠 1 を描く";
    if (mode === "perimeter-slider") {
      return boxes.length < 2
        ? "② 枠 1 の4辺のどこに近づけても ● が追従 → そのままドラッグで線出し"
        : "③ 内側ドラッグで枠移動・辺ドラッグでさらに線出しが可能";
    }
    if (mode === "full-area") {
      return boxes.length < 2
        ? "② 枠 1 の中ならどこからでもドラッグで即・線が伸びて2枠目を配置"
        : "③ 枠の移動は番号ピン（1 / 1-2）をドラッグ";
    }
    if (mode === "pull-then-box") {
      if (pendingTip)
        return "③ 着地先をドラッグして好きな大きさの枠 1-2 を描く（クリックで同サイズ）";
      return boxes.length < 2
        ? "② 枠 1 のどこからでも右上へドラッグして矢印を伸ばす"
        : "③ 自由なサイズの2枠目が完成！コメントを入力して保存";
    }
    return boxes.length < 2
      ? "② 枠 1 のどこからでも外へドラッグ → 最短辺へ自動回転しながら点線枠が追従"
      : "③ 1ドラッグで配置完了！コメントを入力して保存";
  })();

  return (
    <div className={"cs-shell cs-mode-" + mode + (embedded ? " is-embedded" : "")}>
      <header className="cs-header">
        <div className="cs-title-group">
          <span className="cs-mode-pill">{option.badge}</span>
          <strong>{option.name}</strong>
          <span className="cs-step-guide">{stepGuide}</span>
        </div>
        <div className="cs-header-actions">
          <span className="cs-ops-counter" title="図形・接続の操作回数">
            操作 {opsCount}回
          </span>
          <button type="button" className="cs-mini-btn" onClick={reset} title="最初からやり直す">
            <RotateCcw size={13} />
            リセット
          </button>
          {onSwitchToGif && (
            <button type="button" className="cs-mini-btn" onClick={onSwitchToGif}>
              <Film size={13} />
              GIF に戻す
            </button>
          )}
        </div>
      </header>

      <div
        ref={stageRef}
        className={
          "cs-stage" +
          (drag?.kind === "move-box" ? " is-moving" : "") +
          (perimeterHover ? " is-perimeter-ready" : "")
        }
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
      >
        {/* Mock target web app being reviewed */}
        <div className="cs-mock-app" aria-hidden="true">
          <aside className="cs-mock-sidebar">
            <div className="cs-mock-logo">
              <i />
              <span>Workspace</span>
            </div>
            <nav className="cs-mock-nav">
              <span className="active">概要</span>
              <span>タスク</span>
              <span>メンバー</span>
              <span>分析</span>
            </nav>
            <div className="cs-mock-notify-card" data-mock-target="source">
              <div className="cs-mock-notify-head">
                <Bell size={14} />
                <strong>新着通知</strong>
                <em>3</em>
              </div>
              <p>レビュー依頼が 3 件届いています</p>
            </div>
          </aside>

          <div className="cs-mock-main">
            <div className="cs-mock-topbar">
              <div className="cs-mock-search">
                <Search size={13} />
                <span>プロジェクトを検索…</span>
              </div>
              <div className="cs-mock-dropzone" data-mock-target="destination">
                <span>ヘッダー右エリア</span>
              </div>
              <div className="cs-mock-icons">
                <Settings size={15} />
                <User size={15} />
              </div>
            </div>

            <div className="cs-mock-kpis">
              <div className="cs-mock-kpi">
                <span>進行中</span>
                <strong>12</strong>
              </div>
              <div className="cs-mock-kpi">
                <span>レビュー待ち</span>
                <strong>5</strong>
              </div>
              <div className="cs-mock-kpi">
                <span>今週の完了</span>
                <strong>28</strong>
              </div>
            </div>

            <div className="cs-mock-table">
              <div className="cs-mock-row">
                <i />
                <span>ヘッダー導線の整理</span>
                <em>優先度 高</em>
              </div>
              <div className="cs-mock-row">
                <i />
                <span>通知パネルの移動案</span>
                <em>レビュー中</em>
              </div>
              <div className="cs-mock-row">
                <i />
                <span>モバイル表示の余白調整</span>
                <em>確認待ち</em>
              </div>
            </div>
          </div>
        </div>

        {/* SVG layer for connectors and live previews */}
        <svg className="cs-svg-layer" aria-hidden="true">
          <defs>
            <marker
              id={"cs-arrow-" + mode}
              viewBox="0 0 12 12"
              refX="10"
              refY="6"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 10.5 6 L 1 10.5 z" fill={INK} />
            </marker>
          </defs>

          {/* Completed links */}
          {links.map((link) => {
            const a = boxes.find((b) => b.id === link.from);
            const b = boxes.find((b) => b.id === link.to);
            if (!a || !b) return null;
            const { start, end } = bestAnchors(a, b, link.fromAnchor);
            return (
              <g key={link.id} className="cs-link">
                <line
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke="#ffffff"
                  strokeWidth="6"
                  strokeLinecap="round"
                  opacity="0.75"
                />
                <line
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke={INK}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  markerEnd={`url(#cs-arrow-${mode})`}
                />
                {link.fromAnchor && <circle cx={start.x} cy={start.y} r={4} fill={INK} />}
              </g>
            );
          })}

          {/* Mode A/B/C live line pull preview */}
          {linePullPreview && (
            <g>
              <line
                x1={linePullPreview.start.x}
                y1={linePullPreview.start.y}
                x2={linePullPreview.end.x}
                y2={linePullPreview.end.y}
                stroke={INK}
                strokeWidth="2.5"
                strokeDasharray="6 4"
                markerEnd={`url(#cs-arrow-${mode})`}
              />
              <circle cx={linePullPreview.start.x} cy={linePullPreview.start.y} r={5} fill={INK} />
            </g>
          )}

          {/* Mode C landed arrow waiting for 2nd box */}
          {pendingLine && (
            <g className="cs-pending-line">
              <line
                x1={pendingLine.start.x}
                y1={pendingLine.start.y}
                x2={pendingLine.end.x}
                y2={pendingLine.end.y}
                stroke={INK}
                strokeWidth="2.5"
                markerEnd={`url(#cs-arrow-${mode})`}
              />
              {!drag && (
                <circle
                  cx={pendingLine.end.x}
                  cy={pendingLine.end.y}
                  r={10}
                  fill="#7652df1f"
                  stroke={INK}
                  strokeWidth="2"
                  strokeDasharray="3 3"
                />
              )}
            </g>
          )}

          {/* Mode D live rubber-band arrow (auto-rotates around all 4 edges) */}
          {rubberPreview && (
            <g>
              <line
                x1={rubberPreview.start.x}
                y1={rubberPreview.start.y}
                x2={rubberPreview.end.x}
                y2={rubberPreview.end.y}
                stroke="#ffffff"
                strokeWidth="6"
                strokeLinecap="round"
                opacity="0.7"
              />
              <line
                x1={rubberPreview.start.x}
                y1={rubberPreview.start.y}
                x2={rubberPreview.end.x}
                y2={rubberPreview.end.y}
                stroke={INK}
                strokeWidth="2.5"
                strokeDasharray="6 4"
                markerEnd={`url(#cs-arrow-${mode})`}
              />
              <circle cx={rubberPreview.start.x} cy={rubberPreview.start.y} r={5} fill={INK} />
            </g>
          )}
        </svg>

        {/* Rendered boxes */}
        {boxes.map((box) => {
          const isPerimActive = perimeterHover?.boxId === box.id;
          const isAnywhereBody = mode !== "perimeter-slider";
          return (
            <div
              key={box.id}
              className={
                "cs-box" +
                (box.dashed ? " is-dashed" : "") +
                (isPerimActive ? " is-perim-glow" : "") +
                (isAnywhereBody && !savedNote ? " is-anywhere-pull" : "")
              }
              data-cs-box-body={box.id}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            >
              {/* Pin doubles as drag-to-move handle across all modes */}
              <span
                className="cs-pin is-draggable-pin"
                data-cs-pin={box.id}
                title="ピンをドラッグして枠を移動"
              >
                {box.label}
              </span>

              {/* Subtle in-box cue for anywhere-drag modes before 2nd box exists */}
              {isAnywhereBody && boxes.length === 1 && !drag && !pendingTip && !savedNote && (
                <span className="cs-anywhere-hint">
                  {mode === "rubber-band" ? "どこからでも外へ引く" : "どこからでも線を引く"}
                </span>
              )}

              {/* Corner resize handles */}
              {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                <i
                  key={corner}
                  className={"cs-corner cs-corner-" + corner}
                  data-cs-resize={corner}
                  data-cs-box={box.id}
                />
              ))}
            </div>
          );
        })}

        {/* Mode A: Dynamic sliding ● dot that follows cursor anywhere along the 4 edges */}
        {mode === "perimeter-slider" && perimeterHover && !drag && !savedNote && (
          <div
            className="cs-slider-dot"
            style={{ left: perimeterHover.point.x, top: perimeterHover.point.y }}
            aria-hidden="true"
          >
            +
          </div>
        )}

        {/* Mode C: Floating helper chip near landed arrow tip */}
        {mode === "pull-then-box" && pendingTip && !drag && (
          <div
            className="cs-tip-badge"
            style={{
              left: Math.min(620, Math.max(16, pendingTip.tip.x - 110)),
              top: Math.max(14, pendingTip.tip.y + 16),
            }}
          >
            <span>ドラッグで枠サイズ指定</span>
            <button
              type="button"
              onClick={() => {
                if (!stageRef.current) return;
                const r = stageRef.current.getBoundingClientRect();
                placeAutoBoxAtTip(pendingTip.fromId, pendingTip.tip, r.width, r.height);
                setPendingTip(null);
              }}
            >
              同サイズで配置
            </button>
          </div>
        )}

        {/* Live box drawing preview */}
        {drag?.kind === "draw-box" && (
          <div
            className="cs-box is-draft"
            style={{
              left: Math.min(drag.start.x, drag.current.x),
              top: Math.min(drag.start.y, drag.current.y),
              width: Math.abs(drag.current.x - drag.start.x),
              height: Math.abs(drag.current.y - drag.start.y),
            }}
          >
            <span className="cs-pin">{boxes.length === 0 ? "1" : "1-" + (boxes.length + 1)}</span>
          </div>
        )}

        {/* Mode D live rubber-band ghost box */}
        {rubberPreview?.ghost && (
          <div
            className="cs-box is-dashed is-draft"
            style={{
              left: rubberPreview.ghost.x,
              top: rubberPreview.ghost.y,
              width: rubberPreview.ghost.w,
              height: rubberPreview.ghost.h,
            }}
          >
            <span className="cs-pin">{boxes.length === 0 ? "1" : "1-" + (boxes.length + 1)}</span>
          </div>
        )}

        {/* Compact comment popover */}
        {commentOpen && !savedNote && (
          <div className="cs-popover" role="dialog" aria-label="注釈 #1 のコメント">
            <div className="cs-popover-head">
              <div className="cs-popover-chips">
                {boxes.map((b, i) => (
                  <span key={b.id} className="cs-chip-group">
                    {i > 0 && links.length > 0 && (
                      <ArrowRight size={11} className="cs-chip-arrow" />
                    )}
                    <span className="cs-chip">{b.label}</span>
                  </span>
                ))}
              </div>
              <span className="cs-mode-tag">{option.shortName}</span>
            </div>
            <textarea
              ref={inputRef}
              rows={2}
              value={comment}
              placeholder="例: 通知カードをヘッダー右エリアに移動"
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  saveFeedback();
                }
              }}
            />
            <div className="cs-popover-foot">
              {boxes.length < 2 && (
                <span className="cs-popover-hint">
                  {mode === "perimeter-slider"
                    ? "4辺のどこからでもドラッグで線出し"
                    : "枠のどこからでもドラッグで線出し"}
                </span>
              )}
              <div className="cs-popover-btns">
                <button type="button" className="btn cs-btn-sm" onClick={reset}>
                  キャンセル
                </button>
                <button type="button" className="btn primary cs-btn-sm" onClick={saveFeedback}>
                  <Check size={13} />
                  保存
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Saved banner */}
        {savedNote && (
          <div className="cs-saved-banner" role="status">
            <span className="cs-saved-badge">#1 保存済み</span>
            <p>{savedNote}</p>
            <button type="button" className="cs-mini-btn" onClick={reset}>
              <RotateCcw size={12} />
              もう一度試す
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConnectShapeReplay({ mode }: { mode: ConnectShapeMode }) {
  const option = connectShapeOptions.find((o) => o.id === mode)!;
  const [live, setLive] = useState(false);
  const gifUrl = "/reviews/connect-shapes/" + mode + ".gif";

  if (live) {
    return <ConnectShapeSample mode={mode} embedded onSwitchToGif={() => setLive(false)} />;
  }

  return (
    <main className="cs-replay">
      <div className="cs-replay-stage">
        <img src={gifUrl} alt={option.name + " 操作 GIF"} />
      </div>
      <footer className="cs-replay-footer">
        <div className="cs-replay-meta">
          <span className="cs-mode-pill">{option.badge}</span>
          <span>{option.description}</span>
        </div>
        <div className="cs-replay-actions">
          <a className="btn cs-btn-sm" target="_blank" rel="noopener noreferrer" href={gifUrl}>
            <ExternalLink size={13} />
            GIF を開く
          </a>
          <button type="button" className="btn primary cs-btn-sm" onClick={() => setLive(true)}>
            <MousePointerClick size={13} />
            ここで操作して試す
          </button>
          <a
            className="btn cs-btn-sm"
            target="_parent"
            href={"/?connect-sample=" + mode}
            title="全画面で試す"
          >
            <Play size={13} />
            大きく開く
          </a>
        </div>
      </footer>
    </main>
  );
}
