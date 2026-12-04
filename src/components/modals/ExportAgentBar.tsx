import { useState } from "react";
import {
  ArrowRight,
  Check,
  ClipboardCopy,
  Clock,
  Download,
  Image as ImageIcon,
  Pencil,
  Plug,
  Plus,
  Settings2,
  Zap,
} from "lucide-react";
import {
  AGENT_KIND_META,
  EXECUTION_MODE_LABEL,
  JOB_STATUS_LABEL,
  folderName,
  formatBindingTarget,
  inferAgentKindClient,
  normalizePageUrlClient,
  type AgentKind,
  type ConnectedAgent,
  type DispatchJob,
  type ExecutionMode,
  type RegisteredBinding,
  type UpsertBindingInput,
} from "../../lib/agentBridge";

const AGENT_KINDS: AgentKind[] = ["agy", "claude-code", "codex"];

export function ExportAgentBar({
  boardKey,
  project,
  targetPageUrl,
  targetPageName,
  agents,
  bindings,
  selectedBinding,
  matchKind,
  boundAgent,
  queuedCount = 0,
  latestJob = null,
  onSelectBinding,
  onBindAgent,
  onRegisterBinding,
  onOpenAgent,
}: {
  boardKey: string;
  project: string;
  targetPageUrl: string;
  targetPageName: string;
  agents: ConnectedAgent[];
  bindings: RegisteredBinding[];
  selectedBinding: RegisteredBinding | null;
  matchKind: "page" | "board" | "manual" | null;
  boundAgent: ConnectedAgent | null;
  queuedCount?: number;
  latestJob?: DispatchJob | null;
  onSelectBinding?: (bindingId: string | null) => void;
  onBindAgent?: (agentId: string | null) => Promise<void>;
  onRegisterBinding?: (input: UpsertBindingInput) => Promise<RegisteredBinding>;
  onOpenAgent?: () => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [scopeKind, setScopeKind] = useState<"page" | "board">("page");
  const [agentKind, setAgentKind] = useState<AgentKind>("agy");
  const [cwd, setCwd] = useState("");
  const [label, setLabel] = useState("");
  const [executionMode, setExecutionMode] = useState<ExecutionMode>("real-cli");

  const parsedPage = normalizePageUrlClient(targetPageUrl);
  const pageShort = parsedPage
    ? `${parsedPage.origin.replace(/^https?:\/\//, "")}${parsedPage.pathPrefix === "/" ? "" : parsedPage.pathPrefix}`
    : targetPageName || project;

  function openForm(editing: RegisteredBinding | null) {
    setFormError("");
    const suggestedTui = boundAgent ?? agents[0] ?? null;
    if (editing) {
      setScopeKind(editing.target.kind);
      setAgentKind(editing.agentKind);
      setCwd(editing.cwd);
      setLabel(editing.label);
      setExecutionMode(editing.executionMode);
    } else {
      setScopeKind(parsedPage ? "page" : "board");
      const kind = suggestedTui ? inferAgentKindClient(suggestedTui.name) : "agy";
      setAgentKind(kind);
      setCwd(suggestedTui?.cwd || "");
      setLabel(
        suggestedTui?.label || `${targetPageName || project} · ${AGENT_KIND_META[kind].shortName}`,
      );
      setExecutionMode("real-cli");
    }
    setFormOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!onRegisterBinding || saving) return;
    setFormError("");
    setSaving(true);
    try {
      const target =
        scopeKind === "page" && parsedPage
          ? {
              kind: "page" as const,
              origin: parsedPage.origin,
              pathPrefix: parsedPage.pathPrefix,
              label: targetPageName || undefined,
            }
          : {
              kind: "board" as const,
              boardKey,
              project,
              workspaceUrl: typeof location !== "undefined" ? location.href : undefined,
            };
      const saved = await onRegisterBinding({
        id:
          selectedBinding && selectedBinding.target.kind === scopeKind
            ? selectedBinding.id
            : undefined,
        target,
        agentKind,
        label: label.trim() || `${AGENT_KIND_META[agentKind].shortName}`,
        cwd: cwd.trim(),
        executionMode,
      });
      onSelectBinding?.(saved.id);
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "登録に失敗しました。");
    } finally {
      setSaving(false);
    }
  }

  const isOnline = selectedBinding ? selectedBinding.presence === "online" : Boolean(boundAgent);
  const displayName = selectedBinding
    ? selectedBinding.label || AGENT_KIND_META[selectedBinding.agentKind].shortName
    : boundAgent
      ? boundAgent.label || boundAgent.name
      : "";
  const displayCwd = selectedBinding?.cwd || boundAgent?.cwd || "";
  const displayTarget = selectedBinding ? formatBindingTarget(selectedBinding.target) : pageShort;
  const targetBadgeLabel =
    selectedBinding?.target.kind === "board"
      ? "ボード"
      : selectedBinding?.target.kind === "page"
        ? "ページ"
        : parsedPage
          ? "ページ"
          : "ボード";

  const showSwitcher =
    (onSelectBinding && bindings.length > 0) ||
    (!selectedBinding && onBindAgent && agents.length > 0);

  return (
    <div
      className={
        "export-dest-box" + (isOnline ? " is-online" : selectedBinding ? " is-registered" : "")
      }
      data-scope-component="ExportDestinationBar"
    >
      <div className="export-dest-main">
        {selectedBinding || boundAgent ? (
          <div className="export-dest-route">
            <span className="dest-target-chip" title={targetPageUrl || project}>
              <span className="dest-scope-kind">{targetBadgeLabel}</span>
              <span className="dest-target-text">{displayTarget}</span>
            </span>
            <ArrowRight size={13} className="dest-arrow" />
            <span className="dest-agent-identity">
              {isOnline ? (
                <i className="agent-dot online" />
              ) : selectedBinding?.executionMode === "queue-only" ? (
                <Clock size={13} className="dest-mode-icon muted" />
              ) : (
                <Zap size={13} className="dest-mode-icon violet" />
              )}
              <strong>{displayName}</strong>
              {selectedBinding && (
                <span className="dest-kind-tag">
                  {AGENT_KIND_META[selectedBinding.agentKind].shortName}
                </span>
              )}
              {displayCwd && (
                <span className="agent-dir" title={displayCwd}>
                  {folderName(displayCwd)}
                </span>
              )}
              <span className={"dest-state-pill " + (isOnline ? "online" : "offline")}>
                {isOnline
                  ? "接続中 · すぐ送信"
                  : selectedBinding
                    ? EXECUTION_MODE_LABEL[selectedBinding.executionMode]
                    : "待機中"}
              </span>
              {queuedCount > 0 && <span className="dest-queue-pill">進行/待機 {queuedCount}</span>}
            </span>
          </div>
        ) : (
          <div className="export-dest-empty">
            <Plug size={14} />
            <div className="export-dest-empty-copy">
              <strong>ボタン 1 つで直接送る（任意）</strong>
              <span>
                <code className="dest-empty-page">{pageShort}</code> の担当フォルダと Agent
                を登録すると、コピペなしで直接送信できます。
              </span>
            </div>
          </div>
        )}

        <div className="export-dest-controls">
          {showSwitcher && onSelectBinding && bindings.length > 0 && (
            <select
              className="export-agent-select"
              aria-label="送信先 Agent を切り替え"
              value={selectedBinding?.id ?? ""}
              onChange={(e) => onSelectBinding(e.target.value || null)}
            >
              {!selectedBinding && <option value="">登録済みから選択…</option>}
              {bindings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label} ({AGENT_KIND_META[b.agentKind].shortName}
                  {b.cwd ? ` · ${folderName(b.cwd)}` : ""})
                </option>
              ))}
            </select>
          )}
          {!selectedBinding && !bindings.length && onBindAgent && agents.length > 0 && (
            <select
              className="export-agent-select"
              aria-label="起動中の Agent を選択"
              value={boundAgent?.id ?? ""}
              onChange={(e) => void onBindAgent(e.target.value || null)}
            >
              {!boundAgent && <option value="">起動中の Agent を選択…</option>}
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label || a.name}
                  {a.cwd ? ` (${folderName(a.cwd)})` : ""}
                </option>
              ))}
            </select>
          )}
          {onRegisterBinding && (
            <button
              type="button"
              className="btn dest-action-btn"
              onClick={() => (formOpen ? setFormOpen(false) : openForm(selectedBinding))}
            >
              {selectedBinding ? (
                <>
                  <Pencil size={12} />
                  編集
                </>
              ) : (
                <>
                  <Plus size={13} />
                  このページを登録
                </>
              )}
            </button>
          )}
          {onOpenAgent && (
            <button
              type="button"
              className="icon dest-manage-btn"
              title="Agent 連携・送信キューを管理"
              aria-label="Agent 連携・送信キューを管理"
              onClick={onOpenAgent}
            >
              <Settings2 size={14} />
            </button>
          )}
        </div>
      </div>

      {selectedBinding && !formOpen && (
        <div className="export-dest-meta">
          <span>
            {matchKind === "page"
              ? "ページ一致"
              : matchKind === "board"
                ? "ボード一致"
                : "手動選択"}
            {selectedBinding.cwd ? ` · ${selectedBinding.cwd}` : ""}
          </span>
        </div>
      )}

      {formOpen && (
        <form className="dest-inline-form" onSubmit={(e) => void handleSave(e)}>
          <div className="dest-form-grid">
            <label>
              対象の範囲
              <select
                value={scopeKind}
                onChange={(e) => setScopeKind(e.target.value as "page" | "board")}
              >
                {parsedPage && <option value="page">このページ ({pageShort})</option>}
                <option value="board">このボード全体 ({project})</option>
              </select>
            </label>
            <label>
              使う Agent
              <select value={agentKind} onChange={(e) => setAgentKind(e.target.value as AgentKind)}>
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
              <span className="dest-field-hint">Agent がコードを修正するリポジトリの絶対パス</span>
            </label>
            <label>
              表示名
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="例: Frontend Claude"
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
          {agents.length > 0 && !cwd && (
            <div className="dest-tui-suggest">
              <span>起動中の Agent から入力:</span>
              {agents.slice(0, 3).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="dest-suggest-chip"
                  onClick={() => {
                    if (a.cwd) setCwd(a.cwd);
                    setAgentKind(inferAgentKindClient(a.name));
                    setLabel(a.label || a.name);
                  }}
                >
                  {a.label || a.name}
                  {a.cwd ? ` (${folderName(a.cwd)})` : ""}
                </button>
              ))}
            </div>
          )}
          {formError && <p role="alert">{formError}</p>}
          <div className="dest-form-actions">
            <button type="button" className="btn" onClick={() => setFormOpen(false)}>
              キャンセル
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              <Check size={14} />
              {saving ? "保存中…" : "紐付けを保存"}
            </button>
          </div>
        </form>
      )}

      {latestJob && (
        <div className={"dest-job-strip status-" + latestJob.status} role="status">
          <div className="dest-job-head">
            <span className={"job-pill " + latestJob.status}>
              {JOB_STATUS_LABEL[latestJob.status]}
            </span>
            <strong>{latestJob.label}</strong>
            <span className="mono">
              ID: {latestJob.exportId}
              {latestJob.attempt > 0 ? ` · attempt #${latestJob.attempt}` : ""}
            </span>
            {onOpenAgent && (
              <button type="button" className="link dest-job-link" onClick={onOpenAgent}>
                キューを見る
              </button>
            )}
          </div>
          {(latestJob.replySummary || latestJob.error) && (
            <p className="dest-job-note">{latestJob.error || latestJob.replySummary}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function ExportCopyActions({
  url,
  blob,
  loading,
  primary,
  onCopy,
}: {
  url: string;
  blob: Blob | null;
  loading: boolean;
  primary: boolean;
  onCopy: (image: boolean) => void;
}) {
  const iconSize = primary ? 16 : 15;
  if (primary) {
    return (
      <>
        {url && (
          <a className="btn" href={url} download="scope-review.png">
            <Download size={iconSize} />
            PNG を保存
          </a>
        )}
        <button className="btn" disabled={loading} onClick={() => onCopy(false)}>
          <ClipboardCopy size={iconSize} />
          本文をコピー
        </button>
        <button className="btn primary" disabled={!blob} onClick={() => onCopy(true)}>
          <ImageIcon size={iconSize} />
          画像と本文をコピー
        </button>
      </>
    );
  }
  return (
    <>
      <button className="btn" disabled={!blob} onClick={() => onCopy(true)}>
        <ImageIcon size={iconSize} />
        画像と本文をコピー
      </button>
      <button className="btn" onClick={() => onCopy(false)}>
        <ClipboardCopy size={iconSize} />
        本文をコピー
      </button>
      {url && (
        <a className="btn" href={url} download="scope-review.png">
          <Download size={iconSize} />
          PNG を保存
        </a>
      )}
    </>
  );
}
