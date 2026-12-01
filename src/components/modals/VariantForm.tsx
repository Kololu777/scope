import { useViewState } from "../common/WorkspaceView";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Compass, Layers2, Sparkles, Trash2 } from "lucide-react";
import { Dialog } from "./Dialog";
import { validUrl } from "../../lib/model";
import type { Size, Variant } from "../../lib/model";
import { parseBulkRoutes, routeLabel } from "../../lib/routes";
import {
  parseReplaySteps,
  pwCrawlSpa,
  pwCreateSnapshot,
  pwGenerateMatrix,
  pwSaveAuth,
} from "../../lib/pwClient";

type VariantFormMode = "single" | "bulk" | "playwright";
type PwMode = "matrix" | "crawl";

/**
 * Mutually exclusive interaction phases for `VariantForm`.
 *
 * State transitions:
 * - `idle` -> `submitting` (`START_SUBMIT`): starts a Playwright capture, matrix, or crawl and clears `error`.
 * - `submitting` -> `idle` (`CLEAR_PHASE` | `SUBMIT_ERROR`): finishes submission or records an error.
 * - `submitting` -> `stepWarning` (`SUBMIT_STEP_WARNING`): snapshot succeeded with replay step errors; retains candidate and details for optional save-as-is.
 * - `stepWarning` -> `submitting` (`START_SUBMIT`): retries capture after editing steps.
 * - `idle` -> `discovering` (`START_DISCOVER`): discovers links from the active frame and clears `discoverMsg`.
 * - `discovering` -> `idle` (`DISCOVER_DONE` | `DISCOVER_ERROR`): completes discovery (updating `discoverMsg`) or handles failure.
 * - `idle` -> `confirmingRemove` (`ASK_REMOVE`): first click on Remove requests confirmation.
 * - `confirmingRemove` -> `idle` (`CANCEL_REMOVE` | `CLEAR_PHASE`): dismisses removal confirmation.
 * - any phase -> `idle` (`SET_MODE`): switching tabs atomically updates `mode`, clears `error`, and resets `phase` to `idle`.
 */
type VariantFormPhase =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "discovering" }
  | { status: "confirmingRemove" }
  | { status: "stepWarning"; candidate: Variant; details: string[] };

interface VariantFormFlowState {
  mode: VariantFormMode;
  phase: VariantFormPhase;
  error: string;
  discoverMsg: string;
}

type VariantFormFlowAction =
  | { type: "SET_MODE"; mode: VariantFormMode }
  | { type: "START_SUBMIT" }
  | { type: "SUBMIT_ERROR"; error: string }
  | { type: "SUBMIT_STEP_WARNING"; candidate: Variant; details: string[] }
  | { type: "START_DISCOVER" }
  | { type: "DISCOVER_DONE"; message: string }
  | { type: "DISCOVER_ERROR"; message?: string }
  | { type: "ASK_REMOVE" }
  | { type: "CANCEL_REMOVE" }
  | { type: "CLEAR_PHASE" }
  | { type: "SET_ERROR"; error: string };

const IDLE_PHASE: VariantFormPhase = { status: "idle" };

function createInitialFlowState(mode: VariantFormMode): VariantFormFlowState {
  return {
    mode,
    phase: IDLE_PHASE,
    error: "",
    discoverMsg: "",
  };
}

