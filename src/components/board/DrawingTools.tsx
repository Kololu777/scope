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
import type { Tool } from "../../lib/model";
import { useBoardStore } from "../../store/boardStore";
import { inspectCapabilityLabel } from "../../store/derived";

const dockTools: readonly Tool[] = ["select", "rectangle", "comment", "arrow", "ellipse"];
export const icons = {
  select: MousePointer2,
  rectangle: Square,
  comment: MessageSquare,
  arrow: ArrowUpRight,
  ellipse: Circle,
  text: Type,
};

export function DrawingTools() {
  const modal = useBoardStore((s) => s.modal);
  const annotate = useBoardStore((s) => s.annotate);
  const hand = useBoardStore((s) => s.hand);
  const inspectMode = useBoardStore((s) => s.inspectMode);
  const tool = useBoardStore((s) => s.tool);
  const tab = useBoardStore((s) => s.tab);
  const markId = useBoardStore((s) => s.markId);
  const currentId = useBoardStore((s) => s.current.id);
  const visibleMarks = useBoardStore((s) => s.visibleMarks);
  const activeInspectCap = useBoardStore((s) => s.activeInspectCap);
  const shortcuts = useBoardStore((s) => s.config.shortcuts);
  const color = useBoardStore((s) => s.color);
  const boardCanUndo = useBoardStore((s) => s.canUndo);
  const boardCanRedo = useBoardStore((s) => s.canRedo);
  const choose = useBoardStore((s) => s.chooseTool);
  const setColor = useBoardStore((s) => s.setColor);
  const toggleInspectMode = useBoardStore((s) => s.toggleInspectMode);
  const boardUndo = useBoardStore((s) => s.undo);
  const boardRedo = useBoardStore((s) => s.redo);
  const undoDraftGeometry = useBoardStore((s) => s.undoDraftGeometry);
  const redoDraftGeometry = useBoardStore((s) => s.redoDraftGeometry);
  const deleteMark = useBoardStore((s) => s.deleteMark);

  const anchoredMark = modal?.type === "mark" ? modal.mark : null;
  const adding = modal?.type === "mark" ? (modal.adding ?? null) : null;
  const activeTool = adding ?? (annotate && !hand && !inspectMode ? tool : null);
  const inspectActive = annotate && !hand && inspectMode;
  const canInspect = !anchoredMark && activeInspectCap.state === "ready";
  const inspectShortcut = shortcuts.inspect ? " (" + shortcuts.inspect.toUpperCase() + ")" : "";
  const inspectTitle = anchoredMark
    ? `要素を調べる${inspectShortcut} — 注釈の編集中は使用できません`
    : `要素を調べる${inspectShortcut} — ${inspectCapabilityLabel(activeInspectCap)}`;

  const selectedMark = visibleMarks.find(
    (m) => m.id === markId && (m.variant === null || m.variant === currentId),
  );
  const canDelete = annotate && tab === "notes" && !inspectMode && Boolean(selectedMark);
  const canUndo = modal?.type === "mark" ? (modal.geometryHistory?.length ?? 0) > 0 : boardCanUndo;
  const canRedo = modal?.type === "mark" ? (modal.geometryFuture?.length ?? 0) > 0 : boardCanRedo;
  const undo = modal?.type === "mark" ? undoDraftGeometry : boardUndo;
  const redo = modal?.type === "mark" ? redoDraftGeometry : boardRedo;

  const [palette, setPalette] = useViewState("palette", false);
  const paletteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!palette) return;
    const close = (e: PointerEvent) => {
      if (!paletteRef.current?.contains(e.target as Node)) setPalette(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [palette, setPalette]);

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
          <button
            type="button"
            className="dock-btn"
            title={inspectTitle}
            aria-label="要素を調べるツール"
            aria-pressed={inspectActive}
            disabled={!canInspect}
            onClick={toggleInspectMode}
          >
            <ScanLine />
          </button>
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
        {canDelete && selectedMark && (
          <button
            className="dock-btn remove-mark"
            title="選択した注釈を削除 (Delete)"
            aria-label="選択した注釈を削除"
            onClick={() => deleteMark(selectedMark.id)}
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
