import { useState } from "react";
import { Play, ExternalLink } from "lucide-react";
import { Dialog } from "../../src/components/modals/Dialog";
import { liveInstructions, liveMoveUrl } from "./annotationMoveBoard";
import { moveCases } from "./annotationMoveCases";
import chapters from "./annotationMoveRecordings.json";
import "./annotation-move.css";

export function AnnotationMoveGuide({ id }: { id: string }) {
  const item = moveCases.find((c) => c.id === id);
  const [film, setFilm] = useState<string | null>(null);
  if (!item) return null;
  const last = item.steps[item.steps.length - 1];
  const times = (chapters as Record<string, { start: number; at: number }[]>)[film ?? id];
  return (
    <section className="scope-move-guide" aria-label="移動の検証">
      <h3>{item.title}</h3>
      <p>{liveInstructions[id]}</p>
      <dl>
        <dt>確認した挙動</dt>
        <dd>{last.action}</dd>
        <dt>{item.type === "decision" ? "確認する仕様" : "期待する挙動"}</dt>
        <dd>{item.rule}</dd>
      </dl>
      <div className="scope-move-actions">
        <button type="button" className="btn" onClick={() => setFilm(id)}>
          <Play size={14} />
          この操作を再生
        </button>
        {id === "concurrent" && (
          <a href={liveMoveUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={13} />
            もう1タブ開く
          </a>
        )}
      </div>
      {film && (
        <Dialog wide title={item.title + "の実演"} onClose={() => setFilm(null)}>
          {id === "escape" && (
            <div className="scope-move-actions">
              {["escape", "escape-comment"].map((f, i) => (
                <button
                  key={f}
                  className="btn"
                  onClick={() => setFilm(f)}
                  aria-pressed={film === f}
                >
                  {i === 0 ? "四角形" : "コメント"}
                </button>
              ))}
            </div>
          )}
          <video
            key={film}
            src={"/reviews/annotation-move/" + film + ".mp4"}
            controls
            autoPlay
            muted
            playsInline
            aria-label="Scope ワークスペース一覧の操作録画"
          />
          <div className="scope-move-actions">
            {item.steps.map((s, i) => (
              <button
                type="button"
                className="btn"
                key={s.label}
                onClick={(e) => {
                  const v = e.currentTarget.closest("dialog")?.querySelector("video");
                  if (v && v.readyState >= 1) {
                    v.pause();
                    v.currentTime = times[i].at;
                  }
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p>{last.action}</p>
        </Dialog>
      )}
    </section>
  );
}
