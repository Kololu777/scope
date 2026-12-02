import { validUrl } from "../../lib/model";
import { pwSaveAuth, type PwStepError } from "../../lib/pwClient";

export function formatStepError(se: PwStepError, prefix = ""): string {
  const stepText = `ステップ ${se.index + 1} (${se.action}${se.selector ? " " + se.selector : ""}): ${se.message}`;
  return prefix ? `${prefix} / ${stepText}` : stepText;
}

export function PlaywrightAdvancedDetails({
  targetUrl,
  stepsText,
  onStepsChange,
  authJson,
  onAuthJsonChange,
  authMsg,
  onAuthMsgChange,
  stepsRows = 2,
  stepsPlaceholder = "click #open-modal\nwait 300",
  missingUrlMessage = "先に対象 URL を入力してください。",
  isClosedRef,
}: {
  targetUrl: string;
  stepsText: string;
  onStepsChange: (next: string) => void;
  authJson: string;
  onAuthJsonChange: (next: string) => void;
  authMsg: string;
  onAuthMsgChange: (next: string) => void;
  stepsRows?: number;
  stepsPlaceholder?: string;
  missingUrlMessage?: string;
  isClosedRef?: { current: boolean };
}) {
  async function saveAuth() {
    if (!targetUrl.trim() || !validUrl(targetUrl.trim())) {
      onAuthMsgChange(missingUrlMessage);
      return;
    }
    try {
      const parsedAuth = JSON.parse(authJson);
      if (!parsedAuth || typeof parsedAuth !== "object") {
        onAuthMsgChange("storageState JSON の形式が正しくありません。");
        return;
      }
      const resolved = new URL(targetUrl.trim(), location.href).href;
      const saved = await pwSaveAuth(resolved, parsedAuth as Record<string, unknown>);
      if (isClosedRef?.current) return;
      onAuthMsgChange(`ログイン状態を保存しました (${saved.origin})`);
    } catch (e) {
      if (isClosedRef?.current) return;
      onAuthMsgChange(e instanceof Error ? e.message : "認証 JSON を解析できませんでした。");
    }
  }

  return (
    <details className="pw-advanced">
      <summary>詳細設定（ログイン状態・撮影前操作）</summary>
      <label>
        撮影前ステップ（任意 · 1 行 1 操作）
        <textarea
          rows={stepsRows}
          value={stepsText}
          onChange={(e) => onStepsChange(e.target.value)}
          placeholder={stepsPlaceholder}
        />
      </label>
      <label>
        ログイン状態（storageState JSON · 任意）
        <textarea
          rows={2}
          value={authJson}
          onChange={(e) => onAuthJsonChange(e.target.value)}
          placeholder='{"cookies":[...],"origins":[...]}'
        />
      </label>
      <div className="pw-auth-row">
        <button
          type="button"
          className="btn"
          disabled={!authJson.trim()}
          onClick={() => void saveAuth()}
        >
          このオリジンのログイン状態を保存
        </button>
        {authMsg && <span className="help">{authMsg}</span>}
      </div>
    </details>
  );
}
