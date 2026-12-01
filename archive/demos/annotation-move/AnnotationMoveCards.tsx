import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Film,
  HelpCircle,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  MessageSquare,
} from "lucide-react";
import { moveCases, type MoveCase, type Scene } from "./annotationMoveCases";
import recordingChapters from "./annotationMoveRecordings.json";
import "./annotation-move.css";

type CardMode = "compare" | "video" | "sandbox";
type Chapter = { start: number; at: number };
const recordings: Record<string, Chapter[]> = recordingChapters;

type CardCopy = {
  badge: string;
  headline: string;
  observedBadge: (step: number, scene: Scene, escapePin: boolean) => string | null;
  expectedBadge: (step: number, scene: Scene, escapePin: boolean) => string | null;
  leftTitle: string;
  rightTitle: string;
  invariant: string;
};

const cardMeta: Record<string, CardCopy> = {
  concurrent: {
    badge: "BUG #1",
    headline: "タブAが後から離すと、タブBで確定済みの移動（+48px）が巻き戻る",
    leftTitle: "現行の挙動（バグ再現）",
    rightTitle: "期待する挙動（こうあるべき）",
    observedBadge: (step) =>
      step === 3
        ? "⚠ タブBの +48px が上書きされて 0px に消失"
        : step === 2
          ? "タブBが #1-2 を +48px で確定（タブAは未受信のまま押下中）"
          : null,
    expectedBadge: (step) =>
      step === 3
        ? "✓ #1 (+36px) だけ更新し、#1-2 (+48px) を保持"
        : step === 2
          ? "タブBの +48px がサーバーに確定"
          : null,
    invariant:
      "updateGeometry はつかんだ図形（partIndex）のみ更新し、他タブが確定済みの図形を上書きしない",
  },
  escape: {
    badge: "BUG #2",
    headline: "ドラッグ中に Esc を押してから離すと、取り消したはずの移動が保存される",
    leftTitle: "現行の挙動（バグ再現）",
    rightTitle: "期待する挙動（こうあるべき）",
    observedBadge: (step, _s, pin) =>
      step === 3
        ? "⚠ キャンセルしたのに +36px が再読込後も残る"
        : step === 2
          ? pin
            ? "Esc で編集枠だけ閉じ、ドラッグが生きている"
            : "Esc が効かず、ドラッグ継続中"
          : null,
    expectedBadge: (step) =>
      step === 3
        ? "✓ 0px のまま（マウスを離しても保存されない）"
        : step === 2
          ? "✓ Esc で即座に 0px へ戻してドラッグ終了"
          : null,
    invariant:
      "ドラッグ中の Esc で即座にプレビュー破棄・セッション終了し、後続の pointerup を無視する",
  },
  export: {
    badge: "BUG #3",
    headline: "コメントピンを別要素へ移しても、出力プロンプトの「対象」が古い要素のまま",
    leftTitle: "現行の挙動（バグ再現）",
    rightTitle: "期待する挙動（こうあるべき）",
    observedBadge: (step) =>
      step === 2 ? "⚠ 座標は「新着」なのに Agent には「ワークスペース」と渡る" : null,
    expectedBadge: (step) =>
      step === 2 ? "✓ 移動先の要素 #workspace-feed-heading を再計測して出力" : null,
    invariant: "ピン移動の確定時に移動先座標の DOM 要素を再取得し、特定不能なら古い target を外す",
  },
  capture: {
    badge: "BUG #4",
    headline: "キャプチャ喪失＋領域外でボタンを離した後、押していないマウスに図形が付いてくる",
    leftTitle: "現行の挙動（バグ再現）",
    rightTitle: "期待する挙動（こうあるべき）",
    observedBadge: (step) =>
      step === 3
        ? "⚠ ボタン未押下（buttons=0）なのに +72px まで追従"
        : step === 2
          ? "領域外で離した pointerup を取りこぼし、ドラッグ状態が残留"
          : null,
    expectedBadge: (step) =>
      step === 3
        ? "✓ マウスを戻しても図形は動かず 0px を維持"
        : step === 2
          ? "✓ lostpointercapture で即座にプレビューを破棄"
          : null,
    invariant:
      "lostpointercapture（または pointermove 時の buttons===0）でドラッグを即終了し破棄する",
  },
  foreign: {
    badge: "BUG #5",
    headline: "操作中のポインターとは別 ID の pointercancel で、ドラッグ中の移動が消える",
    leftTitle: "現行の挙動（バグ再現）",
    rightTitle: "期待する挙動（こうあるべき）",
    observedBadge: (step) =>
      step === 3
        ? "⚠ Pointer #1 を離しても 0px に戻され移動が消滅"
        : step === 2
          ? "Pointer #2 の cancel が Pointer #1 のドラッグを中断"
          : null,
    expectedBadge: (step) =>
      step === 3
        ? "✓ Pointer #1 の +36px が正常に確定"
        : step === 2
          ? "✓ 別 ID の pointercancel を無視し操作を継続"
          : null,
    invariant: "pointercancel は開始時の drag.pointerId と一致する場合のみ中断し、別 ID は無視する",
  },
  undo: {
    badge: "正常確認",
    headline: "3図形ある注釈で図形1を動かして Ctrl+Z → 3図形すべて維持したまま元に戻る",
    leftTitle: "移動直後（図形1を +36px）",
    rightTitle: "Ctrl+Z → 保存・再読込後",
    observedBadge: (step) => (step === 2 ? "✓ 図形1が 0px に復帰・3図形すべて保持" : null),
    expectedBadge: (step) => (step === 2 ? "✓ 修正済み：既存図形が消えないことを確認" : null),
    invariant:
      "編集中 Undo は直前の幾何変更だけを巻き戻し、既存の追加図形（#1-2, #1-3）を破壊しない",
  },
  margin: {
    badge: "仕様確認",
    headline:
      "キャンバスで四角形ツール選択中にカード外の余白をドラッグしたときの挙動が仕様と不一致",
    leftTitle: "案A：現行実装（既存テスト期待）",
    rightTitle: "案B：README の記述",
    observedBadge: (step) =>
      step >= 1 ? "余白ドラッグでキャンバス全体をパン移動（注釈は増えない）" : null,
    expectedBadge: (step) => (step >= 1 ? "余白ドラッグでキャンバス上に新規四角形を描画" : null),
    invariant: "テスト期待（パン）と README（余白へ描画）のどちらを正式仕様にするか決めて統一する",
  },
};

