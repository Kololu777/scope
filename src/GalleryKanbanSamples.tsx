import { useState } from "react";
import {
  AppWindow,
  CheckCircle2,
  Columns3,
  Grid2X2,
  Hash,
  Layers2,
  List,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Star,
} from "lucide-react";

export const galleryKanbanOptions = [
  { id: "auto-progress", name: "進捗の自動カンバン（Agent 司令塔）" },
  { id: "by-genre", name: "ジャンル別カンバン（ドラッグ仕分け）" },
  { id: "manual-stage", name: "手動ステータス（案件ボード）" },
  { id: "cross-notes", name: "全ワークスペース横断の注釈カンバン" },
] as const;

export type GalleryKanbanMode = (typeof galleryKanbanOptions)[number]["id"];

type DemoWorkspace = {
  id: string;
  name: string;
  genre: string;
  host: string;
  cover?: string;
  variants: number;
  preferred?: string;
  todo: number;
  sent: number;
  doing: number;
  done: number;
  agent?: { name: string; busy: boolean };
  stage: "explore" | "fixing" | "verify" | "done";
};

type DemoNote = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  color: string;
  num: number;
  body: string;
  status: "todo" | "sent" | "doing" | "done";
  agent?: string;
};

const INITIAL_WORKSPACES: DemoWorkspace[] = [
  {
    id: "scope",
    name: "Scope",
    genre: "Scope 開発",
    host: "127.0.0.1:5174",
    cover: "/covers/scope.webp",
    variants: 1,
    todo: 2,
    sent: 0,
    doing: 1,
    done: 3,
    agent: { name: "codex", busy: true },
    stage: "fixing",
  },
  {
    id: "landing",
    name: "ランディング案",
    genre: "プロジェクト",
    host: "localhost:3000",
    variants: 3,
    preferred: "B",
    todo: 3,
    sent: 0,
    doing: 0,
    done: 1,
    agent: { name: "claude", busy: false },
    stage: "explore",
  },
  {
    id: "dashboard",
    name: "管理画面フィルタ",
    genre: "未分類",
    host: "localhost:3001",
    variants: 2,
    todo: 0,
    sent: 2,
    doing: 0,
    done: 2,
    agent: { name: "agy", busy: true },
    stage: "fixing",
  },
  {
    id: "rectangles",
    name: "四角形の注釈",
    genre: "デザイン比較",
    host: "127.0.0.1:5174",
    cover: "/covers/rectangles.webp",
    variants: 4,
    preferred: "C",
    todo: 0,
    sent: 0,
    doing: 0,
    done: 4,
    stage: "done",
  },
  {
    id: "tally",
    name: "Tally",
    genre: "プロジェクト",
    host: "127.0.0.1:5174",
    cover: "/covers/tally.webp",
    variants: 4,
    todo: 0,
    sent: 0,
    doing: 0,
    done: 2,
    stage: "verify",
  },
  {
    id: "sandbox",
    name: "設定モーダル試作",
    genre: "未分類",
    host: "localhost:5179",
    variants: 2,
    todo: 0,
    sent: 0,
    doing: 0,
    done: 0,
    stage: "explore",
  },
];

const INITIAL_NOTES: DemoNote[] = [
  {
    id: "n1",
    workspaceId: "scope",
    workspaceName: "Scope",
    color: "#7652df",
    num: 9,
    body: "縦型プレビュー時にヘッダーをもう少し詰めたい",
    status: "doing",
    agent: "codex",
  },
  {
    id: "n2",
    workspaceId: "landing",
    workspaceName: "ランディング案",
    color: "#168c83",
    num: 1,
    body: "ヒーロー見出しの行間を広げて CTA を強調",
    status: "todo",
  },
  {
    id: "n3",
    workspaceId: "landing",
    workspaceName: "ランディング案",
    color: "#168c83",
    num: 2,
    body: "スマホ幅でロゴとボタンが詰まるのを解消",
    status: "todo",
  },
  {
    id: "n4",
    workspaceId: "dashboard",
    workspaceName: "管理画面フィルタ",
    color: "#e88b27",
    num: 4,
    body: "日付フィルタのリセットボタンを追加",
    status: "sent",
    agent: "agy",
  },
  {
    id: "n5",
    workspaceId: "scope",
    workspaceName: "Scope",
    color: "#7652df",
    num: 7,
    body: "削除は写真アプリみたいに選択してから消したい",
    status: "done",
  },
  {
    id: "n6",
    workspaceId: "tally",
    workspaceName: "Tally",
    color: "#d64e76",
    num: 3,
    body: "ストップウォッチの再開ボタン色味を統一",
    status: "done",
  },
];

