import { useMemo } from "react";
import { ChevronRight, Code2, Layers2, PanelRight, Plug, Plus, Zap } from "lucide-react";
import { ViewportPicker } from "./ViewportPicker";
import { proportionalHeight } from "./viewportMath";
import { SyncViewButton } from "../common/WorkspaceView";
import {
  AGENT_KIND_META,
  EXECUTION_MODE_LABEL,
  folderName,
  isActiveJob,
  resolveBindingForContext,
} from "../../lib/agentBridge";
import { useBoardStore } from "../../store/boardStore";

export function BoardHeader() {
  const storageKey = useBoardStore((s) => s.storageKey);
  const project = useBoardStore((s) => s.config.project);
  const viewport = useBoardStore((s) => s.config.viewport);
  const baseViewport = useBoardStore((s) => s.baseConfig.viewport);
  const automaticWidth = useBoardStore((s) => s.automaticWidth);
  const board = useBoardStore((s) => s.board);
  const current = useBoardStore((s) => s.current);
  const agents = useBoardStore((s) => s.agents);
  const bindings = useBoardStore((s) => s.bindings);
  const jobs = useBoardStore((s) => s.jobs);
  const boundAgent = useBoardStore((s) => s.boundAgent);
  const inspector = useBoardStore((s) => s.inspector);
  const setViewport = useBoardStore((s) => s.setViewport);
  const setModal = useBoardStore((s) => s.setModal);
  const setInspector = useBoardStore((s) => s.setInspector);

  const currentPageUrls = useMemo(
    () => [current.url, ...board.variants.filter((v) => v.id !== current.id).map((v) => v.url)],
    [current.id, current.url, board.variants],
  );
  const resolvedHeaderBinding = useMemo(
    () => resolveBindingForContext(bindings, storageKey, currentPageUrls),
    [bindings, storageKey, currentPageUrls],
  );
  const pillBinding = resolvedHeaderBinding.binding;
  const activeJobCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          isActiveJob(j) &&
          (j.boardKey === storageKey || (pillBinding && j.bindingId === pillBinding.id)),
      ).length,
    [jobs, storageKey, pillBinding],
  );

  const variantCount = board.variants.length;
  const isOnline = pillBinding ? pillBinding.presence === "online" : Boolean(boundAgent);
  const isBusy = activeJobCount > 0 || Boolean(boundAgent?.busy);
  const pillLabel = pillBinding
    ? pillBinding.label || AGENT_KIND_META[pillBinding.agentKind].shortName
    : boundAgent
      ? boundAgent.label || boundAgent.name
      : "";
  const pillCwd = pillBinding?.cwd || boundAgent?.cwd || "";
  const pillTitle = pillBinding
    ? `${pillLabel} (${AGENT_KIND_META[pillBinding.agentKind].name}) · ${
        isOnline
          ? "接続中 · すぐ送信"
          : `未起動 · ${EXECUTION_MODE_LABEL[pillBinding.executionMode]}`
      }${pillCwd ? ` · ${pillCwd}` : ""}`
    : boundAgent
      ? `${pillLabel}${pillCwd ? ` (${pillCwd})` : ""}`
      : "Agent 連携・送信先を設定";

  return (
    <header className="topbar">
      <div className="brand" title="Scope">
        <img src="/scope.svg" alt="Scope" />
      </div>
      <span className="brand-divider" />
      <nav className="breadcrumb" aria-label="現在のワークスペース">
        <a href="/?workspaces" aria-label="ワークスペース一覧">
          <Layers2 size={15} />
          <span>ワークスペース</span>
        </a>
        <ChevronRight size={13} />
        <strong>{project}</strong>
        <span
          className="breadcrumb-count"
          title={`キャンバス内の画面数: ${variantCount}`}
          aria-label={`キャンバス内の画面数 ${variantCount}`}
        >
          {variantCount}
        </span>
      </nav>
      <span className="head-divider topbar-board-divider" />
      <div className="topbar-board">
        <div className="board-meta">
          <ViewportPicker
            size={viewport}
            base={baseViewport}
            automatic={{
              width: automaticWidth,
              height: proportionalHeight(automaticWidth, baseViewport),
            }}
            width={board.previewWidth}
            height={board.previewHeight}
            onChange={setViewport}
            onCustom={() => setModal({ type: "viewport" })}
          />
        </div>
      </div>
      <div className="top-actions">
        <button
          className="btn add-variant"
          aria-label="候補を追加"
          title="候補を追加"
          onClick={() => setModal({ type: "variant", variant: null })}
        >
          <Plus size={16} />
          <span className="top-btn-label">候補を追加</span>
        </button>
        <SyncViewButton />
        <button
          className={
            "agent-pill" +
            (isOnline ? " connected" : pillBinding ? " registered" : "") +
            (isBusy ? " is-busy" : "")
          }
          type="button"
          aria-label={pillLabel || "Agent"}
          title={pillTitle}
          onClick={() => setModal({ type: "agent" })}
        >
          {pillBinding || boundAgent ? (
            <>
              {isOnline || isBusy ? (
                <i className={"agent-dot " + (isBusy ? "busy" : "online")} />
              ) : (
                <Zap size={13} className="agent-pill-zap" />
              )}
              <span className="top-btn-label">{pillLabel}</span>
              {pillCwd && <span className="agent-pill-dir">{folderName(pillCwd)}</span>}
              {activeJobCount > 0 && (
                <span
                  className="agent-pill-count"
                  aria-label={`進行中のジョブ ${activeJobCount} 件`}
                >
                  {activeJobCount}
                </span>
              )}
            </>
          ) : (
            <>
              <Plug size={14} />
              <span className="top-btn-label">
                {agents.length ? `Agent (${agents.length})` : "Agent"}
              </span>
            </>
          )}
        </button>
        <button className="btn primary export-top" onClick={() => setModal({ type: "export" })}>
          <Code2 size={16} />
          プロンプト出力
        </button>
        {!inspector && (
          <button
            className="icon"
            onClick={() => setInspector(true)}
            title="インスペクターを開く"
            aria-label="インスペクターを開く"
          >
            <PanelRight />
          </button>
        )}
      </div>
    </header>
  );
}
