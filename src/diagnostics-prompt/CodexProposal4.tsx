import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  Accessibility,
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  FileText,
  Focus,
  Globe2,
  Layers3,
  Link2,
  Monitor,
  MousePointer2,
  ScanLine,
  Send,
  SquareDashed,
  Terminal,
  Unplug,
  X,
} from "lucide-react";
import {
  MOCK_DIAGNOSTICS,
  MOCK_RECT_ANNOTATIONS,
  MOCK_VIEWPORT,
  buildDiagnosticsPrompt,
  type MockDiagnostic,
} from "../diagnosticsPromptData";
import { MockCheckoutScene } from "./MockCheckoutScene";

export const proposalMeta = {
  id: "codex-4",
  name: "Codex 案4 · 原因別の修正パック",
  summary: "同じ箇所の手描き注釈と診断を結び、修正手順と確認項目をひとつのプロンプトにまとめます。",
} as const;

type Mark = (typeof MOCK_RECT_ANNOTATIONS)[number];
type Pack = {
  id: string;
  title: string;
  description: string;
  icon: typeof Link2;
  diagnostics: MockDiagnostic[];
  marks: Mark[];
};

const linked = MOCK_DIAGNOSTICS.filter((d) =>
  MOCK_RECT_ANNOTATIONS.some((m) => m.id === d.overlapsRectId),
);
const mainPacks: Pack[] = [
  {
    id: "linked",
    title: "注釈とまとめて修正",
    description: "同じ箇所の注釈と診断を関連づけ",
    icon: Link2,
    diagnostics: linked,
    marks: MOCK_RECT_ANNOTATIONS.filter((m) => linked.some((d) => d.overlapsRectId === m.id)),
  },
  {
    id: "blocker",
    title: "注文処理のブロッカー",
    description: "クーポン API 500 と金額計算の例外",
    icon: Unplug,
    diagnostics: MOCK_DIAGNOSTICS.filter(
      (d) => d.severity === "error" && (d.kind === "console" || (d.statusCode ?? 0) >= 500),
    ),
    marks: [],
  },
  {
    id: "a11y",
    title: "アクセシビリティ一括修正",
    description: "コントラスト・画像の代替テキスト・ボタン名",
    icon: Accessibility,
    diagnostics: MOCK_DIAGNOSTICS.filter((d) => d.kind === "a11y"),
    marks: [],
  },
].filter((pack) => pack.diagnostics.length > 0);

const remaining = MOCK_DIAGNOSTICS.filter(
  (d) => !mainPacks.some((pack) => pack.diagnostics.includes(d)),
);
const packs: Pack[] = [
  ...mainPacks,
  ...remaining.map((d) => ({
    id: d.id,
    title: d.title,
    description: d.source ?? d.kind,
    diagnostics: [d],
    marks: [],
    icon: Terminal,
  })),
];

const recipes: Record<string, string> = {
  d1: "ボタンの文字色と背景色を調整し、通常の表示でコントラスト比が 4.5:1 以上になることを確認する。",
  d2: "割引情報が未定義になる経路を調べ、割引の有無にかかわらず例外を出さず正しい小計を表示する。",
  d3: "商品サムネイルの用途に合う alt 属性を設定し、画像を見ずに商品を識別できることを確認する。",
  d4: "クーポン検証 API が 500 を返す原因を特定し、有効・無効なコードの双方で応答と画面表示を確認する。",
  d5: "数量の増減ボタンにそれぞれの操作が伝わる名前を付け、支援技術で両者を区別できることを確認する。",
  d6: "注文一覧の各要素に安定した一意の key を付け、並べ替え後も行が対応し、警告が解消することを確認する。",
};

function promptFor(pack: Pack, diagnostics: MockDiagnostic[], marks: Mark[]) {
  const pairs = diagnostics.flatMap((d) => {
    const mark = marks.find((m) => m.id === d.overlapsRectId);
    return mark
      ? [
          `四角形 #${mark.num} の「${mark.body}」と ${d.id}「${d.title}」は同じ箇所の変更として実装し、一緒に確認する。`,
        ]
      : [];
  });
  const steps = [
    ...pairs,
    ...marks
      .filter((m) => !diagnostics.some((d) => d.overlapsRectId === m.id))
      .map((m) => `四角形 #${m.num} の「${m.body}」を反映し、画面で確認する。`),
    ...diagnostics.map((d) => `${d.id} — ${recipes[d.id] ?? d.message}`),
  ];
  return buildDiagnosticsPrompt(diagnostics, {
    includeAnnotations: marks.length > 0,
    annotations: marks,
    extraInstruction: [
      `修正パック「${pack.title}」`,
      "修正手順と完了条件",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
    ].join("\n"),
  });
}

