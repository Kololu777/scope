import type { KeyboardEvent } from "react";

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
  return (
    <span className="newline-hint">
      <kbd>Enter</kbd> 改行
    </span>
  );
}

export function AnnotationButtons({
  onCancel,
  disabled = false,
}: {
  onCancel: () => void;
  disabled?: boolean;
}) {
  const mac = /Mac|iPad|iPhone/.test(navigator.platform),
    saveKeys = (mac ? "⌘" : "Ctrl") + "+Enter";
  return (
    <div className="key-layout original">
      <div className="annotation-buttons">
        <div className="key-action">
          <button
            className="btn"
            type="button"
            aria-label="キャンセル"
            aria-keyshortcuts="Escape"
            onClick={onCancel}
          >
            キャンセル <kbd>Esc</kbd>
          </button>
        </div>
        <div className="key-action">
          <button
            className="btn primary"
            type="submit"
            disabled={disabled}
            aria-label="保存"
            aria-keyshortcuts={mac ? "Meta+Enter" : "Control+Enter"}
          >
            保存 <kbd>{saveKeys}</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
