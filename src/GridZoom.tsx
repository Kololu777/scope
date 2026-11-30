import { Minus, Plus, Scan } from "lucide-react";
const scales = [0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.25, 1.5, 2];
export function GridZoom({
  scale,
  manual,
  onChange,
}: {
  scale: number;
  manual: number | null;
  onChange: (n: number | null) => void;
}) {
  const next = scales.find((n) => n > scale + 0.005),
    prev = [...scales].reverse().find((n) => n < scale - 0.005);
  return (
    <div className="grid-zoom" role="group" aria-label="プレビューの拡大縮小">
      <button
        className="icon tiny"
        aria-label="縮小"
        disabled={prev === undefined}
        onClick={() => onChange(prev!)}
      >
        <Minus />
      </button>
      <button
        className="zoom-value"
        aria-label="原寸の100%で表示"
        title="原寸の100%で表示"
        onClick={() => onChange(1)}
      >
        {Math.round(scale * 100)}%
      </button>
      <button
        className="icon tiny"
        aria-label="拡大"
        disabled={next === undefined}
        onClick={() => onChange(next!)}
      >
        <Plus />
      </button>
      <button
        className="fit-canvas"
        aria-label="フィット"
        title="フィット"
        aria-pressed={manual === null}
        onClick={() => onChange(null)}
      >
        <Scan size={13} />
        <span className="fit-label">フィット</span>
      </button>
    </div>
  );
}
