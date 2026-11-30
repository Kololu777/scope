import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Code2,
  Command,
  Download,
  FileText,
  Frame,
  Image as ImageIcon,
  Layers2,
  LayoutList,
  Map as MapIcon,
  MonitorSmartphone,
  MousePointer2,
  Plug,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  X,
  type LucideIcon,
} from "lucide-react";
import "./prompt-export-v2-samples.css";

export const promptExportV2GeminiOptions = [
  {
    id: "clear-sheet",
    name: "Gemini V2 案A · クリア選択＋コマンド一覧（縦 1 ページ）",
    summary:
      "G の分かりやすい対象タイルと H のコマンド一覧を 1 ページに統合。画像・本文はインライン展開",
  },
  {
    id: "split-command",
    name: "Gemini V2 案B · 左で選ぶ・右で送る（2 カラム 1 ページ）",
    summary: "左に G の対象・条件一覧、右にライブ確認と H の実行リストを並べてスクロール不要に",
  },
  {
    id: "unified-palette",
    name: "Gemini V2 案C · 検索できる 1 ページパレット（遷移なし）",
    summary:
      "H のコマンドパレットに常時表示の項目セレクターとインライン確認を組み込み、画面遷移を廃止",
  },
  {
    id: "grouped-rows",
    name: "Gemini V2 案D · 設定シート型 1 ページ（行ベース整理）",
    summary:
      "項目名＋説明＋選択肢を 1 行リズムで整列させ、すべての設定と受け渡し方法をひと目で把握",
  },
] as const;

export type PromptExportV2GeminiMode = (typeof promptExportV2GeminiOptions)[number]["id"];

type ScopeId = "all" | "one" | "responsive" | "outer" | "canvas";
type FilterId = "todo" | "sent" | "all";

type ScopeDef = {
  id: ScopeId;
  label: string;
  shortLabel: string;
  detail: string;
  screens: number;
  icon: LucideIcon;
};

const SCOPES: readonly ScopeDef[] = [
  {
    id: "all",
    label: "全候補",
    shortLabel: "全候補",
    detail: "2候補・外側の Scope・キャンバス",
    screens: 4,
    icon: Layers2,
  },
  {
    id: "one",
    label: "選択中の候補",
    shortLabel: "選択中",
    detail: "A · ナイトエディションのみ",
    screens: 1,
    icon: MousePointer2,
  },
  {
    id: "responsive",
    label: "レスポンシブ",
    shortLabel: "レスポンシブ",
    detail: "候補 A · PC / iPad / iPhone",
    screens: 3,
    icon: MonitorSmartphone,
  },
  {
    id: "outer",
    label: "外側の Scope",
    shortLabel: "外側 Scope",
    detail: "ボードの操作画面全体",
    screens: 1,
    icon: Frame,
  },
  {
    id: "canvas",
    label: "無限キャンバス",
    shortLabel: "キャンバス",
    detail: "比較候補の配置図",
    screens: 1,
    icon: MapIcon,
  },
];

const AGENTS = [
  { id: "codex", name: "Codex CLI", dir: "scope", state: "待機中", busy: false },
  { id: "claude", name: "Claude Code", dir: "alpine-web", state: "対応中", busy: true },
] as const;

const MARKS = [
  {
    id: "m1",
    num: 1,
    scope: "all" as const,
    variant: "A · ナイトエディション",
    kind: "コメント",
    status: "todo" as const,
    body: "見出しと山の稜線の間に余白を設けて可読性を上げたい",
    selector: "header.hero > h1",
  },
  {
    id: "m2",
    num: 2,
    scope: "all" as const,
    variant: "A · ナイトエディション",
    kind: "四角形",
    status: "todo" as const,
    body: "Read the story ボタンの上下パディングを 2px 増やす",
    selector: "a.story-cta",
  },
  {
    id: "m3",
    num: 3,
    scope: "all" as const,
    variant: "B · レイクエディション",
    kind: "四角形",
    status: "todo" as const,
    body: "写真カードの角丸を 12px に統一する",
    selector: "figure.lake-card",
  },
  {
    id: "m4",
    num: 4,
    scope: "outer" as const,
    variant: "外側の Scope",
    kind: "コメント",
    status: "todo" as const,
    body: "ツールバー右側の間隔を少し広げたい",
    selector: ".canvas-controls",
  },
  {
    id: "m5",
    num: 5,
    scope: "all" as const,
    variant: "B · レイクエディション",
    kind: "矢印",
    status: "sent" as const,
    body: "サブタイトルの行間を 1.6 に調整",
    selector: ".issue-sub",
  },
];

const DIAGNOSTICS = [
  "[ERROR/console] Uncaught TypeError: Cannot read properties of undefined (reading 'track')",
  "[WARN/network] GET /api/issues/latest 404 Not Found",
  "[WARN/a11y] a.story-cta のコントラスト比が 3.6:1（推奨 4.5:1 以上）",
];

function filterMarks(scope: ScopeId, filter: FilterId) {
  const byScope = MARKS.filter((m) => {
    if (scope === "all") return true;
    if (scope === "one" || scope === "responsive") return m.variant.startsWith("A");
    if (scope === "outer") return m.scope === "outer";
    return m.num === 1 || m.num === 3;
  });
  return byScope.filter((m) => (filter === "all" ? true : m.status === filter));
}

