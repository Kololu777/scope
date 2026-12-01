import { useState } from "react";
import { normalizeGenre, type Workspace } from "../../lib/workspaces";
import { Dialog } from "../modals/Dialog";
import { genreKey } from "./galleryState";
import { GenreOptions } from "./NewWorkspaceForm";

export function GenreForm({
  workspace,
  genres,
  current,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  genres: string[];
  current: string;
  onClose: () => void;
  onSave: () => void;
}) {
  const [name, setName] = useState(current),
    [error, setError] = useState("");
  return (
    <Dialog title="ジャンルを変更" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const normalized = normalizeGenre(name);
          if (normalized === current) {
            onSave();
            return;
          }
          try {
            localStorage.setItem(
              genreKey(workspace.id),
              JSON.stringify({ name: normalized, updatedAt: new Date().toISOString() }),
            );
            onSave();
          } catch {
            setError("ジャンルを保存できませんでした。");
          }
        }}
      >
        <label>
          {workspace.name} のジャンル
          <input
            list="workspace-genres"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <GenreOptions genres={genres} />
        {error && <p role="alert">{error}</p>}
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
