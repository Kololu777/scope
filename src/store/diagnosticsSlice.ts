import { makeDiagnosticsPrompt } from "../lib/export";
import {
  diagnosticKey,
  letter,
  nextMarkNumber,
  type DiagnosticItem,
  type Mark,
  type PageView,
  type Size,
  type Variant,
} from "../lib/model";
import { pwCapture } from "../lib/pwClient";
import {
  mergeSurfaceDiagnostics,
  resolveVariantViewport,
  responsiveSurfaceKey,
  type CanvasSurface,
} from "../lib/surface";
import type { DiagnosticsSlice } from "./types";
import type { SliceGet, SliceSet } from "./uiSlice";

export function defaultDiagnosticKeys(items: DiagnosticItem[]): string[] {
  const errors = items.filter((d) => d.severity === "error");
  return (errors.length ? errors : items).map(diagnosticKey);
}

export function selectedDiagnosticKeysFor(
  diagnosticsByVariant: Record<string, DiagnosticItem[]>,
  selectedDiagByVariant: Record<string, string[]>,
  variantId: string,
): Set<string> {
  const stored = selectedDiagByVariant[variantId];
  return new Set(stored ?? defaultDiagnosticKeys(diagnosticsByVariant[variantId] ?? []));
}

export function resolveSurfaceCaptureParams(
  surface: CanvasSurface,
  viewsBySurface: Record<string, PageView>,
  fallbackToVariantSteps: boolean,
) {
  const v = surface.variant;
  const currentSnap = surface.snapshot;
  const liveView = viewsBySurface[surface.surfaceKey];
  const savedSteps = currentSnap?.steps?.length
    ? currentSnap.steps
    : fallbackToVariantSteps && v.snapshot?.steps?.length
      ? v.snapshot.steps
      : undefined;
  const targetUrl =
    (savedSteps
      ? currentSnap?.startUrl ||
        (fallbackToVariantSteps ? v.snapshot?.startUrl : undefined) ||
        v.url
      : undefined) ||
    liveView?.href ||
    currentSnap?.url ||
    v.url;
  const resolved = new URL(targetUrl, location.href).href;
  const colorScheme = fallbackToVariantSteps
    ? (v.colorScheme ?? currentSnap?.colorScheme ?? v.snapshot?.colorScheme)
    : (v.colorScheme ?? currentSnap?.colorScheme);
  const scroll = liveView?.scroll ?? currentSnap?.scroll;
  return { resolved, savedSteps, colorScheme, scroll, viewport: surface.viewport };
}

export function tagSurfaceDiagnostics(
  diagnostics: DiagnosticItem[],
  surface: CanvasSurface,
  viewport: Size,
  view: PageView,
): DiagnosticItem[] {
  return diagnostics.map((d) => ({
    ...d,
    deviceId: surface.deviceId,
    viewport,
    view,
    variantId: surface.variant.id,
  }));
}

