import type { Dispatch, RefObject, SetStateAction } from "react";
import { ViewportForm } from "./ViewportPicker";
import { AnchoredMarkEditor } from "./RectangleEditor";
import { Dialog } from "../modals/Dialog";
import { VariantForm } from "../modals/VariantForm";
import { ExportForm } from "../modals/ExportForm";
import { ResolutionForm } from "../modals/ResolutionForm";
import { Kanban } from "../modals/Kanban";
import { AgentDialog } from "../modals/AgentDialog";
import { discoverFramePaths, originOf } from "../../lib/routes";
import type { ResponsiveDevice } from "../../lib/responsive";
import type { ConnectedAgent } from "../../lib/agentBridge";
import type { BoardOp, MarkPatch } from "../../lib/boardOps";
import { downloadRegressionSpec } from "../../lib/testExport";
import {
  inFeedbackView,
  markContentFingerprint,
  names,
  removeMarkShape,
  statusOf,
  type Board,
  type Config,
  type DiagnosticItem,
  type FeedbackView,
  type Mark,
  type Shape,
  type ShapeKind,
  type Tool,
  type Variant,
  type WorkStatus,
} from "../../lib/model";

export type DraftSnapshot = Pick<Mark, "start" | "end" | "extra" | "target" | "body">;

export type Modal =
  | { type: "keys" | "viewport" | "agent" }
  | { type: "export"; diagnosticsOnly?: { variantId: string; items: DiagnosticItem[] } }
  | { type: "kanban"; compareMarkId?: string }
  | { type: "variant"; variant: Variant | null; bulk?: boolean; playwright?: boolean }
  | { type: "resolution"; mark: Mark; fromKanban?: boolean }
  // `adding` keeps a shape tool armed for continuous drawing while the editor stays open.
  | {
      type: "mark";
      mark: Mark;
      openedMark?: Mark;
      existing: boolean;
      adding?: ShapeKind;
      geometryHistory?: DraftSnapshot[];
      geometryFuture?: DraftSnapshot[];
    }
  | null;

export function editDraftGeometry(
  draft: Extract<Modal, { type: "mark" }>,
  mark: Mark,
  prevBodyOverride?: string,
) {
  const { start, end, extra, target, body } = draft.mark;
  return {
    ...draft,
    mark,
    geometryHistory: [
      ...(draft.geometryHistory ?? []),
      { start, end, extra, target, body: prevBodyOverride ?? body },
    ],
    geometryFuture: [],
  };
}

export function buildMarkPatch(
  m: Mark,
  old: Mark,
  baseline: Mark,
): { patch: MarkPatch; inverse: MarkPatch } | null {
  const extra = m.extra?.length ? m.extra : undefined;
  const baseExtra = baseline.extra?.length ? baseline.extra : undefined;
  const bodyChanged = m.body !== baseline.body;
  const colorChanged = m.color !== baseline.color;
  const startChanged = JSON.stringify(m.start) !== JSON.stringify(baseline.start);
  const endChanged = JSON.stringify(m.end) !== JSON.stringify(baseline.end);
  const extraChanged = JSON.stringify(extra ?? []) !== JSON.stringify(baseExtra ?? []);
  const targetChanged =
    JSON.stringify(m.target ?? null) !== JSON.stringify(baseline.target ?? null);
  if (
    !bodyChanged &&
    !colorChanged &&
    !startChanged &&
    !endChanged &&
    !extraChanged &&
    !targetChanged
  ) {
    return null;
  }
  const patch: MarkPatch = {};
  const inverse: MarkPatch = {};
  if (bodyChanged) {
    patch.body = m.body;
    inverse.body = old.body;
  }
  if (colorChanged) {
    patch.color = m.color;
    inverse.color = old.color;
  }
  if (startChanged) {
    patch.start = m.start;
    inverse.start = old.start;
  }
  if (endChanged) {
    patch.end = m.end;
    inverse.end = old.end;
  }
  if (extraChanged) {
    const baseList = baseExtra ?? [];
    const curList = extra ?? [];
    const allHaveIds = baseList.every((s) => !!s.id) && curList.every((s) => !!s.id);
    if (allHaveIds) {
      const baseById = new Map(baseList.map((s) => [s.id!, s]));
      const curById = new Map(curList.map((s) => [s.id!, s]));
      const oldById = new Map((old.extra ?? []).filter((s) => s.id).map((s) => [s.id!, s]));
      const removedIds = baseList.filter((s) => !curById.has(s.id!)).map((s) => s.id!);
      const added = curList.filter((s) => !baseById.has(s.id!));
      const updated = curList.filter(
        (s) => baseById.has(s.id!) && JSON.stringify(s) !== JSON.stringify(baseById.get(s.id!)),
      );
      patch.extraDiff = { removedIds, updated, added };
      inverse.extraDiff = {
        removedIds: added.map((s) => s.id!),
        updated: updated.map((s) => oldById.get(s.id!)).filter((s): s is Shape => !!s),
        added: removedIds.map((rid) => oldById.get(rid)).filter((s): s is Shape => !!s),
      };
    } else {
      // Send explicit empty array so JSON serialization over WS clears the server's `extra`.
      patch.extra = extra ?? [];
      inverse.extra = old.extra ?? [];
    }
  }
  if (targetChanged) {
    patch.target = m.target ?? null;
    inverse.target = old.target ?? null;
  }
  if (statusOf(old) === "sent") {
    patch.status = "todo";
    inverse.status = old.status;
  }
  return { patch, inverse };
}

