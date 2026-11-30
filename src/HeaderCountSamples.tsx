import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Code2,
  Focus,
  Hand,
  Layers2,
  LayoutGrid,
  Minus,
  Monitor,
  Move,
  Plug,
  Plus,
  RotateCcw,
  Scan,
} from "lucide-react";

type VariantId = "a" | "b" | "c" | "d";

type MockScreen = {
  id: string;
  letter: string;
  name: string;
  url: string;
};

const ALL_SCREENS: MockScreen[] = [
  { id: "s1", letter: "A", name: "ワークスペース一覧", url: "/?workspaces" },
  { id: "s2", letter: "B", name: "新規作成フォーム", url: "/?workspaces&new=1" },
  { id: "s3", letter: "C", name: "全フィードバック", url: "/?workspaces&feedback=1" },
  { id: "s4", letter: "D", name: "設定画面", url: "/settings" },
  { id: "s5", letter: "E", name: "ログイン画面", url: "/login" },
  { id: "s6", letter: "F", name: "プロフィール", url: "/profile" },
];

export const HEADER_COUNT_OPTIONS: {
  id: VariantId;
  letter: string;
  title: string;
  summary: string;
  pros: string;
}[] = [
  {
    id: "a",
    letter: "A",
    title: "ミニマル「N 画面」ピル（パンくず横）",
    summary: "「比較ボード」を削除し、アイコン＋「4 画面」だけをすっきり表示。",
    pros: "一目で画面数が伝わり、トップバーの情報量も適正（現在の暫定適用案）",
  },
  {
    id: "b",
    letter: "B",
    title: "パンくず一体カウンター（Notion / Linear 風）",
    summary: "プロジェクト名のすぐ横に小さな数字バッジ「4」だけを添える超省スペース構成。",
    pros: "ヘッダーの横幅を最も広く使え、狭い画面でも一切圧迫しない",
  },
  {
    id: "c",
    letter: "C",
    title: "表示切替スイッチ統合（単体｜キャンバス 4）",
    summary: "トップバーから件数を外し、「キャンバス」ボタンの横に件数バッジを内蔵。",
    pros: "「キャンバス内に何個あるか」が言葉どおりキャンバス切替に直結する",
  },
  {
    id: "d",
    letter: "D",
    title: "画面ジャンプ付きドロップダウン（4 画面 ▾）",
    summary: "画面数ピルを押すとキャンバス内の全画面一覧が開き、そのまま対象画面へ移動できる。",
    pros: "画面が増えても件数確認と目的画面へのジャンプを 1 か所で完結できる",
  },
];

