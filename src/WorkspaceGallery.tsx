import { useEffect, useState } from "react";
import {
  AppWindow,
  ArrowLeft,
  Check,
  CheckCircle2,
  Columns3,
  Grid2X2,
  Hash,
  ImagePlus,
  Layers2,
  List,
  ListChecks,
  MessageSquare,
  Pencil,
  Plus,
  SquareCheckBig,
  Trash2,
} from "lucide-react";
import { Dialog } from "./Dialog";
import { GenreIconEditor, GenreTile } from "./GenreIconEditor";
import { GlobalFeedbackKanban, persistMovedBoardNote } from "./GlobalFeedbackKanban";
import { localGenreIcon, parseGenreIcon } from "./genre-icons";
import {
  applyAgentUpdates,
  subscribeAgentEvents,
  type AgentStatusUpdate,
  type ConnectedAgent,
} from "./agentBridge";
import {
  artifactWorkspaces,
  catalog,
  normalizeGenre,
  readWorkspaces,
  storageKeyFor,
  thumbnail,
  unclassified,
  updateWorkspaces,
  type LocalArtifactSummary,
  type LocalWorkspace,
  type Workspace,
} from "./workspaces";
import { loadBoard, statusOf, validUrl, type Board, type Config } from "./model";
import { flowPositions, mergeWorkspaceRoutes } from "./routes";

type GalleryLayout = "grid" | "timeline" | "kanban";

function galleryUrl(genre: string | null, layout: GalleryLayout, create = false) {
  const params = new URLSearchParams();
  if (genre) params.set("genre", genre);
  if (layout !== "grid") params.set("layout", layout);
  if (create) params.set("new", "1");
  return "/?workspaces" + (params.size ? "&" + params.toString() : "");
}
const genreKey = (id: string) => "scope.workspace.genre.v1." + id;
const trashKey = (id: string) => "scope.workspace.trash.v1." + id;
const reviewedKey = (id: string) => "scope.workspace.reviewed.v1." + id;
const manualBucketKey = (id: string) => "scope.workspace.kanban.v1." + id;
function removedAt(id: string) {
  try {
    return Number(localStorage.getItem(trashKey(id))) || 0;
  } catch {
    return 0;
  }
}
function reviewedAt(id: string) {
  try {
    return Number(localStorage.getItem(reviewedKey(id))) || 0;
  } catch {
    return 0;
  }
}

type KanbanBucket =
  | { column: "agent" }
  | { column: "review"; reviewKind: "compare" | "check" }
  | { column: "idle" };

type StoredManualBucket = {
  bucket: KanbanBucket;
  at: number;
};

function readManualBucket(id: string): StoredManualBucket | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(manualBucketKey(id)) ?? "null");
    if (!parsed || typeof parsed !== "object" || typeof parsed.at !== "number") return null;
    const b = parsed.bucket;
    if (b?.column === "agent" || b?.column === "idle") return { bucket: b, at: parsed.at };
    if (b?.column === "review" && (b.reviewKind === "compare" || b.reviewKind === "check"))
      return { bucket: b, at: parsed.at };
  } catch {
    /* Ignore invalid storage entries. */
  }
  return null;
}