function variantFormFlowReducer(
  state: VariantFormFlowState,
  action: VariantFormFlowAction,
): VariantFormFlowState {
  switch (action.type) {
    case "SET_MODE":
      return {
        ...state,
        mode: action.mode,
        phase: IDLE_PHASE,
        error: "",
      };
    case "START_SUBMIT":
      return {
        ...state,
        phase: { status: "submitting" },
        error: "",
      };
    case "SUBMIT_ERROR":
      return {
        ...state,
        phase: IDLE_PHASE,
        error: action.error,
      };
    case "SUBMIT_STEP_WARNING":
      return {
        ...state,
        phase: {
          status: "stepWarning",
          candidate: action.candidate,
          details: action.details,
        },
      };
    case "START_DISCOVER":
      return {
        ...state,
        phase: { status: "discovering" },
        discoverMsg: "",
      };
    case "DISCOVER_DONE":
      return {
        ...state,
        phase: state.phase.status === "discovering" ? IDLE_PHASE : state.phase,
        discoverMsg: action.message,
      };
    case "DISCOVER_ERROR":
      return {
        ...state,
        phase: state.phase.status === "discovering" ? IDLE_PHASE : state.phase,
        discoverMsg: action.message ?? state.discoverMsg,
      };
    case "ASK_REMOVE":
      return {
        ...state,
        phase: { status: "confirmingRemove" },
      };
    case "CANCEL_REMOVE":
      return state.phase.status === "confirmingRemove" ? { ...state, phase: IDLE_PHASE } : state;
    case "CLEAR_PHASE":
      return state.phase.status === "idle" ? state : { ...state, phase: IDLE_PHASE };
    case "SET_ERROR":
      return {
        ...state,
        error: action.error,
      };
  }
}

