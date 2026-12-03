import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { createAgentBridge } from "./server/agent-bridge.mjs";
function clientBridge(): Plugin {
  const bundle = async () =>
    (
      await build({
        entryPoints: ["src/lib/bridge.ts"],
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
// Pages saved from artifacts live beside the releases, so the board can open them same-origin.
function localArtifacts(): Plugin {
  const defaultRoot = resolve(".scope-local/artifacts");
  const testArtifactsRoot = join(tmpdir(), "scope-test-runtime", "artifacts");
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  return {
    name: "scope-local-artifacts",
    configureServer(server) {
      server.middlewares.use("/artifacts", async (req, res, next) => {
        try {
          const isTestPort =
            server.config.server.port === 5175 ||
            Number(process.env.PORT || 0) === 5175 ||
            process.argv.includes("5175");
          const roots = isTestPort ? [testArtifactsRoot, defaultRoot] : [defaultRoot];
          const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
          const path = decodeURIComponent(parsed.pathname);
          const boardMatch = /^\/([^/]+)(?:\/(?:index\.html)?)?$/.exec(path);
          for (const root of roots) {
            if (boardMatch) {
              const name = boardMatch[1];
              const dir = join(root, name);
              if (dir.startsWith(root + sep)) {
                for (const cfgName of ["scope.graph.json", "scope.config.json"]) {
                  const cfgFile = join(dir, cfgName);
                  const cfgStat = await stat(cfgFile).catch(() => null);
                  if (!cfgStat?.isFile()) continue;
                  const html = await readFile(join(dir, "index.html"), "utf8").catch(() => null);
                  if (html === null || html.includes("data-scope-app")) {
                    const target = new URL("/", "http://127.0.0.1");
                    target.searchParams.set(
                      "config",
                      `/artifacts/${encodeURIComponent(name)}/${cfgName}`,
                    );
                    for (const [k, v] of parsed.searchParams) {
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
            }
            const file = join(root, path.endsWith("/") ? path + "index.html" : path);
            const found = file.startsWith(root + sep) && (await stat(file).catch(() => null));
            if (found && found.isFile()) {
              res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
              res.setHeader("Cache-Control", "no-cache");
              createReadStream(file).pipe(res);
              return;
            }
          }
          res.statusCode = 404;
          res.end("Not found");
        } catch (e) {
          next(e);
        }
      });
    },
  };
}
function agentBridge(): Plugin {
  return {
    name: "scope-agent-bridge",
    configureServer(server) {
      const isTest =
        server.config.server.port === 5175 ||
        Number(process.env.PORT || 0) === 5175 ||
        process.argv.includes("5175");
      const testRuntime = join(tmpdir(), "scope-test-runtime");
      const bridge = createAgentBridge(
        isTest
          ? {
              runtimeDir: testRuntime,
              snapshotsDir: join(testRuntime, "snapshots"),
              artifactsDir: join(testRuntime, "artifacts"),
              boardsDir: null,
            }
          : {
              artifactsDir: resolve(".scope-local", "artifacts"),
              boardsDir: join(".scope-local", "boards", "dev"),
            },
      );
      server.middlewares.use((req, res, next) => {
        void bridge.middleware(req, res, next);
      });
      bridge.attachWebSocket(server.httpServer);
    },
  };
}
// Dev/test fixture server for /demo/* (Alpine Journal) without polluting public/ or dist/.
function testDemoFixture(): Plugin {
  const root = resolve("tests/fixtures/demo");
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".md": "text/markdown; charset=utf-8",
  };
  return {
    name: "scope-test-demo-fixture",
    configureServer(server) {
      server.middlewares.use("/demo", async (req, res, next) => {
        try {
          const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
          const path = decodeURIComponent(parsed.pathname);
          const file = join(root, path === "/" || path.endsWith("/") ? path + "index.html" : path);
          const found = file.startsWith(root + sep) && (await stat(file).catch(() => null));
          if (!found || !found.isFile()) return next();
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
export default defineConfig({
  plugins: [react(), clientBridge(), localArtifacts(), testDemoFixture(), agentBridge()],
  build: { rollupOptions: { input: { board: "index.html", counter: "counter/index.html" } } },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.scope-local/**", "**/pw-auth/**"],
    },
    watch: {
      ignored: [
        "**/.scope-local/**",
        "**/archive/**",
        "**/test-results/**",
        "**/playwright-report/**",
      ],
    },
  },
});
