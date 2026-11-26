import { createRoot } from "react-dom/client";
import { ShortcutStyle } from "./AnnotationKeys";
import { WorkspaceGallery } from "./WorkspaceGallery";
import { catalog } from "./workspaces";
import { keyOptions, ShortcutSample } from "./ShortcutSamples";
import { galleryDeleteOptions, GalleryDeleteSample } from "./GalleryDeleteSamples";
import { galleryKanbanOptions, GalleryKanbanSample } from "./GalleryKanbanSamples";
import { responsiveUiOptions, ResponsiveUiSample } from "./ResponsiveUiSamples";
import { App } from "./App";
import { parseConfig } from "./model";
import { rectangleOptions, RectangleReplay } from "./RectangleEditor";
import "./style.css";
const root = createRoot(document.getElementById("root")!);
function scopeAncestors() {
  let ancestor: Window = window;
  const scopes: string[] = [];
  while (ancestor !== ancestor.parent) {
    ancestor = ancestor.parent;
    try {
      if (ancestor.document.documentElement.hasAttribute("data-scope-app"))
        scopes.push(ancestor.document.documentElement.dataset.workspaceId ?? "");
    } catch {
      // A frame hosted on another origin does not expose its document.
    }
    if (scopes.length >= 3) break;
  }
  return scopes;
}

async function openBoard() {
  const params = new URLSearchParams(location.search);
  const replay = rectangleOptions.find((o) => o.id === params.get("replay"));
  if (replay) {
    root.render(<RectangleReplay option={replay} />);
    return;
  }
  const sample = keyOptions.find((o) => o.id === params.get("key-sample"));
  if (sample) {
    root.render(<ShortcutSample mode={sample.id} />);
    return;
  }
  const deleteSample = galleryDeleteOptions.find(
    (o) => o.id === params.get("gallery-delete-sample"),
  );
  if (deleteSample) {
    root.render(<GalleryDeleteSample mode={deleteSample.id} />);
    return;
  }
  const kanbanSample = galleryKanbanOptions.find(
    (o) => o.id === params.get("gallery-kanban-sample"),
  );
  if (kanbanSample) {
    root.render(<GalleryKanbanSample mode={kanbanSample.id} />);
    return;
  }
  const responsiveSample = responsiveUiOptions.find(
    (o) => o.id === params.get("responsive-ui-sample"),
  );
  if (responsiveSample) {
    root.render(<ResponsiveUiSample mode={responsiveSample.id} />);
    return;
  }
  const ancestors = scopeAncestors(),
    depth = ancestors.length;
  const review = params.get("review");
  const id = params.get("workspace") ?? review ?? "home";
  const pageId = params.has("workspaces") ? "workspaces" : id;
  document.documentElement.dataset.workspaceId = pageId;
  if (depth >= 3 || (depth >= 2 && pageId !== "workspaces" && ancestors.includes(pageId))) {
    root.render(
      <main className="startup-error">
        <h1>Scope</h1>
        <p>この候補は外側の Scope です。ここでプレビューの入れ子を終了します。</p>
      </main>,
    );
    return;
  }
  const res = await fetch("/scope.config.json", { cache: "no-cache" });
  const missing =
    res.status === 404 || (res.ok && res.headers.get("content-type")?.includes("text/html"));
  if (!res.ok && !missing) throw new Error("scope.config.json を読み込めませんでした。");
  const config = parseConfig(missing ? {} : await res.json());
  if (params.has("workspaces")) {
    document.title = "ワークスペース — Scope";
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }
  if (review === "gallery-delete") {
    document.title = "ワークスペースの削除 UI — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "ワークスペースの削除 UI（4案）",
            viewport: { width: 1080, height: 760 },
            variants: galleryDeleteOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?gallery-delete-sample=" + o.id,
            })),
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "gallery-kanban") {
    document.title = "ワークスペースのカンバン（4案） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "ワークスペースのカンバン（4案）",
            viewport: { width: 1200, height: 760 },
            variants: galleryKanbanOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?gallery-kanban-sample=" + o.id,
            })),
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "responsive-ui") {
    document.title = "レスポンシブ UI（A/B 比較） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "レスポンシブ UI（案A / 案B）",
            viewport: { width: 1180, height: 760 },
            variants: responsiveUiOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?responsive-ui-sample=" + o.id,
            })),
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  const workspace = catalog(config).find((w) => w.id === id);
  if (!workspace) {
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }
  document.title = workspace.name + " — Scope";
  const keys = keyOptions.find((o) => o.id === params.get("keys"));
  const trial = rectangleOptions.find((o) => o.id === params.get("rect"));
  root.render(
    <ShortcutStyle.Provider value={keys?.id ?? null}>
      <App
        keyTrial={keys?.id}
        config={workspace.config}
        selfReview={!!workspace.selfReview}
        customId={workspace.custom ? workspace.id : undefined}
        rectangleMode={trial?.id}
        trial={!!trial}
      />
    </ShortcutStyle.Provider>,
  );
}
openBoard().catch((error: Error) =>
  root.render(
    <main className="startup-error">
      <h1>Scope</h1>
      <p role="alert">{error.message}</p>
      <p>public/scope.config.json の設定を確認してください。</p>
    </main>,
  ),
);