type BoardModalsProps = {
  modal: Modal;
  setModal: Dispatch<SetStateAction<Modal>>;
  config: Config;
  board: Board;
  rawBoardRef: RefObject<Board>;
  current: Variant;
  storageKey: string;
  frames: RefObject<Map<string, HTMLIFrameElement>>;
  responsiveFrames: RefObject<Map<string, HTMLIFrameElement>>;
  isResponsiveCanvas: boolean;
  activeResponsiveDevices: ResponsiveDevice[];
  snapshotDiagnostics: Record<string, DiagnosticItem[]>;
  agents: ConnectedAgent[];
  boundAgent: ConnectedAgent | null;
  agentError: string;
  bindToAgent: (agentId: string | null) => Promise<void>;
  verifyingId: string | null;
  feedbackView: FeedbackView;
  setFeedbackView: Dispatch<SetStateAction<FeedbackView>>;
  setHand: Dispatch<SetStateAction<boolean>>;
  setMarkId: Dispatch<SetStateAction<string | null>>;
  setTab: Dispatch<SetStateAction<"notes" | "diagnostics">>;
  pendingConnect: boolean;
  editingInteracting: boolean;
  onResetMarkInteraction: () => void;
  dispatch: (op: BoardOp, undoOp?: BoardOp) => void;
  setViewport: (width?: number, height?: number) => void;
  deleteMark: (id: string) => void;
  updateVariant: (v: Variant) => void;
  addManyVariants: (items: Variant[], openCanvas: boolean) => void;
  moveFeedback: (mark: Mark, status: WorkStatus, before?: string | null) => void;
  verifyMark: (mark: Mark) => Promise<void>;
};

