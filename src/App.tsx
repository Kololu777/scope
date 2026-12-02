import { useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import {
  Focus,
  GitBranch,
  Layers2,
  LayoutGrid,
  MonitorSmartphone,
  Move,
  RotateCcw,
} from "lucide-react";
import { GridZoom } from "./components/board/GridZoom";
import { WorkspaceView } from "./components/common/WorkspaceView";
import { BoardHeader } from "./components/board/BoardHeader";
import { BoardModals } from "./components/board/BoardModals";
import { BoardStatusBar } from "./components/board/BoardStatusBar";
import { ResponsiveDeviceBar } from "./components/board/ResponsiveDeviceBar";
import { BoardStage, type BoardView } from "./components/board/BoardStage";
import { WorkspaceRectangles } from "./components/board/WorkspaceRectangles";
import { DrawingTools } from "./components/board/DrawingTools";
import { Inspector } from "./components/board/Inspector";
import { storageKeyFor } from "./lib/workspaces";
import {
  isOuterMark,
  letter,
  nextMarkNumber,
  type Config,
  type Point,
  type Variant,
} from "./lib/model";
import { BoardStoreProvider, useBoardStore } from "./store/boardStore";

type AppProps = {
  renderGuide?: (variant: Variant) => ReactNode;
  config: Config;
  selfReview: boolean;
  customId?: string;
  defaultView?: BoardView;
  defaultAnnotate?: boolean;
  flowLayout?: boolean;
  initialPositions?: Record<string, Point>;
};

export function App({
  renderGuide,
  config,
  selfReview,
  customId,
  defaultView,
  defaultAnnotate = true,
  flowLayout = false,
  initialPositions,
}: AppProps) {
  const storageKey = storageKeyFor(config, selfReview, customId);
  return (
    <WorkspaceView id={storageKey}>
      <BoardStoreProvider
        init={{
          storageKey,
          baseConfig: config,
          selfReview,
          customId,
          defaultView,
          defaultAnnotate,
          flowLayout,
          initialPositions,
          renderGuide,
        }}
      >
        <BoardApp />
      </BoardStoreProvider>
    </WorkspaceView>
  );
}

function BoardApp() {
  const selfReview = useBoardStore((s) => s.selfReview);
  const config = useBoardStore((s) => s.config);
  const board = useBoardStore((s) => s.board);
  const rawBoard = useBoardStore((s) => s.rawBoard);
  const visibleMarks = useBoardStore((s) => s.visibleMarks);
  const current = useBoardStore((s) => s.current);
  const surfaces = useBoardStore((s) => s.surfaces);
  const normalizedView = useBoardStore((s) => s.normalizedView);
  const responsiveCanvas = useBoardStore((s) => s.responsiveCanvas);
  const isResponsiveCanvas = useBoardStore((s) => s.isResponsiveCanvas);
  const showFlowLines = useBoardStore((s) => s.showFlowLines);
  const flowEdges = useBoardStore((s) => s.flowEdges);
  const arranging = useBoardStore((s) => s.arranging);
  const displayScale = useBoardStore((s) => s.displayScale);
  const actualScale = useBoardStore((s) => s.actualScale);
  const annotate = useBoardStore((s) => s.annotate);
  const hand = useBoardStore((s) => s.hand);
  const tab = useBoardStore((s) => s.tab);
  const tool = useBoardStore((s) => s.tool);
  const color = useBoardStore((s) => s.color);
  const markId = useBoardStore((s) => s.markId);
  const modal = useBoardStore((s) => s.modal);
  const inspector = useBoardStore((s) => s.inspector);
  const layoutNotice = useBoardStore((s) => s.layoutNotice);
  const canUndo = useBoardStore((s) => s.canUndo);

  const showView = useBoardStore((s) => s.showView);
  const toggleResponsiveCanvas = useBoardStore((s) => s.toggleResponsiveCanvas);
  const toggleShowFlowLines = useBoardStore((s) => s.toggleShowFlowLines);
  const autoArrangeCanvas = useBoardStore((s) => s.autoArrangeCanvas);
  const resetCanvasPositions = useBoardStore((s) => s.resetCanvasPositions);
  const setModal = useBoardStore((s) => s.setModal);
  const setDisplayScale = useBoardStore((s) => s.setDisplayScale);
  const toggleAnnotate = useBoardStore((s) => s.toggleAnnotate);
  const activate = useBoardStore((s) => s.activate);
  const undo = useBoardStore((s) => s.undo);
  const clearLayoutNotice = useBoardStore((s) => s.clearLayoutNotice);
  const createMark = useBoardStore((s) => s.createMark);
  const chooseTool = useBoardStore((s) => s.chooseTool);
  const setMarkId = useBoardStore((s) => s.setMarkId);
  const openMarkModal = useBoardStore((s) => s.openMarkModal);
  const updateGeometry = useBoardStore((s) => s.updateGeometry);

  const [canvasNavHost, setCanvasNavHost] = useState<HTMLDivElement | null>(null);
  const lastRightClick = useRef<{ at: number; x: number; y: number } | null>(null);

  const focus = normalizedView === "single";
  const anchoredMark = modal?.type === "mark" ? modal.mark : null;
  const adding = modal?.type === "mark" ? (modal.adding ?? null) : null;
  const outerDrawing =
    selfReview && annotate && !modal && !hand && tab === "notes" && tool === "rectangle";
  const outerAdding = selfReview && !!adding && !!anchoredMark && isOuterMark(anchoredMark);

  // Two quick right clicks leave (or re-enter) annotation mode without a trip to the switch.
  function rightClick(e: ReactMouseEvent) {
    if (
      e.shiftKey ||
      (e.target as Element).closest("a,input,textarea,select,[contenteditable=true]") ||
      window.getSelection()?.toString()
    )
      return;
    e.preventDefault();
    if (modal) return;
    const last = lastRightClick.current;
    if (
      last &&
      e.timeStamp - last.at < 500 &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30
    ) {
      lastRightClick.current = null;
      toggleAnnotate();
    } else lastRightClick.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
  }

  return (
    <div
      className={"app-shell" + (outerDrawing || outerAdding ? " review-drawing" : "")}
      data-scope-component="Scope"
      data-scope-source="src/App.tsx"
      onContextMenu={rightClick}
    >
      <BoardHeader />
      <div className={"workspace " + (inspector ? "" : "closed-inspector")}>
        <main className="work-area">
          <section className="canvas-area" aria-label="比較キャンバス">
            <div className="canvas-controls">
              <div className="layout-switch" aria-label="表示方法">
                <button aria-pressed={focus} title="単体表示" onClick={() => showView("single")}>
                  <Focus />
                  単体
                </button>
                <button
                  aria-pressed={normalizedView === "canvas"}
                  title="キャンバス"
                  onClick={() => showView("canvas")}
                >
                  <Move />
                  キャンバス
                </button>
              </div>
              {normalizedView === "canvas" && (
                <>
                  <button
                    type="button"
                    className={"btn responsive-expand-btn" + (responsiveCanvas ? " active" : "")}
                    aria-pressed={responsiveCanvas}
                    aria-label="レスポンシブ展開"
                    title="選択中の候補を複数端末サイズで並べて確認"
                    onClick={toggleResponsiveCanvas}
                  >
                    <MonitorSmartphone size={15} />
                    <span className="ctrl-label">レスポンシブ展開</span>
                  </button>
                  {!responsiveCanvas && (
                    <>
                      <button
                        type="button"
                        className={"btn canvas-flow-btn" + (showFlowLines ? " active" : "")}
                        aria-pressed={showFlowLines}
                        aria-label={
                          flowEdges.length > 0 ? `遷移線 (${flowEdges.length})` : "遷移線"
                        }
                        title="画面間のリンク遷移を線で表示"
                        onClick={toggleShowFlowLines}
                      >
                        <GitBranch size={15} />
                        <span className="ctrl-label">
                          遷移線{flowEdges.length > 0 ? ` (${flowEdges.length})` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        disabled={arranging}
                        aria-label={arranging ? "整列中…" : "自動整列"}
                        title="遷移構造（リンクが無い場合はグリッド）に合わせて画面カードを自動整列"
                        onClick={autoArrangeCanvas}
                      >
                        <LayoutGrid size={15} />
                        <span className="ctrl-label">{arranging ? "整列中…" : "自動整列"}</span>
                      </button>
                      {rawBoard.canvasPositions && (
                        <button
                          type="button"
                          className="btn canvas-flow-btn"
                          aria-label="初期配置に戻す"
                          title="カードの配置を初期状態に戻す"
                          onClick={resetCanvasPositions}
                        >
                          <RotateCcw size={14} />
                          <span className="ctrl-label">初期配置に戻す</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn canvas-flow-btn"
                        aria-label="複数ルート追加"
                        title="/home, /work など複数ルートを一括で無限キャンバスに追加"
                        onClick={() => setModal({ type: "variant", variant: null, bulk: true })}
                      >
                        <Layers2 size={15} />
                        <span className="ctrl-label">複数ルート追加</span>
                      </button>
                    </>
                  )}
                </>
              )}
              {normalizedView === "canvas" ? (
                <div className="canvas-nav-slot" ref={setCanvasNavHost} />
              ) : (
                <GridZoom
                  scale={displayScale ?? actualScale}
                  manual={displayScale}
                  onChange={setDisplayScale}
                />
              )}
              <button
                className={"mode-switch " + (annotate ? "on" : "")}
                role="switch"
                aria-checked={annotate}
                aria-label="注釈モード"
                title={
                  "注釈モードを切り替え（右クリック 2 回" +
                  (config.shortcuts.toggle ? " / " + config.shortcuts.toggle.toUpperCase() : "") +
                  "）"
                }
                onClick={toggleAnnotate}
              >
                <span className="switch-track">
                  <i />
                </span>
                注釈モード
              </button>
            </div>
            {(focus || isResponsiveCanvas) && board.variants.length > 1 && (
              <div className="focus-chooser">
                <label>
                  表示中の候補{" "}
                  <select value={current.id} onChange={(e) => activate(e.target.value)}>
                    {board.variants.map((v, i) => (
                      <option key={v.id} value={v.id}>
                        {letter(i)} · {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {isResponsiveCanvas && <ResponsiveDeviceBar />}
            <BoardStage navHost={canvasNavHost} />
            {layoutNotice && (
              <div className="layout-toast" role="status">
                <span>{layoutNotice.text}</span>
                {layoutNotice.undoable && canUndo && (
                  <button
                    type="button"
                    className="layout-toast-undo"
                    onClick={() => {
                      undo();
                      clearLayoutNotice();
                    }}
                  >
                    元に戻す
                  </button>
                )}
                <button
                  type="button"
                  className="layout-toast-close"
                  aria-label="通知を閉じる"
                  onClick={clearLayoutNotice}
                >
                  ×
                </button>
              </div>
            )}
            <DrawingTools />
          </section>
        </main>
        {inspector && <Inspector />}
      </div>
      <BoardStatusBar />
      {selfReview && (annotate || (anchoredMark && isOuterMark(anchoredMark))) && (
        <WorkspaceRectangles
          armed={outerDrawing || outerAdding}
          kind={outerAdding && adding ? adding : undefined}
          outerOnly={outerAdding}
          marks={visibleMarks
            .filter((m) => isOuterMark(m) && m.id !== anchoredMark?.id)
            .concat(anchoredMark && isOuterMark(anchoredMark) ? [anchoredMark] : [])}
          selected={anchoredMark && isOuterMark(anchoredMark) ? anchoredMark.id : markId}
          color={color}
          nextNumber={nextMarkNumber(board.marks)}
          onDraw={(id, a, b) =>
            createMark(
              id === null ? null : (surfaces.find((s) => s.variantId === id) ?? null),
              adding ?? "rectangle",
              a,
              b,
            )
          }
          onDisarm={() => (modal?.type === "mark" ? undefined : chooseTool("select"))}
          onSelect={setMarkId}
          onEdit={(mark) => openMarkModal(mark, true)}
          onGeometry={updateGeometry}
        />
      )}
      <BoardModals />
    </div>
  );
}
