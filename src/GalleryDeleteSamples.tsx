import { useState } from "react";
import {
  AppWindow,
  ArrowLeft,
  Check,
  ChevronDown,
  Grid2X2,
  Hash,
  Layers2,
  List,
  MessageSquare,
  Pencil,
  Plus,
  SquareCheckBig,
  Trash2,
  X,
} from "lucide-react";

export const galleryDeleteOptions = [
  { id: "photos", name: "選択＋下部バー（写真アプリ型）" },
  { id: "header-mode", name: "削除ボタンでヘッダー切替" },
  { id: "feed-bar", name: "一覧見出しに整理・ゴミ箱を集約" },
  { id: "trash-menu", name: "ゴミ箱メニューで分岐" },
] as const;

export type GalleryDeleteMode = (typeof galleryDeleteOptions)[number]["id"];

type SampleCard = {
  id: string;
  name: string;
  genre: string;
  description: string;
  host: string;
  variants: number;
  marks: number;
  cover?: string;
  trashed?: boolean;
};

const INITIAL_CARDS: SampleCard[] = [
  {
    id: "scope",
    name: "Scope",
    genre: "Scope 開発",
    description: "ワークスペース一覧から開いた画面をレビュー",
    host: "127.0.0.1:5174",
    variants: 1,
    marks: 3,
    cover: "/covers/scope.webp",
  },
  {
    id: "tally",
    name: "Tally",
    genre: "プロジェクト",
    description: "ページとコンポーネントのデザイン比較",
    host: "127.0.0.1:5174",
    variants: 4,
    marks: 2,
    cover: "/covers/tally.webp",
  },
  {
    id: "rectangles",
    name: "四角形の注釈",
    genre: "デザイン比較",
    description: "枠を残したまま入力する4通りの操作",
    host: "127.0.0.1:5174",
    variants: 4,
    marks: 1,
    cover: "/covers/rectangles.webp",
  },
  {
    id: "landing",
    name: "ランディング案",
    genre: "未分類",
    description: "ヒーロー領域の余白と CTA 比較",
    host: "localhost:3000",
    variants: 2,
    marks: 4,
  },
  {
    id: "old-draft",
    name: "旧ヘッダー試作",
    genre: "デザイン比較",
    description: "以前のナビゲーション比較",
    host: "localhost:3000",
    variants: 2,
    marks: 1,
    trashed: true,
  },
];

