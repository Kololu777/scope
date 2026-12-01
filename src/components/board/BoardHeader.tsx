import { ChevronRight, Code2, Layers2, PanelRight, Plug, Plus } from "lucide-react";
import { ViewportPicker, proportionalHeight } from "./ViewportPicker";
import { SyncViewButton } from "../common/WorkspaceView";
import { folderName, type ConnectedAgent } from "../../lib/agentBridge";
import type { Size } from "../../lib/model";

type BoardHeaderProps = {
  project: string;
  variantCount: number;
  viewport: Size;
  baseViewport: Size;
  automaticWidth: number;
  previewWidth?: number;
  previewHeight?: number;
  agents: ConnectedAgent[];
  boundAgent: ConnectedAgent | null;
  inspector: boolean;
  onViewportChange: (width?: number, height?: number) => void;
  onOpenCustomViewport: () => void;
  onAddVariant: () => void;
  onOpenAgent: () => void;
  onOpenExport: () => void;
  onOpenInspector: () => void;
};

export function BoardHeader({
  project,
  variantCount,
  viewport,
  baseViewport,
  automaticWidth,
  previewWidth,
  previewHeight,
  agents,
  boundAgent,
  inspector,
  onViewportChange,
  onOpenCustomViewport,
  onAddVariant,
  onOpenAgent,
  onOpenExport,
  onOpenInspector,
}: BoardHeaderProps) {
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
            width={previewWidth}
            height={previewHeight}
            onChange={onViewportChange}
            onCustom={onOpenCustomViewport}
          />
        </div>
      </div>
      <div className="top-actions">
        <button
          className="btn add-variant"
          aria-label="候補を追加"
          title="候補を追加"
          onClick={onAddVariant}
        >
          <Plus size={16} />
          <span className="top-btn-label">候補を追加</span>
        </button>
        <SyncViewButton />
        <button
          className={"agent-pill" + (boundAgent ? " connected" : "")}
          type="button"
          aria-label={boundAgent ? boundAgent.label || boundAgent.name : "Agent"}
          title={
            boundAgent
              ? `${boundAgent.label || boundAgent.name}${boundAgent.cwd ? ` (${boundAgent.cwd})` : ""}`
              : "ローカルの TUI Agent に接続"
          }
          onClick={onOpenAgent}
        >
          {boundAgent ? (
            <>
              <i className={"agent-dot " + (boundAgent.busy ? "busy" : "online")} />
              <span className="top-btn-label">{boundAgent.label || boundAgent.name}</span>
              {boundAgent.cwd && (
                <span className="agent-pill-dir">{folderName(boundAgent.cwd)}</span>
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
        <button className="btn primary export-top" onClick={onOpenExport}>
          <Code2 size={16} />
          プロンプト出力
        </button>
        {!inspector && (
          <button
            className="icon"
            onClick={onOpenInspector}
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
