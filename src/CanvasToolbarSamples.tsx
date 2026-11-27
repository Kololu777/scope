import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  Code2,
  Focus,
  GitBranch,
  Hand,
  Layers2,
  LayoutGrid,
  MessageSquare,
  Minus,
  MonitorSmartphone,
  MousePointer2,
  Move,
  Plus,
  Scan,
  SlidersHorizontal,
  Square,
  Type,
} from "lucide-react";

export const canvasToolbarOptions = [
  { id: "pill-groups", name: "案A · ピル集約＋追加統合" },
  { id: "three-tabs-menu", name: "案B · 3タブ統合＋表示メニュー" },
  { id: "bottom-dock", name: "案C · 操作を左下ドックへ移設" },
  { id: "slim-subbar", name: "案D · 白サブバー＋ゴースト操作" },
] as const;

export type CanvasToolbarMode = (typeof canvasToolbarOptions)[number]["id"];

const SCREENS = [
  { id: "a", letter: "A", name: "ホーム", path: "/home" },
  { id: "b", letter: "B", name: "案件一覧", path: "/work" },
  { id: "c", letter: "C", name: "詳細画面", path: "/work/detail" },
  { id: "d", letter: "D", name: "設定", path: "/settings" },
];

const DEVICES = [
  { id: "pc", badge: "PC", label: "PC · 1440 × 900", width: 280, height: 175 },
  { id: "ipad", badge: "iPad", label: "iPad Pro · 1024 × 1366", width: 170, height: 220 },
  { id: "iphone", badge: "iPhone", label: "iPhone · 393 × 852", width: 108, height: 220 },
];