function buildPromptText(
  scope: ScopeDef,
  filter: FilterId,
  marks: typeof MARKS,
  includeDiag: boolean,
) {
  const filterName =
    filter === "todo" ? "未出力のみ" : filter === "sent" ? "出力済みのみ" : "すべての状態";
  const lines = [
    "# Alpine Journal — UI レビュー",
    "添付の比較画像と番号付き注釈を参照し、未完了のフィードバックに沿ってソースコードを修正してください。",
    `出力範囲: ${scope.label} (${scope.detail}) / 状態: ${filterName}`,
    "採用候補: A · ナイトエディション",
    "",
  ];
  for (const m of marks) {
    lines.push(`#${m.num} [${m.kind}] ${m.body}`);
    lines.push(`  候補: ${m.variant} · 対象: ${m.selector} · ID: ${m.id}`);
  }
  if (!marks.length) lines.push("（該当する注釈はありません）");
  if (includeDiag) {
    lines.push("", "## 自動診断（Console / Network / A11y）");
    for (const d of DIAGNOSTICS) lines.push("- " + d);
  }
  return lines.join("\n");
}

function CompositeThumb({
  scope,
  tall = false,
  compact = false,
  capturing = "",
}: {
  scope: ScopeId;
  tall?: boolean;
  compact?: boolean;
  capturing?: string;
}) {
  const cells =
    scope === "responsive"
      ? [
          { key: "pc", title: "PC 1440×900", img: "/demo/photos/ridge.jpg", pin: "1" },
          { key: "ipad", title: "iPad 820×1180", img: "/demo/photos/ridge.jpg", pin: "2" },
          { key: "sp", title: "SP 390×844", img: "/demo/photos/ridge.jpg", pin: "" },
        ]
      : scope === "one"
        ? [{ key: "a", title: "A · ナイトエディション ★", img: "/demo/photos/ridge.jpg", pin: "1" }]
        : scope === "outer"
          ? [{ key: "outer", title: "外側の Scope", img: "/demo/photos/dusk.jpg", pin: "4" }]
          : scope === "canvas"
            ? [
                {
                  key: "canvas",
                  title: "無限キャンバス配置図",
                  img: "/demo/photos/valley.jpg",
                  pin: "3",
                },
              ]
            : [
                { key: "a", title: "A · ナイト ★", img: "/demo/photos/ridge.jpg", pin: "1" },
                { key: "b", title: "B · レイク", img: "/demo/photos/lake.jpg", pin: "3" },
              ];
  const colClass = scope === "responsive" ? "cols-3" : cells.length === 1 ? "cols-1" : "cols-2";

  return (
    <div
      className={"pe2-thumb-grid " + colClass + (tall ? " tall" : "") + (compact ? " compact" : "")}
    >
      {cells.map((c) => (
        <div className="pe2-thumb-cell" key={c.key}>
          {!compact && <div className="pe2-thumb-cap">{c.title}</div>}
          <div className="pe2-thumb-img" style={{ backgroundImage: `url(${c.img})` }}>
            {c.pin && (
              <span className="pe2-thumb-pin" style={{ top: "36%", left: "44%" }}>
                {c.pin}
              </span>
            )}
          </div>
        </div>
      ))}
      {capturing && <div className="pe2-thumb-busy">{capturing}</div>}
    </div>
  );
}

