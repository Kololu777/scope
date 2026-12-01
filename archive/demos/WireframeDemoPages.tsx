import { useState } from "react";
import "./wireframe-demo.css";
import {
  ArrowRight,
  Bell,
  Briefcase,
  CheckCircle2,
  Clock,
  FolderKanban,
  Home,
  Search,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";

export const wireframeDemoRoutes = [
  { id: "home", name: "/home", url: "/?wireframe-page=home" },
  { id: "work", name: "/work", url: "/?wireframe-page=work" },
  { id: "detail", name: "/work/detail", url: "/?wireframe-page=detail" },
  { id: "settings", name: "/settings", url: "/?wireframe-page=settings" },
] as const;

export type WireframeDemoPageId = (typeof wireframeDemoRoutes)[number]["id"];

const navItems: { id: WireframeDemoPageId; label: string; path: string; icon: typeof Home }[] = [
  { id: "home", label: "Home", path: "/?wireframe-page=home", icon: Home },
  { id: "work", label: "Work", path: "/?wireframe-page=work", icon: Briefcase },
  { id: "detail", label: "Detail", path: "/?wireframe-page=detail", icon: FolderKanban },
  { id: "settings", label: "Settings", path: "/?wireframe-page=settings", icon: Settings },
];

const projects = [
  {
    id: "p1",
    title: "決済フロー刷新",
    owner: "Sato",
    status: "レビュー待ち",
    progress: 82,
    tag: "Frontend",
  },
  {
    id: "p2",
    title: "レスポンシブ設計",
    owner: "Tanaka",
    status: "進行中",
    progress: 56,
    tag: "Design",
  },
  {
    id: "p3",
    title: "通知設定パネル",
    owner: "Suzuki",
    status: "完了",
    progress: 100,
    tag: "UX",
  },
  {
    id: "p4",
    title: "検索インデックス最適化",
    owner: "Kim",
    status: "進行中",
    progress: 40,
    tag: "API",
  },
];

export function WireframeDemoPage({ page }: { page: WireframeDemoPageId }) {
  const [filter, setFilter] = useState("すべて");
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [notifySlack, setNotifySlack] = useState(true);
  const [compactMode, setCompactMode] = useState(false);

  const visibleProjects =
    filter === "すべて" ? projects : projects.filter((p) => p.status === filter);

  return (
    <div className="wf-app">
      <aside className="wf-sidebar">
        <div className="wf-logo">
          <Sparkles size={16} />
          <span>Acme Studio</span>
        </div>
        <nav className="wf-nav" aria-label="デモナビゲーション">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.id}
                href={item.path}
                className={"wf-nav-link" + (item.id === page ? " active" : "")}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </a>
            );
          })}
        </nav>
        <div className="wf-route-badge">/{page === "detail" ? "work/detail" : page}</div>
      </aside>

      <main className="wf-main">
        <header className="wf-topbar">
          <div>
            <span className="wf-eyebrow">
              {page === "home"
                ? "/home"
                : page === "work"
                  ? "/work"
                  : page === "detail"
                    ? "/work/detail"
                    : "/settings"}
            </span>
            <h1>
              {page === "home"
                ? "ダッシュボード"
                : page === "work"
                  ? "プロジェクト一覧"
                  : page === "detail"
                    ? "決済フロー刷新 — 詳細"
                    : "ワークスペース設定"}
            </h1>
          </div>
          <div className="wf-top-actions">
            <span className="wf-search">
              <Search size={14} />
              検索…
            </span>
            <a className="wf-btn primary" href="/?wireframe-page=work">
              {page === "work" ? "新規作成" : "一覧を見る"}
              <ArrowRight size={14} />
            </a>
          </div>
        </header>

        {page === "home" && (
          <div className="wf-content">
            <section className="wf-kpi-grid">
              <article className="wf-kpi">
                <span>進行中プロジェクト</span>
                <strong>12</strong>
                <small>前週比 +3</small>
              </article>
              <article className="wf-kpi">
                <span>レビュー待ち UI</span>
                <strong>4</strong>
                <small>今日締切 2 件</small>
              </article>
              <article className="wf-kpi">
                <span>今週の完了タスク</span>
                <strong>28</strong>
                <small>達成率 91%</small>
              </article>
            </section>
            <section className="wf-panel">
              <div className="wf-panel-head">
                <h2>最近のアクティビティ</h2>
                <a href="/?wireframe-page=work">すべて見る</a>
              </div>
              <div className="wf-list">
                {projects.slice(0, 3).map((p) => (
                  <a key={p.id} href="/?wireframe-page=detail" className="wf-row">
                    <div>
                      <strong>{p.title}</strong>
                      <span>
                        担当: {p.owner} · {p.tag}
                      </span>
                    </div>
                    <span className="wf-pill">{p.status}</span>
                  </a>
                ))}
              </div>
            </section>
          </div>
        )}

        {page === "work" && (
          <div className="wf-content">
            <div className="wf-filters">
              {["すべて", "進行中", "レビュー待ち", "完了"].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={"wf-chip" + (filter === tab ? " active" : "")}
                  onClick={() => setFilter(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
            <section className="wf-card-grid">
              {visibleProjects.map((p) => (
                <a key={p.id} href="/?wireframe-page=detail" className="wf-project-card">
                  <div className="wf-project-head">
                    <span className="wf-tag">{p.tag}</span>
                    <span className="wf-pill">{p.status}</span>
                  </div>
                  <h3>{p.title}</h3>
                  <p>担当: {p.owner}</p>
                  <div className="wf-progress">
                    <i style={{ width: p.progress + "%" }} />
                  </div>
                  <div className="wf-project-foot">
                    <span>進捗 {p.progress}%</span>
                    <span>詳細へ →</span>
                  </div>
                </a>
              ))}
            </section>
          </div>
        )}

        {page === "detail" && (
          <div className="wf-content wf-detail-grid">
            <section className="wf-panel">
              <div className="wf-panel-head">
                <h2>チェックリスト</h2>
                <span className="wf-pill">進捗 82%</span>
              </div>
              <ul className="wf-checklist">
                <li className="done">
                  <CheckCircle2 size={15} />
                  カード入力フォームのエラー表示統一
                </li>
                <li className="done">
                  <CheckCircle2 size={15} />
                  スマホ幅（393px）でのボタン固定バー対応
                </li>
                <li>
                  <Clock size={15} />
                  確認モーダルのフォーカス移動チェック
                </li>
              </ul>
            </section>
            <aside className="wf-panel">
              <div className="wf-panel-head">
                <h2>基本情報</h2>
              </div>
              <dl className="wf-meta">
                <div>
                  <dt>オーナー</dt>
                  <dd>Sato</dd>
                </div>
                <div>
                  <dt>対象ルート</dt>
                  <dd>/checkout</dd>
                </div>
                <div>
                  <dt>メンバー</dt>
                  <dd>
                    <Users size={13} /> 4 名
                  </dd>
                </div>
              </dl>
              <a className="wf-btn" href="/?wireframe-page=settings">
                通知設定を開く
              </a>
            </aside>
          </div>
        )}

        {page === "settings" && (
          <div className="wf-content">
            <section className="wf-panel">
              <div className="wf-panel-head">
                <h2>
                  <Bell size={15} /> 通知と表示
                </h2>
              </div>
              <div className="wf-toggles">
                <label className="wf-toggle-row">
                  <div>
                    <strong>メール通知</strong>
                    <span>レビュー完了時にダイジェストを送信します</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifyEmail}
                    onChange={(e) => setNotifyEmail(e.target.checked)}
                  />
                </label>
                <label className="wf-toggle-row">
                  <div>
                    <strong>Slack 通知</strong>
                    <span>新しいフィードバックが追加されたらチャンネルに投稿</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifySlack}
                    onChange={(e) => setNotifySlack(e.target.checked)}
                  />
                </label>
                <label className="wf-toggle-row">
                  <div>
                    <strong>コンパクト表示</strong>
                    <span>一覧カードの余白を詰めて表示密度を上げます</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={compactMode}
                    onChange={(e) => setCompactMode(e.target.checked)}
                  />
                </label>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
