import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { createAgentBridge } from "./scripts/agent-bridge.mjs";
function clientBridge(): Plugin {
  const bundle = async () =>
    (
      await build({
        entryPoints: ["src/bridge.ts"],
        bundle: true,
        format: "iife",
        write: false,
        minify: true,
        target: "es2020",
        legalComments: "inline",
      })
    ).outputFiles[0].text;
  return {
    name: "scope-client-bridge",
    configureServer(server) {
      server.middlewares.use("/scope-bridge.js", async (_req, res, next) => {
        try {
          res.setHeader("Content-Type", "text/javascript");
          res.end(await bundle());
        } catch (e) {
          next(e);
        }
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "scope-bridge.js", source: await bundle() });
    },
  };
}
// Pages saved from Claude artifacts live beside the releases, so the board can open them same-origin.
function localArtifacts(): Plugin {
  const root = resolve(".scope-local/artifacts");
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  return {
    name: "scope-local-artifacts",
    configureServer(server) {
      server.middlewares.use("/artifacts", async (req, res, next) => {
        try {
          const path = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
          const file = join(root, path.endsWith("/") ? path + "index.html" : path);
          const found = file.startsWith(root + sep) && (await stat(file).catch(() => null));
          if (!found || !found.isFile()) {
            res.statusCode = 404;
            res.end("Not found");
            return;
          }
          res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
          res.setHeader("Cache-Control", "no-cache");
          createReadStream(file).pipe(res);
        } catch (e) {
          next(e);
        }
      });
    },
  };
}
function agentBridge(): Plugin {
  const port = Number(process.env.PORT || 0);
  const boardsDir = port === 5175 ? null : join(".scope-local", "boards", "dev");
  const bridge = createAgentBridge({ boardsDir });
  return {
    name: "scope-agent-bridge",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void bridge.middleware(req, res, next);
      });
      bridge.attachWebSocket(server.httpServer);
    },
  };
}
export default defineConfig({
  plugins: [react(), clientBridge(), localArtifacts(), agentBridge()],
  build: { rollupOptions: { input: { board: "index.html", counter: "counter/index.html" } } },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    watch: { ignored: ["**/.scope-local/**"] },
  },
});
