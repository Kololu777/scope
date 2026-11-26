import { useState } from "react";
import {
  Focus,
  Globe,
  Grid2X2,
  Layers2,
  Minus,
  MonitorSmartphone,
  Move,
  Plus,
  RotateCcw,
  Scan,
  SlidersHorizontal,
} from "lucide-react";

export const responsiveUiOptions = [
  { id: "in-canvas", name: "案A · 無限キャンバス内でレスポンシブ展開" },
  { id: "separate-tab", name: "案B · 独立した「レスポンシブ」キャンバス" },
] as const;

export type ResponsiveUiMode = (typeof responsiveUiOptions)[number]["id"];

type DeviceDef = {
  id: string;
  badge: string;
  name: string;
  width: number;
  height: number;
};

const CATALOG: DeviceDef[] = [
  { id: "pc", badge: "PC", name: "PC", width: 1440, height: 900 },
  { id: "ipad-pro", badge: "iPad Pro", name: "iPad Pro", width: 1024, height: 1366 },
  { id: "iphone", badge: "iPhone", name: "iPhone", width: 393, height: 852 },
  { id: "galaxy", badge: "Galaxy", name: "Galaxy", width: 360, height: 780 },
];

const GLOBAL_DEFAULT = ["pc", "iphone"];

function MockResponsivePage({ width }: { width: number }) {
  const layout = width >= 1200 ? "desktop" : width >= 768 ? "tablet" : "mobile";
  return (
    <div className={"ru-mock-page " + layout}>
      <header className="ru-mock-nav">
        <b>Acme UI</b>
        {layout !== "mobile" ? (
          <nav>
            <span>機能</span>
            <span>料金</span>
            <span>ドキュメント</span>
          </nav>
        ) : (
          <span className="ru-mock-menu">☰</span>
        )}
        <span className="ru-mock-cta">無料で試す</span>
      </header>
      <section className="ru-mock-hero">
        <span className="ru-mock-eyebrow">{layout.toUpperCase()} BREAKPOINT</span>
        <h2>デザインと実装を同じ画面でレビュー</h2>
        <p>画面幅ごとに自動でカラム数とナビゲーションが切り替わります。</p>
      </section>
      <div className="ru-mock-cards">
        <div className="ru-mock-card">
          <strong>A · カード 1</strong>
          <span>余白・文字サイズ確認</span>
        </div>
        <div className="ru-mock-card">
          <strong>B · カード 2</strong>
          <span>折り返し・グリッド確認</span>
        </div>
        <div className="ru-mock-card">
          <strong>C · カード 3</strong>
          <span>タップ領域・視認性確認</span>
        </div>
      </div>
    </div>
  );
}

