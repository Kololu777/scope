import { useState } from "react";
import { AnchoredMarkEditor } from "./RectangleEditor";
import { ShortcutStyle, type KeyStyle } from "./AnnotationKeys";
import type { Mark } from "./model";

export const keyOptions = [
  { id: "footer", name: "フッターにまとめる" },
  { id: "captions", name: "ボタンの下に添える" },
  { id: "guide", name: "ガイドを開く" },
  { id: "hover", name: "ホバーで表示" },
] as const;

export function ShortcutSample({ mode }: { mode: KeyStyle }) {
  const [open, setOpen] = useState(true);
  const [mark, setMark] = useState<Mark>({
    id: "example",
    num: 1,
    variant: "sample",
    kind: "rectangle",
    color: "#7652df",
    start: { x: 0.1, y: 0.25 },
    end: { x: 0.48, y: 0.7 },
    body: "",
  });
  const [color, setColor] = useState(mark.color);
  return (
    <ShortcutStyle.Provider value={mode}>
      <main className="key-sample">
        <div className="sample-sheet">
          <div className="sample-line" />
          <div className="sample-line" />
          <div className="sample-line" />
        </div>
        <div
          className="shape rectangle sample-selection"
          data-hit="example"
          style={{ borderColor: open ? color : mark.color }}
        >
          <span style={{ background: open ? color : mark.color }}>1</span>
        </div>
        {!open && (
          <section className="sample-result">
            <p>{mark.body || "四角形 #1"}</p>
            <button
              className="btn"
              onClick={() => {
                setColor(mark.color);
                setOpen(true);
              }}
            >
              注釈を編集
            </button>
            <a className="sample-live-link" target="_parent" href={"/?review=scope&keys=" + mode}>
              ボードで試す
            </a>
          </section>
        )}
        <div className="tool-area sample-dock" />
        {open && (
          <AnchoredMarkEditor
            mode="edge"
            mark={{ ...mark, color }}
            size={{ width: 620, height: 360 }}
            existing={false}
            onColor={setColor}
            onClose={() => setOpen(false)}
            onSave={(m) => {
              setMark(m);
              setOpen(false);
            }}
            onDelete={() => setOpen(false)}
          />
        )}
      </main>
    </ShortcutStyle.Provider>
  );
}