export function PromptExportV2GeminiSample({ mode }: { mode: PromptExportV2GeminiMode }) {
  // Demo toggles in topbar
  const [agentConnected, setAgentConnected] = useState(true);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(AGENTS[0].id);
  const [hasDiag, setHasDiag] = useState(true);
  const [fallbackNotice, setFallbackNotice] = useState(false);

  // Core export selections (always on 1 page)
  const [scope, setScope] = useState<ScopeId>("all");
  const [filter, setFilter] = useState<FilterId>("todo");
  const [includeDiag, setIncludeDiag] = useState(true);
  const [markedSent, setMarkedSent] = useState(false);
  const [capturing, setCapturing] = useState("");
  const [toast, setToast] = useState("");

  // Local inline expand states (never leaves the page)
  const [inlinePreviewA, setInlinePreviewA] = useState<"none" | "image" | "prompt">("none");
  const [previewTabB, setPreviewTabB] = useState<"image" | "prompt">("image");
  const [queryC, setQueryC] = useState("");
  const [selectedCmdIdx, setSelectedCmdIdx] = useState(0);
  const [showPromptC, setShowPromptC] = useState(false);
  const [showPromptD, setShowPromptD] = useState(false);

  const scopeDef = SCOPES.find((s) => s.id === scope) ?? SCOPES[0];
  const activeAgent = AGENTS.find((a) => a.id === selectedAgentId) ?? AGENTS[0];
  const diagActive = hasDiag && includeDiag;
  const included = useMemo(() => filterMarks(scope, filter), [scope, filter]);
  const promptText = useMemo(
    () => buildPromptText(scopeDef, filter, included, diagActive),
    [scopeDef, filter, included, diagActive],
  );
  const promptLines = promptText.split("\n").length;

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2300);
  }

  function retake(kind: "pw" | "tab") {
    setCapturing(kind === "pw" ? "実ブラウザで撮影中…" : "このタブから撮影中…");
    window.setTimeout(() => {
      setCapturing("");
      setFallbackNotice(kind === "pw");
      notify(
        kind === "pw"
          ? "実ブラウザで撮り直しました（自動診断 3 件を更新）"
          : "このタブの表示そのままを撮り直しました",
      );
    }, 600);
  }

  type CommandDef = {
    id: string;
    label: string;
    sub: string;
    icon: LucideIcon;
    primary?: boolean;
    kbd?: string;
    keywords: string;
    run: () => void;
  };

  const commands: CommandDef[] = [
    agentConnected
      ? {
          id: "send",
          label: `${activeAgent.name} に送る`,
          sub: `${activeAgent.dir} · ${activeAgent.state}`,
          icon: Send,
          primary: true,
          kbd: "↵",
          keywords: "send agent tui codex claude 送る 送信",
          run: () => {
            setMarkedSent(true);
            notify(`${activeAgent.name} に送信しました — TUI が自動で動き出します`);
          },
        }
      : {
          id: "pair-primary",
          label: "画像と本文をコピー",
          sub: "そのままチャット欄へ貼り付け（推奨）",
          icon: ImageIcon,
          primary: true,
          kbd: "↵",
          keywords: "copy image text コピー 画像 本文",
          run: () => {
            setMarkedSent(true);
            notify("比較画像とプロンプトをコピーしました");
          },
        },
    ...(agentConnected
      ? [
          {
            id: "pair",
            label: "画像と本文をコピー",
            sub: "チャットへ手動貼り付け",
            icon: ImageIcon,
            keywords: "copy image text コピー 画像 本文",
            run: () => {
              setMarkedSent(true);
              notify("比較画像とプロンプトをコピーしました");
            },
          },
        ]
      : []),
    {
      id: "text",
      label: "本文のみコピー",
      sub: `${promptLines} 行の Markdown`,
      icon: ClipboardCopy,
      keywords: "text markdown copy 本文 コピー",
      run: () => {
        setMarkedSent(true);
        notify("プロンプト本文をコピーしました");
      },
    },
    {
      id: "png",
      label: "PNG を保存",
      sub: `${scopeDef.screens} 画面の比較画像`,
      icon: Download,
      keywords: "png image save download 保存 画像",
      run: () => notify("比較画像 scope-review.png を保存しました"),
    },
    {
      id: "mcp",
      label: "MCP ID を保存してコピー",
      sub: "get_export 用の呼び出し指示",
      icon: Terminal,
      keywords: "mcp id get_export 保存",
      run: () => {
        setMarkedSent(true);
        notify("MCP 用に保存しました（ID: exp_94ab2c）— 呼び出し指示をコピー済み");
      },
    },
    {
      id: "mark",
      label: markedSent ? "出力済みに記録済み" : "手動コピー分を出力済みにする",
      sub: `未出力 ${included.length} 件のステータス更新`,
      icon: CheckCheck,
      keywords: "manual sent done 出力済み 手動",
      run: () => {
        setMarkedSent(true);
        notify("含まれる未出力の注釈を出力済みにしました");
      },
    },
  ];

  const q = queryC.trim().toLowerCase();
  const filteredCommandsC = q
    ? commands.filter((c) => (c.label + " " + c.sub + " " + c.keywords).toLowerCase().includes(q))
    : commands;

  return (
    <div className="pe2-root">
      {/* Topbar with clean demo toggles */}
      <header className="pe2-topbar">
        <div className="pe2-brand">
          <img src="/scope.svg" alt="" />
          <span>Scope</span>
        </div>
        <span className="pe2-sep" />
        <span className="pe2-crumb">
          <Layers2 size={14} />
          Alpine Journal
        </span>

        <div className="pe2-demo-bar" role="group" aria-label="デモ状態">
          <span className="pe2-demo-label">デモ</span>
          <button
            type="button"
            className={"pe2-demo-chip" + (agentConnected ? " is-on" : "")}
            onClick={() => setAgentConnected((v) => !v)}
          >
            <Plug size={12} />
            {agentConnected ? "TUI 接続中" : "TUI 未接続"}
          </button>
          <button
            type="button"
            className={"pe2-demo-chip" + (hasDiag ? " is-on" : "")}
            onClick={() => setHasDiag((v) => !v)}
          >
            <Activity size={12} />
            診断 {hasDiag ? "3件" : "0件"}
          </button>
          <button
            type="button"
            className={"pe2-demo-chip" + (fallbackNotice ? " is-on" : "")}
            onClick={() => setFallbackNotice((v) => !v)}
          >
            <Camera size={12} />
            自動撮影通知 {fallbackNotice ? "ON" : "OFF"}
          </button>
        </div>

        <span className="pe2-top-export">
          <Code2 size={14} />
          プロンプト出力
        </span>
      </header>

      {/* Background Board + 1-Page Modal */}
      <div className="pe2-stage">
        <div className="pe2-board-bg" aria-hidden="true">
          <div className="pe2-bg-card">
            <div className="pe2-bg-head">
              <span className="pe2-badge violet">A</span>
              <span>ナイトエディション</span>
            </div>
            <div
              className="pe2-bg-photo"
              style={{ backgroundImage: "url(/demo/photos/ridge.jpg)" }}
            >
              <h3>Beyond the ordinary.</h3>
              <span className="pe2-bg-pin" style={{ top: "48%", left: "58%" }}>
                1
              </span>
              <span className="pe2-bg-pin" style={{ top: "66%", left: "34%" }}>
                2
              </span>
            </div>
          </div>
          <div className="pe2-bg-card">
            <div className="pe2-bg-head">
              <span className="pe2-badge">B</span>
              <span>レイクエディション</span>
            </div>
            <div
              className="pe2-bg-photo is-light"
              style={{ backgroundImage: "url(/demo/photos/lake.jpg)" }}
            >
              <h3>Still water.</h3>
              <span className="pe2-bg-pin" style={{ top: "55%", left: "62%" }}>
                3
              </span>
            </div>
          </div>
        </div>

        <div className="pe2-overlay">
          {/* ==========================================================
              Gemini V2 案A: クリア選択＋コマンド一覧（縦 1 ページ統合）
              ========================================================== */}
          {mode === "clear-sheet" && (
            <section className="pe2-panel pe2-modal-a" aria-label="プロンプト出力">
              <div className="pe2-head">
                <span className="pe2-head-icon">
                  <LayoutList size={18} />
                </span>
                <div className="pe2-head-text">
                  <span className="pe2-head-kicker">Alpine Journal / 比較ボード</span>
                  <h2>プロンプト出力</h2>
                </div>
                <span className="pe2-badge violet" style={{ marginLeft: 4 }}>
                  注釈 {included.length} 件{diagActive ? " + 診断 3 件" : ""}
                </span>
                <button
                  type="button"
                  className="pe2-close"
                  aria-label="閉じる"
                  onClick={() => notify("閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="pe2-a-body">
                {/* 1. G-style clear scope tiles */}
                <div>
                  <div className="pe2-sec-title">
                    <span>出力する範囲</span>
                    <span>{scopeDef.screens} 画面を含める</span>
                  </div>
                  <div className="pe2-a-scope-grid">
                    {SCOPES.map((s) => {
                      const Icon = s.icon;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={"pe2-tile" + (scope === s.id ? " is-on" : "")}
                          aria-pressed={scope === s.id}
                          onClick={() => setScope(s.id)}
                        >
                          <Icon size={17} className="pe2-tile-icon" />
                          <span className="pe2-tile-text">
                            <strong>{s.label}</strong>
                            <small>{s.detail}</small>
                          </span>
                          <span className="pe2-radio-dot">
                            {scope === s.id && <Check size={11} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Inline condition strip */}
                <div className="pe2-a-cond-bar">
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 600, color: "#4d4c5e" }}>注釈の状態</span>
                    <div className="pe2-seg">
                      {(
                        [
                          ["todo", "未出力のみ"],
                          ["sent", "出力済み"],
                          ["all", "すべて"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          className={filter === id ? "is-on" : ""}
                          onClick={() => setFilter(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {hasDiag && (
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontWeight: 600, color: "#4d4c5e" }}>自動診断 (3件)</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={includeDiag}
                        className={"pe2-switch" + (includeDiag ? " is-on" : "")}
                        onClick={() => setIncludeDiag((v) => !v)}
                      />
                    </div>
                  )}
                </div>

                {/* 2. Inline expandable preview rows */}
                <div>
                  <div className="pe2-sec-title">
                    <span>添付内容を確認</span>
                    <span>クリックでその場に展開</span>
                  </div>
                  <div className="pe2-a-preview-bar">
                    <button
                      type="button"
                      className={
                        "pe2-a-preview-btn" + (inlinePreviewA === "image" ? " is-open" : "")
                      }
                      onClick={() =>
                        setInlinePreviewA((cur) => (cur === "image" ? "none" : "image"))
                      }
                    >
                      <span
                        className="pe2-a-mini-pic"
                        style={{ backgroundImage: "url(/demo/photos/ridge.jpg)" }}
                      />
                      <span className="pe2-tile-text">
                        <strong>比較画像を確認</strong>
                        <small>
                          {scopeDef.screens} 画面{fallbackNotice ? " · 実ブラウザ自動撮影" : ""}
                        </small>
                      </span>
                      {inlinePreviewA === "image" ? (
                        <ChevronUp size={15} style={{ color: "#767588" }} />
                      ) : (
                        <ChevronDown size={15} style={{ color: "#767588" }} />
                      )}
                    </button>

                    <button
                      type="button"
                      className={
                        "pe2-a-preview-btn" + (inlinePreviewA === "prompt" ? " is-open" : "")
                      }
                      onClick={() =>
                        setInlinePreviewA((cur) => (cur === "prompt" ? "none" : "prompt"))
                      }
                    >
                      <span
                        className="pe2-head-icon"
                        style={{ width: 32, height: 32, borderRadius: 7 }}
                      >
                        <FileText size={15} />
                      </span>
                      <span className="pe2-tile-text">
                        <strong>プロンプト本文を確認</strong>
                        <small>
                          Markdown · {promptLines} 行 · 注釈 {included.length} 件
                        </small>
                      </span>
                      {inlinePreviewA === "prompt" ? (
                        <ChevronUp size={15} style={{ color: "#767588" }} />
                      ) : (
                        <ChevronDown size={15} style={{ color: "#767588" }} />
                      )}
                    </button>
                  </div>

                  {inlinePreviewA === "image" && (
                    <div className="pe2-a-inline-drawer" style={{ marginTop: 8 }}>
                      <CompositeThumb scope={scope} capturing={capturing} />
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 11.5, color: "#6d6c7e" }}>
                          {fallbackNotice
                            ? "別オリジンのため実ブラウザで自動撮影しました"
                            : "ライブプレビューから撮影済み"}
                        </span>
                        <div style={{ display: "inline-flex", gap: 6 }}>
                          <button type="button" className="pe2-btn sm" onClick={() => retake("pw")}>
                            <Sparkles size={12} />
                            実ブラウザで撮り直す
                          </button>
                          <button
                            type="button"
                            className="pe2-btn sm"
                            onClick={() => retake("tab")}
                          >
                            <Camera size={12} />
                            このタブから撮り直す
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {inlinePreviewA === "prompt" && (
                    <div className="pe2-a-inline-drawer" style={{ marginTop: 8 }}>
                      <pre className="pe2-pre" style={{ maxHeight: 132 }}>
                        {promptText}
                      </pre>
                    </div>
                  )}

                  {fallbackNotice && inlinePreviewA !== "image" && (
                    <div className="pe2-fallback-bar" style={{ marginTop: 8 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <AlertTriangle size={13} />
                        実ブラウザで自動撮影しました（操作後の表示はタブから撮り直せます）
                      </span>
                      <button type="button" className="pe2-btn sm" onClick={() => retake("tab")}>
                        タブから撮る
                      </button>
                    </div>
                  )}
                </div>

                {/* 3. H-style clear command list */}
                <div>
                  <div className="pe2-sec-title">
                    <span>出力・送信する</span>
                    {agentConnected ? (
                      <select
                        className="pe2-select"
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
                    ) : (
                      <button
                        type="button"
                        style={{ color: "#7151d4", fontSize: 11.5, fontWeight: 600 }}
                        onClick={() => {
                          setAgentConnected(true);
                          notify("TUI Agent に接続しました");
                        }}
                      >
                        TUI Agent を接続…
                      </button>
                    )}
                  </div>
                  <div className="pe2-a-cmd-grid">
                    {commands.map((cmd) => {
                      const Icon = cmd.icon;
                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          className={"pe2-cmd-row" + (cmd.primary ? " is-primary" : "")}
                          onClick={cmd.run}
                        >
                          <Icon size={15} style={{ flexShrink: 0 }} />
                          {cmd.primary ? (
                            <>
                              <span>{cmd.label}</span>
                              <span className="pe2-cmd-sub">{cmd.sub}</span>
                              <span className="pe2-cmd-right">
                                {cmd.kbd && <span className="pe2-kbd">{cmd.kbd}</span>}
                              </span>
                            </>
                          ) : (
                            <span className="pe2-tile-text">
                              <strong>{cmd.label}</strong>
                              <small>{cmd.sub}</small>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* ==========================================================
              Gemini V2 案B: 左で選ぶ・右で送る（2 カラム 1 ページ）
              ========================================================== */}
          {mode === "split-command" && (
            <section className="pe2-panel pe2-modal-b" aria-label="プロンプト出力（2カラム）">
              <div className="pe2-head">
                <span className="pe2-head-icon">
                  <SlidersHorizontal size={17} />
                </span>
                <div className="pe2-head-text">
                  <span className="pe2-head-kicker">Alpine Journal / 比較ボード</span>
                  <h2>プロンプト出力</h2>
                </div>
                <span className="pe2-badge violet" style={{ marginLeft: 4 }}>
                  {scopeDef.label} · 注釈 {included.length} 件
                </span>
                <button
                  type="button"
                  className="pe2-close"
                  aria-label="閉じる"
                  onClick={() => notify("閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="pe2-b-grid">
                {/* Left: G-style clear selections */}
                <div className="pe2-b-left">
                  <div>
                    <div className="pe2-sec-title">
                      <span>1. 出力する範囲を選ぶ</span>
                      <span>{scopeDef.screens} 画面</span>
                    </div>
                    <div className="pe2-b-scope-stack">
                      {SCOPES.map((s) => {
                        const Icon = s.icon;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            className={"pe2-tile" + (scope === s.id ? " is-on" : "")}
                            aria-pressed={scope === s.id}
                            onClick={() => setScope(s.id)}
                          >
                            <Icon size={17} className="pe2-tile-icon" />
                            <span className="pe2-tile-text">
                              <strong>{s.label}</strong>
                              <small>{s.detail}</small>
                            </span>
                            <span className="pe2-radio-dot">
                              {scope === s.id && <Check size={11} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="pe2-sec-title">
                      <span>2. 含める条件</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      <div className="pe2-b-cond-card">
                        <span style={{ fontWeight: 600 }}>フィードバック状態</span>
                        <div className="pe2-seg">
                          {(
                            [
                              ["todo", "未出力"],
                              ["sent", "出力済み"],
                              ["all", "すべて"],
                            ] as const
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              className={filter === id ? "is-on" : ""}
                              onClick={() => setFilter(id)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {hasDiag && (
                        <div className="pe2-b-cond-card">
                          <div>
                            <strong style={{ display: "block", fontSize: 12 }}>
                              自動診断を添付（3件）
                            </strong>
                            <span style={{ fontSize: 11, color: "#767588" }}>
                              Console 1 · Network 1 · A11y 1
                            </span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={includeDiag}
                            className={"pe2-switch" + (includeDiag ? " is-on" : "")}
                            onClick={() => setIncludeDiag((v) => !v)}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Live preview + H-style command execution */}
                <div className="pe2-b-right">
                  <div className="pe2-b-preview-box">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <div className="pe2-seg">
                        <button
                          type="button"
                          className={previewTabB === "image" ? "is-on" : ""}
                          onClick={() => setPreviewTabB("image")}
                        >
                          比較画像 ({scopeDef.screens})
                        </button>
                        <button
                          type="button"
                          className={previewTabB === "prompt" ? "is-on" : ""}
                          onClick={() => setPreviewTabB("prompt")}
                        >
                          プロンプト本文 ({promptLines}行)
                        </button>
                      </div>
                      <div style={{ display: "inline-flex", gap: 4 }}>
                        <button
                          type="button"
                          className="pe2-btn sm ghost"
                          onClick={() => retake("pw")}
                        >
                          <Sparkles size={12} />
                          実ブラウザ
                        </button>
                        <button
                          type="button"
                          className="pe2-btn sm ghost"
                          onClick={() => retake("tab")}
                        >
                          <Camera size={12} />
                          タブ撮影
                        </button>
                      </div>
                    </div>

                    {previewTabB === "image" ? (
                      <CompositeThumb scope={scope} tall capturing={capturing} />
                    ) : (
                      <pre className="pe2-pre" style={{ height: 132 }}>
                        {promptText}
                      </pre>
                    )}

                    {fallbackNotice && (
                      <div className="pe2-fallback-bar">
                        <span>別オリジンのため実ブラウザで自動撮影しました</span>
                        <button type="button" className="pe2-btn sm" onClick={() => retake("tab")}>
                          タブから撮る
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="pe2-sec-title">
                      <span>3. 出力・送信を実行</span>
                      {agentConnected ? (
                        <select
                          className="pe2-select"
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
                      ) : (
                        <span className="pe2-badge">TUI 未接続</span>
                      )}
                    </div>
                    <div className="pe2-cmd-list">
                      {commands.map((cmd) => {
                        const Icon = cmd.icon;
                        return (
                          <button
                            key={cmd.id}
                            type="button"
                            className={"pe2-cmd-row" + (cmd.primary ? " is-primary" : "")}
                            onClick={cmd.run}
                          >
                            <Icon size={15} />
                            <span>{cmd.label}</span>
                            <span className="pe2-cmd-right">
                              <span>{cmd.sub}</span>
                              {cmd.kbd && <span className="pe2-kbd">{cmd.kbd}</span>}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pe2-b-foot">
                    <span>
                      {markedSent ? "出力済みに更新済み" : "送信・コピーで未出力を自動更新"}
                    </span>
                    {!agentConnected && (
                      <button
                        type="button"
                        style={{ color: "#7151d4", fontWeight: 600, fontSize: 11.5 }}
                        onClick={() => {
                          setAgentConnected(true);
                          notify("TUI Agent に接続しました");
                        }}
                      >
                        TUI Agent を接続…
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* ==========================================================
              Gemini V2 案C: 検索できる 1 ページパレット（H 拡張・遷移なし）
              ========================================================== */}
          {mode === "unified-palette" && (
            <section className="pe2-panel pe2-modal-c" aria-label="1ページ・コマンドパレット">
              <div className="pe2-head">
                <span className="pe2-head-icon">
                  <Command size={17} />
                </span>
                <div className="pe2-head-text">
                  <span className="pe2-head-kicker">Alpine Journal / 比較ボード</span>
                  <h2>プロンプト出力</h2>
                </div>
                <button
                  type="button"
                  className="pe2-close"
                  aria-label="閉じる"
                  onClick={() => notify("閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              <label className="pe2-c-search">
                <Search size={17} style={{ color: "#7c7b8d" }} />
                <input
                  value={queryC}
                  placeholder="操作を検索… 例：コピー、PNG、MCP（下の設定はこのまま変更できます）"
                  onChange={(e) => {
                    setQueryC(e.target.value);
                    setSelectedCmdIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSelectedCmdIdx((i) =>
                        filteredCommandsC.length ? (i + 1) % filteredCommandsC.length : 0,
                      );
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSelectedCmdIdx((i) =>
                        filteredCommandsC.length
                          ? (i - 1 + filteredCommandsC.length) % filteredCommandsC.length
                          : 0,
                      );
                    }
                    if (e.key === "Enter" && filteredCommandsC[selectedCmdIdx]) {
                      e.preventDefault();
                      filteredCommandsC[selectedCmdIdx].run();
                    }
                  }}
                />
                {queryC && (
                  <button type="button" className="pe2-btn sm ghost" onClick={() => setQueryC("")}>
                    クリア
                  </button>
                )}
              </label>

              <div className="pe2-c-body">
                {/* Always-visible 1-page Scope & Condition Selector */}
                <div>
                  <div className="pe2-sec-title">
                    <span>出力する対象（そのまま選択）</span>
                    <span>
                      {scopeDef.label} · {scopeDef.detail}
                    </span>
                  </div>
                  <div className="pe2-c-scope-pills">
                    {SCOPES.map((s) => {
                      const Icon = s.icon;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={"pe2-c-scope-pill" + (scope === s.id ? " is-on" : "")}
                          aria-pressed={scope === s.id}
                          onClick={() => setScope(s.id)}
                        >
                          <Icon size={16} />
                          <span>{s.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pe2-c-inline-toggles">
                  <div className="pe2-seg">
                    {(
                      [
                        ["todo", `未出力のみ (${filterMarks(scope, "todo").length})`],
                        ["sent", "出力済み"],
                        ["all", `すべて (${filterMarks(scope, "all").length})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={filter === id ? "is-on" : ""}
                        onClick={() => setFilter(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {hasDiag && (
                    <button
                      type="button"
                      className={"pe2-d-scope-chip" + (includeDiag ? " is-on" : "")}
                      onClick={() => setIncludeDiag((v) => !v)}
                    >
                      <Sparkles size={12} />
                      <span>自動診断 3件 {includeDiag ? "ON" : "OFF"}</span>
                    </button>
                  )}
                </div>

                {/* Inline Visual + Prompt Strip */}
                <div className="pe2-c-preview-strip">
                  <div style={{ width: 124, flexShrink: 0 }}>
                    <CompositeThumb scope={scope} compact capturing={capturing} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 650 }}>
                      比較画像 ({scopeDef.screens} 画面) ・ 本文 {promptLines} 行
                    </div>
                    <div style={{ fontSize: 11, color: "#767588", marginTop: 2 }}>
                      {fallbackNotice
                        ? "別オリジンのため実ブラウザで自動撮影済み"
                        : "ライブプレビューから自動撮影済み"}
                    </div>
                  </div>
                  <div style={{ display: "inline-flex", gap: 4 }}>
                    <button type="button" className="pe2-btn sm" onClick={() => retake("pw")}>
                      <Sparkles size={12} />
                      実ブラウザ
                    </button>
                    <button type="button" className="pe2-btn sm" onClick={() => retake("tab")}>
                      <Camera size={12} />
                      タブ
                    </button>
                    <button
                      type="button"
                      className="pe2-btn sm ghost"
                      onClick={() => setShowPromptC((v) => !v)}
                    >
                      <FileText size={12} />
                      {showPromptC ? "閉じる" : "本文"}
                    </button>
                  </div>
                </div>

                {showPromptC && (
                  <pre className="pe2-pre" style={{ maxHeight: 112 }}>
                    {promptText}
                  </pre>
                )}

                {/* Keyboard-ready H-style Command List */}
                <div>
                  <div className="pe2-sec-title">
                    <span>出力コマンド</span>
                    <span>↑↓ 選択 · Enter 実行</span>
                  </div>
                  <div className="pe2-cmd-list" role="listbox" aria-label="出力コマンド">
                    {filteredCommandsC.map((cmd, idx) => {
                      const Icon = cmd.icon;
                      const active = idx === selectedCmdIdx;
                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={"pe2-cmd-row" + (active ? " is-primary" : "")}
                          onMouseEnter={() => setSelectedCmdIdx(idx)}
                          onClick={cmd.run}
                        >
                          <Icon size={15} />
                          <span>{cmd.label}</span>
                          <span className="pe2-cmd-right">
                            <span>{cmd.sub}</span>
                            {active && <span className="pe2-kbd">↵</span>}
                          </span>
                        </button>
                      );
                    })}
                    {!filteredCommandsC.length && (
                      <div style={{ padding: "10px 12px", fontSize: 12, color: "#78778a" }}>
                        一致する操作がありません
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="pe2-c-foot">
                <span>
                  {scopeDef.label} / 注釈 {included.length} 件
                </span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <i
                    className={
                      "pe2-dot " + (agentConnected ? (activeAgent.busy ? "busy" : "online") : "")
                    }
                  />
                  {agentConnected ? (
                    <select
                      className="pe2-select"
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
                  ) : (
                    <button
                      type="button"
                      style={{ color: "#7151d4", fontWeight: 600, fontSize: 11.5 }}
                      onClick={() => {
                        setAgentConnected(true);
                        notify("TUI Agent に接続しました");
                      }}
                    >
                      TUI Agent 未接続（接続する）
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* ==========================================================
              Gemini V2 案D: 設定シート型 1 ページ（行ベース整理）
              ========================================================== */}
          {mode === "grouped-rows" && (
            <section className="pe2-panel pe2-modal-d" aria-label="プロンプト出力（設定シート型）">
              <div className="pe2-head">
                <span className="pe2-head-icon">
                  <Code2 size={17} />
                </span>
                <div className="pe2-head-text">
                  <span className="pe2-head-kicker">Alpine Journal / 比較ボード</span>
                  <h2>プロンプト出力</h2>
                </div>
                <span className="pe2-badge violet" style={{ marginLeft: 4 }}>
                  注釈 {included.length} 件 · {scopeDef.screens} 画面
                </span>
                <button
                  type="button"
                  className="pe2-close"
                  aria-label="閉じる"
                  onClick={() => notify("閉じます")}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="pe2-d-body">
                {/* Block 1: Structured Settings Rows */}
                <div>
                  <div className="pe2-sec-title">
                    <span>出力する内容</span>
                    <span>選んだ内容がそのまま送信されます</span>
                  </div>
                  <div className="pe2-d-group">
                    <div className="pe2-d-row">
                      <div className="pe2-d-row-label">
                        <Layers2 size={16} style={{ color: "#6747cc" }} />
                        <div>
                          <strong>出力する範囲</strong>
                          <small>{scopeDef.detail}</small>
                        </div>
                      </div>
                      <div className="pe2-d-scope-row">
                        {SCOPES.map((s) => {
                          const Icon = s.icon;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              className={"pe2-d-scope-chip" + (scope === s.id ? " is-on" : "")}
                              aria-pressed={scope === s.id}
                              onClick={() => setScope(s.id)}
                            >
                              <Icon size={13} />
                              <span>{s.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pe2-d-row">
                      <div className="pe2-d-row-label">
                        <CheckCheck size={16} style={{ color: "#6747cc" }} />
                        <div>
                          <strong>フィードバック状態</strong>
                          <small>対象の注釈 {included.length} 件</small>
                        </div>
                      </div>
                      <div className="pe2-seg">
                        {(
                          [
                            ["todo", "未出力のみ"],
                            ["sent", "出力済みのみ"],
                            ["all", "すべての状態"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            className={filter === id ? "is-on" : ""}
                            onClick={() => setFilter(id)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {hasDiag && (
                      <div className="pe2-d-row">
                        <div className="pe2-d-row-label">
                          <Activity size={16} style={{ color: "#6747cc" }} />
                          <div>
                            <strong>自動診断を添付</strong>
                            <small>Console 1 · Network 1 · A11y 1（計 3 件）</small>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={includeDiag}
                          className={"pe2-switch" + (includeDiag ? " is-on" : "")}
                          onClick={() => setIncludeDiag((v) => !v)}
                        />
                      </div>
                    )}

                    <div className="pe2-d-row" style={{ alignItems: "flex-start" }}>
                      <div className="pe2-d-row-label">
                        <ImageIcon size={16} style={{ color: "#6747cc" }} />
                        <div>
                          <strong>画像とプロンプト</strong>
                          <small>
                            {scopeDef.screens} 画面 · 本文 {promptLines} 行
                          </small>
                        </div>
                      </div>
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                          maxWidth: 520,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <div style={{ width: 148, flexShrink: 0 }}>
                            <CompositeThumb scope={scope} compact capturing={capturing} />
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            <button
                              type="button"
                              className="pe2-btn sm"
                              onClick={() => retake("pw")}
                            >
                              <Sparkles size={12} />
                              実ブラウザで撮り直す
                            </button>
                            <button
                              type="button"
                              className="pe2-btn sm"
                              onClick={() => retake("tab")}
                            >
                              <Camera size={12} />
                              このタブから撮り直す
                            </button>
                            <button
                              type="button"
                              className="pe2-btn sm ghost"
                              onClick={() => setShowPromptD((v) => !v)}
                            >
                              <FileText size={12} />
                              {showPromptD ? "本文を閉じる" : "本文を見る"}
                            </button>
                          </div>
                        </div>
                        {fallbackNotice && (
                          <div className="pe2-fallback-bar">
                            <span>別オリジンのため実ブラウザで自動撮影しました</span>
                            <button
                              type="button"
                              className="pe2-btn sm"
                              onClick={() => retake("tab")}
                            >
                              タブから撮る
                            </button>
                          </div>
                        )}
                        {showPromptD && (
                          <pre className="pe2-pre" style={{ maxHeight: 112 }}>
                            {promptText}
                          </pre>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Block 2: All Delivery Methods Clearly Visible */}
                <div>
                  <div className="pe2-sec-title">
                    <span>受け渡し方法</span>
                    <button
                      type="button"
                      style={{ color: "#7151d4", fontSize: 11.5, fontWeight: 600 }}
                      onClick={() => {
                        setMarkedSent(true);
                        notify("手動コピー分を出力済みにしました");
                      }}
                    >
                      {markedSent ? "出力済みに記録済み ✓" : "手動コピー分を出力済みにする"}
                    </button>
                  </div>

                  <div className="pe2-d-group">
                    <div className="pe2-d-agent-banner">
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <i
                          className={
                            "pe2-dot " +
                            (agentConnected ? (activeAgent.busy ? "busy" : "online") : "")
                          }
                        />
                        <div>
                          <strong style={{ display: "block", fontSize: 12.5 }}>
                            {agentConnected
                              ? `${activeAgent.name} に直接送る（TUI 接続中）`
                              : "ローカル TUI Agent に送る（未接続）"}
                          </strong>
                          <small style={{ fontSize: 11, color: "#727184" }}>
                            {agentConnected
                              ? "送信すると TUI が自動で動き出し、対応中・完了もカンバンに反映されます"
                              : "scope-tui を起動すると自動で接続されます"}
                          </small>
                        </div>
                      </div>

                      <div style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                        {agentConnected ? (
                          <>
                            <select
                              className="pe2-select"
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
                            <button
                              type="button"
                              className="pe2-btn primary"
                              onClick={() => {
                                setMarkedSent(true);
                                notify(`${activeAgent.name} に送信しました`);
                              }}
                            >
                              <Send size={14} />
                              送る
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="pe2-btn"
                            onClick={() => {
                              setAgentConnected(true);
                              notify("TUI Agent に接続しました");
                            }}
                          >
                            <Plug size={13} />
                            Agent を接続…
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="pe2-d-actions-4">
                      <button
                        type="button"
                        className="pe2-d-action-cell"
                        onClick={() => {
                          setMarkedSent(true);
                          notify("比較画像とプロンプトをコピーしました");
                        }}
                      >
                        <ImageIcon size={16} style={{ color: "#6747cc" }} />
                        <strong>画像と本文をコピー</strong>
                        <small>チャット欄へそのまま貼り付け</small>
                      </button>
                      <button
                        type="button"
                        className="pe2-d-action-cell"
                        onClick={() => {
                          setMarkedSent(true);
                          notify("プロンプト本文をコピーしました");
                        }}
                      >
                        <ClipboardCopy size={16} style={{ color: "#5c5b6e" }} />
                        <strong>本文のみコピー</strong>
                        <small>Markdown {promptLines} 行のみ</small>
                      </button>
                      <button
                        type="button"
                        className="pe2-d-action-cell"
                        onClick={() => notify("比較画像 scope-review.png を保存しました")}
                      >
                        <Download size={16} style={{ color: "#5c5b6e" }} />
                        <strong>PNG を保存</strong>
                        <small>{scopeDef.screens} 画面の比較画像</small>
                      </button>
                      <button
                        type="button"
                        className="pe2-d-action-cell"
                        onClick={() => {
                          setMarkedSent(true);
                          notify("MCP 用に保存しました（ID: exp_94ab2c）— 指示をコピー済み");
                        }}
                      >
                        <Terminal size={16} style={{ color: "#5c5b6e" }} />
                        <strong>MCP ID をコピー</strong>
                        <small>get_export で自動取得</small>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        {toast && (
          <div className="pe2-toast" role="status">
            <Check size={14} style={{ color: "#6be596" }} />
            <span>{toast}</span>
          </div>
        )}
      </div>
    </div>
  );
}
