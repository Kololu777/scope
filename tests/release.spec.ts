import { expect, test } from "@playwright/test";
import { spawn, execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

test("review tabs keep drafts and lazy chunks across edits and explicit releases", async ({
  page,
  context,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "scope-release-test-"));
  const runner = resolve("scripts/local-scope.mjs");
  const fixture = async (version: string) => {
    await writeFile(
      join(dir, "index.html"),
      "<title>" +
        version +
        '</title><textarea aria-label="Draft"></textarea><button>Export</button><output></output><script type="module" src="/app.js"></script>',
    );
    await writeFile(join(dir, "version.js"), "export const version=" + JSON.stringify(version));
  };
  await fixture("first");
  await writeFile(
    join(dir, "app.js"),
    'document.querySelector("button").onclick=async()=>{document.querySelector("output").textContent=(await import("./version.js")).version}',
  );
  const server = spawn(process.execPath, [runner], {
    cwd: dir,
    env: { ...process.env, SCOPE_REVIEW_PORT: "0", NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stopped = new Promise((resolve) => server.once("close", resolve));
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = "";
      server.stdout.on("data", (data) => {
        output += data;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
        if (match) resolve(match[0]);
      });
      server.stderr.on("data", (data) => {
        output += data;
      });
      server.once("error", reject);
      server.once("exit", () => reject(new Error(output)));
    });
    await page.goto(url);
    await page.getByRole("textbox").fill("draft in progress");
    const origin = await page.evaluate(() => performance.timeOrigin);
    await fixture("second");
    const receipts = [
      {
        id: "released-fix",
        boardKey: "test",
        expectedBody: "note",
        match: { markId: "id" },
        resolution: { body: "fixed", at: "2026-01-01" },
      },
    ];
    await writeFile(
      join(dir, ".scope-local", "feedback-resolutions.json"),
      JSON.stringify(receipts),
    );
    expect((await page.request.get(url + "scope.config.json")).status()).toBe(404);
    expect(await (await page.request.get(url)).text()).toContain("<title>first</title>");
    await promisify(execFile)(process.execPath, [runner, "publish"], { cwd: dir });
    const fresh = await context.newPage();
    await fresh.goto(url);
    expect(
      (await (await fresh.request.get(url + "scope.config.json")).json()).feedbackResolutions,
    ).toEqual(receipts);
    await expect(fresh).toHaveTitle("second");
    await expect(page).toHaveTitle("first");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
    await expect(page.getByRole("textbox")).toHaveValue("draft in progress");
    await page.getByRole("button").click();
    await expect(page.locator("output")).toHaveText("first");
    await fresh.getByRole("button").click();
    await expect(fresh.locator("output")).toHaveText("second");
  } finally {
    server.kill();
    await stopped;
    await rm(dir, { recursive: true, force: true });
  }
});
