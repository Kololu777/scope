import { verificationDiffLabel } from "../../server/verification.mjs";
import { proportionalHeight } from "../components/board/ViewportPicker";
import { applyBoardOp, buildMarkPatch, type BoardOp } from "../lib/boardOps";
import { inspectAt, readView } from "../lib/frame-api";
import { measure as measureElement, pageView } from "../lib/inspect";
import {
  emptyView,
  inFeedbackView,
  isConnectorShape,
  isOuterMark,
  moveKanbanCard,
  nextMarkNumber,
  orderedFeedback,
  shapeKinds,
  statusOf,
  syncMarkConnectors,
  toMarkSpace,
  type Kind,
  type Mark,
  type Measure,
  type PageView,
  type Point,
  type Shape,
  type Variant,
  type WorkStatus,
} from "../lib/model";
import {
  inspectSnapshotAt,
  pwCreateSnapshot,
  pwDeleteSnapshot,
  pwVerifyExport,
} from "../lib/pwClient";
import { matchesDevice, sameSize, saveDefaultDevices } from "../lib/responsive";
import { autoFlowLayout, detectFlowEdgesAsync, flowPositions, mergeFlowEdges } from "../lib/routes";
import {
  markBelongsToSurface,
  mergeSurfaceDiagnostics,
  resolveSurfaceSnapshot,
  resolveVariantViewport,
  responsiveSurfaceKey,
  type CanvasSurface,
} from "../lib/surface";
import { captureWorkspaceCover } from "../lib/workspaces";
import { editDraftGeometry } from "./derived";
import { resolveSurfaceCaptureParams, tagSurfaceDiagnostics } from "./diagnosticsSlice";
import type { BoardActionsSlice, BoardStoreState } from "./types";
import type { SliceGet, SliceSet } from "./uiSlice";

function belongsToAnchoredSurface(
  s: BoardStoreState,
  target: Mark,
  surface: CanvasSurface | null,
  canvasSurface?: "canvas",
) {
  return canvasSurface === "canvas"
    ? target.surface === "canvas"
    : surface
      ? markBelongsToSurface(target, surface, s.activeResponsiveDevices, s.config.viewport)
      : target.surface !== "canvas" && target.variant === null;
}

function mapToAnchoredSpace(
  s: BoardStoreState,
  target: Mark,
  pt: Point,
  surface: CanvasSurface | null,
  canvasSurface?: "canvas",
) {
  if (canvasSurface === "canvas") return pt;
  const size = surface
    ? surface.viewport
    : { width: window.innerWidth, height: window.innerHeight };
  const shown = surface ? (s.viewsBySurface[surface.surfaceKey] ?? emptyView) : pageView(window);
  return toMarkSpace(target, pt, shown, size);
}

