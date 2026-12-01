import { expect, test } from "@playwright/test";
import chapters from "../demos/annotation-move/annotationMoveRecordings.json" with { type: "json" };

test("the workspace opens an interactive replay and compares all seven outcomes", async ({
  page,
}) => {
  await page.goto("/?review=annotation-move&recordings=1");
  await expect(page.getByRole("switch", { name: "注釈モード" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  const demo = page.frameLocator(".preview-window iframe");
  const current = demo.getByRole("region", { name: "確認した挙動" });
  const expected = demo.getByRole("region", { name: "期待する挙動" });
  for (const [name, actual, wanted] of [
    ["2タブで同時に移動", ["+36 px", "0 px"], ["+36 px", "+48 px"]],
    ["ドラッグ中の Esc", ["+36 px"], ["0 px"]],
    ["移動後のコメント出力", ["新着", "#workspace-heading"], ["新着", "#workspace-feed-heading"]],
    ["領域外でボタンを離す", ["+72 px"], ["0 px"]],
    ["別ポインターの中断", ["0 px"], ["+36 px"]],
    ["移動を Undo", ["0 px", "3 個"], ["0 px", "3 個"]],
    ["カード外の余白", ["移動", "0 個"], ["静止", "1 個"]],
  ] as const) {
    await demo.getByRole("link", { name, exact: true }).click();
    await expect(demo.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(current.locator("dd")).toHaveText([...actual]);
    const video = current.locator("video");
    await expect(video).toHaveJSProperty("videoWidth", 1440);
    await expect
      .poll(() =>
        video.evaluate(
          (el: HTMLVideoElement) => el.readyState >= 2 && !el.seeking && el.currentTime > 0,
        ),
      )
      .toBe(true);
    await expect(current.getByRole("link", { name: "録画を大きく開く" })).toHaveAttribute(
      "href",
      (await video.getAttribute("src"))!,
    );
    const reference =
      name === "カード外の余白" ? demo.getByRole("region", { name: "README の説明" }) : expected;
    await expect(reference.locator("dd")).toHaveText([...wanted]);
    await expect(demo.locator(".move-rule")).toBeVisible();
  }
  await demo.getByRole("link", { name: "ドラッグ中の Esc" }).click();
  await demo.getByRole("button", { name: "コメント", exact: true }).click();
  await expect(expected.locator(".comment-pin")).toHaveCount(1);
  await expect(current.locator("video")).toHaveAttribute("src", /escape-comment\.mp4$/);
  await demo.getByRole("button", { name: /開始$/ }).click();
  await expect(current.locator("dd")).toHaveText("0 px");
  await demo.getByRole("button", { name: /移動$/ }).click();
  await expect(current.locator("dd")).toHaveText("+36 px");
  await expect(expected.locator("dd")).toHaveText("+36 px");
  await demo.getByRole("button", { name: /Esc$/ }).click();
  await expect(expected.locator("dd")).toHaveText("0 px");
  await expect
    .poll(() => current.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeCloseTo(chapters["escape-comment"][2].at, 2);
});

test("replay resumes, pauses and stays within a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?annotation-move-demo#foreign");
  const steps = page.getByRole("group", { name: "操作ステップ" });
  await page.getByRole("button", { name: "操作を再生" }).click();
  await expect(steps.locator('[aria-current="step"]')).toContainText("開始");
  await expect(steps.locator('[aria-current="step"]')).toContainText("移動");
  await page.getByRole("button", { name: "一時停止" }).click();
  await expect(page.locator("video")).toHaveJSProperty("paused", true);
  await expect(page.getByRole("button", { name: "操作を再生" })).toBeVisible();
  await page.getByRole("button", { name: "操作を再生" }).click();
  await expect(steps.locator('[aria-current="step"]')).toContainText("確定", { timeout: 10000 });
  await expect(page.getByRole("button", { name: "操作を再生" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("combobox", { name: "再生するケース" }).selectOption("margin");
  await expect(page.getByRole("heading", { name: "カード外の余白" })).toBeVisible();
});

test("the Scope gallery opens the 7-card visual comparison board with compare, interactive sandbox, and real Playwright footage", async ({
  page,
}) => {
  await page.goto("/?workspaces");
  await page.getByRole("link", { name: "注釈の移動デモ を開く", exact: true }).click();
  await expect(page).toHaveURL(/review=annotation-move/);
  await expect(page.getByRole("switch", { name: "注釈モード" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(page.locator(".candidate")).toHaveCount(7);

  // Inspect Card A (BUG #1: concurrent 2-tab move)
  const firstFrame = page.frameLocator(".preview-window iframe").first();
  await expect(firstFrame.getByRole("heading", { name: "2タブで同時に移動" })).toBeVisible();
  await expect(firstFrame.locator(".amc-callout.bad")).toContainText("タブBの +48px");
  await expect(firstFrame.locator(".amc-callout.good")).toContainText("#1-2 (+48px) を保持");

  // Switch to interactive sandbox tab and verify toggle + trigger
  await firstFrame.getByRole("tab", { name: "自分で試す" }).click();
  await expect(firstFrame.getByRole("button", { name: /タブBで #1-2/ })).toBeVisible();

  // Switch to real Playwright recording tab
  await firstFrame.getByRole("tab", { name: "実機録画" }).click();
  await expect(firstFrame.locator("video")).toHaveJSProperty("videoWidth", 1440);

  // Live self-review board URL also stays accessible
  await page.goto("/?review=scope&demo=annotation-move");
  const candidate = page.locator(".candidate:visible");
  await expect(
    candidate.frameLocator("iframe").getByRole("heading", { name: "ワークスペース", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "移動の検証" })).toBeVisible();
});
