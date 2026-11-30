import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Code2,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers2,
  Link2,
  Plug,
  RefreshCw,
  Send,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import "./prompt-export-samples.css";

export const promptExportGeminiOptions = [
  {
    id: "side-sheet",
    name: "Gemini 案A · 右サイドドロワー（文脈維持シート）",
    summary: "比較ボードを見せたまま右シートで出力。宛先ピル＋チップ条件＋分割送信ボタンに集約",
  },
  {
    id: "split-studio",
    name: "Gemini 案B · 2ペイン・プレビュースタジオ",
    summary: "左に大きな画像/本文確認、右に条件と送信先コンソールを分離して視線迷子を解消",
  },
  {
    id: "quick-popover",
    name: "Gemini 案C · 1クリック・クイックポップオーバー",
    summary: "普段はボタン直下の極小カードで即送信。詳細設定・画像・本文は必要な時だけ展開",
  },
  {
    id: "destination-tabs",
    name: "Gemini 案D · 送り方ファースト・3レーン統合",
    summary: "TUI Agent / コピー・PNG / MCP を上タブで対等に扱い、条件分岐と隠しメニューを廃止",
  },
] as const;

export type PromptExportGeminiMode = (typeof promptExportGeminiOptions)[number]["id"];

type ScopeOption = "all" | "one" | "responsive";
type FilterOption = "todo" | "sent" | "all";
type DestMode = "agent" | "clipboard" | "mcp";

const AGENTS = [
  { id: "codex-1", name: "codex", dir: "scope", state: "待機中", busy: false },
  { id: "claude-1", name: "claude", dir: "landing-web", state: "対応中", busy: true },
] as const;

const SAMPLE_MARKS = [
  {
    id: "m-1",
    num: 1,
    variant: "B · 中央寄せ案",
    kind: "四角形",
    status: "todo" as const,
    body: "ヒーロー見出しの上下余白を少し詰めて、CTA がファーストビューに収まるようにしたい",
    selector: "section.hero > h1",
  },
  {
    id: "m-2",
    num: 2,
    variant: "B · 中央寄せ案",
    kind: "コメント",
    status: "todo" as const,
    body: "プライマリボタンのコントラストを上げて視認性を改善",
    selector: "button.cta-primary",
  },
  {
    id: "m-3",
    num: 3,
    variant: "C · カード強調案",
    kind: "四角形",
    status: "todo" as const,
    body: "3列カードの高さを揃えて下辺がガタつかないようにする",
    selector: ".feature-grid > .card",
  },
  {
    id: "m-4",
    num: 4,
    variant: "A · 現行ヒーロー",
    kind: "矢印",
    status: "sent" as const,
    body: "ナビゲーション右端の余白を 16px に統一",
    selector: "header.site-nav",
  },
];

const SAMPLE_DIAGNOSTICS = [
  "[ERROR/console] Uncaught TypeError: Cannot read properties of undefined (reading 'track')",
  "[WARN/network] GET /api/pricing-tiers 404 Not Found",
  "[WARN/a11y] button.cta-secondary のコントラスト比が 3.4:1（推奨 4.5:1 以上）",
];

function scopeLabel(scope: ScopeOption) {
  if (scope === "all") return "全 4 候補";
  if (scope === "one") return "選択中のみ (B)";
  return "レスポンシブ (PC/iPad/SP)";
}

function filterLabel(filter: FilterOption) {
  if (filter === "todo") return "未出力のみ";
  if (filter === "sent") return "出力済みのみ";
  return "すべての状態";
}

function buildSamplePrompt(
  scope: ScopeOption,
  filter: FilterOption,
  marks: typeof SAMPLE_MARKS,
  includeDiagnostics: boolean,
  hasDiagnostics: boolean,
) {
  const lines = [
    "# ランディング案 — UI レビュー",
    "添付の比較画像と番号付き注釈を参照し、未完了のフィードバックに沿ってソースコードを修正してください。",
    `出力範囲: ${scopeLabel(scope)} / 対象: ${filterLabel(filter)}`,
    "採用候補: B · 中央寄せ案",
    "",
  ];
  if (!marks.length) {
    lines.push("（該当する注釈はありません）");
  } else {
    for (const m of marks) {
      lines.push(`#${m.num} [${m.kind}] ${m.body}`);
      lines.push(`  候補: ${m.variant} · 対象: ${m.selector}`);
      lines.push(`  注釈ID: ${m.id}`);
    }
  }
  if (hasDiagnostics && includeDiagnostics) {
    lines.push("", "## 自動診断（Console / Network / A11y）");
    for (const d of SAMPLE_DIAGNOSTICS) lines.push(`- ${d}`);
  }
  return lines.join("\n");
}

function CompositePreview({
  scope,
  marksCount,
  tall = false,
  mini = false,
  capturingLabel = "",
}: {
  scope: ScopeOption;
  marksCount: number;
  tall?: boolean;
  mini?: boolean;
  capturingLabel?: string;
}) {
  const cells =
    scope === "responsive"
      ? [
          {
            key: "pc",
            title: "PC 1440×900",
            dark: false,
            mark1Num: marksCount > 0 ? 1 : 0,
            mark2Num: marksCount > 1 ? 2 : 0,
          },
          {
            key: "ipad",
            title: "iPad 820×1180",
            dark: false,
            mark1Num: 0,
            mark2Num: marksCount > 2 ? 3 : 0,
          },
          { key: "sp", title: "SP 390×844", dark: false, mark1Num: 0, mark2Num: 0 },
        ]
      : scope === "one"
        ? [
            {
              key: "b",
              title: "B · 中央寄せ案 ★",
              dark: false,
              mark1Num: marksCount > 0 ? 1 : 0,
              mark2Num: marksCount > 1 ? 2 : 0,
            },
          ]
        : [
            { key: "a", title: "A · 現行", dark: false, mark1Num: 0, mark2Num: 0 },
            {
              key: "b",
              title: "B · 中央寄せ ★",
              dark: false,
              mark1Num: marksCount > 0 ? 1 : 0,
              mark2Num: marksCount > 1 ? 2 : 0,
            },
            {
              key: "c",
              title: "C · カード強調",
              dark: false,
              mark1Num: marksCount > 2 ? 3 : 0,
              mark2Num: 0,
            },
            { key: "d", title: "D · ダーク案", dark: true, mark1Num: 0, mark2Num: 0 },
          ];
  const colClass = scope === "one" ? "cols-1" : scope === "responsive" ? "cols-3" : "cols-2";

  return (
    <div className={"pe-composite " + colClass + (tall ? " tall" : "") + (mini ? " mini" : "")}>
      {cells.map((c) => (
        <div className="pe-comp-cell" key={c.key}>
          {!mini && (
            <div className="pe-comp-cell-head">
              <span>{c.title}</span>
            </div>
          )}
          <div className={"pe-comp-cell-body" + (c.dark ? " is-dark" : "")}>
            <div className="pe-comp-bar" />
            <div className="pe-comp-block" />
            {c.mark1Num > 0 && (
              <div
                className="pe-comp-mark"
                style={{ top: "24%", left: "14%", width: "56%", height: "34%" }}
              >
                {!mini && <span>{c.mark1Num}</span>}
              </div>
            )}
            {c.mark2Num > 0 && (
              <div
                className="pe-comp-mark"
                style={{ bottom: "16%", right: "14%", width: "32%", height: "24%" }}
              >
                {!mini && <span>{c.mark2Num}</span>}
              </div>
            )}
          </div>
        </div>
      ))}
      {capturingLabel && <div className="pe-comp-flash">{capturingLabel}</div>}
    </div>
  );
}

