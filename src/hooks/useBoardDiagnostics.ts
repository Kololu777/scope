import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { diagnosticKey, type DiagnosticItem, type Variant } from "../lib/model";
import { loadSnapshotDiagnostics } from "../lib/pwClient";
import { collectVariantSnapshots } from "../lib/surface";

export function defaultDiagnosticKeys(items: DiagnosticItem[]): string[] {
  const errors = items.filter((d) => d.severity === "error");
  return (errors.length ? errors : items).map(diagnosticKey);
}

export type DiagnosticsState = {
  byVariant: Record<string, DiagnosticItem[]>;
  selectedByVariant: Record<string, string[]>;
  hoveredKey: string | null;
};

export type DiagnosticsAction =
  | { type: "LOAD_BATCH"; entries: Array<{ id: string; items: DiagnosticItem[] }> }
  | { type: "SET_VARIANT_ITEMS"; variantId: string; items: DiagnosticItem[] | null }
  | { type: "SELECT_KEYS"; variantId: string; keys: string[] }
  | { type: "TOGGLE_ITEM"; variantId: string; item: DiagnosticItem }
  | { type: "SET_HOVERED"; key: string | null };

const initialDiagnosticsState: DiagnosticsState = {
  byVariant: {},
  selectedByVariant: {},
  hoveredKey: null,
};

export function diagnosticsReducer(
  state: DiagnosticsState,
  action: DiagnosticsAction,
): DiagnosticsState {
  switch (action.type) {
    case "LOAD_BATCH": {
      if (!action.entries.length) return state;
      const byVariant = { ...state.byVariant };
      const selectedByVariant = { ...state.selectedByVariant };
      for (const entry of action.entries) {
        byVariant[entry.id] = entry.items;
        if (!(entry.id in selectedByVariant)) {
          selectedByVariant[entry.id] = defaultDiagnosticKeys(entry.items);
        }
      }
      return { ...state, byVariant, selectedByVariant };
    }
    case "SET_VARIANT_ITEMS": {
      if (action.items === null) {
        if (
          !(action.variantId in state.byVariant) &&
          !(action.variantId in state.selectedByVariant)
        ) {
          return state;
        }
        const byVariant = { ...state.byVariant };
        delete byVariant[action.variantId];
        const selectedByVariant = { ...state.selectedByVariant };
        delete selectedByVariant[action.variantId];
        return { ...state, byVariant, selectedByVariant };
      }
      return {
        ...state,
        byVariant: { ...state.byVariant, [action.variantId]: action.items },
        selectedByVariant: {
          ...state.selectedByVariant,
          [action.variantId]: defaultDiagnosticKeys(action.items),
        },
        hoveredKey: null,
      };
    }
    case "SELECT_KEYS":
      return {
        ...state,
        selectedByVariant: { ...state.selectedByVariant, [action.variantId]: action.keys },
      };
    case "TOGGLE_ITEM": {
      const key = diagnosticKey(action.item);
      const base =
        state.selectedByVariant[action.variantId] ??
        defaultDiagnosticKeys(state.byVariant[action.variantId] ?? []);
      const next = base.includes(key) ? base.filter((x) => x !== key) : [...base, key];
      return {
        ...state,
        selectedByVariant: { ...state.selectedByVariant, [action.variantId]: next },
      };
    }
    case "SET_HOVERED":
      return state.hoveredKey === action.key ? state : { ...state, hoveredKey: action.key };
  }
}

export function useBoardDiagnostics(variants: Variant[]) {
  const [state, dispatch] = useReducer(diagnosticsReducer, initialDiagnosticsState);
  const [snapshottingId, setSnapshottingId] = useState<string | null>(null);
  const [diagnosingId, setDiagnosingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const byVariantRef = useRef(state.byVariant);
  byVariantRef.current = state.byVariant;

  useEffect(() => {
    let cancelled = false;
    const snapVariants = variants.filter((v) =>
      collectVariantSnapshots(v).some((entry) => Boolean(entry.snapshot.diagnosticsUrl)),
    );
    if (!snapVariants.length) return;
    void Promise.all(
      snapVariants.map(async (v) => {
        const snapshots = collectVariantSnapshots(v).filter((e) => e.snapshot.diagnosticsUrl);
        const chunks = await Promise.all(
          snapshots.map(async ({ deviceId, snapshot }) => {
            const loaded = await loadSnapshotDiagnostics(snapshot.diagnosticsUrl).catch(() => []);
            return loaded.map((item) => ({
              ...item,
              variantId: item.variantId ?? v.id,
              deviceId: item.deviceId ?? deviceId,
              viewport: item.viewport ?? { width: snapshot.width, height: snapshot.height },
            }));
          }),
        );
        return { id: v.id, items: chunks.flat() };
      }),
    ).then((entries) => {
      if (cancelled) return;
      dispatch({ type: "LOAD_BATCH", entries });
    });
    return () => {
      cancelled = true;
    };
  }, [variants]);

  const selectedKeysFor = useCallback(
    (variantId: string) => {
      const stored = state.selectedByVariant[variantId];
      return new Set(stored ?? defaultDiagnosticKeys(state.byVariant[variantId] ?? []));
    },
    [state.selectedByVariant, state.byVariant],
  );

  const toggleSelect = useCallback((variantId: string, item: DiagnosticItem) => {
    dispatch({ type: "TOGGLE_ITEM", variantId, item });
  }, []);

  const setSelection = useCallback((variantId: string, keys: string[]) => {
    dispatch({ type: "SELECT_KEYS", variantId, keys });
  }, []);

  const setHovered = useCallback((key: string | null) => {
    dispatch({ type: "SET_HOVERED", key });
  }, []);

  const setVariantDiagnostics = useCallback((variantId: string, items: DiagnosticItem[] | null) => {
    dispatch({ type: "SET_VARIANT_ITEMS", variantId, items });
  }, []);

  return {
    byVariant: state.byVariant,
    byVariantRef,
    selectedByVariant: state.selectedByVariant,
    hoveredKey: state.hoveredKey,
    busy: { snapshottingId, diagnosingId, verifyingId },
    selectedKeysFor,
    toggleSelect,
    setSelection,
    setHovered,
    setVariantDiagnostics,
    setSnapshottingId,
    setDiagnosingId,
    setVerifyingId,
  };
}