function classifyWorkspace(
  board: Board,
  agent: ConnectedAgent | undefined,
  latestTime: number,
  acknowledgedAt: number,
  manual: StoredManualBucket | null,
): KanbanBucket {
  let todo = 0,
    sent = 0,
    doing = 0,
    done = 0,
    latestDone = 0;
  for (const m of board.marks) {
    const s = statusOf(m);
    if (s === "todo") todo++;
    else if (s === "sent") sent++;
    else if (s === "doing") doing++;
    else {
      done++;
      latestDone = Math.max(latestDone, timeOf(m.resolution?.at));
    }
  }
  const freshActivity = Math.max(latestTime, latestDone);
  if (manual && !agent?.busy && freshActivity <= manual.at) return manual.bucket;
  if (agent?.busy || doing > 0 || sent > 0) return { column: "agent" };
  const multiUnchosen = board.variants.length > 1 && !board.preferred;
  const needsAck = acknowledgedAt === 0 || freshActivity > acknowledgedAt;
  if (multiUnchosen && (todo > 0 || needsAck)) return { column: "review", reviewKind: "compare" };
  if (todo > 0 || (done > 0 && needsAck)) return { column: "review", reviewKind: "check" };
  return { column: "idle" };
}
function genreInfo(w: Workspace): { name: string; updatedAt?: string } {
  try {
    const stored = JSON.parse(localStorage.getItem(genreKey(w.id)) ?? "null");
    if (typeof stored?.name === "string")
      return { name: normalizeGenre(stored.name), updatedAt: stored.updatedAt };
  } catch {
    /* Use the workspace default when storage is unavailable. */
  }
  return { name: w.genre };
}
function genreOptions(genres: string[]) {
  return (
    <datalist id="workspace-genres">
      {genres.map((g) => (
        <option key={g} value={g} />
      ))}
    </datalist>
  );
}
function NewWorkspace({
  genres,
  genre,
  onClose,
  onSave,
}: {
  genres: string[];
  genre: string | null;
  onClose: string;
  onSave: (w: LocalWorkspace) => Promise<void>;
}) {
  const initialParams = new URLSearchParams(location.search);
  const [name, setName] = useState(initialParams.get("name") ?? ""),
    [url, setUrl] = useState(initialParams.get("url") ?? ""),
    [routesText, setRoutesText] = useState(""),
    [description, setDescription] = useState(initialParams.get("description") ?? ""),
    [category, setCategory] = useState(genre ?? ""),
    [file, setFile] = useState<File | null>(null),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const parsedRoutes = mergeWorkspaceRoutes(url, routesText);
  return (
    <main className="workspace-create">
      <a className="gallery-back" href={onClose}>
        <ArrowLeft size={15} />
        ワークスペース
      </a>
      <h1>新規ワークスペース</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (pending) return;
          if (!name.trim() || !url.trim() || !validUrl(url.trim())) {
            setError("名前とプレビュー URL を入力してください。");
            return;
          }
          if (routesText.trim() && parsedRoutes.invalid.length) {
            setError("無効なルートがあります: " + parsedRoutes.invalid[0]);
            return;
          }
          setPending(true);
          try {
            const routes = parsedRoutes.items.length ? parsedRoutes.items : undefined;
            await onSave({
              id: crypto.randomUUID(),
              name: name.trim(),
              description: description.trim(),
              url: routes ? routes[0].url : url.trim(),
              routes,
              defaultView: routes && routes.length > 1 ? "canvas" : undefined,
              genre: normalizeGenre(category),
              createdAt: new Date().toISOString(),
              cover: file ? await thumbnail(file) : undefined,
            });
          } catch {
            setError("保存できませんでした。画像やブラウザの空き容量を確認してください。");
            setPending(false);
          }
        }}
      >
        <label>
          名前
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          プレビュー URL
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://localhost:3000/"
          />
        </label>
        <label>
          複数ルート（任意 · 無限キャンバスに一括配置）
          <textarea
            rows={4}
            value={routesText}
            onChange={(e) => setRoutesText(e.target.value)}
            placeholder={"/home\n/work\n/settings"}
          />
        </label>
        <p className="help">
          1 行に 1 パス（または「画面名 | /path」）を書くと、プレビュー URL
          を基準に全画面が無限キャンバスに横並びで開きます。
        </p>
        {parsedRoutes.items.length > 0 && (
          <div className="bulk-route-preview" aria-label="展開されるルート">
            <span>{parsedRoutes.items.length} 画面を無限キャンバスに横並び配置:</span>
            <div className="bulk-route-pills">
              {parsedRoutes.items.map((r) => (
                <code className="bulk-route-pill" key={r.url}>
                  {r.name}
                </code>
              ))}
            </div>
          </div>
        )}
        <label>
          ジャンル
          <input
            list="workspace-genres"
            placeholder={unclassified}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </label>
        {genreOptions(genres)}
        <label>
          概要（任意）
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          <span className="with-icon">
            <ImagePlus size={15} />
            サムネイル（任意）
          </span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <a href={onClose} className="btn">
            キャンセル
          </a>
          <button disabled={pending} className="btn primary">
            作成
          </button>
        </div>
      </form>
    </main>
  );
}

