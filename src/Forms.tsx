import { useViewState } from "./WorkspaceView";
import { useEffect, useMemo, useRef, useState } from "react";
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
  Sparkles,
  Stethoscope,
  Trash2,
  Terminal,
} from "lucide-react";
import { Dialog } from "./Dialog";
import { submitAnnotation } from "./AnnotationKeys";
import {
  isOuterMark,
  letter,
  markContentFingerprint,
  names,
  validUrl,
  statusOf,
  statusLabels,
} from "./model";
import type {
  Board,
  Config,
  DiagnosticItem,
  Mark,
  Size,
  Variant,
  PageView,
  WorkStatus,
} from "./model";
import { parseBulkRoutes, routeLabel } from "./routes";
import {
  deviceOverrideKey,
  makeDiagnosticsPrompt,
  makeImage,
  makePrompt,
  makeResponsiveImage,
  makeResponsivePrompt,
  variantOverrideKey,
  type AgentCropAsset,
  type AgentImageAsset,
} from "./export";
import { matchesDevice, matchesOwnedDevice, type ResponsiveDevice } from "./responsive";
import {
  blobToBase64,
  folderName,
  sendAgentExport,
  type ConnectedAgent,
  type ExportSurfaceRecipe,
} from "./agentBridge";
import {
  parseReplaySteps,
  pwCapture,
  pwCrawlSpa,
  pwCreateSnapshot,
  pwGenerateMatrix,
  pwSaveAuth,
} from "./pwClient";
import { captureFramesFromTab } from "./tabCapture";

