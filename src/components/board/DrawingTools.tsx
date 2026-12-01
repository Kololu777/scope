import { useViewState } from "../common/WorkspaceView";
import { useEffect, useRef } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  MessageSquare,
  MousePointer2,
  Redo2,
  ScanLine,
  Square,
  Type,
  Trash2,
  Undo2,
} from "lucide-react";
import { colors, names } from "../../lib/model";
import type { Config, Tool } from "../../lib/model";
const dockTools: readonly Tool[] = ["select", "rectangle", "comment", "arrow", "ellipse"];
export const icons = {
  select: MousePointer2,
  rectangle: Square,
  comment: MessageSquare,
  arrow: ArrowUpRight,
  ellipse: Circle,
  text: Type,
};
type Props = {
  onDelete?: () => void;
  activeTool: Tool | null;
  inspectActive?: boolean;
  canInspect?: boolean;
  inspectTitle?: string;
  onInspectToggle?: () => void;
  shortcuts: Config["shortcuts"];
  choose: (t: Tool) => void;
  color: string;
  setColor: (c: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
};
export function DrawingTools({
  onDelete,
  activeTool,
  inspectActive = false,
  canInspect = false,
  inspectTitle,
  onInspectToggle,
  shortcuts,
  choose,
  color,
  setColor,
  canUndo,
  canRedo,
  undo,
  redo,
}: Props) {
  const [palette, setPalette] = useViewState("palette", false),
    paletteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!palette) return;
    const close = (e: PointerEvent) => {
      if (!paletteRef.current?.contains(e.target as Node)) setPalette(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [palette]);
  return (
    <div
      className="tool-area"
      data-scope-component="DrawingTools"
      data-scope-source="src/DrawingTools.tsx"
    >
      <div className="tool-dock" aria-label="描画ツール">
        <div className="tool-group">
          {dockTools.map((t) => {
            const Icon = icons[t];
            return (
              <button
                key={t}
                className="dock-btn"
                title={names[t] + (shortcuts[t] ? " (" + shortcuts[t].toUpperCase() + ")" : "")}
                aria-label={names[t] + "ツール"}
                aria-pressed={activeTool === t}
                onClick={() => choose(activeTool === t ? "select" : t)}
              >
                <Icon />
              </button>
            );
          })}
          {onInspectToggle && (
            <button
              type="button"
              className="dock-btn"
              title={
                inspectTitle ??
                "要素を調べる" +
                  (shortcuts.inspect ? " (" + shortcuts.inspect.toUpperCase() + ")" : "")
              }
              aria-label="要素を調べるツール"
              aria-pressed={inspectActive}
              disabled={!canInspect}
              onClick={onInspectToggle}
            >
              <ScanLine />
            </button>
          )}
        </div>
        <i className="tool-divider" />
        <div className="palette-wrap" ref={paletteRef}>
          <button
            className="color-button"
            aria-label="描画色"
            aria-expanded={palette}
            onClick={() => setPalette(!palette)}
          >
            <i style={{ background: color }} />
            <ChevronDown size={12} />
          </button>
          {palette && (
            <div className="color-menu swatches">
              {colors.map((c, i) => (
                <button
                  key={c}
                  aria-label={["パープル", "オレンジ", "グリーン", "ピンク"][i]}
                  style={{ background: c }}
                  onClick={() => {
                    setColor(c);
                    setPalette(false);
                  }}
                >
                  {c === color && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>
        <i className="tool-divider" />
        {onDelete && (
          <button
            className="dock-btn remove-mark"
            title="選択した注釈を削除 (Delete)"
            aria-label="選択した注釈を削除"
            onClick={onDelete}
          >
            <Trash2 />
          </button>
        )}
        <button
          className="dock-btn"
          title="元に戻す"
          aria-label="元に戻す"
          disabled={!canUndo}
          onClick={undo}
        >
          <Undo2 />
        </button>
        <button
          className="dock-btn"
          title="やり直す"
          aria-label="やり直す"
          disabled={!canRedo}
          onClick={redo}
        >
          <Redo2 />
        </button>
      </div>
    </div>
  );
}
