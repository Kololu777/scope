import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const jar = process.env.TLA2TOOLS_JAR;
if (!jar) {
  console.error("Set TLA2TOOLS_JAR to the path of tla2tools.jar.");
  process.exit(1);
}
const work = mkdtempSync(join(tmpdir(), "scope-tlc-"));
try {
  const run = spawnSync(
    "java",
    [
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-metadir",
      work,
      "-config",
      "model/Review.cfg",
      "model/Review.tla",
    ],
    { stdio: "inherit" },
  );
  if (run.error) console.error(run.error.message);
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