export function GalleryDeleteSample({ mode }: { mode: GalleryDeleteMode }) {
  const [cards, setCards] = useState<SampleCard[]>(INITIAL_CARDS);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [viewTrash, setViewTrash] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [lastRemoved, setLastRemoved] = useState<string[]>([]);

  const activeCards = cards.filter((c) => !c.trashed);
  const trashedCards = cards.filter((c) => c.trashed);
  const genres = [...new Set(activeCards.map((c) => c.genre))];

  function startSelect() {
    setMenuOpen(false);
    setViewTrash(false);
    setSelecting(true);
    setSelected([]);
  }

  function cancelSelect() {
    setSelecting(false);
    setSelected([]);
  }

  function toggleCard(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    if (selected.length === activeCards.length) setSelected([]);
    else setSelected(activeCards.map((c) => c.id));
  }

  function confirmDelete() {
    if (!selected.length) return;
    const ids = [...selected];
    setCards((prev) => prev.map((c) => (ids.includes(c.id) ? { ...c, trashed: true } : c)));
    setLastRemoved(ids);
    setSelected([]);
    setSelecting(false);
  }

  function undoDelete() {
    if (!lastRemoved.length) return;
    const ids = new Set(lastRemoved);
    setCards((prev) => prev.map((c) => (ids.has(c.id) ? { ...c, trashed: false } : c)));
    setLastRemoved([]);
  }

  function restoreCard(id: string) {
    setCards((prev) => prev.map((c) => (c.id === id ? { ...c, trashed: false } : c)));
    setLastRemoved((prev) => prev.filter((x) => x !== id));
  }

  const headerSelecting = mode === "header-mode" && selecting && !viewTrash;

  return (
    <div className={"workspace-gallery gd-sample gd-" + mode}>
      <header className={"topbar" + (headerSelecting ? " gd-topbar-delete" : "")}>
        {headerSelecting ? (
          <>
            <button className="btn" type="button" onClick={cancelSelect}>
              <X size={14} />
              キャンセル
            </button>
            <strong className="gd-bar-title">
              {selected.length
                ? `${selected.length} 件を選択中`
                : "削除するワークスペースを選択してください"}
            </strong>
            <div className="gallery-header-actions">
              <button className="link" type="button" onClick={toggleAll}>
                {selected.length === activeCards.length ? "選択解除" : "すべて選択"}
              </button>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  cancelSelect();
                  setViewTrash(true);
                }}
              >
                <Trash2 size={14} />
                ゴミ箱 ({trashedCards.length})
              </button>
              <button
                className="btn gd-danger-btn"
                type="button"
                disabled={!selected.length}
                onClick={confirmDelete}
              >
                <Trash2 size={14} />
                ゴミ箱へ ({selected.length})
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="brand">
              <img src="/scope.svg" alt="" />
              <span>Scope</span>
            </div>
            <span className="brand-divider" />
            <span className="local-state">
              <i />
              ローカル
            </span>
            {!viewTrash && (
              <div className="gallery-header-actions">
                {mode === "photos" && (
                  <>
                    <button
                      className={"btn" + (selecting ? " gd-active-btn" : "")}
                      type="button"
                      onClick={selecting ? cancelSelect : startSelect}
                    >
                      <SquareCheckBig size={14} />
                      {selecting ? "完了" : "選択"}
                    </button>
                    <button
                      className="btn gd-subtle-trash"
                      type="button"
                      title="ゴミ箱を開く"
                      onClick={() => {
                        cancelSelect();
                        setViewTrash(true);
                      }}
                    >
                      <Trash2 size={15} />
                      {trashedCards.length > 0 && <span>{trashedCards.length}</span>}
                    </button>
                  </>
                )}

                {mode === "header-mode" && (
                  <button className="btn" type="button" onClick={startSelect}>
                    <Trash2 size={15} />
                    削除
                    {trashedCards.length > 0 && (
                      <span className="gd-badge">{trashedCards.length}</span>
                    )}
                  </button>
                )}

                {mode === "trash-menu" && (
                  <div className="menu-wrap">
                    <button
                      className={"btn" + (selecting ? " gd-active-btn" : "")}
                      type="button"
                      aria-expanded={menuOpen}
                      onClick={() => {
                        if (selecting) cancelSelect();
                        else setMenuOpen((o) => !o);
                      }}
                    >
                      <Trash2 size={15} />
                      {selecting ? "選択を終了" : "ゴミ箱"}
                      {!selecting && trashedCards.length > 0 && (
                        <span className="gd-badge">{trashedCards.length}</span>
                      )}
                      {!selecting && <ChevronDown size={14} />}
                    </button>
                    {menuOpen && (
                      <div className="popup-menu gd-trash-menu">
                        <button type="button" onClick={startSelect}>
                          <SquareCheckBig size={15} />
                          選んでゴミ箱に移す…
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setViewTrash(true);
                          }}
                        >
                          <Trash2 size={15} />
                          ゴミ箱を開く（復元 · {trashedCards.length}件）
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <button className="btn primary" type="button">
                  <Plus size={15} />
                  新規作成
                </button>
              </div>
            )}
          </>
        )}
      </header>

      {viewTrash ? (
        <main className="gallery-trash">
          <button className="gallery-back" type="button" onClick={() => setViewTrash(false)}>
            <ArrowLeft size={15} />
            ワークスペース
          </button>
          <div className="gallery-head">
            <div>
              <h1>ゴミ箱</h1>
              <span className="counter">{trashedCards.length}</span>
            </div>
          </div>
          {!trashedCards.length && <p className="empty-state">ゴミ箱は空です。</p>}
          {trashedCards.map((c) => (
            <article key={c.id}>
              <div>
                <h2>{c.name}</h2>
                <p>
                  {c.variants} 候補 · {c.marks} 件のフィードバック
                </p>
              </div>
              <button className="btn" type="button" onClick={() => restoreCard(c.id)}>
                復元
              </button>
            </article>
          ))}
        </main>
      ) : (
        <main
          className={
            selecting && (mode === "photos" || mode === "trash-menu") ? "gd-pad-bottom" : ""
          }
        >
          <div className="gallery-head">
            <div>
              <h1>ワークスペース</h1>
              <span className="counter">{activeCards.length}</span>
            </div>
          </div>

          {lastRemoved.length > 0 && (
            <div className="gallery-notice" role="status">
              <span>{lastRemoved.length} 件のワークスペースをゴミ箱に移しました。</span>
              <div className="gd-notice-actions">
                <button className="link" type="button" onClick={undoDelete}>
                  元に戻す
                </button>
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    setViewTrash(true);
                  }}
                >
                  ゴミ箱を見る
                </button>
              </div>
            </div>
          )}

          <nav className="genre-strip" aria-label="ジャンル">
            <span className="gd-genre-pill current">
              <span className="genre-avatar all">
                <Layers2 size={18} />
              </span>
              すべて
            </span>
            {genres.map((g) => (
              <span className="gd-genre-pill" key={g}>
                <span className="genre-avatar">
                  <Hash size={17} />
                </span>
                {g}
              </span>
            ))}
          </nav>

          <div
            className={"feed-head" + (mode === "feed-bar" && selecting ? " gd-inline-select" : "")}
          >
            {mode === "feed-bar" && selecting ? (
              <>
                <span className="gd-inline-count">
                  {selected.length
                    ? `${selected.length} 件を選択中`
                    : "削除するカードをクリックして選択"}
                </span>
                <div className="gd-inline-actions">
                  <button className="link" type="button" onClick={toggleAll}>
                    {selected.length === activeCards.length ? "解除" : "全選択"}
                  </button>
                  <button className="btn" type="button" onClick={cancelSelect}>
                    キャンセル
                  </button>
                  <button
                    className="btn gd-danger-btn"
                    type="button"
                    disabled={!selected.length}
                    onClick={confirmDelete}
                  >
                    <Trash2 size={14} />
                    ゴミ箱へ ({selected.length})
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>新着</h2>
                <div className="gd-feed-tools">
                  {mode === "feed-bar" && (
                    <>
                      <button className="btn gd-compact-btn" type="button" onClick={startSelect}>
                        <SquareCheckBig size={14} />
                        選んで削除
                      </button>
                      <button
                        className="btn gd-compact-btn"
                        type="button"
                        onClick={() => setViewTrash(true)}
                      >
                        <Trash2 size={14} />
                        ゴミ箱
                        {trashedCards.length > 0 && (
                          <span className="gd-badge">{trashedCards.length}</span>
                        )}
                      </button>
                    </>
                  )}
                  <nav aria-label="表示切替">
                    <span className="gd-view-icon">
                      <List size={16} />
                    </span>
                    <span className="gd-view-icon active">
                      <Grid2X2 size={15} />
                    </span>
                  </nav>
                </div>
              </>
            )}
          </div>

          <div className="gallery-grid gd-grid">
            {activeCards.map((c) => {
              const isSelected = selected.includes(c.id);
              return (
                <article
                  className={
                    "feed-entry" +
                    (selecting ? " gd-selectable" : "") +
                    (isSelected ? " gd-selected" : "")
                  }
                  key={c.id}
                  onClick={selecting ? () => toggleCard(c.id) : undefined}
                >
                  <header className="entry-byline">
                    <span className="genre-link">
                      <Hash size={13} />
                      {c.genre}
                    </span>
                    {selecting ? (
                      <span
                        className={"gd-check" + (isSelected ? " checked" : "")}
                        aria-hidden="true"
                      >
                        {isSelected && <Check size={13} />}
                      </span>
                    ) : (
                      <button
                        className="icon tiny"
                        type="button"
                        aria-label={c.name + " のジャンルを変更"}
                      >
                        <Pencil size={13} />
                      </button>
                    )}
                  </header>
                  <div className="workspace-card">
                    {c.cover ? (
                      <img className="workspace-cover" src={c.cover} alt="" />
                    ) : (
                      <div className="cover-placeholder">
                        <AppWindow />
                        <strong>{c.host}</strong>
                      </div>
                    )}
                    <div className="workspace-summary">
                      <h2>{c.name}</h2>
                      <p>{c.description}</p>
                      <div>
                        <span>
                          <Layers2 size={13} />
                          {c.variants} 候補
                        </span>
                        <span>
                          <MessageSquare size={13} />
                          {c.marks} 件のフィードバック
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </main>
      )}

      {selecting && !viewTrash && (mode === "photos" || mode === "trash-menu") && (
        <div className="gd-floating-bar" role="region" aria-label="選択したワークスペースの操作">
          <span>
            <strong>{selected.length}</strong> 件選択中
          </span>
          <button className="link" type="button" onClick={toggleAll}>
            {selected.length === activeCards.length ? "すべて解除" : "すべて選択"}
          </button>
          <div className="gd-floating-actions">
            <button className="btn" type="button" onClick={cancelSelect}>
              キャンセル
            </button>
            <button
              className="btn gd-danger-btn"
              type="button"
              disabled={!selected.length}
              onClick={confirmDelete}
            >
              <Trash2 size={14} />
              ゴミ箱に移す ({selected.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
