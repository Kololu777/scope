import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  ClipboardCopy,
  Clock,
  HelpCircle,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  Terminal,
  Trash2,
  Unlink,
  X,
  Zap,
} from "lucide-react";
import { Dialog } from "./Dialog";
import {
  AGENT_KIND_META,
  EXECUTION_MODE_LABEL,
  JOB_STATUS_LABEL,
  fetchAgentSetupInfo,
  folderName,
  formatBindingTarget,
  inferAgentKindClient,
  isActiveJob,
  normalizePageUrlClient,
  resolveBindingForContext,
  type AgentKind,
  type AgentSetupInfo,
  type ConnectedAgent,
  type DispatchJob,
  type ExecutionMode,
  type RegisteredBinding,
  type UpsertBindingInput,
} from "../../lib/agentBridge";

const AGENT_KINDS: AgentKind[] = ["agy", "claude-code", "codex"];
const EXEC_MODES: ExecutionMode[] = ["real-cli", "queue-only", "mock"];
const AGENT_CLIS = ["codex", "claude", "agy"] as const;

export function AgentDialog({
  boardKey,
  project,
  currentPageUrl = "",
  currentPageName = "",
  agents,
  bindings = [],
  jobs = [],
  boundAgent,
  error,
  onBind,
  onRegisterBinding,
  onUpdateBinding,
  onRemoveBinding,
  onRetryJob,
  onCancelJob,
  onClose,
}: {
  boardKey: string;
  project: string;
  currentPageUrl?: string;
  currentPageName?: string;
  agents: ConnectedAgent[];
  bindings?: RegisteredBinding[];
  jobs?: DispatchJob[];
  boundAgent: ConnectedAgent | null;
  error: string;
  onBind: (agentId: string | null) => Promise<void>;
  onRegisterBinding?: (input: UpsertBindingInput) => Promise<RegisteredBinding>;
  onUpdateBinding?: (id: string, patch: Partial<UpsertBindingInput>) => Promise<RegisteredBinding>;
  onRemoveBinding?: (id: string) => Promise<void>;
  onRetryJob?: (id: string) => Promise<void>;
  onCancelJob?: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"bindings" | "jobs">("bindings");
  const [jobFilter, setJobFilter] = useState<"all" | "active" | "done">("all");
  const [cli, setCli] = useState<(typeof AGENT_CLIS)[number]>("agy");
  const [setupInfo, setSetupInfo] = useState<AgentSetupInfo | null>(null);
  const [copied, setCopied] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAgentSetupInfo().then((info) => {
      if (active && info) setSetupInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scopeKind, setScopeKind] = useState<"page" | "board">("page");
  const [pageUrlInput, setPageUrlInput] = useState("");
  const [agentKind, setAgentKind] = useState<AgentKind>("agy");
  const [label, setLabel] = useState("");
  const [cwd, setCwd] = useState("");
  const [executionMode, setExecutionMode] = useState<ExecutionMode>("real-cli");
  const [formError, setFormError] = useState("");

  const port = location.port && location.port !== "5173" ? ` --port ${location.port}` : "";
  const tuiBin = setupInfo?.tuiScript || "./scripts/scope-tui";
  const mcpScript = setupInfo?.mcpScript || "/path/to/scope/scripts/scope-mcp.mjs";
  const launchCmd = `${tuiBin}${port} ${cli}`;
  const mcpRegisterSnippet =
    cli === "claude"
      ? `claude mcp add scope -- node ${mcpScript}`
      : cli === "codex"
        ? `codex mcp add scope -- node ${mcpScript}`
        : JSON.stringify({ scope: { command: "node", args: [mcpScript] } }, null, 2);
  const isFirstSetup = bindings.length === 0 && agents.length === 0;

  const parsedCurrent = normalizePageUrlClient(currentPageUrl);
  const currentResolved = useMemo(
    () => resolveBindingForContext(bindings, boardKey, currentPageUrl ? [currentPageUrl] : []),
    [bindings, boardKey, currentPageUrl],
  );
  const activeJobsCount = useMemo(() => jobs.filter(isActiveJob).length, [jobs]);
  const filteredJobs = useMemo(() => {
    if (jobFilter === "active") return jobs.filter(isActiveJob);
    if (jobFilter === "done") return jobs.filter((j) => !isActiveJob(j));
    return jobs;
  }, [jobs, jobFilter]);

  async function copyText(text: string, notice: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(notice);
    } catch {
      setCopied("クリップボードにコピーできませんでした。");
    }
  }

  function openNewForm(prefillTui?: ConnectedAgent | null) {
    setFormError("");
    setEditingId(null);
    const kind = prefillTui ? inferAgentKindClient(prefillTui.name) : "agy";
    setScopeKind(parsedCurrent ? "page" : "board");
    setPageUrlInput(
      parsedCurrent ? `${parsedCurrent.origin}${parsedCurrent.pathPrefix}` : currentPageUrl,
    );
    setAgentKind(kind);
    setCwd(prefillTui?.cwd || "");
    setLabel(
      prefillTui?.label || `${currentPageName || project} · ${AGENT_KIND_META[kind].shortName}`,
    );
    setExecutionMode("real-cli");
    setFormOpen(true);
  }

  function openEditForm(binding: RegisteredBinding) {
    setFormError("");
    setEditingId(binding.id);
    setScopeKind(binding.target.kind);
    setPageUrlInput(
      binding.target.kind === "page"
        ? `${binding.target.origin}${binding.target.pathPrefix}`
        : currentPageUrl,
    );
    setAgentKind(binding.agentKind);
    setCwd(binding.cwd);
    setLabel(binding.label);
    setExecutionMode(binding.executionMode);
    setFormOpen(true);
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    if (!onRegisterBinding) return;
    setFormError("");
    setBusyId("form");
    try {
      let target: UpsertBindingInput["target"];
      if (scopeKind === "page") {
        const parsed = normalizePageUrlClient(pageUrlInput);
        if (!parsed) {
          setFormError("有効なページ URL（http://... または /path）を入力してください。");
          return;
        }
        target = {
          kind: "page",
          origin: parsed.origin,
          pathPrefix: parsed.pathPrefix,
          label: currentPageName || undefined,
        };
      } else {
        target = {
          kind: "board",
          boardKey,
          project,
          workspaceUrl: location.href,
        };
      }

      if (editingId && onUpdateBinding) {
        await onUpdateBinding(editingId, {
          target,
          agentKind,
          label: label.trim() || AGENT_KIND_META[agentKind].shortName,
          cwd: cwd.trim(),
          executionMode,
        });
        setCopied("紐付けを更新しました。");
      } else {
        await onRegisterBinding({
          target,
          agentKind,
          label: label.trim() || AGENT_KIND_META[agentKind].shortName,
          cwd: cwd.trim(),
          executionMode,
        });
        setCopied("紐付けを登録しました。");
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存に失敗しました。");
    } finally {
      setBusyId(null);
    }
  }

  async function cycleExecutionMode(b: RegisteredBinding) {
    if (!onUpdateBinding) return;
    const next = EXEC_MODES[(EXEC_MODES.indexOf(b.executionMode) + 1) % EXEC_MODES.length];
    setBusyId(b.id);
    try {
      await onUpdateBinding(b.id, { executionMode: next });
      setCopied(`${b.label} の未起動時の動作を「${EXECUTION_MODE_LABEL[next]}」に変更しました。`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteBinding(b: RegisteredBinding) {
    if (!onRemoveBinding) return;
    setBusyId(b.id);
    try {
      await onRemoveBinding(b.id);
      setCopied(`「${b.label}」の紐付けを削除しました。`);
    } finally {
      setBusyId(null);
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

  const guideCards = (
    <div className="agent-guide-grid">
      <div className="agent-guide-item">
        <span className="agent-guide-step">1. コピペで渡す</span>
        <span className="agent-guide-badge">設定不要</span>
        <p>プロンプト出力から「画像と本文をコピー」してチャットに貼るだけです。</p>
      </div>
      <div className="agent-guide-item">
        <span className="agent-guide-step">2. MCP で渡す</span>
        <span className="agent-guide-badge is-accent">おすすめ</span>
        <p>
          初回のみ MCP
          を登録すると、チャットに指示を貼るだけで画像取得とカンバン更新まで自動化できます。
        </p>
      </div>
      <div className="agent-guide-item">
        <span className="agent-guide-step">3. ボタン 1 つで直接送信</span>
        <span className="agent-guide-badge">この画面で設定</span>
        <p>
          対象フォルダと Agent を登録しておくと、プロンプト出力からコピペなしで直接実行できます。
        </p>
      </div>
    </div>
  );

  return (
    <Dialog title="Agent 連携" wide onClose={onClose}>
      <div className="agent-dialog">
        {isFirstSetup ? (
          guideCards
        ) : (
          <details className="agent-guide-details">
            <summary>
              <HelpCircle size={13} /> Scope から Agent へ渡す 3 つの方法を見る
            </summary>
            {guideCards}
          </details>
        )}

        {/* Current page/board context strip */}
        <div
          className={
            "agent-context-card" +
            (currentResolved.binding?.presence === "online"
              ? " is-online"
              : currentResolved.binding
                ? " is-registered"
                : "")
          }
        >
          <div className="agent-context-main">
            <span className="agent-context-eyebrow">現在の画面の直接送信先</span>
            <div className="agent-context-route">
              <strong>{currentPageName || project}</strong>
              {currentPageUrl && <span className="mono agent-context-url">{currentPageUrl}</span>}
            </div>
            {currentResolved.binding ? (
              <div className="agent-context-linked">
                <ArrowRight size={13} />
                <i
                  className={
                    "agent-dot " +
                    (currentResolved.binding.presence === "online" ? "online" : "offline")
                  }
                />
                <strong>{currentResolved.binding.label}</strong>
                <span className="agent-tag">
                  {currentResolved.matchKind === "page" ? "ページ一致" : "ボード一致"}
                </span>
                {currentResolved.binding.cwd && (
                  <span className="agent-dir">{folderName(currentResolved.binding.cwd)}</span>
                )}
              </div>
            ) : (
              <p className="agent-sub">
                まだ直接送信先は登録されていません（コピペ・MCP 経由ではそのまま使えます）。
              </p>
            )}
          </div>
          {onRegisterBinding && (
            <button
              type="button"
              className={"btn" + (currentResolved.binding ? "" : " primary")}
              onClick={() =>
                currentResolved.binding
                  ? openEditForm(currentResolved.binding)
                  : openNewForm(boundAgent ?? agents[0] ?? null)
              }
            >
              {currentResolved.binding ? (
                <>
                  <Pencil size={13} />
                  設定を編集
                </>
              ) : (
                <>
                  <Plus size={14} />
                  この画面を登録
                </>
              )}
            </button>
          )}
        </div>

        {/* Segment Tabs */}
        <div className="agent-tabs-bar">
          <div className="agent-cli-tabs" role="tablist" aria-label="Agent 管理タブ">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "bindings"}
              onClick={() => setTab("bindings")}
            >
              送信先一覧 ({bindings.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "jobs"}
              onClick={() => setTab("jobs")}
            >
              送信キュー ({activeJobsCount > 0 ? `進行 ${activeJobsCount} / ` : ""}
              {jobs.length})
            </button>
          </div>
          {tab === "bindings" && onRegisterBinding && (
            <button
              type="button"
              className="btn"
              onClick={() => (formOpen ? setFormOpen(false) : openNewForm(null))}
            >
              <Plus size={14} />
              {formOpen ? "フォームを閉じる" : "別の画面を登録"}
            </button>
          )}
        </div>

        {tab === "bindings" && (
          <>
            {formOpen && (
              <form className="dest-inline-form" onSubmit={(e) => void handleSaveForm(e)}>
                <div className="dest-form-grid">
                  <label>
                    対象の範囲
                    <select
                      value={scopeKind}
                      onChange={(e) => setScopeKind(e.target.value as "page" | "board")}
                    >
                      <option value="page">ページ URL ごと</option>
                      <option value="board">このボード全体 ({project})</option>
                    </select>
                  </label>
                  {scopeKind === "page" && (
                    <label>
                      対象ページ URL
                      <input
                        type="text"
                        value={pageUrlInput}
                        onChange={(e) => setPageUrlInput(e.target.value)}
                        placeholder="http://localhost:3000/checkout"
                        required
                      />
                    </label>
                  )}
                  <label>
                    使う Agent
                    <select
                      value={agentKind}
                      onChange={(e) => setAgentKind(e.target.value as AgentKind)}
                    >
                      {AGENT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {AGENT_KIND_META[k].name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    対象フォルダのパス
                    <input
                      type="text"
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                      placeholder="/path/to/repo"
                    />
                    <span className="dest-field-hint">
                      Agent がコードを修正するリポジトリの絶対パス
                    </span>
                  </label>
                  <label>
                    表示名
                    <input
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="例: Checkout Claude"
                      required
                    />
                    <span className="dest-field-hint">画面上や送信キューに表示される名前</span>
                  </label>
                  <label>
                    Agent が閉じているときの動作
                    <select
                      value={executionMode}
                      onChange={(e) => setExecutionMode(e.target.value as ExecutionMode)}
                    >
                      <option value="real-cli">自動で起動して実行する（おすすめ）</option>
                      <option value="queue-only">起動するまでキューで待つ</option>
                      <option value="mock">モック実行（動作確認用）</option>
                    </select>
                  </label>
                </div>
                {formError && <p role="alert">{formError}</p>}
                <div className="dest-form-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setFormOpen(false);
                      setEditingId(null);
                    }}
                  >
                    キャンセル
                  </button>
                  <button type="submit" className="btn primary" disabled={busyId === "form"}>
                    <Check size={14} />
                    {editingId ? "変更を保存" : "送信先を登録"}
                  </button>
                </div>
              </form>
            )}

            <section className="agent-section">
              {bindings.length > 0 ? (
                <div className="agent-list">
                  {bindings.map((b) => {
                    const isOnline = b.presence === "online";
                    const isCurrent = currentResolved.binding?.id === b.id;
                    const tuiCmd = `${tuiBin}${port} --binding ${b.id} ${AGENT_KIND_META[b.agentKind].cli}`;
                    return (
                      <div
                        className={
                          "agent-row binding-row" +
                          (isCurrent ? " is-bound" : "") +
                          (isOnline ? " is-online" : "")
                        }
                        key={b.id}
                      >
                        <div className="agent-info">
                          <div className="agent-title-line">
                            <span className={"agent-tag scope-" + b.target.kind}>
                              {b.target.kind === "page" ? "ページ" : "ボード"}
                            </span>
                            <span className="binding-target-name">
                              {formatBindingTarget(b.target)}
                            </span>
                            <ArrowRight size={12} className="dest-arrow" />
                            <i className={"agent-dot " + (isOnline ? "online" : "offline")} />
                            <strong>{b.label}</strong>
                            <span className="dest-kind-tag">
                              {AGENT_KIND_META[b.agentKind].shortName}
                            </span>
                            {b.cwd && <span className="agent-dir">{folderName(b.cwd)}</span>}
                            {isCurrent && <span className="agent-tag current">現在の画面</span>}
                          </div>
                          <p className="agent-sub mono">
                            {isOnline
                              ? "接続中 · すぐ送信"
                              : `未起動 · ${EXECUTION_MODE_LABEL[b.executionMode]}`}
                            {b.cwd ? ` — ${b.cwd}` : ""}
                          </p>
                        </div>
                        <div className="binding-row-actions">
                          {onUpdateBinding && (
                            <button
                              type="button"
                              className="btn binding-mini-btn"
                              disabled={busyId === b.id}
                              title="Agent が閉じているときの動作を切り替え"
                              onClick={() => void cycleExecutionMode(b)}
                            >
                              {b.executionMode === "queue-only" ? (
                                <Clock size={12} />
                              ) : (
                                <Zap size={12} />
                              )}
                              {EXECUTION_MODE_LABEL[b.executionMode]}
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon binding-icon-btn"
                            title={`ターミナル接続用コマンドをコピー: ${tuiCmd}`}
                            aria-label="ターミナル接続用コマンドをコピー"
                            onClick={() =>
                              void copyText(tuiCmd, `${b.label} 用の起動コマンドをコピーしました。`)
                            }
                          >
                            <ClipboardCopy size={13} />
                          </button>
                          {onUpdateBinding && (
                            <button
                              type="button"
                              className="icon binding-icon-btn"
                              title="送信先を編集"
                              aria-label="送信先を編集"
                              onClick={() => openEditForm(b)}
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                          {onRemoveBinding && (
                            <button
                              type="button"
                              className="icon binding-icon-btn danger"
                              disabled={busyId === b.id}
                              title="送信先を削除"
                              aria-label="送信先を削除"
                              onClick={() => void handleDeleteBinding(b)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="agent-empty">
                  登録済みの送信先はまだありません。「この画面を登録」から対象フォルダと Agent
                  を登録すると、プロンプト出力からボタン 1 つで直接送信できます。
                </p>
              )}
            </section>

            {agents.length > 0 && (
              <section className="agent-section">
                <h3>接続中のターミナル Agent ({agents.length})</h3>
                <div className="agent-list">
                  {agents.map((agent) => {
                    const isHere = agent.boundBoardKey === boardKey;
                    const linkedBinding = bindings.find((b) => b.connectedTuiId === agent.id);
                    return (
                      <div className={"agent-row" + (isHere ? " is-bound" : "")} key={agent.id}>
                        <div className="agent-info">
                          <div className="agent-title-line">
                            <i className={"agent-dot " + (agent.busy ? "busy" : "online")} />
                            <strong>{agent.label || agent.name}</strong>
                            {agent.cwd && (
                              <span className="agent-dir">{folderName(agent.cwd)}</span>
                            )}
                            {linkedBinding && (
                              <span className="agent-tag current">
                                {linkedBinding.label} に連動中
                              </span>
                            )}
                            {!linkedBinding && isHere && (
                              <span className="agent-tag current">このボードに接続中</span>
                            )}
                            {agent.busy && <span className="agent-tag busy">対応中</span>}
                          </div>
                          <p className="agent-sub mono">
                            {agent.command}
                            {agent.cwd ? ` — ${agent.cwd}` : ""}
                          </p>
                        </div>
                        <div className="binding-row-actions">
                          {!linkedBinding && onRegisterBinding && (
                            <button
                              className="btn binding-mini-btn"
                              type="button"
                              onClick={() => openNewForm(agent)}
                            >
                              <Plus size={12} />
                              永続登録
                            </button>
                          )}
                          {isHere ? (
                            <button
                              className="btn binding-mini-btn"
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => void selectAgent(null)}
                            >
                              <Unlink size={12} />
                              解除
                            </button>
                          ) : (
                            <button
                              className="btn binding-mini-btn"
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => void selectAgent(agent.id)}
                            >
                              <Link2 size={12} />
                              一時接続
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {tab === "jobs" && (
          <section className="agent-section">
            <div className="agent-jobs-toolbar">
              <div className="gk-filter-chips" style={{ marginBottom: 0 }}>
                {(
                  [
                    ["all", `すべて (${jobs.length})`],
                    ["active", `進行中 (${activeJobsCount})`],
                    ["done", `完了・失敗 (${jobs.length - activeJobsCount})`],
                  ] as const
                ).map(([k, text]) => (
                  <button
                    key={k}
                    type="button"
                    className={"gk-chip" + (jobFilter === k ? " active" : "")}
                    onClick={() => setJobFilter(k)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
            {filteredJobs.length > 0 ? (
              <div className="agent-list">
                {filteredJobs.map((j) => (
                  <div className={"agent-row job-row status-" + j.status} key={j.id}>
                    <div className="agent-info">
                      <div className="agent-title-line">
                        <span className={"job-pill " + j.status}>{JOB_STATUS_LABEL[j.status]}</span>
                        <strong>{j.label}</strong>
                        <span className="mono">
                          {j.exportId}
                          {j.attempt > 0 ? ` · #${j.attempt}` : ""}
                        </span>
                        {j.route && (
                          <span className="agent-tag">
                            {j.route === "tui-push" ? "ターミナル" : "自動起動"}
                          </span>
                        )}
                      </div>
                      <p className="agent-sub mono">
                        {j.pageUrls[0] || j.project || j.targetKey}
                        {j.executedCommand ? ` — ${j.executedCommand}` : ""}
                      </p>
                      {(j.error || j.replySummary) && (
                        <p className={"job-summary" + (j.error ? " is-error" : "")}>
                          {j.error || j.replySummary}
                        </p>
                      )}
                    </div>
                    <div className="binding-row-actions">
                      {(j.status === "failed" || j.status === "cancelled") && onRetryJob && (
                        <button
                          type="button"
                          className="btn primary binding-mini-btn"
                          onClick={() => void onRetryJob(j.id)}
                        >
                          <RotateCcw size={12} />
                          再送
                        </button>
                      )}
                      {isActiveJob(j) && onCancelJob && (
                        <button
                          type="button"
                          className="btn binding-mini-btn"
                          onClick={() => void onCancelJob(j.id)}
                        >
                          <X size={12} />
                          キャンセル
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="agent-empty">
                {jobFilter === "active"
                  ? "現在進行中・待機中のジョブはありません。"
                  : "送信履歴はまだありません。プロンプト出力から Agent に送信するとここに表示されます。"}
              </p>
            )}
          </section>
        )}

        <details className="agent-setup-details" open={isFirstSetup}>
          <summary>
            <Terminal size={13} /> セットアップ手順（MCP 登録・起動中ターミナルとの接続）
          </summary>
          <div className="agent-setup-body">
            <div className="agent-cmd-head">
              <span className="agent-sub">使っている Agent を選ぶとコマンドが切り替わります</span>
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

            <div className="agent-setup-step">
              <div className="agent-setup-step-head">
                <strong>Step 1（初回のみ）: MCP サーバーを登録する</strong>
                <span className="agent-sub">
                  登録すると、Agent が Scope
                  の画像・注釈を直接読み取り、進捗をカンバンへ自動反映します。
                </span>
              </div>
              <div className="agent-cmd-box">
                <code className="mono">{mcpRegisterSnippet}</code>
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    void copyText(
                      mcpRegisterSnippet,
                      cli === "agy"
                        ? "MCP 設定（JSON）をコピーしました。"
                        : "MCP 登録コマンドをコピーしました。",
                    )
                  }
                >
                  <ClipboardCopy size={14} />
                  コピー
                </button>
              </div>
            </div>

            <div className="agent-setup-step">
              <div className="agent-setup-step-head">
                <strong>Step 2（任意）: 開いているターミナルに直接送る</strong>
                <span className="agent-sub">
                  対象リポジトリのフォルダでこのコマンドから起動すると、開いている画面へそのまま届きます。
                </span>
              </div>
              <div className="agent-cmd-box">
                <code className="mono">{launchCmd}</code>
                <button
                  className="btn"
                  type="button"
                  onClick={() => void copyText(launchCmd, "起動コマンドをコピーしました。")}
                >
                  <ClipboardCopy size={14} />
                  コピー
                </button>
              </div>
            </div>
          </div>
        </details>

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
