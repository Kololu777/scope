import { useViewState } from "../common/WorkspaceView";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Dialog } from "./Dialog";
import { validUrl } from "../../lib/model";
import type { Variant } from "../../lib/model";

export function VariantForm({
  variant,
  onClose,
  onSave,
  onRemove,
}: {
  variant: Variant | null;
  onClose: () => void;
  onSave: (v: Variant) => void;
  onRemove?: () => void;
}) {
  const [name, setName] = useViewState(
    "variant.name." + (variant?.id ?? "new"),
    variant?.name ?? "",
  );
  const [url, setUrl] = useViewState("variant.url." + (variant?.id ?? "new"), variant?.url ?? "");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);

  const title = variant ? "候補を編集" : "候補を追加";

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || !url.trim() || !validUrl(url.trim())) {
            setError("候補名と HTTP(S) の URL を入力してください。");
            return;
          }
          const cleanUrl = url.trim();
          onSave({
            ...variant,
            id: variant?.id ?? crypto.randomUUID(),
            name: name.trim(),
            url: cleanUrl,
            colorScheme: variant?.colorScheme,
            snapshot: variant?.snapshot && cleanUrl === variant.url ? variant.snapshot : undefined,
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
        <p className="help">
          複数画面・ワイヤーフレームは Agent の <code>publish_scope_board</code>（
          <code>scope.graph.json</code>）から一括登録できます。
        </p>
        <details>
          <summary>ブラウザ版で別オリジンのアプリをライブ接続する（任意）</summary>
          <p>
            Electron 版ではそのまま接続できます。ブラウザ版でライブ操作しながら DOM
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
          <button className="btn" type="button" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn primary">{variant ? "保存" : "追加"}</button>
        </div>
      </form>
    </Dialog>
  );
}
