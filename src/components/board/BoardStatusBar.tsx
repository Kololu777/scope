import { CloudUpload, Keyboard } from "lucide-react";
import { useBoardStore } from "../../store/boardStore";

export function BoardStatusBar() {
  const saved = useBoardStore((s) => s.saved);
  const variantCount = useBoardStore((s) => s.board.variants.length);
  const markCount = useBoardStore((s) => s.visibleMarks.length);
  const pwJob = useBoardStore((s) => s.pwJob);
  const setModal = useBoardStore((s) => s.setModal);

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
      <button onClick={() => setModal({ type: "keys" })}>
        <Keyboard size={14} />
        ショートカット <kbd>?</kbd>
      </button>
    </footer>
  );
}
