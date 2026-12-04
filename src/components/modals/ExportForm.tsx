import { useViewState } from "../common/viewSession";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  Camera,
  ClipboardCopy,
  Clock,
  LoaderCircle,
  Send,
  Sparkles,
  Stethoscope,
  Terminal,
  Zap,
} from "lucide-react";
import { Dialog } from "./Dialog";
import { ExportAgentBar, ExportCopyActions } from "./ExportAgentBar";
import {
  isOuterMark,
  letter,
  markContentFingerprint,
  statusLabels,
  statusOf,
} from "../../lib/model";
import type { Board, Config, DiagnosticItem, PageView, WorkStatus } from "../../lib/model";
import {
  buildExportRecipes,
  deviceOverrideKey,
  makeDiagnosticsPrompt,
  makeImage,
  makePrompt,
  makeResponsiveImage,
  makeResponsivePrompt,
  mergeExportDiagnostics,
  variantOverrideKey,
  type AgentCropAsset,
  type AgentImageAsset,
} from "../../lib/export";
import { matchesDevice, type ResponsiveDevice } from "../../lib/responsive";
import {
  AGENT_KIND_META,
  blobToBase64,
  isActiveJob,
  resolveBindingForContext,
  routingKeyForBindingClient,
  sendAgentExport,
  type ConnectedAgent,
  type DispatchJob,
  type RegisteredBinding,
  type UpsertBindingInput,
} from "../../lib/agentBridge";
import { pwCapture } from "../../lib/pwClient";
import { captureFramesFromTab } from "../../lib/tabCapture";

/**
 * Preview lifecycle of the generated comparison image and its extracted page metadata.
 *
 * State transitions:
 * - `loading` -> `ready`   via `PREVIEW_READY`
 * - `loading` -> `error`   via `PREVIEW_ERROR`
 * - `ready`   -> `loading` via `PREVIEW_START` (triggered by scope/filter/override/attempt changes)
 * - `ready`   -> `error`   via `PREVIEW_ERROR` (if a retake capture fails)
 * - `error`   -> `loading` via `PREVIEW_START` or `ACTIVITY_START` (tab / Playwright capture)
 */
type PreviewState =
  | { status: "loading" }
  | {
      status: "ready";
      blob: Blob;
      url: string;
      agentImages: AgentImageAsset[];
      crops: AgentCropAsset[];
      views: Record<string, PageView>;
      outerView: PageView | undefined;
      fallbackSurfaces: string[];
    }
  | { status: "error"; message: string };

/**
 * Mutually exclusive async operation phase.
 * Prevents overlapping captures or concurrent agent exports.
 *
 * State transitions:
 * - `idle` -> `capturingTab` | `capturingPlaywright` | `sendingAgent` via `ACTIVITY_START`
 * - active -> `idle` via `ACTIVITY_DONE`
 */
type ActivityPhase = "idle" | "capturingTab" | "capturingPlaywright" | "sendingAgent";

type ExportState = {
  preview: PreviewState;
  activity: ActivityPhase;
  msg: string;
  pwDiagnostics: DiagnosticItem[];
  includeDiagnostics: boolean;
  tabOverrides: Map<string, string> | undefined;
  manualOpen: boolean;
  attempt: number;
};

type ExportAction =
  | { type: "PREVIEW_START" }
  | {
      type: "PREVIEW_READY";
      blob: Blob;
      url: string;
      agentImages: AgentImageAsset[];
      crops: AgentCropAsset[];
      views: Record<string, PageView>;
      outerView: PageView | undefined;
      fallbackSurfaces: string[];
      diagnostics?: DiagnosticItem[];
    }
  | { type: "PREVIEW_ERROR"; message: string }
  | { type: "RETRY_PREVIEW" }
  | { type: "ACTIVITY_START"; activity: Exclude<ActivityPhase, "idle"> }
  | { type: "ACTIVITY_DONE" }
  | { type: "SET_TAB_OVERRIDES"; overrides: Map<string, string> | undefined }
  | { type: "SET_PW_DIAGNOSTICS"; diagnostics: DiagnosticItem[] }
  | { type: "SET_INCLUDE_DIAGNOSTICS"; include: boolean }
  | { type: "SET_MANUAL_OPEN"; open: boolean }
  | { type: "SET_MSG"; msg: string };

const EMPTY_AGENT_IMAGES: AgentImageAsset[] = [];
const EMPTY_CROPS: AgentCropAsset[] = [];
const EMPTY_VIEWS: Record<string, PageView> = {};
const EMPTY_STRINGS: string[] = [];

const initialExportState: ExportState = {
  preview: { status: "loading" },
  activity: "idle",
  msg: "",
  pwDiagnostics: [],
  includeDiagnostics: true,
  tabOverrides: undefined,
  manualOpen: false,
  attempt: 0,
};

