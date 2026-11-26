import { createContext, useContext, useId, useState } from "react";
import type { KeyboardEvent } from "react";
import { Keyboard } from "lucide-react";

export type KeyStyle = "footer" | "captions" | "guide" | "hover";
export const ShortcutStyle = createContext<KeyStyle | null>(null);

export function submitAnnotation(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (
    event.key === "Enter" &&
    (event.ctrlKey || event.metaKey) &&
    !event.nativeEvent.isComposing &&
    event.nativeEvent.keyCode !== 229
  ) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}
export function NewlineHint() {
  const mode = useContext(ShortcutStyle);
  if (mode === "footer" || mode === "guide") return null;
  return (
    <span className="newline-hint">
      <kbd>Enter</kbd> 改行
    </span>
  );
}
export function AnnotationButtons({
  onCancel,
  outlineOnly = false,
  disabled = false,
}: {
  onCancel: () => void;
  outlineOnly?: boolean;
  disabled?: boolean;
}) {
  const mode = useContext(ShortcutStyle);
  const [help, setHelp] = useState(false),
    uid = useId();
  const mac = /Mac|iPad|iPhone/.test(navigator.platform),
    saveKeys = (mac ? "⌘" : "Ctrl") + "+Enter";
  const label = outlineOnly ? "枠を保存" : "保存";
  const adjacent = mode === "captions" || mode === "hover";
  const legend = (
    <div className="key-legend" id={uid + "-guide"}>
      <span>
        改行 <kbd>Enter</kbd>
      </span>
      {!outlineOnly && (
        <span>
          保存 <kbd>{saveKeys}</kbd>
        </span>
      )}
      <span>
        取消 <kbd>Esc</kbd>
      </span>
    </div>
  );
  return (
    <div className={"key-layout " + (mode ?? "original")}>
      <div className="annotation-buttons">
        {mode === "guide" && (
          <button
            type="button"
            className="icon key-guide"
            title="キー操作"
            aria-label="キー操作"
            aria-expanded={help}
            aria-controls={uid + "-guide"}
            onClick={() => setHelp((v) => !v)}
          >
            <Keyboard size={16} />
          </button>
        )}
        <div className="key-action">
          <button
            className="btn"
            type="button"
            aria-label="キャンセル"
            aria-keyshortcuts="Escape"
            aria-describedby={adjacent ? uid + "-cancel" : undefined}
            onClick={onCancel}
          >
            キャンセル {!mode && <kbd>Esc</kbd>}
          </button>
          {adjacent && <small id={uid + "-cancel"}>Esc</small>}
        </div>
        <div className="key-action">
          <button
            className="btn primary"
            type="submit"
            disabled={disabled}
            autoFocus={outlineOnly}
            aria-label={label}
            aria-keyshortcuts={outlineOnly ? undefined : mac ? "Meta+Enter" : "Control+Enter"}
            aria-describedby={adjacent && !outlineOnly ? uid + "-save" : undefined}
          >
            {label} {!mode && !outlineOnly && <kbd>{saveKeys}</kbd>}
          </button>
          {adjacent && !outlineOnly && <small id={uid + "-save"}>{saveKeys}</small>}
        </div>
      </div>
      {(mode === "footer" || (mode === "guide" && help)) && legend}
    </div>
  );
}
