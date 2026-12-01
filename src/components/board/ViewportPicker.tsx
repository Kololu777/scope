import { Monitor, RotateCw, Smartphone } from "lucide-react";
import type { Size } from "../../lib/model";
import { Dialog } from "../modals/Dialog";
import { useViewState } from "../common/WorkspaceView";

const portraitSizes = [
  { name: "スマホ縦", width: 390, height: 844 },
  { name: "タブレット縦", width: 820, height: 1180 },
  { name: "縦型 FHD", width: 1080, height: 1920 },
];

export function proportionalHeight(width: number, base: Size) {
  return Math.max(1, Math.min(8192, Math.round((width * base.height) / base.width)));
}
function dimensions(size: Size) {
  return size.width + " × " + size.height;
}
function key(size: Size) {
  return size.width + "x" + size.height;
}

type Props = {
  size: Size;
  base: Size;
  automatic: Size;
  width?: number;
  height?: number;
  onChange: (width?: number, height?: number) => void;
  onCustom: () => void;
};
export function ViewportPicker({
  size,
  base,
  automatic,
  width,
  height,
  onChange,
  onCustom,
}: Props) {
  const value = width === undefined ? "auto" : height === undefined ? String(width) : key(size);
  const Icon = size.height > size.width ? Smartphone : Monitor;
  const widths = [
    ...new Set([
      390,
      768,
      1024,
      1120,
      1280,
      1440,
      1920,
      base.width,
      automatic.width,
      ...(width !== undefined && height === undefined ? [width] : []),
    ]),
  ].sort((a, b) => a - b);
  return (
    <div className="viewport-picker">
      <Icon size={14} aria-hidden="true" />
      <select
        className="viewport-width"
        aria-label="プレビュー幅・高さ"
        value={value}
        onChange={(e) => {
          const choice = e.target.value;
          if (choice === "custom") onCustom();
          else if (choice === "auto") onChange();
          else {
            const [w, h] = choice.split("x").map(Number);
            onChange(w, h);
          }
        }}
      >
        <option value="auto">自動 · {dimensions(automatic)}</option>
        <optgroup label="縦長プリセット">
          {portraitSizes.map((p) => (
            <option key={key(p)} value={key(p)}>
              {p.name} · {dimensions(p)}
            </option>
          ))}
        </optgroup>
        <optgroup label="設定の縦横比で幅を変更">
          {widths.map((w) => (
            <option key={w} value={w}>
              {dimensions({ width: w, height: proportionalHeight(w, base) })}
            </option>
          ))}
        </optgroup>
        {height !== undefined && !portraitSizes.some((p) => key(p) === value) && (
          <option value={value}>指定 · {dimensions(size)}</option>
        )}
        <option value="custom">サイズを指定…</option>
      </select>
      <button
        className="icon tiny"
        type="button"
        aria-label="幅と高さを入れ替え"
        title="幅と高さを入れ替え"
        disabled={size.width === size.height}
        onClick={() => onChange(size.height, size.width)}
      >
        <RotateCw size={15} />
      </button>
    </div>
  );
}

export function ViewportForm({
  size,
  onSave,
  onClose,
}: {
  size: Size;
  onSave: (size: Size) => void;
  onClose: () => void;
}) {
  const [width, setWidth] = useViewState("viewport.width", String(size.width));
  const [height, setHeight] = useViewState("viewport.height", String(size.height));
  return (
    <Dialog title="プレビューサイズを指定" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ width: Number(width), height: Number(height) });
        }}
      >
        <div className="viewport-fields">
          <label>
            幅（px）
            <input
              autoFocus
              type="number"
              min={1}
              max={8192}
              step={1}
              required
              value={width}
              onChange={(e) => setWidth(e.target.value)}
            />
          </label>
          <label>
            高さ（px）
            <input
              type="number"
              min={1}
              max={8192}
              step={1}
              required
              value={height}
              onChange={(e) => setHeight(e.target.value)}
            />
          </label>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn primary">適用</button>
        </div>
      </form>
    </Dialog>
  );
}