function exportReducer(state: ExportState, action: ExportAction): ExportState {
  switch (action.type) {
    case "PREVIEW_START":
      if (state.preview.status === "loading" && state.msg === "") return state;
      return {
        ...state,
        preview: { status: "loading" },
        msg: "",
      };
    case "PREVIEW_READY":
      return {
        ...state,
        preview: {
          status: "ready",
          blob: action.blob,
          url: action.url,
          agentImages: action.agentImages,
          crops: action.crops,
          views: action.views,
          outerView: action.outerView,
          fallbackSurfaces: action.fallbackSurfaces,
        },
        pwDiagnostics: action.diagnostics?.length
          ? [...state.pwDiagnostics, ...action.diagnostics]
          : state.pwDiagnostics,
      };
    case "PREVIEW_ERROR":
      return {
        ...state,
        preview: { status: "error", message: action.message },
      };
    case "RETRY_PREVIEW":
      return {
        ...state,
        tabOverrides: undefined,
        attempt: state.attempt + 1,
      };
    case "ACTIVITY_START": {
      if (state.activity !== "idle") return state;
      const isCapture =
        action.activity === "capturingTab" || action.activity === "capturingPlaywright";
      return {
        ...state,
        activity: action.activity,
        msg: "",
        // Clear a prior error to show the loading spinner during capture; keep a ready preview visible during retake.
        preview:
          isCapture && state.preview.status === "error" ? { status: "loading" } : state.preview,
      };
    }
    case "ACTIVITY_DONE":
      return state.activity === "idle" ? state : { ...state, activity: "idle" };
    case "SET_TAB_OVERRIDES":
      return {
        ...state,
        tabOverrides: action.overrides,
      };
    case "SET_PW_DIAGNOSTICS":
      if (state.pwDiagnostics.length === 0 && action.diagnostics.length === 0) return state;
      return {
        ...state,
        pwDiagnostics: action.diagnostics,
      };
    case "SET_INCLUDE_DIAGNOSTICS":
      return state.includeDiagnostics === action.include
        ? state
        : { ...state, includeDiagnostics: action.include };
    case "SET_MANUAL_OPEN":
      return state.manualOpen === action.open ? state : { ...state, manualOpen: action.open };
    case "SET_MSG":
      return state.msg === action.msg ? state : { ...state, msg: action.msg };
  }
}