function bounds(rect: Mark["rect"]): CSSProperties {
  return {
    left: `${(100 * rect.x) / MOCK_VIEWPORT.width}%`,
    top: `${(100 * rect.y) / MOCK_VIEWPORT.height}%`,
    width: `${(100 * rect.width) / MOCK_VIEWPORT.width}%`,
    height: `${(100 * rect.height) / MOCK_VIEWPORT.height}%`,
  };
}

function Preview({
  diagnostics,
  marks,
  activePack,
  inspected,
  inspect,
}: {
  diagnostics: MockDiagnostic[];
  marks: Mark[];
  activePack?: Pack;
  inspected: string | null;
  inspect: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const fit = () => setScale(node.clientWidth / MOCK_VIEWPORT.width);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const offscreen = diagnostics.filter((d) => !d.rect);
  return (
    <section className="cx4-preview" aria-label="画面プレビュー">
      <div className="cx4-section-head">
        <h2>
          <Monitor size={16} />
          画面プレビュー
        </h2>
        <span className="cx4-dimensions">
          {MOCK_VIEWPORT.width} × {MOCK_VIEWPORT.height}
        </span>
      </div>
      <div className="cx4-stage">
        <div className="cx4-window">
          <div className="cx4-chrome">
            <span className="cx4-lights" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="cx4-address">
              <Globe2 size={12} />
              127.0.0.1:5174<b>/checkout</b>
            </span>
          </div>
          <div
            className="cx4-frame"
            ref={frame}
            style={{ aspectRatio: `${MOCK_VIEWPORT.width} / ${MOCK_VIEWPORT.height}` }}
          >
            <div
              style={{
                width: MOCK_VIEWPORT.width,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              <MockCheckoutScene>
                {diagnostics
                  .filter((d) => !d.overlapsRectId)
                  .map(
                    (d) =>
                      d.rect && (
                        <span
                          key={d.id}
                          aria-hidden="true"
                          className="cx4-region"
                          style={bounds(d.rect)}
                        >
                          <span>{d.id}</span>
                        </span>
                      ),
                  )}
                {MOCK_RECT_ANNOTATIONS.map((mark) => {
                  const matches = diagnostics.filter((d) => d.overlapsRectId === mark.id);
                  const highlighted = matches.length > 0 || marks.includes(mark);
                  return (
                    <button
                      type="button"
                      key={mark.id}
                      className="cx4-mark"
                      aria-label={`四角形 #${mark.num}：${mark.body}`}
                      aria-pressed={inspected === mark.id}
                      data-highlight={highlighted}
                      onClick={() => inspect(mark.id)}
                      style={{ ...bounds(mark.rect), "--cx4-mark": mark.color } as CSSProperties}
                    >
                      <span className="cx4-mark-label">
                        #{mark.num}
                        {matches.length > 0 && (
                          <>
                            <Link2 size={11} />
                            {matches.map((d) => d.id).join("・")}
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </MockCheckoutScene>
            </div>
          </div>
        </div>
      </div>
      <div className="cx4-canvas-status">
        {activePack ? (
          <>
            <ScanLine size={13} />
            <strong>{activePack.title}</strong>
            {offscreen.length > 0 && (
              <span>位置情報なし {offscreen.map((d) => d.id).join("・")}</span>
            )}
            {diagnostics.length + marks.length === 0 && <span>対象未選択</span>}
          </>
        ) : (
          <>
            <MousePointer2 size={13} />
            パックにカーソルを合わせると、関連箇所が光ります
          </>
        )}
      </div>
      <section className="cx4-notes" aria-label="手描き注釈">
        <h2>
          <SquareDashed size={15} />
          手描き注釈 <span className="cx4-count">{MOCK_RECT_ANNOTATIONS.length}</span>
        </h2>
        <div className="cx4-note-list">
          {MOCK_RECT_ANNOTATIONS.map((mark) => (
            <button
              type="button"
              key={mark.id}
              className="cx4-note"
              aria-pressed={inspected === mark.id}
              onClick={() => inspect(mark.id)}
            >
              <b style={{ color: mark.color }}>#{mark.num}</b>
              <span>{mark.body}</span>
              <small>
                <Link2 size={12} />
                {linked
                  .filter((d) => d.overlapsRectId === mark.id)
                  .map((d) => d.id)
                  .join("・")}
              </small>
            </button>
          ))}
        </div>
      </section>
    </section>
  );
}

const kindLabel = { console: "Console", network: "Network", a11y: "A11y" };

function PackCard({
  pack,
  open,
  excluded,
  toggleOpen,
  toggleItem,
  hover,
  generate,
}: {
  pack: Pack;
  open: boolean;
  excluded: string[];
  toggleOpen: () => void;
  toggleItem: (id: string) => void;
  hover: (id: string | null) => void;
  generate: () => void;
}) {
  const detailId = useId();
  const Icon = pack.icon;
  const total = pack.diagnostics.length + pack.marks.length;
  const count = total - excluded.length;
  const compact = !mainPacks.includes(pack);
  function choice(id: string, tag: string, title: string) {
    return (
      <label key={id} className="cx4-choice">
        <input type="checkbox" checked={!excluded.includes(id)} onChange={() => toggleItem(id)} />
        <span className="cx4-item-id">{tag}</span>
        <span>{title}</span>
      </label>
    );
  }
  return (
    <article
      className="cx4-pack"
      data-pack={pack.id}
      data-open={open}
      data-compact={compact}
      onMouseEnter={() => hover(pack.id)}
      onMouseLeave={() => hover(null)}
    >
      <button
        type="button"
        className="cx4-pack-heading"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={`${pack.title}の対象項目`}
      >
        <span className="cx4-pack-icon">
          <Icon size={19} />
        </span>
        <span className="cx4-pack-title">
          <strong>{pack.title}</strong>
          <small>{pack.description}</small>
        </span>
        <ChevronDown size={15} className="cx4-chevron" />
      </button>
      {pack.marks.length > 0 && !open && (
        <div className="cx4-pairs">
          {pack.diagnostics.map((d) => {
            const mark = pack.marks.find((m) => m.id === d.overlapsRectId);
            return (
              mark && (
                <span
                  key={d.id}
                  className="cx4-pair"
                  data-muted={excluded.includes(mark.id) || excluded.includes(d.id)}
                >
                  <b style={{ color: mark.color }}>#{mark.num}</b>
                  <Link2 size={12} />
                  <code>{d.id}</code>
                </span>
              )
            );
          })}
        </div>
      )}
      <div id={detailId} hidden={!open} className="cx4-details">
        {pack.diagnostics.map((d) => {
          const mark = pack.marks.find((m) => m.id === d.overlapsRectId);
          return (
            <div className="cx4-choice-group" key={d.id}>
              {mark && choice(mark.id, `#${mark.num}`, mark.body)}
              {choice(d.id, d.id, `${kindLabel[d.kind]} · ${d.title}`)}
            </div>
          );
        })}
      </div>
      <div className="cx4-pack-footer">
        <span>
          {pack.marks.length ? "注釈 ＋ 診断" : "診断"}
          <b>
            {count}
            {count !== total && `/${total}`}
          </b>
          項目
        </span>
        <button
          type="button"
          className="cx4-generate"
          disabled={count === 0}
          onClick={generate}
          aria-label={`${pack.title}のプロンプトを生成`}
        >
          {compact && !open ? (
            <FileText size={14} />
          ) : (
            <>
              プロンプトを生成
              <ArrowRight size={13} />
            </>
          )}
        </button>
      </div>
    </article>
  );
}

type Output = { title: string; text: string; count: number };

function PromptDialog({ output, close }: { output: Output; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const [copyState, setCopyState] = useState<"ready" | "copied" | "manual">("ready");
  const [sent, setSent] = useState(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(output.text);
      setCopyState("copied");
    } catch {
      body.current?.focus();
      body.current?.select();
      setCopyState("manual");
    }
  }
  return (
    <dialog ref={dialog} className="cx4-dialog" aria-labelledby={titleId} onCancel={close}>
      <div className="cx4-dialog-head">
        <span className="cx4-output-icon">
          <FileText size={20} />
        </span>
        <div>
          <small>生成プロンプト · {output.count} 項目</small>
          <h2 id={titleId}>{output.title}</h2>
        </div>
        <button type="button" className="cx4-close" onClick={close} aria-label="閉じる">
          <X size={18} />
        </button>
      </div>
      <textarea
        ref={body}
        className="cx4-prompt"
        value={output.text}
        readOnly
        aria-label="生成されたプロンプト"
        spellCheck={false}
      />
      <div className="cx4-dialog-foot">
        <span role="status">
          {copyState === "manual"
            ? "本文を選択しました。コピー操作で取得できます。"
            : sent
              ? "デモ送信が完了しました"
              : copyState === "copied"
                ? "コピーしました"
                : ""}
        </span>
        <button type="button" className="cx4-action" onClick={() => void copy()}>
          {copyState === "copied" ? <Check size={14} /> : <Copy size={14} />}コピー
        </button>
        <button
          type="button"
          className="cx4-action cx4-primary"
          onClick={() => setSent(true)}
          disabled={sent}
        >
          {sent ? <Check size={14} /> : <Send size={14} />}
          {sent ? "送信済み" : "送信（デモ）"}
        </button>
      </div>
    </dialog>
  );
}

export default function CodexProposal4() {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [inspected, setInspected] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Record<string, string[]>>({});
  const [output, setOutput] = useState<Output | null>(null);
  const active = packs.find((p) => p.id === (hovered ?? expanded));
  const omitted = active ? (excluded[active.id] ?? []) : [];
  function inspect(id: string) {
    setInspected((previous) => (previous === id ? null : id));
    setExpanded(null);
    setHovered(null);
  }
  function packCard(pack: Pack) {
    const off = excluded[pack.id] ?? [];
    return (
      <PackCard
        key={pack.id}
        pack={pack}
        open={expanded === pack.id}
        excluded={off}
        hover={setHovered}
        toggleOpen={() => {
          setInspected(null);
          setExpanded(expanded === pack.id ? null : pack.id);
        }}
        toggleItem={(id) =>
          setExcluded((prev) => {
            const items = prev[pack.id] ?? [];
            return {
              ...prev,
              [pack.id]: items.includes(id) ? items.filter((item) => item !== id) : [...items, id],
            };
          })
        }
        generate={() => {
          const diags = pack.diagnostics.filter((d) => !off.includes(d.id));
          const marks = pack.marks.filter((m) => !off.includes(m.id));
          setOutput({
            title: pack.title,
            text: promptFor(pack, diags, marks),
            count: diags.length + marks.length,
          });
        }}
      />
    );
  }
  return (
    <div className="cx4-shell">
      <style>{styles}</style>
      <header className="cx4-topbar">
        <div className="cx4-identity">
          <span>
            <Focus size={19} />
          </span>
          Scope
        </div>
        <span className="cx4-divider" />
        <span className="cx4-crumb">レビュー</span>
        <ChevronRight size={13} />
        <strong>チェックアウト画面</strong>
        <div className="cx4-run">
          <CircleCheck size={14} />
          診断完了
          <span className="cx4-divider" />
          {MOCK_DIAGNOSTICS.length} 件検出
        </div>
      </header>
      <div className="cx4-workspace">
        <Preview
          activePack={active}
          diagnostics={active?.diagnostics.filter((d) => !omitted.includes(d.id)) ?? []}
          marks={active?.marks.filter((m) => !omitted.includes(m.id)) ?? []}
          inspected={inspected}
          inspect={inspect}
        />
        <aside className="cx4-inspector" aria-label="診断インスペクター">
          <div className="cx4-inspector-bar">
            <Activity size={15} />
            診断インスペクター
          </div>
          <div className="cx4-pack-list">
            <div className="cx4-list-head">
              <h1>修正パック</h1>
              <span>
                <Layers3 size={13} />
                {mainPacks.length} パック
              </span>
            </div>
            <p className="cx4-intro">パックを開いて、出力する項目を調整できます。</p>
            {mainPacks.map(packCard)}
            {remaining.length > 0 && (
              <>
                <h2 className="cx4-other">
                  その他の診断 <span>{remaining.length}</span>
                </h2>
                {packs.slice(mainPacks.length).map(packCard)}
              </>
            )}
          </div>
        </aside>
      </div>
      {output && <PromptDialog output={output} close={() => setOutput(null)} />}
    </div>
  );
}

const styles = `
.cx4-shell { width:100%; height:100vh; overflow:hidden; display:flex; flex-direction:column; background:#f5f6f8; color:#292934; font:13px/1.5 Inter,"Noto Sans CJK JP","Hiragino Sans",Meiryo,system-ui,sans-serif; }
.cx4-shell *, .cx4-shell *::before, .cx4-shell *::after { box-sizing:border-box; }
.cx4-shell :is(h1,h2,p) { margin:0; }
.cx4-shell button { font:inherit; color:inherit; cursor:pointer; border:0; background:transparent; }
.cx4-shell button:disabled { opacity:.45; cursor:default; }
.cx4-shell :is(button,input,textarea):focus-visible { outline:3px solid #a790ec; outline-offset:2px; }
.cx4-shell svg { flex:none; }
.cx4-topbar,.cx4-identity,.cx4-run,.cx4-section-head,.cx4-preview h2,.cx4-inspector-bar,.cx4-list-head,.cx4-list-head>span,.cx4-other,.cx4-address,.cx4-lights,.cx4-canvas-status,.cx4-note,.cx4-note small,.cx4-pack-heading,.cx4-pack-footer,.cx4-pack-footer>span,.cx4-generate,.cx4-pairs,.cx4-pair,.cx4-mark-label,.cx4-action,.cx4-dialog-head,.cx4-dialog-foot { display:flex; align-items:center; }
.cx4-topbar { background:white; min-height:55px; padding:0 24px; gap:12px; border-bottom:1px solid #dfe1e7; color:#777682; }
.cx4-topbar>strong { font-size:12px; color:#41404f; }
.cx4-identity { gap:8px; color:#282535; font-size:20px; letter-spacing:-.9px; font-weight:750; }
.cx4-identity>span,.cx4-pack-icon,.cx4-output-icon { display:grid; place-items:center; border-radius:9px; }
.cx4-identity>span { width:27px; height:27px; border-radius:8px; background:#7652df; color:white; }
.cx4-divider { height:17px; width:1px; background:#e3e3e9; margin:0 3px; }
.cx4-crumb,.cx4-run { font-size:11.5px; }
.cx4-run { margin-left:auto; gap:7px; color:#555564; }
.cx4-run svg { color:#137d85; }
.cx4-workspace { display:grid; grid-template-columns:minmax(0,1fr) clamp(340px,33%,405px); min-height:0; flex:1; }
.cx4-preview { min-height:0; min-width:0; display:flex; flex-direction:column; }
.cx4-section-head,.cx4-inspector-bar { height:44px; flex:none; border-bottom:1px solid #e0e2e8; background:#fff; }
.cx4-section-head { justify-content:space-between; padding:0 22px; }
.cx4-preview h2,.cx4-inspector-bar { font-size:12px; font-weight:650; gap:8px; }
.cx4-preview h2 svg { color:#777785; }
.cx4-dimensions,.cx4-item-id,.cx4-note b,.cx4-note small,.cx4-mark-label,.cx4-region>span { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; }
.cx4-dimensions { font-size:11px; color:#737382; }
.cx4-stage { container-type:size; min-height:0; flex:1; display:grid; place-items:center; background:radial-gradient(#d7d8e0 .85px,transparent .95px) 0 0/15px 15px,#f5f6f8; }
.cx4-window { width:min(calc(100% - 40px),calc((100cqh - 59px) * 760 / 520),1020px); border:1px solid #d6d8e1; border-radius:10px; overflow:hidden; box-shadow:0 7px 22px #2825350f,0 1px 4px #2825350a; background:white; }
.cx4-chrome { height:31px; position:relative; display:grid; place-items:center; background:#fbfbfd; border-bottom:1px solid #e4e3ea; }
.cx4-lights { position:absolute; left:13px; gap:4px; }
.cx4-lights i { width:6px; height:6px; border-radius:50%; background:#d6d5df; }
.cx4-address { gap:5px; color:#767484; font:10px ui-monospace,SFMono-Regular,Consolas,monospace; }
.cx4-address b { color:#4b485c; margin-left:-5px; font-weight:500; }
.cx4-frame { width:100%; overflow:hidden; line-height:1.15; }
.cx4-shell button.cx4-mark,.cx4-region { position:absolute; padding:0; border:1.5px solid var(--cx4-mark); border-radius:4px; background:transparent; }
.cx4-shell .cx4-mark:hover,.cx4-shell .cx4-mark[aria-pressed=true] { background:color-mix(in srgb,var(--cx4-mark) 9%,transparent); box-shadow:0 0 0 2px var(--cx4-mark); }
.cx4-shell .cx4-mark[data-highlight=true],.cx4-region { background:#137d9d10; box-shadow:0 0 0 3px #137d9d4a; }
.cx4-mark-label,.cx4-region>span { position:absolute; bottom:100%; left:-1.5px; padding:1px 5px; border-radius:4px 4px 0 0; background:var(--cx4-mark); color:#fff; font-size:11px; font-weight:650; line-height:17px; gap:4px; }
.cx4-region { --cx4-mark:#137d9d; pointer-events:none; }
.cx4-canvas-status { min-height:31px; gap:7px; padding:4px 22px; color:#686877; font-size:11px; border-top:1px solid #e2e3e9; }
.cx4-canvas-status strong { color:#116c87; }
.cx4-notes { flex:none; background:#fff; border-top:1px solid #dcdfe6; padding:14px 22px 16px; }
.cx4-count,.cx4-other>span { background:#eeeef3; color:#636372; border-radius:5px; padding:0 6px; font-size:10px; }
.cx4-note-list { margin-top:8px; border:1px solid #e2e2eb; border-radius:8px; overflow:hidden; }
.cx4-shell .cx4-note { gap:10px; width:100%; text-align:left; padding:7px 10px; font-size:12px; }
.cx4-note+.cx4-note { border-top:1px solid #ebeaf0; }
.cx4-note b { font-size:11px; padding:1px 5px; border-radius:4px; background:#f5f5fa; }
.cx4-note small { margin-left:auto; gap:4px; color:#137d9d; font-size:11px; }
.cx4-shell .cx4-note:hover,.cx4-shell .cx4-note[aria-pressed=true] { background:#f2effb; }
.cx4-inspector { border-left:1px solid #dcdfe6; min-height:0; display:flex; flex-direction:column; background:#fbfbfd; }
.cx4-inspector-bar { padding:0 20px; color:#6246b4; }
.cx4-pack-list { padding:20px; overflow:auto; scrollbar-width:thin; }
.cx4-list-head { justify-content:space-between; }
.cx4-list-head h1 { font-size:23px; line-height:1.3; letter-spacing:-.055em; }
.cx4-list-head>span { gap:5px; color:#67508e; background:#f0ecf9; border-radius:20px; font-size:11px; padding:3px 8px; }
.cx4-shell .cx4-intro { font-size:11.5px; color:#686776; margin:6px 0 15px; }
.cx4-pack { --cx4-accent:#7652df; --cx4-tint:#eee8fc; position:relative; background:white; border:1px solid #dfdfe7; border-radius:11px; margin:0 0 10px; overflow:hidden; box-shadow:0 2px 5px #30234d05; }
.cx4-pack[data-pack=linked] { border-color:#d6c9f3; background:linear-gradient(115deg,#f6f2ff,white 86%); }
.cx4-pack[data-pack=blocker] { --cx4-accent:#ae4f3c; --cx4-tint:#fcf0eb; }
.cx4-pack[data-pack=a11y] { --cx4-accent:#137d9d; --cx4-tint:#e8f4f5; }
.cx4-pack:is(:hover,[data-open=true]) { border-color:var(--cx4-accent); }
.cx4-shell .cx4-pack-heading { width:100%; text-align:left; padding:14px 13px 10px; gap:10px; }
.cx4-pack-icon,.cx4-output-icon { flex:none; width:35px; height:35px; background:var(--cx4-tint,#eee8fc); color:var(--cx4-accent,#7652df); }
.cx4-pack-title { display:grid; gap:3px; }
.cx4-pack-title strong { font-size:14px; letter-spacing:-.025em; }
.cx4-pack-title small { font-size:11.5px; color:#696777; }
.cx4-chevron { color:#8a8695; margin-left:auto; }
.cx4-pack[data-open=true] .cx4-chevron { transform:rotate(180deg); }
.cx4-pairs { gap:6px; padding:0 13px 10px 58px; }
.cx4-pair { font-size:11px; gap:5px; background:white; border:1px solid #e2dced; border-radius:5px; padding:1px 6px; color:#716e80; }
.cx4-pair code { color:#116c87; }
.cx4-pair[data-muted=true] { opacity:.5; }
.cx4-pack-footer { border-top:1px solid #eae8ef; justify-content:space-between; margin:0 13px; padding:7px 0; }
.cx4-pack-footer>span { gap:4px; font-size:10.5px; color:#716e7e; }
.cx4-pack-footer b { margin-left:3px; font-weight:650; color:#514e60; }
.cx4-shell .cx4-generate { gap:7px; font-size:12px; font-weight:650; padding:6px 10px; border-radius:6px; background:#f3f0fa; color:#6246b4; }
.cx4-pack[data-pack=linked] .cx4-generate,.cx4-shell .cx4-primary { background:#7652df; color:white; }
.cx4-shell .cx4-generate:hover:enabled,.cx4-shell .cx4-action:hover:enabled { filter:brightness(.95); }
.cx4-shell .cx4-other { font-size:11px; color:#686575; gap:6px; margin:17px 0 7px; }
.cx4-pack[data-compact=true] { --cx4-tint:#f1f0f5; --cx4-accent:#696576; }
.cx4-pack[data-compact=true][data-open=false] { display:flex; align-items:center; }
.cx4-pack[data-compact=true][data-open=false] .cx4-pack-heading { padding:8px 10px; gap:8px; flex:1; min-width:0; }
.cx4-pack[data-compact=true] .cx4-pack-title strong { font-size:12px; }
.cx4-pack[data-compact=true][data-open=false] .cx4-pack-footer { border:0; margin:0 8px 0 0; }
.cx4-pack[data-compact=true][data-open=false] .cx4-pack-footer>span { display:none; }
.cx4-details:not([hidden]) { display:grid; gap:6px; margin:0 13px 9px; }
.cx4-choice-group { background:#f7f7fa; border-radius:6px; padding:3px 6px; }
.cx4-choice { display:flex; align-items:baseline; gap:6px; padding:4px 0; font-size:11px; line-height:1.5; cursor:pointer; overflow-wrap:anywhere; }
.cx4-choice input { align-self:flex-start; margin:2px 0 0; accent-color:#7652df; flex:none; }
.cx4-item-id { font-size:10px; color:#116c87; font-weight:650; }
.cx4-dialog { width:min(650px,calc(100vw - 32px)); max-height:90vh; padding:0; border:1px solid #ddd8e9; border-radius:14px; background:white; color:#292934; box-shadow:0 20px 80px #21183738; }
.cx4-dialog[open] { display:flex; flex-direction:column; }
.cx4-dialog::backdrop { background:#24213259; }
.cx4-dialog-head { padding:17px 20px; gap:10px; }
.cx4-dialog-head h2 { font-size:17px; }
.cx4-dialog-head small { font-size:11px; color:#716b7f; }
.cx4-close { margin-left:auto; display:grid; place-items:center; width:30px; height:30px; }
.cx4-prompt { display:block; width:calc(100% - 40px); margin:0 20px; padding:15px; min-height:0; height:min(380px,50vh); resize:none; border:1px solid #e1dde9; border-radius:8px; background:#faf9fd; color:#3c3948; font:12px/1.75 ui-monospace,monospace; }
.cx4-dialog-foot { padding:14px 20px; justify-content:flex-end; gap:8px; }
.cx4-dialog-foot>span { margin-right:auto; font-size:11px; color:#116c87; }
.cx4-shell .cx4-action { flex:none; gap:6px; padding:7px 11px; border:1px solid #dedbe7; border-radius:7px; font-size:12px; }
.cx4-shell .cx4-primary { border-color:#7652df; }
@media(max-width:720px) {
  .cx4-workspace { display:block; overflow:auto; }
  .cx4-stage { flex:none; height:min(68vw,420px); min-height:230px; }
  .cx4-inspector { border-left:0; border-top:1px solid #ddd; }
  .cx4-pack-list { overflow:visible; }
  .cx4-topbar { padding:0 12px; gap:6px; }
  .cx4-crumb,.cx4-topbar>.cx4-divider,.cx4-topbar>svg { display:none; }
  .cx4-note { flex-wrap:wrap; }
}
`;