export function createBoardActionsSlice(set: SliceSet, get: SliceGet): BoardActionsSlice {
  function refreshMovedTarget(mark: Mark, newStart: Point, forModal: boolean) {
    if (mark.variant === null || mark.surface === "canvas") return;
    const s = get();
    const variant = s.rawBoard.variants.find((v) => v.id === mark.variant);
    if (!variant) return;
    const vp = mark.viewport ?? resolveVariantViewport(variant, s.config.viewport);
    const px = { x: newStart.x * vp.width, y: newStart.y * vp.height };
    const applyResolved = (resolved: Measure | null) => {
      const nextTarget = resolved ?? undefined;
      if (forModal) {
        set((cur) =>
          cur.modal?.type === "mark" &&
          cur.modal.mark.id === mark.id &&
          cur.modal.mark.start.x === newStart.x &&
          cur.modal.mark.start.y === newStart.y
            ? { modal: { ...cur.modal, mark: { ...cur.modal.mark, target: nextTarget } } }
            : {},
        );
      } else {
        const latestState = get();
        const latest = latestState.rawBoard.marks.find((m) => m.id === mark.id);
        if (latest && latest.start.x === newStart.x && latest.start.y === newStart.y) {
          latestState.dispatch({
            type: "updateMark",
            id: mark.id,
            patch: { target: nextTarget ?? null },
          });
          latestState.patchLastRedoOp((redoOp) =>
            redoOp.type === "moveMarkPart" &&
            redoOp.id === mark.id &&
            redoOp.start.x === newStart.x &&
            redoOp.start.y === newStart.y
              ? nextTarget
                ? { ...redoOp, clearTarget: false, target: nextTarget }
                : { ...redoOp, clearTarget: true, target: undefined }
              : null,
          );
        }
      }
    };
    const snap = resolveSurfaceSnapshot(variant, vp, mark.deviceId);
    if (snap && sameSize(snap, vp)) {
      void inspectSnapshotAt(snap, px)
        .then(applyResolved)
        .catch(() => {});
      return;
    }
    const { frames, responsiveFrames } = s.refs;
    const responsiveFrame = mark.deviceId
      ? (frames.get(responsiveSurfaceKey(mark.variant, mark.deviceId)) ??
        responsiveFrames.get(mark.deviceId))
      : undefined;
    const normalViewport = resolveVariantViewport(variant, s.config.viewport);
    const normalFrame = sameSize(normalViewport, vp) ? frames.get(mark.variant) : undefined;
    const frame = responsiveFrame ?? normalFrame;
    if (!frame) return;
    void inspectAt(frame, px)
      .then(applyResolved)
      .catch(() => {});
  }

  return {
    setViewport: (width, height) => {
      const s = get();
      s.dispatch(
        { type: "setViewport", previewWidth: width, previewHeight: height },
        {
          type: "setViewport",
          previewWidth: s.rawBoard.previewWidth,
          previewHeight: s.rawBoard.previewHeight,
        },
      );
      s.refs.measureToken++;
      set({ displayScale: null, measure: null });
    },

    toggleResponsiveDevice: (id) => {
      const s = get();
      set({ savedDefaultMsg: false });
      const currentIds = s.activeResponsiveDevices.map((d) => d.id);
      const exists = currentIds.includes(id);
      if (exists && currentIds.length <= 1) return;
      const nextSet = new Set(exists ? currentIds.filter((x) => x !== id) : [...currentIds, id]);
      const nextIds = s.catalogDevices.filter((d) => nextSet.has(d.id)).map((d) => d.id);
      s.dispatch(
        { type: "setResponsiveDevices", responsiveDevices: nextIds },
        { type: "setResponsiveDevices", responsiveDevices: s.rawBoard.responsiveDevices },
      );
    },

    saveAsDefaultDevices: () => {
      const s = get();
      saveDefaultDevices(s.activeResponsiveIds);
      s.dispatch(
        { type: "setResponsiveDevices", responsiveDevices: undefined },
        { type: "setResponsiveDevices", responsiveDevices: s.rawBoard.responsiveDevices },
      );
      set((cur) => ({ defaultDeviceTick: cur.defaultDeviceTick + 1, savedDefaultMsg: true }));
    },

    resetBoardDevices: () => {
      const s = get();
      set({ savedDefaultMsg: false });
      s.dispatch(
        { type: "setResponsiveDevices", responsiveDevices: undefined },
        { type: "setResponsiveDevices", responsiveDevices: s.rawBoard.responsiveDevices },
      );
    },

    prefer: (id) => {
      const s = get();
      const next = s.rawBoard.preferred === id ? null : id;
      s.dispatch(
        { type: "setPreferred", preferred: next },
        { type: "setPreferred", preferred: s.rawBoard.preferred },
      );
    },

    updateVariant: (v: Variant) => {
      const s = get();
      const opened = s.modal?.type === "variant" ? s.modal.variant : null;
      const prev = s.rawBoard.variants.find((item) => item.id === v.id);
      if (opened) {
        if (!prev) {
          s.notify("編集対象の候補はすでに削除されています。");
          set({ modal: null });
          return;
        }
        const urlEdited = v.url !== opened.url;
        if (!urlEdited) {
          const patch: { name?: string; colorScheme?: Variant["colorScheme"] | null } = {};
          const inverse: { name?: string; colorScheme?: Variant["colorScheme"] | null } = {};
          if (v.name !== opened.name) {
            patch.name = v.name;
            inverse.name = prev.name;
          }
          if (v.colorScheme !== opened.colorScheme) {
            patch.colorScheme = v.colorScheme ?? null;
            inverse.colorScheme = prev.colorScheme ?? null;
          }
          if (Object.keys(patch).length) {
            s.dispatch(
              { type: "patchVariant", id: v.id, patch },
              { type: "patchVariant", id: v.id, patch: inverse },
            );
          }
          s.activate(v.id);
          set({ modal: null });
          return;
        }
        const removedMarks =
          prev.url !== v.url ? s.rawBoard.marks.filter((m) => m.variant === v.id) : undefined;
        s.dispatch(
          { type: "upsertVariant", variant: v, updateOnly: true },
          { type: "upsertVariant", variant: prev, updateOnly: true, restoreMarks: removedMarks },
        );
        if (prev.url !== v.url) {
          s.refs.measureToken++;
          set((cur) => ({ measure: cur.measure?.id === v.id ? null : cur.measure }));
          s.setVariantDiagnostics(v.id, null);
        }
        s.activate(v.id);
        set({ modal: null });
        return;
      }
      const removedMarks =
        prev && prev.url !== v.url ? s.rawBoard.marks.filter((m) => m.variant === v.id) : undefined;
      s.dispatch(
        { type: "upsertVariant", variant: v },
        prev
          ? { type: "upsertVariant", variant: prev, updateOnly: true, restoreMarks: removedMarks }
          : { type: "removeVariant", id: v.id },
      );
      s.activate(v.id);
      set({ modal: null });
    },

    removeVariant: (id: string) => {
      const s = get();
      const removedIndex = s.rawBoard.variants.findIndex((item) => item.id === id);
      const removed = removedIndex >= 0 ? s.rawBoard.variants[removedIndex] : undefined;
      const removedMarks = s.rawBoard.marks.filter((m) => m.variant === id);
      const wasPreferred = s.rawBoard.preferred === id;
      s.dispatch(
        { type: "removeVariant", id },
        removed
          ? {
              type: "upsertVariant",
              variant: removed,
              insertIndex: removedIndex,
              restorePreferred: wasPreferred,
              restoreMarks: removedMarks,
            }
          : undefined,
      );
      set({ modal: null });
    },

    addManyVariants: (items, openCanvas) => {
      if (!items.length) return;
      const s = get();
      const prevPositions = s.rawBoard.canvasPositions ?? null;
      const nextVariants = [...s.rawBoard.variants, ...items];
      const positions =
        s.rawBoard.variants.length === 1 && !s.rawBoard.canvasPositions
          ? autoFlowLayout(
              nextVariants,
              items.map((item) => ({
                id: s.rawBoard.variants[0].id + "->" + item.id,
                from: s.rawBoard.variants[0].id,
                to: item.id,
                label: "",
              })),
              s.config.viewport,
            )
          : flowPositions(nextVariants, s.config.viewport, s.rawBoard.canvasPositions);
      s.dispatch(
        { type: "addVariants", variants: items, canvasPositions: positions },
        {
          type: "removeVariants",
          ids: items.map((item) => item.id),
          canvasPositions: prevPositions,
        },
      );
      s.activate(items[0].id);
      set((cur) => ({
        flowScanTick: cur.flowScanTick + 1,
        ...(openCanvas ? { responsiveCanvas: false, hand: false, view: "canvas" as const } : {}),
        modal: null,
      }));
    },

    autoArrangeCanvas: () => {
      const s = get();
      if (s.arranging) return;
      const startEpoch = s.getLayoutEpoch();
      set({ arranging: true });
      void detectFlowEdgesAsync(s.rawBoard.variants, s.refs.frames)
        .then((discovered) => {
          const edges = mergeFlowEdges(s.rawBoard.variants, s.baseConfig.edges, discovered);
          set({ flowEdges: edges });
          const cur = get();
          if (cur.getLayoutEpoch() !== startEpoch) return;
          const latest = cur.rawBoard;
          const prevPositions = latest.canvasPositions ?? null;
          const effectiveWidth = latest.previewWidth ?? cur.config.viewport.width;
          const effectiveHeight =
            latest.previewHeight ?? proportionalHeight(effectiveWidth, cur.baseConfig.viewport);
          const nextPositions = autoFlowLayout(latest.variants, edges, {
            width: effectiveWidth,
            height: effectiveHeight,
          });
          cur.dispatch(
            { type: "setCanvasPositions", positions: nextPositions },
            { type: "setCanvasPositions", positions: prevPositions },
          );
          cur.notify(
            edges.length ? "遷移構造に合わせて自動整列しました" : "グリッド状に自動整列しました",
            true,
          );
        })
        .finally(() => set({ arranging: false }));
    },

    resetCanvasPositions: () => {
      const s = get();
      const prevPositions = s.rawBoard.canvasPositions ?? null;
      if (!prevPositions) return;
      s.dispatch(
        { type: "setCanvasPositions", positions: null },
        { type: "setCanvasPositions", positions: prevPositions },
      );
      s.notify("初期配置に戻しました", true);
    },

    placeCanvasCard: (id, at) => {
      const s = get();
      const live = s.rawBoard;
      const prevPos = live.canvasPositions?.[id] ?? null;
      const basePositions =
        live.canvasPositions ??
        s.initialPositions ??
        (s.flowLayout
          ? s.baseConfig.edges?.length
            ? autoFlowLayout(
                live.variants,
                mergeFlowEdges(live.variants, s.baseConfig.edges, []),
                s.config.viewport,
              )
            : flowPositions(live.variants, s.config.viewport)
          : {});
      s.dispatch(
        { type: "setCanvasPosition", id, at, basePositions },
        { type: "setCanvasPosition", id, at: prevPos },
      );
    },

    handleFrameReady: (variantId, variantUrl, index, el) => {
      const s = get();
      set((cur) => ({ flowScanTick: cur.flowScanTick + 1 }));
      let recommended = 0;
      try {
        recommended = Number(
          el.contentDocument
            ?.querySelector('meta[name="scope:viewport-width"]')
            ?.getAttribute("content"),
        );
      } catch {
        /* A cross-origin target uses the configured width. */
      }
      if (!Number.isInteger(recommended) || recommended < 240 || recommended > 8192)
        recommended = 0;
      set((cur) =>
        cur.recommendations[variantId]?.width === recommended &&
        cur.recommendations[variantId]?.url === variantUrl
          ? {}
          : {
              recommendations: {
                ...cur.recommendations,
                [variantId]: { url: variantUrl, width: recommended },
              },
            },
      );
      if (s.customId && index === 0) {
        void captureWorkspaceCover(s.customId, el, get().config.viewport).catch(() => {});
      }
    },

    deleteMark: (id) => {
      const s = get();
      const index = s.rawBoard.marks.findIndex((m) => m.id === id);
      const existing = index >= 0 ? s.rawBoard.marks[index] : undefined;
      if (existing) {
        s.dispatch({ type: "deleteMark", id }, { type: "restoreMark", mark: existing, index });
      }
      set((cur) => ({ markId: cur.markId === id ? null : cur.markId }));
    },

    createMark: (surface, kind: Kind, a, b, canvasSurface) => {
      const s = get();
      const anchoredMark = s.modal?.type === "mark" ? s.modal.mark : null;
      const adding = s.modal?.type === "mark" ? (s.modal.adding ?? null) : null;

      if (adding && anchoredMark) {
        const shape = shapeKinds.find((k) => k === kind);
        if (!shape || !belongsToAnchoredSurface(s, anchoredMark, surface, canvasSurface)) return;
        const start = mapToAnchoredSpace(s, anchoredMark, a, surface, canvasSurface);
        const end = mapToAnchoredSpace(s, anchoredMark, b, surface, canvasSurface);
        set((cur) =>
          cur.modal?.type === "mark" && cur.modal.mark.id === anchoredMark.id
            ? {
                modal: editDraftGeometry(cur.modal, {
                  ...cur.modal.mark,
                  extra: [
                    ...(cur.modal.mark.extra ?? []),
                    { id: crypto.randomUUID(), kind: shape, start, end },
                  ],
                }),
              }
            : {},
        );
        return;
      }

      if (surface) {
        s.activate(surface.variantId);
        if (surface.deviceId) s.setActiveDevice(surface.deviceId);
      }
      set({ tool: "select", markId: null });
      const latest = get();
      const mark: Mark = {
        id: crypto.randomUUID(),
        num: nextMarkNumber(latest.board.marks),
        variant: surface ? surface.variantId : null,
        viewport: surface ? surface.viewport : undefined,
        deviceId: surface?.deviceId,
        surface: canvasSurface,
        kind,
        start: a,
        end: b,
        color: latest.color,
        body: "",
        view:
          canvasSurface === "canvas"
            ? undefined
            : !surface
              ? pageView(window)
              : (latest.viewsBySurface[surface.surfaceKey] ?? {
                  ...emptyView,
                  href: new URL(surface.variant.url, location.href).href,
                }),
      };
      if (isOuterMark(mark)) {
        mark.viewport = { width: window.innerWidth, height: window.innerHeight };
        mark.target =
          measureElement(window, { x: a.x * mark.viewport.width, y: a.y * mark.viewport.height }) ??
          undefined;
      }
      latest.openMarkModal(mark, false);
      if (!surface) return;
      if (surface.snapshot) {
        void inspectSnapshotAt(surface.snapshot, {
          x: a.x * surface.snapshot.width,
          y: a.y * surface.snapshot.height,
        })
          .then((target) =>
            set((cur) =>
              cur.modal?.type === "mark" && cur.modal.mark.id === mark.id
                ? {
                    modal: {
                      ...cur.modal,
                      mark: { ...cur.modal.mark, target: target ?? undefined },
                    },
                  }
                : {},
            ),
          )
          .catch(() => {});
        return;
      }
      const frame = latest.refs.frames.get(surface.surfaceKey);
      if (!frame) return;
      // Reading DOM context is optional. Annotation works while a bridge is absent.
      void Promise.allSettled([
        inspectAt(frame, { x: a.x * surface.viewport.width, y: a.y * surface.viewport.height }),
        readView(frame),
      ]).then(([target, view]) =>
        set((cur) =>
          cur.modal?.type === "mark" && cur.modal.mark.id === mark.id
            ? {
                modal: {
                  ...cur.modal,
                  mark: {
                    ...cur.modal.mark,
                    target: target.status === "fulfilled" ? (target.value ?? undefined) : undefined,
                    view: view.status === "fulfilled" ? view.value : mark.view,
                  },
                },
              }
            : {},
        ),
      );
    },

    connectMark: (surface, fromPart, tip, toPart, box, boxKind = "rectangle", canvasSurface) => {
      const s = get();
      const anchoredMark = s.modal?.type === "mark" ? s.modal.mark : null;
      if (!anchoredMark || !belongsToAnchoredSurface(s, anchoredMark, surface, canvasSurface))
        return;
      const toSpace = (pt: Point) =>
        mapToAnchoredSpace(s, anchoredMark, pt, surface, canvasSurface);
      set((cur) => {
        if (cur.modal?.type !== "mark" || cur.modal.mark.id !== anchoredMark.id) return {};
        const extra = [...(cur.modal.mark.extra ?? [])];
        let targetPart = toPart;
        if (targetPart === null && box) {
          extra.push({
            id: crypto.randomUUID(),
            kind: boxKind,
            start: toSpace(box.start),
            end: toSpace(box.end),
          });
          targetPart = extra.length;
        }
        if (targetPart === null || targetPart === fromPart) return {};
        const exists = extra.some(
          (item) =>
            isConnectorShape(item) && item.fromPart === fromPart && item.toPart === targetPart,
        );
        if (exists) return {};
        extra.push({
          id: crypto.randomUUID(),
          kind: "arrow",
          start: toSpace(tip),
          end: toSpace(tip),
          fromPart,
          toPart: targetPart,
        });
        return {
          modal: editDraftGeometry(cur.modal, syncMarkConnectors({ ...cur.modal.mark, extra })),
        };
      });
    },

    moveFeedback: (mark, status: WorkStatus, before: string | null = null) => {
      const s = get();
      const latest = s.rawBoard.marks.find((m) => m.id === mark.id) ?? mark;
      if (moveKanbanCard(s.rawBoard, latest.id, status, before) === s.rawBoard) {
        return;
      }
      const prevStatus = statusOf(latest);
      const ordered = orderedFeedback(s.rawBoard);
      const prevCol = ordered.filter((m) => statusOf(m) === prevStatus);
      const prevIdx = prevCol.findIndex((m) => m.id === latest.id);
      const prevBeforeId =
        prevIdx >= 0 && prevIdx + 1 < prevCol.length ? prevCol[prevIdx + 1].id : null;
      const createdResolution = status === "done" && prevStatus !== "done";
      s.dispatch(
        { type: "moveKanban", id: latest.id, status, beforeId: before },
        {
          type: "moveKanban",
          id: latest.id,
          status: prevStatus,
          beforeId: prevBeforeId,
          ...(createdResolution ? { restoreResolution: latest.resolution ?? null } : {}),
        },
      );
    },

    updateGeometry: (
      id,
      start,
      end,
      extra?: Shape[],
      part: number | "all" = "all",
      shapeId?: string,
    ) => {
      const s = get();
      const movedMain = part === "all" || part === 0;
      if (s.modal?.type === "mark" && s.modal.mark.id === id) {
        const baseMark = s.modal.mark;
        set((cur) =>
          cur.modal?.type === "mark" && cur.modal.mark.id === id
            ? {
                modal: editDraftGeometry(
                  cur.modal,
                  syncMarkConnectors({
                    ...cur.modal.mark,
                    ...(part === "all" || part === 0 ? { start, end } : {}),
                    extra:
                      part === "all"
                        ? (extra ?? cur.modal.mark.extra)
                        : part === 0
                          ? cur.modal.mark.extra
                          : cur.modal.mark.extra?.map((item, i) => {
                              if (shapeId && item.id === shapeId) {
                                return extra?.find((e) => e.id === shapeId) ?? extra?.[i] ?? item;
                              }
                              return !shapeId && i === part - 1 && extra?.[i] ? extra[i] : item;
                            }),
                    ...(movedMain ? { target: undefined } : {}),
                  }),
                ),
              }
            : {},
        );
        if (movedMain) refreshMovedTarget(baseMark, start, true);
        return;
      }
      const old = s.rawBoard.marks.find((m) => m.id === id);
      if (!old) return;
      if (typeof part === "number" && part > 0 && shapeId) {
        if (!old.extra?.some((item) => item.id === shapeId)) return;
      }
      const nextStatus = statusOf(old) === "sent" ? "todo" : old.status;
      s.dispatch(
        {
          type: "moveMarkPart",
          id,
          part,
          shapeId,
          start,
          end,
          extra,
          clearTarget: movedMain,
          status: nextStatus,
        },
        {
          type: "moveMarkPart",
          id,
          part,
          shapeId,
          start: old.start,
          end: old.end,
          extra: old.extra,
          target: old.target,
          status: old.status,
        },
      );
      if (movedMain) refreshMovedTarget(old, start, false);
    },

    editMark: (mark) => {
      const s = get();
      if (mark.variant !== null) {
        s.activate(mark.variant);
        const targetVariant = s.board.variants.find((v) => v.id === mark.variant);
        const normalViewport = targetVariant
          ? resolveVariantViewport(targetVariant, s.config.viewport)
          : s.config.viewport;
        const needsResponsiveSwitch =
          !s.isResponsiveCanvas &&
          Boolean(mark.deviceId) &&
          Boolean(mark.viewport) &&
          !sameSize(mark.viewport, normalViewport);
        if (needsResponsiveSwitch) {
          set({ responsiveCanvas: true, hand: false, view: "canvas" });
        }
        if (s.isResponsiveCanvas || needsResponsiveSwitch) {
          const targetDevice =
            (mark.deviceId ? s.catalogDevices.find((d) => d.id === mark.deviceId) : undefined) ??
            s.catalogDevices.find((d) => matchesDevice(mark, d, s.config.viewport));
          if (targetDevice) {
            set({ activeDevice: targetDevice.id });
            if (!get().activeResponsiveIds.includes(targetDevice.id)) {
              get().toggleResponsiveDevice(targetDevice.id);
            }
          }
        }
      }
      if (mark.surface === "canvas") {
        set({ hand: false, view: "canvas", annotate: true, tab: "notes" });
      }
      set({ markId: mark.id });
      get().openMarkModal(mark, true);
    },

    saveMarkModal: (m) => {
      const s = get();
      if (s.modal?.type !== "mark") return;
      const old = s.rawBoard.marks.find((note) => note.id === m.id);
      if (old) {
        const result = buildMarkPatch(m, old, s.modal.openedMark ?? old);
        if (result) {
          s.dispatch(
            { type: "updateMark", id: m.id, patch: result.patch },
            { type: "updateMark", id: m.id, patch: result.inverse },
          );
        }
      } else if (
        !s.modal.existing &&
        (m.variant === null || s.rawBoard.variants.some((v) => v.id === m.variant))
      ) {
        s.dispatch({ type: "addMark", mark: m }, { type: "deleteMark", id: m.id });
      }
      const nextFeedbackView =
        !s.modal.existing && !inFeedbackView(m, s.feedbackView) ? "open" : s.feedbackView;
      set({
        feedbackView: nextFeedbackView,
        markId: m.id,
        tab: "notes",
        modal: null,
      });
    },

    saveResolutionModal: (body) => {
      const s = get();
      const modal = s.modal;
      if (modal?.type !== "resolution") return;
      const at = new Date().toISOString();
      const old = s.rawBoard.marks.find((m) => m.id === modal.mark.id);
      s.dispatch(
        {
          type: "updateMark",
          id: modal.mark.id,
          patch: { status: "done", resolution: { body, at } },
        },
        old
          ? {
              type: "updateMark",
              id: old.id,
              patch: { status: old.status, resolution: old.resolution },
            }
          : undefined,
      );
      set({ modal: modal.fromKanban ? { type: "kanban" } : null });
    },

    markExportSent: (ids, exportId, fingerprints, sourceStatuses, exportSeq) => {
      const s = get();
      const op: BoardOp = {
        type: "setMarksSent",
        ids,
        exportId,
        exportSeq,
        fingerprints,
        sourceStatuses,
      };
      if (applyBoardOp(s.rawBoard, op) !== s.rawBoard) {
        s.dispatch(op);
      }
    },

    snapshotVariant: async (surface) => {
      const s = get();
      if (s.snapshottingId) return;
      set({ snapshottingId: surface.surfaceKey });
      const v = surface.variant;
      try {
        const { resolved, savedSteps, colorScheme, scroll, viewport } = resolveSurfaceCaptureParams(
          surface,
          get().viewsBySurface,
          true,
        );
        const res = await pwCreateSnapshot({
          url: resolved,
          viewport,
          scroll,
          colorScheme,
          steps: savedSteps,
        });
        if (res.stepErrors?.length) {
          if (res.meta?.id) void pwDeleteSnapshot(res.meta.id);
          get().notify(
            `撮影前操作の再現に失敗したため前の静止画を保持しました（${res.stepErrors[0].message}）`,
          );
          return;
        }
        const cur = get();
        const prev = cur.rawBoard.variants.find((item) => item.id === v.id);
        if (!prev) {
          if (res.meta?.id) void pwDeleteSnapshot(res.meta.id);
          return;
        }
        cur.refs.measureToken++;
        set((st) => ({
          measure:
            st.measure?.id === v.id && (st.measure.deviceId ?? undefined) === surface.deviceId
              ? null
              : st.measure,
        }));
        const nextVariant: Variant = surface.deviceId
          ? {
              ...prev,
              colorScheme,
              deviceSnapshots: {
                ...prev.deviceSnapshots,
                [surface.deviceId]: res.meta,
              },
            }
          : {
              ...prev,
              colorScheme,
              snapshot: res.meta,
            };
        cur.dispatch(
          { type: "upsertVariant", updateOnly: true, variant: nextVariant },
          { type: "upsertVariant", updateOnly: true, variant: prev },
        );
        const snapView: PageView = {
          href: res.meta.url || resolved,
          scroll: res.meta.scroll ?? { x: 0, y: 0 },
        };
        const tagged = tagSurfaceDiagnostics(
          res.diagnostics,
          surface,
          { width: res.meta.width, height: res.meta.height },
          snapView,
        );
        const after = get();
        after.setVariantDiagnostics(
          v.id,
          mergeSurfaceDiagnostics(after.diagnosticsByVariant[v.id] ?? [], tagged, surface.deviceId),
        );
        after.notify(
          `静止画＋DOM マップを更新しました${res.diagnostics.length ? `（診断 ${res.diagnostics.length} 件）` : ""}`,
        );
      } catch (e) {
        get().notify(e instanceof Error ? e.message : "スナップショット撮影に失敗しました");
      } finally {
        set({ snapshottingId: null });
      }
    },

    revertVariantToLive: (surface) => {
      if (!surface.snapshot) return;
      const s = get();
      const prev = s.rawBoard.variants.find((item) => item.id === surface.variantId);
      if (!prev) return;
      s.refs.measureToken++;
      set((cur) => ({
        measure:
          cur.measure?.id === surface.variantId &&
          (cur.measure.deviceId ?? undefined) === surface.deviceId
            ? null
            : cur.measure,
      }));
      const next: Variant = { ...prev };
      if (surface.deviceId) {
        if (prev.deviceSnapshots?.[surface.deviceId]) {
          const nextDevices = { ...prev.deviceSnapshots };
          delete nextDevices[surface.deviceId];
          next.deviceSnapshots = Object.keys(nextDevices).length ? nextDevices : undefined;
        }
        if (prev.snapshot && sameSize(prev.snapshot, surface.viewport)) {
          delete next.snapshot;
        }
      } else {
        delete next.snapshot;
      }
      s.dispatch(
        { type: "upsertVariant", updateOnly: true, variant: next },
        { type: "upsertVariant", updateOnly: true, variant: prev },
      );
      s.notify("ライブ表示に戻しました");
    },

    verifyMark: async (m) => {
      const s = get();
      const exportId = m.lastExportId ?? m.verification?.exportId;
      if (!exportId || s.verifyingId) return;
      set({ verifyingId: m.id });
      try {
        const report = await pwVerifyExport({ exportId, markIds: [m.id] });
        const matched = report.marks.find((item) => item.markId === m.id);
        const cur = get();
        const latest = cur.rawBoard.marks.find((mark) => mark.id === m.id);
        if (!latest || (latest.lastExportId ?? latest.verification?.exportId) !== exportId) return;
        if (latest.verification?.exportId === exportId && latest.verification.rev > report.rev) {
          return;
        }
        if (matched) {
          cur.applyVerificationReport(report);
          cur.notify(`After 検証完了 (rev #${report.rev} · ${verificationDiffLabel(matched)})`);
        } else {
          cur.notify("この注釈の検証対象画面を特定できませんでした。");
        }
      } catch (e) {
        get().notify(e instanceof Error ? e.message : "After 検証に失敗しました");
      } finally {
        set({ verifyingId: null });
      }
    },
  };
}
