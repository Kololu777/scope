import { useReducer, useState } from "react";
import { ArrowLeft, ImagePlus } from "lucide-react";
import { validUrl } from "../../lib/model";
import {
  parseReplaySteps,
  pwCrawlSpa,
  pwCreateSnapshot,
  pwGenerateMatrix,
  pwSaveAuth,
} from "../../lib/pwClient";
import { mergeWorkspaceRoutes, routeLabel } from "../../lib/routes";
import { normalizeGenre, thumbnail, unclassified, type LocalWorkspace } from "../../lib/workspaces";

type CaptureMode = "live" | "snapshot" | "matrix" | "crawl";

type SubmissionState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "error"; message: string }
  | { status: "stepWarning"; workspace: LocalWorkspace; details: string[] };

interface CaptureSubmissionState {
  captureMode: CaptureMode;
  submission: SubmissionState;
}

type CaptureSubmissionAction =
  | { type: "SET_CAPTURE_MODE"; captureMode: CaptureMode }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_ERROR"; message: string }
  | { type: "SUBMIT_STEP_WARNING"; workspace: LocalWorkspace; details: string[] }
  | { type: "SUBMIT_IDLE" };

const initialCaptureSubmissionState: CaptureSubmissionState = {
  captureMode: "live",
  submission: { status: "idle" },
};

function readQueryParam(key: string): string {
  return new URLSearchParams(location.search).get(key) ?? "";
}

/**
 * State machine transitions for capture mode and submission lifecycle:
 * - `SET_CAPTURE_MODE`: updates `captureMode` and atomically resets `submission` to `idle`.
 * - `SUBMIT_START`: transitions `submission` (`idle | error | stepWarning`) -> `submitting`.
 * - `SUBMIT_ERROR`: transitions `submission` -> `error` with `message`.
 * - `SUBMIT_STEP_WARNING`: transitions `submission` (`submitting`) -> `stepWarning` with `workspace` and `details`.
 * - `SUBMIT_IDLE`: resets `submission` -> `idle`.
 */
function captureSubmissionReducer(
  state: CaptureSubmissionState,
  action: CaptureSubmissionAction,
): CaptureSubmissionState {
  switch (action.type) {
    case "SET_CAPTURE_MODE":
      return {
        captureMode: action.captureMode,
        submission: { status: "idle" },
      };
    case "SUBMIT_START":
      return {
        ...state,
        submission: { status: "submitting" },
      };
    case "SUBMIT_ERROR":
      return {
        ...state,
        submission: { status: "error", message: action.message },
      };
    case "SUBMIT_STEP_WARNING":
      return {
        ...state,
        submission: {
          status: "stepWarning",
          workspace: action.workspace,
          details: action.details,
        },
      };
    case "SUBMIT_IDLE":
      return {
        ...state,
        submission: { status: "idle" },
      };
  }
}

export function GenreOptions({ genres }: { genres: string[] }) {
  return (
    <datalist id="workspace-genres">
      {genres.map((g) => (
        <option key={g} value={g} />
      ))}
    </datalist>
  );
}