export function BoardModals({
  modal,
  setModal,
  config,
  board,
  rawBoardRef,
  current,
  storageKey,
  frames,
  responsiveFrames,
  isResponsiveCanvas,
  activeResponsiveDevices,
  snapshotDiagnostics,
  agents,
  boundAgent,
  agentError,
  bindToAgent,
  verifyingId,
  feedbackView,
  setFeedbackView,
  setHand,
  setMarkId,
  setTab,
  pendingConnect,
  editingInteracting,
  onResetMarkInteraction,
  dispatch,
  setViewport,
  deleteMark,
  updateVariant,
  addManyVariants,
  moveFeedback,
  verifyMark,
}: BoardModalsProps) {
  return (
    <>
      {modal?.type === "viewport" && (
        <ViewportForm
          size={config.viewport}
          onSave={(s) => {
            setViewport(s.width, s.height);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "keys" && (
        <Dialog title="キーボードショートカット" onClose={() => setModal(null)}>
          <div className="shortcut-list">
            {Object.entries(config.shortcuts)
              .filter(([action]) => action !== "text")
              .map(([action, key]) => (
                <div key={action}>
                  <span>
                    {action === "toggle"
                      ? "注釈モードを切り替え"
                      : action === "inspect"
                        ? "レイアウト解析"
                        : names[action as Tool]}
                  </span>
                  <kbd>{key?.toUpperCase() || "未設定"}</kbd>
                </div>
              ))}
            <div>
              <span>元に戻す / やり直す</span>
              <kbd>Ctrl / ⌘ + (Shift) Z</kbd>
            </div>
            <div>
              <span>注釈モードを切り替え（マウス）</span>
              <kbd>右クリック × 2</kbd>
            </div>
            <div>
              <span>選択した注釈を削除</span>
              <kbd>Delete / Backspace</kbd>
            </div>
          </div>
          <p className="help">public/scope.config.json の shortcuts で変更できます。</p>
        </Dialog>
      )}
      {modal?.type === "mark" && (
        <AnchoredMarkEditor
          key={modal.mark.id}
          size={modal.mark.viewport ?? config.viewport}
          onColor={(color: string) =>
            setModal((old) =>
              old?.type === "mark" ? { ...old, mark: { ...old.mark, color } } : old,
            )
          }
          mark={modal.mark}
          existing={modal.existing}
          drawKind={modal.adding ?? null}
          pendingConnect={pendingConnect}
          suppressed={editingInteracting || pendingConnect}
          onDrawKindChange={(kind) => {
            setHand(false);
            setModal((old) => (old?.type === "mark" ? { ...old, adding: kind ?? undefined } : old));
          }}
          onClose={() => {
            onResetMarkInteraction();
            setModal(null);
          }}
          onRemoveShape={(index, nextBody, prevBody) =>
            setModal((old) =>
              old?.type === "mark"
                ? editDraftGeometry(
                    old,
                    {
                      ...old.mark,
                      extra: removeMarkShape(old.mark, index),
                      ...(nextBody !== undefined ? { body: nextBody } : {}),
                    },
                    prevBody,
                  )
                : old,
            )
          }
          onSave={(m) => {
            const old = rawBoardRef.current.marks.find((note) => note.id === m.id);
            if (old) {
              const result = buildMarkPatch(m, old, modal.openedMark ?? old);
              if (result) {
                dispatch(
                  { type: "updateMark", id: m.id, patch: result.patch },
                  { type: "updateMark", id: m.id, patch: result.inverse },
                );
              }
            } else if (
              !modal.existing &&
              (m.variant === null || rawBoardRef.current.variants.some((v) => v.id === m.variant))
            ) {
              dispatch({ type: "addMark", mark: m }, { type: "deleteMark", id: m.id });
            }
            if (!modal.existing && !inFeedbackView(m, feedbackView)) setFeedbackView("open");
            setMarkId(m.id);
            setTab("notes");
            setModal(null);
          }}
          onDelete={() => {
            deleteMark(modal.mark.id);
            setModal(null);
          }}
        />
      )}
      {modal?.type === "variant" && (
        <VariantForm
          variant={modal.variant}
          initialMode={modal.playwright ? "playwright" : modal.bulk ? "bulk" : "single"}
          defaultBaseUrl={originOf(current.url)}
          defaultViewport={config.viewport}
          onClose={() => setModal(null)}
          onSave={updateVariant}
          onSaveMany={addManyVariants}
          onDiscoverLinks={() => discoverFramePaths(frames.current.get(current.id), current.url)}
          onRemove={
            modal.variant && board.variants.length > 1
              ? () => {
                  const id = modal.variant!.id;
                  const removedIndex = rawBoardRef.current.variants.findIndex(
                    (item) => item.id === id,
                  );
                  const removed =
                    removedIndex >= 0 ? rawBoardRef.current.variants[removedIndex] : undefined;
                  const removedMarks = rawBoardRef.current.marks.filter((m) => m.variant === id);
                  const wasPreferred = rawBoardRef.current.preferred === id;
                  dispatch(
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
                  setModal(null);
                }
              : undefined
          }
        />
      )}
      {modal?.type === "kanban" && (
        <Kanban
          board={board}
          verifyingId={verifyingId}
          initialCompareMarkId={modal.compareMarkId ?? null}
          onClose={() => setModal(null)}
          onMove={moveFeedback}
          onResolution={(mark) => setModal({ type: "resolution", mark, fromKanban: true })}
          onVerify={(m) => void verifyMark(m)}
          onExportTest={(m) => downloadRegressionSpec(board, m, config.viewport)}
        />
      )}
      {modal?.type === "resolution" && (
        <ResolutionForm
          mark={modal.mark}
          onClose={() => setModal(modal.fromKanban ? { type: "kanban" } : null)}
          onSave={(body) => {
            const at = new Date().toISOString();
            const old = rawBoardRef.current.marks.find((m) => m.id === modal.mark.id);
            dispatch(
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
            setModal(modal.fromKanban ? { type: "kanban" } : null);
          }}
        />
      )}
      {modal?.type === "agent" && (
        <AgentDialog
          boardKey={storageKey}
          project={config.project}
          agents={agents}
          boundAgent={boundAgent}
          error={agentError}
          onBind={bindToAgent}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "export" && (
        <ExportForm
          config={config}
          board={board}
          active={current.id}
          frames={frames.current}
          responsive={isResponsiveCanvas}
          responsiveList={activeResponsiveDevices}
          responsiveFrames={responsiveFrames.current}
          boardKey={storageKey}
          agents={agents}
          boundAgent={boundAgent}
          diagnosticsByVariant={snapshotDiagnostics}
          diagnosticsOnly={modal.diagnosticsOnly}
          onBindAgent={bindToAgent}
          onOpenAgent={() => setModal({ type: "agent" })}
          onSent={(ids, exportId, fingerprints, sourceStatuses, exportSeq) => {
            if (
              rawBoardRef.current.marks.some(
                (m) =>
                  ids.includes(m.id) &&
                  (!fingerprints ||
                    !(m.id in fingerprints) ||
                    markContentFingerprint(m) === fingerprints[m.id]) &&
                  ((statusOf(m) === "todo" &&
                    (!sourceStatuses ||
                      !(m.id in sourceStatuses) ||
                      sourceStatuses[m.id] === "todo")) ||
                    (exportId &&
                      m.lastExportId !== exportId &&
                      (exportSeq == null || (m.lastExportSeq ?? 0) <= exportSeq))),
              )
            )
              dispatch({
                type: "setMarksSent",
                ids,
                exportId,
                exportSeq,
                fingerprints,
                sourceStatuses,
              });
          }}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
