import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PointerEvent, ReactNode } from "react";
import { Hand, Minus, Plus, Scan } from "lucide-react";
import type { Point } from "../../lib/model";
import type { ResponsiveDevice } from "../../lib/responsive";

type Camera = { x: number; y: number; scale: number };

const MAX_ZOOM = 3;
const CARD_GAP = 56;
const CARD_HEADER = 44;

function cardWorldWidth(d: ResponsiveDevice) {
  return Math.max(260, Math.round(d.size.width * 0.55));
}

function layoutDevices(devices: ResponsiveDevice[]) {
  let x = 0;
  let maxH = 1;
  const items = devices.map((device) => {
    const w = cardWorldWidth(device);
    const h = Math.round((w * device.size.height) / device.size.width) + CARD_HEADER;
    const item = { device, x, y: 0, w, h };
    x += w + CARD_GAP;
    maxH = Math.max(maxH, h);
    return item;
  });
  return {
    items,
    width: Math.max(1, x - CARD_GAP),
    height: maxH,
  };
}

function zoomAt(camera: Camera, focus: Point, scale: number): Camera {
  const factor = scale / camera.scale;
  return {
    scale,
    x: focus.x - (focus.x - camera.x) * factor,
    y: focus.y - (focus.y - camera.y) * factor,
  };
}

export function ResponsiveCanvas({
  devices,
  hand,
  navHost,
  onToggleHand,
  onBackground,
  children,
}: {
  devices: ResponsiveDevice[];
  hand: boolean;
  navHost?: HTMLElement | null;
  onToggleHand: () => void;
  onBackground: () => void;
  children: (device: ResponsiveDevice) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [manual, setManual] = useState<Camera | null>(null);
  const drag = useRef<{ pointerId: number; start: Point; camera: Camera } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setViewport({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const deviceKey = devices.map((d) => d.id).join(",");
  useEffect(() => {
    setManual(null);
  }, [deviceKey]);

  const { items, width, height } = layoutDevices(devices);
  const fit = Math.max(
    0.05,
    Math.min(1.15, (viewport.width - 48) / width, (viewport.height - 84) / height),
  );
  const camera: Camera = manual ?? {
    scale: fit,
    x: Math.max(24, (viewport.width - width * fit) / 2),
    y: Math.max(20, (viewport.height - 54 - height * fit) / 2),
  };
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  function zoom(factor: number, focus: Point) {
    const old = cameraRef.current;
    const next = zoomAt(old, focus, Math.min(MAX_ZOOM, Math.max(0.1, old.scale * factor)));
    cameraRef.current = next;
    setManual(next);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".canvas-navigation") || drag.current) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      zoom(Math.exp(-Math.max(-400, Math.min(400, e.deltaY * units)) * 0.002), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function startPan(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (target.closest(".canvas-navigation,.popup-menu")) return;
    const tile = target.closest("[data-responsive-device]");
    if (!tile && e.button === 0) onBackground();
    if (!e.isPrimary || drag.current || (e.button !== 0 && e.button !== 1)) return;
    if (tile && !hand && e.button === 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, start: { x: e.clientX, y: e.clientY }, camera };
  }

  function movePan(e: PointerEvent<HTMLDivElement>, finish = false) {
    const g = drag.current;
    if (!g || g.pointerId !== e.pointerId) return;
    setManual({
      ...g.camera,
      x: g.camera.x + (e.clientX - g.start.x),
      y: g.camera.y + (e.clientY - g.start.y),
    });
    if (finish) drag.current = null;
  }

  const center = { x: viewport.width / 2, y: viewport.height / 2 };

  return (
    <div
      className={
        "board-stage infinite-stage responsive-canvas-stage" + (hand ? " hand-active" : "")
      }
      ref={ref}
      aria-label="レスポンシブ同時チェック"
      onPointerDownCapture={startPan}
      onPointerMove={(e) => movePan(e)}
      onPointerUp={(e) => movePan(e, true)}
      onLostPointerCapture={(e) => {
        if (drag.current?.pointerId === e.pointerId) drag.current = null;
      }}
      style={{
        backgroundPosition: camera.x + "px " + camera.y + "px",
        backgroundSize:
          Math.max(8, 24 * camera.scale) + "px " + Math.max(8, 24 * camera.scale) + "px",
      }}
    >
      <div
        className="board-grid fit"
        style={{
          transform: "translate(" + camera.x + "px," + camera.y + "px) scale(" + camera.scale + ")",
        }}
      >
        {items.map((item) => (
          <div
            key={item.device.id}
            className="tile"
            data-responsive-device={item.device.id}
            style={{ left: item.x, top: item.y, width: item.w }}
          >
            {children(item.device)}
          </div>
        ))}
      </div>
      {(() => {
        const nav = (
          <div className="canvas-navigation" role="group" aria-label="キャンバス操作">
            <button
              className="icon tiny"
              title="手のひらで移動"
              aria-label="手のひらで移動"
              aria-pressed={hand}
              onClick={onToggleHand}
            >
              <Hand />
            </button>
            <button
              className="icon tiny"
              aria-label="縮小"
              title="縮小"
              onClick={() => zoom(1 / 1.25, center)}
            >
              <Minus />
            </button>
            <output aria-label="ズーム倍率">{Math.round(camera.scale * 100)}%</output>
            <button
              className="icon tiny"
              aria-label="拡大"
              title="拡大"
              onClick={() => zoom(1.25, center)}
            >
              <Plus />
            </button>
            <button
              className="fit-canvas"
              aria-label="全体表示"
              title="すべての端末を画面に収める"
              onClick={() => setManual(null)}
            >
              <Scan size={14} />
              <span className="fit-label">全体表示</span>
            </button>
          </div>
        );
        return navHost ? createPortal(nav, navHost) : nav;
      })()}
    </div>
  );
}