function autoBucket(w: DemoWorkspace): "reviewing" | "agent" | "done" | "idle" {
  if (w.doing > 0 || w.sent > 0 || w.agent?.busy) return "agent";
  if (w.todo > 0) return "reviewing";
  if (w.done > 0) return "done";
  return "idle";
}

function SampleTopbar() {
  return (
    <header className="topbar">
      <div className="brand">
        <img src="/scope.svg" alt="" />
        <span>Scope</span>
      </div>
      <span className="brand-divider" />
      <span className="local-state">
        <i />
        ローカル
      </span>
      <div className="gallery-header-actions">
        <button className="btn primary" type="button">
          <Plus size={15} />
          新規作成
        </button>
      </div>
    </header>
  );
}

function ViewSwitcher({ subtitle }: { subtitle: string }) {
  return (
    <div className="feed-head gk-feed-head">
      <div>
        <h2>ワークスペース</h2>
        <p className="gk-subtitle">{subtitle}</p>
      </div>
      <nav aria-label="ワークスペースの表示">
        <span className="gd-view-icon" title="タイムライン">
          <List size={16} />
        </span>
        <span className="gd-view-icon" title="グリッド">
          <Grid2X2 size={15} />
        </span>
        <span className="gd-view-icon active" title="カンバン">
          <Columns3 size={15} />
        </span>
      </nav>
    </div>
  );
}

function CardThumb({ w }: { w: DemoWorkspace }) {
  return w.cover ? (
    <img className="gk-thumb" src={w.cover} alt="" />
  ) : (
    <div className="gk-thumb placeholder">
      <AppWindow size={16} />
      <span>{w.host}</span>
    </div>
  );
}

