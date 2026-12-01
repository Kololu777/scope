import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Crosshair,
  FileOutput,
  ExternalLink,
  GitCompareArrows,
  Hand,
  Keyboard,
  Layers2,
  Monitor,
  MousePointer2,
  Pause,
  Play,
  PointerOff,
  RedoDot,
  Undo2,
} from "lucide-react";
import { Graphic } from "../../src/components/board/Overlay";
import { moveCases, type MoveCase, type Scene } from "./annotationMoveCases";
import recordingChapters from "./annotationMoveRecordings.json";
import type { Mark } from "../../src/lib/model";
import "./annotation-move.css";

const icons: Record<string, typeof Layers2> = {
  concurrent: Layers2,
  escape: Keyboard,
  export: FileOutput,
  capture: PointerOff,
  foreign: Hand,
  undo: Undo2,
  margin: Monitor,
};
const px = (value = 0) => (value > 0 ? "+" : "") + value + " px";

function readouts(id: string, scene: Scene) {
  if (scene.outside) return [["プレビュー", "左上に残る"]];
  switch (id) {
    case "concurrent":
      return [
        ["図形 1", px(scene.x)],
        ["図形 1-2", px(scene.second)],
      ];
    case "export":
      return [
        ["ピンの位置", scene.location ?? "ワークスペース"],
        [scene.exported ? "出力対象" : "対象", scene.selector ?? "移動中"],
      ];
    case "margin":
      return [
        ["キャンバス", scene.pan ? "移動" : "静止"],
        ["四角形", scene.outline ? "1 個" : "0 個"],
      ];
    case "undo":
      return [
        ["図形 1", px(scene.x)],
        ["図形数", "3 個"],
      ];
    default:
      return [[scene.dragging ? "プレビューの移動量" : "保存位置の移動量", px(scene.x)]];
  }
}