function HeaderVariantPreview({ variant, count }: { variant: VariantId; count: number }) {
  const [view, setView] = useState<"canvas" | "single">("canvas");
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeId, setActiveId] = useState("s1");
  const screens = ALL_SCREENS.slice(0, count);
  const active = screens.find((s) => s.id === activeId) ?? screens[0];

  return (
    <div className="hc-mock">
      <header className="hc-topbar">
        <div className="hc-brand" title="Scope">
          <img src="/scope.svg" alt="Scope" />
        </div>
        <span className="hc-div" />
        <div className="hc-crumb">
          <Layers2 size={13} />
          <span>ワークスペース</span>
          <ChevronRight size={11} />
          <strong>Scope</strong>
          {variant === "b" && (
            <span className="hc-inline-badge" title={`キャンバス内に ${count} 画面`}>
              {count}
            </span>
          )}
        </div>

        {variant === "a" && (
          <>
            <span className="hc-div" />
            <span className="hc-pill" title={`キャンバス内に ${count} 画面`}>
              <LayoutGrid size={12} />
              <strong>{count}</strong>
              <span>画面</span>
            </span>
          </>
        )}

        {variant === "d" && (
          <>
            <span className="hc-div" />
            <div className="hc-dropdown-wrap">
              <button
                type="button"
                className={"hc-pill hc-pill-btn" + (menuOpen ? " open" : "")}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <LayoutGrid size={12} />
                <strong>{count}</strong>
                <span>画面</span>
                <ChevronDown size={12} />
              </button>
              {menuOpen && (
                <div className="hc-dropdown-menu" role="menu">
                  <div className="hc-dropdown-title">キャンバス内の画面 ({count})</div>
                  {screens.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="menuitem"
                      className={s.id === active.id ? "active" : undefined}
                      onClick={() => {
                        setActiveId(s.id);
                        setMenuOpen(false);
                      }}
                    >
                      <span className="hc-letter">{s.letter}</span>
                      <span className="hc-item-name">{s.name}</span>
                      <code>{s.url}</code>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <span className="hc-div" />
        <span className="hc-vp">
          <Monitor size={12} />
          自動 · 1920 × 1080
        </span>

        <div className="hc-actions">
          <span className="hc-btn">
            <Plus size={12} />
            候補を追加
          </span>
          <span className="hc-btn">
            <Plug size={12} />
            Agent
          </span>
          <span className="hc-btn primary">
            <Code2 size={12} />
            出力
          </span>
        </div>
      </header>

      <div className="hc-canvas">
        <div className="hc-controls">
          <div className="hc-switch">
            <button
              type="button"
              aria-pressed={view === "single"}
              onClick={() => setView("single")}
            >
              <Focus size={12} />
              単体
            </button>
            <button
              type="button"
              aria-pressed={view === "canvas"}
              onClick={() => setView("canvas")}
            >
              <Move size={12} />
              キャンバス
              {variant === "c" && <span className="hc-switch-count">{count}</span>}
            </button>
          </div>
          {view === "canvas" && (
            <span className="hc-mini-chip">
              <LayoutGrid size={11} />
              自動整列
            </span>
          )}
          <div className="hc-nav">
            {view === "canvas" && <Hand size={12} />}
            <Minus size={11} />
            <span>48%</span>
            <Plus size={11} />
            <span className="hc-nav-fit">
              <Scan size={11} />
              {view === "canvas" ? "全体表示" : "フィット"}
            </span>
          </div>
          <span className="hc-annotate-pill">
            <i />
            注釈モード
          </span>
        </div>

        <div className={"hc-cards" + (view === "single" ? " is-single" : "")}>
          {(view === "single" ? [active] : screens).map((s) => (
            <button
              key={s.id}
              type="button"
              className={"hc-card" + (s.id === active.id ? " active" : "")}
              onClick={() => setActiveId(s.id)}
            >
              <div className="hc-card-head">
                <span className="hc-letter">{s.letter}</span>
                <span>{s.name}</span>
              </div>
              <div className="hc-card-body">
                <code>{s.url}</code>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function HeaderCountSamples() {
  const [count, setCount] = useState(4);
  return (
    <div className="hc-page">
      <header className="hc-page-head">
        <div className="hc-page-title">
          <img src="/scope.svg" alt="Scope" />
          <div>
            <h1>ヘッダー「画面数」UI の比較候補（4案）</h1>
            <p>
              古い「比較ボード」表記を外し、キャンバス内に何画面あるかがひと目でわかる 4
              案です。件数や「単体／キャンバス」を切り替えて比較できます。
            </p>
          </div>
        </div>
        <div className="hc-count-picker" role="group" aria-label="画面数シミュレーション">
          <span>画面数:</span>
          {[1, 4, 6].map((n) => (
            <button
              key={n}
              type="button"
              className={count === n ? "active" : undefined}
              onClick={() => setCount(n)}
            >
              {n} 画面
            </button>
          ))}
          <a className="hc-back-link" href="/?review=scope">
            <RotateCcw size={13} />
            Scope に戻る
          </a>
        </div>
      </header>

      <main className="hc-grid">
        {HEADER_COUNT_OPTIONS.map((opt) => (
          <article key={opt.id} className="hc-option">
            <div className="hc-option-head">
              <span className="hc-option-letter">{opt.letter}</span>
              <div>
                <h2>{opt.title}</h2>
                <p>{opt.summary}</p>
              </div>
            </div>
            <HeaderVariantPreview variant={opt.id} count={count} />
            <div className="hc-option-foot">
              <strong>ポイント:</strong> {opt.pros}
            </div>
          </article>
        ))}
      </main>
    </div>
  );
}