function filmCrop(id: string, step: number) {
  if (step === 0 || id === "margin") return { x: 0, y: 0, w: 1440 };
  if (id === "concurrent") return { x: 0, y: 85, w: 1060 };
  if (id === "export") return step === 1 ? { x: 0, y: 100, w: 1100 } : { x: 365, y: 255, w: 710 };
  if (id === "capture" && step === 2) return { x: 0, y: 0, w: 950 };
  if (id === "undo") return { x: 75, y: 130, w: 1000 };
  return { x: 85, y: 185, w: 890 };
}

function ScopeMiniSurface({
  id,
  scene,
  variant,
  step,
  escapePin,
}: {
  id: string;
  scene: Scene;
  variant: "observed" | "expected";
  step: number;
  escapePin: boolean;
}) {
  const isPin = id === "foreign" || id === "export" || escapePin;
  const isExport = id === "export";
  const isMargin = id === "margin";
  const dx = scene.x ?? 0;
  const dx2 = scene.second ?? 0;
  const baseLeft = 14;
  const rectLeft = baseLeft + (dx / 260) * 100;
  const rect2Left = 18 + (dx2 / 260) * 100;
  const isBugOutcome =
    variant === "observed" &&
    ((id === "concurrent" && step === 3) ||
      (id === "escape" && step >= 2) ||
      (id === "export" && step === 2) ||
      (id === "capture" && step >= 2) ||
      (id === "foreign" && step >= 2));

  const cursorX = scene.outside
    ? 92
    : isExport
      ? 27
      : baseLeft + ((scene.pointer ?? dx) / 260) * 100 + (isPin ? 3 : 13);
  const cursorY = scene.outside ? 10 : isExport ? (scene.location === "新着" ? 84 : 15) : 34;

  return (
    <div
      className={
        "amc-mini-scope" +
        (isMargin ? " is-canvas-bg" : "") +
        (scene.pan ? " is-panned" : "") +
        (isBugOutcome ? " is-bug" : variant === "expected" && step >= 2 ? " is-ok" : "")
      }
    >
      {/* Mini Scope window chrome */}
      <div className="amc-chrome">
        <span className="amc-chrome-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="amc-chrome-title">
          {id === "concurrent"
            ? step < 2
              ? "Scope — タブ A"
              : "Scope — タブ B（同期受信）"
            : isMargin
              ? "Scope — キャンバス（四角形ツール選択中）"
              : "Scope — プレビュー候補"}
        </span>
        {id === "concurrent" && (
          <span className={"amc-tab-chip" + (step >= 2 ? " tab-b" : " tab-a")}>
            {step < 2 ? "Tab A" : "Tab B"}
          </span>
        )}
        {id === "escape" && step === 2 && <kbd className="amc-key-flash">Esc 押下</kbd>}
        {id === "undo" && step === 2 && <kbd className="amc-key-flash ok">Ctrl+Z</kbd>}
        {id === "foreign" && step === 2 && (
          <span className="amc-event-chip">Pointer #2 cancel</span>
        )}
        {id === "capture" && step === 2 && (
          <span className="amc-event-chip">capture 喪失 → 領域外で離す</span>
        )}
      </div>

      {/* Stage body */}
      <div className="amc-stage">
        {isMargin ? (
          <>
            <div className="amc-margin-hint">カード外の余白</div>
            <div className="amc-mock-board-card">
              <div className="amc-mock-card-head">
                <span className="amc-letter">A</span>
                <span>Scope ワークスペース</span>
              </div>
              <div className="amc-mock-card-lines">
                <span />
                <span />
              </div>
            </div>
            {scene.outline && (
              <div
                className={"amc-rect is-new" + (scene.dragging ? " is-dragging" : "")}
                style={{ left: "10%", top: "24%", width: "34%", height: "42%" }}
              >
                <span className="amc-pin">1</span>
              </div>
            )}
            {scene.pan && <div className="amc-pan-indicator">↔ キャンバス全体がパン移動</div>}
          </>
        ) : (
          <div className="amc-page-mock">
            {/* Simulated Scope Workspace target page */}
            <div
              className={
                "amc-target-row" +
                (isExport && scene.selector === "#workspace-heading"
                  ? variant === "observed" && step === 2
                    ? " is-stale-target"
                    : " is-active-target"
                  : "")
              }
            >
              <strong>ワークスペース</strong>
              <code>#workspace-heading</code>
            </div>
            <div className="amc-target-tiles">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div
              className={
                "amc-target-row secondary" +
                (isExport && scene.selector === "#workspace-feed-heading" ? " is-good-target" : "")
              }
            >
              <strong>新着</strong>
              <code>#workspace-feed-heading</code>
            </div>

            {/* Overlay layer */}
            <div className={"amc-overlay-layer" + (id === "capture" ? " show-bounds" : "")}>
              {/* Original position ghost */}
              {!isExport && (
                <div
                  className={"amc-ghost" + (isPin ? " is-pin" : "")}
                  style={
                    isPin
                      ? { left: baseLeft + 6 + "%", top: "36%" }
                      : { left: baseLeft + "%", top: "20%", width: "26%", height: "30%" }
                  }
                >
                  <span>0px</span>
                </div>
              )}

              {/* Second shape ghost for concurrent */}
              {id === "concurrent" && (
                <>
                  <div
                    className="amc-ghost"
                    style={{ left: "18%", top: "60%", width: "26%", height: "28%" }}
                  >
                    <span>0px</span>
                  </div>
                  {variant === "observed" && step === 3 && (
                    <div
                      className="amc-lost-ghost"
                      style={{
                        left: 18 + (48 / 260) * 100 + "%",
                        top: "60%",
                        width: "26%",
                        height: "28%",
                      }}
                    >
                      <span>消えた +48px</span>
                    </div>
                  )}
                </>
              )}

              {/* Main shape or pin */}
              {isPin ? (
                <div
                  className={
                    "amc-comment-pin" +
                    (scene.dragging ? " is-dragging" : "") +
                    (isBugOutcome ? " is-alert" : "")
                  }
                  style={{
                    left: isExport ? "22%" : rectLeft + 6 + "%",
                    top: isExport ? (scene.location === "新着" ? "84%" : "15%") : "36%",
                  }}
                >
                  1
                </div>
              ) : (
                <div
                  className={
                    "amc-rect" +
                    (scene.dragging ? " is-dragging" : "") +
                    (isBugOutcome && (id === "escape" || id === "capture") ? " is-alert" : "")
                  }
                  style={{
                    left: rectLeft + "%",
                    top: "20%",
                    width: "26%",
                    height: "30%",
                  }}
                >
                  <span className="amc-pin">1</span>
                  {dx !== 0 && <span className="amc-delta">+{dx}px</span>}
                </div>
              )}

              {/* Escape comment dialog cue */}
              {id === "escape" && escapePin && step === 1 && (
                <div className="amc-mini-popover" style={{ left: "52%", top: "16%" }}>
                  <strong>コメント #1</strong>
                  <span>編集ダイアログ開</span>
                </div>
              )}
              {id === "escape" && escapePin && step === 2 && (
                <div className="amc-mini-popover closed" style={{ left: "52%", top: "16%" }}>
                  <strong>ダイアログ閉じ</strong>
                  <span>{variant === "observed" ? "※裏で移動継続中" : "※移動も破棄"}</span>
                </div>
              )}

              {/* Second shape (#1-2) for concurrent / undo */}
              {(id === "concurrent" || id === "undo") && (
                <div
                  className={
                    "amc-rect part-2" +
                    (id === "concurrent" && variant === "observed" && step === 3 ? " is-alert" : "")
                  }
                  style={{
                    left: rect2Left + "%",
                    top: "60%",
                    width: "26%",
                    height: "28%",
                  }}
                >
                  <span className="amc-pin">1-2</span>
                  <span className="amc-delta">
                    {dx2 > 0 ? `+${dx2}px` : id === "concurrent" && step === 3 ? "0px!" : "0px"}
                  </span>
                </div>
              )}

              {/* Third shape (#1-3) for undo */}
              {id === "undo" && (
                <div
                  className="amc-rect part-3"
                  style={{ left: "66%", top: "24%", width: "24%", height: "28%" }}
                >
                  <span className="amc-pin">1-3</span>
                </div>
              )}

              {/* Export mismatch visual connector */}
              {isExport && step === 2 && variant === "observed" && (
                <div className="amc-mismatch-arrow">↑ 対象だけ上のまま！</div>
              )}

              {/* Pointer indicators */}
              {(scene.dragging || scene.pointer != null || scene.outside) && (
                <div
                  className={
                    "amc-pointer" +
                    (scene.dragging && !(id === "capture" && step === 3) ? " is-pressed" : "") +
                    (id === "capture" && step === 3 ? " is-unpressed" : "")
                  }
                  style={{ left: cursorX + "%", top: cursorY + "%" }}
                >
                  <MousePointer2 size={18} />
                  {id === "foreign" && <span>#1</span>}
                  {id === "capture" && step === 3 && <span>離済</span>}
                </div>
              )}

              {/* Foreign pointer #2 cancel badge */}
              {id === "foreign" && step === 2 && (
                <div className="amc-pointer foreign-p2" style={{ left: "66%", top: "64%" }}>
                  <MousePointer2 size={16} />
                  <span>#2 cancel</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live Prompt preview strip for export bug */}
      {isExport && (
        <div
          className={
            "amc-prompt-box" +
            (step === 2 && variant === "observed" ? " is-bad" : step === 2 ? " is-good" : "")
          }
        >
          <div>
            <span>位置:</span>{" "}
            <code>
              {scene.location === "新着" ? "(210, 412) [新着]" : "(210, 118) [ワークスペース]"}
            </code>
          </div>
          <div>
            <span>対象:</span> <code>{scene.selector ?? "ドラッグ中…"}</code>
          </div>
        </div>
      )}
    </div>
  );
}

function InteractiveSandbox({ id }: { id: string }) {
  const [fixed, setFixed] = useState(false);
  const [escapePin, setEscapePin] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  // Common drag state
  const [x1, setX1] = useState(0);
  const [x2, setX2] = useState(0);
  const [dragX, setDragX] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(true);
  const [statusLog, setStatusLog] = useState(
    "図形をドラッグして現行バグと修正後の違いを体感できます。",
  );
  const startClientX = useRef(0);
  const baseX = useRef(0);
  const activePointerId = useRef<number | null>(null);
  const staleX2AtDragStart = useRef(0);

  // Export sandbox state
  const [pinY, setPinY] = useState(14);
  const [pinTarget, setPinTarget] = useState("#workspace-heading");
  const startClientY = useRef(0);
  const basePinY = useRef(14);

  // Margin sandbox state
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [drawnBox, setDrawnBox] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  const marginStart = useRef<{ x: number; y: number } | null>(null);

  // Undo sandbox history
  const [undoStack, setUndoStack] = useState<number[]>([]);

  function resetAll() {
    setX1(0);
    setX2(0);
    setDragX(null);
    setDragging(false);
    setDialogOpen(true);
    setPinY(14);
    setPinTarget("#workspace-heading");
    setPanOffset({ x: 0, y: 0 });
    setDrawnBox(null);
    setUndoStack([]);
    activePointerId.current = null;
    setStatusLog("初期状態にリセットしました。");
  }

  useEffect(() => {
    resetAll();
  }, [fixed, id, escapePin]);

  // Listen to real Escape / Ctrl+Z keys in sandbox
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (id === "escape" && e.key === "Escape" && dragging) {
        e.preventDefault();
        triggerEscape();
      }
      if (id === "undo" && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        triggerUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function triggerEscape() {
    if (!dragging) {
      setStatusLog("先に図形をドラッグした状態で Esc を押してください。");
      return;
    }
    if (fixed) {
      setDragging(false);
      setDragX(null);
      setDialogOpen(false);
      activePointerId.current = null;
      setStatusLog("✅ 修正後：Esc で即座に 0px へ戻り、ドラッグ終了（離しても保存されません）");
    } else {
      setDialogOpen(false);
      setStatusLog("⚠ 現行バグ：Esc で枠は閉じたがドラッグ状態が残存！マウスを離すと保存されます");
    }
  }

  function triggerTabBCommit() {
    setX2(48);
    setStatusLog(
      dragging
        ? "タブBが #1-2 を +48px で確定しました。今すぐ #1 のマウスを離してみてください！"
        : "タブBで #1-2 を +48px に移動しました。先に #1 をドラッグ中に押すとバグを再現できます。",
    );
  }

  function triggerForeignCancel() {
    if (!dragging) {
      setStatusLog("先にピンをドラッグしながら押してください。");
      return;
    }
    if (fixed) {
      setStatusLog(
        "✅ 修正後：Pointer #2 の cancel を無視しました。Pointer #1 の操作を継続できます！",
      );
    } else {
      setDragging(false);
      setDragX(null);
      activePointerId.current = null;
      setStatusLog("⚠ 現行バグ：別ID（Pointer #2）の cancel で操作中の移動が吹き飛びました！");
    }
  }

  function triggerCaptureLoss() {
    if (!dragging) {
      setStatusLog("先に図形をドラッグ中に押してください（または領域外で離す想定）。");
      return;
    }
    if (fixed) {
      setDragging(false);
      setDragX(null);
      activePointerId.current = null;
      setStatusLog(
        "✅ 修正後：lostpointercapture で即座にプレビュー破棄（マウスを戻しても追従しません）",
      );
    } else {
      setStatusLog(
        "⚠ 現行バグ：キャプチャ喪失＋領域外でボタンを離した扱い。ボタンを押さずにステージ上でマウスを動かしてみてください！",
      );
    }
  }

  function triggerUndo() {
    if (!undoStack.length) {
      setStatusLog("先に図形1をドラッグして動かしてから Ctrl+Z を押してください。");
      return;
    }
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setX1(prev);
    setStatusLog("✅ Ctrl+Z：図形1だけ元に戻り、図形 #1-2・#1-3 はそのまま残りました！");
  }

  function startShapeDrag(e: ReactPointerEvent<HTMLElement>) {
    e.stopPropagation();
    e.preventDefault();
    startClientX.current = e.clientX;
    baseX.current = x1;
    staleX2AtDragStart.current = x2;
    activePointerId.current = e.pointerId;
    setDragging(true);
    setDragX(x1);
    if (id === "concurrent") {
      setStatusLog("タブAで #1 をドラッグ中…「タブBで #1-2 を確定」を押してから離してください！");
    } else if (id === "escape") {
      setStatusLog(
        "ドラッグ中…押したままキーボードの Esc（または下の Esc ボタン）を押してください！",
      );
    } else if (id === "capture") {
      setStatusLog(
        "ドラッグ中…ステージの外へ出てボタンを離すか、下の「キャプチャ喪失」を押してください！",
      );
    } else if (id === "foreign") {
      setStatusLog("Pointer #1 でドラッグ中…下の「Pointer #2 cancel」を押してみてください！");
    }
  }

  function onStagePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (id === "export" && dragging) {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const nextY = Math.min(
        88,
        Math.max(10, basePinY.current + ((e.clientY - startClientY.current) / rect.height) * 100),
      );
      setPinY(nextY);
      return;
    }
    if (id === "margin" && marginStart.current) {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const dx = e.clientX - marginStart.current.x;
      const dy = e.clientY - marginStart.current.y;
      if (!fixed) {
        setPanOffset({ x: Math.max(-40, Math.min(90, dx)), y: Math.max(-25, Math.min(50, dy)) });
      } else {
        const sx = ((marginStart.current.x - rect.left) / rect.width) * 100;
        const sy = ((marginStart.current.y - rect.top) / rect.height) * 100;
        const cx = ((e.clientX - rect.left) / rect.width) * 100;
        const cy = ((e.clientY - rect.top) / rect.height) * 100;
        setDrawnBox({
          x: Math.min(sx, cx),
          y: Math.min(sy, cy),
          w: Math.abs(cx - sx),
          h: Math.abs(cy - sy),
        });
      }
      return;
    }
    if (!dragging) return;
    if (id === "capture" && e.buttons === 0 && fixed) {
      setDragging(false);
      setDragX(null);
      setStatusLog("✅ 修正後：buttons=0 を検知して追従を停止しました");
      return;
    }
    const next = Math.max(
      -20,
      Math.min(120, Math.round(baseX.current + (e.clientX - startClientX.current))),
    );
    setDragX(next);
  }

  function onStagePointerUp() {
    if (id === "margin" && marginStart.current) {
      marginStart.current = null;
      setStatusLog(
        !fixed
          ? "案A（現行）：キャンバスがパン移動しました（注釈は増えません）"
          : "案B（README）：余白に新しい四角形注釈が作成されました",
      );
      return;
    }
    if (!dragging) return;
    if (id === "export") {
      setDragging(false);
      const zone =
        pinY >= 70 ? "#workspace-feed-heading" : pinY <= 28 ? "#workspace-heading" : "(要素なし)";
      if (fixed) {
        setPinTarget(zone);
        setStatusLog(`✅ 修正後：ドロップ先の ${zone} に出力対象を更新しました`);
      } else {
        setStatusLog(
          zone !== pinTarget
            ? `⚠ 現行バグ：ピンは ${zone} にあるのに、出力対象は ${pinTarget} のまま！`
            : "ピンを下の「新着」までドラッグして離してみてください",
        );
      }
      return;
    }
    const committed = dragX ?? x1;
    setDragging(false);
    setDragX(null);
    activePointerId.current = null;
    if (id === "undo") {
      setUndoStack((s) => [...s, x1]);
      setX1(committed);
      setStatusLog(
        `図形1を ${committed >= 0 ? "+" : ""}${committed}px に確定。Ctrl+Z で戻してみてください！`,
      );
      return;
    }
    setX1(committed);
    if (id === "concurrent") {
      if (!fixed && x2 !== staleX2AtDragStart.current) {
        setX2(staleX2AtDragStart.current);
        setStatusLog(
          `⚠ 現行バグ：#1 を +${committed}px に確定した瞬間、タブBの #1-2 (+${x2}px) が ${staleX2AtDragStart.current}px に巻き戻りました！`,
        );
      } else if (fixed) {
        setStatusLog(
          `✅ 修正後：#1 (+${committed}px) だけ更新され、タブBの #1-2 (+${x2}px) が保持されました！`,
        );
      }
    } else if (id === "escape") {
      if (!fixed) {
        setStatusLog(`⚠ 現行バグ：Esc 後でも離すと +${committed}px が保存されました！`);
      }
    } else if (id === "foreign") {
      setStatusLog(`✅ #1 を +${committed}px で確定しました`);
    }
  }

  const displayX1 = dragX ?? x1;

  return (
    <div className="amc-sandbox">
      <div className="amc-sandbox-bar">
        <div className="amc-mode-switch" role="group" aria-label="シミュレーション切替">
          <button
            type="button"
            className={!fixed ? "active bad" : ""}
            onClick={() => setFixed(false)}
          >
            {id === "margin" ? "案A：現行（パン移動）" : "❌ 現行（バグあり）"}
          </button>
          <button
            type="button"
            className={fixed ? "active good" : ""}
            onClick={() => setFixed(true)}
          >
            {id === "margin" ? "案B：README（余白描画）" : "✅ 修正後（期待する挙動）"}
          </button>
        </div>
        {id === "escape" && (
          <div className="amc-mode-switch">
            <button
              type="button"
              className={!escapePin ? "active" : ""}
              onClick={() => setEscapePin(false)}
            >
              <Square size={12} /> 四角形
            </button>
            <button
              type="button"
              className={escapePin ? "active" : ""}
              onClick={() => setEscapePin(true)}
            >
              <MessageSquare size={12} /> コメント
            </button>
          </div>
        )}
        <button type="button" className="amc-mini-btn" onClick={resetAll}>
          <RotateCcw size={12} /> リセット
        </button>
      </div>

      <div
        ref={stageRef}
        className={"amc-sandbox-stage" + (id === "margin" ? " is-canvas-bg" : "")}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerDown={(e) => {
          if (id === "margin") {
            marginStart.current = { x: e.clientX, y: e.clientY };
          }
        }}
      >
        {id === "margin" ? (
          <>
            <div className="amc-margin-hint">この点線の余白をドラッグしてみてください</div>
            <div
              className="amc-mock-board-card"
              style={{ transform: `translate(${panOffset.x}px, ${panOffset.y}px)` }}
            >
              <div className="amc-mock-card-head">
                <span className="amc-letter">A</span>
                <span>Scope ワークスペース</span>
              </div>
              <div className="amc-mock-card-lines">
                <span />
                <span />
              </div>
            </div>
            {drawnBox && drawnBox.w > 1 && (
              <div
                className="amc-rect is-new"
                style={{
                  left: drawnBox.x + "%",
                  top: drawnBox.y + "%",
                  width: drawnBox.w + "%",
                  height: drawnBox.h + "%",
                }}
              >
                <span className="amc-pin">1</span>
              </div>
            )}
          </>
        ) : id === "export" ? (
          <div className="amc-page-mock sandbox-pad">
            <div
              className={
                "amc-target-row" + (pinTarget === "#workspace-heading" ? " is-active-target" : "")
              }
            >
              <strong>ワークスペース</strong>
              <code>#workspace-heading</code>
            </div>
            <div className="amc-target-tiles">
              <span />
              <span />
              <span />
            </div>
            <div
              className={
                "amc-target-row secondary" +
                (pinTarget === "#workspace-feed-heading" ? " is-good-target" : "")
              }
            >
              <strong>新着</strong>
              <code>#workspace-feed-heading</code>
            </div>
            <div
              className={"amc-comment-pin draggable" + (dragging ? " is-dragging" : "")}
              style={{ left: "24%", top: pinY + "%" }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                startClientY.current = e.clientY;
                basePinY.current = pinY;
                setDragging(true);
                setStatusLog("ピンを下の「新着」までドラッグして離してください");
              }}
            >
              1
            </div>
          </div>
        ) : (
          <div className="amc-page-mock sandbox-pad">
            <div className="amc-target-row">
              <strong>ワークスペース</strong>
              <code>ドラッグして試せます</code>
            </div>
            <div
              className={"amc-ghost" + (id === "foreign" || escapePin ? " is-pin" : "")}
              style={
                id === "foreign" || escapePin
                  ? { left: "18%", top: "40%" }
                  : { left: "12%", top: "24%", width: "24%", height: "30%" }
              }
            >
              <span>0px</span>
            </div>
            {id === "foreign" || escapePin ? (
              <div
                className={"amc-comment-pin draggable" + (dragging ? " is-dragging" : "")}
                style={{ left: `calc(18% + ${displayX1}px)`, top: "40%" }}
                onPointerDown={startShapeDrag}
              >
                1
              </div>
            ) : (
              <div
                className={"amc-rect draggable" + (dragging ? " is-dragging" : "")}
                style={{
                  left: `calc(12% + ${displayX1}px)`,
                  top: "24%",
                  width: "24%",
                  height: "30%",
                }}
                onPointerDown={startShapeDrag}
              >
                <span className="amc-pin">1</span>
                <span className="amc-delta">
                  {displayX1 >= 0 ? `+${displayX1}px` : `${displayX1}px`}
                </span>
              </div>
            )}
            {id === "escape" && escapePin && dialogOpen && (
              <div className="amc-mini-popover" style={{ left: "58%", top: "22%" }}>
                <strong>コメント #1</strong>
                <span>編集ダイアログ開</span>
              </div>
            )}
            {(id === "concurrent" || id === "undo") && (
              <div
                className="amc-rect part-2"
                style={{ left: `calc(18% + ${x2}px)`, top: "64%", width: "24%", height: "26%" }}
              >
                <span className="amc-pin">1-2</span>
                <span className="amc-delta">+{x2}px</span>
              </div>
            )}
            {id === "undo" && (
              <div
                className="amc-rect part-3"
                style={{ left: "66%", top: "26%", width: "22%", height: "26%" }}
              >
                <span className="amc-pin">1-3</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live export readout in sandbox */}
      {id === "export" && (
        <div
          className={
            "amc-prompt-box" +
            (pinY >= 70 && pinTarget !== "#workspace-feed-heading"
              ? " is-bad"
              : pinY >= 70
                ? " is-good"
                : "")
          }
        >
          <div>
            <span>現在のピン位置:</span>{" "}
            <code>
              {pinY >= 70 ? "新着エリア" : pinY <= 28 ? "ワークスペースエリア" : "空白エリア"}
            </code>
          </div>
          <div>
            <span>プロンプト出力対象:</span> <code>{pinTarget}</code>
          </div>
        </div>
      )}

      {/* Event injection triggers */}
      <div className="amc-sandbox-actions">
        {id === "concurrent" && (
          <button
            type="button"
            className="amc-trigger-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerTabBCommit();
            }}
          >
            タブBで #1-2 を +48px 確定させる
          </button>
        )}
        {id === "escape" && (
          <button
            type="button"
            className="amc-trigger-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerEscape();
            }}
          >
            ドラッグ中に Esc を押す
          </button>
        )}
        {id === "capture" && (
          <button
            type="button"
            className="amc-trigger-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerCaptureLoss();
            }}
          >
            キャプチャ喪失＋領域外で離すを再現
          </button>
        )}
        {id === "foreign" && (
          <button
            type="button"
            className="amc-trigger-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerForeignCancel();
            }}
          >
            別ポインター (#2) の pointercancel を発火
          </button>
        )}
        {id === "undo" && (
          <button type="button" className="amc-trigger-btn" onClick={triggerUndo}>
            Ctrl+Z (Undo) を実行
          </button>
        )}
        <span className="amc-sandbox-status">{statusLog}</span>
      </div>
    </div>
  );
}

