import { useState } from "react";
import { ArrowLeft, ImagePlus } from "lucide-react";
import { validUrl } from "../../lib/model";
import { normalizeGenre, thumbnail, unclassified, type LocalWorkspace } from "../../lib/workspaces";

function readQueryParam(key: string): string {
  return new URLSearchParams(location.search).get(key) ?? "";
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
  const [name, setName] = useState(() => readQueryParam("name"));
  const [url, setUrl] = useState(() => readQueryParam("url"));
  const [description, setDescription] = useState(() => readQueryParam("description"));
  const [category, setCategory] = useState(genre ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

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
          if (submitting) return;
          if (!name.trim() || !url.trim() || !validUrl(url.trim())) {
            setError("名前とプレビュー URL を入力してください。");
            return;
          }
          setSubmitting(true);
          setError("");
          try {
            const cover = file ? await thumbnail(file) : undefined;
            await onSave({
              id: crypto.randomUUID(),
              name: name.trim(),
              description: description.trim(),
              url: url.trim(),
              genre: normalizeGenre(category),
              createdAt: new Date().toISOString(),
              cover,
            });
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : "保存できませんでした。画像やブラウザの空き容量を確認してください。",
            );
          } finally {
            setSubmitting(false);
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
        <p className="help">
          複数画面や SPA 遷移図は、Agent から <code>scope.graph.json</code>（MCP{" "}
          <code>publish_scope_board</code>）で自動配置できます。
        </p>
        <label>
          ジャンル
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            list="workspace-genres"
            placeholder={unclassified}
          />
        </label>
        <GenreOptions genres={genres} />
        <label>
          概要（任意）
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="upload">
          <ImagePlus size={16} />
          <span>{file ? file.name : "カバー画像を追加（任意）"}</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <a className="btn" href={onClose}>
            キャンセル
          </a>
          <button className="btn primary" disabled={submitting}>
            {submitting ? "作成中…" : "作成"}
          </button>
        </div>
      </form>
    </main>
  );
}