export function GalleryKanbanSample({ mode }: { mode: GalleryKanbanMode }) {
  const [workspaces, setWorkspaces] = useState<DemoWorkspace[]>(INITIAL_WORKSPACES);
  const [notes, setNotes] = useState<DemoNote[]>(INITIAL_NOTES);
  const [genres, setGenres] = useState<string[]>([
    "Scope 開発",
    "デザイン比較",
    "プロジェクト",
    "未分類",
  ]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [wsFilter, setWsFilter] = useState<string>("all");
  const [newGenre, setNewGenre] = useState("");

  function dropProps(colId: string, onDropId: (id: string) => void) {
    return {
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        if (overCol !== colId) setOverCol(colId);
      },
      onDragLeave: () => {
        if (overCol === colId) setOverCol(null);
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("text/plain") || dragId;
        if (id) onDropId(id);
        setDragId(null);
        setOverCol(null);
      },
    };
  }

  function dragCardProps(id: string) {
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        setDragId(id);
        e.dataTransfer.setData("text/plain", id);
        e.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => {
        setDragId(null);
        setOverCol(null);
      },
    };
  }

  return (
    <div className="workspace-gallery gk-sample">
      <SampleTopbar />
      <main className="gk-main">
        {mode === "auto-progress" && (
          <>
            <ViewSwitcher subtitle="注釈ステータスと Agent 稼働から自動で列分け（ボタンで状態遷移を試せます）" />
            <div className="gk-board cols-4">
              {(
                [
                  { id: "reviewing", label: "レビュー中（未出力）", tone: "todo" },
                  { id: "agent", label: "Agent 対応中", tone: "doing" },
                  { id: "done", label: "確認待ち / 完了", tone: "done" },
                  { id: "idle", label: "メモなし", tone: "idle" },
                ] as const
              ).map((col) => {
                const items = workspaces.filter((w) => autoBucket(w) === col.id);
                return (
                  <section className={"gk-col tone-" + col.tone} key={col.id}>
                    <header className="gk-col-head">
                      <h3>{col.label}</h3>
                      <span className="counter">{items.length}</span>
                    </header>
                    <div className="gk-col-body">
                      {items.map((w) => (
                        <article className="gk-card" key={w.id}>
                          <CardThumb w={w} />
                          <div className="gk-card-body">
                            <div className="gk-card-top">
                              <strong>{w.name}</strong>
                              <span className="gk-genre-chip">
                                <Hash size={11} />
                                {w.genre}
                              </span>
                            </div>
                            <div className="gk-counts">
                              {w.todo > 0 && <span className="gk-pill todo">未出力 {w.todo}</span>}
                              {w.sent + w.doing > 0 && (
                                <span className="gk-pill doing">対応中 {w.sent + w.doing}</span>
                              )}
                              {w.done > 0 && <span className="gk-pill done">完了 {w.done}</span>}
                              {w.todo + w.sent + w.doing + w.done === 0 && (
                                <span className="gk-pill idle">注釈なし</span>
                              )}
                            </div>
                            {w.agent && (
                              <div className="gk-agent-row">
                                <i className={"agent-dot " + (w.agent.busy ? "busy" : "online")} />
                                <span>
                                  {w.agent.name} · {w.agent.busy ? "対応中" : "待機中"}
                                </span>
                              </div>
                            )}
                            <div className="gk-card-actions">
                              {col.id === "reviewing" && (
                                <button
                                  className="btn gk-mini-btn"
                                  type="button"
                                  onClick={() =>
                                    setWorkspaces((prev) =>
                                      prev.map((item) =>
                                        item.id === w.id
                                          ? {
                                              ...item,
                                              doing: item.doing + item.todo,
                                              todo: 0,
                                              agent: item.agent
                                                ? { ...item.agent, busy: true }
                                                : { name: "codex", busy: true },
                                            }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  <Send size={12} />
                                  Agent に送る
                                </button>
                              )}
                              {col.id === "agent" && (
                                <button
                                  className="btn gk-mini-btn"
                                  type="button"
                                  onClick={() =>
                                    setWorkspaces((prev) =>
                                      prev.map((item) =>
                                        item.id === w.id
                                          ? {
                                              ...item,
                                              done: item.done + item.sent + item.doing,
                                              sent: 0,
                                              doing: 0,
                                              agent: item.agent
                                                ? { ...item.agent, busy: false }
                                                : undefined,
                                            }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  <CheckCircle2 size={12} />
                                  完了にする
                                </button>
                              )}
                              {(col.id === "done" || col.id === "idle") && (
                                <button
                                  className="btn gk-mini-btn"
                                  type="button"
                                  onClick={() =>
                                    setWorkspaces((prev) =>
                                      prev.map((item) =>
                                        item.id === w.id ? { ...item, todo: item.todo + 1 } : item,
                                      ),
                                    )
                                  }
                                >
                                  <Sparkles size={12} />
                                  新しい注釈を追加
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}

        {mode === "by-genre" && (
          <>
            <ViewSwitcher subtitle="カードを別の列にドラッグ＆ドロップするだけでジャンルを仕分け" />
            <div className="gk-board gk-scroll-board">
              {genres.map((g) => {
                const items = workspaces.filter((w) => w.genre === g);
                return (
                  <section
                    className={"gk-col" + (overCol === g ? " is-over" : "")}
                    key={g}
                    {...dropProps(g, (id) =>
                      setWorkspaces((prev) =>
                        prev.map((w) => (w.id === id ? { ...w, genre: g } : w)),
                      ),
                    )}
                  >
                    <header className="gk-col-head">
                      <h3 className="with-icon">
                        <Hash size={13} />
                        {g}
                      </h3>
                      <span className="counter">{items.length}</span>
                    </header>
                    <div className="gk-col-body">
                      {items.map((w) => (
                        <article
                          className={"gk-card draggable" + (dragId === w.id ? " dragging" : "")}
                          key={w.id}
                          {...dragCardProps(w.id)}
                        >
                          <CardThumb w={w} />
                          <div className="gk-card-body">
                            <strong>{w.name}</strong>
                            <div className="gk-meta-row">
                              <span>
                                <Layers2 size={12} />
                                {w.variants} 候補
                              </span>
                              <span>
                                <MessageSquare size={12} />
                                {w.todo + w.sent + w.doing + w.done} 件
                              </span>
                            </div>
                          </div>
                        </article>
                      ))}
                      {!items.length && <p className="gk-empty">ここにドロップ</p>}
                    </div>
                  </section>
                );
              })}
              <form
                className="gk-add-col"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newGenre.trim();
                  if (!name || genres.includes(name)) return;
                  setGenres((prev) => [...prev, name]);
                  setNewGenre("");
                }}
              >
                <input
                  value={newGenre}
                  onChange={(e) => setNewGenre(e.target.value)}
                  placeholder="新しいジャンル…"
                />
                <button className="btn" type="submit">
                  <Plus size={14} />
                  列を追加
                </button>
              </form>
            </div>
          </>
        )}

        {mode === "manual-stage" && (
          <>
            <ViewSwitcher subtitle="ワークスペース単位の案件ステータスをドラッグで進行（完了＝穏やかなアーカイブ）" />
            <div className="gk-board cols-4">
              {(
                [
                  { id: "explore", label: "比較・検討中", tone: "todo" },
                  { id: "fixing", label: "修正中", tone: "doing" },
                  { id: "verify", label: "確認待ち", tone: "sent" },
                  { id: "done", label: "完了", tone: "done" },
                ] as const
              ).map((col) => {
                const items = workspaces.filter((w) => w.stage === col.id);
                return (
                  <section
                    className={"gk-col tone-" + col.tone + (overCol === col.id ? " is-over" : "")}
                    key={col.id}
                    {...dropProps(col.id, (id) =>
                      setWorkspaces((prev) =>
                        prev.map((w) => (w.id === id ? { ...w, stage: col.id } : w)),
                      ),
                    )}
                  >
                    <header className="gk-col-head">
                      <h3>{col.label}</h3>
                      <span className="counter">{items.length}</span>
                    </header>
                    <div className="gk-col-body">
                      {items.map((w) => (
                        <article
                          className={
                            "gk-card draggable" +
                            (col.id === "done" ? " muted" : "") +
                            (dragId === w.id ? " dragging" : "")
                          }
                          key={w.id}
                          {...dragCardProps(w.id)}
                        >
                          <CardThumb w={w} />
                          <div className="gk-card-body">
                            <div className="gk-card-top">
                              <strong>{w.name}</strong>
                              {w.preferred && (
                                <span className="gk-star">
                                  <Star size={11} />
                                  {w.preferred}
                                </span>
                              )}
                            </div>
                            <div className="gk-meta-row">
                              <span>{w.genre}</span>
                              <span>未完了 {w.todo + w.sent + w.doing} 件</span>
                            </div>
                          </div>
                        </article>
                      ))}
                      {!items.length && <p className="gk-empty">ここにドロップ</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}

        {mode === "cross-notes" && (
          <>
            <ViewSwitcher subtitle="全ワークスペースのフィードバック注釈を 1 枚のカンバンで横断管理（ドラッグ移動可）" />
            <div className="gk-filter-chips">
              <button
                type="button"
                className={"gk-chip" + (wsFilter === "all" ? " active" : "")}
                onClick={() => setWsFilter("all")}
              >
                すべて ({notes.length})
              </button>
              {[...new Map(notes.map((n) => [n.workspaceId, n.workspaceName])).entries()].map(
                ([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    className={"gk-chip" + (wsFilter === id ? " active" : "")}
                    onClick={() => setWsFilter(id)}
                  >
                    {name}
                  </button>
                ),
              )}
            </div>
            <div className="gk-board cols-4">
              {(
                [
                  { id: "todo", label: "未出力", tone: "todo" },
                  { id: "sent", label: "出力済み", tone: "sent" },
                  { id: "doing", label: "対応中", tone: "doing" },
                  { id: "done", label: "完了", tone: "done" },
                ] as const
              ).map((col) => {
                const items = notes.filter(
                  (n) => n.status === col.id && (wsFilter === "all" || n.workspaceId === wsFilter),
                );
                return (
                  <section
                    className={"gk-col tone-" + col.tone + (overCol === col.id ? " is-over" : "")}
                    key={col.id}
                    {...dropProps(col.id, (id) =>
                      setNotes((prev) =>
                        prev.map((n) => (n.id === id ? { ...n, status: col.id } : n)),
                      ),
                    )}
                  >
                    <header className="gk-col-head">
                      <h3>{col.label}</h3>
                      <span className="counter">{items.length}</span>
                    </header>
                    <div className="gk-col-body">
                      {items.map((n) => (
                        <article
                          className={
                            "gk-note-card draggable" + (dragId === n.id ? " dragging" : "")
                          }
                          key={n.id}
                          {...dragCardProps(n.id)}
                        >
                          <div className="gk-note-top">
                            <span className="gk-ws-badge" style={{ ["--ink" as string]: n.color }}>
                              <i />
                              {n.workspaceName}
                            </span>
                            <span className="mono gk-note-num">#{n.num}</span>
                          </div>
                          <p className="gk-note-body">{n.body}</p>
                          {n.agent && (
                            <div className="gk-agent-row">
                              <i className="agent-dot busy" />
                              <span>{n.agent}</span>
                            </div>
                          )}
                        </article>
                      ))}
                      {!items.length && <p className="gk-empty">ここにドロップ</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