function BackgroundBoard({ dimmed }: { dimmed: boolean }) {
  const cards = [
    { letter: "A", name: "現行ヒーロー", preferred: false, dark: false, pin: null },
    { letter: "B", name: "中央寄せ案", preferred: true, dark: false, pin: 1 },
    { letter: "C", name: "カード強調案", preferred: false, dark: false, pin: 3 },
    { letter: "D", name: "ダーク案", preferred: false, dark: true, pin: null },
  ];
  return (
    <div className={"pe-board-grid" + (dimmed ? " is-dimmed" : "")} aria-hidden="true">
      {cards.map((card) => (
        <div className="pe-mock-card" key={card.letter}>
          <div className="pe-mock-card-head">
            <span className="pe-letter">{card.letter}</span>
            <span>{card.name}</span>
            {card.preferred && <span className="pe-star-tag">★ 採用候補</span>}
          </div>
          <div className={"pe-mock-viewport" + (card.dark ? " is-dark" : "")}>
            <div className="pe-skel-nav">
              <div className="pe-skel-pill" style={{ width: 64 }} />
              <div className="pe-skel-pill" style={{ width: 96 }} />
            </div>
            <div className="pe-skel-hero">
              <div className="pe-skel-title" />
              <div className="pe-skel-line" />
              <div className="pe-skel-cta" />
            </div>
            <div className="pe-skel-cols">
              <div className="pe-skel-box" />
              <div className="pe-skel-box" />
              <div className="pe-skel-box" />
            </div>
            {card.pin === 1 && (
              <>
                <div className="pe-pin-rect" style={{ top: 44, left: 22, width: 170, height: 52 }}>
                  <span className="pe-pin-badge">1</span>
                </div>
                <div className="pe-pin-rect" style={{ top: 104, left: 26, width: 84, height: 30 }}>
                  <span className="pe-pin-badge">2</span>
                </div>
              </>
            )}
            {card.pin === 3 && (
              <div className="pe-pin-rect" style={{ bottom: 18, left: 20, right: 20, height: 74 }}>
                <span className="pe-pin-badge">3</span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PromptExportGeminiSample({ mode }: { mode: PromptExportGeminiMode }) {
  // Interactive demo state toggles (lets user test connected/disconnected, diagnostics, fallback)
  const [agentConnected, setAgentConnected] = useState(true);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(AGENTS[0].id);
  const [hasDiagnostics, setHasDiagnostics] = useState(true);
  const [fallbackActive, setFallbackActive] = useState(false);

  // Shared export controls
  const [scope, setScope] = useState<ScopeOption>("all");
  const [filter, setFilter] = useState<FilterOption>("todo");
  const [includeDiag, setIncludeDiag] = useState(true);
  const [markedSent, setMarkedSent] = useState(false);
  const [capturingLabel, setCapturingLabel] = useState("");
  const [toast, setToast] = useState("");

  // Proposal-specific interactive UI states
  const [destMode, setDestMode] = useState<DestMode>("agent");
  const [previewTab, setPreviewTab] = useState<"summary" | "image" | "prompt">("image");
  const [sheetTab, setSheetTab] = useState<"summary" | "prompt">("summary");
  const [popExpanded, setPopExpanded] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [dPromptOpen, setDPromptOpen] = useState(false);
  const [autoMarkOnCopy, setAutoMarkOnCopy] = useState(true);
  const [mcpId, setMcpId] = useState("exp_01j9k4m2");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [openMenu]);

  // Keep destination aligned cleanly when toggling connection state in demo
  const effectiveDest: DestMode =
    mode === "destination-tabs"
      ? destMode
      : !agentConnected && destMode === "agent"
        ? "clipboard"
        : destMode;

  const activeAgent = AGENTS.find((a) => a.id === selectedAgentId) ?? AGENTS[0];

  const filteredMarks = useMemo(() => {
    const byScope =
      scope === "one" ? SAMPLE_MARKS.filter((m) => m.variant.startsWith("B")) : SAMPLE_MARKS;
    return byScope.filter((m) => (filter === "all" ? true : m.status === filter));
  }, [scope, filter]);

  const promptText = useMemo(
    () => buildSamplePrompt(scope, filter, filteredMarks, includeDiag, hasDiagnostics),
    [scope, filter, filteredMarks, includeDiag, hasDiagnostics],
  );

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast((cur) => (cur === message ? "" : cur)), 2400);
  }

  function runRetake(kind: "pw" | "tab") {
    setOpenMenu(null);
    setCapturingLabel(kind === "pw" ? "実ブラウザで撮影中…" : "このタブから撮影中…");
    window.setTimeout(() => {
      setCapturingLabel("");
      setFallbackActive(kind === "pw");
      notify(
        kind === "pw"
          ? "実ブラウザで再撮影しました（自動診断 3 件を更新）"
          : "このタブの表示そのままを再撮影しました",
      );
    }, 650);
  }

  function triggerSendAgent() {
    setMarkedSent(true);
    notify(`${activeAgent.name} (${activeAgent.dir}) に送信しました — TUI が自動で開始します`);
  }

  function triggerCopy(withImage: boolean) {
    if (autoMarkOnCopy) setMarkedSent(true);
    notify(withImage ? "比較画像とプロンプトをコピーしました" : "プロンプト本文をコピーしました");
  }

  function triggerDownloadPng() {
    notify("比較画像 scope-review.png を保存しました");
  }

  function triggerMcpSave() {
    const nextId = "exp_" + Math.random().toString(36).slice(2, 8);
    setMcpId(nextId);
    setMarkedSent(true);
    notify(`MCP 用に保存しました（ID: ${nextId}）— 呼び出し指示をコピー済み`);
  }

  const diagActive = hasDiagnostics && includeDiag;
  const diagCount = hasDiagnostics ? SAMPLE_DIAGNOSTICS.length : 0;

  return (
    <div className="pe-root" ref={rootRef}>
      {/* Topbar */}
      <header className="pe-topbar">
        <div className="pe-brand">
          <img src="/scope.svg" alt="" />
          <span>Scope</span>
        </div>
        <span className="pe-sep" />
        <nav className="pe-crumb">
          <Layers2 size={14} />
          <span>ワークスペース</span>
          <span>/</span>
          <strong>ランディング案</strong>
        </nav>
        <div className="pe-top-right">
          <span className={"pe-agent-chip" + (agentConnected ? " is-on" : "")}>
            <i
              className={"pe-dot " + (agentConnected ? (activeAgent.busy ? "busy" : "online") : "")}
            />
            {agentConnected ? `${activeAgent.name} · ${activeAgent.dir}` : "Agent 未接続"}
          </span>
          <button
            type="button"
            className="pe-top-export-btn is-active"
            onClick={() => notify("プロンプト出力は開いています")}
          >
            <Code2 size={14} />
            プロンプト出力
          </button>
        </div>
      </header>

      {/* Main Stage */}
      <div className="pe-stage">
        <BackgroundBoard dimmed={mode === "split-studio" || mode === "destination-tabs"} />

        {/* ============================================================
            案A: 右サイドドロワー（文脈維持シート）
            ============================================================ */}
        {mode === "side-sheet" && (
          <aside className="pe-sheet" aria-label="プロンプト出力シート">
            <div className="pe-sheet-head">
              <div className="pe-sheet-title-row">
                <h2>プロンプト出力</h2>
                <button
                  type="button"
                  className="pe-icon-btn"
                  aria-label="閉じる"
                  onClick={() => notify("シートを閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              {/* Unified Destination Picker */}
              <div className="pe-menu-wrap">
                <button
                  type="button"
                  className={
                    "pe-dest-pill" +
                    (effectiveDest === "agent" && agentConnected ? " is-connected" : "")
                  }
                  onClick={() => setOpenMenu((m) => (m === "dest" ? null : "dest"))}
                >
                  <span className="pe-dest-pill-left">
                    {effectiveDest === "agent" && agentConnected ? (
                      <>
                        <i className={"pe-dot " + (activeAgent.busy ? "busy" : "online")} />
                        <span>{activeAgent.name}</span>
                        <span className="pe-dest-sub">
                          {activeAgent.dir} · {activeAgent.state}
                        </span>
                      </>
                    ) : effectiveDest === "mcp" ? (
                      <>
                        <Terminal size={14} />
                        <span>MCP ID で渡す</span>
                        <span className="pe-dest-sub">get_export</span>
                      </>
                    ) : (
                      <>
                        <ImageIcon size={14} />
                        <span>クリップボード / PNG</span>
                        <span className="pe-dest-sub">手動で貼り付け</span>
                      </>
                    )}
                  </span>
                  <ChevronDown size={14} />
                </button>
                {openMenu === "dest" && (
                  <div className="pe-menu left" style={{ width: "100%" }}>
                    {agentConnected ? (
                      AGENTS.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          className={
                            "pe-menu-item" +
                            (effectiveDest === "agent" && selectedAgentId === a.id
                              ? " is-selected"
                              : "")
                          }
                          onClick={() => {
                            setSelectedAgentId(a.id);
                            setDestMode("agent");
                            setOpenMenu(null);
                          }}
                        >
                          <i className={"pe-dot " + (a.busy ? "busy" : "online")} />
                          <span>
                            {a.name} ({a.dir})
                          </span>
                          <span className="pe-dest-sub" style={{ marginLeft: "auto" }}>
                            {a.state}
                          </span>
                        </button>
                      ))
                    ) : (
                      <button
                        type="button"
                        className="pe-menu-item"
                        onClick={() => {
                          setAgentConnected(true);
                          setDestMode("agent");
                          setOpenMenu(null);
                          notify("TUI Agent に接続しました");
                        }}
                      >
                        <Plug size={14} />
                        <span>TUI Agent を接続する…</span>
                      </button>
                    )}
                    <div className="pe-menu-sep" />
                    <button
                      type="button"
                      className={
                        "pe-menu-item" + (effectiveDest === "clipboard" ? " is-selected" : "")
                      }
                      onClick={() => {
                        setDestMode("clipboard");
                        setOpenMenu(null);
                      }}
                    >
                      <ImageIcon size={14} />
                      <span>クリップボード（画像と本文コピー）</span>
                    </button>
                    <button
                      type="button"
                      className={"pe-menu-item" + (effectiveDest === "mcp" ? " is-selected" : "")}
                      onClick={() => {
                        setDestMode("mcp");
                        setOpenMenu(null);
                      }}
                    >
                      <Link2 size={14} />
                      <span>MCP 用に保存して ID をコピー</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="pe-sheet-body">
              {/* Compact Filter Chips */}
              <div className="pe-chip-row">
                <div className="pe-menu-wrap">
                  <button
                    type="button"
                    className="pe-filter-chip"
                    onClick={() => setOpenMenu((m) => (m === "scope" ? null : "scope"))}
                  >
                    <span>{scopeLabel(scope)}</span>
                    <ChevronDown size={12} />
                  </button>
                  {openMenu === "scope" && (
                    <div className="pe-menu left">
                      {(["all", "one", "responsive"] as ScopeOption[]).map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={"pe-menu-item" + (scope === s ? " is-selected" : "")}
                          onClick={() => {
                            setScope(s);
                            setOpenMenu(null);
                          }}
                        >
                          {scope === s && <Check size={13} />}
                          <span>{scopeLabel(s)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pe-menu-wrap">
                  <button
                    type="button"
                    className="pe-filter-chip"
                    onClick={() => setOpenMenu((m) => (m === "filter" ? null : "filter"))}
                  >
                    <span>
                      {filterLabel(filter)} ({filteredMarks.length})
                    </span>
                    <ChevronDown size={12} />
                  </button>
                  {openMenu === "filter" && (
                    <div className="pe-menu left">
                      {(["todo", "sent", "all"] as FilterOption[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={"pe-menu-item" + (filter === f ? " is-selected" : "")}
                          onClick={() => {
                            setFilter(f);
                            setOpenMenu(null);
                          }}
                        >
                          {filter === f && <Check size={13} />}
                          <span>{filterLabel(f)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {hasDiagnostics && (
                  <button
                    type="button"
                    className={"pe-filter-chip" + (includeDiag ? " is-active" : "")}
                    onClick={() => setIncludeDiag((v) => !v)}
                  >
                    <Sparkles size={12} />
                    <span>診断 {diagCount}件</span>
                  </button>
                )}
              </div>

              {/* Composite Preview Card (Retake moved cleanly to header menu) */}
              <div className="pe-card">
                <div className="pe-card-bar">
                  <span>比較画像</span>
                  <div className="pe-menu-wrap">
                    <button
                      type="button"
                      className="pe-btn sm ghost"
                      onClick={() => setOpenMenu((m) => (m === "retake" ? null : "retake"))}
                    >
                      <Camera size={13} />
                      撮り直す
                      <ChevronDown size={12} />
                    </button>
                    {openMenu === "retake" && (
                      <div className="pe-menu">
                        <button
                          type="button"
                          className="pe-menu-item"
                          onClick={() => runRetake("pw")}
                        >
                          <Sparkles size={13} />
                          <span>実ブラウザで撮り直す（診断更新）</span>
                        </button>
                        <button
                          type="button"
                          className="pe-menu-item"
                          onClick={() => runRetake("tab")}
                        >
                          <Camera size={13} />
                          <span>このタブの表示そのまま撮る</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="pe-card-inner">
                  <CompositePreview
                    scope={scope}
                    marksCount={filteredMarks.length}
                    capturingLabel={capturingLabel}
                  />
                  {fallbackActive && (
                    <div className="pe-notice-inline">
                      <span>別オリジンのため実ブラウザで自動撮影しました</span>
                      <button type="button" className="pe-btn sm" onClick={() => runRetake("tab")}>
                        タブから撮る
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Scannable Notes Summary vs Raw Prompt Toggle */}
              <div className="pe-card">
                <div className="pe-card-bar">
                  <div className="pe-seg">
                    <button
                      type="button"
                      className={sheetTab === "summary" ? "is-on" : ""}
                      onClick={() => setSheetTab("summary")}
                    >
                      含める注釈 ({filteredMarks.length})
                    </button>
                    <button
                      type="button"
                      className={sheetTab === "prompt" ? "is-on" : ""}
                      onClick={() => setSheetTab("prompt")}
                    >
                      生プロンプト
                    </button>
                  </div>
                  <button
                    type="button"
                    className="pe-btn sm ghost"
                    onClick={() => triggerCopy(false)}
                  >
                    <ClipboardCopy size={12} />
                    本文コピー
                  </button>
                </div>
                <div className="pe-card-inner">
                  {sheetTab === "summary" ? (
                    <div className="pe-mark-list">
                      {filteredMarks.map((m) => (
                        <div className="pe-mark-row" key={m.id}>
                          <span className="pe-mark-num">{m.num}</span>
                          <div className="pe-mark-text">
                            <strong>{m.body}</strong>
                            <span>
                              {m.variant} · {m.selector}
                            </span>
                          </div>
                        </div>
                      ))}
                      {diagActive && (
                        <div className="pe-mark-row">
                          <Sparkles size={15} style={{ color: "#7151d4", marginTop: 2 }} />
                          <div className="pe-mark-text">
                            <strong>自動診断 {diagCount} 件を添付</strong>
                            <span>Console 1 · Network 1 · A11y 1</span>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <pre className="pe-prompt-pre" style={{ maxHeight: 168 }}>
                      {promptText}
                    </pre>
                  )}
                </div>
              </div>
            </div>

            {/* Sticky Split Footer */}
            <div className="pe-sheet-foot">
              <div className="pe-menu-wrap">
                <div className="pe-split-cta">
                  <button
                    type="button"
                    className="pe-btn primary pe-split-main"
                    onClick={() => {
                      if (effectiveDest === "agent" && agentConnected) triggerSendAgent();
                      else if (effectiveDest === "mcp") triggerMcpSave();
                      else triggerCopy(true);
                    }}
                  >
                    {effectiveDest === "agent" && agentConnected ? (
                      <>
                        <Send size={14} />
                        {activeAgent.name} に送る
                      </>
                    ) : effectiveDest === "mcp" ? (
                      <>
                        <Terminal size={14} />
                        MCP 用に保存して ID をコピー
                      </>
                    ) : (
                      <>
                        <ImageIcon size={14} />
                        画像と本文をコピー
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="pe-btn primary pe-split-caret"
                    aria-label="その他の出力方法"
                    onClick={() => setOpenMenu((m) => (m === "more" ? null : "more"))}
                  >
                    <ChevronUp size={14} />
                  </button>
                </div>
                {openMenu === "more" && (
                  <div className="pe-menu up">
                    <button
                      type="button"
                      className="pe-menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        triggerCopy(true);
                      }}
                    >
                      <ImageIcon size={13} />
                      <span>画像と本文をコピー</span>
                    </button>
                    <button
                      type="button"
                      className="pe-menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        triggerCopy(false);
                      }}
                    >
                      <ClipboardCopy size={13} />
                      <span>本文のみコピー</span>
                    </button>
                    <button
                      type="button"
                      className="pe-menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        triggerDownloadPng();
                      }}
                    >
                      <Download size={13} />
                      <span>PNG を保存</span>
                    </button>
                    <button
                      type="button"
                      className="pe-menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        triggerMcpSave();
                      }}
                    >
                      <Terminal size={13} />
                      <span>MCP ID を発行・コピー</span>
                    </button>
                    <div className="pe-menu-sep" />
                    <button
                      type="button"
                      className="pe-menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        setMarkedSent(true);
                        notify("含まれる未出力注釈を出力済みにしました");
                      }}
                    >
                      <Check size={13} />
                      <span>手動コピー分を出力済みにする</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="pe-foot-meta">
                <span>
                  {markedSent ? "出力済みに更新されました" : "送信・コピー時に未出力を自動更新"}
                </span>
                <span>{promptText.length} 文字</span>
              </div>
            </div>
          </aside>
        )}

        {/* ============================================================
            案B: 2ペイン・プレビュースタジオ（左: 確認 / 右: 設定・送信）
            ============================================================ */}
        {mode === "split-studio" && (
          <div className="pe-backdrop">
            <section className="pe-studio" aria-label="プロンプト出力スタジオ">
              <div className="pe-studio-head">
                <div className="pe-studio-head-left">
                  <h2>プロンプト出力</h2>
                  <span className="pe-tag violet">
                    注釈 {filteredMarks.length} 件{diagActive ? ` + 診断 ${diagCount} 件` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  className="pe-icon-btn"
                  aria-label="閉じる"
                  onClick={() => notify("ダイアログを閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="pe-studio-grid">
                {/* Left Pane: Large Visual / Prompt Inspector */}
                <div className="pe-studio-left">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <div className="pe-seg">
                      <button
                        type="button"
                        className={previewTab !== "prompt" ? "is-on" : ""}
                        onClick={() => setPreviewTab("image")}
                      >
                        比較画像プレビュー
                      </button>
                      <button
                        type="button"
                        className={previewTab === "prompt" ? "is-on" : ""}
                        onClick={() => setPreviewTab("prompt")}
                      >
                        プロンプト本文 ({promptText.split("\n").length}行)
                      </button>
                    </div>
                    {previewTab === "prompt" ? (
                      <button
                        type="button"
                        className="pe-btn sm"
                        onClick={() => triggerCopy(false)}
                      >
                        <ClipboardCopy size={12} />
                        本文コピー
                      </button>
                    ) : (
                      <button type="button" className="pe-btn sm" onClick={triggerDownloadPng}>
                        <Download size={12} />
                        PNG
                      </button>
                    )}
                  </div>

                  <div className="pe-studio-stage">
                    {previewTab !== "prompt" ? (
                      <CompositePreview
                        scope={scope}
                        marksCount={filteredMarks.length}
                        tall
                        capturingLabel={capturingLabel}
                      />
                    ) : (
                      <pre className="pe-prompt-pre" style={{ flex: 1, maxHeight: 430 }}>
                        {promptText}
                      </pre>
                    )}
                  </div>

                  <div className="pe-studio-util">
                    <span>
                      {fallbackActive ? (
                        <span className="pe-tag amber">
                          <AlertTriangle size={11} />
                          実ブラウザで自動撮影
                        </span>
                      ) : (
                        <span>ライブプレビューから撮影済み</span>
                      )}
                    </span>
                    <div style={{ display: "inline-flex", gap: 6 }}>
                      <button type="button" className="pe-btn sm" onClick={() => runRetake("pw")}>
                        <Sparkles size={12} />
                        実ブラウザで撮る
                      </button>
                      <button type="button" className="pe-btn sm" onClick={() => runRetake("tab")}>
                        <Camera size={12} />
                        このタブから撮る
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Pane: Dispatch Console */}
                <div className="pe-studio-right">
                  <div>
                    <div className="pe-section-label">1. 含める内容</div>
                    <div className="pe-scope-pills" style={{ marginBottom: 8 }}>
                      {(
                        [
                          ["all", "全候補 (4)"],
                          ["one", "選択中のみ"],
                          ["responsive", "レスポンシブ"],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={"pe-scope-pill" + (scope === val ? " is-on" : "")}
                          onClick={() => setScope(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      <div className="pe-inline-field">
                        <span>フィードバック状態</span>
                        <select
                          value={filter}
                          onChange={(e) => setFilter(e.target.value as FilterOption)}
                        >
                          <option value="todo">未出力のみ (3)</option>
                          <option value="sent">出力済みのみ (1)</option>
                          <option value="all">すべて (4)</option>
                        </select>
                      </div>

                      {hasDiagnostics && (
                        <div className="pe-inline-field">
                          <span>
                            自動診断を添付{" "}
                            <span style={{ color: "#72727e" }}>
                              (Console/Network/A11y · {diagCount}件)
                            </span>
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={includeDiag}
                            className={"pe-switch" + (includeDiag ? " is-on" : "")}
                            onClick={() => setIncludeDiag((v) => !v)}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="pe-section-label">2. 出力先</div>
                    <div className="pe-radio-cards">
                      <button
                        type="button"
                        className={"pe-radio-card" + (effectiveDest === "agent" ? " is-on" : "")}
                        onClick={() => {
                          if (!agentConnected) {
                            setAgentConnected(true);
                            notify("デモ用 TUI Agent を接続状態にしました");
                          }
                          setDestMode("agent");
                        }}
                      >
                        <div className="pe-radio-head">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                            <i
                              className={
                                "pe-dot " +
                                (agentConnected ? (activeAgent.busy ? "busy" : "online") : "")
                              }
                            />
                            TUI Agent に直接送信
                          </span>
                          <span className={"pe-tag " + (agentConnected ? "green" : "")}>
                            {agentConnected ? `${activeAgent.name} 接続中` : "未接続"}
                          </span>
                        </div>
                        <div className="pe-radio-desc">
                          {agentConnected
                            ? `送信すると ${activeAgent.name} (${activeAgent.dir}) が自動で動き出し、完了もカンバンに反映`
                            : "scope-tui を起動すると自動で接続されます（クリックで接続テスト）"}
                        </div>
                      </button>

                      <button
                        type="button"
                        className={
                          "pe-radio-card" + (effectiveDest === "clipboard" ? " is-on" : "")
                        }
                        onClick={() => setDestMode("clipboard")}
                      >
                        <div className="pe-radio-head">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                            <ImageIcon size={14} />
                            クリップボード / PNG で渡す
                          </span>
                          <span className="pe-tag">画像＋本文</span>
                        </div>
                        <div className="pe-radio-desc">
                          チャット欄へそのまま貼り付け。本文のみコピー・PNG保存も可
                        </div>
                      </button>

                      <button
                        type="button"
                        className={"pe-radio-card" + (effectiveDest === "mcp" ? " is-on" : "")}
                        onClick={() => setDestMode("mcp")}
                      >
                        <div className="pe-radio-head">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                            <Terminal size={14} />
                            MCP ID を発行してコピー
                          </span>
                          <span className="pe-tag">get_export</span>
                        </div>
                        <div className="pe-radio-desc">
                          画像とクロップをローカル保存し、短い呼び出し指示だけを貼り付け
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="pe-studio-foot">
                    {effectiveDest === "agent" && agentConnected ? (
                      <div style={{ display: "flex", gap: 8 }}>
                        <select
                          aria-label="送信先 Agent"
                          value={selectedAgentId}
                          onChange={(e) => setSelectedAgentId(e.target.value)}
                          style={{
                            border: "1px solid #d5d1df",
                            borderRadius: 7,
                            padding: "0 8px",
                            fontSize: 12,
                            background: "#fff",
                          }}
                        >
                          {AGENTS.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({a.dir})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="pe-btn primary"
                          style={{ flex: 1 }}
                          onClick={triggerSendAgent}
                        >
                          <Send size={14} />
                          {activeAgent.name} に送る
                        </button>
                      </div>
                    ) : effectiveDest === "mcp" ? (
                      <button type="button" className="pe-btn primary" onClick={triggerMcpSave}>
                        <Terminal size={14} />
                        MCP 用に保存して呼び出し指示をコピー
                      </button>
                    ) : (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" className="pe-btn" onClick={() => triggerCopy(false)}>
                          <ClipboardCopy size={13} />
                          本文のみ
                        </button>
                        <button
                          type="button"
                          className="pe-btn primary"
                          style={{ flex: 1 }}
                          onClick={() => triggerCopy(true)}
                        >
                          <ImageIcon size={14} />
                          画像と本文をコピー
                        </button>
                      </div>
                    )}
                    <div className="pe-foot-meta">
                      <span>
                        {markedSent ? "出力済みに記録済み" : "コピー・送信で自動出力済み"}
                      </span>
                      <button
                        type="button"
                        style={{ color: "#7151d4", fontWeight: 600, fontSize: 11 }}
                        onClick={() => {
                          setMarkedSent(true);
                          notify("手動コピー分を出力済みにしました");
                        }}
                      >
                        手動で出力済みにする
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ============================================================
            案C: 1クリック・クイックポップオーバー（普段は極小＋詳細展開）
            ============================================================ */}
        {mode === "quick-popover" && (
          <section
            className={"pe-popover" + (popExpanded ? " is-expanded" : "")}
            aria-label="クイックプロンプト出力"
          >
            {/* Compact Summary Row */}
            <div className="pe-pop-summary">
              <div className="pe-pop-thumb">
                <CompositePreview
                  scope={scope}
                  marksCount={filteredMarks.length}
                  mini
                  capturingLabel={capturingLabel ? "撮影中" : ""}
                />
              </div>
              <div className="pe-pop-meta">
                <h3>
                  <span>未出力 {filteredMarks.length} 件</span>
                  <span className="pe-tag violet">{scopeLabel(scope)}</span>
                </h3>
                <p>
                  採用: B · 中央寄せ案
                  {hasDiagnostics && (
                    <>
                      {" · "}
                      <button
                        type="button"
                        style={{
                          color: includeDiag ? "#6242c5" : "#8b8a9b",
                          fontWeight: 600,
                          fontSize: 11.5,
                          textDecoration: "underline",
                        }}
                        onClick={() => setIncludeDiag((v) => !v)}
                      >
                        診断 {includeDiag ? `${diagCount}件 ON` : "OFF"}
                      </button>
                    </>
                  )}
                </p>
                {fallbackActive && (
                  <span className="pe-tag amber" style={{ alignSelf: "flex-start" }}>
                    実ブラウザ自動撮影済み
                  </span>
                )}
              </div>
              <button
                type="button"
                className="pe-icon-btn"
                title="再撮影"
                onClick={() => runRetake("tab")}
              >
                <RefreshCw size={14} />
              </button>
            </div>

            {/* Primary 1-Click Action Zone */}
            <div className="pe-pop-action-area">
              {agentConnected ? (
                <>
                  <div className="pe-pop-agent-row">
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontWeight: 600,
                      }}
                    >
                      <i className={"pe-dot " + (activeAgent.busy ? "busy" : "online")} />
                      送信先 Agent
                    </span>
                    <select
                      aria-label="送信先 Agent"
                      value={selectedAgentId}
                      onChange={(e) => setSelectedAgentId(e.target.value)}
                    >
                      {AGENTS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.dir})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="pe-btn primary"
                    style={{ width: "100%", height: 38 }}
                    onClick={triggerSendAgent}
                  >
                    <Send size={15} />
                    {activeAgent.name} に今すぐ送る
                  </button>
                  <div className="pe-pop-quick-icons">
                    <button type="button" className="pe-btn sm" onClick={() => triggerCopy(true)}>
                      <ImageIcon size={12} />
                      画像＋本文
                    </button>
                    <button type="button" className="pe-btn sm" onClick={() => triggerCopy(false)}>
                      <ClipboardCopy size={12} />
                      本文コピー
                    </button>
                    <button type="button" className="pe-btn sm" onClick={triggerMcpSave}>
                      <Terminal size={12} />
                      MCP ID
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="pe-btn primary"
                    style={{ width: "100%", height: 38 }}
                    onClick={() => triggerCopy(true)}
                  >
                    <ImageIcon size={15} />
                    画像と本文をコピー
                  </button>
                  <div className="pe-pop-quick-icons">
                    <button type="button" className="pe-btn sm" onClick={() => triggerCopy(false)}>
                      <ClipboardCopy size={12} />
                      本文のみ
                    </button>
                    <button type="button" className="pe-btn sm" onClick={triggerDownloadPng}>
                      <Download size={12} />
                      PNG 保存
                    </button>
                    <button type="button" className="pe-btn sm" onClick={triggerMcpSave}>
                      <Terminal size={12} />
                      MCP ID
                    </button>
                  </div>
                  <div className="pe-foot-meta">
                    <span>TUI 未接続（手動コピーで即貼り付け）</span>
                    <button
                      type="button"
                      style={{ color: "#7151d4", fontWeight: 600, fontSize: 11 }}
                      onClick={() => {
                        setAgentConnected(true);
                        notify("TUI Agent を接続しました");
                      }}
                    >
                      Agent を接続…
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Expandable Full Controls & Preview */}
            <button
              type="button"
              className="pe-pop-expand-btn"
              aria-expanded={popExpanded}
              onClick={() => setPopExpanded((v) => !v)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Eye size={13} />
                {popExpanded ? "詳細・プレビューを閉じる" : "詳細設定・画像と本文を確認"}
              </span>
              {popExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {popExpanded && (
              <div className="pe-pop-drawer">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div className="pe-inline-field">
                    <span>範囲</span>
                    <select value={scope} onChange={(e) => setScope(e.target.value as ScopeOption)}>
                      <option value="all">全 4 候補</option>
                      <option value="one">選択中のみ</option>
                      <option value="responsive">レスポンシブ</option>
                    </select>
                  </div>
                  <div className="pe-inline-field">
                    <span>状態</span>
                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value as FilterOption)}
                    >
                      <option value="todo">未出力のみ</option>
                      <option value="sent">出力済みのみ</option>
                      <option value="all">すべて</option>
                    </select>
                  </div>
                </div>

                <CompositePreview
                  scope={scope}
                  marksCount={filteredMarks.length}
                  capturingLabel={capturingLabel}
                />

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "inline-flex", gap: 6 }}>
                    <button type="button" className="pe-btn sm" onClick={() => runRetake("pw")}>
                      <Sparkles size={12} />
                      実ブラウザ再撮影
                    </button>
                    <button type="button" className="pe-btn sm" onClick={() => runRetake("tab")}>
                      <Camera size={12} />
                      タブ再撮影
                    </button>
                  </div>
                  <button
                    type="button"
                    className="pe-btn sm ghost"
                    onClick={() => {
                      setMarkedSent(true);
                      notify("手動コピー分を出力済みにしました");
                    }}
                  >
                    手動で出力済みにする
                  </button>
                </div>

                <pre className="pe-prompt-pre" style={{ maxHeight: 135 }}>
                  {promptText}
                </pre>
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            案D: 宛先ファースト・3レーン統合モーダル
            ============================================================ */}
        {mode === "destination-tabs" && (
          <div className="pe-backdrop">
            <section className="pe-modal-d" aria-label="プロンプト出力（送り方別タブ）">
              <div className="pe-d-head">
                <div className="pe-d-title-row">
                  <h2>プロンプト出力</h2>
                  <button
                    type="button"
                    className="pe-icon-btn"
                    aria-label="閉じる"
                    onClick={() => notify("ダイアログを閉じます")}
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="pe-d-tabs" role="tablist" aria-label="送り方">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={destMode === "agent"}
                    className={"pe-d-tab" + (destMode === "agent" ? " is-on" : "")}
                    onClick={() => setDestMode("agent")}
                  >
                    <Send size={13} />
                    <span>TUI Agent</span>
                    <i
                      className={
                        "pe-dot " + (agentConnected ? (activeAgent.busy ? "busy" : "online") : "")
                      }
                    />
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={destMode === "clipboard"}
                    className={"pe-d-tab" + (destMode === "clipboard" ? " is-on" : "")}
                    onClick={() => setDestMode("clipboard")}
                  >
                    <ClipboardCopy size={13} />
                    <span>コピー / PNG</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={destMode === "mcp"}
                    className={"pe-d-tab" + (destMode === "mcp" ? " is-on" : "")}
                    onClick={() => setDestMode("mcp")}
                  >
                    <Terminal size={13} />
                    <span>MCP 連携</span>
                  </button>
                </div>
              </div>

              {/* Shared 1-row Compact Package Bar */}
              <div className="pe-d-bundle-bar">
                <span style={{ fontSize: 11.5, fontWeight: 700, color: "#686778" }}>出力内容:</span>
                <select
                  aria-label="出力する候補"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as ScopeOption)}
                  style={{
                    height: 28,
                    padding: "0 8px",
                    borderRadius: 999,
                    border: "1px solid #d7d4e2",
                    background: "#fff",
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  <option value="all">全 4 候補</option>
                  <option value="one">選択中のみ (B)</option>
                  <option value="responsive">レスポンシブ (3端末)</option>
                </select>
                <select
                  aria-label="含めるフィードバック"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as FilterOption)}
                  style={{
                    height: 28,
                    padding: "0 8px",
                    borderRadius: 999,
                    border: "1px solid #d7d4e2",
                    background: "#fff",
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  <option value="todo">
                    未出力のみ ({SAMPLE_MARKS.filter((m) => m.status === "todo").length})
                  </option>
                  <option value="sent">出力済みのみ (1)</option>
                  <option value="all">すべて ({SAMPLE_MARKS.length})</option>
                </select>
                {hasDiagnostics && (
                  <button
                    type="button"
                    className={"pe-filter-chip" + (includeDiag ? " is-active" : "")}
                    onClick={() => setIncludeDiag((v) => !v)}
                  >
                    <Sparkles size={11} />
                    <span>診断 +{diagCount}</span>
                  </button>
                )}
                {fallbackActive && (
                  <span className="pe-tag amber" style={{ marginLeft: "auto" }}>
                    実ブラウザ自動撮影
                  </span>
                )}
              </div>

              <div className="pe-d-body">
                {/* Compact Side-by-Side Preview Strip */}
                <div className="pe-d-preview-strip">
                  <div className="pe-card">
                    <div className="pe-card-bar">
                      <span>比較画像</span>
                      <div style={{ display: "inline-flex", gap: 4 }}>
                        <button
                          type="button"
                          className="pe-btn sm ghost"
                          title="実ブラウザで再撮影"
                          onClick={() => runRetake("pw")}
                        >
                          <Sparkles size={12} />
                          実ブラウザ
                        </button>
                        <button
                          type="button"
                          className="pe-btn sm ghost"
                          title="このタブから再撮影"
                          onClick={() => runRetake("tab")}
                        >
                          <Camera size={12} />
                          タブ
                        </button>
                      </div>
                    </div>
                    <div className="pe-card-inner">
                      <CompositePreview
                        scope={scope}
                        marksCount={filteredMarks.length}
                        capturingLabel={capturingLabel}
                      />
                    </div>
                  </div>

                  <div className="pe-card" style={{ display: "flex", flexDirection: "column" }}>
                    <div className="pe-card-bar">
                      <span>
                        <FileText size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                        プロンプト ({filteredMarks.length}件)
                      </span>
                      <button
                        type="button"
                        className="pe-btn sm ghost"
                        onClick={() => setDPromptOpen((v) => !v)}
                      >
                        {dPromptOpen ? "要約に戻す" : "全文を見る"}
                      </button>
                    </div>
                    <div className="pe-card-inner" style={{ flex: 1, overflow: "auto" }}>
                      {dPromptOpen ? (
                        <pre className="pe-prompt-pre" style={{ maxHeight: 170 }}>
                          {promptText}
                        </pre>
                      ) : (
                        <div className="pe-mark-list">
                          {filteredMarks.map((m) => (
                            <div className="pe-mark-row" key={m.id}>
                              <span className="pe-mark-num">{m.num}</span>
                              <div className="pe-mark-text">
                                <strong>{m.body}</strong>
                                <span>{m.variant}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Delivery Tab Panel (No hidden <details>, first-class per method) */}
                {destMode === "agent" && (
                  <div className="pe-d-panel">
                    {agentConnected ? (
                      <>
                        <div className="pe-d-agent-grid">
                          {AGENTS.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              className={
                                "pe-d-agent-card" + (selectedAgentId === a.id ? " is-on" : "")
                              }
                              onClick={() => setSelectedAgentId(a.id)}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  fontSize: 12.5,
                                  fontWeight: 700,
                                }}
                              >
                                <i className={"pe-dot " + (a.busy ? "busy" : "online")} />
                                <span>{a.name}</span>
                                <span className="pe-tag" style={{ marginLeft: "auto" }}>
                                  {a.state}
                                </span>
                              </div>
                              <span style={{ fontSize: 11, color: "#72727e" }}>
                                リポジトリ: {a.dir}
                              </span>
                            </button>
                          ))}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                          }}
                        >
                          <span style={{ fontSize: 11.5, color: "#706f80" }}>
                            送信すると TUI が自動で動き出し、対応中・完了もカンバンに反映されます。
                          </span>
                          <button
                            type="button"
                            className="pe-btn primary"
                            onClick={triggerSendAgent}
                          >
                            <Send size={14} />
                            {activeAgent.name} に送る
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          ローカル TUI Agent がまだ起動していません
                        </div>
                        <div className="pe-d-cmd">
                          <code>./scripts/scope-tui codex</code>
                          <button
                            type="button"
                            className="pe-btn sm"
                            onClick={() => notify("起動コマンドをコピーしました")}
                          >
                            <ClipboardCopy size={12} />
                            コピー
                          </button>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                          }}
                        >
                          <span style={{ fontSize: 11.5, color: "#72727e" }}>
                            手動で貼り付ける場合は上の「コピー / PNG」タブからすぐ出力できます。
                          </span>
                          <button
                            type="button"
                            className="pe-btn sm"
                            onClick={() => {
                              setAgentConnected(true);
                              notify("デモ用に TUI 接続状態へ切り替えました");
                            }}
                          >
                            <Plug size={12} />
                            接続をシミュレート
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {destMode === "clipboard" && (
                  <div className="pe-d-panel">
                    <div className="pe-d-copy-grid">
                      <button
                        type="button"
                        className="pe-d-copy-tile is-primary"
                        onClick={() => triggerCopy(true)}
                      >
                        <ImageIcon size={16} style={{ color: "#6242c5" }} />
                        <strong>画像と本文をコピー</strong>
                        <span>そのままチャット欄へ貼り付け（推奨）</span>
                      </button>
                      <button
                        type="button"
                        className="pe-d-copy-tile"
                        onClick={() => triggerCopy(false)}
                      >
                        <ClipboardCopy size={16} style={{ color: "#4e4d5e" }} />
                        <strong>本文のみコピー</strong>
                        <span>テキスト指示だけをクリップボードへ</span>
                      </button>
                      <button type="button" className="pe-d-copy-tile" onClick={triggerDownloadPng}>
                        <Download size={16} style={{ color: "#4e4d5e" }} />
                        <strong>PNG を保存</strong>
                        <span>比較画像をファイルとして書き出し</span>
                      </button>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: 11.5,
                      }}
                    >
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          margin: 0,
                          fontWeight: 500,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={autoMarkOnCopy}
                          onChange={(e) => setAutoMarkOnCopy(e.target.checked)}
                        />
                        コピー後に含まれる未出力注釈を「出力済み」にする
                      </label>
                      <button
                        type="button"
                        style={{ color: "#7151d4", fontWeight: 600, fontSize: 11.5 }}
                        onClick={() => {
                          setMarkedSent(true);
                          notify("手動コピー分を出力済みにしました");
                        }}
                      >
                        今すぐ出力済みにする
                      </button>
                    </div>
                  </div>
                )}

                {destMode === "mcp" && (
                  <div className="pe-d-panel">
                    <div style={{ fontSize: 12, color: "#575668", lineHeight: 1.55 }}>
                      比較画像・各注釈の拡大クロップ・自動診断をローカル保存し、Agent から{" "}
                      <code>get_export</code> で受け取れる短い指示文をコピーします。
                    </div>
                    <div className="pe-d-cmd">
                      <code>
                        Scope MCP の get_export(&quot;{mcpId}&quot;) を確認して対応してください。
                      </code>
                      <button type="button" className="pe-btn primary sm" onClick={triggerMcpSave}>
                        <ClipboardCopy size={12} />
                        保存してコピー
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* Unobtrusive State Simulator Strip */}
        <div className="pe-demo-strip" role="group" aria-label="表示状態の切り替え">
          <span className="pe-demo-label">状態テスト</span>
          <button
            type="button"
            className={"pe-demo-btn" + (agentConnected ? " is-on" : "")}
            onClick={() => setAgentConnected((v) => !v)}
          >
            TUI: {agentConnected ? "接続中" : "未接続"}
          </button>
          <button
            type="button"
            className={"pe-demo-btn" + (hasDiagnostics ? " is-on" : "")}
            onClick={() => setHasDiagnostics((v) => !v)}
          >
            診断: {hasDiagnostics ? "3件" : "0件"}
          </button>
          <button
            type="button"
            className={"pe-demo-btn" + (fallbackActive ? " is-on" : "")}
            onClick={() => setFallbackActive((v) => !v)}
          >
            自動撮影通知: {fallbackActive ? "ON" : "OFF"}
          </button>
        </div>

        {toast && (
          <div className="pe-toast" role="status">
            <Check size={14} style={{ color: "#6be596" }} />
            <span>{toast}</span>
          </div>
        )}
      </div>
    </div>
  );
}
