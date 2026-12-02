import { inspectAt, readView } from "../lib/frame-api";
import {
  emptyView,
  nextMarkNumber,
  type InspectCapability,
  type Mark,
  type Measure,
  type PageView,
  type Point,
} from "../lib/model";
import { inspectSnapshotAt } from "../lib/pwClient";
import {
  resolveSurfaceSnapshot,
  resolveVariantViewport,
  responsiveSurfaceKey,
  type CanvasSurface,
} from "../lib/surface";
import type { InspectSlice, MeasureRecord } from "./types";
import type { SliceGet, SliceSet } from "./uiSlice";

export function createInspectSlice(
  set: SliceSet,
  get: SliceGet,
  pendingView: Map<string, unknown> | undefined,
): InspectSlice {
  return {
    inspectMode: false,
    layoutError: "",
    inspectCapBySurface: {},
    measure: pendingView?.has("measure")
      ? (pendingView.get("measure") as MeasureRecord | null)
      : null,

    setInspectMode: (next) => set({ inspectMode: next }),
    setLayoutError: (msg) => set({ layoutError: msg }),

    updateSurfaceInspectCap: (surfaceKey, cap: InspectCapability) =>
      set((s) =>
        s.inspectCapBySurface[surfaceKey]?.state === cap.state &&
        s.inspectCapBySurface[surfaceKey]?.source === cap.source
          ? {}
          : { inspectCapBySurface: { ...s.inspectCapBySurface, [surfaceKey]: cap } },
      ),

    toggleInspectMode: () => {
      const s = get();
      const anchoredMark = s.modal?.type === "mark" ? s.modal.mark : null;
      const canInspect = !anchoredMark && s.activeInspectCap.state === "ready";
      if (!canInspect) return;
      const next = !s.inspectMode;
      set({
        hand: false,
        markId: null,
        annotate: true,
        inspectMode: next,
        ...(next ? { inspector: true } : {}),
      });
    },

    setMeasure: (next) =>
      set((s) => ({
        measure: typeof next === "function" ? next(s.measure) : next,
      })),

    clearMeasure: () => {
      get().refs.measureToken++;
      set({ measure: null, layoutError: "" });
    },

    inspect: async (surface: CanvasSurface, p: Point) => {
      const s = get();
      s.activate(surface.variantId);
      if (surface.deviceId) s.setActiveDevice(surface.deviceId);
      const token = ++s.refs.measureToken;
      set({ measure: null, layoutError: "" });
      const variant = get().rawBoard.variants.find((v) => v.id === surface.variantId);
      if (!variant) return;
      const targetSize = surface.viewport;
      const snap = surface.snapshot;
      const startUrl = variant.url;
      if (snap) {
        const snapView: PageView = {
          href: snap.url || new URL(variant.url, location.href).href,
          scroll: snap.scroll ?? { x: 0, y: 0 },
        };
        try {
          const m = await inspectSnapshotAt(snap, {
            x: p.x * snap.width,
            y: p.y * snap.height,
          });
          const latestState = get();
          const latest = latestState.rawBoard.variants.find((v) => v.id === surface.variantId);
          const latestSnap = latest
            ? resolveSurfaceSnapshot(latest, targetSize, surface.deviceId)
            : undefined;
          if (
            token === latestState.refs.measureToken &&
            latest &&
            latestSnap?.id === snap.id &&
            latest.url === startUrl
          ) {
            if (m) {
              set({
                measure: {
                  id: surface.variantId,
                  value: m,
                  deviceId: surface.deviceId,
                  size: { width: snap.width, height: snap.height },
                  view: snapView,
                  surface: "snapshot",
                  url: startUrl,
                },
              });
            } else {
              set({ layoutError: "この位置に要素が見つかりません。" });
            }
          }
        } catch (e) {
          if (token === get().refs.measureToken) {
            set({ layoutError: (e as Error).message });
          }
        }
        return;
      }

      const frame = get().refs.frames.get(surface.surfaceKey);
      if (!frame) return;
      try {
        const [m, liveView] = await Promise.all([
          inspectAt(frame, {
            x: p.x * targetSize.width,
            y: p.y * targetSize.height,
          }),
          readView(frame).catch(
            () =>
              get().viewsBySurface[surface.surfaceKey] ?? {
                ...emptyView,
                href: new URL(variant.url, location.href).href,
              },
          ),
        ]);
        const latestState = get();
        const latest = latestState.rawBoard.variants.find((v) => v.id === surface.variantId);
        const latestSnap = latest
          ? resolveSurfaceSnapshot(latest, targetSize, surface.deviceId)
          : undefined;
        if (
          token === latestState.refs.measureToken &&
          latest &&
          !latestSnap &&
          latest.url === startUrl
        ) {
          if (m) {
            set({
              measure: {
                id: surface.variantId,
                value: m,
                deviceId: surface.deviceId,
                size: targetSize,
                view: liveView,
                surface: "live",
                url: startUrl,
              },
            });
          } else {
            set({ layoutError: "この位置に要素が見つかりません。" });
          }
        }
      } catch (e) {
        if (token === get().refs.measureToken) {
          set({ layoutError: (e as Error).message });
        }
      }
    },

    annotateElement: (target: Measure) => {
      const s = get();
      const r = target.rect;
      const ownsMeasure = s.measure?.id === s.current.id;
      const measuredDeviceId = ownsMeasure ? s.measure!.deviceId : undefined;
      const measuredDevice = measuredDeviceId
        ? (s.activeResponsiveDevices.find((d) => d.id === measuredDeviceId) ??
          s.catalogDevices.find((d) => d.id === measuredDeviceId))
        : s.isResponsiveCanvas
          ? s.activeResponsiveDevices.find((d) => d.id === s.resolvedActiveDevice)
          : undefined;
      const targetViewport =
        (ownsMeasure ? s.measure!.size : undefined) ??
        measuredDevice?.size ??
        resolveVariantViewport(s.current, s.config.viewport);
      const deviceId = measuredDeviceId ?? measuredDevice?.id;
      const targetSurfaceKey = deviceId
        ? responsiveSurfaceKey(s.current.id, deviceId)
        : s.current.id;
      const targetView = (ownsMeasure ? s.measure!.view : undefined) ??
        s.viewsBySurface[targetSurfaceKey] ?? {
          ...emptyView,
          href: new URL(s.current.url, location.href).href,
        };
      const mark: Mark = {
        id: crypto.randomUUID(),
        num: nextMarkNumber(s.board.marks),
        variant: s.current.id,
        viewport: targetViewport,
        deviceId,
        kind: "rectangle",
        start: { x: r.x / targetViewport.width, y: r.y / targetViewport.height },
        end: {
          x: (r.x + r.width) / targetViewport.width,
          y: (r.y + r.height) / targetViewport.height,
        },
        color: s.color,
        body: "",
        target,
        view: targetView,
      };
      s.openMarkModal(mark, false);
    },
  };
}