export function AnnotationMoveCardPage({ id }: { id: string }) {
  const item: MoveCase = moveCases.find((c) => c.id === id) ?? moveCases[0];
  const meta = cardMeta[item.id] ?? cardMeta.concurrent;
  const last = item.steps.length - 1;
  const [mode, setMode] = useState<CardMode>("compare");
  const [step, setStep] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [escapePin, setEscapePin] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoReady, setVideoReady] = useState(false);

  const filmId = item.id === "escape" && escapePin ? "escape-comment" : item.id;
  const file = "/reviews/annotation-move/" + filmId + ".mp4";
  const chapters = recordings[filmId];
  const crop = filmCrop(filmId, step);

  // Auto-step timer in compare mode
  useEffect(() => {
    if (!playing || mode !== "compare") return;
    const timer = window.setInterval(() => {
      setStep((cur) => {
        if (cur >= last) {
          setPlaying(false);
          return last;
        }
        return cur + 1;
      });
    }, 1300);
    return () => window.clearInterval(timer);
  }, [playing, mode, last]);

  function selectStep(index: number) {
    setPlaying(false);
    setStep(index);
    const v = videoRef.current;
    if (v && mode === "video" && videoReady && chapters?.[index]) {
      v.pause();
      v.currentTime = chapters[index].at;
    }
  }

  function togglePlay() {
    if (mode === "video") {
      const v = videoRef.current;
      if (!v || !videoReady) return;
      if (!v.paused) {
        v.pause();
        setPlaying(false);
        return;
      }
      if (v.ended || step === last) {
        v.currentTime = 0;
        setStep(0);
      }
      void v.play().catch(() => {});
      setPlaying(true);
      return;
    }
    if (playing) {
      setPlaying(false);
    } else {
      setStep(0);
      setPlaying(true);
    }
  }

  const currentStep = item.steps[step];
  const observedScene =
    item.id === "undo" ? item.steps[Math.min(1, last)].observed : currentStep.observed;
  const expectedScene = currentStep.expected ?? currentStep.observed;
  const obsBadge = meta.observedBadge(step, currentStep.observed, escapePin);
  const expBadge = meta.expectedBadge(step, expectedScene, escapePin);

  return (
    <main className={"amc-card-root type-" + item.type}>
      {/* Compact Header */}
      <header className="amc-head">
        <div className="amc-head-main">
          <span className={"amc-badge " + item.type}>
            {item.type === "issue" ? (
              <AlertTriangle size={12} />
            ) : item.type === "verified" ? (
              <CheckCircle2 size={12} />
            ) : (
              <HelpCircle size={12} />
            )}
            {meta.badge}
          </span>
          <h1>{item.title}</h1>
          <p className="amc-headline">{meta.headline}</p>
        </div>
        <div className="amc-view-tabs" role="tablist" aria-label="表示切替">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "compare"}
            onClick={() => {
              setPlaying(false);
              setMode("compare");
            }}
          >
            <Sparkles size={13} />
            比較
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "sandbox"}
            onClick={() => {
              setPlaying(false);
              setMode("sandbox");
            }}
          >
            <SlidersHorizontal size={13} />
            自分で試す
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "video"}
            onClick={() => {
              setPlaying(false);
              setVideoReady(false);
              setMode("video");
            }}
          >
            <Film size={13} />
            実機録画
          </button>
        </div>
      </header>

      {/* Main Content */}
      {mode === "sandbox" ? (
        <InteractiveSandbox id={item.id} />
      ) : mode === "video" ? (
        <section className="amc-video-wrap" aria-label="Playwright 実機録画">
          <div className="amc-video-toolbar">
            <span>Chrome で実際の Scope を操作した録画（オレンジ丸＝ポインター）</span>
            {item.id === "escape" && (
              <div className="amc-mode-switch">
                <button
                  type="button"
                  className={!escapePin ? "active" : ""}
                  onClick={() => {
                    setVideoReady(false);
                    setEscapePin(false);
                  }}
                >
                  四角形
                </button>
                <button
                  type="button"
                  className={escapePin ? "active" : ""}
                  onClick={() => {
                    setVideoReady(false);
                    setEscapePin(true);
                  }}
                >
                  コメント
                </button>
              </div>
            )}
            <a href={file} target="_blank" rel="noreferrer" className="amc-full-link">
              <ExternalLink size={12} /> 全画面で開く
            </a>
          </div>
          <div className="amc-video-frame">
            <video
              key={filmId}
              ref={videoRef}
              src={file}
              preload="auto"
              muted
              playsInline
              style={{
                width: (1440 / crop.w) * 100 + "%",
                left: (-crop.x / crop.w) * 100 + "%",
                top: (-crop.y / ((crop.w * 900) / 1440)) * 100 + "%",
              }}
              onLoadedMetadata={(e) => {
                if (chapters?.[step]) e.currentTarget.currentTime = chapters[step].at;
                setVideoReady(true);
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (el.paused || el.seeking || !chapters) return;
                const next = chapters.reduce(
                  (cur, ch, idx) => (el.currentTime >= ch.start ? idx : cur),
                  0,
                );
                setStep(next);
              }}
              onEnded={() => {
                setPlaying(false);
                setStep(last);
              }}
            />
          </div>
        </section>
      ) : (
        <section className="amc-split" aria-label="現行挙動と期待挙動の比較">
          {/* Left: Observed / Bug */}
          <div className={"amc-col " + (item.type === "verified" ? "is-neutral" : "is-observed")}>
            <div className="amc-col-head">
              <strong>
                {item.type === "issue" ? "❌ " : item.type === "decision" ? "🅰 " : "① "}
                {meta.leftTitle}
              </strong>
              {item.id === "escape" && (
                <div className="amc-inline-toggle">
                  <button
                    type="button"
                    aria-pressed={!escapePin}
                    onClick={() => setEscapePin(false)}
                  >
                    四角形
                  </button>
                  <button type="button" aria-pressed={escapePin} onClick={() => setEscapePin(true)}>
                    コメント
                  </button>
                </div>
              )}
            </div>
            <ScopeMiniSurface
              id={item.id}
              scene={observedScene}
              variant="observed"
              step={step}
              escapePin={escapePin}
            />
            {obsBadge && (
              <div className={"amc-callout " + (item.type === "issue" ? "bad" : "info")}>
                {obsBadge}
              </div>
            )}
          </div>

          {/* Right: Expected */}
          <div className="amc-col is-expected">
            <div className="amc-col-head">
              <strong>
                {item.type === "decision" ? "🅱 " : "✅ "}
                {meta.rightTitle}
              </strong>
            </div>
            <ScopeMiniSurface
              id={item.id}
              scene={expectedScene}
              variant="expected"
              step={step}
              escapePin={escapePin}
            />
            {expBadge && <div className="amc-callout good">{expBadge}</div>}
          </div>
        </section>
      )}

      {/* Timeline Scrubber (for compare & video modes) */}
      {mode !== "sandbox" && (
        <footer className="amc-footer">
          <div className="amc-scrubber">
            <button type="button" className="amc-play-btn" onClick={togglePlay}>
              {playing ? <Pause size={13} /> : <Play size={13} />}
              {playing ? "停止" : "再生"}
            </button>
            <div className="amc-step-pills" role="group" aria-label="操作ステップ">
              {item.steps.map((s, idx) => (
                <button
                  key={s.label}
                  type="button"
                  aria-current={idx === step ? "step" : undefined}
                  onClick={() => selectStep(idx)}
                >
                  <i>{idx + 1}</i>
                  {s.label}
                </button>
              ))}
            </div>
            <span className="amc-step-caption">{currentStep.action}</span>
          </div>
          <div className="amc-invariant">
            <strong>{item.type === "decision" ? "判断ポイント" : "守るべき不変条件"}</strong>
            <span>{meta.invariant}</span>
          </div>
        </footer>
      )}
    </main>
  );
}
