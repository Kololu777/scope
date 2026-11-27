import { useViewState } from "./WorkspaceView";
import { useEffect, useMemo, useState } from "react";
import {
  Camera,
  ClipboardCopy,
  Compass,
  Download,
  Image as ImageIcon,
  Layers2,
  LoaderCircle,
  Plug,
  Send,
  Trash2,
  Terminal,
} from "lucide-react";
import { Dialog } from "./Dialog";
import { submitAnnotation } from "./AnnotationKeys";
import { isOuterMark, names, validUrl, statusOf, statusLabels } from "./model";
import type { Board, Config, Mark, Variant, PageView } from "./model";
import { parseBulkRoutes } from "./routes";
import {
  makeImage,
  makePrompt,
  makeResponsiveImage,
  makeResponsivePrompt,
  type AgentCropAsset,
  type AgentImageAsset,
} from "./export";
import { sameSize, type ResponsiveDevice } from "./responsive";
import { blobToBase64, folderName, sendAgentExport, type ConnectedAgent } from "./agentBridge";
import { captureFramesFromTab } from "./tabCapture";

export function VariantForm({
  variant,
  initialMode = "single",
  defaultBaseUrl = "",
  onClose,
  onSave,
  onSaveMany,
  onDiscoverLinks,
  onRemove,
}: {
  variant: Variant | null;
  initialMode?: "single" | "bulk";
  defaultBaseUrl?: string;
  onClose: () => void;
  onSave: (v: Variant) => void;
  onSaveMany?: (variants: Variant[], openCanvas: boolean) => void;
  onDiscoverLinks?: () => Promise<string[]> | string[];
  onRemove?: () => void;
}) {
  const [mode, setMode] = useState<"single" | "bulk">(variant ? "single" : initialMode);
  const [name, setName] = useViewState(
      "variant.name." + (variant?.id ?? "new"),
      variant?.name ?? "",
    ),
    [url, setUrl] = useViewState("variant.url." + (variant?.id ?? "new"), variant?.url ?? ""),
    [baseUrl, setBaseUrl] = useState(defaultBaseUrl),
    [bulkText, setBulkText] = useState(""),
    [openCanvas, setOpenCanvas] = useState(true),
    [discovering, setDiscovering] = useState(false),
    [discoverMsg, setDiscoverMsg] = useState(""),
    [error, setError] = useState(""),
    [removing, setRemoving] = useState(false);
  const parsed = useMemo(() => parseBulkRoutes(bulkText, baseUrl), [bulkText, baseUrl]);
  const title = variant
    ? "候補を編集"
    : mode === "bulk"
      ? "複数ルートを一括追加（ワイヤーフレーム）"
      : "候補を追加";
  return (
    <Dialog title={title} onClose={onClose}>
      {!variant && onSaveMany && (
        <div className="bulk-mode-tabs" role="tablist" aria-label="追加方法">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            onClick={() => {
              setMode("single");
              setError("");
            }}
          >
            1 件追加
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            onClick={() => {
              setMode("bulk");
              setError("");
            }}
          >
            <Layers2 size={14} />
            複数ルート一括
          </button>
        </div>
      )}
      {mode === "bulk" && !variant && onSaveMany ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!parsed.items.length) {
              setError("追加するルートや URL を 1 行以上入力してください。");
              return;
            }
            if (parsed.invalid.length) {
              setError("無効なルートがあります: " + parsed.invalid[0]);
              return;
            }
            onSaveMany(
              parsed.items.map((item) => ({
                id: crypto.randomUUID(),
                name: item.name,
                url: item.url,
              })),
              openCanvas,
            );
          }}
        >
          <label>
            ベース URL（任意）
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://localhost:3000"
            />
          </label>
          <label>
            ルート一覧（1 行に 1 つ）
            <textarea
              autoFocus
              rows={6}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={"/home\n/work\n/settings\n設定詳細 | /settings/profile"}
            />
          </label>
          {onDiscoverLinks && (
            <div className="bulk-discover-row">
              <button
                type="button"
                className="btn"
                disabled={discovering}
                onClick={async () => {
                  setDiscovering(true);
                  setDiscoverMsg("");
                  try {
                    const found = await onDiscoverLinks();
                    if (!found.length) {
                      setDiscoverMsg(
                        "リンクを取得できませんでした（別オリジンの場合は scope-bridge.js を追加するか、パスを直接入力してください）。",
                      );
                      return;
                    }
                    const existing = new Set(
                      bulkText
                        .split(/\r?\n/)
                        .map((l) => l.trim())
                        .filter(Boolean),
                    );
                    const added = found.filter((p) => !existing.has(p));
                    if (!added.length) {
                      setDiscoverMsg("新しいリンクはすでに一覧に含まれています。");
                      return;
                    }
                    setBulkText(
                      (prev) => (prev.trim() ? prev.trim() + "\n" : "") + added.join("\n"),
                    );
                    setDiscoverMsg(`${added.length} 件のリンクを読み込みました。`);
                  } finally {
                    setDiscovering(false);
                  }
                }}
              >
                <Compass size={14} />
                {discovering ? "リンクを取得中…" : "表示中ページからリンクを自動取得"}
              </button>
              {discoverMsg && <span className="help">{discoverMsg}</span>}
            </div>
          )}
          <p className="help">
            パス（<code>/home</code>）でもフル URL でも入力できます。
            <code>画面名 | /path</code> で表示名も指定できます。
          </p>
          {parsed.items.length > 0 && (
            <div className="bulk-route-preview">
              <span>{parsed.items.length} 画面を一括追加:</span>
              <div className="bulk-route-pills">
                {parsed.items.map((r) => (
                  <code className="bulk-route-pill" key={r.url}>
                    {r.name}
                  </code>
                ))}
              </div>
            </div>
          )}
          <label className="bulk-checkbox">
            <input
              type="checkbox"
              checked={openCanvas}
              onChange={(e) => setOpenCanvas(e.target.checked)}
            />
            追加後に無限キャンバスで全画面を並べて表示
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="btn" type="button" onClick={onClose}>
              キャンセル
            </button>
            <button className="btn primary" disabled={!parsed.items.length}>
              {parsed.items.length ? `${parsed.items.length} 画面を追加` : "追加"}
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !url.trim() || !validUrl(url)) {
              setError("候補名と HTTP(S) URL またはパスを入力してください。");
              return;
            }
            onSave({ id: variant?.id ?? crypto.randomUUID(), name: name.trim(), url: url.trim() });
          }}
        >
          <label>
            候補名
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
              placeholder="例：コンパクトなヘッダー"
            />
          </label>
          <label>
            プレビュー URL
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
              placeholder="http://localhost:3000/preview"
            />
          </label>
          <p className="help">ページや単体コンポーネントのプレビュー URL を指定できます。</p>
          <details>
            <summary>別オリジンのアプリと接続する</summary>
            <p>
              レイアウト解析と画像出力を使うには、対象アプリの開発用 HTML に次のタグを追加し、Scope
              からの埋め込みを許可してください。
            </p>
            <code>
              {'<script defer src="' +
                location.origin +
                '/scope-bridge.js" data-scope-origin="' +
                location.origin +
                '"></script>'}
            </code>
          </details>
          {variant && variant.url !== url && (
            <p className="help">URL を変更すると、この候補の既存の注釈は取り除かれます。</p>
          )}
          {error && <p role="alert">{error}</p>}
          {removing && <p role="alert">この候補と紐づく注釈をボードから削除します。</p>}
          <div className="dialog-actions">
            {onRemove && (
              <button
                className="danger"
                type="button"
                onClick={() => (removing ? onRemove() : setRemoving(true))}
              >
                <Trash2 size={16} />
                {removing ? "削除を確定" : "削除"}
              </button>
            )}
            <button className="btn" type="button" onClick={onClose}>
              キャンセル
            </button>
            <button className="btn primary">{variant ? "保存" : "追加"}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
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
  boundAgent = null,
  onBindAgent,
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
  boundAgent?: ConnectedAgent | null;
  onBindAgent?: (agentId: string | null) => Promise<void>;
  onOpenAgent?: () => void;
  onSent: (ids: string[]) => void;
  onClose: () => void;
}) {
  // Keep the image and text consistent after their included notes are marked as sent.
  const [snapshot] = useViewState("export.snapshot", liveBoard);
  const [filter, setFilter] = useViewState("export.filter", "todo");
  const board = useMemo(
    () => ({
      ...snapshot,
      marks: snapshot.marks.filter((m) => filter === "all" || statusOf(m) === filter),
    }),
    [snapshot, filter],
  );
  const devices = useMemo(() => responsiveList ?? [], [responsiveList]);
  const canResponsive = responsive && devices.length > 0;
  const [scope, setScope] = useViewState("export.scope", canResponsive ? "responsive" : "all"),
    [blob, setBlob] = useState<Blob | null>(null),
    [agentImages, setAgentImages] = useState<AgentImageAsset[]>([]),
    [crops, setCrops] = useState<AgentCropAsset[]>([]),
    [url, setUrl] = useState(""),
    [error, setError] = useState(""),
    [msg, setMsg] = useState(""),
    [sending, setSending] = useState(false),
    [capturing, setCapturing] = useState(false),
    [tabOverrides, setTabOverrides] = useState<Map<string, string> | undefined>(undefined),
    [manualOpen, setManualOpen] = useState(false),
    [attempt, setAttempt] = useState(0);
  const activeScope = scope === "responsive" && !canResponsive ? "all" : scope;
  const activeVariant = useMemo(
    () => board.variants.find((v) => v.id === active) ?? board.variants[0],
    [board, active],
  );
  const variants = useMemo(
    () =>
      activeScope === "all"
        ? board.variants
        : activeScope === "outer" || activeScope === "canvas" || activeScope === "responsive"
          ? []
          : board.variants.filter((v) => v.id === active),
    [board, active, activeScope],
  );
  const [views, setViews] = useState<Record<string, PageView>>({});
  const hasOuter = snapshot.marks.some(isOuterMark);
  const hasCanvas = snapshot.marks.some((m) => m.surface === "canvas");
  const includeCanvas = hasCanvas && (activeScope === "all" || activeScope === "canvas");
  const includeOuter = hasOuter && (activeScope === "all" || activeScope === "outer");
  const [outerView, setOuterView] = useState<PageView>();
  const prompt =
    activeScope === "responsive" && activeVariant
      ? makeResponsivePrompt(config, board, activeVariant, devices, views)
      : makePrompt(config, board, variants, views, includeOuter, outerView, includeCanvas);
  const includedMarks =
    activeScope === "responsive" && activeVariant
      ? board.marks.filter(
          (m) =>
            m.variant === activeVariant.id &&
            devices.some((d) => sameSize(m.viewport ?? config.viewport, d.size)),
        )
      : board.marks.filter((m) =>
          m.surface === "canvas"
            ? includeCanvas
            : m.variant === null
              ? includeOuter
              : variants.some((v) => v.id === m.variant),
        );
  const includedIds = includedMarks.map((m) => m.id);
  const pending = liveBoard.marks.some((m) => includedIds.includes(m.id) && statusOf(m) === "todo");
  useEffect(() => {
    let cancelled = false,
      objectUrl = "";
    setBlob(null);
    setAgentImages([]);
    setCrops([]);
    setViews({});
    setOuterView(undefined);
    setUrl("");
    setError("");
    setMsg("");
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
          }))
        : makeImage(
            board,
            variants,
            config.viewport,
            frames,
            includeOuter,
            includeCanvas,
            tabOverrides,
          );
    task
      .then((result) => {
        if (cancelled) return;
        setBlob(result.blob);
        setAgentImages(result.agentImages);
        setCrops(result.crops);
        setViews(result.views);
        setOuterView(result.outerView);
        objectUrl = URL.createObjectURL(result.blob);
        setUrl(objectUrl);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    board,
    config,
    devices,
    frames,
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
    if (capturing) return;
    setCapturing(true);
    setError("");
    setMsg("");
    try {
      const targetFrames = new Map<string, HTMLIFrameElement>();
      if (activeScope === "responsive" && responsiveFrames) {
        for (const d of devices) {
          const el = responsiveFrames.get(d.id);
          if (el) targetFrames.set(d.id, el);
        }
      } else {
        for (const v of variants) {
          const el = frames.get(v.id);
          if (el) targetFrames.set(v.id, el);
        }
      }
      const captured = await captureFramesFromTab(targetFrames);
      setTabOverrides(captured);
    } catch (e) {
      setError(e instanceof Error ? e.message : "画面キャプチャに失敗しました。");
    } finally {
      setCapturing(false);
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
      onSent(includedIds);
      setMsg(image ? "画像とプロンプトをコピーしました。" : "プロンプトをコピーしました。");
    } catch {
      setManualOpen(true);
      setMsg("クリップボードを利用できません。本文を選択してコピーし、PNG を添付してください。");
    }
  }
  async function sendViaMcp(dispatch: boolean) {
    if (sending) return;
    setSending(true);
    setMsg("");
    try {
      const imageBase64 = blob ? await blobToBase64(blob) : undefined;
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
        agentId: dispatch ? boundAgent?.id : null,
      });
      onSent(includedIds);
      if (dispatch && result.dispatched) {
        const label = boundAgent?.label || boundAgent?.name || "Agent";
        setMsg(`${label} に送信しました（ID: ${result.id}）。TUI が自動で動き出します。`);
      } else {
        try {
          await navigator.clipboard.writeText(result.instruction);
          setMsg(`MCP 用に保存しました（ID: ${result.id}）。呼び出し指示をコピーしました。`);
        } catch {
          setMsg(
            `MCP 用に保存しました（ID: ${result.id}）。Agent で get_export("${result.id}") を呼んでください。`,
          );
        }
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Agent への送信に失敗しました。");
    } finally {
      setSending(false);
    }
  }
  const canSend = !sending && (!!blob || !!error);
  const canTabCapture =
    activeScope === "responsive" ? Boolean(responsiveFrames?.size) : variants.length > 0;
  const agentName = boundAgent ? boundAgent.label || boundAgent.name : "";
  return (
    <Dialog title="プロンプト出力" wide onClose={onClose}>
      <div className="export-body">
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
        {url ? (
          <div className="export-preview-wrap">
            <img className="export-preview" src={url} alt="注釈を含む比較画像" />
            {canTabCapture && (
              <button
                type="button"
                className="btn export-retake-btn"
                disabled={capturing}
                title="WebGL・地図・別オリジン画面をブラウザの表示そのまま撮影し直す"
                onClick={() => void captureFromTab()}
              >
                <Camera size={14} />
                {capturing ? "撮影中…" : "このタブから撮り直す"}
              </button>
            )}
          </div>
        ) : (
          <div className="export-loading">
            {error ? (
              <div className="export-capture-fallback">
                <p role="alert">{error}</p>
                <div className="export-capture-actions">
                  {canTabCapture && (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={capturing}
                      onClick={() => void captureFromTab()}
                    >
                      <Camera size={15} />
                      {capturing ? "撮影中…" : "このタブから直接スクショを撮る"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setTabOverrides(undefined);
                      setAttempt((n) => n + 1);
                    }}
                  >
                    再試行
                  </button>
                </div>
                <span className="help">
                  別オリジンや WebGL / 地図画面も、今見えている状態のまま撮影できます。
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
        <label>
          <span className="with-icon">
            <Terminal size={15} /> Agent へのプロンプト
          </span>
          <textarea readOnly rows={4} value={prompt} />
        </label>
        <div className={"export-agent-bar" + (boundAgent ? " is-connected" : "")}>
          {boundAgent ? (
            <>
              <span className="with-icon">
                <i className={"agent-dot " + (boundAgent.busy ? "busy" : "online")} />
                <strong>{agentName}</strong>
                {boundAgent.cwd && <span className="agent-dir">{folderName(boundAgent.cwd)}</span>}
                <span className="agent-state-text">{boundAgent.busy ? "対応中" : "待機中"}</span>
              </span>
              <div className="export-agent-links">
                {agents.length > 1 && onBindAgent && (
                  <select
                    className="export-agent-select"
                    aria-label="送信先 Agent"
                    value={boundAgent.id}
                    onChange={(e) => void onBindAgent(e.target.value || null)}
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label || a.name}
                        {a.cwd ? ` (${folderName(a.cwd)})` : ""}
                      </option>
                    ))}
                  </select>
                )}
                {onOpenAgent && (
                  <button className="link" type="button" onClick={onOpenAgent}>
                    接続設定
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="with-icon agent-muted">
                <Plug size={14} />
                {agents.length ? `起動中の Agent (${agents.length})` : "TUI Agent 未接続"}
              </span>
              <div className="export-agent-links">
                {agents.length > 0 && onBindAgent && (
                  <select
                    className="export-agent-select"
                    aria-label="送信先 Agent を選択"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) void onBindAgent(e.target.value);
                    }}
                  >
                    <option value="">Agent を選んで接続…</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label || a.name}
                        {a.cwd ? ` (${folderName(a.cwd)})` : ""}
                      </option>
                    ))}
                  </select>
                )}
                {onOpenAgent && (
                  <button className="link" type="button" onClick={onOpenAgent}>
                    Agent を接続…
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <div className="export-actions">
          {boundAgent ? (
            <button
              className="btn primary"
              disabled={!canSend}
              onClick={() => void sendViaMcp(true)}
            >
              <Send size={16} />
              {sending ? "送信中…" : `${agentName} に送る`}
            </button>
          ) : (
            <>
              {url && (
                <a className="btn" href={url} download="scope-review.png">
                  <Download size={16} />
                  PNG を保存
                </a>
              )}
              <button className="btn" onClick={() => copy(false)}>
                <ClipboardCopy size={16} />
                本文をコピー
              </button>
              <button className="btn primary" disabled={!blob} onClick={() => copy(true)}>
                <ImageIcon size={16} />
                画像と本文をコピー
              </button>
            </>
          )}
        </div>
        <p className="help">
          {boundAgent
            ? "送信すると接続中の TUI が自動で動き出し、対応中・完了もカンバンに反映されます。"
            : "TUI を起動すると自動で接続されます。手動で渡す場合はそのままコピーして貼り付けてください。"}
        </p>
        <details
          className="export-manual"
          open={manualOpen}
          onToggle={(e) => setManualOpen(e.currentTarget.open)}
        >
          <summary>
            {boundAgent
              ? "手動で渡す（コピー・PNG 保存・MCP ID）"
              : "その他の出力方法（MCP ID・手動出力済み）"}
          </summary>
          <div className="export-manual-actions">
            {boundAgent && (
              <>
                <button className="btn" disabled={!blob} onClick={() => copy(true)}>
                  <ImageIcon size={15} />
                  画像と本文をコピー
                </button>
                <button className="btn" onClick={() => copy(false)}>
                  <ClipboardCopy size={15} />
                  本文をコピー
                </button>
                {url && (
                  <a className="btn" href={url} download="scope-review.png">
                    <Download size={15} />
                    PNG を保存
                  </a>
                )}
              </>
            )}
            <button
              className="btn"
              type="button"
              disabled={!canSend}
              onClick={() => void sendViaMcp(false)}
            >
              <ClipboardCopy size={15} />
              MCP 用に保存して ID をコピー
            </button>
            {pending && (
              <button
                className="link manual-handoff"
                type="button"
                onClick={() => {
                  onSent(includedIds);
                  setMsg("含まれる未出力の注釈を出力済みにしました。");
                }}
              >
                手動でコピーした内容を出力済みにする
              </button>
            )}
          </div>
        </details>
        {msg && (
          <p className="feedback-msg" role="status">
            {msg}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function ResolutionForm({
  mark,
  onSave,
  onClose,
}: {
  mark: Mark;
  onSave: (body: string) => void;
  onClose: () => void;
}) {
  const [body, setBody] = useViewState("resolution.body." + mark.id, mark.resolution?.body ?? "");
  return (
    <Dialog title="対応内容を編集" onClose={onClose}>
      <p className="review-quote">
        #{mark.num}　{mark.body || names[mark.kind]}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(body.trim());
        }}
      >
        <label>
          対応内容（任意）
          <textarea
            autoFocus
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="どのように解決しましたか？"
            onKeyDown={submitAnnotation}
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn primary">保存</button>
        </div>
      </form>
    </Dialog>
  );
}