export function ResponsiveUiSample({ mode }: { mode: ResponsiveUiMode }) {
  const [tab, setTab] = useState<"grid" | "single" | "canvas" | "responsive">(
    mode === "in-canvas" ? "canvas" : "responsive",
  );
  const [expandResponsive, setExpandResponsive] = useState(true);
  const [globalIds, setGlobalIds] = useState<string[]>(GLOBAL_DEFAULT);
  const [boardOverride, setBoardOverride] = useState<string[] | null>(["pc", "ipad-pro", "iphone"]);
  const [scopeEdit, setScopeEdit] = useState<"board" | "global">("board");
  const [scale, setScale] = useState(0.32);

  const activeIds = boardOverride ?? globalIds;
  const activeDevices = CATALOG.filter((d) => activeIds.includes(d.id));
  const showingResponsive =
    (mode === "in-canvas" && tab === "canvas" && expandResponsive) ||
    (mode === "separate-tab" && tab === "responsive");

  function toggleDevice(id: string) {
    if (scopeEdit === "global") {
      setGlobalIds((prev) => {
        if (prev.includes(id)) return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
        return [...prev, id];
      });
      return;
    }
    const base = boardOverride ?? globalIds;
    const next = base.includes(id)
      ? base.length > 1
        ? base.filter((x) => x !== id)
        : base
      : [...base, id];
    setBoardOverride(next);
  }

  return (
    <div className="app-shell ru-sample">
      <header className="topbar">
        <div className="brand">
          <img src="/scope.svg" alt="" />
          <span>Scope</span>
        </div>
        <span className="brand-divider" />
        <nav className="breadcrumb">
          <span>
            <Layers2 size={14} /> ワークスペース
          </span>
          <strong>ランディング案</strong>
        </nav>
        <div className="top-actions">
          <button className="btn primary export-top" type="button">
            プロンプト出力
          </button>
        </div>
      </header>

      <div className="ru-work">
        <div className="canvas-controls">
          <div className="layout-switch" aria-label="表示方法">
            <button type="button" aria-pressed={tab === "grid"} onClick={() => setTab("grid")}>
              <Grid2X2 />
              グリッド
            </button>
            <button type="button" aria-pressed={tab === "single"} onClick={() => setTab("single")}>
              <Focus />
              単体
            </button>
            <button type="button" aria-pressed={tab === "canvas"} onClick={() => setTab("canvas")}>
              <Move />
              無限キャンバス
            </button>
            {mode === "separate-tab" && (
              <button
                type="button"
                aria-pressed={tab === "responsive"}
                onClick={() => setTab("responsive")}
              >
                <MonitorSmartphone />
                レスポンシブ
              </button>
            )}
          </div>

          {mode === "in-canvas" && tab === "canvas" && (
            <button
              type="button"
              className={"btn ru-expand-toggle" + (expandResponsive ? " active" : "")}
              aria-pressed={expandResponsive}
              onClick={() => setExpandResponsive((v) => !v)}
            >
              <MonitorSmartphone size={14} />
              レスポンシブ展開
            </button>
          )}
        </div>

        {showingResponsive && (
          <div className="ru-device-bar">
            <div className="ru-scope-switch" role="group" aria-label="設定の適用範囲">
              <button
                type="button"
                className={scopeEdit === "board" ? "active" : ""}
                onClick={() => setScopeEdit("board")}
              >
                <SlidersHorizontal size={12} />
                このボード{boardOverride ? "（個別）" : "（Global 継承）"}
              </button>
              <button
                type="button"
                className={scopeEdit === "global" ? "active" : ""}
                onClick={() => setScopeEdit("global")}
              >
                <Globe size={12} />
                Global 既定
              </button>
            </div>

            <div className="ru-chips">
              {CATALOG.map((d) => {
                const list = scopeEdit === "global" ? globalIds : activeIds;
                const on = list.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={"ru-chip" + (on ? " on" : "")}
                    aria-pressed={on}
                    onClick={() => toggleDevice(d.id)}
                  >
                    <strong>{d.name}</strong>
                    <span className="mono">
                      {d.width}×{d.height}
                    </span>
                  </button>
                );
              })}
              {scopeEdit === "board" && boardOverride && (
                <button
                  type="button"
                  className="link ru-reset-link"
                  onClick={() => setBoardOverride(null)}
                >
                  <RotateCcw size={12} />
                  Global に戻す
                </button>
              )}
            </div>
          </div>
        )}

        <div className="ru-stage">
          {showingResponsive ? (
            <>
              <div className="ru-canvas-strip">
                {activeDevices.map((d) => (
                  <article
                    key={d.id}
                    className="candidate ru-device-card"
                    style={{ width: Math.round(d.width * scale) + 2 }}
                  >
                    <div className="candidate-head">
                      <span className="letter chosen">{d.badge}</span>
                      <span className="ru-device-size mono">
                        {d.width} × {d.height}
                      </span>
                    </div>
                    <div
                      className="preview-window ru-mock-frame"
                      style={{
                        width: Math.round(d.width * scale),
                        height: Math.round(d.height * scale),
                      }}
                    >
                      <div
                        className="ru-mock-viewport"
                        style={{
                          width: d.width,
                          height: d.height,
                          transform: `scale(${scale})`,
                        }}
                      >
                        <MockResponsivePage width={d.width} />
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              <div className="canvas-navigation" role="group" aria-label="ズーム">
                <button
                  type="button"
                  className="icon tiny"
                  aria-label="縮小"
                  onClick={() => setScale((s) => Math.max(0.18, +(s - 0.05).toFixed(2)))}
                >
                  <Minus />
                </button>
                <output>{Math.round(scale * 100)}%</output>
                <button
                  type="button"
                  className="icon tiny"
                  aria-label="拡大"
                  onClick={() => setScale((s) => Math.min(0.65, +(s + 0.05).toFixed(2)))}
                >
                  <Plus />
                </button>
                <button type="button" className="fit-canvas" onClick={() => setScale(0.32)}>
                  <Scan size={14} />
                  全体表示
                </button>
              </div>
            </>
          ) : (
            <div className="ru-placeholder-mode">
              <p>
                {tab === "canvas"
                  ? "通常の無限キャンバス（候補 A / B を自由配置）。上の「レスポンシブ展開」をオンにすると対象端末が並びます。"
                  : `${tab === "grid" ? "グリッド" : "単体"}表示（通常モード）。`}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