export function VariantForm({
  variant,
  initialMode = "single",
  defaultBaseUrl = "",
  defaultViewport = { width: 1280, height: 800 },
  onClose,
  onSave,
  onSaveMany,
  onDiscoverLinks,
  onRemove,
}: {
  variant: Variant | null;
  initialMode?: "single" | "bulk" | "playwright";
  defaultBaseUrl?: string;
  defaultViewport?: Size;
  onClose: () => void;
  onSave: (v: Variant) => void;
  onSaveMany?: (variants: Variant[], openCanvas: boolean) => void;
  onDiscoverLinks?: () => Promise<string[]> | string[];
  onRemove?: () => void;
}) {
  const [mode, setMode] = useState<"single" | "bulk" | "playwright">(
    variant ? "single" : initialMode,
  );
  const [name, setName] = useViewState(
      "variant.name." + (variant?.id ?? "new"),
      variant?.name ?? "",
    ),
    [url, setUrl] = useViewState("variant.url." + (variant?.id ?? "new"), variant?.url ?? ""),
    [asSnapshot, setAsSnapshot] = useState(Boolean(variant?.snapshot)),
    [pwBusy, setPwBusy] = useState(false),
    [pwMode, setPwMode] = useState<"matrix" | "crawl">("matrix"),
    [pwUrl, setPwUrl] = useState(defaultBaseUrl),
    [pwMaxPages, setPwMaxPages] = useState(6),
    [pwIncludeDark, setPwIncludeDark] = useState(true),
    [stepsText, setStepsText] = useState(""),
    [authJson, setAuthJson] = useState(""),
    [authMsg, setAuthMsg] = useState(""),
    [baseUrl, setBaseUrl] = useState(defaultBaseUrl),
    [bulkText, setBulkText] = useState(""),
    [openCanvas, setOpenCanvas] = useState(true),
    [discovering, setDiscovering] = useState(false),
    [discoverMsg, setDiscoverMsg] = useState(""),
    [error, setError] = useState(""),
    [stepWarning, setStepWarning] = useState<{
      candidate: Variant;
      details: string[];
    } | null>(null),
    [removing, setRemoving] = useState(false);
  const closedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      abortRef.current?.abort();
    };
  }, []);
  function handleClose() {
    closedRef.current = true;
    abortRef.current?.abort();
    onClose();
  }
  const parsed = useMemo(() => parseBulkRoutes(bulkText, baseUrl), [bulkText, baseUrl]);
  const title = variant
    ? "候補を編集"
    : mode === "playwright"
      ? "一括展開（端末・Dark / SPA 自動収集）"
      : mode === "bulk"
        ? "複数ルートを一括追加"
        : "候補を追加";
  async function saveAuthFor(targetUrl: string) {
    if (!targetUrl.trim() || !validUrl(targetUrl.trim())) {
      setAuthMsg("先に対象 URL を入力してください。");
      return;
    }
    try {
      const parsedAuth = JSON.parse(authJson);
      if (!parsedAuth || typeof parsedAuth !== "object") {
        setAuthMsg("storageState JSON の形式が正しくありません。");
        return;
      }
      const resolved = new URL(targetUrl.trim(), location.href).href;
      const saved = await pwSaveAuth(resolved, parsedAuth as Record<string, unknown>);
      setAuthMsg(`ログイン状態を保存しました (${saved.origin})`);
    } catch (e) {
      setAuthMsg(e instanceof Error ? e.message : "認証 JSON を解析できませんでした。");
    }
  }
  return (
    <Dialog title={title} onClose={handleClose}>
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
          <button
            type="button"
            role="tab"
            aria-selected={mode === "playwright"}
            onClick={() => {
              setMode("playwright");
              setError("");
            }}
          >
            <Sparkles size={14} />
            一括展開
          </button>
        </div>
      )}
      {mode === "playwright" && !variant && onSaveMany ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const target = pwUrl.trim();
            if (!target || !validUrl(target)) {
              setError("HTTP(S) の対象 URL を入力してください。");
              return;
            }
            const resolved = new URL(target, location.href).href;
            const steps = parseReplaySteps(stepsText);
            abortRef.current?.abort();
            const ac = new AbortController();
            abortRef.current = ac;
            setPwBusy(true);
            setError("");
            try {
              if (pwMode === "matrix") {
                const profiles = [
                  {
                    id: "mobile",
                    name: "Mobile (390×844)",
                    viewport: { width: 390, height: 844 },
                    colorScheme: "light" as const,
                    steps: steps.length ? steps : undefined,
                  },
                  {
                    id: "tablet",
                    name: "Tablet (820×1180)",
                    viewport: { width: 820, height: 1180 },
                    colorScheme: "light" as const,
                    steps: steps.length ? steps : undefined,
                  },
                  {
                    id: "desktop",
                    name: "Desktop (1440×900)",
                    viewport: { width: 1440, height: 900 },
                    colorScheme: "light" as const,
                    steps: steps.length ? steps : undefined,
                  },
                  ...(pwIncludeDark
                    ? [
                        {
                          id: "desktop-dark",
                          name: "Desktop Dark (1440×900)",
                          viewport: { width: 1440, height: 900 },
                          colorScheme: "dark" as const,
                          steps: steps.length ? steps : undefined,
                        },
                      ]
                    : []),
                ];
                const res = await pwGenerateMatrix({ url: resolved, profiles }, ac.signal);
                if (closedRef.current || ac.signal.aborted) return;
                const failedItems = res.items.filter((item) => item.stepErrors?.length);
                if (failedItems.length) {
                  const first = failedItems[0].stepErrors![0];
                  setError(
                    `撮影前操作の再現に失敗しました（${failedItems.length} 件: ${first.action}${first.selector ? ` ${first.selector}` : ""} — ${first.message}）。手順を確認してから再実行してください。`,
                  );
                  return;
                }
                onSaveMany(
                  res.items.map((item) => ({
                    id: crypto.randomUUID(),
                    name: item.name,
                    url: item.url,
                    colorScheme: item.snapshot.colorScheme,
                    snapshot: item.snapshot,
                  })),
                  true,
                );
              } else {
                const res = await pwCrawlSpa(
                  {
                    url: resolved,
                    maxPages: pwMaxPages,
                    maxDepth: 1,
                    viewport: defaultViewport,
                    captureSnapshots: true,
                    steps: steps.length ? steps : undefined,
                  },
                  ac.signal,
                );
                if (closedRef.current || ac.signal.aborted) return;
                if (!res.pages.length) {
                  setError("ページを取得できませんでした。URL を確認してください。");
                  return;
                }
                const failedPages = res.pages.filter((pg) => pg.stepErrors?.length);
                if (failedPages.length) {
                  const first = failedPages[0].stepErrors![0];
                  setError(
                    `撮影前操作の再現に失敗しました（${failedPages.length} ページ: ${first.action}${first.selector ? ` ${first.selector}` : ""} — ${first.message}）。手順を確認してから再実行してください。`,
                  );
                  return;
                }
                onSaveMany(
                  res.pages.map((pg) => ({
                    id: crypto.randomUUID(),
                    name: pg.title ? `${pg.title} (${routeLabel(pg.url)})` : routeLabel(pg.url),
                    url: pg.url,
                    snapshot: pg.snapshot ?? undefined,
                  })),
                  true,
                );
              }
            } catch (err) {
              if (closedRef.current || ac.signal.aborted) return;
              setError(err instanceof Error ? err.message : "一括展開に失敗しました。");
            } finally {
              if (!closedRef.current) setPwBusy(false);
            }
          }}
        >
          <div className="pw-mode-picker">
            <label className="bulk-checkbox">
              <input
                type="radio"
                name="pw-mode"
                checked={pwMode === "matrix"}
                onChange={() => setPwMode("matrix")}
              />
              マルチデバイス / Light・Dark マトリクス展開
            </label>
            <label className="bulk-checkbox">
              <input
                type="radio"
                name="pw-mode"
                checked={pwMode === "crawl"}
                onChange={() => setPwMode("crawl")}
              />
              SPA 画面遷移クロール（JS 実行後のリンクを自動収集して並べる）
            </label>
          </div>
          <label>
            対象 URL
            <input
              autoFocus
              required
              value={pwUrl}
              onChange={(e) => setPwUrl(e.target.value)}
              placeholder="http://localhost:3000"
            />
          </label>
          {pwMode === "matrix" ? (
            <label className="bulk-checkbox">
              <input
                type="checkbox"
                checked={pwIncludeDark}
                onChange={(e) => setPwIncludeDark(e.target.checked)}
              />
              Dark テーマ版も含めて展開する
            </label>
          ) : (
            <label>
              最大クロール画面数
              <input
                type="number"
                min={2}
                max={12}
                value={pwMaxPages}
                onChange={(e) =>
                  setPwMaxPages(Math.min(12, Math.max(2, Number(e.target.value) || 6)))
                }
              />
            </label>
          )}
          <details className="pw-advanced">
            <summary>詳細設定（ログイン状態・撮影前操作）</summary>
            <label>
              撮影前ステップ（任意 · 1 行 1 操作）
              <textarea
                rows={3}
                value={stepsText}
                onChange={(e) => setStepsText(e.target.value)}
                placeholder={"click #open-modal\nfill #email | user@example.com\nwait 300"}
              />
            </label>
            <label>
              ログイン状態（storageState JSON · 任意）
              <textarea
                rows={2}
                value={authJson}
                onChange={(e) => setAuthJson(e.target.value)}
                placeholder='{"cookies":[...],"origins":[...]}'
              />
            </label>
            <div className="pw-auth-row">
              <button
                type="button"
                className="btn"
                disabled={!authJson.trim()}
                onClick={() => void saveAuthFor(pwUrl)}
              >
                このオリジンのログイン状態を保存
              </button>
              {authMsg && <span className="help">{authMsg}</span>}
            </div>
          </details>
          <p className="help">
            実ブラウザで撮影・DOM マップ抽出・自動診断を行い、iframe
            不可のサイトでもそのまま注釈やレイアウト確認ができる候補として並べます。
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="btn" type="button" onClick={handleClose}>
              キャンセル
            </button>
            <button className="btn primary" disabled={pwBusy}>
              {pwBusy ? "生成中…" : "生成してキャンバスに追加"}
            </button>
          </div>
        </form>
      ) : mode === "bulk" && !variant && onSaveMany ? (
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
                        "リンクを取得できませんでした。SPA の場合は「一括展開」タブの自動収集を使うか、パスを直接入力してください。",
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
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim() || !url.trim() || !validUrl(url)) {
              setError("候補名と HTTP(S) URL またはパスを入力してください。");
              return;
            }
            const cleanUrl = url.trim();
            if (asSnapshot) {
              const steps = parseReplaySteps(stepsText);
              // Renaming an existing snapshot candidate without changing URL or adding steps preserves
              // its recorded snapshot, viewport dimensions, and colorScheme without re-capturing.
              if (variant?.snapshot && cleanUrl === variant.url && steps.length === 0) {
                onSave({
                  ...variant,
                  name: name.trim(),
                  url: cleanUrl,
                });
                return;
              }
              abortRef.current?.abort();
              const ac = new AbortController();
              abortRef.current = ac;
              setPwBusy(true);
              setError("");
              setStepWarning(null);
              try {
                const resolved = new URL(cleanUrl, location.href).href;
                const targetViewport = variant?.snapshot
                  ? { width: variant.snapshot.width, height: variant.snapshot.height }
                  : defaultViewport;
                const targetScheme = variant?.colorScheme ?? variant?.snapshot?.colorScheme;
                const created = await pwCreateSnapshot(
                  {
                    url: resolved,
                    viewport: targetViewport,
                    colorScheme: targetScheme,
                    steps: steps.length ? steps : undefined,
                  },
                  ac.signal,
                );
                if (closedRef.current || ac.signal.aborted) return;
                const candidate: Variant = {
                  ...variant,
                  id: variant?.id ?? crypto.randomUUID(),
                  name: name.trim(),
                  url: cleanUrl,
                  colorScheme: targetScheme ?? created.meta.colorScheme,
                  snapshot: created.meta,
                };
                if (created.stepErrors?.length) {
                  setStepWarning({
                    candidate,
                    details: created.stepErrors.map(
                      (se) =>
                        `ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`,
                    ),
                  });
                  return;
                }
                onSave(candidate);
              } catch (err) {
                if (closedRef.current || ac.signal.aborted) return;
                setError(
                  err instanceof Error ? err.message : "静止画＋DOM 解析の撮影に失敗しました。",
                );
              } finally {
                if (!closedRef.current) setPwBusy(false);
              }
              return;
            }
            onSave({
              ...variant,
              id: variant?.id ?? crypto.randomUUID(),
              name: name.trim(),
              url: cleanUrl,
              colorScheme: variant?.colorScheme,
              snapshot: undefined,
            });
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
          <label className="bulk-checkbox">
            <input
              type="checkbox"
              checked={asSnapshot}
              onChange={(e) => setAsSnapshot(e.target.checked)}
            />
            静止画＋DOM 解析として取り込む（iframe 不可・外部サイト対応）
          </label>
          {asSnapshot && (
            <details className="pw-advanced">
              <summary>詳細設定（ログイン状態・撮影前操作）</summary>
              <label>
                撮影前ステップ（任意 · 1 行 1 操作）
                <textarea
                  rows={2}
                  value={stepsText}
                  onChange={(e) => setStepsText(e.target.value)}
                  placeholder={"click #open-modal\nwait 300"}
                />
              </label>
              <label>
                ログイン状態（storageState JSON · 任意）
                <textarea
                  rows={2}
                  value={authJson}
                  onChange={(e) => setAuthJson(e.target.value)}
                  placeholder='{"cookies":[...],"origins":[...]}'
                />
              </label>
              <div className="pw-auth-row">
                <button
                  type="button"
                  className="btn"
                  disabled={!authJson.trim()}
                  onClick={() => void saveAuthFor(url)}
                >
                  このオリジンのログイン状態を保存
                </button>
                {authMsg && <span className="help">{authMsg}</span>}
              </div>
            </details>
          )}
          <p className="help">ページや単体コンポーネントのプレビュー URL を指定できます。</p>
          <details>
            <summary>別オリジンのアプリをライブ接続する（任意）</summary>
            <p>
              上の「静止画＋DOM 解析」を使えばスクリプト不要で取り込めます。ライブ操作しながら DOM
              解析したい場合は、対象アプリの開発用 HTML に次のタグを追加してください。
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
          {stepWarning && (
            <div role="alert" className="pw-step-warning">
              <p>
                <strong>静止画の撮影は完了しましたが、撮影前ステップの再現に失敗しました。</strong>
                手順を修正して再撮影するか、操作前の画面のまま保存できます。
              </p>
              <ul>
                {stepWarning.details.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
              <button type="button" className="btn" onClick={() => onSave(stepWarning.candidate)}>
                操作前の画面のまま保存
              </button>
            </div>
          )}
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
            <button className="btn" type="button" onClick={handleClose}>
              キャンセル
            </button>
            <button className="btn primary" disabled={pwBusy}>
              {pwBusy ? "撮影中…" : variant ? "保存" : "追加"}
            </button>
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
  snapshotDiagnostics = [],
  diagnosticsByVariant,
  diagnosticsOnly,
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
  snapshotDiagnostics?: DiagnosticItem[];
  diagnosticsByVariant?: Record<string, DiagnosticItem[]>;
  diagnosticsOnly?: { variantId: string; items: DiagnosticItem[] };
  onBindAgent?: (agentId: string | null) => Promise<void>;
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
  const [scope, setScope] = useViewState("export.scope", canResponsive ? "responsive" : "all"),
    [blob, setBlob] = useState<Blob | null>(null),
    [agentImages, setAgentImages] = useState<AgentImageAsset[]>([]),
    [crops, setCrops] = useState<AgentCropAsset[]>([]),
    [url, setUrl] = useState(""),
    [error, setError] = useState(""),
    [msg, setMsg] = useState(""),
    [sending, setSending] = useState(false),
    [capturing, setCapturing] = useState(false),
    [pwCapturing, setPwCapturing] = useState(false),
    [pwDiagnostics, setPwDiagnostics] = useState<DiagnosticItem[]>([]),
    [fallbackSurfaces, setFallbackSurfaces] = useState<string[]>([]),
    [includeDiagnostics, setIncludeDiagnostics] = useState(true),
    [tabOverrides, setTabOverrides] = useState<Map<string, string> | undefined>(undefined),
    [manualOpen, setManualOpen] = useState(false),
    [attempt, setAttempt] = useState(0);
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
  const allDiagnostics = useMemo(() => {
    const byKey = new Map<string, DiagnosticItem>();
    const out: DiagnosticItem[] = [];
    for (const d of [...scopedSnapshotDiagnostics, ...pwDiagnostics]) {
      const k = `${d.kind}\0${d.message}\0${d.selector ?? ""}`;
      const existing = byKey.get(k);
      if (existing) {
        if (d.severity === "error" && existing.severity !== "error") {
          existing.severity = "error";
        }
        if (d.variantLabels?.length) {
          const merged = new Set([...(existing.variantLabels ?? []), ...d.variantLabels]);
          existing.variantLabels = [...merged];
        }
        continue;
      }
      const copy: DiagnosticItem = {
        ...d,
        ...(d.variantLabels?.length ? { variantLabels: [...d.variantLabels] } : {}),
      };
      byKey.set(k, copy);
      out.push(copy);
    }
    return out;
  }, [scopedSnapshotDiagnostics, pwDiagnostics]);
  useEffect(() => {
    pwCaptureTokenRef.current += 1;
    setPwDiagnostics([]);
  }, [activeScope, active, devices]);
  const [views, setViews] = useState<Record<string, PageView>>({});
  const hasOuter = snapshot.marks.some(isOuterMark);
  const hasCanvas = snapshot.marks.some((m) => m.surface === "canvas");
  const includeCanvas = hasCanvas && (activeScope === "all" || activeScope === "canvas");
  const includeOuter = hasOuter && (activeScope === "all" || activeScope === "outer");
  const [outerView, setOuterView] = useState<PageView>();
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
  const includedMarks =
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
    setFallbackSurfaces([]);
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
        setBlob(result.blob);
        setAgentImages(result.agentImages);
        setCrops(result.crops);
        setViews(result.views);
        setOuterView(result.outerView);
        setFallbackSurfaces(result.fallbackSurfaces ?? []);
        if (result.diagnostics?.length) {
          setPwDiagnostics((prev) => [...prev, ...result.diagnostics]);
        }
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
    if (capturing) return;
    const token = ++pwCaptureTokenRef.current;
    setCapturing(true);
    setError("");
    setMsg("");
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
      setTabOverrides(captured);
    } catch (e) {
      if (token === pwCaptureTokenRef.current) {
        setError(e instanceof Error ? e.message : "画面キャプチャに失敗しました。");
      }
    } finally {
      setCapturing(false);
    }
  }
  async function captureWithPlaywright() {
    if (pwCapturing) return;
    const token = ++pwCaptureTokenRef.current;
    setPwCapturing(true);
    setError("");
    setMsg("");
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
      setPwDiagnostics(collected);
      setTabOverrides(nextOverrides);
      setMsg(
        `実ブラウザで撮影しました${collected.length ? `（診断 ${collected.length} 件を検出）` : ""}。`,
      );
    } catch (e) {
      if (token === pwCaptureTokenRef.current) {
        setError(e instanceof Error ? e.message : "実ブラウザ撮影に失敗しました。");
      }
    } finally {
      setPwCapturing(false);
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
      const cropRectsFor = (surfaceId: string) => {
        const entries = crops
          .filter((c) => c.surfaceId === surfaceId && c.cropRect)
          .map((c) => [c.markId, c.cropRect!] as const);
        return entries.length ? Object.fromEntries(entries) : undefined;
      };
      const recipes: ExportSurfaceRecipe[] =
        activeScope === "responsive" && activeVariant
          ? devices.map((d) => ({
              surfaceId: d.id,
              variantId: activeVariant.id,
              deviceId: d.id,
              markIds: includedMarks
                .filter((m) => matchesOwnedDevice(m, d, devices, config.viewport))
                .map((m) => m.id),
              label: d.label,
              url: views[d.id]?.href || new URL(activeVariant.url, location.href).href,
              viewport: d.size,
              scroll: views[d.id]?.scroll ?? { x: 0, y: 0 },
              colorScheme: activeVariant.colorScheme,
              cropRects: cropRectsFor(d.id),
            }))
          : variants.map((v) => {
              const hasOverride = Boolean(tabOverrides?.has(variantOverrideKey(v.id)));
              const useSnapshot = Boolean(v.snapshot && !hasOverride);
              const snapshotSteps =
                useSnapshot && v.snapshot?.steps?.length ? v.snapshot.steps : undefined;
              const targetUrl = snapshotSteps
                ? new URL(v.snapshot!.startUrl || v.url, location.href).href
                : views[v.id]?.href || new URL(v.url, location.href).href;
              return {
                surfaceId: v.id,
                variantId: v.id,
                markIds: includedMarks.filter((m) => m.variant === v.id).map((m) => m.id),
                label: v.name,
                url: targetUrl,
                viewport:
                  useSnapshot && v.snapshot
                    ? { width: v.snapshot.width, height: v.snapshot.height }
                    : config.viewport,
                scroll: views[v.id]?.scroll ?? { x: 0, y: 0 },
                colorScheme: v.colorScheme ?? (useSnapshot ? v.snapshot?.colorScheme : undefined),
                steps: snapshotSteps,
                cropRects: cropRectsFor(v.id),
              };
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
        agentId: dispatch ? boundAgent?.id : null,
      });
      onSent(
        includedIds,
        result.id,
        includedFingerprints,
        includedSourceStatuses,
        result.exportSeq,
      );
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
        {url ? (
          <div className="export-preview-wrap">
            <img className="export-preview" src={url} alt="注釈を含む比較画像" />
            {canTabCapture && (
              <div className="export-retake-group">
                <button
                  type="button"
                  className="btn export-retake-btn"
                  disabled={pwCapturing}
                  title="実ブラウザで再撮影し、Console / Network / A11y の自動診断も取得する"
                  onClick={() => void captureWithPlaywright()}
                >
                  <Sparkles size={14} />
                  {pwCapturing ? "撮影中…" : "実ブラウザで撮り直す"}
                </button>
                <button
                  type="button"
                  className="btn export-retake-btn"
                  disabled={capturing}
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
            {error ? (
              <div className="export-capture-fallback">
                <p role="alert">{error}</p>
                <div className="export-capture-actions">
                  {canTabCapture && (
                    <>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={pwCapturing}
                        onClick={() => void captureWithPlaywright()}
                      >
                        <Sparkles size={15} />
                        {pwCapturing ? "撮影中…" : "実ブラウザで撮影する"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={capturing}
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
                    onClick={() => {
                      setTabOverrides(undefined);
                      setAttempt((n) => n + 1);
                    }}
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
              onChange={(e) => setIncludeDiagnostics(e.target.checked)}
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
              <button className="btn" disabled={!blob && !error} onClick={() => copy(false)}>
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
                  onSent(includedIds, undefined, includedFingerprints);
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