function Canvas({ id, scene, pin }: { id: string; scene: Scene; pin: boolean }) {
  const exporting = id === "export";
  const margin = id === "margin";
  const x = exporting ? 0.25 : 0.18 + (scene.x ?? 0) / 250;
  const y = exporting
    ? scene.location === "新着"
      ? 0.78
      : 0.31
    : pin
      ? 0.55
      : margin
        ? 0.49
        : 0.29;
  const size = { x: margin ? 0.29 : 0.23, y: 0.21 };
  const secondX = 0.43 + (scene.second ?? 0) / 250;
  const extra: Mark["extra"] = [];
  if (id === "concurrent" || id === "undo") {
    extra.push({
      kind: "rectangle",
      start: { x: secondX, y: 0.67 },
      end: { x: secondX + size.x, y: 0.87 },
    });
  }
  if (id === "undo") {
    extra.push({ kind: "rectangle", start: { x: 0.73, y: 0.19 }, end: { x: 0.92, y: 0.39 } });
  }
  const mark: Mark = {
    id: "move-demo",
    num: 1,
    variant: "movement",
    body: "",
    color: "#6550ad",
    kind: pin ? "comment" : "rectangle",
    start: { x, y },
    end: pin ? { x, y } : { x: x + size.x, y: y + size.y },
    extra,
  };
  const pointerX = scene.pointer == null ? x : 0.18 + scene.pointer / 250;
  return (
    <div
      className={
        "move-stage" + (scene.dragging ? " is-dragging" : "") + (scene.pan ? " is-panned" : "")
      }
      aria-hidden="true"
    >
      {exporting && (
        <div className="move-dom" style={{ flexDirection: "column" }}>
          {["ワークスペース", "新着"].map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
      )}
      {margin && (
        <div className="move-mock-card">
          <Monitor size={13} />
          候補 A
        </div>
      )}
      {!margin && !exporting && (
        <div
          className={"move-origin" + (pin ? " is-pin" : "")}
          style={{
            left: "18%",
            top: y * 100 + "%",
            width: pin ? 13 : size.x * 100 + "%",
            height: pin ? 13 : size.y * 100 + "%",
          }}
        />
      )}
      {id === "concurrent" && (
        <div
          className="move-origin"
          style={{ left: "43%", top: "67%", width: "23%", height: "20%" }}
        />
      )}
      {(!margin || scene.outline) && <Graphic mark={mark} />}
      {(scene.dragging || scene.pointer != null) && (
        <MousePointer2
          className="move-cursor"
          size={22}
          style={{
            left: (pointerX + (pin ? 0.025 : 0.12)) * 100 + "%",
            top: (y + (pin ? 0.015 : 0.13)) * 100 + "%",
          }}
        />
      )}
    </div>
  );
}

function Readouts({ item, scene }: { item: MoveCase; scene: Scene }) {
  return (
    <dl>
      {readouts(item.id, scene).map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

type Chapter = { start: number; at: number };
const recordings: Record<string, Chapter[]> = recordingChapters;

function Film({ item, escapePin }: { item: MoveCase; escapePin: boolean }) {
  const id = escapePin ? "escape-comment" : item.id;
  const file = "/reviews/annotation-move/" + id + ".mp4";
  const chapters = recordings[id];
  const last = item.steps.length - 1;
  const [step, setStep] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const state = item.steps[step];
  const expectedScene = state.expected ?? state.observed;
  const pin = item.id === "foreign" || item.id === "export" || escapePin;
  const label = item.type === "decision" ? "README の説明" : "期待する挙動";
  const Icon = item.type === "decision" ? CircleHelp : CircleCheck;
  // Show the part of the original 1440×900 recording containing the action.
  // The linked file always retains the entire Scope window.
  const crop = filmCrop(id, step);
  function seek(index: number) {
    const el = video.current;
    if (!el || !ready) return;
    el.pause();
    el.currentTime = chapters[index].at;
    setStep(index);
  }
  function togglePlayback() {
    const el = video.current;
    if (!el || !ready) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    if (el.ended || (step === last && el.currentTime >= chapters[last].at - 0.05)) {
      el.currentTime = 0;
      setStep(0);
    }
    void el.play().catch(() => setError(true));
  }
  return (
    <>
      <div className="move-controls">
        <button type="button" className="move-play" onClick={togglePlayback} disabled={!ready}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? "一時停止" : "操作を再生"}
        </button>
        <div className="move-steps" role="group" aria-label="操作ステップ">
          {item.steps.map((s, index) => (
            <button
              type="button"
              key={s.label}
              disabled={!ready}
              onClick={() => seek(index)}
              aria-current={index === step ? "step" : undefined}
            >
              <span>{index + 1}</span>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <p className="move-event" role="status">
        <RedoDot size={16} />
        {item.steps[step].action}
      </p>
      <div className="move-comparison">
        <section className="move-panel move-observed" aria-label="確認した挙動">
          <h3>
            <Crosshair size={16} />
            Scope の実画面録画
            <a className="move-open-film" href={file} target="_blank" rel="noreferrer">
              <ExternalLink size={14} />
              録画を大きく開く
            </a>
          </h3>
          <div className="move-footage">
            <video
              ref={video}
              src={file}
              preload="auto"
              muted
              playsInline
              aria-label={item.title + "の Chrome 録画"}
              style={{
                width: (1440 / crop.w) * 100 + "%",
                left: (-crop.x / crop.w) * 100 + "%",
                top: (-crop.y / ((crop.w * 900) / 1440)) * 100 + "%",
              }}
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = chapters[last].at;
                setReady(true);
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (el.paused || el.seeking) return;
                const next = chapters.reduce(
                  (current, chapter, index) => (el.currentTime >= chapter.start ? index : current),
                  0,
                );
                setStep(next);
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false);
                setStep(last);
              }}
              onError={() => {
                setReady(false);
                setError(true);
              }}
            />
            {error && (
              <p role="alert">録画を再生できません。「録画を大きく開く」から確認できます。</p>
            )}
            {!error && id === "concurrent" && (
              <span className="move-camera">{step < 2 ? "タブ A" : "タブ B"}</span>
            )}
          </div>
          <Readouts item={item} scene={state.observed} />
        </section>
        <section className="move-panel move-expected" aria-label={label}>
          <h3>
            <Icon size={16} />
            {label}
            <small>模式図</small>
          </h3>
          <Canvas id={item.id} scene={expectedScene} pin={pin} />
          <Readouts item={item} scene={expectedScene} />
        </section>
      </div>
      <aside className="move-rule">
        <strong>
          {item.type === "decision" ? <CircleHelp size={16} /> : <Check size={16} />}
          {item.type === "decision" ? "確認する仕様" : "判定条件"}
        </strong>
        <p>{item.rule}</p>
      </aside>
    </>
  );
}

function filmCrop(id: string, step: number) {
  if (step === 0 || id === "margin") return { x: 0, y: 0, w: 1440 };
  if (id === "concurrent") return { x: 0, y: 85, w: 1060 };
  if (id === "export") return step === 1 ? { x: 0, y: 100, w: 1100 } : { x: 365, y: 255, w: 710 };
  if (id === "capture" && step === 2) return { x: 0, y: 0, w: 950 };
  if (id === "undo") return { x: 75, y: 130, w: 1000 };
  return { x: 85, y: 185, w: 890 };
}

function Replay({ item }: { item: MoveCase }) {
  const [escapePin, setEscapePin] = useState(false);
  return (
    <article className="move-replay">
      <header className="move-case-head">
        <div>
          <h2>{item.title}</h2>
          <p>{item.question}</p>
        </div>
        {item.id === "escape" && (
          <div className="move-kinds" aria-label="注釈の種類">
            {["四角形", "コメント"].map((label, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={escapePin === Boolean(i)}
                onClick={() => setEscapePin(Boolean(i))}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>
      <Film key={String(escapePin)} item={item} escapePin={escapePin} />
    </article>
  );
}

const selectedCase = () =>
  moveCases.find((item) => "#" + item.id === location.hash) ?? moveCases[0];

export function AnnotationMoveDemo() {
  const [item, setItem] = useState(selectedCase);
  useEffect(() => {
    const update = () => setItem(selectedCase());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return (
    <main className="move-demo">
      <header className="move-title">
        <span className="move-emblem">
          <GitCompareArrows size={22} />
        </span>
        <div>
          <h1>注釈の移動デモ</h1>
          <p>Chrome で操作した Scope の録画です。オレンジの丸がポインターの位置を示します。</p>
        </div>
      </header>
      <div className="move-layout">
        <label className="move-picker">
          再生するケース
          <select
            value={item.id}
            onChange={(e) => {
              location.hash = e.target.value;
            }}
          >
            {moveCases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <nav className="move-cases" aria-label="再生するケース">
          {(["issue", "verified", "decision"] as const).map((type) => (
            <div key={type} className="move-case-group">
              <h2>
                {{ issue: "再現した問題", verified: "正常動作", decision: "仕様の確認" }[type]}
              </h2>
              {moveCases.map((c) => {
                if (c.type !== type) return null;
                const Icon = icons[c.id];
                return (
                  <a
                    key={c.id}
                    href={"#" + c.id}
                    aria-current={item.id === c.id ? "page" : undefined}
                  >
                    <Icon size={15} />
                    <span>{c.title}</span>
                    {item.id === c.id && <ChevronRight size={13} />}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        <Replay key={item.id} item={item} />
      </div>
    </main>
  );
}
