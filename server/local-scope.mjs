// The review origin serves only completed builds. Editing sources or dist cannot change it.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { build, preview } from "vite";
import { createAgentBridge } from "./agent-bridge.mjs";
import { listLocalArtifacts } from "./local-artifacts.mjs";

const runtime = resolve(".scope-local");
const pointer = join(runtime, "current");
const command = process.argv[2] ?? "serve";

async function publish() {
  const id = randomUUID();
  const directory = join(runtime, "releases", id);
  await mkdir(directory, { recursive: true });
  await build({ base: "/releases/" + id + "/", build: { outDir: directory } });
  // Ship this installation's completion records with the same release as the fixes.
  const receipts = await readFile(join(runtime, "feedback-resolutions.json"), "utf8").catch(
    (error) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  if (receipts !== undefined) {
    const configPath = join(directory, "scope.config.json");
    const config = JSON.parse(
      await readFile(configPath, "utf8").catch((error) => {
        if (error.code === "ENOENT") return "{}";
        throw error;
      }),
    );
    const resolutions = JSON.parse(receipts);
    if (!Array.isArray(resolutions))
      throw new Error("feedback-resolutions.json must contain an array");
    await writeFile(configPath, JSON.stringify({ ...config, feedbackResolutions: resolutions }));
  }
  // Readers see either the complete old release or the complete new one.
  const next = join(runtime, id + ".next");
  await writeFile(next, id, { flag: "wx" });
  await rename(next, pointer);
  console.log("Scope review release: " + id);
  console.log(
    "Note: if server endpoints (scripts/*.mjs) changed, restart `npm start` on port 5173 so the review server picks up the new APIs.",
  );
}

if (command === "publish") {
  await publish();
} else if (command === "serve") {
  try {
    await readFile(pointer, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await publish();
  }
  const bridge = createAgentBridge({
    rootDir: join(runtime, "handoff"),
    boardsDir: join(runtime, "boards", "review"),
  });
  const server = await preview({
    configFile: false,
    envDir: false,
    publicDir: false,
    appType: "mpa",
    build: { outDir: runtime },
    preview: {
      host: "127.0.0.1",
      port: Number(process.env.SCOPE_REVIEW_PORT ?? 5173),
      strictPort: true,
      headers: { "Cache-Control": "no-cache" },
    },
    plugins: [
      {
        name: "scope-review-release",
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            void bridge.middleware(req, res, next);
          });
          bridge.attachWebSocket(server.httpServer);
          server.middlewares.use(async (req, res, next) => {
            try {
              const url = new URL(req.url ?? "/", "http://127.0.0.1");
              if (req.method === "GET" && url.pathname === "/api/artifacts") {
                const artifacts = await listLocalArtifacts(join(runtime, "artifacts"));
                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.setHeader("Cache-Control", "no-cache");
                res.end(JSON.stringify({ artifacts }));
                return;
              }
              // Saved Claude artifacts stay outside releases, so they survive every publish.
              if (url.pathname.startsWith("/artifacts/")) {
                const artifactsRoot = join(runtime, "artifacts");
                const subPath = decodeURIComponent(url.pathname.slice("/artifacts".length));
                const boardMatch = /^\/([^/]+)(?:\/(?:index\.html)?)?$/.exec(subPath);
                if (boardMatch) {
                  const name = boardMatch[1];
                  const dir = join(artifactsRoot, name);
                  const cfgStat =
                    dir.startsWith(artifactsRoot + sep) &&
                    (await stat(join(dir, "scope.config.json")).catch(() => null));
                  if (cfgStat && cfgStat.isFile()) {
                    const html = await readFile(join(dir, "index.html"), "utf8").catch(() => null);
                    if (html === null || html.includes("data-scope-app")) {
                      const target = new URL("/", "http://127.0.0.1");
                      target.searchParams.set(
                        "config",
                        `/artifacts/${encodeURIComponent(name)}/scope.config.json`,
                      );
                      for (const [k, v] of url.searchParams) {
                        if (k !== "config") target.searchParams.set(k, v);
                      }
                      res.statusCode = 302;
                      res.setHeader("Cache-Control", "no-cache");
                      res.setHeader("Location", target.pathname + target.search);
                      res.end();
                      return;
                    }
                  }
                }
                return next();
              }
              if (!url.pathname.startsWith("/releases/")) {
                // Tabs opened before the move from Vite can still lazy-load their original JS.
                const legacyPrefix = "/node_modules/.vite/deps/";
                if (url.pathname.startsWith(legacyPrefix))
                  req.url = "/legacy-deps/" + url.pathname.slice(legacyPrefix.length) + url.search;
                else {
                  const id = await readFile(pointer, "utf8");
                  req.url = "/releases/" + id + url.pathname + url.search;
                }
              }
              next();
            } catch (error) {
              next(error);
            }
          });
        },
      },
    ],
  });
  server.printUrls();
} else {
  throw new Error("Expected serve or publish");
}
