import { useRef, useState } from "react";
import { Hash } from "lucide-react";
import { Dialog } from "../modals/Dialog";
import { genreIconKey, parseGenreIcon, squareIcon, type GenreIcon } from "../../lib/genre-icons";

const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
const colors = ["#7652df", "#236f61", "#306290", "#bf6643", "#edc776", "#37404b"];
function ink(background: string) {
  const rgb = [1, 3, 5].map((i) => {
    const n = parseInt(background.slice(i, i + 2), 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? "#16151a" : "#ffffff";
}
export function GenreTile({ icon, cover }: { icon?: GenreIcon; cover?: string }) {
  const [failed, setFailed] = useState("");
  if (icon && "text" in icon) {
    const count = [...segmenter.segment(icon.text)].length;
    return (
      <span className="genre-glyph" style={{ background: icon.color, color: ink(icon.color) }}>
        <b style={{ fontSize: Math.min(62, 82 / count) + "cqw" }}>{icon.text}</b>
      </span>
    );
  }
  const image = icon?.image ?? cover;
  return image && image !== failed ? (
    <img src={image} alt="" onError={() => setFailed(image)} />
  ) : (
    <Hash aria-hidden="true" />
  );
}

export function GenreIconEditor({
  genre,
  local,
  configured,
  cover,
  onClose,
  onSave,
}: {
  genre: string;
  local?: GenreIcon;
  configured?: GenreIcon;
  cover?: string;
  onClose: () => void;
  onSave: () => void;
}) {
  const current = local ?? configured;
  const initialText =
    current && "text" in current
      ? current.text
      : ([...segmenter.segment(genre)][0]?.segment ?? "#");
  const [text, setText] = useState(initialText),
    [color, setColor] = useState(current && "color" in current ? current.color : colors[0]);
  const [image, setImage] = useState(current && "image" in current ? current.image : "");
  const [mode, setMode] = useState<"text" | "image" | "json">(
    current && "image" in current ? "image" : "text",
  );
  const [json, setJson] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const revisionRef = useRef(0);
  let draft: GenreIcon | undefined;
  if (mode === "json") {
    try {
      draft = parseGenreIcon(JSON.parse(json));
    } catch {
      /* Keep editing an incomplete definition. */
    }
  } else if (mode === "image") {
    if (image) draft = { image };
  } else if (text.trim()) draft = { text: text.trim(), color };
  function choose(next: typeof mode) {
    if (next === mode) return;
    revisionRef.current++;
    setBusy(false);
    setError("");
    if (next === "json")
      setJson(JSON.stringify(draft ?? current ?? { text: initialText, color }, null, 2));
    setMode(next);
  }
  function close() {
    revisionRef.current++;
    onClose();
  }
  async function save() {
    if (!draft || busy) return;
    const token = ++revisionRef.current;
    setBusy(true);
    setError("");
    try {
      if ("image" in draft) {
        const img = new Image();
        img.src = draft.image;
        await img.decode();
      }
      if (token !== revisionRef.current) return;
      localStorage.setItem(genreIconKey(genre), JSON.stringify(draft));
      onSave();
    } catch {
      if (token === revisionRef.current) {
        setError("画像の読み込みか保存に失敗しました。画像と空き容量を確認してください。");
        setBusy(false);
      }
    }
  }
  return (
    <Dialog title="ジャンルアイコンを編集" onClose={close}>
      <div className="icon-preview">
        <span className="genre-avatar">
          <GenreTile icon={draft} cover={cover} />
        </span>
        <strong>{genre}</strong>
      </div>
      <div className="icon-modes" role="group" aria-label="アイコンの作り方">
        {(
          [
            ["text", "文字・絵文字"],
            ["image", "画像"],
            ["json", "Agent 用 JSON"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={mode === key} onClick={() => choose(key)}>
            {label}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {mode === "text" && (
          <>
            <label>
              文字・絵文字
              <input
                autoFocus
                value={text}
                required
                onChange={(e) => setText(e.target.value)}
                placeholder="例：UI、音、🎧"
              />
            </label>
            <fieldset>
              <legend>背景色</legend>
              <div className="icon-colors">
                {colors.map((c) => (
                  <button
                    type="button"
                    key={c}
                    style={{ background: c }}
                    aria-label={"背景色 " + c}
                    aria-pressed={c === color}
                    onClick={() => setColor(c)}
                  />
                ))}
                <input
                  type="color"
                  aria-label="背景色を指定"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </div>
            </fieldset>
          </>
        )}
        {mode === "image" && (
          <label>
            アイコン画像
            <input
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const token = ++revisionRef.current;
                setError("");
                setBusy(true);
                try {
                  const data = await squareIcon(file);
                  if (token === revisionRef.current) setImage(data);
                } catch {
                  if (token === revisionRef.current) setError("この画像を読み込めませんでした。");
                } finally {
                  if (token === revisionRef.current) setBusy(false);
                }
              }}
            />
            <span className="help">中央を正方形に切り抜いて使います。</span>
          </label>
        )}
        {mode === "json" && (
          <label>
            アイコン定義
            <textarea
              autoFocus
              rows={4}
              value={json}
              onChange={(e) => setJson(e.target.value)}
              spellCheck={false}
            />
            <span className="help">
              文字は text と color（#RRGGBB）、画像は image に URL を指定します。
            </span>
            {json.trim() && !draft && (
              <span role="alert">アイコン定義の形式を確認してください。</span>
            )}
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          {local && (
            <button
              className="link icon-reset"
              type="button"
              onClick={() => {
                try {
                  revisionRef.current++;
                  localStorage.removeItem(genreIconKey(genre));
                  onSave();
                } catch {
                  setError("設定を保存できませんでした。");
                }
              }}
            >
              既定に戻す
            </button>
          )}
          <button className="btn" type="button" onClick={close}>
            キャンセル
          </button>
          <button className="btn primary" disabled={!draft || busy}>
            保存
          </button>
        </div>
      </form>
    </Dialog>
  );
}
