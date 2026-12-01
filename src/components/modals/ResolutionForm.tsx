import { useViewState } from "../common/WorkspaceView";
import { Dialog } from "./Dialog";
import { submitAnnotation } from "../board/AnnotationKeys";
import { names } from "../../lib/model";
import type { Mark } from "../../lib/model";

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
