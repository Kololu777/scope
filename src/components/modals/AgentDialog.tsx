import { useState } from "react";
import { ClipboardCopy, Link2, Terminal, Unlink } from "lucide-react";
import { Dialog } from "./Dialog";
import { folderName, type ConnectedAgent } from "../../lib/agentBridge";

const AGENT_CLIS = ["codex", "claude", "agy"] as const;

export function AgentDialog({
  boardKey,
  project,
  agents,
  boundAgent,
  error,
  onBind,
  onClose,
}: {
  boardKey: string;
  project: string;
  agents: ConnectedAgent[];
  boundAgent: ConnectedAgent | null;
  error: string;
  onBind: (agentId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [cli, setCli] = useState<(typeof AGENT_CLIS)[number]>("codex");
  const [copied, setCopied] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const port = location.port && location.port !== "5173" ? ` --port ${location.port}` : "";
  const launchCmd = `./scripts/scope-tui${port} ${cli}`;

  async function copyCommand(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied("クリップボードにコピーできませんでした。");
    }
  }

  async function selectAgent(agentId: string | null) {
    setBusyId(agentId ?? "unbind");
    try {
      await onBind(agentId);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog title="Agent を接続" wide onClose={onClose}>
      <div className="agent-dialog">
        <p className="help">
          <code>scope-tui</code> で起動した TUI（codex / claude / agy）は自動で「{project}
          」に接続され、プロンプト出力からそのまま動き出します。複数の TUI
          を使い分けたいときにここで切り替えられます。
        </p>

        {boundAgent && (
          <div className="agent-bound-banner">
            <div>
              <strong className="with-icon">
                <i className={"agent-dot " + (boundAgent.busy ? "busy" : "online")} />
                {boundAgent.label || boundAgent.name}
                {boundAgent.cwd && <span className="agent-dir">{folderName(boundAgent.cwd)}</span>}
              </strong>
              <p className="agent-sub">
                {boundAgent.busy ? "レビュー対応中…" : "接続中 · 送信待ち"}
                {boundAgent.cwd ? ` · ${boundAgent.cwd}` : ""}
              </p>
            </div>
            <button
              className="btn"
              type="button"
              disabled={busyId !== null}
              onClick={() => void selectAgent(null)}
            >
              <Unlink size={15} />
              接続を解除
            </button>
          </div>
        )}

        <section className="agent-section">
          <h3>起動中のローカル Agent ({agents.length})</h3>
          {agents.length ? (
            <div className="agent-list">
              {agents.map((agent) => {
                const isHere = agent.boundBoardKey === boardKey;
                const isElsewhere = Boolean(agent.boundBoardKey && !isHere);
                return (
                  <div className={"agent-row" + (isHere ? " is-bound" : "")} key={agent.id}>
                    <div className="agent-info">
                      <div className="agent-title-line">
                        <i className={"agent-dot " + (agent.busy ? "busy" : "online")} />
                        <strong>{agent.label || agent.name}</strong>
                        {agent.cwd && <span className="agent-dir">{folderName(agent.cwd)}</span>}
                        {isHere && <span className="agent-tag current">このボードに接続中</span>}
                        {isElsewhere && <span className="agent-tag">別ボードに接続中</span>}
                        {agent.busy && <span className="agent-tag busy">対応中</span>}
                      </div>
                      <p className="agent-sub mono">
                        {agent.command}
                        {agent.cwd ? ` — ${agent.cwd}` : ""}
                      </p>
                    </div>
                    {isHere ? (
                      <button
                        className="btn"
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void selectAgent(null)}
                      >
                        解除
                      </button>
                    ) : (
                      <button
                        className="btn primary"
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void selectAgent(agent.id)}
                      >
                        <Link2 size={15} />
                        接続
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="agent-empty">
              接続中の TUI
              はまだありません。下のコマンドで対象リポジトリから起動すると自動でここに表示されます。
            </p>
          )}
        </section>

        <section className="agent-section">
          <div className="agent-cmd-head">
            <h3 className="with-icon">
              <Terminal size={14} /> TUI の起動コマンド
            </h3>
            <div className="agent-cli-tabs" role="tablist" aria-label="Agent CLI">
              {AGENT_CLIS.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={cli === item}
                  onClick={() => {
                    setCli(item);
                    setCopied("");
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="agent-cmd-box">
            <code className="mono">{launchCmd}</code>
            <button
              className="btn"
              type="button"
              onClick={() => void copyCommand(launchCmd, "起動コマンドをコピーしました。")}
            >
              <ClipboardCopy size={14} />
              コピー
            </button>
          </div>
          <details>
            <summary>初回のみ：MCP サーバーの登録方法</summary>
            <p>
              各 Agent（codex / claude / agy）の MCP 設定に <code>scope</code> サーバーとして{" "}
              <code>node /path/to/scope/scripts/scope-mcp.mjs</code> を登録してください。登録後は{" "}
              <code>get_export</code> で本文と PNG を自動で受け取り、
              <code>report_feedback_status</code> でカンバンを「対応中 → 完了」に更新します。
            </p>
          </details>
        </section>

        {copied && (
          <p className="feedback-msg" role="status">
            {copied}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
