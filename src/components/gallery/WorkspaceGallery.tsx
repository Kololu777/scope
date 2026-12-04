import { useEffect, useState } from "react";
import {
  AppWindow,
  Check,
  Columns3,
  Grid2X2,
  Hash,
  Layers2,
  List,
  ListChecks,
  MessageSquare,
  Pencil,
  Plus,
  SquareCheckBig,
  Trash2,
} from "lucide-react";
import { GenreIconEditor, GenreTile } from "./GenreIconEditor";
import { GenreForm } from "./GenreForm";
import { GalleryTrashView } from "./GalleryTrashView";
import { GlobalFeedbackKanban } from "./GlobalFeedbackKanban";
import { persistMovedBoardNote } from "./kanbanPersist";
import { NewWorkspace } from "./NewWorkspaceForm";
import { WorkspaceKanbanView } from "./WorkspaceKanbanView";
import {
  classifyWorkspace,
  galleryUrl,
  genreInfo,
  manualBucketKey,
  readManualBucket,
  removedInfo,
  reviewedAt,
  reviewedKey,
  timeFormat,
  timeOf,
  trashKey,
  type GalleryLayout,
  type KanbanBucket,
  type WorkspaceGalleryEntry,
} from "./galleryState";
import { localGenreIcon, parseGenreIcon } from "../../lib/genre-icons";
import {
  applyAgentUpdates,
  subscribeAgentEvents,
  type AgentStatusUpdate,
  type ConnectedAgent,
} from "../../lib/agentBridge";
import {
  artifactWorkspaces,
  catalog,
  readWorkspaces,
  storageKeyFor,
  updateWorkspaces,
  type LocalArtifactSummary,
  type Workspace,
} from "../../lib/workspaces";
import { loadBoard, type Config } from "../../lib/model";
import { flowPositions } from "../../lib/routes";

