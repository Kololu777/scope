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
  if (params.has("annotation-move-card")) {
    const { AnnotationMoveCardPage } = await import("./AnnotationMoveCards");
    const cardId = params.get("annotation-move-card") ?? "concurrent";
    document.title = "注釈の移動レビュー — " + cardId;
    root.render(<AnnotationMoveCardPage id={cardId} />);
    return;
  }
  if (params.has("annotation-move-demo")) {
    const { AnnotationMoveDemo } = await import("./AnnotationMoveDemo");
    document.title = "注釈の移動デモ — Scope";
    root.render(<AnnotationMoveDemo />);
    return;
  }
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
  if (params.has("prompt-export-gemini")) {
    const { promptExportGeminiOptions, PromptExportGeminiSample } =
      await import("./PromptExportSamples");
    const sample = promptExportGeminiOptions.find(
      (o) => o.id === params.get("prompt-export-gemini"),
    );
    if (sample) {
      document.title = sample.name + " — Scope";
      root.render(<PromptExportGeminiSample mode={sample.id} />);
      return;
    }
  }
  if (params.has("prompt-export-codex")) {
    const { promptExportCodexOptions, PromptExportCodexSample } =
      await import("./PromptExportCodexSamples");
    const sample = promptExportCodexOptions.find((o) => o.id === params.get("prompt-export-codex"));
    if (sample) {
      document.title = sample.name + " — Scope";
      root.render(<PromptExportCodexSample mode={sample.id} />);
      return;
    }
  }
  if (params.has("prompt-export-v2-gemini")) {
    const { promptExportV2GeminiOptions, PromptExportV2GeminiSample } =
      await import("./PromptExportV2Samples");
    const sample = promptExportV2GeminiOptions.find(
      (o) => o.id === params.get("prompt-export-v2-gemini"),
    );
    if (sample) {
      document.title = sample.name + " — Scope";
      root.render(<PromptExportV2GeminiSample mode={sample.id} />);
      return;
    }
  }
  if (params.has("prompt-export-v2-codex")) {
    const { promptExportV2CodexOptions, PromptExportV2CodexSample } =
      await import("./PromptExportV2CodexSamples");
    const sample = promptExportV2CodexOptions.find(
      (o) => o.id === params.get("prompt-export-v2-codex"),
    );
    if (sample) {
      document.title = sample.name + " — Scope";
      root.render(<PromptExportV2CodexSample mode={sample.id} />);
      return;
    }
  }
  if (params.has("connect-sample")) {
    const { connectShapeOptions, ConnectShapeSample } = await import("./ConnectShapeSamples");
    const connectSample = connectShapeOptions.find((o) => o.id === params.get("connect-sample"));
    if (connectSample) {
      document.title = connectSample.name + " — Scope";
      root.render(<ConnectShapeSample mode={connectSample.id} />);
      return;
    }
  }
  if (params.has("connect-replay")) {
    const { connectShapeOptions, ConnectShapeReplay } = await import("./ConnectShapeSamples");
    const connectReplay = connectShapeOptions.find((o) => o.id === params.get("connect-replay"));
    if (connectReplay) {
      document.title = connectReplay.name + " — Scope";
      root.render(<ConnectShapeReplay mode={connectReplay.id} />);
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
  if (params.has("pw-demo")) {
    const { isPlaywrightDemoPageId, PlaywrightDemoPage } = await import("./PlaywrightDemoPages");
    const raw = params.get("pw-demo");
    if (raw && isPlaywrightDemoPageId(raw)) {
      document.title = "Playwright Demo — " + raw;
      root.render(<PlaywrightDemoPage page={raw} />);
      return;
    }
  }
  if (params.has("diag-prompt-sample")) {
    const { isDiagnosticsPromptOptionId, diagnosticsPromptOptions, DiagnosticsPromptSample } =
      await import("./DiagnosticsPromptSamples");
    const raw = params.get("diag-prompt-sample");
    if (raw && isDiagnosticsPromptOptionId(raw)) {
      const option = diagnosticsPromptOptions.find((o) => o.id === raw);
      document.title = (option?.name ?? raw) + " — Scope";
      root.render(<DiagnosticsPromptSample mode={raw} />);
      return;
    }
  }
  if (params.has("layout-coexist-sample")) {
    const { isLayoutCoexistOptionId, layoutCoexistOptions, LayoutCoexistSample } =
      await import("./LayoutCoexistSamples");
    const raw = params.get("layout-coexist-sample");
    if (raw && isLayoutCoexistOptionId(raw)) {
      const option = layoutCoexistOptions.find((o) => o.id === raw);
      document.title = (option?.name ?? raw) + " — Scope";
      root.render(<LayoutCoexistSample mode={raw} />);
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
    (review === "scope" && params.get("demo") === "annotation-move" ? "annotation-move" : review) ??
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
  const parsedConfig = parseConfig(missing ? {} : await res.json());
  let config = parsedConfig;
  if (externalConfig) {
    try {
      const rootRes = await fetch("/scope.config.json", { cache: "no-store" });
      if (rootRes.ok && !rootRes.headers.get("content-type")?.includes("text/html")) {
        const rootJson = (await rootRes.json()) as {
          feedbackResolutions?: typeof parsedConfig.feedbackResolutions;
        };
        if (Array.isArray(rootJson?.feedbackResolutions) && rootJson.feedbackResolutions.length) {
          const merged = [...(parsedConfig.feedbackResolutions ?? [])];
          const seenIds = new Set(merged.map((r) => r?.id));
          for (const r of rootJson.feedbackResolutions) {
            if (r?.id && !seenIds.has(r.id)) {
              seenIds.add(r.id);
              merged.push(r);
            }
          }
          config = { ...parsedConfig, feedbackResolutions: merged };
        }
      }
    } catch {
      /* External config can still open if root config is unavailable. */
    }
  }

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

  if (review === "header-count") {
    const { HeaderCountSamples } = await import("./HeaderCountSamples");
    document.title = "ヘッダー画面数 UI 比較（4案） — Scope";
    root.render(<HeaderCountSamples />);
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
  if (review === "prompt-export") {
    const [{ promptExportGeminiOptions }, { promptExportCodexOptions }] = await Promise.all([
      import("./PromptExportSamples"),
      import("./PromptExportCodexSamples"),
    ]);
    const geminiVariants = promptExportGeminiOptions.map((o) => ({
      id: "gemini-" + o.id,
      name: o.name,
      url: "/?prompt-export-gemini=" + o.id,
    }));
    const codexVariants = promptExportCodexOptions.map((o) => ({
      id: "codex-" + o.id,
      name: o.name,
      url: "/?prompt-export-codex=" + o.id,
    }));
    const initialPositions: Record<string, { x: number; y: number }> = {};
    geminiVariants.forEach((v, i) => {
      initialPositions[v.id] = { x: i * 680, y: 0 };
    });
    codexVariants.forEach((v, i) => {
      initialPositions[v.id] = { x: i * 680, y: 512 };
    });
    document.title = "プロンプト出力のあるべき姿（8案比較） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "プロンプト出力のあるべき姿（Gemini 4案 + Codex 4案）",
            viewport: { width: 1200, height: 760 },
            variants: [...geminiVariants, ...codexVariants],
          }}
          defaultView="canvas"
          initialPositions={initialPositions}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "prompt-export-v2") {
    const [{ promptExportV2GeminiOptions }, { promptExportV2CodexOptions }] = await Promise.all([
      import("./PromptExportV2Samples"),
      import("./PromptExportV2CodexSamples"),
    ]);
    const geminiVariants = promptExportV2GeminiOptions.map((o) => ({
      id: "gemini-v2-" + o.id,
      name: o.name,
      url: "/?prompt-export-v2-gemini=" + o.id,
    }));
    const codexVariants = promptExportV2CodexOptions.map((o) => ({
      id: "codex-v2-" + o.id,
      name: o.name,
      url: "/?prompt-export-v2-codex=" + o.id,
    }));
    const initialPositions: Record<string, { x: number; y: number }> = {};
    geminiVariants.forEach((v, i) => {
      initialPositions[v.id] = { x: i * 680, y: 0 };
    });
    codexVariants.forEach((v, i) => {
      initialPositions[v.id] = { x: i * 680, y: 512 };
    });
    document.title = "プロンプト出力 V2 · 1ページ完結（8案比較） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "プロンプト出力 V2 · 1ページ完結（Gemini 4案 + Codex 4案）",
            viewport: { width: 1200, height: 760 },
            variants: [...geminiVariants, ...codexVariants],
          }}
          defaultView="canvas"
          initialPositions={initialPositions}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "connect-shapes") {
    const { connectShapeOptions } = await import("./ConnectShapeSamples");
    const liveBoard = params.get("live") === "1";
    document.title = "四角形のどこからでも線が出る UI（4案比較） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "四角形のどこからでも線が出る UI（4案）",
            viewport: { width: 920, height: 580 },
            variants: connectShapeOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: (liveBoard ? "/?connect-sample=" : "/?connect-replay=") + o.id,
            })),
          }}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "layout-coexist") {
    const { layoutCoexistOptions } = await import("./LayoutCoexistSamples");
    document.title = "レイアウト共存 UI 比較（8案: Gemini 4案 ＋ Codex 4案） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "レイアウト共存 UI 比較（8案）",
            viewport: { width: 1180, height: 760 },
            variants: layoutCoexistOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?layout-coexist-sample=" + o.id,
            })),
          }}
          defaultView="canvas"
          defaultAnnotate={false}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "diagnostics-prompt") {
    const { diagnosticsPromptOptions } = await import("./DiagnosticsPromptSamples");
    document.title = "診断プロンプト出力 UI 比較（8案: Gemini 4案 ＋ Codex 4案） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "診断プロンプト出力 UI 比較（8案）",
            viewport: { width: 1180, height: 760 },
            variants: diagnosticsPromptOptions.map((o) => ({
              id: o.id,
              name: o.name,
              url: "/?diag-prompt-sample=" + o.id,
            })),
          }}
          defaultView="canvas"
          defaultAnnotate={false}
          selfReview={false}
        />
      </ShortcutStyle.Provider>,
    );
    return;
  }
  if (review === "playwright") {
    const { playwrightDemoRoutes } = await import("./PlaywrightDemoPages");
    document.title = "Playwright 統合デモ（4本柱） — Scope";
    root.render(
      <ShortcutStyle.Provider value={null}>
        <App
          config={{
            ...config,
            project: "Playwright 統合デモ（4本柱）",
            viewport: { width: 1120, height: 840 },
            variants: playwrightDemoRoutes.map((r) => ({
              id: r.id,
              name: r.name,
              url: r.url,
            })),
          }}
          defaultView="canvas"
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
  if (workspace.id === "annotation-move" && params.get("demo") === "annotation-move") {
    const [{ annotationMoveBoard }, { AnnotationMoveGuide }] = await Promise.all([
      import("./annotationMoveBoard"),
      import("./AnnotationMoveGuide"),
    ]);
    root.render(
      <App
        config={annotationMoveBoard(config)}
        renderGuide={(v) => <AnnotationMoveGuide key={v.id} id={v.id} />}
        selfReview={false}
        defaultView="single"
        defaultAnnotate={true}
      />,
    );
    return;
  }
  if (workspace.id === "annotation-move" && params.has("recordings")) {
    // Keep the original comparison board and its saved feedback accessible.
    root.render(
      <App
        config={{
          ...config,
          project: workspace.name,
          viewport: { width: 1040, height: 640 },
          variants: [{ id: "movement", name: "操作の比較", url: "/?annotation-move-demo" }],
        }}
        selfReview={false}
        defaultView="single"
        defaultAnnotate={false}
      />,
    );
    return;
  }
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
        defaultAnnotate={workspace.defaultAnnotate}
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
