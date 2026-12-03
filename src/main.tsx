import { createRoot } from "react-dom/client";
import { parseConfig } from "./lib/model";
import "./styles/style.css";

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

function parseInitialView(requestedView: string | null) {
  if (requestedView === "single" || requestedView === "canvas") return requestedView;
  if (requestedView === "grid") return "canvas" as const;
  return undefined;
}

async function openBoard() {
  const params = new URLSearchParams(location.search);
  const ancestors = scopeAncestors(),
    depth = ancestors.length;
  const review = params.get("review");
  const specParam = params.get("spec")?.trim() ?? "";
  const configParam =
    params.get("config")?.trim() ||
    (specParam && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(specParam)
      ? `/artifacts/${encodeURIComponent(specParam)}/scope.graph.json`
      : "");
  const artifactParam = params.get("artifact")?.trim() ?? "";
  const id =
    params.get("workspace") ??
    review ??
    (configParam
      ? "config-" +
        (configParam
          .split("/")
          .filter((part) => part && part !== "scope.config.json" && part !== "scope.graph.json")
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
  const rawConfig = missing ? {} : await res.json();
  const specSlugMatch = externalConfig
    ? /^\/artifacts\/([^/]+)\/(scope\.graph|scope\.config|board\.config)\.json$/.exec(
        configUrl.split("?")[0],
      )
    : null;
  const isGraphSpec = Boolean(
    specParam ||
    (specSlugMatch &&
      (specSlugMatch[2] === "scope.graph" ||
        Array.isArray(rawConfig?.nodes) ||
        rawConfig?.version === 1)),
  );
  const specSlug = isGraphSpec && specSlugMatch ? decodeURIComponent(specSlugMatch[1]) : undefined;
  const parsedConfig = parseConfig(rawConfig, {
    baseConfigUrl: externalConfig ? configUrl : undefined,
    specSlug,
  });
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
    root.render(
      <App
        config={config}
        selfReview={false}
        defaultView={
          parseInitialView(params.get("view")) ??
          (config.variants.length > 1 ? "canvas" : undefined)
        }
        flowLayout={Boolean(config.edges?.length)}
      />,
    );
    return;
  }

  if (params.has("workspaces")) {
    const { WorkspaceGallery } = await import("./components/gallery/WorkspaceGallery");
    document.title = "ワークスペース — Scope";
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }

  const { App } = await import("./App");

  if (review === "scope-wire") {
    document.title = "Scope in Scope（ワイヤーフレーム） — Scope";
    root.render(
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
      />,
    );
    return;
  }
  if (artifactParam && /^[a-z0-9][a-z0-9_-]*$/i.test(artifactParam)) {
    const title = params.get("title")?.trim() || artifactParam;
    document.title = title + " — Scope";
    root.render(
      <App
        config={{
          ...config,
          project: title,
          viewport: { width: 1280, height: 900 },
          variants: [{ id: artifactParam, name: title, url: "/artifacts/" + artifactParam + "/" }],
        }}
        selfReview={false}
      />,
    );
    return;
  }

  const { catalog } = await import("./lib/workspaces");
  const workspace = catalog(config).find((w) => w.id === id);
  if (!workspace) {
    const { WorkspaceGallery } = await import("./components/gallery/WorkspaceGallery");
    root.render(<WorkspaceGallery config={config} reuseParent={depth >= 2} />);
    return;
  }
  document.title = workspace.name + " — Scope";

  root.render(
    <App
      config={workspace.config}
      selfReview={!!workspace.selfReview}
      customId={workspace.custom ? workspace.id : undefined}
      defaultView={parseInitialView(params.get("view")) ?? workspace.defaultView}
      flowLayout={workspace.flowLayout}
      defaultAnnotate={workspace.defaultAnnotate}
    />,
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