function mergeDiscoveredLinks(current: string, found: string[]) {
  const existing = new Set(
    current
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  );
  const added = found.filter((p) => !existing.has(p));
  if (!added.length) return { next: current, addedCount: 0 };
  const prev = current.trim();
  return { next: (prev ? prev + "\n" : "") + added.join("\n"), addedCount: added.length };
}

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
  initialMode?: VariantFormMode;
  defaultBaseUrl?: string;
  defaultViewport?: Size;
  onClose: () => void;
  onSave: (v: Variant) => void;
  onSaveMany?: (variants: Variant[], openCanvas: boolean) => void;
  onDiscoverLinks?: () => Promise<string[]> | string[];
  onRemove?: () => void;
}) {
  const [name, setName] = useViewState(
    "variant.name." + (variant?.id ?? "new"),
    variant?.name ?? "",
  );
  const [url, setUrl] = useViewState("variant.url." + (variant?.id ?? "new"), variant?.url ?? "");
  const [flow, dispatch] = useReducer(
    variantFormFlowReducer,
    variant ? "single" : initialMode,
    createInitialFlowState,
  );
  const { mode, phase, error, discoverMsg } = flow;
  const [asSnapshot, setAsSnapshot] = useState(Boolean(variant?.snapshot));
  const [pwMode, setPwMode] = useState<PwMode>("matrix");
  const [pwUrl, setPwUrl] = useState(defaultBaseUrl);
  const [pwMaxPages, setPwMaxPages] = useState(6);
  const [pwIncludeDark, setPwIncludeDark] = useState(true);
  const [stepsText, setStepsText] = useState("");
  const [authJson, setAuthJson] = useState("");
  const [authMsg, setAuthMsg] = useState("");
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [bulkText, setBulkText] = useState("");
  const [openCanvas, setOpenCanvas] = useState(true);
  const pwBusy = phase.status === "submitting";
  const discovering = phase.status === "discovering";
  const removing = phase.status === "confirmingRemove";
  const stepWarning = phase.status === "stepWarning" ? phase : null;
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
      if (closedRef.current) return;
      setAuthMsg(`ログイン状態を保存しました (${saved.origin})`);
    } catch (e) {
      if (closedRef.current) return;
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
            onClick={() => dispatch({ type: "SET_MODE", mode: "single" })}
          >
            1 件追加
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            onClick={() => dispatch({ type: "SET_MODE", mode: "bulk" })}
          >
            <Layers2 size={14} />
            複数ルート一括
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "playwright"}
            onClick={() => dispatch({ type: "SET_MODE", mode: "playwright" })}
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
              dispatch({ type: "SET_ERROR", error: "HTTP(S) の対象 URL を入力してください。" });
              return;
            }
            const resolved = new URL(target, location.href).href;
            const steps = parseReplaySteps(stepsText);
            abortRef.current?.abort();
            const ac = new AbortController();
            abortRef.current = ac;
            dispatch({ type: "START_SUBMIT" });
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
                  dispatch({
                    type: "SUBMIT_ERROR",
                    error: `撮影前操作の再現に失敗しました（${failedItems.length} 件: ${first.action}${first.selector ? ` ${first.selector}` : ""} — ${first.message}）。手順を確認してから再実行してください。`,
                  });
                  return;
                }
                onSaveMany(
                  res.items.map((item) => ({
                    id: crypto.randomUUID(),
                    name: item.name,
                    url: item.url,
                    viewport: { width: item.snapshot.width, height: item.snapshot.height },
                    colorScheme: item.snapshot.colorScheme,
                    snapshot: item.snapshot,
                  })),
                  true,
                );
                if (!closedRef.current) dispatch({ type: "CLEAR_PHASE" });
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
                  dispatch({
                    type: "SUBMIT_ERROR",
                    error: "ページを取得できませんでした。URL を確認してください。",
                  });
                  return;
                }
                const failedPages = res.pages.filter((pg) => pg.stepErrors?.length);
                if (failedPages.length) {
                  const first = failedPages[0].stepErrors![0];
                  dispatch({
                    type: "SUBMIT_ERROR",
                    error: `撮影前操作の再現に失敗しました（${failedPages.length} ページ: ${first.action}${first.selector ? ` ${first.selector}` : ""} — ${first.message}）。手順を確認してから再実行してください。`,
                  });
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
                if (!closedRef.current) dispatch({ type: "CLEAR_PHASE" });
              }
            } catch (err) {
              if (closedRef.current || ac.signal.aborted) return;
              dispatch({
                type: "SUBMIT_ERROR",
                error: err instanceof Error ? err.message : "一括展開に失敗しました。",
              });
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
              dispatch({
                type: "SET_ERROR",
                error: "追加するルートや URL を 1 行以上入力してください。",
              });
              return;
            }
            if (parsed.invalid.length) {
              dispatch({
                type: "SET_ERROR",
                error: "無効なルートがあります: " + parsed.invalid[0],
              });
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
                  dispatch({ type: "START_DISCOVER" });
                  try {
                    const found = await onDiscoverLinks();
                    if (closedRef.current) return;
                    if (!found.length) {
                      dispatch({
                        type: "DISCOVER_DONE",
                        message:
                          "リンクを取得できませんでした。SPA の場合は「一括展開」タブの自動収集を使うか、パスを直接入力してください。",
                      });
                      return;
                    }
                    const { addedCount } = mergeDiscoveredLinks(bulkText, found);
                    if (!addedCount) {
                      dispatch({
                        type: "DISCOVER_DONE",
                        message: "新しいリンクはすでに一覧に含まれています。",
                      });
                      return;
                    }
                    setBulkText((prev) => mergeDiscoveredLinks(prev, found).next);
                    dispatch({
                      type: "DISCOVER_DONE",
                      message: `${addedCount} 件のリンクを読み込みました。`,
                    });
                  } catch (err) {
                    if (closedRef.current) return;
                    dispatch({
                      type: "DISCOVER_ERROR",
                      message: err instanceof Error ? err.message : undefined,
                    });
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
            <button className="btn" type="button" onClick={handleClose}>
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
              dispatch({
                type: "SET_ERROR",
                error: "候補名と HTTP(S) URL またはパスを入力してください。",
              });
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
              dispatch({ type: "START_SUBMIT" });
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
                  dispatch({
                    type: "SUBMIT_STEP_WARNING",
                    candidate,
                    details: created.stepErrors.map(
                      (se) =>
                        `ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`,
                    ),
                  });
                  return;
                }
                onSave(candidate);
                if (!closedRef.current) dispatch({ type: "CLEAR_PHASE" });
              } catch (err) {
                if (closedRef.current || ac.signal.aborted) return;
                dispatch({
                  type: "SUBMIT_ERROR",
                  error:
                    err instanceof Error ? err.message : "静止画＋DOM 解析の撮影に失敗しました。",
                });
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
                onClick={() => (removing ? onRemove() : dispatch({ type: "ASK_REMOVE" }))}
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
