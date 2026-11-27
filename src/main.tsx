import { createRoot } from "react-dom/client";
import { ShortcutStyle, type KeyStyle } from "./AnnotationKeys";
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

  // Sample / demo iframe routes are dynamically imported so embedded iframes never load the full Scope app.
  const replay = rectangleOptions.find((o) => o.id === params.get("replay"));
  if (replay) {
    root.render(<RectangleReplay option={replay} />);
    return;
  }
  if (params.has("key-sample")) {
    const { keyOptions, ShortcutSample } = await import("./ShortcutSamples");
    const sample = keyOptions.find((o) => o.id === params.get("key-sample"));
    if (sample) {
      root.render(<ShortcutSample mode={sample.id} />);
      return;
    }
  }
  if (params.has("gallery-delete-sample")) {
    const { galleryDeleteOptions, GalleryDeleteSample } = await import("./GalleryDeleteSamples");
    const deleteSample = galleryDeleteOptions.find(
      (o) => o.id === params.get("gallery-delete-sample"),
    );
    if (deleteSample) {
      root.render(<GalleryDeleteSample mode={deleteSample.id} />);
      return;
    }
  }
  if (params.has("gallery-kanban-sample")) {
    const { galleryKanbanOptions, GalleryKanbanSample } = await import("./GalleryKanbanSamples");
    const kanbanSample = galleryKanbanOptions.find(
      (o) => o.id === params.get("gallery-kanban-sample"),
    );
    if (kanbanSample) {
      root.render(<GalleryKanbanSample mode={kanbanSample.id} />);
      return;
    }
  }
  if (params.has("responsive-ui-sample")) {
    const { responsiveUiOptions, ResponsiveUiSample } = await import("./ResponsiveUiSamples");
    const responsiveSample = responsiveUiOptions.find(
      (o) => o.id === params.get("responsive-ui-sample"),
    );
    if (responsiveSample) {
      root.render(<ResponsiveUiSample mode={responsiveSample.id} />);
      return;
    }
  }
  if (params.has("canvas-toolbar-sample")) {
    const { canvasToolbarOptions, CanvasToolbarSample } = await import("./CanvasToolbarSamples");
    const toolbarSample = canvasToolbarOptions.find(
      (o) => o.id === params.get("canvas-toolbar-sample"),
    );
    if (toolbarSample) {
      root.render(<CanvasToolbarSample mode={toolbarSample.id} />);
      return;
    }
  }
  if (params.has("wireframe-page")) {
    const { wireframeDemoRoutes, WireframeDemoPage } = await import("./WireframeDemoPages");
    const wireframePage = wireframeDemoRoutes.find((r) => r.id === params.get("wireframe-page"));
    if (wireframePage) {
      document.title = wireframePage.name + " — Wireframe Demo";
      root.render(<WireframeDemoPage page={wireframePage.id} />);
      return;
    }
  }

  const ancestors = scopeAncestors(),
    depth = ancestors.length;
  const review = params.get("review");
  const configParam = params.get("config")?.trim() ?? "";
  const artifactParam = params.get("artifact")?.trim() ?? "";
  const id =
    params.get("workspace") ??
    review ??
    (configParam
      ? "config-" +
        (configParam
          .split("/")
          .filter((part) => part && part !== "scope.config.json")
          .pop() ?? "custom")
      : artifactParam
        ? "artifact-" + artifactParam
        : "home");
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

  let configUrl = "/scope.config.json";
  let externalConfig = false;
  if (configParam) {
    const resolved = new URL(configParam, location.href);
    if (resolved.origin !== location.origin || !resolved.pathname.endsWith(".json")) {
      throw new Error("config には同一オリジンの JSON パスを指定してください。");
    }
    configUrl = resolved.pathname + resolved.search;
    externalConfig = true;
  }

  const res = await fetch(configUrl, { cache: "no-cache" });
  const missing =
    !externalConfig &&
    (res.status === 404 || (res.ok && res.headers.get("content-type")?.includes("text/html")));
  if (!res.ok && !missing) throw new Error(`${configUrl} を読み込めませんでした。`);
  const config = parseConfig(missing ? {} : await res.json());

  if (externalConfig) {
    const { App } = await import("./App");
    document.title = config.project + " — Scope";
    const requestedView = params.get("view");
    const initialView =
      requestedView === "single" || requestedView === "canvas"
        ? requestedView
        : requestedView === "grid"
          ? "canvas"
          : undefined;
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App config={config} selfReview={false} defaultView={initialView} />
      </ShortcutStyle.Provider>,
    );
    return;
  }

  if (params.has("workspaces")) {
    const { WorkspaceGallery } = await import("./WorkspaceGallery");
    document.title = "ワークスペース — Scope";
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }

  const { App } = await import("./App");

  if (review === "gallery-delete") {
    const { galleryDeleteOptions } = await import("./GalleryDeleteSamples");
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
    const { galleryKanbanOptions } = await import("./GalleryKanbanSamples");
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
    const { responsiveUiOptions } = await import("./ResponsiveUiSamples");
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
  if (review === "canvas-toolbar") {
    const { canvasToolbarOptions } = await import("./CanvasToolbarSamples");
    document.title = "キャンバス上部の操作バー（4案比較） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "キャンバス操作バーの洗練（4案）",
            viewport: { width: 1180, height: 740 },
            variants: canvasToolbarOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?canvas-toolbar-sample=" + o.id,
            })),
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "wireframe") {
    const { wireframeDemoRoutes } = await import("./WireframeDemoPages");
    document.title = "ワイヤーフレームデモ（/home · /work · /work/detail · /settings） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "アプリ画面フロー（ワイヤーフレームデモ）",
            viewport: { width: 1280, height: 800 },
            variants: wireframeDemoRoutes.map((r) => ({
              id: r.id,
              name: r.name,
              url: r.url,
            })),
          }}
          defaultView="canvas"
          flowLayout={true}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "scope-wire") {
    document.title = "Scope in Scope（ワイヤーフレーム） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "Scope in Scope（ワイヤーフレーム）",
            viewport: { width: 1280, height: 800 },
            variants: [
              { id: "workspaces", name: "ワークスペース一覧", url: "/?workspaces" },
              { id: "new", name: "新規作成", url: "/?workspaces&new=1" },
              { id: "feedback", name: "全フィードバック", url: "/?workspaces&feedback=1" },
              { id: "trash", name: "ゴミ箱", url: "/?workspaces&trash=1" },
              { id: "board", name: "比較ボード (Tally)", url: "/" },
            ],
          }}
          defaultView="canvas"
          initialPositions={{
            workspaces: { x: 1104, y: 0 },
            board: { x: 0, y: 614 },
            feedback: { x: 736, y: 614 },
            new: { x: 1472, y: 614 },
            trash: { x: 2208, y: 614 },
          }}
          selfReview={true}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "prompt-export-spec") {
    document.title = "プロンプト出力の仕様 — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "プロンプト出力の仕様",
            viewport: { width: 1280, height: 900 },
            variants: [
              {
                id: "prompt-export-spec",
                name: "プロンプト出力の仕様",
                url: "/artifacts/prompt-export-spec/",
              },
            ],
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (artifactParam && /^[a-z0-9][a-z0-9_-]*$/i.test(artifactParam)) {
    const title = params.get("title")?.trim() || artifactParam;
    document.title = title + " — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: title,
            viewport: { width: 1280, height: 900 },
            variants: [
              { id: artifactParam, name: title, url: "/artifacts/" + artifactParam + "/" },
            ],
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }

  const { catalog } = await import("./workspaces");
  const workspace = catalog(config).find((w) => w.id === id);
  if (!workspace) {
    const { WorkspaceGallery } = await import("./WorkspaceGallery");
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }
  document.title = workspace.name + " — Scope";
  const keyParam = params.get("keys");
  const keyMode: KeyStyle | null =
    keyParam === "footer" || keyParam === "captions" || keyParam === "guide" || keyParam === "hover"
      ? keyParam
      : null;
  const trial = rectangleOptions.find((o) => o.id === params.get("rect"));
  const requestedView = params.get("view");
  const initialView =
    requestedView === "single" || requestedView === "canvas"
      ? requestedView
      : requestedView === "grid"
        ? "canvas"
        : workspace.defaultView;
  root.render(
    <ShortcutStyle.Provider value={keyMode}>
      <App
        keyTrial={keyMode ?? undefined}
        config={workspace.config}
        selfReview={!!workspace.selfReview}
        customId={workspace.custom ? workspace.id : undefined}
        defaultView={initialView}
        flowLayout={workspace.flowLayout}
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
