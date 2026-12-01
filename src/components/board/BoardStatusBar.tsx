import { CloudUpload, Keyboard } from "lucide-react";
import type { PwJobEvent } from "../../lib/pwClient";

type BoardStatusBarProps = {
  saved: boolean;
  variantCount: number;
  markCount: number;
  pwJob: PwJobEvent | null;
  onOpenShortcuts: () => void;
};

export function BoardStatusBar({
  saved,
  variantCount,
  markCount,
  pwJob,
  onOpenShortcuts,
}: BoardStatusBarProps) {
  return (
    <footer className="statusbar">
      <span>
        <CloudUpload size={14} />
        {saved ? "ローカルに保存済み" : "ブラウザに保存できません"}
      </span>
      <span className="footer-count">
        <i />
        {variantCount} 候補
        <i />
        {markCount} 注釈
        {pwJob && (pwJob.state === "Queued" || pwJob.state === "Running") && (
          <>
            <i />
            <span className="pw-status-pill">
              {pwJob.kind === "Verify"
                ? "After 検証中…"
                : pwJob.kind === "Snapshot"
                  ? "スナップショット生成中…"
                  : "実ブラウザ処理中…"}
            </span>
          </>
        )}
      </span>
      <button onClick={onOpenShortcuts}>
        <Keyboard size={14} />
        ショートカット <kbd>?</kbd>
      </button>
    </footer>
  );
}
