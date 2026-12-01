import { ArrowLeft } from "lucide-react";
import type { Workspace } from "../../lib/workspaces";
import type { WorkspaceGalleryEntry } from "./galleryState";

export function GalleryTrashView({
  trashed,
  backHref,
  onRestore,
}: {
  trashed: WorkspaceGalleryEntry[];
  backHref: string;
  onRestore: (workspace: Workspace) => void;
}) {
  return (
    <main className="gallery-trash">
      <a className="gallery-back" href={backHref}>
        <ArrowLeft size={15} />
        ワークスペース
      </a>
      <div className="gallery-head">
        <div>
          <h1>ゴミ箱</h1>
          <span className="counter">{trashed.length}</span>
        </div>
      </div>
      {!trashed.length && <p className="empty-state">ゴミ箱は空です。</p>}
      {trashed.map(({ w, board }) => (
        <article key={w.id}>
          <div>
            <h2>{w.name}</h2>
            <p>
              {board.variants.length} 候補 · {board.marks.length} 件のフィードバック
            </p>
          </div>
          <button className="btn" aria-label={w.name + " を復元"} onClick={() => onRestore(w)}>
            復元
          </button>
        </article>
      ))}
    </main>
  );
}