export function WorkspaceGallery({
  config,
  reuseParent,
}: {
  config: Config;
  reuseParent: boolean;
}) {
  const [iconGenre, setIconGenre] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ workspace: Workspace; gen: string }[]>([]),
    [trashError, setTrashError] = useState("");
  const [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  const [local, setLocal] = useState(readWorkspaces),
    [artifacts, setArtifacts] = useState<LocalArtifactSummary[]>([]),
    [editing, setEditing] = useState<string | null>(null);
  const [agents, setAgents] = useState<ConnectedAgent[]>([]),
    [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]),
    [ackTick, setAckTick] = useState(0);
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
  const allArtifacts = artifactWorkspaces(config, artifacts, baseCatalog, true);
  const allEntries: WorkspaceGalleryEntry[] = [...baseCatalog, ...allArtifacts]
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
      const activityTime = Math.max(
        timeOf(w.createdAt),
        timeOf(w.updatedAt),
        timeOf(board.updatedAt),
        board.marks.reduce((latest, m) => Math.max(latest, timeOf(m.resolution?.at)), 0),
        liveUpdates.reduce((latest, u) => Math.max(latest, timeOf(u.at)), 0),
      );
      const time = Math.max(activityTime, timeOf(category.updatedAt));
      const agent = agents.find((a) => a.boundBoardKey === boardKey);
      const bucket = classifyWorkspace(
        board,
        agent,
        activityTime,
        reviewedAt(w.id),
        readManualBucket(w.id),
      );
      const trashMeta = removedInfo(w.id);
      return {
        w,
        board,
        boardKey,
        genre: category.name,
        time,
        removed: trashMeta?.at ?? 0,
        removedGen: trashMeta?.gen ?? "",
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
  const activeBaseSingleUrls = new Set(
    allEntries
      .filter(
        (e) => !e.removed && !e.w.id.startsWith("artifact:") && e.w.config.variants.length === 1,
      )
      .map((e) => new URL(e.w.config.variants[0].url, location.href).href),
  );
  const entries = allEntries.filter((e) => {
    if (e.removed) return false;
    if (e.w.id.startsWith("artifact:") && e.w.config.variants.length === 1) {
      const singleUrl = new URL(e.w.config.variants[0].url, location.href).href;
      if (activeBaseSingleUrls.has(singleUrl)) return false;
    }
    return true;
  });
  const trashed = allEntries.filter((e) => e.removed).sort((a, b) => b.removed - a.removed);
  function moveManyToTrash(
    workspaces: Workspace[],
    remove: boolean,
    expectedGens?: Map<string, string>,
  ): boolean {
    if (!workspaces.length) return true;
    const snapshots = workspaces.map((w) => ({
      w,
      key: trashKey(w.id),
      prev: localStorage.getItem(trashKey(w.id)),
    }));
    const created: { workspace: Workspace; gen: string }[] = [];
    const written: { key: string; prev: string | null }[] = [];
    try {
      const now = Date.now();
      for (const item of snapshots) {
        if (remove) {
          const gen = crypto.randomUUID();
          localStorage.setItem(item.key, JSON.stringify({ at: now, gen }));
          written.push({ key: item.key, prev: item.prev });
          created.push({ workspace: item.w, gen });
        } else {
          const expectedGen = expectedGens?.get(item.w.id);
          if (expectedGen && removedInfo(item.w.id)?.gen !== expectedGen) continue;
          localStorage.removeItem(item.key);
          written.push({ key: item.key, prev: item.prev });
        }
      }
      setTrashError("");
      setRemoved(remove ? created : []);
      setLocal(readWorkspaces());
      return true;
    } catch {
      for (const entry of written.reverse()) {
        try {
          if (entry.prev === null) localStorage.removeItem(entry.key);
          else localStorage.setItem(entry.key, entry.prev);
        } catch {
          /* Best-effort rollback on quota failure. */
        }
      }
      setTrashError("ゴミ箱の変更を保存できませんでした。");
      return false;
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
  const removedStillTrashed = removed.filter((item) =>
    trashed.some((e) => e.w.id === item.workspace.id && e.removedGen === item.gen),
  );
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
    if (moveManyToTrash(selectedWorkspaces, true)) exitSelect();
  }
  return (
    <div
      className="workspace-gallery"
      data-scope-component="WorkspaceGallery"
      data-scope-source="src/WorkspaceGallery.tsx"
    >
      <header className="topbar">
        <div className="brand" title="Scope">
          <img src="/scope.svg" alt="Scope" />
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
      {trashError && !globalFeedback && <p role="alert">{trashError}</p>}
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
                snapshot: r.snapshot,
                colorScheme: r.colorScheme,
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
          saveError={trashError}
          onMoveNote={(boardKey, board, markId, nextStatus) => {
            try {
              setTrashError("");
              if (
                persistMovedBoardNote(boardKey, board, markId, nextStatus, (ok, err) => {
                  if (ok) {
                    setTrashError("");
                    setAckTick((n) => n + 1);
                  } else {
                    setTrashError(
                      `フィードバックの状態をサーバーへ保存できませんでした（${err || "通信エラー"}）。`,
                    );
                  }
                })
              ) {
                setAckTick((n) => n + 1);
              }
            } catch {
              setTrashError("フィードバックの状態を保存できませんでした。");
            }
          }}
        />
      ) : trash ? (
        <GalleryTrashView
          trashed={trashed}
          backHref={back}
          onRestore={(w) => moveManyToTrash([w], false)}
        />
      ) : (
        <main
          className={
            (layout === "kanban" ? "gallery-kanban-main " : "") +
            (selecting ? "gallery-selecting-main" : "")
          }
        >
          <div className="gallery-head">
            <div>
              <h1 id="workspace-heading">ワークスペース</h1>
              <span className="counter">
                {genre ? `${visible.length} / ${entries.length}` : entries.length}
              </span>
            </div>
          </div>
          {removedStillTrashed.length > 0 && (
            <div className="gallery-notice" role="status">
              <span>
                {removedStillTrashed.length === 1
                  ? `${removedStillTrashed[0].workspace.name} をゴミ箱に移しました。`
                  : `${removedStillTrashed.length} 件のワークスペースをゴミ箱に移しました。`}
              </span>
              <button
                className="link"
                onClick={() =>
                  moveManyToTrash(
                    removedStillTrashed.map((item) => item.workspace),
                    false,
                    new Map(removedStillTrashed.map((item) => [item.workspace.id, item.gen])),
                  )
                }
              >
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
            <h2 id="workspace-feed-heading">{genre ? genre + " の新着" : "新着"}</h2>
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
            <WorkspaceKanbanView
              entries={visible}
              layout={layout}
              selecting={selecting}
              selectedIds={selectedIds}
              reuseParent={reuseParent}
              onToggleSelect={toggleSelect}
              onMoveBucket={moveWorkspaceBucket}
              onMarkReviewed={markReviewed}
              onEditGenre={setEditing}
            />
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
                    {selecting ? (
                      <div
                        className="entry-byline"
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        onClick={() => toggleSelect(w.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleSelect(w.id);
                          }
                        }}
                      >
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
                        {time > 0 && (
                          <time dateTime={new Date(time).toISOString()}>
                            {timeFormat.format(time)}
                          </time>
                        )}
                        <span
                          className={"gd-check" + (isSelected ? " checked" : "")}
                          aria-hidden="true"
                        >
                          {isSelected && <Check size={13} />}
                        </span>
                      </div>
                    ) : (
                      <header className="entry-byline">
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
                        {time > 0 && (
                          <time dateTime={new Date(time).toISOString()}>
                            {timeFormat.format(time)}
                          </time>
                        )}
                        <button
                          className="icon tiny"
                          aria-label={w.name + " のジャンルを変更"}
                          title="ジャンルを変更"
                          onClick={() => setEditing(w.id)}
                        >
                          <Pencil size={14} />
                        </button>
                      </header>
                    )}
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