export function CanvasToolbarSample({ mode }: { mode: CanvasToolbarMode }) {
  const [view, setView] = useState<"canvas" | "single">("canvas");
  const [responsive, setResponsive] = useState(false);
  const [flowLines, setFlowLines] = useState(true);
  const [annotate, setAnnotate] = useState(true);
  const [arranged, setArranged] = useState(false);
  const [openMenu, setOpenMenu] = useState<"view" | "add" | null>(null);
  const [toast, setToast] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [openMenu]);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 1800);
  }

  function triggerArrange() {
    setArranged((v) => !v);
    flash("遷移構造に合わせて自動整列しました");
  }

  const isResponsive = view === "canvas" && responsive;
  const activeTab = view === "single" ? "single" : responsive ? "responsive" : "canvas";

  return (
    <div className={"app-shell ct-sample ct-mode-" + mode} ref={menuRef}>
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
          <strong>アプリ画面フロー</strong>
        </nav>
        <div className="top-actions">
          <button className="btn primary export-top" type="button">
            <Code2 size={15} />
            プロンプト出力
          </button>
        </div>
      </header>

      <div className="ct-body">
        <main className="ct-main">
          <div className="board-head ct-head">
            <div className="board-head-main">
              <div className="page-title">
                <h1>比較ボード</h1>
                <span className="counter">4</span>
              </div>
              <span className="head-divider" />
              <div className="board-meta">
                <span>自動 · 1920 × 1080</span>
              </div>
            </div>
            <div className="board-actions">
              {mode === "pill-groups" || mode === "bottom-dock" ? (
                <div className="ct-split-wrap">
                  <div className="ct-split-btn">
                    <button
                      type="button"
                      className="btn ct-split-main"
                      onClick={() => flash("候補を追加ダイアログを開く")}
                    >
                      <Plus size={15} />
                      候補を追加
                    </button>
                    <button
                      type="button"
                      className="btn ct-split-caret"
                      aria-label="追加メニュー"
                      aria-expanded={openMenu === "add"}
                      onClick={() => setOpenMenu((m) => (m === "add" ? null : "add"))}
                    >
                      <ChevronDown size={13} />
                    </button>
                  </div>
                  {openMenu === "add" && (
                    <div className="ct-popover ct-popover-right">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          flash("1 件の候補を追加");
                        }}
                      >
                        <Plus size={14} />
                        <span>1 件追加</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          flash("複数ルート一括追加モーダルを開く");
                        }}
                      >
                        <Layers2 size={14} />
                        <span>複数ルートを一括追加</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className="btn add-variant"
                  onClick={() => flash("候補を追加ダイアログを開く")}
                >
                  <Plus size={15} />
                  候補を追加
                </button>
              )}
            </div>
          </div>

          <section
            className={"canvas-area ct-canvas-area" + (mode === "slim-subbar" ? " has-subbar" : "")}
          >
            {/* ===== 案A: 3ゾーン集約（左: モード＋レスポンシブ / 中央: 連結ピル / 右: 注釈） ===== */}
            {mode === "pill-groups" && (
              <div className="ct-bar ct-bar-a">
                <div className="ct-bar-left">
                  <div className="layout-switch" aria-label="表示方法">
                    <button
                      type="button"
                      aria-pressed={view === "canvas"}
                      onClick={() => setView("canvas")}
                    >
                      <Move />
                      キャンバス
                    </button>
                    <button
                      type="button"
                      aria-pressed={view === "single"}
                      onClick={() => setView("single")}
                    >
                      <Focus />
                      単体
                    </button>
                  </div>
                  {view === "canvas" && (
                    <>
                      <span className="ct-vdiv" />
                      <div className="ct-pill-group">
                        <button
                          type="button"
                          className={"ct-pill-item" + (responsive ? " active" : "")}
                          aria-pressed={responsive}
                          onClick={() => setResponsive((v) => !v)}
                        >
                          <MonitorSmartphone size={14} />
                          レスポンシブ
                        </button>
                        {!responsive && (
                          <>
                            <span className="ct-pill-sep" />
                            <button
                              type="button"
                              className={"ct-pill-item" + (flowLines ? " active" : "")}
                              aria-pressed={flowLines}
                              onClick={() => setFlowLines((v) => !v)}
                            >
                              <GitBranch size={14} />
                              遷移線
                              <span className="ct-badge">3</span>
                            </button>
                            <span className="ct-pill-sep" />
                            <button type="button" className="ct-pill-item" onClick={triggerArrange}>
                              <LayoutGrid size={14} />
                              自動整列
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className={"mode-switch " + (annotate ? "on" : "")}
                  role="switch"
                  aria-checked={annotate}
                  onClick={() => setAnnotate((v) => !v)}
                >
                  <span className="switch-track">
                    <i />
                  </span>
                  注釈モード
                </button>
              </div>
            )}

            {/* ===== 案B: 3タブ統合（キャンバス | レスポンシブ | 単体）+ 右に表示メニュー ===== */}
            {mode === "three-tabs-menu" && (
              <div className="ct-bar ct-bar-b">
                <div className="layout-switch" aria-label="表示方法">
                  <button
                    type="button"
                    aria-pressed={activeTab === "canvas"}
                    onClick={() => {
                      setView("canvas");
                      setResponsive(false);
                    }}
                  >
                    <Move />
                    キャンバス
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeTab === "responsive"}
                    onClick={() => {
                      setView("canvas");
                      setResponsive(true);
                    }}
                  >
                    <MonitorSmartphone />
                    レスポンシブ
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeTab === "single"}
                    onClick={() => setView("single")}
                  >
                    <Focus />
                    単体
                  </button>
                </div>

                <div className="ct-bar-right">
                  {activeTab === "canvas" && (
                    <div className="ct-menu-wrap">
                      <button
                        type="button"
                        className={"btn ct-menu-trigger" + (openMenu === "view" ? " open" : "")}
                        aria-expanded={openMenu === "view"}
                        onClick={() => setOpenMenu((m) => (m === "view" ? null : "view"))}
                      >
                        <SlidersHorizontal size={13} />
                        表示
                        {flowLines && <i className="ct-dot" title="遷移線 ON" />}
                        <ChevronDown size={12} />
                      </button>
                      {openMenu === "view" && (
                        <div className="ct-popover ct-popover-right">
                          <button type="button" onClick={() => setFlowLines((v) => !v)}>
                            <GitBranch size={14} />
                            <span>遷移線を表示 (3)</span>
                            {flowLines && <Check size={14} className="ct-check" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              triggerArrange();
                            }}
                          >
                            <LayoutGrid size={14} />
                            <span>遷移に合わせて自動整列</span>
                          </button>
                          <div className="ct-popover-sep" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              flash("複数ルート一括追加モーダルを開く");
                            }}
                          >
                            <Layers2 size={14} />
                            <span>複数ルートを追加…</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className={"mode-switch " + (annotate ? "on" : "")}
                    role="switch"
                    aria-checked={annotate}
                    onClick={() => setAnnotate((v) => !v)}
                  >
                    <span className="switch-track">
                      <i />
                    </span>
                    注釈モード
                  </button>
                </div>
              </div>
            )}

            {/* ===== 案C: 上部は最小（キャンバス|単体 / レスポンシブ＋注釈）、操作は左下ドック ===== */}
            {mode === "bottom-dock" && (
              <div className="ct-bar ct-bar-c">
                <div className="layout-switch" aria-label="表示方法">
                  <button
                    type="button"
                    aria-pressed={view === "canvas"}
                    onClick={() => setView("canvas")}
                  >
                    <Move />
                    キャンバス
                  </button>
                  <button
                    type="button"
                    aria-pressed={view === "single"}
                    onClick={() => setView("single")}
                  >
                    <Focus />
                    単体
                  </button>
                </div>

                <div className="ct-bar-right">
                  {view === "canvas" && (
                    <button
                      type="button"
                      className={"btn ct-chip-btn" + (responsive ? " active" : "")}
                      aria-pressed={responsive}
                      onClick={() => setResponsive((v) => !v)}
                    >
                      <MonitorSmartphone size={14} />
                      レスポンシブ
                    </button>
                  )}
                  <button
                    type="button"
                    className={"mode-switch " + (annotate ? "on" : "")}
                    role="switch"
                    aria-checked={annotate}
                    onClick={() => setAnnotate((v) => !v)}
                  >
                    <span className="switch-track">
                      <i />
                    </span>
                    注釈モード
                  </button>
                </div>
              </div>
            )}

            {/* ===== 案D: 白背景のスリムサブバー＋枠なしゴースト操作 ===== */}
            {mode === "slim-subbar" && (
              <div className="ct-subbar">
                <div className="ct-bar-left">
                  <div className="layout-switch ct-compact-switch" aria-label="表示方法">
                    <button
                      type="button"
                      aria-pressed={view === "canvas"}
                      onClick={() => setView("canvas")}
                    >
                      <Move />
                      キャンバス
                    </button>
                    <button
                      type="button"
                      aria-pressed={view === "single"}
                      onClick={() => setView("single")}
                    >
                      <Focus />
                      単体
                    </button>
                  </div>
                  {view === "canvas" && (
                    <>
                      <span className="ct-vdiv" />
                      <div className="ct-ghost-group">
                        <button
                          type="button"
                          className={"ct-ghost-btn" + (responsive ? " active" : "")}
                          aria-pressed={responsive}
                          onClick={() => setResponsive((v) => !v)}
                        >
                          <MonitorSmartphone size={14} />
                          レスポンシブ
                        </button>
                        {!responsive && (
                          <>
                            <button
                              type="button"
                              className={"ct-ghost-btn" + (flowLines ? " active" : "")}
                              aria-pressed={flowLines}
                              onClick={() => setFlowLines((v) => !v)}
                            >
                              <GitBranch size={14} />
                              遷移線
                              <span className="ct-badge">3</span>
                            </button>
                            <button type="button" className="ct-ghost-btn" onClick={triggerArrange}>
                              <LayoutGrid size={14} />
                              自動整列
                            </button>
                            <button
                              type="button"
                              className="ct-ghost-btn"
                              onClick={() => flash("複数ルート一括追加モーダルを開く")}
                            >
                              <Layers2 size={14} />
                              ルート追加
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className={"mode-switch ct-inline-switch " + (annotate ? "on" : "")}
                  role="switch"
                  aria-checked={annotate}
                  onClick={() => setAnnotate((v) => !v)}
                >
                  <span className="switch-track">
                    <i />
                  </span>
                  注釈モード
                </button>
              </div>
            )}

            {/* ===== キャンバス本体プレビュー ===== */}
            <div className="ct-stage">
              {view === "single" ? (
                <div className="ct-single-card">
                  <div className="ct-card-head">
                    <span className="letter chosen">A</span>
                    <strong>ホーム</strong>
                    <span className="ct-url">http://localhost:3000/home</span>
                  </div>
                  <div className="ct-card-screen ct-screen-lg">
                    <div className="ct-mock-hero" />
                    <div className="ct-mock-row">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                </div>
              ) : isResponsive ? (
                <div className="ct-responsive-strip">
                  {DEVICES.map((d) => (
                    <div key={d.id} className="ct-card" style={{ width: d.width }}>
                      <div className="ct-card-head">
                        <span className="letter">{d.badge}</span>
                        <strong>{d.label}</strong>
                      </div>
                      <div className="ct-card-screen" style={{ height: d.height }}>
                        <div className="ct-mock-hero" />
                        <div className="ct-mock-row">
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={"ct-canvas-grid" + (arranged ? " is-flow" : "")}>
                  {flowLines && (
                    <svg className="ct-flow-svg" viewBox="0 0 640 360" aria-hidden="true">
                      <path d="M 290 88 C 325 88, 325 88, 355 88" />
                      <path d="M 155 168 C 155 200, 155 200, 155 224" />
                      <path d="M 290 282 C 325 282, 325 282, 355 282" />
                    </svg>
                  )}
                  {SCREENS.map((s, i) => (
                    <div key={s.id} className={"ct-card" + (i === 0 ? " selected" : "")}>
                      <div className="ct-card-head">
                        <span className={"letter" + (i === 0 ? " chosen" : "")}>{s.letter}</span>
                        <strong>{s.name}</strong>
                        <span className="ct-url">{s.path}</span>
                      </div>
                      <div className="ct-card-screen">
                        <div className="ct-mock-hero" />
                        <div className="ct-mock-row">
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {view === "canvas" && (
                <div className="canvas-navigation ct-nav-dock">
                  <button type="button" className="icon tiny" title="手のひらで移動">
                    <Hand size={14} />
                  </button>
                  <button type="button" className="icon tiny" title="縮小">
                    <Minus size={14} />
                  </button>
                  <output>68%</output>
                  <button type="button" className="icon tiny" title="拡大">
                    <Plus size={14} />
                  </button>
                  <button type="button" className="fit-canvas">
                    <Scan size={13} />
                    全体表示
                  </button>
                  {mode === "bottom-dock" && !responsive && (
                    <>
                      <span className="ct-dock-sep" />
                      <button
                        type="button"
                        className={"ct-dock-action" + (flowLines ? " active" : "")}
                        aria-pressed={flowLines}
                        onClick={() => setFlowLines((v) => !v)}
                      >
                        <GitBranch size={13} />
                        遷移線
                        <span className="ct-badge">3</span>
                      </button>
                      <button type="button" className="ct-dock-action" onClick={triggerArrange}>
                        <LayoutGrid size={13} />
                        自動整列
                      </button>
                    </>
                  )}
                </div>
              )}

              {toast && (
                <div className="ct-toast" role="status">
                  {toast}
                </div>
              )}
            </div>

            <div className="tool-area ct-tool-area">
              <div className="tool-dock">
                <div className="tool-group">
                  <button type="button" className="dock-btn" aria-pressed="true">
                    <MousePointer2 />
                  </button>
                  <button type="button" className="dock-btn">
                    <Square />
                  </button>
                  <button type="button" className="dock-btn">
                    <MessageSquare />
                  </button>
                  <button type="button" className="dock-btn">
                    <ArrowUpRight />
                  </button>
                  <button type="button" className="dock-btn">
                    <Circle />
                  </button>
                  <button type="button" className="dock-btn">
                    <Type />
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