export function NewWorkspace({
  genres,
  genre,
  onClose,
  onSave,
}: {
  genres: string[];
  genre: string | null;
  onClose: string;
  onSave: (w: LocalWorkspace) => Promise<void>;
}) {
  const [{ captureMode, submission }, dispatch] = useReducer(
    captureSubmissionReducer,
    initialCaptureSubmissionState,
  );
  const [name, setName] = useState(() => readQueryParam("name"));
  const [url, setUrl] = useState(() => readQueryParam("url"));
  const [description, setDescription] = useState(() => readQueryParam("description"));
  const [category, setCategory] = useState(genre ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [routesText, setRoutesText] = useState("");
  const [stepsText, setStepsText] = useState("");
  const [authJson, setAuthJson] = useState("");
  const [authMsg, setAuthMsg] = useState("");
  const isSubmitting = submission.status === "submitting";
  const parsedRoutes = mergeWorkspaceRoutes(url, routesText);
  return (
    <main className="workspace-create">
      <a className="gallery-back" href={onClose}>
        <ArrowLeft size={15} />
        ワークスペース
      </a>
      <h1>新規ワークスペース</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          if (!name.trim() || !url.trim() || !validUrl(url.trim())) {
            dispatch({
              type: "SUBMIT_ERROR",
              message: "名前とプレビュー URL を入力してください。",
            });
            return;
          }
          if (captureMode === "live" && routesText.trim() && parsedRoutes.invalid.length) {
            dispatch({
              type: "SUBMIT_ERROR",
              message: "無効なルートがあります: " + parsedRoutes.invalid[0],
            });
            return;
          }
          dispatch({ type: "SUBMIT_START" });
          try {
            const resolvedUrl = new URL(url.trim(), location.href).href;
            const steps = parseReplaySteps(stepsText);
            const cover = file ? await thumbnail(file) : undefined;
            if (captureMode === "snapshot") {
              const snap = await pwCreateSnapshot({
                url: resolvedUrl,
                viewport: { width: 1280, height: 800 },
                steps: steps.length ? steps : undefined,
              });
              const workspace: LocalWorkspace = {
                id: crypto.randomUUID(),
                name: name.trim(),
                description: description.trim(),
                url: url.trim(),
                snapshot: snap.meta,
                genre: normalizeGenre(category),
                createdAt: new Date().toISOString(),
                cover: cover ?? snap.meta.imageUrl,
              };
              if (snap.stepErrors?.length) {
                dispatch({
                  type: "SUBMIT_STEP_WARNING",
                  workspace,
                  details: snap.stepErrors.map(
                    (se) =>
                      `ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`,
                  ),
                });
                return;
              }
              await onSave(workspace);
              return;
            }
            if (captureMode === "matrix") {
              const res = await pwGenerateMatrix({
                url: resolvedUrl,
                profiles: steps.length
                  ? [
                      {
                        id: "mobile",
                        name: "Mobile (390×844)",
                        viewport: { width: 390, height: 844 },
                        colorScheme: "light",
                        steps,
                      },
                      {
                        id: "tablet",
                        name: "Tablet (820×1180)",
                        viewport: { width: 820, height: 1180 },
                        colorScheme: "light",
                        steps,
                      },
                      {
                        id: "desktop",
                        name: "Desktop (1440×900)",
                        viewport: { width: 1440, height: 900 },
                        colorScheme: "light",
                        steps,
                      },
                      {
                        id: "desktop-dark",
                        name: "Desktop Dark (1440×900)",
                        viewport: { width: 1440, height: 900 },
                        colorScheme: "dark",
                        steps,
                      },
                    ]
                  : undefined,
              });
              const routes = res.items.map((item) => ({
                name: item.name,
                url: item.url,
                snapshot: item.snapshot,
                colorScheme: item.snapshot.colorScheme,
              }));
              const workspace: LocalWorkspace = {
                id: crypto.randomUUID(),
                name: name.trim(),
                description: description.trim() || "マルチデバイス / Dark 一括比較",
                url: routes[0]?.url || url.trim(),
                routes,
                defaultView: "canvas",
                genre: normalizeGenre(category),
                createdAt: new Date().toISOString(),
                cover: cover ?? routes[0]?.snapshot?.imageUrl,
              };
              const stepDetails = res.items.flatMap((item) =>
                (item.stepErrors ?? []).map(
                  (se) =>
                    `${item.name} / ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`,
                ),
              );
              if (stepDetails.length) {
                dispatch({
                  type: "SUBMIT_STEP_WARNING",
                  workspace,
                  details: stepDetails,
                });
                return;
              }
              await onSave(workspace);
              return;
            }
            if (captureMode === "crawl") {
              const res = await pwCrawlSpa({
                url: resolvedUrl,
                maxPages: 6,
                maxDepth: 1,
                viewport: { width: 1280, height: 800 },
                captureSnapshots: true,
                steps: steps.length ? steps : undefined,
              });
              if (!res.pages.length) {
                dispatch({
                  type: "SUBMIT_ERROR",
                  message: "ページをクロールできませんでした。URL を確認してください。",
                });
                return;
              }
              const routes = res.pages.map((pg) => ({
                name: pg.title ? `${pg.title} (${routeLabel(pg.url)})` : routeLabel(pg.url),
                url: pg.url,
                snapshot: pg.snapshot ?? undefined,
              }));
              const workspace: LocalWorkspace = {
                id: crypto.randomUUID(),
                name: name.trim(),
                description: description.trim() || `SPA 自動クロール (${routes.length} 画面)`,
                url: routes[0].url,
                routes,
                defaultView: "canvas",
                genre: normalizeGenre(category),
                createdAt: new Date().toISOString(),
                cover: cover ?? routes[0]?.snapshot?.imageUrl,
              };
              const stepDetails = res.pages.flatMap((pg) =>
                (pg.stepErrors ?? []).map(
                  (se) =>
                    `${routeLabel(pg.url)} / ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`,
                ),
              );
              if (stepDetails.length) {
                dispatch({
                  type: "SUBMIT_STEP_WARNING",
                  workspace,
                  details: stepDetails,
                });
                return;
              }
              await onSave(workspace);
              return;
            }
            const routes = parsedRoutes.items.length ? parsedRoutes.items : undefined;
            await onSave({
              id: crypto.randomUUID(),
              name: name.trim(),
              description: description.trim(),
              url: routes ? routes[0].url : url.trim(),
              routes,
              defaultView: routes && routes.length > 1 ? "canvas" : undefined,
              genre: normalizeGenre(category),
              createdAt: new Date().toISOString(),
              cover,
            });
          } catch (err) {
            dispatch({
              type: "SUBMIT_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "保存できませんでした。画像やブラウザの空き容量を確認してください。",
            });
          }
        }}
      >
        <label>
          名前
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          プレビュー URL
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://localhost:3000/"
          />
        </label>
        <label>
          取り込み方法
          <select
            value={captureMode}
            onChange={(e) =>
              dispatch({
                type: "SET_CAPTURE_MODE",
                captureMode: e.target.value as CaptureMode,
              })
            }
          >
            <option value="live">ライブプレビュー（通常・iframe）</option>
            <option value="snapshot">静止画＋DOM 解析（iframe 不可・外部サイト対応）</option>
            <option value="matrix">マルチデバイス / Dark 一括比較（SP・Tablet・PC・Dark）</option>
            <option value="crawl">SPA 画面遷移を自動収集（主要画面を一括クロール）</option>
          </select>
        </label>
        {captureMode !== "live" && (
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
                onClick={async () => {
                  if (!url.trim() || !validUrl(url.trim())) {
                    setAuthMsg("先にプレビュー URL を入力してください。");
                    return;
                  }
                  try {
                    const parsed = JSON.parse(authJson);
                    const saved = await pwSaveAuth(
                      new URL(url.trim(), location.href).href,
                      parsed as Record<string, unknown>,
                    );
                    setAuthMsg(`ログイン状態を保存しました (${saved.origin})`);
                  } catch (e) {
                    setAuthMsg(
                      e instanceof Error ? e.message : "認証 JSON を解析できませんでした。",
                    );
                  }
                }}
              >
                このオリジンのログイン状態を保存
              </button>
              {authMsg && <span className="help">{authMsg}</span>}
            </div>
          </details>
        )}
        {captureMode === "live" && (
          <>
            <label>
              複数ルート（任意 · 無限キャンバスに一括配置）
              <textarea
                rows={4}
                value={routesText}
                onChange={(e) => setRoutesText(e.target.value)}
                placeholder={"/home\n/work\n/settings"}
              />
            </label>
            <p className="help">
              1 行に 1 パス（または「画面名 | /path」）を書くと、プレビュー URL
              を基準に全画面が無限キャンバスに横並びで開きます。
            </p>
            {parsedRoutes.items.length > 0 && (
              <div className="bulk-route-preview" aria-label="展開されるルート">
                <span>{parsedRoutes.items.length} 画面を無限キャンバスに横並び配置:</span>
                <div className="bulk-route-pills">
                  {parsedRoutes.items.map((r) => (
                    <code className="bulk-route-pill" key={r.url}>
                      {r.name}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        <label>
          ジャンル
          <input
            list="workspace-genres"
            placeholder={unclassified}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </label>
        <GenreOptions genres={genres} />
        <label>
          概要（任意）
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          <span className="with-icon">
            <ImagePlus size={15} />
            サムネイル（任意）
          </span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {submission.status === "error" && <p role="alert">{submission.message}</p>}
        {submission.status === "stepWarning" && (
          <div role="alert" className="pw-step-warning">
            <p>
              <strong>静止画の撮影は完了しましたが、撮影前ステップの再現に失敗しました。</strong>
              手順を修正して再撮影するか、操作前の画面のまま作成できます。
            </p>
            <ul>
              {submission.details.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
            <button
              type="button"
              className="btn"
              disabled={isSubmitting}
              onClick={async () => {
                const { workspace } = submission;
                dispatch({ type: "SUBMIT_START" });
                try {
                  await onSave(workspace);
                } catch (err) {
                  dispatch({
                    type: "SUBMIT_ERROR",
                    message:
                      err instanceof Error
                        ? err.message
                        : "保存できませんでした。画像やブラウザの空き容量を確認してください。",
                  });
                }
              }}
            >
              操作前の画面のまま作成
            </button>
          </div>
        )}
        <div className="dialog-actions">
          <a href={onClose} className="btn">
            キャンセル
          </a>
          <button disabled={isSubmitting} className="btn primary">
            {isSubmitting ? (captureMode === "live" ? "作成中…" : "撮影・作成中…") : "作成"}
          </button>
        </div>
      </form>
    </main>
  );
}