export function createDiagnosticsSlice(set: SliceSet, get: SliceGet): DiagnosticsSlice {
  return {
    diagnosticsByVariant: {},
    selectedDiagByVariant: {},
    hoveredDiagKey: null,
    snapshottingId: null,
    diagnosingId: null,
    verifyingId: null,

    loadDiagnosticsBatch: (entries) => {
      if (!entries.length) return;
      set((s) => {
        const diagnosticsByVariant = { ...s.diagnosticsByVariant };
        const selectedDiagByVariant = { ...s.selectedDiagByVariant };
        for (const entry of entries) {
          diagnosticsByVariant[entry.id] = entry.items;
          if (!(entry.id in selectedDiagByVariant)) {
            selectedDiagByVariant[entry.id] = defaultDiagnosticKeys(entry.items);
          }
        }
        return { diagnosticsByVariant, selectedDiagByVariant };
      });
    },

    setVariantDiagnostics: (variantId, items) => {
      set((s) => {
        if (items === null) {
          if (!(variantId in s.diagnosticsByVariant) && !(variantId in s.selectedDiagByVariant)) {
            return {};
          }
          const diagnosticsByVariant = { ...s.diagnosticsByVariant };
          delete diagnosticsByVariant[variantId];
          const selectedDiagByVariant = { ...s.selectedDiagByVariant };
          delete selectedDiagByVariant[variantId];
          return { diagnosticsByVariant, selectedDiagByVariant };
        }
        return {
          diagnosticsByVariant: { ...s.diagnosticsByVariant, [variantId]: items },
          selectedDiagByVariant: {
            ...s.selectedDiagByVariant,
            [variantId]: defaultDiagnosticKeys(items),
          },
          hoveredDiagKey: null,
        };
      });
    },

    setDiagnosticSelection: (variantId, keys) =>
      set((s) => ({
        selectedDiagByVariant: { ...s.selectedDiagByVariant, [variantId]: keys },
      })),

    toggleDiagnosticSelect: (variantId, item) =>
      set((s) => {
        const key = diagnosticKey(item);
        const base =
          s.selectedDiagByVariant[variantId] ??
          defaultDiagnosticKeys(s.diagnosticsByVariant[variantId] ?? []);
        const next = base.includes(key) ? base.filter((x) => x !== key) : [...base, key];
        return {
          selectedDiagByVariant: { ...s.selectedDiagByVariant, [variantId]: next },
        };
      }),

    setHoveredDiagKey: (key) =>
      set((s) => (s.hoveredDiagKey === key ? {} : { hoveredDiagKey: key })),

    runDiagnostics: async (surface) => {
      const s = get();
      if (s.diagnosingId) return;
      const v = surface.variant;
      s.activate(v.id);
      if (surface.deviceId) s.setActiveDevice(surface.deviceId);
      set({ tab: "diagnostics", inspector: true, diagnosingId: v.id });
      const startUrl = v.url;
      try {
        const { resolved, savedSteps, colorScheme, scroll, viewport } = resolveSurfaceCaptureParams(
          surface,
          get().viewsBySurface,
          false,
        );
        const res = await pwCapture({
          url: resolved,
          viewport,
          scroll,
          colorScheme,
          steps: savedSteps,
        });
        const latest = get();
        const latestVariant = latest.rawBoard.variants.find((item) => item.id === v.id);
        if (!latestVariant || latestVariant.url !== startUrl) return;
        const effectiveView: PageView = {
          href: res.finalUrl || resolved,
          scroll: res.scroll ?? scroll ?? { x: 0, y: 0 },
        };
        const tagged = tagSurfaceDiagnostics(res.diagnostics, surface, viewport, effectiveView);
        const nextItems = mergeSurfaceDiagnostics(
          latest.diagnosticsByVariant[v.id] ?? [],
          tagged,
          surface.deviceId,
        );
        latest.setVariantDiagnostics(v.id, nextItems);
        latest.notify(
          tagged.length
            ? `${surface.name}: ${tagged.length} 件の診断を検出しました`
            : `${surface.name}: Console / Network / A11y の問題は見つかりませんでした`,
        );
      } catch (e) {
        get().notify(e instanceof Error ? e.message : "画面の診断に失敗しました");
      } finally {
        set({ diagnosingId: null });
      }
    },

    annotateDiagnostic: (variantId, d) => {
      const s = get();
      const targetVariant = s.board.variants.find((v) => v.id === variantId) ?? s.current;
      const matchedDevice = d.deviceId
        ? s.catalogDevices.find((dev) => dev.id === d.deviceId)
        : undefined;
      const vp =
        d.viewport ??
        matchedDevice?.size ??
        resolveVariantViewport(targetVariant, s.config.viewport);
      const hasRect = Boolean(d.rect && d.rect.width > 0 && d.rect.height > 0);
      const start = hasRect
        ? { x: Math.max(0, d.rect!.x / vp.width), y: Math.max(0, d.rect!.y / vp.height) }
        : { x: 0.08, y: 0.08 };
      const end = hasRect
        ? {
            x: Math.min(1, (d.rect!.x + d.rect!.width) / vp.width),
            y: Math.min(1, (d.rect!.y + d.rect!.height) / vp.height),
          }
        : start;
      const targetSurfaceKey = d.deviceId
        ? responsiveSurfaceKey(targetVariant.id, d.deviceId)
        : targetVariant.id;
      const mark: Mark = {
        id: crypto.randomUUID(),
        num: nextMarkNumber(s.board.marks),
        variant: targetVariant.id,
        viewport: vp,
        deviceId: d.deviceId,
        kind: hasRect ? "rectangle" : "comment",
        start,
        end,
        color: d.severity === "error" ? "#d64e76" : "#e88b27",
        body: `[${d.severity.toUpperCase()}/${d.kind}] ${d.message}`,
        diagnostics: [d],
        view: d.view ?? s.viewsBySurface[targetSurfaceKey] ?? s.viewsBySurface[targetVariant.id],
      };
      s.activate(targetVariant.id);
      if (d.deviceId) s.setActiveDevice(d.deviceId);
      s.openMarkModal(mark, false);
    },

    copyDiagnosticsPrompt: async (variant: Variant, items: DiagnosticItem[]) => {
      if (!items.length) return;
      const s = get();
      const idx = s.board.variants.indexOf(variant);
      const text = makeDiagnosticsPrompt(
        s.config,
        variant,
        letter(idx >= 0 ? idx : 0),
        s.viewsBySurface[variant.id],
        items,
      );
      try {
        await navigator.clipboard.writeText(text);
        get().notify(`${items.length} 件の診断プロンプトをコピーしました`);
      } catch {
        set({ modal: { type: "export", diagnosticsOnly: { variantId: variant.id, items } } });
      }
    },

    exportDiagnosticsPrompt: (variantId, items) => {
      if (!items.length) return;
      set({ modal: { type: "export", diagnosticsOnly: { variantId, items } } });
    },
  };
}
