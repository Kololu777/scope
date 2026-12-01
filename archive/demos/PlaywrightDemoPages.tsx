import { verificationDiffLabel } from "../scripts/verification.mjs";
import { useEffect, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Download,
  FileCode2,
  GitBranch,
  Layers2,
  Play,
  ScanLine,
  Sparkles,
  SplitSquareHorizontal,
} from "lucide-react";
import { sendAgentExport } from "../src/lib/agentBridge";
import type { Board, DiagnosticItem, Mark, Measure, SnapshotMeta } from "../src/lib/model";
import {
  getPwStatus,
  hitTestDomNodes,
  loadSnapshotDomMap,
  pwCrawlSpa,
  pwCreateSnapshot,
  pwGenerateMatrix,
  pwVerifyExport,
  type PwCrawlResponse,
  type PwMatrixResponse,
  type PwWorkerStatus,
  type VerificationReport,
} from "../src/lib/pwClient";
import { downloadRegressionSpec, generateRegressionSpec } from "../src/lib/testExport";
import "./playwright-demo.css";

export const playwrightDemoRoutes = [
  {
    id: "snapshot",
    name: "1. ユニバーサル候補 & DOMマップ",
    url: "/?pw-demo=snapshot",
  },
  {
    id: "matrix",
    name: "2. マトリクス & SPAクロール",
    url: "/?pw-demo=matrix",
  },
  {
    id: "diagnostics",
    name: "3. 自動診断パック (Console/Net/A11y)",
    url: "/?pw-demo=diagnostics",
  },
  {
    id: "verify",
    name: "4. Before/After 自動検収 & .spec.ts",
    url: "/?pw-demo=verify",
  },
] as const;

const EXTRA_DEMO_FIXTURES = [
  "buggy-target",
  "verify-target",
  "sample-shop",
  "sample-dashboard",
  "sample-pricing",
  "sample-landing",
  "spa-shop-list",
  "spa-shop-detail",
  "spa-shop-cart",
  "spa-shop-done",
] as const;

export type PlaywrightDemoPageId =
  | (typeof playwrightDemoRoutes)[number]["id"]
  | (typeof EXTRA_DEMO_FIXTURES)[number];

export function isPlaywrightDemoPageId(value: string): value is PlaywrightDemoPageId {
  return (
    playwrightDemoRoutes.some((r) => r.id === value) ||
    (EXTRA_DEMO_FIXTURES as readonly string[]).includes(value)
  );
}

