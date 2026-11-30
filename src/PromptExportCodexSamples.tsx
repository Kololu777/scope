import { useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Code2,
  Command,
  Copy,
  FileText,
  Frame,
  Images,
  Info,
  Layers2,
  LayoutGrid,
  Map,
  MonitorSmartphone,
  MousePointer2,
  Plug,
  Scan,
  Search,
  Send,
  SlidersHorizontal,
  Terminal,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { domToBlob } from "modern-screenshot";
import { makePrompt, makeResponsivePrompt } from "./export";
import {
  defaultKeys,
  statusOf,
  type Board,
  type Config,
  type DiagnosticItem,
  type Mark,
  type WorkStatus,
} from "./model";
import { builtinResponsiveDevices, matchesDevice } from "./responsive";
import "./prompt-export-codex-samples.css";

export const promptExportCodexOptions = [
  {
    id: "proof-sheet",
    name: "Codex 案1 · 画像校正シート",
    summary: "注釈入りの画像を大きく開き、画面をめくって送信内容を確認する。",
  },
  {
    id: "document-drawer",
    name: "Codex 案2 · 本文ドロワー",
    summary: "ボードを見ながら右側で本文を読み、画像と診断は添付として開く。",
  },
  {
    id: "guided-export",
    name: "Codex 案3 · 3ステップ出力",
    summary: "対象選択、内容確認、受け渡しの順に、一度にひとつの判断を進める。",
  },
  {
    id: "command-palette",
    name: "Codex 案4 · コマンドパレット",
    summary: "送信や保存は操作名から直接実行し、対象や添付は必要なときに呼び出す。",
  },
] as const;

export type PromptExportCodexMode = (typeof promptExportCodexOptions)[number]["id"];

const variants = [
  { id: "a", name: "ナイトエディション", url: "/demo/?variant=a" },
  { id: "b", name: "レイクエディション", url: "/demo/?variant=b" },
];
const config: Config = {
  project: "Alpine Journal",
  viewport: { width: 1440, height: 900 },
  variants,
  shortcuts: defaultKeys,
};
const devices = builtinResponsiveDevices.filter((d) => d.id === "pc" || d.id === "iphone");
const diagnostics: DiagnosticItem[] = [
  {
    kind: "console",
    severity: "warning",
    message: "表紙画像の preload が未使用です。",
    selector: null,
  },
  {
    kind: "network",
    severity: "error",
    message: "GET /fonts/editorial.woff2 → 404",
    selector: null,
  },
  {
    kind: "a11y",
    severity: "warning",
    message: "リンクのコントラストが不足しています。",
    selector: ".read",
  },
];

function note(
  num: number,
  variant: string | null,
  body: string,
  x: number,
  y: number,
  status: WorkStatus = "todo",
): Mark {
  return {
    id: "demo-note-" + num,
    num,
    variant,
    body,
    kind: "comment",
    color: "#7151d4",
    start: { x, y },
    end: { x, y },
    status,
  };
}
const initialNotes: Mark[] = [
  note(1, "a", "見出しと山の稜線の間に余白を設けてください。", 0.48, 0.53),
  note(2, "a", "記事リンクのコントラストを上げてください。", 0.26, 0.78),
  note(3, "b", "写真の左端を見出しのグリッドに揃えてください。", 0.53, 0.35),
  note(4, null, "選択中の候補をツールバーにも表示してください。", 0.42, 0.15),
  { ...note(5, null, "候補間の余白を揃えてください。", 430, 190, "sent"), surface: "canvas" },
  {
    ...note(6, "a", "モバイルの見出しの折り返しを調整してください。", 0.67, 0.48, "doing"),
    deviceId: "iphone",
    viewport: devices[1].size,
  },
  {
    ...note(7, "b", "表紙の上下余白を統一してください。", 0.78, 0.78, "done"),
    resolution: { body: "余白を統一しました。", at: "2026-11-30" },
  },
];
const scopes = {
  all: { label: "全候補", detail: "2候補・外側の Scope・キャンバス", icon: Layers2 },
  one: { label: "選択中の候補", detail: "A · ナイトエディション", icon: MousePointer2 },
  responsive: { label: "レスポンシブ", detail: "候補 A · PC / iPhone", icon: MonitorSmartphone },
  outer: { label: "外側の Scope", detail: "ボードの操作画面", icon: Frame },
  canvas: { label: "無限キャンバス", detail: "比較候補の配置図", icon: Map },
} as const;
type Scope = keyof typeof scopes;
const scopeIds: Scope[] = ["all", "one", "responsive", "outer", "canvas"];
const filters = {
  todo: "未出力のみ",
  sent: "出力済みのみ",
  doing: "対応中のみ",
  done: "完了のみ",
  all: "すべての状態",
};
type Filter = keyof typeof filters;
type Surface = "a" | "b" | "pc" | "iphone" | "outer" | "canvas";
const surfaceNames: Record<Surface, string> = {
  a: variants[0].name,
  b: variants[1].name,
  pc: devices[0].label,
  iphone: devices[1].label,
  outer: "外側の Scope",
  canvas: "無限キャンバス",
};
const surfaceKeys: Record<Surface, string> = {
  a: "A",
  b: "B",
  pc: "PC",
  iphone: "SP",
  outer: "UI",
  canvas: "MAP",
};
const surfacesByScope: Record<Scope, Surface[]> = {
  all: ["a", "b", "outer", "canvas"],
  one: ["a"],
  responsive: ["pc", "iphone"],
  outer: ["outer"],
  canvas: ["canvas"],
};
function surfaceNotes(surface: Surface, marks: Mark[]) {
  if (surface === "canvas") return marks.filter((m) => m.surface === "canvas");
  if (surface === "outer") return marks.filter((m) => m.variant === null && !m.surface);
  if (surface === "pc" || surface === "iphone") {
    const device = devices[surface === "pc" ? 0 : 1];
    return marks.filter((m) => m.variant === "a" && matchesDevice(m, device, config.viewport));
  }
  return marks.filter((m) => m.variant === surface);
}

function Cover({ lake = false }: { lake?: boolean }) {
  return (
    <div className={lake ? "pec-cover pec-lake" : "pec-cover"}>
      <div className="pec-photo" />
      <div className="pec-mast">
        <span>Alpine Journal</span>
        <small>Field notes　 About</small>
      </div>
      <div className="pec-cover-copy">
        <small>{lake ? "NOTES FROM THE SHORE" : "THE NIGHT ISSUE"}</small>
        <div className="pec-cover-title">
          {lake ? "A slower" : "Beyond the"}
          <em>{lake ? "ascent." : "ordinary."}</em>
        </div>
        <span className="pec-story">Read the story　↗</span>
      </div>
    </div>
  );
}

function SurfaceArt({ surface, marks }: { surface: Surface; marks: Mark[] }) {
  const isMap = surface === "canvas";
  const overview = surface === "outer" || isMap;
  return (
    <div
      className={"pec-art pec-art-" + surface}
      role="img"
      aria-label={surfaceNames[surface] + "のプレビュー、注釈" + marks.length + "件"}
    >
      {overview ? (
        <div className="pec-map">
          {!isMap && (
            <div className="pec-map-bar">
              <img src="/scope.svg" alt="" /> Scope <span>Alpine Journal</span>
            </div>
          )}
          <div className="pec-map-cards">
            {variants.map((v) => (
              <div className="pec-mini-card" key={v.id}>
                <div>
                  {v.id.toUpperCase()} · {v.name}
                </div>
                <Cover lake={v.id === "b"} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Cover lake={surface === "b"} />
      )}
      {marks.map((m) => (
        <span
          key={m.id}
          className="pec-pin"
          style={{
            left: (isMap ? m.start.x / 900 : m.start.x) * 100 + "%",
            top: (isMap ? m.start.y / 480 : m.start.y) * 100 + "%",
          }}
        >
          {m.num}
        </span>
      ))}
    </div>
  );
}

function BoardBackdrop({ marks }: { marks: Mark[] }) {
  return (
    <div className="pec-board" aria-hidden="true">
      <div className="pec-board-heading">
        <strong>
          比較ボード <small>2</small>
        </strong>
        <span>
          <LayoutGrid size={14} /> キャンバス
        </span>
        <span>1440 × 900</span>
      </div>
      <div className="pec-board-grid">
        {(["a", "b"] as const).map((s) => (
          <div key={s} className="pec-board-card">
            <div className="pec-board-label">
              <b>{surfaceKeys[s]}</b>
              <strong>{surfaceNames[s]}</strong>
              <span>/demo/?variant={s}</span>
            </div>
            <SurfaceArt surface={s} marks={surfaceNotes(s, marks)} />
          </div>
        ))}
      </div>
      <div className="pec-board-dock">
        <MousePointer2 size={16} />
        <Scan size={16} />
        <CircleDot size={16} />
        <span>68%</span>
      </div>
    </div>
  );
}

const methods = {
  send: { icon: Send, label: "Agent に送る" },
  pair: { icon: Images, label: "画像と本文をコピー" },
  text: { icon: Copy, label: "本文をコピー" },
  png: { icon: ArrowDownToLine, label: "PNG を保存" },
  mcp: { icon: Code2, label: "MCP 用に保存して ID をコピー" },
  mark: { icon: CheckCheck, label: "手動で出力済みにする" },
} as const;
type Method = keyof typeof methods;
const methodIds: Method[] = ["send", "pair", "text", "png", "mcp", "mark"];
type Detail = "settings" | "image" | "prompt" | "methods";
const detailNames = {
  settings: "出力設定",
  image: "比較画像",
  prompt: "プロンプト本文",
  methods: "出力方法",
};
const agents = ["Codex CLI", "Claude Code"];

function useDemo() {
  const [open, setOpen] = useState(true);
  const [scope, setScope] = useState<Scope>("all");
  const [filter, setFilter] = useState<Filter>("todo");
  const [connected, setConnected] = useState(true);
  const [agent, setAgent] = useState(agents[0]);
  const [hasDiagnostics, setHasDiagnostics] = useState(true);
  const [attach, setAttach] = useState(true);
  const [fallback, setFallback] = useState(false);
  const [captureSource, setCaptureSource] = useState("自動撮影");
  const [live, setLive] = useState(initialNotes);
  const [snapshot, setSnapshot] = useState(initialNotes);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function flash(message: string) {
    clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(""), 3400);
  }
  const surfaces = surfacesByScope[scope];
  const marks = snapshot.filter((m) => filter === "all" || statusOf(m) === filter);
  const included = surfaces.flatMap((s) => surfaceNotes(s, marks));
  const pending = live.some((m) => statusOf(m) === "todo" && included.some((i) => i.id === m.id));
  const pageScope = scope !== "canvas" && scope !== "outer";
  const findings = hasDiagnostics && pageScope ? diagnostics : [];
  const attached = attach ? findings : [];
  const board: Board = { variants, marks, preferred: "a" };
  const prompt =
    scope === "responsive"
      ? makeResponsivePrompt(config, board, variants[0], devices, {}, attached)
      : makePrompt(
          config,
          board,
          variants.filter((v) => surfaces.some((s) => s === v.id)),
          {},
          surfaces.includes("outer"),
          undefined,
          surfaces.includes("canvas"),
          attached,
        );
  const primary: Method = connected ? "send" : "pair";
  const methodName = (id: Method) =>
    id === "send" && connected ? agent + " に送る" : methods[id].label;
  const disabled = (id: Method) =>
    busy || (id === "send" && !connected) || (id === "mark" && !pending);
  function selectScope(value: Scope) {
    setScope(value);
    setCaptureSource("自動撮影");
  }
  function retake(source: string) {
    setCaptureSource(source);
    flash(source + "で比較画像を撮り直しました（デモ）");
  }
  function toggleOpen() {
    if (!open) setSnapshot(live);
    setOpen(!open);
    setDetail(null);
    setToast("");
  }
  async function imageBlob() {
    if (!sheet.current) throw new Error("比較画像の準備中です。");
    return domToBlob(sheet.current, { type: "image/png", backgroundColor: "#f4f3f8" });
  }
  async function run(id: Method) {
    if (disabled(id)) return;
    setBusy(true);
    try {
      let message = "";
      switch (id) {
        case "text":
          await navigator.clipboard.writeText(prompt);
          message = "プロンプト本文をコピーしました";
          break;
        case "pair":
          await navigator.clipboard.write([
            new ClipboardItem({
              "image/png": imageBlob(),
              "text/plain": new Blob([prompt], { type: "text/plain" }),
            }),
          ]);
          message = "比較画像と本文をコピーしました";
          break;
        case "png": {
          const url = URL.createObjectURL(await imageBlob());
          const link = document.createElement("a");
          link.href = url;
          link.download = "scope-alpine-review.png";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          message = "比較画像を PNG として保存しました";
          break;
        }
        case "mcp": {
          const id = "demo-" + crypto.randomUUID().slice(0, 8);
          message = "MCP 保存を試しました（デモ ID " + id + "）";
          try {
            await navigator.clipboard.writeText(id);
            message = "デモの MCP ID をコピーしました（" + id + "）";
          } catch {
            /* The ID is also shown in the notice. */
          }
          break;
        }
        case "send":
          message = agent + " に送信しました（デモ）";
          break;
        case "mark":
          message = "対象の注釈を出力済みにしました";
          break;
      }
      if (id !== "png")
        setLive((current) =>
          current.map((m) =>
            statusOf(m) === "todo" && included.some((i) => i.id === m.id)
              ? { ...m, status: "sent" }
              : m,
          ),
        );
      flash(message);
    } catch {
      if (id === "text" || id === "pair") {
        setDetail("prompt");
        flash("コピーできませんでした。本文を選択してコピーできます。");
      } else flash("画像を保存できませんでした。もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }
  const autoFallback = pageScope && fallback && captureSource === "自動撮影";
  return {
    open,
    toggleOpen,
    scope,
    selectScope,
    filter,
    setFilter,
    connected,
    setConnected,
    agent,
    setAgent,
    hasDiagnostics,
    setHasDiagnostics,
    attach,
    setAttach,
    fallback,
    setFallback: (value: boolean) => {
      setFallback(value);
      setCaptureSource("自動撮影");
    },
    captureSource,
    retake,
    autoFallback,
    pageScope,
    live,
    surfaces,
    marks,
    included,
    findings,
    attached,
    prompt,
    detail,
    setDetail,
    toast,
    primary,
    methodName,
    disabled,
    run,
    sheet,
    busy,
  };
}
type Demo = ReturnType<typeof useDemo>;

function FilterSelect({ d }: { d: Demo }) {
  return (
    <label className="pec-field">
      フィードバック状態
      <select
        className="pec-select"
        aria-label="フィードバック状態"
        value={d.filter}
        onChange={(e) => d.setFilter(e.target.value as Filter)}
      >
        {Object.entries(filters).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Diagnostics({ d }: { d: Demo }) {
  return (
    <div className="pec-diagnostics">
      <div className="pec-line">
        <Activity size={16} />
        <strong>自動診断</strong>
        <span className="pec-count">{d.findings.length}件</span>
        <label className="pec-toggle">
          <input
            type="checkbox"
            checked={d.findings.length > 0 && d.attach}
            disabled={!d.findings.length}
            onChange={(e) => d.setAttach(e.target.checked)}
          />
          本文に添付
        </label>
      </div>
      {d.findings.length > 0 && (
        <div className="pec-finding-list">
          {d.findings.map((f) => (
            <div key={f.kind}>
              <code>
                {f.kind === "a11y" ? "A11y" : f.kind === "console" ? "Console" : "Network"}
              </code>
              {f.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Settings({ d }: { d: Demo }) {
  return (
    <div className="pec-section-body">
      <div className="pec-fields">
        <label className="pec-field">
          出力範囲
          <select
            className="pec-select"
            aria-label="出力範囲"
            value={d.scope}
            onChange={(e) => d.selectScope(e.target.value as Scope)}
          >
            {scopeIds.map((id) => (
              <option key={id} value={id}>
                {scopes[id].label}
              </option>
            ))}
          </select>
        </label>
        <FilterSelect d={d} />
      </div>
      <p className="pec-context-line">
        {scopes[d.scope].detail} · 注釈 {d.included.length} 件
      </p>
      <Diagnostics d={d} />
    </div>
  );
}

function AgentPicker({ d }: { d: Demo }) {
  return (
    <label className="pec-agent">
      <Terminal size={16} />
      <i className={d.connected ? "pec-dot pec-online" : "pec-dot"} />
      <select
        className="pec-agent-select"
        aria-label="送信先 Agent"
        value={d.connected ? d.agent : ""}
        onChange={(e) => {
          d.setAgent(e.target.value);
          d.setConnected(true);
        }}
      >
        {!d.connected && <option value="">TUI Agent 未接続</option>}
        {agents.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
      <ChevronDown size={12} />
    </label>
  );
}

function OutputMethods({ d }: { d: Demo }) {
  return (
    <div className="pec-section-body">
      <div className="pec-line pec-recipient">
        <strong>送信先</strong>
        <AgentPicker d={d} />
      </div>
      <div className="pec-method-grid">
        {methodIds.map((id) => {
          const Icon = methods[id].icon;
          return (
            <button
              key={id}
              type="button"
              className={"pec-method" + (id === d.primary ? " pec-recommended" : "")}
              disabled={d.disabled(id)}
              onClick={() => void d.run(id)}
            >
              <Icon size={17} />
              {d.methodName(id)}
              <ChevronRight size={13} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ActionBar({ d }: { d: Demo }) {
  const Icon = methods[d.primary].icon;
  return (
    <div className="pec-actionbar">
      <AgentPicker d={d} />
      <div className="pec-actions">
        <button type="button" className="pec-btn" onClick={() => d.setDetail("methods")}>
          出力方法
          <ChevronDown size={13} />
        </button>
        <button
          type="button"
          className="pec-btn pec-primary"
          disabled={d.disabled(d.primary)}
          onClick={() => void d.run(d.primary)}
        >
          <Icon size={15} />
          {d.methodName(d.primary)}
        </button>
      </div>
    </div>
  );
}

function PromptBody({ d }: { d: Demo }) {
  return (
    <div className="pec-document">
      <div className="pec-doc-tools">
        <span>
          <FileText size={14} />
          Markdown
        </span>
        <button
          className="pec-link"
          type="button"
          onClick={() => void d.run("text")}
          disabled={d.busy}
        >
          <Copy size={14} />
          本文をコピー
        </button>
      </div>
      <div className="pec-document-scroll" tabIndex={0} aria-label="プロンプト全文">
        {d.prompt.split("\n").map((line, index) => (
          <div
            className={
              line.startsWith("# ")
                ? "pec-doc-title"
                : line.startsWith("## ")
                  ? "pec-doc-section"
                  : line.startsWith("  ")
                    ? "pec-doc-meta"
                    : "pec-doc-line"
            }
            key={index}
          >
            {line || "\u00a0"}
          </div>
        ))}
      </div>
    </div>
  );
}

function FallbackNotice({ d }: { d: Demo }) {
  if (!d.autoFallback) return null;
  return (
    <div className="pec-notice" role="status">
      <Info size={15} />
      <span>候補 A を実ブラウザで自動撮影しました。操作後の状態はこのタブから撮り直せます。</span>
    </div>
  );
}

function ImageReview({ d }: { d: Demo }) {
  const [chosen, setChosen] = useState<Surface>(d.surfaces[0]);
  const [retakes, setRetakes] = useState(false);
  const surface = d.surfaces.includes(chosen) ? chosen : d.surfaces[0];
  const marks = surfaceNotes(surface, d.marks);
  return (
    <div className="pec-image-review">
      <div className="pec-proof-grid">
        <div className="pec-proof-stage">
          <SurfaceArt surface={surface} marks={marks} />
          <div className="pec-caption">
            <b>{surfaceKeys[surface]}</b>
            {surfaceNames[surface]}
            <span>注釈 {marks.length} 件</span>
          </div>
        </div>
        <div className="pec-filmstrip">
          <div className="pec-film-heading">
            <strong>出力に含む画面</strong>
            <small>
              {filters[d.filter]} · 注釈 {d.included.length} 件
            </small>
          </div>
          {d.surfaces.map((s) => (
            <button
              className="pec-film"
              key={s}
              type="button"
              aria-pressed={s === surface}
              onClick={() => setChosen(s)}
            >
              <span className="pec-film-thumb" aria-hidden="true">
                <SurfaceArt surface={s} marks={[]} />
              </span>
              <span>
                <small>{surfaceKeys[s]}</small>
                {surfaceNames[s]}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="pec-capture-line">
        <span>
          <Camera size={14} />
          {d.autoFallback ? "実ブラウザで自動撮影" : d.captureSource}
        </span>
        {d.pageScope && (
          <button
            className="pec-link"
            type="button"
            aria-expanded={retakes}
            onClick={() => setRetakes(!retakes)}
          >
            撮り直す
            <ChevronDown size={13} />
          </button>
        )}
      </div>
      {retakes && d.pageScope && (
        <div className="pec-retakes">
          {["実ブラウザ", "このタブ"].map((source) => (
            <button
              className="pec-btn"
              type="button"
              key={source}
              onClick={() => {
                d.retake(source);
                setRetakes(false);
              }}
            >
              <Camera size={14} />
              {source}から撮影
            </button>
          ))}
        </div>
      )}
      <FallbackNotice d={d} />
    </div>
  );
}

function ReviewTabs({ d }: { d: Demo }) {
  const [tab, setTab] = useState<"image" | "prompt">("image");
  return (
    <>
      <div className="pec-tabs">
        <button
          type="button"
          className="pec-tab"
          aria-pressed={tab === "image"}
          onClick={() => setTab("image")}
        >
          <Images size={15} />
          比較画像
        </button>
        <button
          type="button"
          className="pec-tab"
          aria-pressed={tab === "prompt"}
          onClick={() => setTab("prompt")}
        >
          <FileText size={15} />
          プロンプト本文
        </button>
        <button type="button" className="pec-link pec-push" onClick={() => d.setDetail("settings")}>
          <SlidersHorizontal size={14} />
          出力設定
        </button>
      </div>
      {tab === "image" ? (
        <ImageReview d={d} />
      ) : (
        <div className="pec-padded">
          <PromptBody d={d} />
        </div>
      )}
    </>
  );
}

function Drawer({ d }: { d: Demo }) {
  return (
    <>
      <div className="pec-drawer-body">
        <button type="button" className="pec-properties" onClick={() => d.setDetail("settings")}>
          <SlidersHorizontal size={15} />
          <span>
            {scopes[d.scope].label}　·　{filters[d.filter]}　·　注釈 {d.included.length} 件
          </span>
          <ChevronRight size={14} />
        </button>
        <h3 className="pec-subtitle">プロンプト本文</h3>
        <PromptBody d={d} />
        <h3 className="pec-subtitle">添付</h3>
        <div className="pec-attachments">
          <button type="button" onClick={() => d.setDetail("image")}>
            <span className="pec-attachment-thumb">
              <SurfaceArt surface={d.surfaces[0]} marks={[]} />
            </span>
            <span>
              比較画像<small>PNG · {d.surfaces.length}画面</small>
            </span>
            <ChevronRight size={15} />
          </button>
          <button type="button" onClick={() => d.setDetail("settings")}>
            <span className="pec-attachment-icon">
              <Activity size={19} />
            </span>
            <span>
              自動診断
              <small>
                {d.findings.length
                  ? d.attach
                    ? d.attached.length + "件を添付"
                    : "添付しない"
                  : "検出なし"}
              </small>
            </span>
            <ChevronRight size={15} />
          </button>
        </div>
        <FallbackNotice d={d} />
      </div>
      <ActionBar d={d} />
    </>
  );
}

const steps = [
  { label: "対象を選ぶ", title: "どの範囲を出力しますか？" },
  { label: "内容を確認", title: "画像と本文を確認" },
  { label: "受け渡し", title: "出力方法を選択" },
];

function Guided({ d }: { d: Demo }) {
  const [step, setStep] = useState(0);
  return (
    <div className="pec-guide">
      <nav className="pec-steps" aria-label="出力の手順">
        {steps.map((item, i) => (
          <button
            type="button"
            key={item.label}
            aria-current={step === i ? "step" : undefined}
            className="pec-step"
            onClick={() => setStep(i)}
          >
            <span>{i < step ? <Check size={14} /> : i + 1}</span>
            {item.label}
          </button>
        ))}
      </nav>
      <div className="pec-step-body">
        <h3 className="pec-step-title">{steps[step].title}</h3>
        {step === 0 && (
          <>
            <div className="pec-scope-tiles">
              {scopeIds.map((id) => {
                const item = scopes[id];
                const Icon = item.icon;
                return (
                  <button
                    type="button"
                    className="pec-scope-tile"
                    key={id}
                    aria-pressed={d.scope === id}
                    onClick={() => d.selectScope(id)}
                  >
                    <Icon size={19} />
                    <span>
                      <strong>{item.label}</strong>
                      <small>{item.detail}</small>
                    </span>
                    <i>{d.scope === id && <Check size={12} />}</i>
                  </button>
                );
              })}
            </div>
            <div className="pec-step-filter">
              <FilterSelect d={d} />
              <span>注釈 {d.included.length} 件</span>
            </div>
          </>
        )}
        {step === 1 && <ReviewTabs d={d} />}
        {step === 2 && <OutputMethods d={d} />}
      </div>
      <div className="pec-guide-footer">
        {step > 0 ? (
          <button className="pec-link" type="button" onClick={() => setStep(step - 1)}>
            <ArrowLeft size={15} />
            戻る
          </button>
        ) : (
          <span>1 / 3</span>
        )}
        {step < 2 ? (
          <button type="button" className="pec-btn pec-primary" onClick={() => setStep(step + 1)}>
            {step === 0 ? "内容を確認" : "受け渡しへ"}
            <ArrowRight size={15} />
          </button>
        ) : (
          <span>
            {scopes[d.scope].label} · 注釈 {d.included.length} 件
          </span>
        )}
      </div>
    </div>
  );
}

type PaletteAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
  keywords?: string;
  run: () => void;
  disabled?: boolean;
};
function Palette({ d }: { d: Demo }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listId = useId();
  const action = (id: Method): PaletteAction => ({
    id,
    label: d.methodName(id),
    icon: methods[id].icon,
    keywords: {
      send: "agent tui",
      pair: "image clipboard",
      text: "text copy",
      png: "download",
      mcp: "id",
      mark: "status",
    }[id],
    run: () => void d.run(id),
    disabled: d.disabled(id),
  });
  const more: PaletteAction[] = [
    {
      id: "image",
      label: "比較画像を確認",
      icon: Images,
      hint: d.surfaces.length + "画面",
      keywords: "撮影 撮り直し preview",
      run: () => d.setDetail("image"),
    },
    {
      id: "prompt",
      label: "プロンプト本文を読む",
      icon: FileText,
      keywords: "prompt markdown",
      run: () => d.setDetail("prompt"),
    },
    {
      id: "settings",
      label: "出力設定を変更",
      icon: SlidersHorizontal,
      hint: scopes[d.scope].label,
      keywords: "対象 範囲 未出力 診断 console network a11y",
      run: () => d.setDetail("settings"),
    },
    {
      id: "methods",
      label: "すべての出力方法",
      icon: Workflow,
      keywords: "切替 接続 送信先 agent",
      run: () => d.setDetail("methods"),
    },
  ];
  const keyword = query.trim().toLowerCase();
  const choices = keyword
    ? [...methodIds.map(action), ...more].filter((item) =>
        (item.label + " " + (item.keywords ?? "")).toLowerCase().includes(keyword),
      )
    : [action(d.primary), ...more];
  const selected = choices[index] ?? choices[0];
  function move(delta: number) {
    if (!choices.length) return;
    setIndex((i) => (i + delta + choices.length) % choices.length);
  }
  return (
    <div className="pec-palette">
      <label className="pec-query">
        <Search size={20} />
        <input
          aria-label="出力コマンドを検索"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={selected && listId + selected.id}
          placeholder="操作を検索…　例：コピー、PNG"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              move(e.key === "ArrowDown" ? 1 : -1);
            }
            if (e.key === "Enter" && selected && !selected.disabled) {
              e.preventDefault();
              selected.run();
            }
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
              setIndex(0);
            }
          }}
        />
      </label>
      <div className="pec-command-meta">
        {keyword
          ? "検索結果 " + choices.length + " 件"
          : scopes[d.scope].label +
            "　/　" +
            filters[d.filter] +
            "　/　注釈 " +
            d.included.length +
            " 件"}
      </div>
      <div className="pec-command-list" id={listId} role="listbox" aria-label="出力コマンド">
        {choices.map((item, i) => (
          <button
            key={item.id}
            id={listId + item.id}
            type="button"
            role="option"
            aria-selected={item.id === selected?.id}
            className="pec-command"
            onFocus={() => setIndex(i)}
            disabled={item.disabled}
            onClick={item.run}
          >
            <item.icon size={17} />
            <span>{item.label}</span>
            {item.hint && <small>{item.hint}</small>}
            {item.id === selected?.id ? <kbd>↵</kbd> : <ChevronRight size={13} />}
          </button>
        ))}
      </div>
      {!choices.length && (
        <p className="pec-empty">一致する操作がありません。別の言葉で検索してください。</p>
      )}
      <FallbackNotice d={d} />
      <div className="pec-command-footer">
        <span>
          <ArrowUp size={12} />
          <ArrowDown size={12} /> 選択　 ↵ 実行
        </span>
        <button type="button" className="pec-link" onClick={() => d.setDetail("methods")}>
          <i className={d.connected ? "pec-dot pec-online" : "pec-dot"} />
          {d.connected ? d.agent : "TUI Agent 未接続"}
          <ChevronDown size={12} />
        </button>
      </div>
    </div>
  );
}

const modeIcons = {
  "proof-sheet": Images,
  "document-drawer": FileText,
  "guided-export": Workflow,
  "command-palette": Command,
};

function ExportSample({ mode }: { mode: PromptExportCodexMode }) {
  const d = useDemo();
  const Icon = modeIcons[mode];
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  function close() {
    if (d.detail) {
      d.setDetail(null);
    } else {
      d.toggleOpen();
      triggerRef.current?.focus();
    }
  }
  useEffect(() => {
    if (d.detail) {
      panelRef.current?.focus({ preventScroll: true });
    } else if (returnFocus.current) {
      if (returnFocus.current.isConnected) returnFocus.current.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [d.detail]);
  return (
    <div
      className={"pec-root pec-mode-" + mode}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing && d.open) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="pec-topbar">
        <div className="pec-brand">
          <img src="/scope.svg" alt="" />
          Scope
        </div>
        <span className="pec-crumb">
          <Layers2 size={14} />
          Alpine Journal
        </span>
        <div className="pec-scenarios" aria-label="デモ状態">
          <span>デモ</span>
          <button
            type="button"
            aria-pressed={d.connected}
            onClick={() => d.setConnected(!d.connected)}
          >
            <Plug size={12} />
            TUI {d.connected ? "接続中" : "未接続"}
          </button>
          <button
            type="button"
            aria-pressed={d.hasDiagnostics}
            onClick={() => d.setHasDiagnostics(!d.hasDiagnostics)}
          >
            <Activity size={12} />
            診断 {d.hasDiagnostics ? 3 : 0} 件
          </button>
          <button
            type="button"
            aria-pressed={d.fallback}
            onClick={() => d.setFallback(!d.fallback)}
          >
            <Camera size={12} />
            自動撮影通知 {d.fallback ? "ON" : "OFF"}
          </button>
        </div>
        <button
          ref={triggerRef}
          className="pec-open"
          aria-expanded={d.open}
          type="button"
          onClick={d.toggleOpen}
        >
          <Code2 size={15} />
          プロンプト出力
        </button>
      </header>
      <BoardBackdrop marks={d.live} />
      {d.open && (
        <div className="pec-overlay">
          <section
            className="pec-panel"
            role="dialog"
            aria-labelledby={titleId}
            tabIndex={-1}
            ref={panelRef}
          >
            <div className="pec-panel-head">
              <span className="pec-head-icon">
                <Icon size={22} />
              </span>
              <div>
                <div className="pec-path">
                  Alpine Journal <span>/</span> 比較ボード
                </div>
                <h2 id={titleId}>{d.detail ? detailNames[d.detail] : "プロンプト出力"}</h2>
              </div>
              {d.detail && (
                <button
                  className="pec-link pec-push"
                  type="button"
                  onClick={() => d.setDetail(null)}
                >
                  <ArrowLeft size={14} />
                  戻る
                </button>
              )}
              <button
                className="pec-close"
                aria-label="プロンプト出力を閉じる"
                type="button"
                onClick={() => {
                  d.toggleOpen();
                  triggerRef.current?.focus();
                }}
              >
                <X size={18} />
              </button>
            </div>
            <div
              className="pec-home"
              hidden={!!d.detail}
              onFocusCapture={(event) => {
                returnFocus.current = event.target;
              }}
            >
              {mode === "proof-sheet" && (
                <>
                  <div className="pec-scroll">
                    <ReviewTabs d={d} />
                  </div>
                  <ActionBar d={d} />
                </>
              )}
              {mode === "document-drawer" && <Drawer d={d} />}
              {mode === "guided-export" && <Guided d={d} />}
              {mode === "command-palette" && <Palette d={d} />}
            </div>
            {d.detail && (
              <div className="pec-detail">
                {d.detail === "settings" && <Settings d={d} />}
                {d.detail === "methods" && <OutputMethods d={d} />}
                {d.detail === "image" && <ImageReview d={d} />}
                {d.detail === "prompt" && (
                  <div className="pec-padded">
                    <PromptBody d={d} />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
      {d.toast && (
        <div className="pec-toast" role="status">
          <Info size={15} />
          {d.toast}
        </div>
      )}
      <div className="pec-offscreen" aria-hidden="true" inert>
        <div className="pec-print" ref={d.sheet}>
          <strong>Alpine Journal · UI レビュー</strong>
          <div className="pec-print-grid">
            {d.surfaces.map((s) => (
              <div key={s}>
                <div className="pec-print-label">
                  {surfaceKeys[s]}　{surfaceNames[s]}
                </div>
                <SurfaceArt surface={s} marks={surfaceNotes(s, d.marks)} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PromptExportCodexSample({ mode }: { mode: PromptExportCodexMode }) {
  return <ExportSample key={mode} mode={mode} />;
}
