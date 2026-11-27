import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const jar = process.env.TLA2TOOLS_JAR;
if (!jar) {
  console.error("Set TLA2TOOLS_JAR to the path of tla2tools.jar.");
  process.exit(1);
}
const models = [
  { cfg: "model/Review.cfg", tla: "model/Review.tla" },
  { cfg: "model/WebSocketHub.cfg", tla: "model/WebSocketHub.tla" },
];
const work = mkdtempSync(join(tmpdir(), "scope-tlc-"));
try {
  for (const { cfg, tla } of models) {
    const run = spawnSync(
      "java",
      [
        "-XX:+UseParallelGC",
        "-cp",
        jar,
        "tlc2.TLC",
        "-workers",
        "auto",
        "-metadir",
        work,
        "-config",
        cfg,
        tla,
      ],
      { stdio: "inherit" },
    );
    if (run.error) console.error(run.error.message);
    if ((run.status ?? 1) !== 0) {
      process.exitCode = run.status ?? 1;
      break;
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