function GenreForm({
  workspace,
  genres,
  current,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  genres: string[];
  current: string;
  onClose: () => void;
  onSave: () => void;
}) {
  const [name, setName] = useState(current),
    [error, setError] = useState("");
  return (
    <Dialog title="ジャンルを変更" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            localStorage.setItem(
              genreKey(workspace.id),
              JSON.stringify({ name: normalizeGenre(name), updatedAt: new Date().toISOString() }),
            );
            onSave();
          } catch {
            setError("ジャンルを保存できませんでした。");
          }
        }}
      >
        <label>
          {workspace.name} のジャンル
          <input
            list="workspace-genres"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {genreOptions(genres)}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn primary">保存</button>
        </div>
      </form>
    </Dialog>
  );
}
const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
function timeOf(date?: string) {
  return date ? Date.parse(date) || 0 : 0;
}

export function WorkspaceGallery({
  config,
  reuseParent,
}: {
  config: Config;
  reuseParent: boolean;
}) {
  const [iconGenre, setIconGenre] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Workspace[]>([]),
    [trashError, setTrashError] = useState("");
  const [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  const [local, setLocal] = useState(readWorkspaces),
    [artifacts, setArtifacts] = useState<LocalArtifactSummary[]>([]),
    [editing, setEditing] = useState<string | null>(null);
  const [agents, setAgents] = useState<ConnectedAgent[]>([]),
    [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]),
    [ackTick, setAckTick] = useState(0),
    [dragWorkspaceId, setDragWorkspaceId] = useState<string | null>(null),
    [dropTarget, setDropTarget] = useState<string | null>(null);
  const params = new URLSearchParams(location.search),
    genre = params.get("genre"),
    rawLayout = params.get("layout"),
    layout: GalleryLayout =
      rawLayout === "timeline" ? "timeline" : rawLayout === "kanban" ? "kanban" : "grid",
    globalFeedback = params.get("feedback") === "1",
    trash = params.get("trash") === "1",
    creating = params.get("new") === "1";
  useEffect(() => {
    let active = true;
    const loadArtifacts = () => {
      void fetch("/api/artifacts", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { artifacts?: LocalArtifactSummary[] } | null) => {
          if (active && Array.isArray(data?.artifacts)) setArtifacts(data.artifacts);
        })
        .catch(() => {});
    };
    loadArtifacts();
    const update = () => {
      setLocal(readWorkspaces());
      loadArtifacts();
    };
    window.addEventListener("storage", update);
    window.addEventListener("pageshow", update);
    return () => {
      active = false;
      window.removeEventListener("storage", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);
  useEffect(
    () =>
      subscribeAgentEvents({
        onAgents: setAgents,
        onUpdates: (incoming) =>
          setAgentUpdates((prev) => {
            const seen = new Set(prev.map((u) => u.id));
            const added = incoming.filter((u) => u?.id && !seen.has(u.id));
            return added.length ? [...prev, ...added] : prev;
          }),
      }),
    [],
  );
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelecting(false);
        setSelected([]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);
  void ackTick;
  const baseCatalog = catalog(config, local);
  const allEntries = [...baseCatalog, ...artifactWorkspaces(config, artifacts, baseCatalog)]
    .map((w) => {
      const boardKey = storageKeyFor(w.config, !!w.selfReview, w.custom ? w.id : undefined);
      const rawBoard = loadBoard(boardKey, w.config);
      const boardMarkIds = new Set(rawBoard.marks.map((m) => m.id));
      const liveUpdates = agentUpdates.filter(
        (u) =>
          (!u.boardKey || u.boardKey === boardKey) && u.markIds.some((id) => boardMarkIds.has(id)),
      );
      const board = liveUpdates.length ? applyAgentUpdates(rawBoard, liveUpdates) : rawBoard;
      const category = genreInfo(w);
      const time = Math.max(
        timeOf(w.createdAt),
        timeOf(w.updatedAt),
        timeOf(category.updatedAt),
        timeOf(board.updatedAt),
        board.marks.reduce((latest, m) => Math.max(latest, timeOf(m.resolution?.at)), 0),
        liveUpdates.reduce((latest, u) => Math.max(latest, timeOf(u.at)), 0),
      );
      const agent = agents.find((a) => a.boundBoardKey === boardKey);
      const bucket = classifyWorkspace(
        board,
        agent,
        time,
        reviewedAt(w.id),
        readManualBucket(w.id),
      );
      return {
        w,
        board,
        boardKey,
        genre: category.name,
        time,
        removed: removedAt(w.id),
        agent,
        bucket,
      };
    })
    .reverse()
    .sort((a, b) => b.time - a.time);
  function moveWorkspaceBucket(id: string, bucket: KanbanBucket) {
    try {
      const now = Date.now();
      localStorage.setItem(manualBucketKey(id), JSON.stringify({ bucket, at: now }));
      if (bucket.column === "idle") localStorage.setItem(reviewedKey(id), String(now));
      setAckTick((n) => n + 1);
    } catch {
      /* Ignore storage quota issues. */
    }
  }
  function markReviewed(id: string) {
    moveWorkspaceBucket(id, { column: "idle" });
  }
  const entries = allEntries.filter((e) => !e.removed),
    trashed = allEntries.filter((e) => e.removed).sort((a, b) => b.removed - a.removed);
  function moveManyToTrash(workspaces: Workspace[], remove: boolean) {
    if (!workspaces.length) return;
    try {
      const now = String(Date.now());
      for (const w of workspaces) {
        if (remove) localStorage.setItem(trashKey(w.id), now);
        else localStorage.removeItem(trashKey(w.id));
      }
      setTrashError("");
      setRemoved(remove ? workspaces : []);
      setLocal(readWorkspaces());
    } catch {
      setTrashError("ゴミ箱の変更を保存できませんでした。");
    }
  }
  const genres = [...new Set(entries.map((e) => e.genre))];
  const icons = new Map(
    genres.map((g) => {
      const local = localGenreIcon(g),
        configured = parseGenreIcon(config.genreIcons?.[g]);
      return [
        g,
        {
          local,
          configured,
          icon: local ?? configured,
          cover: entries.find((e) => e.genre === g && e.w.cover)?.w.cover,
        },
      ];
    }),
  );
  const visible = genre ? entries.filter((e) => e.genre === genre) : entries,
    edit = entries.find((e) => e.w.id === editing);
  const visibleIds = new Set(visible.map((e) => e.w.id));
  const selectedIds = selected.filter((id) => visibleIds.has(id));
  const selectedWorkspaces = visible.filter((e) => selectedIds.includes(e.w.id)).map((e) => e.w);
  const removedStillTrashed = removed.filter((w) => trashed.some((e) => e.w.id === w.id));
  const back = galleryUrl(genre, layout);
  function toggleSelect(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function toggleAllSelected() {
    if (selectedIds.length === visible.length) setSelected([]);
    else setSelected(visible.map((e) => e.w.id));
  }
  function exitSelect() {
    setSelecting(false);
    setSelected([]);
  }
  function confirmRemoveSelected() {
    if (!selectedWorkspaces.length) return;
    moveManyToTrash(selectedWorkspaces, true);
    exitSelect();
  }
  return (
    <div
      className="workspace-gallery"
      data-scope-component="WorkspaceGallery"
      data-scope-source="src/WorkspaceGallery.tsx"
    >
      <header className="topbar">
        <div className="brand">
          <img src="/scope.svg" alt="" />
          <span>Scope</span>
        </div>
        <span className="brand-divider" />
        <span className="local-state">
          <i />
          ローカル
        </span>
        {!creating && !trash && !globalFeedback && (
          <div className="gallery-header-actions">
            <a
              className="btn gallery-global-btn"
              href={back + "&feedback=1"}
              aria-label="全フィードバックのカンバン"
              title="全フィードバック"
            >
              <ListChecks size={15} />
              <span>全フィードバック</span>
            </a>
            <button
              type="button"
              className={"btn" + (selecting ? " gd-active-btn" : "")}
              disabled={!selecting && !visible.length}
              onClick={() => {
                if (selecting) exitSelect();
                else {
                  setSelecting(true);
                  setSelected([]);
                }
              }}
            >
              <SquareCheckBig size={15} />
              {selecting ? "完了" : "選択"}
            </button>
            <a
              className="btn gallery-trash-link"
              href={back + "&trash=1"}
              aria-label="ワークスペースのゴミ箱"
              title="ゴミ箱を開く"
            >
              <Trash2 size={15} />
              {trashed.length > 0 && <span>{trashed.length}</span>}
            </a>
            <a className="btn primary" href={galleryUrl(genre, layout, true)}>
              <Plus size={15} />
              新規作成
            </a>
          </div>
        )}
      </header>
      {trashError && <p role="alert">{trashError}</p>}
      {creating ? (
        <NewWorkspace
          genres={genres}
          genre={genre}
          onClose={back}
          onSave={async (w) => {
            await updateWorkspaces((items) => [...items, w]);
            if (w.routes && w.routes.length > 1) {
              const variants = w.routes.map((r, i) => ({
                id: "r" + (i + 1),
                name: r.name,
                url: r.url,
              }));
              const wsConfig: Config = { ...config, project: w.name, variants };
              const key = storageKeyFor(wsConfig, false, w.id);
              const initial = loadBoard(key, wsConfig);
              try {
                localStorage.setItem(
                  key,
                  JSON.stringify({
                    ...initial,
                    canvasPositions: flowPositions(variants, wsConfig.viewport),
                  }),
                );
              } catch {
                /* Ignore storage quota errors for initial layout. */
              }
            }
            location.replace(galleryUrl(genre ? (w.genre ?? null) : null, layout));
          }}
        />
      ) : globalFeedback ? (
        <GlobalFeedbackKanban
          entries={entries}
          backHref={back}
          reuseParent={reuseParent}
          onMoveNote={(boardKey, board, markId, nextStatus) => {
            try {
              if (persistMovedBoardNote(boardKey, board, markId, nextStatus))
                setAckTick((n) => n + 1);
            } catch {
              setTrashError("フィードバックの状態を保存できませんでした。");
            }
          }}
        />
      ) : trash ? (
        <main className="gallery-trash">
          <a className="gallery-back" href={back}>
            <ArrowLeft size={15} />
            ワークスペース
          </a>
          <div className="gallery-head">
            <div>
              <h1>ゴミ箱</h1>
              <span className="counter">{trashed.length}</span>
            </div>
          </div>
          {!trashed.length && <p className="empty-state">ゴミ箱は空です。</p>}
          {trashed.map(({ w, board }) => (
            <article key={w.id}>
              <div>
                <h2>{w.name}</h2>
                <p>
                  {board.variants.length} 候補 · {board.marks.length} 件のフィードバック
                </p>
              </div>
              <button
                className="btn"
                aria-label={w.name + " を復元"}
                onClick={() => moveManyToTrash([w], false)}
              >
                復元
              </button>
            </article>
          ))}
        </main>
      ) : (
        <main
          className={
            (layout === "kanban" ? "gallery-kanban-main " : "") +
            (selecting ? "gallery-selecting-main" : "")
          }
        >
          <div className="gallery-head">
            <div>
              <h1>ワークスペース</h1>
              <span className="counter">{entries.length}</span>
            </div>
          </div>
          {removedStillTrashed.length > 0 && (
            <div className="gallery-notice" role="status">
              <span>
                {removedStillTrashed.length === 1
                  ? `${removedStillTrashed[0].name} をゴミ箱に移しました。`
                  : `${removedStillTrashed.length} 件のワークスペースをゴミ箱に移しました。`}
              </span>
              <button className="link" onClick={() => moveManyToTrash(removedStillTrashed, false)}>
                元に戻す
              </button>
            </div>
          )}
          <nav className="genre-strip" aria-label="ジャンル">
            <a href={galleryUrl(null, layout)} aria-current={!genre ? "page" : undefined}>
              <span className="genre-avatar all">
                <Layers2 />
              </span>
              すべて
            </a>
            {genres.map((g) => {
              const tile = icons.get(g)!;
              return (
                <div className="genre-choice" key={g}>
                  <a
                    aria-label={g + " の新着"}
                    href={galleryUrl(g, layout)}
                    aria-current={g === genre ? "page" : undefined}
                  >
                    <span className="genre-avatar">
                      <GenreTile icon={tile.icon} cover={tile.cover} />
                    </span>
                    {g}
                  </a>
                  <button
                    type="button"
                    className="genre-icon-edit"
                    aria-label={g + " のアイコンを編集"}
                    title="アイコンを編集"
                    onClick={() => setIconGenre(g)}
                  >
                    <Pencil size={11} />
                  </button>
                </div>
              );
            })}
          </nav>
          <div className="feed-head">
            <h2>{genre ? genre + " の新着" : "新着"}</h2>
            <nav aria-label="ワークスペースの表示">
              <a
                href={galleryUrl(genre, "timeline")}
                aria-label="タイムライン表示"
                aria-current={layout === "timeline" ? "page" : undefined}
              >
                <List size={17} />
              </a>
              <a
                href={galleryUrl(genre, "grid")}
                aria-label="グリッド表示"
                aria-current={layout === "grid" ? "page" : undefined}
              >
                <Grid2X2 size={16} />
              </a>
              <a
                href={galleryUrl(genre, "kanban")}
                aria-label="カンバン表示"
                aria-current={layout === "kanban" ? "page" : undefined}
              >
                <Columns3 size={16} />
              </a>
            </nav>
          </div>
          {layout === "kanban" ? (
            (() => {
              const dragging = dragWorkspaceId !== null;
              const kanbanCols: {
                id: "agent" | "compare" | "check" | "idle";
                title: string;
                tone: "doing" | "compare" | "check" | "idle";
                bucket: KanbanBucket;
                match: (b: KanbanBucket) => boolean;
              }[] = [
                {
                  id: "agent",
                  title: "Agent 対応中",
                  tone: "doing",
                  bucket: { column: "agent" },
                  match: (b) => b.column === "agent",
                },
                {
                  id: "compare",
                  title: "候補選定",
                  tone: "compare",
                  bucket: { column: "review", reviewKind: "compare" },
                  match: (b) => b.column === "review" && b.reviewKind === "compare",
                },
                {
                  id: "check",
                  title: "レビュー待ち",
                  tone: "check",
                  bucket: { column: "review", reviewKind: "check" },
                  match: (b) => b.column === "review" && b.reviewKind === "check",
                },
                {
                  id: "idle",
                  title: "アーカイブ",
                  tone: "idle",
                  bucket: { column: "idle" },
                  match: (b) => b.column === "idle",
                },
              ];
              const shownCols = kanbanCols
                .map((col) => ({
                  ...col,
                  items: visible.filter((e) => col.match(e.bucket)),
                }))
                .filter((col) => dragging || col.items.length > 0);
              const colTemplate = `repeat(${Math.max(1, shownCols.length)}, minmax(0, 1fr))`;
              const handleDrop = (targetKey: string, bucket: KanbanBucket) => ({
                onDragOver: (e: React.DragEvent) => {
                  if (selecting) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (dropTarget !== targetKey) setDropTarget(targetKey);
                },
                onDragLeave: (e: React.DragEvent) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    if (dropTarget === targetKey) setDropTarget(null);
                  }
                },
                onDrop: (e: React.DragEvent) => {
                  if (selecting) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const id = e.dataTransfer.getData("text/plain") || dragWorkspaceId;
                  if (id) moveWorkspaceBucket(id, bucket);
                  setDragWorkspaceId(null);
                  setDropTarget(null);
                },
              });
              const renderKanbanCard = (entry: (typeof visible)[number]) => {
                const { w, board, genre: category, agent, bucket } = entry;
                const isSelected = selecting && selectedIds.includes(w.id);
                const isDragging = dragWorkspaceId === w.id;
                const counts = { todo: 0, active: 0, done: 0 };
                for (const m of board.marks) {
                  const s = statusOf(m);
                  if (s === "todo") counts.todo++;
                  else if (s === "sent" || s === "doing") counts.active++;
                  else counts.done++;
                }
                const canAck = !selecting && bucket.column === "review" && counts.todo === 0;
                const body = (
                  <>
                    {w.cover ? (
                      <img className="workspace-cover" src={w.cover} alt="" draggable={false} />
                    ) : (
                      <div className="cover-placeholder">
                        <AppWindow />
                        <strong>{new URL(w.config.variants[0].url, location.href).host}</strong>
                      </div>
                    )}
                    <div className="workspace-summary">
                      <div className="ws-kanban-title">
                        <h2>{w.name}</h2>
                        {bucket.column === "review" && (
                          <span className={"ws-review-badge " + bucket.reviewKind}>
                            {bucket.reviewKind === "compare"
                              ? `候補選定 · ${board.variants.length}案`
                              : "レビュー待ち"}
                          </span>
                        )}
                      </div>
                      <div className="gk-counts">
                        {counts.active > 0 && (
                          <span className="gk-pill doing">対応中 {counts.active}</span>
                        )}
                        {counts.todo > 0 && (
                          <span className="gk-pill todo">未出力 {counts.todo}</span>
                        )}
                        {counts.done > 0 && (
                          <span className="gk-pill done">完了 {counts.done}</span>
                        )}
                        {counts.active + counts.todo + counts.done === 0 && (
                          <span className="gk-pill idle">{board.variants.length} 候補</span>
                        )}
                      </div>
                      {agent && (
                        <div className="gk-agent-row">
                          <i className={"agent-dot " + (agent.busy ? "busy" : "online")} />
                          <span>
                            {agent.label || agent.name} · {agent.busy ? "対応中" : "待機中"}
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                );
                return (
                  <article
                    className={
                      "feed-entry ws-kanban-card" +
                      (!selecting ? " ws-kanban-draggable" : "") +
                      (isDragging ? " dragging" : "") +
                      (selecting ? " gallery-selectable" : "") +
                      (isSelected ? " gallery-selected" : "")
                    }
                    key={w.id}
                    data-workspace-card={w.id}
                    draggable={!selecting}
                    onDragStart={
                      selecting
                        ? undefined
                        : (e) => {
                            setDragWorkspaceId(w.id);
                            e.dataTransfer.setData("text/plain", w.id);
                            e.dataTransfer.effectAllowed = "move";
                          }
                    }
                    onDragEnd={() => {
                      setDragWorkspaceId(null);
                      setDropTarget(null);
                    }}
                  >
                    <header
                      className="entry-byline"
                      onClick={selecting ? () => toggleSelect(w.id) : undefined}
                    >
                      {selecting ? (
                        <span className="genre-link">
                          <Hash size={13} />
                          {category}
                        </span>
                      ) : (
                        <a
                          className="genre-link"
                          href={galleryUrl(category, layout)}
                          draggable={false}
                        >
                          <Hash size={13} />
                          {category}
                        </a>
                      )}
                      {selecting ? (
                        <span
                          className={"gd-check" + (isSelected ? " checked" : "")}
                          aria-hidden="true"
                        >
                          {isSelected && <Check size={13} />}
                        </span>
                      ) : (
                        <>
                          {canAck && (
                            <button
                              type="button"
                              className="ws-ack-btn"
                              aria-label={w.name + " を確認OKにする"}
                              title="確認OK（アーカイブへ移動）"
                              onClick={() => markReviewed(w.id)}
                            >
                              <CheckCircle2 size={13} />
                              確認OK
                            </button>
                          )}
                          <button
                            className="icon tiny"
                            aria-label={w.name + " のジャンルを変更"}
                            title="ジャンルを変更"
                            onClick={() => setEditing(w.id)}
                          >
                            <Pencil size={13} />
                          </button>
                        </>
                      )}
                    </header>
                    {selecting ? (
                      <button
                        type="button"
                        className="workspace-card gallery-card-select"
                        aria-pressed={isSelected}
                        aria-label={w.name + " を選択"}
                        onClick={() => toggleSelect(w.id)}
                      >
                        {body}
                      </button>
                    ) : (
                      <a
                        className="workspace-card"
                        href={w.href}
                        target={reuseParent ? "_parent" : undefined}
                        aria-label={w.name + " を開く"}
                        draggable={false}
                      >
                        {body}
                      </a>
                    )}
                  </article>
                );
              };
              return (
                <div
                  className="gallery-kanban"
                  style={{ ["--kanban-cols" as string]: colTemplate }}
                >
                  {shownCols.map((col) => (
                    <section
                      className={
                        "ws-kanban-col tone-" + col.tone + (dropTarget === col.id ? " is-over" : "")
                      }
                      data-kanban-col={col.id}
                      key={col.id}
                      {...handleDrop(col.id, col.bucket)}
                    >
                      <header className="ws-kanban-head">
                        <h3>{col.title}</h3>
                        <span className="counter">{col.items.length}</span>
                      </header>
                      <div className="ws-kanban-body">
                        {col.items.length > 0 ? (
                          col.items.map(renderKanbanCard)
                        ) : (
                          <p className="ws-kanban-empty">ここにドロップ</p>
                        )}
                      </div>
                    </section>
                  ))}
                </div>
              );
            })()
          ) : (
            <div className={layout === "grid" ? "gallery-grid" : "gallery-timeline"}>
              {visible.map(({ w, board, genre: category, time }) => {
                const isSelected = selecting && selectedIds.includes(w.id);
                const cardInner = (
                  <>
                    {w.cover ? (
                      <img className="workspace-cover" src={w.cover} alt="" />
                    ) : (
                      <div className="cover-placeholder">
                        <AppWindow />
                        <strong>{new URL(w.config.variants[0].url, location.href).host}</strong>
                      </div>
                    )}
                    <div className="workspace-summary">
                      <h2>{w.name}</h2>
                      {w.description && <p>{w.description}</p>}
                      <div>
                        <span>
                          <Layers2 size={14} />
                          {board.variants.length} 候補
                        </span>
                        <span>
                          <MessageSquare size={14} />
                          {board.marks.length} 件のフィードバック
                        </span>
                      </div>
                    </div>
                  </>
                );
                return (
                  <article
                    className={
                      "feed-entry" +
                      (selecting ? " gallery-selectable" : "") +
                      (isSelected ? " gallery-selected" : "")
                    }
                    key={w.id}
                  >
                    <header
                      className="entry-byline"
                      onClick={selecting ? () => toggleSelect(w.id) : undefined}
                    >
                      {selecting ? (
                        <span className="genre-link">
                          {icons.get(category)?.icon ? (
                            <span className="entry-genre-icon">
                              <GenreTile icon={icons.get(category)?.icon} />
                            </span>
                          ) : (
                            <Hash size={14} />
                          )}
                          {category}
                        </span>
                      ) : (
                        <a className="genre-link" href={galleryUrl(category, layout)}>
                          {icons.get(category)?.icon ? (
                            <span className="entry-genre-icon">
                              <GenreTile icon={icons.get(category)?.icon} />
                            </span>
                          ) : (
                            <Hash size={14} />
                          )}
                          {category}
                        </a>
                      )}
                      {time > 0 && (
                        <time dateTime={new Date(time).toISOString()}>
                          {timeFormat.format(time)}
                        </time>
                      )}
                      {selecting ? (
                        <span
                          className={"gd-check" + (isSelected ? " checked" : "")}
                          aria-hidden="true"
                        >
                          {isSelected && <Check size={13} />}
                        </span>
                      ) : (
                        <button
                          className="icon tiny"
                          aria-label={w.name + " のジャンルを変更"}
                          title="ジャンルを変更"
                          onClick={() => setEditing(w.id)}
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                    </header>
                    {selecting ? (
                      <button
                        type="button"
                        className="workspace-card gallery-card-select"
                        aria-pressed={isSelected}
                        aria-label={w.name + " を選択"}
                        onClick={() => toggleSelect(w.id)}
                      >
                        {cardInner}
                      </button>
                    ) : (
                      <a
                        className="workspace-card"
                        href={w.href}
                        target={reuseParent ? "_parent" : undefined}
                        aria-label={w.name + " を開く"}
                      >
                        {cardInner}
                      </a>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          {!visible.length && (
            <div className="empty-state">
              このジャンルのワークスペースはありません。
              <a href={galleryUrl(null, layout)}>すべての新着を表示</a>
            </div>
          )}
        </main>
      )}
      {selecting && !creating && !trash && !globalFeedback && (
        <div className="gallery-select-bar" role="region" aria-label="選択したワークスペースの操作">
          <span>
            <strong>{selectedIds.length}</strong> 件選択中
          </span>
          <button className="link" type="button" onClick={toggleAllSelected}>
            {selectedIds.length === visible.length ? "すべて解除" : "すべて選択"}
          </button>
          <div className="gallery-select-actions">
            <button className="btn" type="button" onClick={exitSelect}>
              キャンセル
            </button>
            <button
              className="btn gd-danger-btn"
              type="button"
              disabled={!selectedIds.length}
              onClick={confirmRemoveSelected}
            >
              <Trash2 size={14} />
              ゴミ箱に移す ({selectedIds.length})
            </button>
          </div>
        </div>
      )}
      {iconGenre && (
        <GenreIconEditor
          key={iconGenre}
          genre={iconGenre}
          local={icons.get(iconGenre)?.local}
          configured={icons.get(iconGenre)?.configured}
          cover={icons.get(iconGenre)?.cover}
          onClose={() => setIconGenre(null)}
          onSave={() => {
            setLocal(readWorkspaces());
            setIconGenre(null);
          }}
        />
      )}
      {edit && (
        <GenreForm
          workspace={edit.w}
          current={edit.genre}
          genres={genres}
          onClose={() => setEditing(null)}
          onSave={() => {
            setLocal(readWorkspaces());
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
