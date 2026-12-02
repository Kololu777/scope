import { ViewportForm } from "./ViewportPicker";
import { AnchoredMarkEditor } from "./RectangleEditor";
import { Dialog } from "../modals/Dialog";
import { VariantForm } from "../modals/VariantForm";
import { ExportForm } from "../modals/ExportForm";
import { ResolutionForm } from "../modals/ResolutionForm";
import { Kanban } from "../modals/Kanban";
import { AgentDialog } from "../modals/AgentDialog";
import { discoverFramePaths, originOf } from "../../lib/routes";
import { buildMarkPatch } from "../../lib/boardOps";
import { downloadRegressionSpec } from "../../lib/testExport";
import { names, removeMarkShape, type Tool } from "../../lib/model";
import { useBoardStore } from "../../store/boardStore";
import { editDraftGeometry } from "../../store/derived";
import type { DraftSnapshot, Modal } from "../../store/types";

export { buildMarkPatch, editDraftGeometry, type DraftSnapshot, type Modal };

export function BoardModals() {
  const modal = useBoardStore((s) => s.modal);
  const setModal = useBoardStore((s) => s.setModal);
  const config = useBoardStore((s) => s.config);
  const board = useBoardStore((s) => s.board);
  const current = useBoardStore((s) => s.current);
  const storageKey = useBoardStore((s) => s.storageKey);
  const refs = useBoardStore((s) => s.refs);
  const isResponsiveCanvas = useBoardStore((s) => s.isResponsiveCanvas);
  const activeResponsiveDevices = useBoardStore((s) => s.activeResponsiveDevices);
  const snapshotDiagnostics = useBoardStore((s) => s.diagnosticsByVariant);
  const agents = useBoardStore((s) => s.agents);
  const bindings = useBoardStore((s) => s.bindings);
  const jobs = useBoardStore((s) => s.jobs);
  const boundAgent = useBoardStore((s) => s.boundAgent);
  const agentError = useBoardStore((s) => s.agentError);
  const bindToAgent = useBoardStore((s) => s.bindToAgent);
  const registerBinding = useBoardStore((s) => s.registerBinding);
  const updateBinding = useBoardStore((s) => s.updateBinding);
  const removeBinding = useBoardStore((s) => s.removeBinding);
  const retryJob = useBoardStore((s) => s.retryJob);
  const cancelJob = useBoardStore((s) => s.cancelJob);
  const verifyingId = useBoardStore((s) => s.verifyingId);
  const setHand = useBoardStore((s) => s.setHand);
  const pendingConnect = useBoardStore((s) => s.pendingConnect);
  const editingInteracting = useBoardStore((s) => s.editingInteracting);
  const resetMarkInteraction = useBoardStore((s) => s.resetMarkInteraction);
  const setViewport = useBoardStore((s) => s.setViewport);
  const deleteMark = useBoardStore((s) => s.deleteMark);
  const updateVariant = useBoardStore((s) => s.updateVariant);
  const removeVariant = useBoardStore((s) => s.removeVariant);
  const addManyVariants = useBoardStore((s) => s.addManyVariants);
  const moveFeedback = useBoardStore((s) => s.moveFeedback);
  const verifyMark = useBoardStore((s) => s.verifyMark);
  const saveMarkModal = useBoardStore((s) => s.saveMarkModal);
  const saveResolutionModal = useBoardStore((s) => s.saveResolutionModal);
  const markExportSent = useBoardStore((s) => s.markExportSent);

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
            resetMarkInteraction();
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
          onSave={saveMarkModal}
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
          onDiscoverLinks={() => discoverFramePaths(refs.frames.get(current.id), current.url)}
          onRemove={
            modal.variant && board.variants.length > 1
              ? () => removeVariant(modal.variant!.id)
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
          onSave={saveResolutionModal}
        />
      )}
      {modal?.type === "agent" && (
        <AgentDialog
          boardKey={storageKey}
          project={config.project}
          currentPageUrl={current.url}
          currentPageName={current.name}
          agents={agents}
          bindings={bindings}
          jobs={jobs}
          boundAgent={boundAgent}
          error={agentError}
          onBind={bindToAgent}
          onRegisterBinding={registerBinding}
          onUpdateBinding={updateBinding}
          onRemoveBinding={removeBinding}
          onRetryJob={retryJob}
          onCancelJob={cancelJob}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "export" && (
        <ExportForm
          config={config}
          board={board}
          active={current.id}
          frames={refs.frames}
          responsive={isResponsiveCanvas}
          responsiveList={activeResponsiveDevices}
          responsiveFrames={refs.responsiveFrames}
          boardKey={storageKey}
          agents={agents}
          bindings={bindings}
          jobs={jobs}
          boundAgent={boundAgent}
          diagnosticsByVariant={snapshotDiagnostics}
          diagnosticsOnly={modal.diagnosticsOnly}
          onBindAgent={bindToAgent}
          onRegisterBinding={registerBinding}
          onOpenAgent={() => setModal({ type: "agent" })}
          onSent={markExportSent}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
