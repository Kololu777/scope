// Record the real Scope UI. Start npm run dev -- --port 5175 --strictPort first.
// SCOPE_CHROME=/path/to/chrome node scripts/record-annotation-moves.mjs
import { chromium, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const output = "public/reviews/annotation-move";
const width = 1440,
  height = 900,
  fps = 12;
const baseURL = "http://127.0.0.1:5175/?review=scope";
const overlay = (p) => p.locator(".candidate .overlay").first();
const box = (p, i = 0) => overlay(p).locator('.shape[data-part="' + i + '"]');
const pin = (p) => overlay(p).locator(".mark-pin:not(.part-pin)");
const editor = (p) => p.getByRole("dialog", { name: /四角形 #|コメント #/ });
async function point(locator, x = 0.5, y = 0.5) {
  return locator.evaluate(
    (el, ratio) => {
      const b = el.getBoundingClientRect();
      return { x: b.x + ratio.x * b.width, y: b.y + ratio.y * b.height };
    },
    { x, y },
  );
}
async function drag(p, from, to, slow = false) {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  const frames = slow ? 16 : 1;
  for (let i = 1; i <= frames; i++) {
    await p.mouse.move(
      from.x + ((to.x - from.x) * i) / frames,
      from.y + ((to.y - from.y) * i) / frames,
    );
    if (slow) await delay(45);
  }
}
async function moveBy(p, at, dx) {
  await drag(p, at, { x: at.x + dx, y: at.y }, true);
}
async function save(p) {
  await editor(p).getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor(p)).toHaveCount(0);
}
async function prepare(p, kind, parts, origin) {
  await p.getByRole("button", { name: kind + "ツール" }).click();
  const layer = overlay(p);
  if (kind === "コメント") {
    const at = origin ?? (await point(layer, 0.24, 0.28));
    await p.mouse.click(at.x, at.y);
  } else {
    await drag(p, await point(layer, 0.16, 0.2), await point(layer, 0.34, 0.38));
    await p.mouse.up();
  }
  await editor(p)
    .getByRole("textbox")
    .fill(kind === "コメント" ? "この位置を確認" : "枠の位置を確認");
  for (const [x, y] of [
    [0.16, 0.68],
    [0.7, 0.3],
  ].slice(0, parts - 1)) {
    await drag(p, await point(layer, x, y), await point(layer, x + 0.18, y + 0.18));
    await p.mouse.up();
  }
  await save(p);
}

// Headless captures omit the native cursor. This indicator only follows real
// pointer events, including while captured. It has no hit area or layout box.
function installPointer() {
  if (window !== window.top) return;
  let dot;
  function track(e) {
    if (!document.body) return;
    if (!dot?.isConnected) {
      dot = document.createElement("span");
      dot.setAttribute("aria-hidden", "true");
      Object.assign(dot.style, {
        position: "fixed",
        zIndex: "2147483647",
        width: "18px",
        height: "18px",
        transform: "translate(-50%,-50%)",
        borderRadius: "50%",
        pointerEvents: "none",
        outline: "2px solid white",
        border: "3px solid #be3d0e",
      });
      document.body.append(dot);
    }
    dot.style.left = e.clientX + "px";
    dot.style.top = e.clientY + "px";
    dot.style.background = e.buttons ? "#ff9859bb" : "transparent";
  }
  for (const name of ["pointermove", "pointerdown", "pointerup"])
    window.addEventListener(name, track, true);
}

async function record(browser, id, dir) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "ja-JP" });
  const page = await context.newPage();
  let camera = page;
  let frame = 0;
  const chapters = [];
  const sessions = new Map();
  const framePath = (index) => join(dir, String(index).padStart(5, "0") + ".jpg");
  async function snap() {
    const target = camera;
    if (!sessions.has(target)) sessions.set(target, await context.newCDPSession(target));
    const { data } = await sessions
      .get(target)
      .send("Page.captureScreenshot", { format: "jpeg", quality: 94 });
    const image = Buffer.from(data, "base64");
    await writeFile(framePath(frame++), image);
    return image;
  }
  async function chapter(action, afterCapture) {
    const start = frame / fps;
    let done = false;
    let failure;
    const task = Promise.resolve()
      .then(action)
      .catch((e) => {
        failure = e;
      })
      .finally(() => {
        done = true;
      });
    do {
      await snap();
      if (!done) await delay(40);
    } while (!done);
    await task;
    if (failure) throw failure;
    // A compositor screenshot requested during navigation can stall in Chrome.
    // Resume on the loaded page and capture its actual persisted state.
    if (afterCapture) {
      await sessions
        .get(camera)
        ?.detach()
        .catch(() => {});
      sessions.delete(camera);
      await afterCapture();
    }
    await delay(140);
    const at = frame / fps;
    const image = await snap();
    chapters.push({ start, at });
    // Hold each verified state so the viewer can read it or seek directly to it.
    for (let i = 0; i < fps * 1.5; i++) await writeFile(framePath(frame++), image);
  }
  try {
    await context.addInitScript(installPointer);
    const exporting = id === "export";
    await context.route("**/scope.config.json", (route) =>
      route.fulfill({ json: { viewport: { width: 1000, height: 600 } } }),
    );
    await page.goto(baseURL);
    const gallery = page.frameLocator(".candidate iframe").first();
    await expect(
      gallery.getByRole("heading", { name: "ワークスペース", exact: true }),
    ).toBeVisible();
    const center = async (selector) => {
      const bounds = await gallery.locator(selector).boundingBox();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    };
    const origin = exporting ? await center("#workspace-heading") : undefined;
    await expect(overlay(page)).toBeVisible();
    if (id === "margin") {
      await page.getByRole("button", { name: "キャンバス", exact: true }).click();
      await page.getByRole("button", { name: "四角形ツール" }).click();
      const stage = page.locator(".infinite-stage"),
        grid = stage.locator(".board-grid");
      const b = await stage.boundingBox();
      const original = await grid.evaluate((el) => getComputedStyle(el).transform);
      await page.mouse.move(b.x + 12, b.y + 50);
      await chapter();
      await chapter(() =>
        drag(page, { x: b.x + 12, y: b.y + 50 }, { x: b.x + 97, y: b.y + 110 }, true),
      );
      await chapter(async () => {
        await page.mouse.up();
        expect(await grid.evaluate((el) => getComputedStyle(el).transform)).not.toBe(original);
        await expect(page.locator(".note-card")).toHaveCount(0);
        await expect(page.getByRole("dialog")).toHaveCount(0);
      });
    } else {
      const isPin = exporting || id === "foreign" || id === "escape-comment";
      await prepare(
        page,
        isPin ? "コメント" : "四角形",
        id === "concurrent" ? 2 : id === "undo" ? 3 : 1,
        origin,
      );
      if (exporting || id === "undo" || id === "escape-comment") {
        await page.locator(".note-card").click();
        await expect(editor(page)).toBeVisible();
      }
      const mark = isPin ? pin(page) : box(page);
      const at = await point(mark);
      await page.mouse.move(at.x, at.y);
      let other;
      if (id === "concurrent") {
        other = await context.newPage();
        await other.goto(baseURL);
        await expect(box(other, 1)).toBeVisible();
        const w = await overlay(page).evaluate((el) => el.clientWidth);
        await expect.poll(() => overlay(other).evaluate((el) => el.clientWidth)).toBe(w);
      }
      if (id === "foreign" || id === "capture")
        await overlay(page).evaluate((el) => {
          el.addEventListener(
            "gotpointercapture",
            (e) => {
              el.dataset.captureId = e.pointerId;
            },
            { once: true },
          );
        });
      await chapter();
      await chapter(async () => {
        if (exporting) {
          const dest = await center("#workspace-feed-heading");
          await drag(page, at, { x: at.x + dest.x - origin.x, y: at.y + dest.y - origin.y }, true);
          await page.mouse.up();
        } else {
          await moveBy(page, at, 36);
          if (id === "undo") await page.mouse.up();
          expect((await point(mark)).x - at.x).toBeCloseTo(36, 0);
        }
      });
      if (id === "concurrent") {
        const secondary = await point(box(other, 1));
        await chapter(async () => {
          camera = other;
          await moveBy(other, secondary, 48);
          await other.mouse.up();
          expect((await point(box(other, 1))).x - secondary.x).toBeCloseTo(48, 0);
        });
        await chapter(async () => {
          await page.mouse.up(); // Keep filming tab B to see the server update land.
          await expect.poll(async () => Math.round((await point(box(other))).x - at.x)).toBe(36);
          expect((await point(box(other, 1))).x - secondary.x).toBeCloseTo(0, 0);
        });
      } else if (id.startsWith("escape")) {
        await chapter(async () => {
          await page.keyboard.press("Escape");
          await expect(editor(page)).toHaveCount(0);
        });
        await chapter(
          () => page.mouse.up(),
          async () => {
            await page.reload();
            await expect(mark).toBeVisible();
            await expect.poll(async () => Math.round((await point(mark)).x - at.x)).toBe(36);
          },
        );
      } else if (exporting) {
        await chapter(async () => {
          await save(page);
          await page.getByRole("button", { name: "プロンプト出力", exact: true }).click();
          const prompt = page.getByLabel("Agent へのプロンプト");
          await expect(prompt).toHaveValue(/対象: #workspace-heading/);
          const bounds = await gallery.locator("#workspace-feed-heading").evaluate((el) => {
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          });
          const pos = /位置 \(viewport px\): \((\d+), (\d+)\)/.exec(await prompt.inputValue());
          expect(Math.abs(Number(pos?.[1]) - bounds.x)).toBeLessThan(3);
          expect(Math.abs(Number(pos?.[2]) - bounds.y)).toBeLessThan(3);
          await expect(page.locator(".export-preview")).toBeVisible();
          await prompt.scrollIntoViewIfNeeded();
          await prompt.focus();
          await prompt.press("Control+End");
          await prompt.evaluate((el) => {
            const i = el.value.indexOf("対象: #workspace-heading");
            el.setSelectionRange(i, i + "対象: #workspace-heading".length);
            el.scrollTop = el.scrollHeight;
          });
          await expect.poll(() => prompt.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        });
      } else if (id === "undo") {
        await chapter(
          async () => {
            await page.keyboard.press("Control+z");
            await delay(400);
            await save(page);
          },
          async () => {
            await page.reload();
            await expect(overlay(page).locator(".shape")).toHaveCount(3);
            await expect.poll(async () => Math.round((await point(mark)).x - at.x)).toBe(0);
          },
        );
      } else {
        const layer = overlay(page);
        const owner = Number(await layer.getAttribute("data-capture-id"));
        expect(owner).toBeGreaterThan(0);
        if (id === "foreign") {
          await chapter(() => layer.dispatchEvent("pointercancel", { pointerId: owner + 1 }));
          await chapter(async () => {
            await page.mouse.up();
            expect((await point(mark)).x - at.x).toBeCloseTo(0, 0);
          });
        } else {
          await chapter(async () => {
            await layer.evaluate((el, n) => el.releasePointerCapture(n), owner);
            await page.mouse.move(8, 8, { steps: 10 });
            await page.mouse.up();
          });
          await chapter(async () => {
            await page.mouse.move(at.x + 72, at.y, { steps: 18 });
            expect((await point(mark)).x - at.x).toBeCloseTo(72, 0);
          });
        }
      }
    }
  } finally {
    await context.close();
  }
  const encode = spawnSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      "-framerate",
      String(fps),
      "-i",
      join(dir, "%05d.jpg"),
      "-c:v",
      "libx264",
      "-threads",
      "3",
      "-crf",
      "19",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-g",
      String(fps),
      "-movflags",
      "+faststart",
      join(output, id + ".mp4"),
    ],
    { stdio: "inherit" },
  );
  if (encode.status !== 0) throw new Error("Encoding failed: " + id);
  return chapters;
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.SCOPE_CHROME });
const work = await mkdtemp(join(tmpdir(), "scope-move-films-"));
const manifestPath = "demos/annotation-move/annotationMoveRecordings.json";
const manifest = JSON.parse(
  await readFile(manifestPath, "utf8").catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return "{}";
  }),
);
try {
  for (const id of [
    "concurrent",
    "escape",
    "escape-comment",
    "export",
    "capture",
    "foreign",
    "undo",
    "margin",
  ]) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
    const dir = join(work, id);
    await mkdir(dir);
    manifest[id] = await record(browser, id, dir);
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log("Recorded " + id);
  }
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
