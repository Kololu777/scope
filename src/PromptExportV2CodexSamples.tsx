import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  Camera,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCopy,
  Columns3,
  Command,
  Copy,
  FileText,
  Frame,
  GalleryHorizontalEnd,
  Images,
  Info,
  Keyboard,
  Layers2,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MonitorSmartphone,
  MousePointer2,
  PanelBottom,
  PanelsTopLeft,
  Plug,
  Scan,
  Send,
  SquareCode,
  X,
} from "lucide-react";
import { domToBlob, domToPng } from "modern-screenshot";
import { blobToBase64, sendAgentExport } from "./agentBridge";
import { makePrompt, makeResponsivePrompt } from "./export";
import {
  defaultKeys,
  isOuterMark,
  statusLabels,
  statusOf,
  type Config,
  type DiagnosticItem,
  type Mark,
  type WorkStatus,
} from "./model";
import { pwCapture } from "./pwClient";
import { builtinResponsiveDevices, matchesOwnedDevice } from "./responsive";
import "./prompt-export-v2-codex-samples.css";

export const promptExportV2CodexOptions = [
  {
    id: "export-workbench",
    name: "Codex V2 案1 · 三列ワークベンチ",
    summary: "範囲、プレビュー、出力先を横に並べ、選択の結果を中央で見比べる。",
  },
  {
    id: "export-sheet",
    name: "Codex V2 案2 · 一枚シート",
    summary: "横並びの範囲カードから選び、画像と本文を見開きで確認して下端から出力する。",
  },
  {
    id: "export-commands",
    name: "Codex V2 案3 · コマンド一覧",
    summary: "条件と操作を一列に整列。矢印キーで出力方法を選び、Enter で実行する。",
  },
  {
    id: "export-dock",
    name: "Codex V2 案4 · 出力ドック",
    summary: "ボードの下端で内容を照合し、送付票の出力方法を選んで確定する。",
  },
] as const;

export type PromptExportV2CodexMode = (typeof promptExportV2CodexOptions)[number]["id"];

const variants = [
  { id: "a", name: "ナイトエディション", url: "/demo/index.html?variant=a" },
  { id: "b", name: "レイクエディション", url: "/demo/index.html?variant=b" },
];
const config: Config = {
  project: "Alpine Journal",
  variants,
  viewport: { width: 1440, height: 900 },
  shortcuts: defaultKeys,
};
const devices = builtinResponsiveDevices.filter((d) => d.id === "pc" || d.id === "iphone");

