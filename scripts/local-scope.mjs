// The review origin serves only completed builds. Editing sources or dist cannot change it.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build, preview } from "vite";
import { createAgentBridge } from "./agent-bridge.mjs";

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
          server.middlewares.use(async (req, _res, next) => {
            try {
              const url = new URL(req.url ?? "/", "http://127.0.0.1");
              // Saved Claude artifacts stay outside releases, so they survive every publish.
              if (url.pathname.startsWith("/artifacts/")) return next();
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