function BuggyTargetFixture() {
  useEffect(() => {
    console.error("Demo Console Error: Cart total calculation returned NaN");
    void fetch("/api/demo-missing-endpoint-404").catch(() => {});
  }, []);

  return (
    <div className="pw-fixture-page">
      <header className="pw-fixture-head">
        <h2>Checkout Preview (診断テスト用ページ)</h2>
        <button type="button" className="pw-fixture-icon-btn">
          <Sparkles size={14} />
        </button>
      </header>
      <div className="pw-fixture-card">
        <img
          src="/scope.svg"
          width={56}
          height={56}
          style={{ borderRadius: 10, background: "#f2effa", padding: 8 }}
        />
        <div>
          <h3>Pro Workspace Plan</h3>
          <p style={{ color: "#c8c6d0", background: "#ffffff", margin: "4px 0" }}>
            低コントラストの補足テキスト（コントラスト比が基準未満です）
          </p>
          <div className="pw-fixture-form">
            <input type="text" placeholder="クーポンコード" />
            <button type="button" className="pw-fixture-cta">
              適用
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

type VerifyScenarioId = "cta" | "overflow" | "alignment" | "form";

const VERIFY_SCENARIOS: {
  id: VerifyScenarioId;
  label: string;
  title: string;
  note: string;
  resolution: string;
  targetSelector: string;
}[] = [
  {
    id: "cta",
    label: "1. CTA ボタン改善",
    title: "CTA ボタンの視認性と余白",
    note: "CTA ボタンが小さくて背景と同化している。視認性と余白を改善してほしい",
    resolution:
      "CTA ボタンのコントラストを 7.2:1 に引き上げ、padding 11px 22px と明確なラベルに改善しました。",
    targetSelector: "#demo-verify-target",
  },
  {
    id: "overflow",
    label: "2. 文字はみ出し修正",
    title: "長いタイトルと価格バッジの重なり",
    note: "長いプラン名が価格バッジと重なって右端からはみ出している。省略表示にして収めてほしい",
    resolution:
      "タイトル領域に min-width: 0 と text-overflow: ellipsis を設定し、価格バッジに flex-shrink: 0 を付与しました。",
    targetSelector: "#demo-verify-target",
  },
  {
    id: "alignment",
    label: "3. ヘッダー整列ズレ",
    title: "ナビゲーション要素の縦位置ズレ",
    note: "ロゴ・検索欄・ボタンの縦位置がガタガタにズレている。中央揃えで揃えてほしい",
    resolution:
      "ヘッダーコンテナを align-items: center に統一し、全コントロールの高さを 36px に揃えました。",
    targetSelector: "#demo-verify-target",
  },
  {
    id: "form",
    label: "4. フォームエラー表示",
    title: "入力エラーの視認性改善",
    note: "バリデーションエラーが分かりにくい。赤枠と具体的なエラー文言にして余白も整えてほしい",
    resolution:
      "入力欄にエラー用ボーダー・背景色を追加し、具体的なエラーメッセージを表示するようにしました。",
    targetSelector: "#demo-verify-target",
  },
];

function VerifyTargetFixture() {
  const params = new URLSearchParams(location.search);
  const fixed = params.get("fixed") === "1";
  const scenario = (params.get("scenario") as VerifyScenarioId) || "cta";

  if (scenario === "overflow") {
    return (
      <div className="pw-fixture-page">
        <div className="pw-fixture-checkout">
          <span className="pw-fixture-eyebrow">
            {fixed ? "AFTER（修正後）" : "BEFORE（修正前）"}
          </span>
          <h2 style={{ margin: "10px 0 12px", fontSize: 18 }}>契約中のアドオン一覧</h2>
          <div
            id="demo-verify-target"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              width: 460,
              boxSizing: "border-box",
              padding: "14px 16px",
              borderRadius: 10,
              background: "#ffffff",
              border: "1px solid #dfd9ed",
              overflow: fixed ? "hidden" : "visible",
            }}
          >
            <div style={fixed ? { minWidth: 0, flex: 1 } : { width: 220 }}>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: 14,
                  whiteSpace: "nowrap",
                  overflow: fixed ? "hidden" : "visible",
                  textOverflow: fixed ? "ellipsis" : "clip",
                }}
              >
                Enterprise_Visual_Regression_Playwright_Unlimited_Seats_2026
              </div>
              <div style={{ fontSize: 12, color: "#6d667e", marginTop: 2 }}>
                月次請求 · 自動更新
              </div>
            </div>
            <span
              style={{
                flexShrink: fixed ? 0 : 1,
                padding: "4px 10px",
                borderRadius: 999,
                background: "#ece5ff",
                color: "#542ec2",
                fontWeight: 700,
                fontSize: 12,
                whiteSpace: "nowrap",
              }}
            >
              ¥12,800/月
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (scenario === "alignment") {
    return (
      <div className="pw-fixture-page">
        <div className="pw-fixture-checkout" style={{ maxWidth: 640 }}>
          <span className="pw-fixture-eyebrow">
            {fixed ? "AFTER（修正後）" : "BEFORE（修正前）"}
          </span>
          <h2 style={{ margin: "10px 0 12px", fontSize: 18 }}>アプリヘッダーの整列チェック</h2>
          <div
            id="demo-verify-target"
            style={{
              display: "flex",
              alignItems: fixed ? "center" : "flex-start",
              justifyContent: "space-between",
              gap: 12,
              width: 540,
              boxSizing: "border-box",
              padding: "12px 16px",
              minHeight: 62,
              borderRadius: 10,
              background: "#ffffff",
              border: "1px solid #dfd9ed",
            }}
          >
            <strong
              style={{
                fontSize: 15,
                marginTop: fixed ? 0 : 14,
                color: "#2b2440",
              }}
            >
              Scope Cloud
            </strong>
            <div
              style={{
                flex: 1,
                height: fixed ? 36 : 26,
                marginTop: fixed ? 0 : -4,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid #d5cee6",
                background: "#faf9fd",
                display: "flex",
                alignItems: "center",
                fontSize: 12,
                color: "#7a738c",
              }}
            >
              ワークスペースを検索…
            </div>
            <button
              type="button"
              style={{
                height: fixed ? 36 : 28,
                marginTop: fixed ? 0 : 12,
                padding: "0 14px",
                borderRadius: 8,
                background: "#6c47dc",
                color: "#fff",
                border: "none",
                fontWeight: 600,
                fontSize: 12,
              }}
            >
              新規作成
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (scenario === "form") {
    return (
      <div className="pw-fixture-page">
        <div className="pw-fixture-checkout" style={{ maxWidth: 540 }}>
          <span className="pw-fixture-eyebrow">
            {fixed ? "AFTER（修正後）" : "BEFORE（修正前）"}
          </span>
          <h2 style={{ margin: "10px 0 12px", fontSize: 18 }}>チームメンバー招待</h2>
          <div
            id="demo-verify-target"
            style={{
              width: 460,
              minHeight: 112,
              boxSizing: "border-box",
              padding: "14px 16px",
              borderRadius: 10,
              background: "#ffffff",
              border: "1px solid #dfd9ed",
            }}
          >
            <label
              style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}
              htmlFor="invite-email"
            >
              招待メールアドレス
            </label>
            <input
              id="invite-email"
              readOnly
              value="taro@invalid"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "9px 12px",
                borderRadius: 7,
                fontSize: 13,
                border: fixed ? "2px solid #d63d5c" : "1px solid #d0cadc",
                background: fixed ? "#fff5f7" : "#ffffff",
                color: "#1f1b2e",
              }}
            />
            {fixed ? (
              <p
                style={{
                  margin: "8px 0 0",
                  padding: "6px 10px",
                  borderRadius: 6,
                  background: "#fdecef",
                  color: "#b32444",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                ⚠ メールアドレスの形式が正しくありません（例: name@example.com）
              </p>
            ) : (
              <p style={{ margin: "2px 0 0", fontSize: 11, color: "#767185" }}>エラー</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pw-fixture-page">
      <div className="pw-fixture-checkout">
        <span className="pw-fixture-eyebrow">{fixed ? "AFTER（修正後）" : "BEFORE（修正前）"}</span>
        <h2>Scope Pro プランへアップグレード</h2>
        <p className="pw-fixture-copy">
          チーム全員のレビュー履歴と Playwright 自動検証を無制限で利用できます。
        </p>
        <div
          id="demo-verify-target"
          className="pw-fixture-cta-row"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            width: 480,
            minHeight: 62,
            boxSizing: "border-box",
            marginTop: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "#ffffff",
            border: "1px solid #e6e0f2",
          }}
        >
          <button
            id="demo-upgrade-cta"
            type="button"
            style={
              fixed
                ? {
                    background: "#6c47dc",
                    color: "#ffffff",
                    padding: "11px 22px",
                    borderRadius: 9,
                    fontWeight: 700,
                    fontSize: 14,
                    border: "none",
                    whiteSpace: "nowrap",
                  }
                : {
                    background: "#e1dde9",
                    color: "#9a95aa",
                    padding: "5px 11px",
                    borderRadius: 4,
                    fontWeight: 500,
                    fontSize: 12,
                    border: "none",
                    whiteSpace: "nowrap",
                  }
            }
          >
            {fixed ? "今すぐアップグレード" : "アップグレード"}
          </button>
          <span
            style={{
              fontSize: 12,
              color: fixed ? "#1c7c54" : "#b84a5f",
              fontWeight: 600,
            }}
          >
            {fixed ? "✓ コントラスト 7.2:1 · 余白改善済み" : "⚠ ボタンが小さく視認性が低い"}
          </span>
        </div>
      </div>
    </div>
  );
}

function SampleShopFixture() {
  return (
    <div
      className="pw-sample-shell pw-sample-shop"
      data-scope-component="ShopPage"
      data-scope-source="src/demo/ShopPage.tsx"
    >
      <header
        className="pw-sample-nav"
        data-scope-component="ShopHeader"
        data-scope-source="src/demo/ShopHeader.tsx"
      >
        <strong>NORDIC AUDIO</strong>
        <nav>
          <span>ヘッドホン</span>
          <span>スピーカー</span>
          <span>アクセサリー</span>
        </nav>
        <span className="pw-sample-cart-pill">カート (2)</span>
      </header>
      <main className="pw-sample-shop-grid">
        <div
          className="pw-sample-product-art"
          data-scope-component="ProductGallery"
          data-scope-source="src/demo/ProductGallery.tsx"
        >
          <div className="pw-sample-art-badge">NEW 2026</div>
          <div className="pw-sample-art-ring" />
          <span>Studio Monitor Pro X</span>
        </div>
        <section
          className="pw-sample-product-info"
          data-scope-component="BuyBox"
          data-scope-source="src/demo/BuyBox.tsx"
        >
          <span className="pw-sample-tag">★ 4.9 (248 レビュー)</span>
          <h2>Studio Monitor Pro X</h2>
          <p>
            空間オーディオ対応のワイヤレススタジオヘッドホン。最大 48 時間再生・マルチポイント接続。
          </p>
          <div className="pw-sample-price-row">
            <strong>¥39,800</strong>
            <span>税込・送料無料</span>
          </div>
          <div className="pw-sample-sizes">
            <span className="active">マットブラック</span>
            <span>ミストグレー</span>
            <span>サンドベージュ</span>
          </div>
          <button
            type="button"
            className="pw-sample-buy-btn"
            data-scope-component="AddToCartButton"
            data-scope-source="src/demo/BuyBox.tsx"
          >
            カートに追加する
          </button>
        </section>
      </main>
    </div>
  );
}

function SampleDashboardFixture() {
  return (
    <div
      className="pw-sample-shell pw-sample-dash"
      data-scope-component="DashboardPage"
      data-scope-source="src/demo/Dashboard.tsx"
    >
      <aside
        className="pw-sample-sidebar"
        data-scope-component="Sidebar"
        data-scope-source="src/demo/Sidebar.tsx"
      >
        <strong>Pulse Analytics</strong>
        <ul>
          <li className="active">概要</li>
          <li>コンバージョン</li>
          <li>セッション</li>
          <li>アラート</li>
        </ul>
      </aside>
      <main className="pw-sample-dash-main">
        <header className="pw-sample-dash-head">
          <h2>リアルタイム指標</h2>
          <span className="pw-sample-live-dot">LIVE</span>
        </header>
        <div
          className="pw-sample-kpi-row"
          data-scope-component="KpiGrid"
          data-scope-source="src/demo/KpiGrid.tsx"
        >
          <article className="pw-sample-kpi">
            <span>本日の売上</span>
            <strong>¥1,482,000</strong>
            <small className="up">+18.4%</small>
          </article>
          <article className="pw-sample-kpi">
            <span>CVR</span>
            <strong>4.62%</strong>
            <small className="up">+0.7pt</small>
          </article>
          <article className="pw-sample-kpi">
            <span>平均応答時間</span>
            <strong>128 ms</strong>
            <small className="up">-22 ms</small>
          </article>
        </div>
        <section
          className="pw-sample-chart-card"
          data-scope-component="TrafficChart"
          data-scope-source="src/demo/TrafficChart.tsx"
        >
          <h3>時間帯別アクティブユーザー</h3>
          <div className="pw-sample-bars">
            {[36, 52, 68, 84, 74, 92, 64, 78].map((h, i) => (
              <div key={i} className="pw-sample-bar-col">
                <i style={{ height: h + "%" }} />
                <span>{9 + i * 2}時</span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function SamplePricingFixture() {
  return (
    <div
      className="pw-sample-shell pw-sample-pricing"
      data-scope-component="PricingPage"
      data-scope-source="src/demo/Pricing.tsx"
    >
      <header className="pw-sample-pricing-head">
        <span className="pw-sample-tag">料金プラン</span>
        <h2>チーム規模に合わせて選べる 3 プラン</h2>
      </header>
      <div
        className="pw-sample-pricing-grid"
        data-scope-component="PlanCards"
        data-scope-source="src/demo/Pricing.tsx"
      >
        <article className="pw-sample-plan">
          <h3>Starter</h3>
          <strong>¥0</strong>
          <p>個人開発・小規模プロトタイプ向け</p>
          <ul>
            <li>ワークスペース 3 件</li>
            <li>注釈＆PNG 出力</li>
          </ul>
          <button type="button">無料で始める</button>
        </article>
        <article className="pw-sample-plan featured">
          <span className="pw-sample-plan-badge">おすすめ</span>
          <h3>Pro Team</h3>
          <strong>¥4,800/月</strong>
          <p>AI Agent 連携と自動検収をフル活用</p>
          <ul>
            <li>無制限ワークスペース</li>
            <li>Playwright Before/After 自動検証</li>
          </ul>
          <button type="button" className="primary">
            14日間トライアル
          </button>
        </article>
        <article className="pw-sample-plan">
          <h3>Enterprise</h3>
          <strong>要相談</strong>
          <p>SSO・監査ログ・専用環境対応</p>
          <ul>
            <li>専用サポート</li>
            <li>カスタム CI 連携</li>
          </ul>
          <button type="button">お問い合わせ</button>
        </article>
      </div>
    </div>
  );
}

function SampleLandingFixture() {
  return (
    <div
      className="pw-sample-shell pw-sample-landing"
      data-scope-component="LandingPage"
      data-scope-source="src/demo/Landing.tsx"
    >
      <header className="pw-sample-nav">
        <strong>Orbit UI</strong>
        <nav className="pw-sample-desktop-nav">
          <span>機能</span>
          <span>料金</span>
          <span>ドキュメント</span>
        </nav>
        <span className="pw-sample-mobile-menu">☰</span>
      </header>
      <section className="pw-sample-hero">
        <span className="pw-sample-tag">Responsive & Dark Theme Ready</span>
        <h1>デザインレビューから修正確認まで 1 画面で完結</h1>
        <p>
          端末幅ごとにレイアウトが切り替わり、OS
          のダークモード設定にも自動追従するランディングページ例です。
        </p>
        <div className="pw-sample-hero-actions">
          <button type="button" className="primary">
            デモを始める
          </button>
          <button type="button">ドキュメントを見る</button>
        </div>
      </section>
      <div className="pw-sample-feature-grid">
        <article>
          <h3>高速スナップショット</h3>
          <p>実ブラウザ描画で CORS や Web フォントも崩れず再現。</p>
        </article>
        <article>
          <h3>自動診断</h3>
          <p>Console / Network / A11y を撮影と同時に収集。</p>
        </article>
        <article>
          <h3>自動検収</h3>
          <p>Before / After の差分ハイライトと回帰テスト出力。</p>
        </article>
      </div>
    </div>
  );
}

function SpaShopFixture({ step }: { step: "list" | "detail" | "cart" | "done" }) {
  const titles = {
    list: "商品一覧 (/shop)",
    detail: "商品詳細 (/shop/pro-x)",
    cart: "ショッピングカート (/cart)",
    done: "注文完了 (/checkout/done)",
  };
  return (
    <div className="pw-sample-shell pw-sample-spa">
      <header className="pw-sample-nav">
        <strong>EC SPA Flow</strong>
        <nav>
          <a href="/?pw-demo=spa-shop-list">商品一覧</a>
          <a href="/?pw-demo=spa-shop-detail">商品詳細</a>
          <a href="/?pw-demo=spa-shop-cart">カート</a>
          <a href="/?pw-demo=spa-shop-done">注文完了</a>
        </nav>
      </header>
      <main className="pw-sample-spa-body">
        <span className="pw-sample-tag">STEP · {step.toUpperCase()}</span>
        <h2>{titles[step]}</h2>
        {step === "list" && (
          <div className="pw-sample-spa-cards">
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-detail">
              <strong>Studio Monitor Pro X</strong>
              <span>¥39,800 → 詳細を見る</span>
            </a>
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-cart">
              <strong>クイック購入</strong>
              <span>カートへ進む →</span>
            </a>
          </div>
        )}
        {step === "detail" && (
          <div className="pw-sample-spa-cards">
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-cart">
              <strong>カートに追加して進む</strong>
              <span>¥39,800 → カート画面へ</span>
            </a>
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-list">
              <strong>← 商品一覧へ戻る</strong>
              <span>他の製品を見る</span>
            </a>
          </div>
        )}
        {step === "cart" && (
          <div className="pw-sample-spa-cards">
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-done">
              <strong>注文を確定する</strong>
              <span>合計 ¥39,800 → 完了画面へ</span>
            </a>
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-detail">
              <strong>← 商品詳細へ戻る</strong>
              <span>カラーを変更する</span>
            </a>
          </div>
        )}
        {step === "done" && (
          <div className="pw-sample-spa-cards">
            <a className="pw-sample-spa-item" href="/?pw-demo=spa-shop-list">
              <strong>✓ ご注文ありがとうございます</strong>
              <span>トップの商品一覧に戻る →</span>
            </a>
          </div>
        )}
      </main>
    </div>
  );
}

const SNAPSHOT_PRESETS = [
  { label: "1. EC 商品ページ", value: "/?pw-demo=sample-shop" },
  { label: "2. SaaS ダッシュボード", value: "/?pw-demo=sample-dashboard" },
  { label: "3. 料金プラン表", value: "/?pw-demo=sample-pricing" },
  { label: "4. ランディングページ", value: "/?pw-demo=sample-landing" },
];

function SnapshotDemoCard() {
  const [url, setUrl] = useState(SNAPSHOT_PRESETS[0].value);
  const [status, setStatus] = useState<PwWorkerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<SnapshotMeta | null>(null);
  const [domMap, setDomMap] = useState<Measure[]>([]);
  const [hit, setHit] = useState<Measure | null>(null);

  useEffect(() => {
    void getPwStatus().then(setStatus);
  }, []);

  async function runSnapshot(target = url) {
    setBusy(true);
    setError("");
    setHit(null);
    try {
      const resolved = new URL(target, location.href).href;
      const res = await pwCreateSnapshot({
        url: resolved,
        viewport: { width: 960, height: 600 },
      });
      setSnapshot(res.meta);
      const nodes = await loadSnapshotDomMap(res.meta.domMapUrl);
      setDomMap(nodes);
      void getPwStatus().then(setStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : "撮影に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  function handleInspectClick(e: ReactMouseEvent<HTMLDivElement>) {
    if (!snapshot || !domMap.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * snapshot.width;
    const py = ((e.clientY - rect.top) / rect.height) * snapshot.height;
    setHit(hitTestDomNodes(domMap, { x: px, y: py }));
  }

  return (
    <div className="pw-demo-card">
      <header className="pw-demo-head">
        <div>
          <span className="pw-demo-pill">柱 1 · Universal Snapshot</span>
          <h1>ユニバーサル候補 & DOM マップ解析</h1>
          <p>
            iframe 不可サイトや bridge なし別オリジンでも、Playwright が実ブラウザ PNG と全要素 DOM
            マップを保存。画像上の好きな要素をクリックすると Lean 4 証明済みヒットテストで
            セレクター・ソース・寸法を解析できます。
          </p>
        </div>
        {status && (
          <div className="pw-demo-worker-chip">
            Worker: <strong>{status.workerState}</strong> ({status.activePages}/{status.maxPages})
          </div>
        )}
      </header>

      <div className="pw-demo-controls">
        <div className="pw-demo-presets">
          {SNAPSHOT_PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              className={"pw-demo-chip" + (url === p.value ? " active" : "")}
              disabled={busy}
              onClick={() => {
                setUrl(p.value);
                void runSnapshot(p.value);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="pw-demo-input-row">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="任意の HTTP(S) URL またはパス"
            aria-label="撮影対象 URL"
          />
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void runSnapshot()}
          >
            <Camera size={15} />
            {busy ? "Playwright 撮影中…" : "スナップショット撮影"}
          </button>
        </div>
      </div>

      {error && (
        <p className="pw-demo-error" role="alert">
          {error}
        </p>
      )}

      {snapshot ? (
        <div className="pw-demo-snapshot-grid">
          <div
            className="pw-demo-stage"
            role="button"
            tabIndex={0}
            title="クリックして DOM マップの要素を解析"
            onClick={handleInspectClick}
          >
            <img src={snapshot.imageUrl} alt="Captured snapshot" draggable={false} />
            {hit && (
              <div
                className="pw-demo-hit-box"
                style={{
                  left: (hit.rect.x / snapshot.width) * 100 + "%",
                  top: (hit.rect.y / snapshot.height) * 100 + "%",
                  width: (hit.rect.width / snapshot.width) * 100 + "%",
                  height: (hit.rect.height / snapshot.height) * 100 + "%",
                }}
              >
                <span className={hit.rect.y < 28 ? "below" : ""}>
                  {hit.tag} · {hit.rect.width}×{hit.rect.height}
                </span>
              </div>
            )}
          </div>
          <aside className="pw-demo-side">
            <h3>
              <ScanLine size={14} /> DOM マップ解析 ({domMap.length} 要素)
            </h3>
            {hit ? (
              <div className="pw-demo-measure">
                <code>{hit.selector}</code>
                <dl>
                  {hit.source && (
                    <div>
                      <dt>ソース</dt>
                      <dd>{hit.source}</dd>
                    </div>
                  )}
                  <div>
                    <dt>サイズ</dt>
                    <dd>
                      {hit.rect.width} × {hit.rect.height} px
                    </dd>
                  </div>
                  <div>
                    <dt>座標</dt>
                    <dd>
                      ({hit.rect.x}, {hit.rect.y})
                    </dd>
                  </div>
                  <div>
                    <dt>display</dt>
                    <dd>{hit.display}</dd>
                  </div>
                  {hit.layout && (
                    <div>
                      <dt>layout</dt>
                      <dd>{hit.layout}</dd>
                    </div>
                  )}
                  <div>
                    <dt>padding</dt>
                    <dd>{hit.padding}</dd>
                  </div>
                  <div>
                    <dt>font</dt>
                    <dd>{hit.font}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p className="pw-demo-hint">
                左のスナップショット画像上の好きなボタン・カード・見出しをクリックすると、
                最内要素の CSS セレクターとコンポーネント情報が表示されます。
              </p>
            )}
          </aside>
        </div>
      ) : (
        <div className="pw-demo-placeholder">
          <Camera size={24} />
          <p>
            上の例（EC 商品 / ダッシュボード / 料金表 /
            LP）を選ぶか「スナップショット撮影」を押すと、 実 Chromium で撮影して DOM
            マップを読み込みます。
          </p>
        </div>
      )}
    </div>
  );
}

const MATRIX_PRESETS = [
  {
    id: "landing",
    label: "1. レスポンシブ + Dark LP",
    url: "/?pw-demo=sample-landing",
    desc: "スマホ1列・タブレット2列・PC3列 + Dark テーマが切り替わる LP",
  },
  {
    id: "pricing",
    label: "2. 料金プラン表 (3列→縦積み)",
    url: "/?pw-demo=sample-pricing",
    desc: "PC では 3 列、スマホでは縦積みになり Dark にも対応する料金表",
  },
  {
    id: "dashboard",
    label: "3. SaaS ダッシュボード",
    url: "/?pw-demo=sample-dashboard",
    desc: "端末幅でサイドバー折りたたみ＆Dark 切替する管理画面",
  },
];

const CRAWL_PRESETS = [
  {
    id: "ec-spa",
    label: "1. EC 購入フロー (4画面)",
    url: "/?pw-demo=spa-shop-list",
    desc: "商品一覧 → 商品詳細 → カート → 注文完了 の遷移を自動クロール",
  },
  {
    id: "saas-wf",
    label: "2. SaaS 管理画面 (4画面)",
    url: "/?wireframe-page=home",
    desc: "/home → /work → /work/detail → /settings の遷移を自動クロール",
  },
];

function prettyDemoRoute(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const pw = u.searchParams.get("pw-demo");
    if (pw === "spa-shop-list") return "商品一覧";
    if (pw === "spa-shop-detail") return "商品詳細";
    if (pw === "spa-shop-cart") return "カート";
    if (pw === "spa-shop-done") return "注文完了";
    const wf = u.searchParams.get("wireframe-page");
    if (wf) return "/" + (wf === "detail" ? "work/detail" : wf);
    return u.pathname + u.search;
  } catch {
    return rawUrl;
  }
}

function MatrixAndCrawlDemoCard() {
  const [tab, setTab] = useState<"matrix" | "crawl">("matrix");
  const [matrixPresetId, setMatrixPresetId] = useState(MATRIX_PRESETS[0].id);
  const [crawlPresetId, setCrawlPresetId] = useState(CRAWL_PRESETS[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [matrixRes, setMatrixRes] = useState<PwMatrixResponse | null>(null);
  const [crawlRes, setCrawlRes] = useState<PwCrawlResponse | null>(null);

  const matrixPreset = MATRIX_PRESETS.find((p) => p.id === matrixPresetId) ?? MATRIX_PRESETS[0];
  const crawlPreset = CRAWL_PRESETS.find((p) => p.id === crawlPresetId) ?? CRAWL_PRESETS[0];

  async function runMatrix(preset = matrixPreset) {
    setBusy(true);
    setError("");
    try {
      const target = new URL(preset.url, location.href).href;
      const res = await pwGenerateMatrix({
        url: target,
        profiles: [
          {
            id: "mobile",
            name: "Mobile · 390×700",
            viewport: { width: 390, height: 700 },
            colorScheme: "light",
          },
          {
            id: "tablet",
            name: "Tablet · 768×820",
            viewport: { width: 768, height: 820 },
            colorScheme: "light",
          },
          {
            id: "desktop",
            name: "Desktop · 1280×800",
            viewport: { width: 1280, height: 800 },
            colorScheme: "light",
          },
          {
            id: "dark",
            name: "Desktop Dark · 1280×800",
            viewport: { width: 1280, height: 800 },
            colorScheme: "dark",
          },
        ],
      });
      setMatrixRes(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "マトリクス生成に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function runCrawl(preset = crawlPreset) {
    setBusy(true);
    setError("");
    try {
      const target = new URL(preset.url, location.href).href;
      const res = await pwCrawlSpa({
        url: target,
        maxPages: 4,
        maxDepth: 2,
        viewport: { width: 960, height: 600 },
        captureSnapshots: true,
      });
      setCrawlRes(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "SPA クロールに失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pw-demo-card">
      <header className="pw-demo-head">
        <div>
          <span className="pw-demo-pill">柱 2 · Matrix & SPA Crawl</span>
          <h1>マトリクス展開 & SPA 遷移クロール</h1>
          <p>
            端末幅や Light/Dark でレイアウトが切り替わるページを一括比較したり、JS 実行後の SPA
            画面遷移を自動クロールして遷移グラフ化します。
          </p>
        </div>
      </header>

      <div className="pw-demo-tabs">
        <button
          type="button"
          className={tab === "matrix" ? "active" : ""}
          onClick={() => setTab("matrix")}
        >
          <Layers2 size={14} />
          マルチデバイス / Dark マトリクス
        </button>
        <button
          type="button"
          className={tab === "crawl" ? "active" : ""}
          onClick={() => setTab("crawl")}
        >
          <Compass size={14} />
          SPA 画面遷移クロール
        </button>
      </div>

      {error && (
        <p className="pw-demo-error" role="alert">
          {error}
        </p>
      )}

      {tab === "matrix" ? (
        <>
          <div className="pw-demo-controls">
            <div className="pw-demo-presets">
              {MATRIX_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={"pw-demo-chip" + (matrixPresetId === p.id ? " active" : "")}
                  disabled={busy}
                  onClick={() => {
                    setMatrixPresetId(p.id);
                    void runMatrix(p);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="pw-demo-action-bar" style={{ padding: 0, border: "none" }}>
              <span>{matrixPreset.desc}</span>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void runMatrix()}
              >
                <Play size={14} />
                {busy ? "4 パターン撮影中…" : "マトリクスを一括生成"}
              </button>
            </div>
          </div>
          {matrixRes ? (
            <div className="pw-demo-matrix-grid">
              {matrixRes.items.map((item) => (
                <figure key={item.profileId}>
                  <div className="pw-demo-thumb-frame">
                    <img src={item.snapshot.imageUrl} alt={item.name} />
                  </div>
                  <figcaption>
                    <strong>{item.name}</strong>
                    <span className={"pw-theme-tag " + (item.snapshot.colorScheme ?? "light")}>
                      {item.snapshot.colorScheme === "dark" ? "Dark" : "Light"}
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="pw-demo-placeholder">
              <Layers2 size={24} />
              <p>
                上のサンプルを選ぶか「マトリクスを一括生成」を押すと、Mobile / Tablet / Desktop /
                Dark の実レンダリング画像を並べて比較できます。
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="pw-demo-controls">
            <div className="pw-demo-presets">
              {CRAWL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={"pw-demo-chip" + (crawlPresetId === p.id ? " active" : "")}
                  disabled={busy}
                  onClick={() => {
                    setCrawlPresetId(p.id);
                    void runCrawl(p);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="pw-demo-action-bar" style={{ padding: 0, border: "none" }}>
              <span>{crawlPreset.desc}</span>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void runCrawl()}
              >
                <GitBranch size={14} />
                {busy ? "クロール中…" : "SPA リンクをクロール"}
              </button>
            </div>
          </div>
          {crawlRes ? (
            <div className="pw-demo-crawl-out">
              <div className="pw-demo-matrix-grid">
                {crawlRes.pages.map((pg) => (
                  <figure key={pg.url}>
                    <div className="pw-demo-thumb-frame">
                      {pg.snapshot && <img src={pg.snapshot.imageUrl} alt={pg.title || pg.url} />}
                    </div>
                    <figcaption>
                      <strong>{prettyDemoRoute(pg.url)}</strong>
                      <span>リンク {pg.links.length} 件</span>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div className="pw-demo-edges">
                <h3>検出した遷移エッジ ({crawlRes.edges.length} 本・自己ループ 0 件)</h3>
                <div className="pw-demo-edge-pills">
                  {crawlRes.edges.slice(0, 12).map((e, i) => (
                    <code key={i}>
                      {prettyDemoRoute(e.from)} → {prettyDemoRoute(e.to)}
                      {e.label ? ` (${e.label})` : ""}
                    </code>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="pw-demo-placeholder">
              <GitBranch size={24} />
              <p>
                上のサンプルを選ぶか「SPA リンクをクロール」を押すと、JS
                実行後の全画面と遷移グラフを自動抽出します。
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DiagnosticsDemoCard() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<SnapshotMeta | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);

  async function runDiagnostics() {
    setBusy(true);
    setError("");
    try {
      const target = new URL("/?pw-demo=buggy-target", location.href).href;
      const res = await pwCreateSnapshot({
        url: target,
        viewport: { width: 880, height: 520 },
        waitMs: 350,
      });
      setSnapshot(res.meta);
      setDiagnostics(res.diagnostics);
    } catch (e) {
      setError(e instanceof Error ? e.message : "自動診断に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pw-demo-card">
      <header className="pw-demo-head">
        <div>
          <span className="pw-demo-pill">柱 3 · Auto-Diagnostics Pack</span>
          <h1>自動診断パック（Console / Network / A11y）</h1>
          <p>
            意図的に Console エラー・404 API・alt
            欠落画像・名前なしボタン・低コントラスト文字を仕込んだ フィクスチャを Playwright
            で検査し、重複排除＆重要度順でピン表示します。
          </p>
        </div>
      </header>

      <div className="pw-demo-action-bar">
        <span>診断対象: /?pw-demo=buggy-target</span>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void runDiagnostics()}
        >
          <AlertTriangle size={14} />
          {busy ? "自動診断を実行中…" : "不具合ページを自動診断"}
        </button>
      </div>

      {error && (
        <p className="pw-demo-error" role="alert">
          {error}
        </p>
      )}

      {snapshot ? (
        <div className="pw-demo-snapshot-grid">
          <div className="pw-demo-stage">
            <img src={snapshot.imageUrl} alt="Diagnostics target" draggable={false} />
            {diagnostics
              .filter((d) => d.rect && d.rect.width > 0 && d.rect.height > 0)
              .map((d, i) => (
                <span
                  key={i}
                  className={"diag-pin " + d.severity}
                  title={`[${d.severity.toUpperCase()}/${d.kind}] ${d.message}`}
                  style={{
                    left: Math.min(96, Math.max(4, ((d.rect!.x + 6) / snapshot.width) * 100)) + "%",
                    top: Math.min(96, Math.max(4, ((d.rect!.y + 6) / snapshot.height) * 100)) + "%",
                  }}
                >
                  !
                </span>
              ))}
          </div>
          <aside className="pw-demo-side">
            <h3>検出された診断 ({diagnostics.length} 件)</h3>
            <ul className="diagnostics-list">
              {diagnostics.map((d, i) => (
                <li key={i} className={"diag-item " + d.severity}>
                  <div className="diag-item-head">
                    <span className="diag-tag">
                      {d.severity} / {d.kind}
                    </span>
                  </div>
                  <p>{d.message}</p>
                  {d.selector && <code>{d.selector}</code>}
                </li>
              ))}
            </ul>
          </aside>
        </div>
      ) : (
        <div className="pw-demo-placeholder">
          <AlertTriangle size={24} />
          <p>
            「不具合ページを自動診断」を押すと Console / Network / A11y の検出結果を一覧表示します。
          </p>
        </div>
      )}
    </div>
  );
}

function clampCropAxis(x1: number, x2: number, pad: number, minSpan: number, limit: number) {
  const safeLimit = Math.max(1, Math.floor(limit));
  const span = Math.min(safeLimit, Math.max(1, Math.floor(minSpan)));
  const a = Math.max(0, Math.floor(Math.min(x1, x2)));
  const b = Math.max(0, Math.ceil(Math.max(x1, x2)));
  const l0 = Math.min(safeLimit - span, Math.max(0, a - pad));
  const r0 = Math.min(safeLimit, b + pad);
  if (r0 >= l0 + span) return { lo: l0, hi: r0 };
  const mid = Math.floor((l0 + r0) / 2);
  const l1 = Math.min(safeLimit - span, Math.max(0, mid - Math.floor(span / 2)));
  return { lo: l1, hi: l1 + span };
}

function VerifyDemoCard() {
  const [scenarioId, setScenarioId] = useState<VerifyScenarioId>("cta");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [specCode, setSpecCode] = useState("");
  const [demoMark, setDemoMark] = useState<Mark | null>(null);
  const [demoBoard, setDemoBoard] = useState<Board | null>(null);

  const scenario = VERIFY_SCENARIOS.find((s) => s.id === scenarioId) ?? VERIFY_SCENARIOS[0];

  async function runVerifyFlow(nextScenario = scenario) {
    setBusy(true);
    setError("");
    try {
      const beforeUrl = new URL(
        `/?pw-demo=verify-target&scenario=${nextScenario.id}&fixed=0`,
        location.href,
      ).href;
      const afterUrl = new URL(
        `/?pw-demo=verify-target&scenario=${nextScenario.id}&fixed=1`,
        location.href,
      ).href;
      const viewport = { width: 880, height: 420 };

      // 1. Capture Before snapshot + DOM map so the mark rectangle wraps the exact target element.
      const beforeSnap = await pwCreateSnapshot({ url: beforeUrl, viewport, waitMs: 120 });
      const domMap = await loadSnapshotDomMap(beforeSnap.meta.domMapUrl);
      const targetNode =
        domMap.find((n) => n.selector === nextScenario.targetSelector) ??
        domMap.find((n) => n.selector.includes("demo-verify-target"));
      const box = targetNode?.rect ?? { x: 40, y: 120, width: 460, height: 80 };
      const padBox = 6;
      const sx1 = Math.max(0, box.x - padBox);
      const sy1 = Math.max(0, box.y - padBox);
      const sx2 = Math.min(viewport.width, box.x + box.width + padBox);
      const sy2 = Math.min(viewport.height, box.y + box.height + padBox);

      // Compute the exact same Lean 4 crop bounds as pw-worker.mjs verify()
      const rx = clampCropAxis(sx1, sx2, 140, Math.min(viewport.width, 320), viewport.width);
      const ry = clampCropAxis(sy1, sy2, 140, Math.min(viewport.height, 220), viewport.height);
      const srcW = Math.max(1, rx.hi - rx.lo);
      const srcH = Math.max(1, ry.hi - ry.lo);
      const scale = Math.min(1, 960 / srcW, 720 / srcH);
      const outW = Math.max(1, Math.round(srcW * scale));
      const outH = Math.max(1, Math.round(srcH * scale));

      const beforeImg = new Image();
      beforeImg.src = beforeSnap.meta.imageUrl;
      await beforeImg.decode();

      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = outW;
      cropCanvas.height = outH;
      const ctx = cropCanvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(beforeImg, rx.lo, ry.lo, srcW, srcH, 0, 0, outW, outH);
      const cropDataUrl = cropCanvas.toDataURL("image/png");
      const cropB64 = cropDataUrl.slice(cropDataUrl.indexOf(",") + 1);

      const mark: Mark = {
        id: `demo-verify-${nextScenario.id}`,
        num: 1,
        variant: nextScenario.id,
        viewport,
        kind: "rectangle",
        start: { x: sx1 / viewport.width, y: sy1 / viewport.height },
        end: { x: sx2 / viewport.width, y: sy2 / viewport.height },
        color: "#7652df",
        body: nextScenario.note,
        view: { href: afterUrl, scroll: { x: 0, y: 0 } },
        target: targetNode ?? {
          selector: nextScenario.targetSelector,
          tag: "div",
          rect: box,
          display: "flex",
          layout: "",
          gap: "12px",
          padding: "12px 16px",
          margin: "0px",
          font: "14px / 20px",
          color: "rgb(31, 27, 46)",
        },
        resolution: {
          body: nextScenario.resolution,
          at: new Date().toISOString(),
        },
      };
      const board: Board = {
        variants: [{ id: nextScenario.id, name: nextScenario.title, url: afterUrl }],
        marks: [mark],
        preferred: nextScenario.id,
      };

      // 2. Freeze Before export with exact replay recipe pointing to fixed=1 (simulating Agent fix)
      const exported = await sendAgentExport({
        boardKey: `scope.pw-demo.verify.${nextScenario.id}`,
        workspaceUrl: location.href,
        project: `Before/After デモ — ${nextScenario.title}`,
        preferred: nextScenario.id,
        prompt: `# ${nextScenario.title}\n#1 [四角形] ${nextScenario.note}`,
        crops: [
          {
            markId: mark.id,
            markNum: 1,
            label: nextScenario.title,
            mimeType: "image/png",
            data: cropB64,
            width: outW,
            height: outH,
          },
        ],
        marks: [{ id: mark.id, num: 1, body: mark.body }],
        markDetails: [mark],
        recipes: [
          {
            surfaceId: nextScenario.id,
            variantId: nextScenario.id,
            label: nextScenario.title,
            url: afterUrl,
            viewport,
            scroll: { x: 0, y: 0 },
          },
        ],
      });

      // 3. Call the real /api/pw/verify endpoint (same path MCP verify_export invokes)
      const verified = await pwVerifyExport({ exportId: exported.id });
      setReport(verified);
      setDemoMark(mark);
      setDemoBoard(board);
      setSpecCode(generateRegressionSpec(board, mark, viewport));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Before/After 検証に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  const item = report?.marks[0];
  return (
    <div className="pw-demo-card">
      <header className="pw-demo-head">
        <div>
          <span className="pw-demo-pill">柱 4 · Before / After & Regression Test</span>
          <h1>Before / After 自動検収ループ & .spec.ts 生成</h1>
          <p>
            実要素の DOM 座標から枠とクロップ範囲をピクセル一致させ、Before 凍結 →{" "}
            <code>/api/pw/verify</code> で修正後を再撮影 → 差分ハイライトと回帰テストを生成します。
          </p>
        </div>
      </header>

      <div className="pw-demo-controls">
        <div className="pw-demo-presets">
          {VERIFY_SCENARIOS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={"pw-demo-chip" + (scenarioId === s.id ? " active" : "")}
              disabled={busy}
              onClick={() => {
                setScenarioId(s.id);
                setReport(null);
                setSpecCode("");
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="pw-demo-action-bar" style={{ padding: 0, border: "none" }}>
          <span>指摘内容: 「{scenario.note}」</span>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void runVerifyFlow()}
          >
            <SplitSquareHorizontal size={14} />
            {busy ? "Before/After 検証中…" : "Before / After 自動検証を実行"}
          </button>
        </div>
      </div>

      {error && (
        <p className="pw-demo-error" role="alert">
          {error}
        </p>
      )}

      {report && item ? (
        <div className="pw-demo-verify-out">
          <div className="pw-demo-verify-banner">
            <CheckCircle2 size={15} />
            <strong>
              検証完了: Export {report.exportId} · rev #{report.rev} · {verificationDiffLabel(item)}
            </strong>
          </div>
          <div className="verify-compare-grid">
            {item.beforeCropUrl && (
              <figure>
                <figcaption>Before（凍結証跡）</figcaption>
                <img src={item.beforeCropUrl} alt="Before" />
              </figure>
            )}
            {item.afterCropUrl && (
              <figure>
                <figcaption>After（Playwright 再撮影）</figcaption>
                <img src={item.afterCropUrl} alt="After" />
              </figure>
            )}
            {item.diffUrl && (
              <figure>
                <figcaption>差分ハイライト（{item.diffRatio}%）</figcaption>
                <img src={item.diffUrl} alt="Diff" />
              </figure>
            )}
          </div>
          {specCode && (
            <div className="pw-demo-spec">
              <div className="pw-demo-spec-head">
                <span>
                  <FileCode2 size={14} /> 自動生成された回帰テスト (scope-mark-1.spec.ts)
                </span>
                {demoBoard && demoMark && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      downloadRegressionSpec(demoBoard, demoMark, { width: 880, height: 480 })
                    }
                  >
                    <Download size={13} />
                    .spec.ts を保存
                  </button>
                )}
              </div>
              <pre>{specCode}</pre>
            </div>
          )}
        </div>
      ) : (
        <div className="pw-demo-placeholder">
          <SplitSquareHorizontal size={24} />
          <p>
            「Before / After
            自動検証を実行」を押すと、実際のエクスポート凍結・再撮影・差分算出・テスト生成まで一気通貫で動きます。
          </p>
        </div>
      )}
    </div>
  );
}

export function PlaywrightDemoPage({ page }: { page: PlaywrightDemoPageId }) {
  if (page === "buggy-target") return <BuggyTargetFixture />;
  if (page === "verify-target") return <VerifyTargetFixture />;
  if (page === "sample-shop") return <SampleShopFixture />;
  if (page === "sample-dashboard") return <SampleDashboardFixture />;
  if (page === "sample-pricing") return <SamplePricingFixture />;
  if (page === "sample-landing") return <SampleLandingFixture />;
  if (page === "spa-shop-list") return <SpaShopFixture step="list" />;
  if (page === "spa-shop-detail") return <SpaShopFixture step="detail" />;
  if (page === "spa-shop-cart") return <SpaShopFixture step="cart" />;
  if (page === "spa-shop-done") return <SpaShopFixture step="done" />;
  if (page === "snapshot") return <SnapshotDemoCard />;
  if (page === "matrix") return <MatrixAndCrawlDemoCard />;
  if (page === "diagnostics") return <DiagnosticsDemoCard />;
  return <VerifyDemoCard />;
}