const scopeOptions = [
  { id: "all", label: "全候補", detail: "2 候補とボード全体", icon: Layers2 },
  { id: "one", label: "選択中の候補", detail: "候補 A のみ", icon: MousePointer2 },
  {
    id: "responsive",
    label: "レスポンシブ",
    detail: "候補 A · PC / iPhone",
    icon: MonitorSmartphone,
  },
  { id: "outer", label: "外側の Scope", detail: "ボードの操作画面", icon: Frame },
  { id: "canvas", label: "無限キャンバス", detail: "候補と注釈の配置図", icon: MapIcon },
] as const;
type Scope = (typeof scopeOptions)[number]["id"];
type Filter = WorkStatus | "all";
const filterOptions: Filter[] = ["todo", "sent", "doing", "done", "all"];
const surfaceLabels = {
  a: "A · ナイトエディション",
  b: "B · レイクエディション",
  pc: devices[0].label,
  iphone: devices[1].label,
  outer: "外側の Scope",
  canvas: "無限キャンバス",
};
type Surface = keyof typeof surfaceLabels;
type Page = Exclude<Surface, "outer" | "canvas">;
type Captures = Partial<Record<Page, string>>;
const scopeSurfaces: Record<Scope, Surface[]> = {
  all: ["a", "b", "outer", "canvas"],
  one: ["a"],
  responsive: ["pc", "iphone"],
  outer: ["outer"],
  canvas: ["canvas"],
};
const findings: DiagnosticItem[] = [
  {
    kind: "console",
    severity: "warning",
    message: "表紙画像の preload が使用されていません。",
    selector: null,
  },
  {
    kind: "network",
    severity: "error",
    message: "見出しフォントの取得に失敗しました（404）。",
    selector: null,
  },
  {
    kind: "a11y",
    severity: "warning",
    message: "記事リンクのコントラストが不足しています。",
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
    id: "pec2-note-" + num,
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
  note(1, "a", "見出しと稜線の間に余白を設けてください。", 0.45, 0.49),
  note(2, "a", "記事リンクの文字を少し大きくしてください。", 0.23, 0.76),
  note(3, "b", "写真の上端を見出しの位置に揃えてください。", 0.7, 0.25),
  note(4, null, "選択中の候補をヘッダーにも表示してください。", 0.67, 0.14),
  { ...note(5, null, "候補の間に注釈用の余白を設けてください。", 710, 400), surface: "canvas" },
  note(6, "a", "ナビゲーションの間隔を揃えてください。", 0.86, 0.09, "sent"),
  {
    ...note(7, "a", "スマートフォンではタイトルを二行に収めてください。", 0.72, 0.51, "doing"),
    deviceId: "iphone",
    viewport: devices[1].size,
  },
  {
    ...note(8, "b", "記事リンクを下線付きにしてください。", 0.19, 0.77, "done"),
    resolution: { body: "リンクに下線を追加しました。", at: "2026-11-30" },
  },
];

function onSurface(mark: Mark, surface: Surface) {
  if (surface === "outer") return isOuterMark(mark);
  if (surface === "canvas") return mark.surface === "canvas";
  if (surface === "pc" || surface === "iphone") {
    return (
      mark.variant === "a" &&
      matchesOwnedDevice(mark, devices[surface === "pc" ? 0 : 1], devices, config.viewport)
    );
  }
  return mark.variant === surface;
}

const actions = [
  { id: "send", label: "Agent に送信", detail: "接続先の TUI へ渡す", icon: Send },
  { id: "pair", label: "画像＋本文をコピー", detail: "チャットにまとめて貼り付け", icon: Images },
  { id: "text", label: "本文をコピー", detail: "プロンプトをテキストで取得", icon: ClipboardCopy },
  { id: "png", label: "PNG を保存", detail: "注釈入りの比較画像", icon: ArrowDownToLine },
  { id: "mcp", label: "MCP ID を保存", detail: "出力を保存して ID をコピー", icon: SquareCode },
  { id: "mark", label: "出力済みにする", detail: "対象の未出力注釈を手動更新", icon: CheckCheck },
] as const;
type Action = (typeof actions)[number]["id"];
const modeIcons = {
  "export-workbench": Columns3,
  "export-sheet": PanelsTopLeft,
  "export-commands": Command,
  "export-dock": PanelBottom,
};
const agentNames = ["Codex CLI", "Claude Code"];

function useExportDemo(mode: PromptExportV2CodexMode) {
  const [open, setOpen] = useState(true);
  const [scope, setScope] = useState<Scope>("all");
  const [filter, setFilter] = useState<Filter>("todo");
  const [connected, setConnected] = useState(true);
  const [agent, setAgent] = useState(agentNames[0]);
  const [diagnostics, setDiagnostics] = useState(true);
  const [attach, setAttach] = useState(true);
  const [fallback, setFallback] = useState(false);
  const [liveNotes, setLiveNotes] = useState(initialNotes);
  const [snapshot, setSnapshot] = useState(initialNotes);
  const [captures, setCaptures] = useState<Captures>({});
  const [source, setSource] = useState("自動撮影");
  const [busy, setBusy] = useState<Action | "browser" | "tab" | null>(null);
  const [notice, setNotice] = useState("");
  const [savedId, setSavedId] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sheet = useRef<HTMLDivElement>(null);
  const frames = useRef(new Map<Page, HTMLIFrameElement>());
  const promptField = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const surfaces = scopeSurfaces[scope];
  const pages = surfaces.filter((s): s is Page => s !== "outer" && s !== "canvas");
  const scoped = snapshot.filter((m) => surfaces.some((s) => onSurface(m, s)));
  const marks = scoped.filter((m) => filter === "all" || statusOf(m) === filter);
  const pending = marks.filter((m) =>
    liveNotes.some((live) => live.id === m.id && statusOf(live) === "todo"),
  ).length;
  const available = pages.length && diagnostics ? findings : [];
  const attached = attach ? available : [];
  const board = { preferred: "a", variants, marks };
  const prompt =
    scope === "responsive"
      ? makeResponsivePrompt(config, board, variants[0], devices, {}, attached)
      : makePrompt(
          config,
          board,
          variants.filter((v) => pages.some((p) => p === v.id)),
          {},
          surfaces.includes("outer"),
          undefined,
          surfaces.includes("canvas"),
          attached,
        );

  function flash(message: string) {
    clearTimeout(timer.current);
    setNotice(message);
    timer.current = setTimeout(() => setNotice(""), 4300);
  }
  function changeScope(value: Scope) {
    setScope(value);
    setSource("自動撮影");
    setCaptures({});
  }
  function changeOpen(value: boolean) {
    if (busy) return;
    if (value) setSnapshot(liveNotes);
    setOpen(value);
    setNotice("");
    if (!value) trigger.current?.focus();
  }
  function disabled(id: Action) {
    return Boolean(busy) || (id === "send" && !connected) || (id === "mark" && !pending);
  }
  async function retake(method: "browser" | "tab") {
    if (busy || !pages.length) return;
    setBusy(method);
    const label = method === "browser" ? "実ブラウザ" : "このタブ";
    try {
      const next: Captures = {};
      for (const page of pages) {
        if (method === "browser") {
          const { dataUrl } = await pwCapture({
            url: new URL(variants[page === "b" ? 1 : 0].url, location.href).href,
            viewport: page === "iphone" ? devices[1].size : config.viewport,
          });
          next[page] = dataUrl;
        } else {
          const frame = frames.current.get(page === "pc" ? "a" : page);
          const cover = frame?.contentDocument?.querySelector<HTMLElement>(".cover");
          if (!cover || !cover.querySelector<HTMLImageElement>("#cover-img")?.naturalWidth)
            throw new Error("候補を読み込み中です。もう一度お試しください。");
          next[page] = await domToPng(cover);
        }
      }
      setCaptures(next);
      setSource(label);
      flash(label + "から " + pages.length + " 画面を撮り直しました。");
    } catch (error) {
      flash(error instanceof Error ? error.message : "比較画像を撮影できませんでした。");
    } finally {
      setBusy(null);
    }
  }

  function png() {
    if (!sheet.current) throw new Error("比較画像を準備しています。");
    return domToBlob(sheet.current, { type: "image/png", backgroundColor: "#ffffff" });
  }
  async function run(id: Action) {
    if (disabled(id)) return;
    setBusy(id);
    try {
      let message: string;
      switch (id) {
        case "send":
          message = agent + " に送信しました（デモ）。";
          break;
        case "text":
          await navigator.clipboard.writeText(prompt);
          message = "プロンプト本文をコピーしました。";
          break;
        case "pair":
          await navigator.clipboard.write([
            new ClipboardItem({
              "image/png": png(),
              "text/plain": new Blob([prompt], { type: "text/plain" }),
            }),
          ]);
          message = "比較画像と本文をコピーしました。";
          break;
        case "png": {
          const url = URL.createObjectURL(await png());
          const link = document.createElement("a");
          link.href = url;
          link.download = "scope-" + scope + "-" + filter + ".png";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          message = "比較画像を PNG として保存しました。";
          break;
        }
        case "mcp": {
          const result = await sendAgentExport({
            boardKey: "prompt-export-v2-demo/" + mode,
            workspaceUrl: location.href,
            project: config.project,
            preferred: "a",
            prompt,
            imageBase64: await blobToBase64(await png()),
            marks,
            markDetails: marks,
            diagnostics: attached,
            agentId: null,
          });
          setSavedId(result.id);
          try {
            await navigator.clipboard.writeText(result.id);
            message = "MCP 用に保存し、ID をコピーしました。";
          } catch {
            message = "MCP 用に保存しました。表示された ID をコピーできます。";
          }
          break;
        }
        case "mark":
          message = "注釈 " + pending + " 件を出力済みにしました。";
          break;
      }
      if (id !== "png")
        setLiveNotes((current) =>
          current.map((m) =>
            statusOf(m) === "todo" && marks.some((n) => n.id === m.id)
              ? { ...m, status: "sent" }
              : m,
          ),
        );
      flash(message);
    } catch (error) {
      if (id === "text" || id === "pair") {
        promptField.current?.focus();
        promptField.current?.select();
        flash("本文を選択しました。手動でコピーできます。画像は「PNG を保存」から取得できます。");
      } else flash(error instanceof Error ? error.message : "出力できませんでした。");
    } finally {
      setBusy(null);
    }
  }
  return {
    open,
    changeOpen,
    trigger,
    scope,
    changeScope,
    filter,
    setFilter,
    connected,
    setConnected,
    agent,
    setAgent,
    diagnostics,
    setDiagnostics,
    attach,
    setAttach,
    fallback,
    setFallback,
    source,
    setSource,
    captures,
    surfaces,
    marks,
    pending,
    liveNotes,
    available,
    attached,
    prompt,
    notice,
    savedId,
    busy,
    disabled,
    run,
    retake,
    canCapture: pages.length > 0,
    autoNotice: fallback && pages.length > 0 && source === "自動撮影",
    frames,
    promptField,
    sheet,
  };
}
type Demo = ReturnType<typeof useExportDemo>;

// The board uses the shipped journal pages. Its full-size frames are also the source for tab retakes.
function LiveFrame({ page, d }: { page: "a" | "b" | "iphone"; d: Demo }) {
  const bounds = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const size = page === "iphone" ? devices[1].size : config.viewport;
  useEffect(() => {
    const host = bounds.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="pec2-live-frame" ref={bounds} style={{ aspectRatio: size.width / size.height }}>
      <iframe
        tabIndex={-1}
        title={surfaceLabels[page]}
        src={variants[page === "b" ? 1 : 0].url}
        ref={(el) => {
          if (el) d.frames.current.set(page, el);
          else d.frames.current.delete(page);
        }}
        style={{
          width: size.width,
          height: size.height,
          transform: "scale(" + width / size.width + ")",
        }}
      />
    </div>
  );
}

function Pins({ surface, marks }: { surface: Surface; marks: Mark[] }) {
  return marks
    .filter((m) => onSurface(m, surface))
    .map((m) => (
      <span
        className="pec2-pin"
        key={m.id}
        title={m.body}
        style={{
          left: (surface === "canvas" ? m.start.x / 1440 : m.start.x) * 100 + "%",
          top: (surface === "canvas" ? m.start.y / 900 : m.start.y) * 100 + "%",
        }}
      >
        {m.num}
      </span>
    ));
}

function BoardBackdrop({ d }: { d: Demo }) {
  return (
    <div className="pec2-board" aria-hidden="true" inert>
      <div className="pec2-board-head">
        <strong>比較ボード</strong>
        <span>
          <LayoutGrid size={14} /> グリッド
        </span>
        <span>1440 × 900</span>
      </div>
      <div className="pec2-board-grid">
        {(["a", "b"] as const).map((s) => (
          <div className="pec2-board-card" key={s}>
            <div className="pec2-board-label">
              <b>{s.toUpperCase()}</b>
              <strong>{variants[s === "a" ? 0 : 1].name}</strong>
              <small>{variants[s === "a" ? 0 : 1].url}</small>
            </div>
            <div className="pec2-board-image">
              <LiveFrame page={s} d={d} />
              <Pins surface={s} marks={d.liveNotes} />
            </div>
          </div>
        ))}
      </div>
      <div className="pec2-board-tools">
        <MousePointer2 size={16} />
        <Scan size={16} />
        <MessageSquare size={16} />
        <span>68%</span>
      </div>
      {d.scope === "responsive" && (
        <div className="pec2-phone-frame">
          <LiveFrame page="iphone" d={d} />
        </div>
      )}
    </div>
  );
}

// Previews and exported PNGs share the same artwork, capture overrides and annotation coordinates.
function Cover({ page, captures }: { page: Page; captures: Captures }) {
  const lake = page === "b";
  const capture = captures[page];
  return (
    <div className="pec2-cover" data-lake={lake} data-phone={page === "iphone"}>
      {capture ? (
        <img className="pec2-captured" src={capture} alt="" />
      ) : (
        <>
          <img
            className="pec2-cover-photo"
            src={"/demo/photos/" + (lake ? "lake.jpg" : "dusk.jpg")}
            alt=""
          />
          <div className="pec2-mast">
            <strong>Alpine Journal</strong>
            <small>Field notes　 About</small>
          </div>
          <div className="pec2-cover-copy">
            <small>{lake ? "NOTES FROM THE SHORE" : "THE NIGHT ISSUE"}</small>
            <div>
              {lake ? "A slower" : "Beyond the"}
              <em>{lake ? "ascent." : "ordinary."}</em>
            </div>
            <span>Read the story</span>
          </div>
        </>
      )}
    </div>
  );
}

function SurfaceImage({ surface, d }: { surface: Surface; d: Demo }) {
  const overview = surface === "outer" || surface === "canvas";
  return (
    <div
      className="pec2-surface"
      data-phone={surface === "iphone"}
      role="img"
      aria-label={surfaceLabels[surface] + "の注釈付き画像"}
    >
      {overview ? (
        <div className="pec2-overview" data-map={surface === "canvas"}>
          {surface === "outer" && (
            <div className="pec2-mini-head">
              <img src="/scope.svg" alt="" />
              Scope <span> /　 Alpine Journal</span>
            </div>
          )}
          <div className="pec2-mini-grid">
            {(["a", "b"] as const).map((page) => (
              <div className="pec2-mini-card" key={page}>
                <b>{surfaceLabels[page]}</b>
                <div>
                  <Cover page={page} captures={d.captures} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Cover page={surface} captures={d.captures} />
      )}
      <Pins surface={surface} marks={d.marks} />
    </div>
  );
}

function ScopeChoices({ d }: { d: Demo }) {
  const group = useId();
  return (
    <fieldset className="pec2-field">
      <legend className="pec2-label">出力範囲</legend>
      <div className="pec2-scopes">
        {scopeOptions.map(({ id, label, detail, icon: Icon }) => (
          <label className="pec2-choice" key={id} title={detail}>
            <input
              type="radio"
              name={group}
              checked={d.scope === id}
              disabled={!!d.busy}
              onChange={() => d.changeScope(id)}
            />
            <Icon size={17} />
            <span className="pec2-choice-name">
              {label}
              <small>{detail}</small>
            </span>
            <span className="pec2-radio-mark" aria-hidden="true">
              {d.scope === id && <Check size={10} />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Filters({ d }: { d: Demo }) {
  const group = useId();
  return (
    <fieldset className="pec2-field">
      <legend className="pec2-label">フィードバック状態</legend>
      <div className="pec2-filters">
        {filterOptions.map((id) => (
          <label key={id} className="pec2-filter">
            <input
              type="radio"
              name={group}
              checked={d.filter === id}
              disabled={!!d.busy}
              onChange={() => d.setFilter(id)}
            />
            {id === "all" ? "すべて" : statusLabels[id]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Diagnostics({ d }: { d: Demo }) {
  return (
    <label className="pec2-diagnostics">
      <Activity size={16} />
      <span>
        <strong>
          診断を添付 <small>{d.available.length} 件</small>
        </strong>
        <small>Console / Network / A11y</small>
      </span>
      <input
        aria-label="自動診断を本文に添付"
        type="checkbox"
        checked={!!d.attached.length}
        disabled={!d.available.length || !!d.busy}
        onChange={(e) => d.setAttach(e.target.checked)}
      />
      <span className="pec2-switch" aria-hidden="true" />
    </label>
  );
}

function AgentPicker({ d }: { d: Demo }) {
  return (
    <label className="pec2-agent">
      <i className="pec2-dot" data-online={d.connected} />
      <select
        aria-label="送信先 Agent"
        disabled={!!d.busy}
        value={d.connected ? d.agent : ""}
        onChange={(e) => {
          d.setAgent(e.target.value);
          d.setConnected(true);
        }}
      >
        {!d.connected && <option value="">TUI 未接続</option>}
        {agentNames.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      <ChevronsUpDown size={12} />
    </label>
  );
}

function ImageReview({ d }: { d: Demo }) {
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(false);
  const surface = d.surfaces[index];
  return (
    <section className="pec2-image-review">
      <div className="pec2-section-head">
        <h3>
          <Images size={15} />
          比較画像
        </h3>
        <button
          type="button"
          className="pec2-icon"
          aria-label={zoom ? "画像を全体表示" : "画像を拡大"}
          aria-pressed={zoom}
          title={zoom ? "全体表示" : "拡大"}
          onClick={() => setZoom(!zoom)}
        >
          {zoom ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
      <div className="pec2-film">
        <div className="pec2-proof-frame" data-zoom={zoom} tabIndex={zoom ? 0 : undefined}>
          <div className="pec2-proof-image" data-phone={surface === "iphone"}>
            <SurfaceImage d={d} surface={surface} />
          </div>
        </div>
        {d.surfaces.length > 1 && (
          <div className="pec2-thumbs" role="group" aria-label="表示する比較画像">
            {d.surfaces.map((s, i) => (
              <button
                type="button"
                key={s}
                className="pec2-thumb"
                aria-label={surfaceLabels[s] + "を表示"}
                aria-pressed={index === i}
                onClick={() => setIndex(i)}
                title={surfaceLabels[s]}
              >
                <span aria-hidden="true">
                  <SurfaceImage d={d} surface={s} />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="pec2-proof-caption">
        <strong>{surfaceLabels[surface]}</strong>
        <span className="pec2-pager">
          <button
            type="button"
            className="pec2-icon"
            aria-label="前の画像"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          {index + 1} / {d.surfaces.length}
          <button
            type="button"
            className="pec2-icon"
            aria-label="次の画像"
            disabled={index === d.surfaces.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRight size={14} />
          </button>
        </span>
      </div>
      {d.canCapture ? (
        <div className="pec2-retakes">
          <span>撮り直し</span>
          {(["browser", "tab"] as const).map((method) => (
            <button
              type="button"
              key={method}
              className="pec2-tool"
              disabled={!!d.busy}
              onClick={() => void d.retake(method)}
            >
              {method === "browser" ? <Monitor size={13} /> : <Camera size={13} />}
              {d.busy === method ? "撮影中…" : method === "browser" ? "実ブラウザ" : "このタブ"}
            </button>
          ))}
        </div>
      ) : (
        <small className="pec2-meta">ボードの配置と注釈から生成</small>
      )}
      {d.autoNotice && (
        <p className="pec2-fallback" role="status">
          <Info size={13} />
          候補を実ブラウザで自動撮影しました。
        </p>
      )}
      {d.source !== "自動撮影" && (
        <p className="pec2-fallback">
          <Check size={13} />
          {d.source}の撮影を反映しました。
        </p>
      )}
    </section>
  );
}

function PromptReview({ d }: { d: Demo }) {
  return (
    <section className="pec2-prompt-review">
      <div className="pec2-section-head">
        <h3>
          <FileText size={15} />
          プロンプト本文
        </h3>
        <button
          type="button"
          aria-label="プロンプト本文をコピー"
          className="pec2-icon"
          title="本文をコピー"
          disabled={!!d.busy}
          onClick={() => void d.run("text")}
        >
          <Copy size={14} />
        </button>
      </div>
      <textarea
        className="pec2-prompt"
        aria-label="プロンプト本文"
        readOnly
        ref={d.promptField}
        value={d.prompt}
        spellCheck={false}
      />
    </section>
  );
}

function methodLabel(id: Action, d: Demo, label: string) {
  return id === "send" && d.connected ? d.agent + " に送信" : label;
}
function navigateCommands(e: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
  const index = items.findIndex((item) => item === e.target);
  if (index < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next].focus();
}

function ActionButtons({ d, keyboard = false }: { d: Demo; keyboard?: boolean }) {
  return (
    <div className="pec2-actions" onKeyDown={keyboard ? navigateCommands : undefined}>
      {actions.map(({ id, label, detail, icon: Icon }) => (
        <button
          type="button"
          className="pec2-action"
          key={id}
          disabled={d.disabled(id)}
          data-primary={id === (d.connected ? "send" : "pair")}
          title={detail}
          onClick={() => void d.run(id)}
        >
          <Icon size={16} />
          <span>
            {d.busy === id ? "処理中…" : methodLabel(id, d, label)}
            <small>{detail}</small>
          </span>
          {keyboard && <kbd>↵</kbd>}
        </button>
      ))}
    </div>
  );
}

function Output({ d, keyboard = false }: { d: Demo; keyboard?: boolean }) {
  return (
    <section className="pec2-output">
      <div className="pec2-section-head">
        <h3>{keyboard ? <Command size={15} /> : <ArrowUpRight size={16} />}出力方法</h3>
        <AgentPicker d={d} />
      </div>
      <ActionButtons d={d} keyboard={keyboard} />
      {keyboard && (
        <div className="pec2-keys">
          <Keyboard size={14} />
          <kbd>↑</kbd>
          <kbd>↓</kbd> 選択 <kbd>Enter</kbd> 実行
        </div>
      )}
    </section>
  );
}

function Ticket({ d }: { d: Demo }) {
  const [choice, setChoice] = useState<Action | null>(null);
  const method =
    choice && !((choice === "send" && !d.connected) || (choice === "mark" && !d.pending))
      ? choice
      : d.connected
        ? "send"
        : "pair";
  const group = useId();
  const current = actions.find((a) => a.id === method)!;
  return (
    <section className="pec2-ticket">
      <div className="pec2-section-head">
        <h3>
          <Send size={15} />
          送付票
        </h3>
        <AgentPicker d={d} />
      </div>
      <fieldset className="pec2-field">
        <legend className="pec2-label">出力方法</legend>
        <div className="pec2-ticket-methods">
          {actions.map(({ id, label, icon: Icon }) => (
            <label className="pec2-ticket-method" key={id}>
              <input
                type="radio"
                name={group}
                checked={method === id}
                disabled={d.disabled(id)}
                onChange={() => setChoice(id)}
              />
              <Icon size={14} />
              {label}
              <span className="pec2-radio-mark">{method === id && <Check size={10} />}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="pec2-ticket-foot">
        <small>{current.detail}</small>
        <button
          type="button"
          className="pec2-submit"
          disabled={d.disabled(method)}
          onClick={() => void d.run(method)}
        >
          {d.busy === method ? "処理中…" : methodLabel(method, d, current.label)}
          <ArrowUpRight size={15} />
        </button>
      </div>
    </section>
  );
}

function Layout({ mode, d }: { mode: PromptExportV2CodexMode; d: Demo }) {
  const settings = (
    <div className="pec2-settings">
      <ScopeChoices d={d} />
      <div className="pec2-conditions">
        <Filters d={d} />
        <Diagnostics d={d} />
      </div>
    </div>
  );
  const review = (
    <div className="pec2-review">
      <ImageReview key={d.scope} d={d} />
      <PromptReview d={d} />
    </div>
  );
  if (mode === "export-commands")
    return (
      <div className="pec2-command-layout">
        <div className="pec2-command-column">
          {settings}
          <Output d={d} keyboard />
        </div>
        {review}
      </div>
    );
  if (mode === "export-dock")
    return (
      <div className="pec2-dock-layout">
        <div className="pec2-dock-main">
          {settings}
          {review}
        </div>
        <Ticket d={d} />
      </div>
    );
  return (
    <div className={mode === "export-workbench" ? "pec2-bench-layout" : "pec2-sheet-layout"}>
      {settings}
      {review}
      <Output d={d} />
    </div>
  );
}

function Topbar({ d }: { d: Demo }) {
  return (
    <header className="pec2-topbar">
      <div className="pec2-brand">
        <img src="/scope.svg" alt="" />
        Scope
      </div>
      <span className="pec2-project">
        <Layers2 size={14} />
        Alpine Journal
      </span>
      <div className="pec2-demo-controls" role="group" aria-label="デモ状態">
        <small>デモ</small>
        <button
          type="button"
          aria-pressed={d.connected}
          disabled={!!d.busy}
          onClick={() => d.setConnected(!d.connected)}
        >
          <Plug size={12} />
          TUI {d.connected ? "接続中" : "未接続"}
        </button>
        <button
          type="button"
          aria-pressed={d.diagnostics}
          disabled={!!d.busy}
          onClick={() => d.setDiagnostics(!d.diagnostics)}
        >
          <Activity size={12} />
          診断 {d.diagnostics ? 3 : 0} 件
        </button>
        <button
          type="button"
          aria-pressed={d.fallback}
          disabled={!!d.busy}
          onClick={() => {
            d.setFallback(!d.fallback);
            d.setSource("自動撮影");
          }}
        >
          <Camera size={12} />
          自動撮影通知 {d.fallback ? "ON" : "OFF"}
        </button>
      </div>
      <button
        type="button"
        ref={d.trigger}
        className="pec2-open"
        aria-expanded={d.open}
        disabled={!!d.busy}
        onClick={() => d.changeOpen(!d.open)}
      >
        <SquareCode size={15} />
        プロンプト出力
      </button>
    </header>
  );
}

function Sample({ mode }: { mode: PromptExportV2CodexMode }) {
  const d = useExportDemo(mode);
  const titleId = useId();
  const Icon = modeIcons[mode];
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!d.open) return;
    const target =
      mode === "export-commands"
        ? panel.current?.querySelector<HTMLButtonElement>(".pec2-action:enabled")
        : panel.current;
    target?.focus({ preventScroll: true });
  }, [d.open, mode]);
  return (
    <div
      className="pec2-root"
      data-mode={mode}
      onKeyDown={(e) => {
        if (e.key === "Escape" && d.open && !e.defaultPrevented && !e.nativeEvent.isComposing)
          d.changeOpen(false);
      }}
    >
      <Topbar d={d} />
      <BoardBackdrop d={d} />
      {d.open && (
        <div className="pec2-overlay">
          <section
            ref={panel}
            className="pec2-panel"
            role="dialog"
            aria-labelledby={titleId}
            tabIndex={-1}
          >
            <header className="pec2-header">
              <div className="pec2-title-icon">
                <Icon size={23} />
              </div>
              <div>
                <div className="pec2-path">
                  Alpine Journal <ChevronRight size={10} /> 比較ボード
                </div>
                <h2 id={titleId}>プロンプト出力</h2>
              </div>
              <div className="pec2-totals">
                <span>
                  <GalleryHorizontalEnd size={14} />
                  {d.surfaces.length} 画面
                </span>
                <span>
                  <MessageSquare size={14} />
                  注釈 {d.marks.length} 件
                </span>
                <span>
                  <Activity size={14} />
                  診断 {d.attached.length} 件
                </span>
              </div>
              <button
                className="pec2-close"
                type="button"
                aria-label="プロンプト出力を閉じる"
                disabled={!!d.busy}
                onClick={() => d.changeOpen(false)}
              >
                <X size={17} />
              </button>
            </header>
            <Layout mode={mode} d={d} />
            {d.savedId && (
              <label className="pec2-saved">
                保存した MCP ID{" "}
                <input readOnly value={d.savedId} onFocus={(e) => e.target.select()} />
              </label>
            )}
          </section>
        </div>
      )}
      {d.notice && (
        <div className="pec2-toast" role="status">
          <Info size={15} />
          {d.notice}
        </div>
      )}
      <div className="pec2-offscreen" aria-hidden="true" inert>
        <div ref={d.sheet} className="pec2-print">
          <strong>Alpine Journal · UI レビュー</strong>
          <div className="pec2-print-grid" data-single={d.surfaces.length === 1}>
            {d.surfaces.map((surface) => (
              <div className="pec2-print-cell" key={surface}>
                <b>{surfaceLabels[surface]}</b>
                <SurfaceImage surface={surface} d={d} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PromptExportV2CodexSample({ mode }: { mode: PromptExportV2CodexMode }) {
  return <Sample key={mode} mode={mode} />;
}
