import { _electron as electron, expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function ensureDisplay(): Promise<{ display?: string; close: () => void }> {
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    return { close: () => {} };
  }
  const num = 90 + Math.floor(Math.random() * 80);
  const display = `:${num}`;
  const proc = spawn("Xvfb", [display, "-screen", "0", "1440x900x24", "-nolisten", "tcp"], {
    stdio: "ignore",
  });
  const sock = `/tmp/.X11-unix/X${num}`;
  const start = Date.now();
  while (Date.now() - start < 4000) {
    if (existsSync(sock)) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  return {
    display,
    close: () => {
      try {
        proc.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    },
  };
}

function startCrossOriginApp(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      // Intentionally set strict frame-blocking headers to prove Electron strips them cleanly
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
      res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Cross-Origin App</title>
    <style>
      body { margin: 0; font-family: sans-serif; background: #1e293b; color: white; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; }
      body.mutated { background: #10b981; }
      #cta { padding: 18px 32px; font-size: 24px; border: 0; border-radius: 12px; cursor: pointer; background: #f59e0b; color: #111; font-weight: 700; }
    </style>
  </head>
  <body>
    <h1 id="heading">Cross-Origin Live App</h1>
    <button id="cta" type="button">Count: 0</button>
    <script>
      let n = 0;
      const btn = document.getElementById("cta");
      btn.addEventListener("click", () => {
        n += 1;
        btn.textContent = "Count: " + n;
        document.body.classList.add("mutated");
      });
    </script>
  </body>
</html>`);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}/`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

test("Electron shell renders X-Frame-Options:DENY cross-origin app, inspects DOM without bridge, and captures live mutated state", async ({
  request,
  baseURL,
}) => {
  const crossApp = await startCrossOriginApp();
  const xvfb = await ensureDisplay();
  const slug = "electron-cross-origin-e2e";
  const userDataDir = mkdtempSync(join(tmpdir(), "scope-electron-test-"));

  try {
    const putRes = await request.put(`${baseURL}/api/artifacts/${slug}`, {
      data: {
        replace: true,
        graph: {
          version: 1,
          project: "Electron Cross-Origin",
          baseUrl: crossApp.url,
          viewport: { width: 1280, height: 800 },
          nodes: [{ id: "app", label: "Cross App", url: "/" }],
        },
      },
    });
    expect(putRes.ok()).toBe(true);

    const app = await electron.launch({
      args: ["electron/main.mjs", "--disable-gpu"],
      env: {
        ...process.env,
        ...(xvfb.display ? { DISPLAY: xvfb.display } : {}),
        SCOPE_URL: `${baseURL}/?spec=${slug}&view=single`,
        SCOPE_ELECTRON_USER_DATA: userDataDir,
        SCOPE_ELECTRON_NO_SANDBOX: "1",
      },
    });

    try {
      const win = await app.firstWindow();
      await win.waitForLoadState("domcontentloaded");

      // 1. Preload bridge is exposed cleanly
      const isElectron = await win.evaluate(() => Boolean(window.scopeDesktop?.isElectron));
      expect(isElectron).toBe(true);

      // 2. X-Frame-Options: DENY cross-origin page actually renders inside the iframe
      const crossFrame = win.frameLocator(".preview-window iframe").first();
      await expect(crossFrame.locator("#heading")).toHaveText("Cross-Origin Live App", {
        timeout: 15000,
      });

      // 3. Inspector reports native Electron connection (no scope-bridge.js!)
      await expect(win.locator(".inspector")).toContainText("Electron 接続");

      // 4. DOM inspect works directly across origins without scope-bridge.js
      await win.getByRole("button", { name: /要素を調べる/ }).click();
      const overlay = win.locator(".overlay").first();
      const ovBox = (await overlay.boundingBox())!;
      await win.mouse.click(ovBox.x + ovBox.width * 0.5, ovBox.y + ovBox.height * 0.55);
      await expect(win.locator(".inspector")).toContainText(/#cta|#heading|body/);

      // 5. Turn off annotation mode and mutate the live cross-origin page (Count: 0 -> Count: 1 + green bg)
      await win.getByRole("switch", { name: "注釈モード" }).click();
      await crossFrame.locator("#cta").click();
      await expect(crossFrame.locator("#cta")).toHaveText("Count: 1");

      // 6. Export prompt -> Electron capturePage preserves mutated green state with NO Playwright fallback!
      await win.getByRole("button", { name: "プロンプト出力", exact: true }).click();
      const previewImg = win.locator("img.export-preview");
      await expect(previewImg).toBeVisible({ timeout: 10000 });
      await expect(win.locator(".export-fallback-notice")).toHaveCount(0);

      // Verify the captured comparison PNG actually contains the mutated green (#10b981) pixels (not initial slate #1e293b)
      const greenPixelCount = await win.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>("img.export-preview")!;
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let green = 0;
        for (let i = 0; i < data.length; i += 16) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          // #10b981 => r~16, g~185, b~129
          if (r < 60 && g > 140 && b > 90 && b < 170) green++;
        }
        return green;
      });
      expect(greenPixelCount).toBeGreaterThan(200);
    } finally {
      await app.close();
    }
  } finally {
    await request.delete(`${baseURL}/api/artifacts/${slug}`).catch(() => {});
    await crossApp.close();
    xvfb.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