export function ExportForm({
  config,
  board: liveBoard,
  active,
  frames,
  responsive = false,
  responsiveList,
  responsiveFrames,
  boardKey = "",
  agents = [],
  bindings = [],
  jobs = [],
  boundAgent = null,
  snapshotDiagnostics = [],
  diagnosticsByVariant,
  diagnosticsOnly,
  onBindAgent,
  onRegisterBinding,
  onOpenAgent,
  onSent,
  onClose,
}: {
  config: Config;
  board: Board;
  active: string;
  frames: Map<string, HTMLIFrameElement>;
  responsive?: boolean;
  responsiveList?: ResponsiveDevice[];
  responsiveFrames?: Map<string, HTMLIFrameElement>;
  boardKey?: string;
  agents?: ConnectedAgent[];
  bindings?: RegisteredBinding[];
  jobs?: DispatchJob[];
  boundAgent?: ConnectedAgent | null;
  snapshotDiagnostics?: DiagnosticItem[];
  diagnosticsByVariant?: Record<string, DiagnosticItem[]>;
  diagnosticsOnly?: { variantId: string; items: DiagnosticItem[] };
  onBindAgent?: (agentId: string | null) => Promise<void>;
  onRegisterBinding?: (input: UpsertBindingInput) => Promise<RegisteredBinding>;
  onOpenAgent?: () => void;
  onSent: (
    ids: string[],
    exportId?: string,
    fingerprints?: Record<string, string>,
    sourceStatuses?: Record<string, WorkStatus>,
    exportSeq?: number,
  ) => void;
  onClose: () => void;
}) {
  // Keep the image and text consistent after their included notes are marked as sent.
  const [snapshot] = useViewState("export.snapshot", liveBoard);
  const [filter, setFilter] = useViewState("export.filter", "todo");
  const isDiagOnly = Boolean(diagnosticsOnly && diagnosticsOnly.items.length > 0);
  const board = useMemo(
    () => ({
      ...snapshot,
      marks: isDiagOnly
        ? []
        : snapshot.marks.filter((m) => filter === "all" || statusOf(m) === filter),
    }),
    [snapshot, filter, isDiagOnly],
  );
  const devices = useMemo(() => responsiveList ?? [], [responsiveList]);
  const canResponsive = !isDiagOnly && responsive && devices.length > 0;
  const [scope, setScope] = useViewState("export.scope", canResponsive ? "responsive" : "all");
  const [state, dispatch] = useReducer(exportReducer, initialExportState);
  const {
    preview,
    activity,
    msg,
    pwDiagnostics,
    includeDiagnostics,
    tabOverrides,
    manualOpen,
    attempt,
  } = state;
  const blob = preview.status === "ready" ? preview.blob : null;
  const url = preview.status === "ready" ? preview.url : "";
  const agentImages = preview.status === "ready" ? preview.agentImages : EMPTY_AGENT_IMAGES;
  const crops = preview.status === "ready" ? preview.crops : EMPTY_CROPS;
  const views = preview.status === "ready" ? preview.views : EMPTY_VIEWS;
  const outerView = preview.status === "ready" ? preview.outerView : undefined;
  const fallbackSurfaces = preview.status === "ready" ? preview.fallbackSurfaces : EMPTY_STRINGS;
  const sending = activity === "sendingAgent";
  const capturing = activity === "capturingTab";
  const pwCapturing = activity === "capturingPlaywright";
  const busy = activity !== "idle";
  const activeScope = isDiagOnly ? "one" : scope === "responsive" && !canResponsive ? "all" : scope;
  const activeTargetId = isDiagOnly ? diagnosticsOnly!.variantId : active;
  const activeVariant = useMemo(
    () => board.variants.find((v) => v.id === activeTargetId) ?? board.variants[0],
    [board, activeTargetId],
  );
  const variants = useMemo(
    () =>
      activeScope === "all"
        ? board.variants
        : activeScope === "outer" || activeScope === "canvas" || activeScope === "responsive"
          ? []
          : board.variants.filter((v) => v.id === activeTargetId),
    [board, activeTargetId, activeScope],
  );
  const pwCaptureTokenRef = useRef(0);
  const scopedSnapshotDiagnostics = useMemo(() => {
    if (isDiagOnly) return diagnosticsOnly!.items;
    if (!diagnosticsByVariant) return snapshotDiagnostics;
    const ids =
      activeScope === "all"
        ? board.variants.map((v) => v.id)
        : activeScope === "one" || activeScope === "responsive"
          ? activeVariant
            ? [activeVariant.id]
            : []
          : [];
    const labelMulti = activeScope === "all" && board.variants.length > 1;
    return ids.flatMap((id) => {
      const idx = board.variants.findIndex((v) => v.id === id);
      const v = idx >= 0 ? board.variants[idx] : undefined;
      const vLabel = v ? `${letter(idx)} · ${v.name}` : undefined;
      return (diagnosticsByVariant[id] ?? []).map((d) =>
        labelMulti && vLabel
          ? {
              ...d,
              variantId: d.variantId ?? id,
              variantLabels: d.variantLabels?.length ? d.variantLabels : [vLabel],
            }
          : d,
      );
    });
  }, [
    isDiagOnly,
    diagnosticsOnly,
    diagnosticsByVariant,
    snapshotDiagnostics,
    activeScope,
    board.variants,
    activeVariant,
  ]);
  const allDiagnostics = useMemo(
    () => mergeExportDiagnostics(scopedSnapshotDiagnostics, pwDiagnostics),
    [scopedSnapshotDiagnostics, pwDiagnostics],
  );
  useEffect(() => {
    pwCaptureTokenRef.current += 1;
    dispatch({ type: "SET_PW_DIAGNOSTICS", diagnostics: [] });
  }, [activeScope, active, devices]);
  const hasOuter = snapshot.marks.some(isOuterMark);
  const hasCanvas = snapshot.marks.some((m) => m.surface === "canvas");
  const includeCanvas = hasCanvas && (activeScope === "all" || activeScope === "canvas");
  const includeOuter = hasOuter && (activeScope === "all" || activeScope === "outer");
  const activeDiagnostics = isDiagOnly || includeDiagnostics ? allDiagnostics : [];
  const activeVariantIndex = activeVariant ? board.variants.indexOf(activeVariant) : 0;
  const prompt =
    isDiagOnly && activeVariant
      ? makeDiagnosticsPrompt(
          config,
          activeVariant,
          letter(activeVariantIndex >= 0 ? activeVariantIndex : 0),
          views[activeVariant.id],
          activeDiagnostics,
        )
      : activeScope === "responsive" && activeVariant
        ? makeResponsivePrompt(config, board, activeVariant, devices, views, activeDiagnostics)
        : makePrompt(
            config,
            board,
            variants,
            views,
            includeOuter,
            outerView,
            includeCanvas,
            activeDiagnostics,
          );
  const includedMarks = useMemo(
    () =>
      activeScope === "responsive" && activeVariant
        ? board.marks.filter(
            (m) =>
              m.variant === activeVariant.id &&
              devices.some((d) => matchesDevice(m, d, config.viewport)),
          )
        : board.marks.filter((m) =>
            m.surface === "canvas"
              ? includeCanvas
              : m.variant === null
                ? includeOuter
                : variants.some((v) => v.id === m.variant),
          ),
    [
      activeScope,
      activeVariant,
      board.marks,
      config.viewport,
      devices,
      includeCanvas,
      includeOuter,
      variants,
    ],
  );
  const includedIds = includedMarks.map((m) => m.id);
  const includedFingerprints = useMemo(
    () => Object.fromEntries(includedMarks.map((m) => [m.id, markContentFingerprint(m)])),
    [includedMarks],
  );
  const includedSourceStatuses = useMemo(
    () => Object.fromEntries(includedMarks.map((m) => [m.id, statusOf(m)])),
    [includedMarks],
  );
  const pending = liveBoard.marks.some(
    (m) =>
      includedIds.includes(m.id) &&
      statusOf(m) === "todo" &&
      includedFingerprints[m.id] === markContentFingerprint(m),
  );
  const effectiveFrames = useMemo(() => {
    const map = new Map(frames);
    if (responsive && activeVariant && responsiveFrames?.size && !map.has(activeVariant.id)) {
      const desktop = devices.find((d) => d.id === "pc") ?? devices[0];
      const fallbackFrame =
        (desktop && responsiveFrames.get(desktop.id)) ?? responsiveFrames.values().next().value;
      if (fallbackFrame) map.set(activeVariant.id, fallbackFrame);
    }
    return map;
  }, [frames, responsive, activeVariant, responsiveFrames, devices]);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    dispatch({ type: "PREVIEW_START" });
    const task =
      activeScope === "responsive" && activeVariant && responsiveFrames
        ? makeResponsiveImage(
            board,
            activeVariant,
            devices,
            responsiveFrames,
            config.viewport,
            tabOverrides,
          ).then((r) => ({
            blob: r.blob,
            views: r.views,
            outerView: undefined,
            agentImages: r.agentImages,
            crops: r.crops,
            diagnostics: r.diagnostics,
            fallbackSurfaces: r.fallbackSurfaces,
          }))
        : makeImage(
            board,
            variants,
            config.viewport,
            effectiveFrames,
            includeOuter,
            includeCanvas,
            tabOverrides,
          );
    task
      .then((result) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(result.blob);
        dispatch({
          type: "PREVIEW_READY",
          blob: result.blob,
          url: objectUrl,
          agentImages: result.agentImages,
          crops: result.crops,
          views: result.views,
          outerView: result.outerView,
          fallbackSurfaces: result.fallbackSurfaces ?? [],
          diagnostics: result.diagnostics,
        });
      })
      .catch((e) => {
        if (!cancelled) {
          dispatch({
            type: "PREVIEW_ERROR",
            message: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    board,
    config,
    devices,
    effectiveFrames,
    responsiveFrames,
    activeScope,
    activeVariant,
    variants,
    attempt,
    includeOuter,
    includeCanvas,
    tabOverrides,
  ]);
  async function captureFromTab() {
    if (busy) return;
    const token = ++pwCaptureTokenRef.current;
    dispatch({ type: "ACTIVITY_START", activity: "capturingTab" });
    try {
      const targetFrames = new Map<string, HTMLIFrameElement>();
      if (activeScope === "responsive" && activeVariant && responsiveFrames) {
        for (const d of devices) {
          const el = responsiveFrames.get(d.id);
          if (el) targetFrames.set(deviceOverrideKey(activeVariant.id, d.id), el);
        }
      } else {
        for (const v of variants) {
          const el = effectiveFrames.get(v.id);
          if (el) targetFrames.set(variantOverrideKey(v.id), el);
        }
      }
      const captured = await captureFramesFromTab(targetFrames);
      if (token !== pwCaptureTokenRef.current) return;
      dispatch({ type: "SET_TAB_OVERRIDES", overrides: captured });
    } catch (e) {
      if (token === pwCaptureTokenRef.current) {
        dispatch({
          type: "PREVIEW_ERROR",
          message: e instanceof Error ? e.message : "画面キャプチャに失敗しました。",
        });
      }
    } finally {
      dispatch({ type: "ACTIVITY_DONE" });
    }
  }
  async function captureWithPlaywright() {
    if (busy) return;
    const token = ++pwCaptureTokenRef.current;
    dispatch({ type: "ACTIVITY_START", activity: "capturingPlaywright" });
    try {
      const nextOverrides = new Map<string, string>();
      const collected: DiagnosticItem[] = [];
      if (activeScope === "responsive" && activeVariant) {
        const resolved = new URL(activeVariant.url, location.href).href;
        for (const d of devices) {
          const v = views[d.id];
          const res = await pwCapture({
            url: v?.href || resolved,
            viewport: d.size,
            scroll: v?.scroll,
            colorScheme: activeVariant.colorScheme,
          });
          if (token !== pwCaptureTokenRef.current) return;
          nextOverrides.set(deviceOverrideKey(activeVariant.id, d.id), res.dataUrl);
          collected.push(...res.diagnostics.map((item) => ({ ...item, deviceId: d.id })));
        }
      } else {
        const labelMulti = activeScope === "all" && variants.length > 1;
        for (const v of variants) {
          const pv = views[v.id];
          const savedSteps = v.snapshot?.steps?.length ? v.snapshot.steps : undefined;
          const resolved = new URL(
            savedSteps ? v.snapshot?.startUrl || v.url : pv?.href || v.url,
            location.href,
          ).href;
          const res = await pwCapture({
            url: resolved,
            viewport: config.viewport,
            scroll: pv?.scroll,
            colorScheme: v.colorScheme,
            steps: savedSteps,
          });
          if (token !== pwCaptureTokenRef.current) return;
          nextOverrides.set(variantOverrideKey(v.id), res.dataUrl);
          const idx = board.variants.findIndex((item) => item.id === v.id);
          const vLabel = idx >= 0 ? `${letter(idx)} · ${v.name}` : v.name;
          collected.push(
            ...res.diagnostics.map((item) => ({
              ...item,
              variantId: v.id,
              ...(labelMulti ? { variantLabels: [vLabel] } : {}),
            })),
          );
        }
      }
      if (token !== pwCaptureTokenRef.current) return;
      dispatch({ type: "SET_PW_DIAGNOSTICS", diagnostics: collected });
      dispatch({ type: "SET_TAB_OVERRIDES", overrides: nextOverrides });
      dispatch({
        type: "SET_MSG",
        msg: `実ブラウザで撮影しました${collected.length ? `（診断 ${collected.length} 件を検出）` : ""}。`,
      });
    } catch (e) {
      if (token === pwCaptureTokenRef.current) {
        dispatch({
          type: "PREVIEW_ERROR",
          message: e instanceof Error ? e.message : "実ブラウザ撮影に失敗しました。",
        });
      }
    } finally {
      dispatch({ type: "ACTIVITY_DONE" });
    }
  }
  async function copy(image: boolean) {
    try {
      if (image && blob)
        await navigator.clipboard.write([
          new ClipboardItem({
            "image/png": blob,
            "text/plain": new Blob([prompt], { type: "text/plain" }),
          }),
        ]);
      else await navigator.clipboard.writeText(prompt);
      onSent(includedIds, undefined, includedFingerprints, includedSourceStatuses);
      dispatch({
        type: "SET_MSG",
        msg: image ? "画像とプロンプトをコピーしました。" : "プロンプトをコピーしました。",
      });
    } catch {
      dispatch({ type: "SET_MANUAL_OPEN", open: true });
      dispatch({
        type: "SET_MSG",
        msg: "クリップボードを利用できません。本文を選択してコピーし、PNG を添付してください。",
      });
    }
  }
  const [manualBindingId, setManualBindingId] = useState<string | null>(null);
  const [lastJobId, setLastJobId] = useState<string | null>(null);
  const targetPageUrls = useMemo(() => {
    const urls: string[] = [];
    const list = variants.length ? variants : activeVariant ? [activeVariant] : [];
    for (const v of list) {
      const href = views[v.id]?.href || v.url;
      if (href && !urls.includes(href)) urls.push(href);
    }
    return urls;
  }, [variants, activeVariant, views]);
  const primaryPageUrl = targetPageUrls[0] || activeVariant?.url || "";
  const primaryPageName = activeVariant?.name || config.project;
  const resolvedBinding = useMemo(
    () => resolveBindingForContext(bindings, boardKey, targetPageUrls),
    [bindings, boardKey, targetPageUrls],
  );
  const selectedBinding = useMemo(() => {
    if (manualBindingId) {
      const manual = bindings.find((b) => b.id === manualBindingId);
      if (manual) return manual;
    }
    return resolvedBinding.binding;
  }, [manualBindingId, bindings, resolvedBinding.binding]);
  const selectedMatchKind: "page" | "board" | "manual" | null = manualBindingId
    ? selectedBinding
      ? "manual"
      : null
    : resolvedBinding.matchKind;
  const activeJobsForBinding = useMemo(() => {
    if (!selectedBinding) return [];
    const rk = routingKeyForBindingClient(selectedBinding);
    return jobs.filter((j) => j.routingKey === rk && isActiveJob(j));
  }, [selectedBinding, jobs]);
  const latestJob = useMemo(() => {
    if (!lastJobId) return null;
    return jobs.find((j) => j.id === lastJobId) ?? null;
  }, [lastJobId, jobs]);

  async function sendViaMcp(dispatchToAgent: boolean) {
    if (busy) return;
    dispatch({ type: "ACTIVITY_START", activity: "sendingAgent" });
    try {
      const imageBase64 = blob ? await blobToBase64(blob) : undefined;
      const recipes = buildExportRecipes({
        activeScope,
        activeVariant,
        devices,
        variants,
        includedMarks,
        views,
        crops,
        configViewport: config.viewport,
        tabOverrides,
      });
      const result = await sendAgentExport({
        boardKey,
        workspaceUrl: location.href,
        project: config.project,
        preferred: board.preferred,
        prompt,
        imageBase64,
        images: agentImages,
        crops,
        marks: includedMarks.map((m) => ({ id: m.id, num: m.num, body: m.body })),
        markDetails: includedMarks,
        recipes,
        diagnostics: activeDiagnostics,
        bindingId: dispatchToAgent ? (selectedBinding?.id ?? null) : null,
        agentId: dispatchToAgent && !selectedBinding ? boundAgent?.id : null,
        idempotencyKey: dispatchToAgent ? crypto.randomUUID() : undefined,
        pageUrls: targetPageUrls,
        dispatch: dispatchToAgent,
      });
      onSent(
        includedIds,
        result.id,
        includedFingerprints,
        includedSourceStatuses,
        result.exportSeq,
      );
      if (result.job?.id) {
        setLastJobId(result.job.id);
      }
      if (dispatchToAgent && (result.dispatched || result.queued)) {
        const label =
          selectedBinding?.label ||
          boundAgent?.label ||
          boundAgent?.name ||
          (selectedBinding ? AGENT_KIND_META[selectedBinding.agentKind].shortName : "Agent");
        const detail = result.queued
          ? `${label} の待機キューに追加しました（ID: ${result.id}）。`
          : result.route === "headless-fallback"
            ? `${label} を自動起動しました（ID: ${result.id}）。進捗と完了はカンバンへ自動反映されます。`
            : `${label} に送信しました（ID: ${result.id}）。自動で動き出します。`;
        dispatch({ type: "SET_MSG", msg: detail });
      } else {
        try {
          await navigator.clipboard.writeText(result.instruction);
          dispatch({
            type: "SET_MSG",
            msg: `MCP 用の指示をコピーしました（ID: ${result.id}）。そのまま Agent チャットに貼り付けて送信してください。`,
          });
        } catch {
          dispatch({
            type: "SET_MSG",
            msg: `MCP 用に保存しました（ID: ${result.id}）。チャットで get_export("${result.id}") を実行するよう伝えてください。`,
          });
        }
      }
    } catch (e) {
      dispatch({
        type: "SET_MSG",
        msg: e instanceof Error ? e.message : "Agent への送信に失敗しました。",
      });
    } finally {
      dispatch({ type: "ACTIVITY_DONE" });
    }
  }
  const canSend = !busy && preview.status !== "loading";
  const canTabCapture =
    activeScope === "responsive" ? Boolean(responsiveFrames?.size) : variants.length > 0;
  const hasSendTarget = Boolean(selectedBinding || boundAgent);
  const agentName = selectedBinding
    ? selectedBinding.label || AGENT_KIND_META[selectedBinding.agentKind].shortName
    : boundAgent
      ? boundAgent.label || boundAgent.name
      : "";
  const isTargetOnline = selectedBinding
    ? selectedBinding.presence === "online"
    : Boolean(boundAgent);
  const isQueueOnly = Boolean(
    selectedBinding && !isTargetOnline && selectedBinding.executionMode === "queue-only",
  );
  const isQueuedBehindActive = activeJobsForBinding.length > 0;
  const sendButtonLabel = sending
    ? "送信中…"
    : isQueuedBehindActive
      ? `${agentName} のキューに追加 (待機 ${activeJobsForBinding.length})`
      : isTargetOnline
        ? `${agentName} に送る`
        : isQueueOnly
          ? `${agentName} の待機キューに追加`
          : `${agentName} で自動実行`;
  return (
    <Dialog title={isDiagOnly ? "診断プロンプト出力" : "プロンプト出力"} wide onClose={onClose}>
      <div className="export-body">
        {isDiagOnly ? (
          <div className="export-diag-only-banner" role="status">
            <Stethoscope size={15} />
            <span>
              選択した自動診断のみ（{activeDiagnostics.length} 件）を出力 —
              手描き注釈・カンバンは変更しません
            </span>
          </div>
        ) : (
          <div className="export-options">
            <label>
              出力する候補
              <select value={activeScope} onChange={(e) => setScope(e.target.value)}>
                {canResponsive && (
                  <option value="responsive">
                    レスポンシブ ({devices.map((d) => d.name).join(" / ")})
                  </option>
                )}
                <option value="all">
                  すべての候補 ({board.variants.length}){hasOuter ? " と外側の Scope" : ""}
                  {hasCanvas ? " と無限キャンバス" : ""}
                </option>
                <option value="one">選択中の候補のみ</option>
                {hasOuter && <option value="outer">外側の Scope のみ</option>}
                {hasCanvas && <option value="canvas">無限キャンバスの配置図のみ</option>}
              </select>
            </label>
            <label>
              含めるフィードバック
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                {Object.entries(statusLabels).map(([s, title]) => (
                  <option key={s} value={s}>
                    {title}のみ
                  </option>
                ))}
                <option value="all">すべての状態</option>
              </select>
            </label>
          </div>
        )}
        {preview.status === "ready" ? (
          <div className="export-preview-wrap">
            <img className="export-preview" src={preview.url} alt="注釈を含む比較画像" />
            {canTabCapture && (
              <div className="export-retake-group">
                <button
                  type="button"
                  className="btn export-retake-btn"
                  disabled={busy}
                  title="実ブラウザで再撮影し、Console / Network / A11y の自動診断も取得する"
                  onClick={() => void captureWithPlaywright()}
                >
                  <Sparkles size={14} />
                  {pwCapturing ? "撮影中…" : "実ブラウザで撮り直す"}
                </button>
                <button
                  type="button"
                  className="btn export-retake-btn"
                  disabled={busy}
                  title="WebGL・地図・操作後の表示をブラウザそのまま撮影し直す"
                  onClick={() => void captureFromTab()}
                >
                  <Camera size={14} />
                  {capturing ? "撮影中…" : "このタブから撮り直す"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="export-loading">
            {preview.status === "error" ? (
              <div className="export-capture-fallback">
                <p role="alert">{preview.message}</p>
                <div className="export-capture-actions">
                  {canTabCapture && (
                    <>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={() => void captureWithPlaywright()}
                      >
                        <Sparkles size={15} />
                        {pwCapturing ? "撮影中…" : "実ブラウザで撮影する"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void captureFromTab()}
                      >
                        <Camera size={15} />
                        {capturing ? "撮影中…" : "このタブから直接スクショを撮る"}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => dispatch({ type: "RETRY_PREVIEW" })}
                  >
                    再試行
                  </button>
                </div>
                <span className="help">
                  別オリジンや WebGL /
                  地図画面も、実ブラウザ撮影または画面キャプチャで撮影できます。
                </span>
              </div>
            ) : (
              <>
                <LoaderCircle className="spin" />
                比較画像を生成中…
              </>
            )}
          </div>
        )}
        {fallbackSurfaces.length > 0 && (
          <p className="export-fallback-notice" role="status">
            別オリジン等のため実ブラウザで自動撮影しました（{fallbackSurfaces.join(" / ")}
            ）。ログイン後や操作中の状態をそのまま写したい場合は「このタブから撮り直す」も使えます。
          </p>
        )}
        {!isDiagOnly && allDiagnostics.length > 0 && (
          <label className="bulk-checkbox">
            <input
              type="checkbox"
              checked={includeDiagnostics}
              onChange={(e) =>
                dispatch({ type: "SET_INCLUDE_DIAGNOSTICS", include: e.target.checked })
              }
            />
            自動診断（Console / Network / A11y: {allDiagnostics.length} 件）をプロンプトに添付する
          </label>
        )}
        <label>
          <span className="with-icon">
            <Terminal size={15} /> Agent へのプロンプト
          </span>
          <textarea readOnly rows={4} value={prompt} />
        </label>
        {hasSendTarget ? (
          <>
            <ExportAgentBar
              boardKey={boardKey}
              project={config.project}
              targetPageUrl={primaryPageUrl}
              targetPageName={primaryPageName}
              agents={agents}
              bindings={bindings}
              selectedBinding={selectedBinding}
              matchKind={selectedMatchKind}
              boundAgent={boundAgent}
              queuedCount={activeJobsForBinding.length}
              latestJob={latestJob}
              onSelectBinding={setManualBindingId}
              onBindAgent={onBindAgent}
              onRegisterBinding={onRegisterBinding}
              onOpenAgent={onOpenAgent}
            />
            <div className="export-actions">
              <button
                className="btn primary"
                disabled={!canSend}
                onClick={() => void sendViaMcp(true)}
              >
                {isQueuedBehindActive || isQueueOnly ? (
                  <Clock size={16} />
                ) : isTargetOnline ? (
                  <Send size={16} />
                ) : (
                  <Zap size={16} />
                )}
                {sendButtonLabel}
              </button>
            </div>
            <p className="help export-handoff-note">
              {isTargetOnline
                ? `接続中の ${agentName} にそのまま送信します。作業が始まるとカンバンも自動で「対応中 → 完了」に更新されます。`
                : isQueueOnly
                  ? `${agentName} の画面が閉じているため待機キューに入ります。起動すると自動で届きます。`
                  : `${agentName} の画面が閉じていても対象フォルダで自動起動して対応します。完了するとカンバンに反映されます。`}
            </p>
            <details
              className="export-manual"
              open={manualOpen}
              onToggle={(e) => dispatch({ type: "SET_MANUAL_OPEN", open: e.currentTarget.open })}
            >
              <summary>直接送信せずに手動で渡す（コピー・MCP 指示・PNG）</summary>
              <div className="export-manual-panel">
                <div className="export-manual-actions">
                  <ExportCopyActions
                    url={url}
                    blob={blob}
                    loading={preview.status === "loading"}
                    primary={false}
                    onCopy={(image) => void copy(image)}
                  />
                  <button
                    className="btn"
                    type="button"
                    disabled={!canSend}
                    onClick={() => void sendViaMcp(false)}
                  >
                    <ClipboardCopy size={15} />
                    MCP 指示をコピー
                  </button>
                  {pending && (
                    <button
                      className="link manual-handoff"
                      type="button"
                      onClick={() => {
                        onSent(includedIds, undefined, includedFingerprints);
                        dispatch({
                          type: "SET_MSG",
                          msg: "含まれる未出力の注釈を出力済みにしました。",
                        });
                      }}
                    >
                      手動でコピーした内容を出力済みにする
                    </button>
                  )}
                </div>
                <p className="export-manual-hint">
                  「MCP 指示をコピー」は画像と注釈を保存して呼び出し文だけをコピーします。MCP
                  設定済みのチャットに貼るとカンバンも自動更新されます。
                </p>
              </div>
            </details>
          </>
        ) : (
          <div className="export-handoff-stack">
            <div className="export-handoff-card is-primary">
              <div className="export-handoff-head">
                <div>
                  <strong>チャットにそのまま貼る</strong>
                  <p className="export-handoff-desc">
                    設定不要です。コピーして開いているチャット（Claude / Codex / Agy
                    など）に貼り付けてください。
                  </p>
                </div>
                {pending && (
                  <button
                    className="link manual-handoff"
                    type="button"
                    onClick={() => {
                      onSent(includedIds, undefined, includedFingerprints);
                      dispatch({
                        type: "SET_MSG",
                        msg: "含まれる未出力の注釈を出力済みにしました。",
                      });
                    }}
                  >
                    手動コピー済みを「出力済み」にする
                  </button>
                )}
              </div>
              <div className="export-actions">
                <ExportCopyActions
                  url={url}
                  blob={blob}
                  loading={preview.status === "loading"}
                  primary={true}
                  onCopy={(image) => void copy(image)}
                />
              </div>
            </div>

            <div className="export-handoff-card">
              <div className="export-handoff-row">
                <div className="export-handoff-copy">
                  <strong>MCP で渡す（進捗も自動反映）</strong>
                  <p className="export-handoff-desc">
                    画像と注釈をローカルに保存し、呼び出し用の一文だけをコピーします。MCP 設定済みの
                    Agent に貼ると拡大確認やカンバン自動更新が使えます。
                  </p>
                </div>
                <div className="export-handoff-row-actions">
                  <button
                    className="btn"
                    type="button"
                    disabled={!canSend}
                    onClick={() => void sendViaMcp(false)}
                  >
                    <ClipboardCopy size={15} />
                    MCP 指示をコピー
                  </button>
                  {onOpenAgent && (
                    <button className="link" type="button" onClick={onOpenAgent}>
                      設定を見る
                    </button>
                  )}
                </div>
              </div>
            </div>

            <ExportAgentBar
              boardKey={boardKey}
              project={config.project}
              targetPageUrl={primaryPageUrl}
              targetPageName={primaryPageName}
              agents={agents}
              bindings={bindings}
              selectedBinding={selectedBinding}
              matchKind={selectedMatchKind}
              boundAgent={boundAgent}
              queuedCount={activeJobsForBinding.length}
              latestJob={latestJob}
              onSelectBinding={setManualBindingId}
              onBindAgent={onBindAgent}
              onRegisterBinding={onRegisterBinding}
              onOpenAgent={onOpenAgent}
            />
          </div>
        )}
        {msg && (
          <p className="feedback-msg" role="status">
            {msg}
          </p>
        )}
      </div>
    </Dialog>
  );
}
