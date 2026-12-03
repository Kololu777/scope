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
  { cfg: "model/Review.cfg", tla: "model/Review.tla", deadlock: true },
  { cfg: "model/WebSocketHub.cfg", tla: "model/WebSocketHub.tla", deadlock: true },
  { cfg: "model/CanvasUndo.cfg", tla: "model/CanvasUndo.tla", deadlock: false },
  { cfg: "model/PlaywrightEngine.cfg", tla: "model/PlaywrightEngine.tla", deadlock: true },
  { cfg: "model/BoardInitialization.cfg", tla: "model/BoardInitialization.tla", deadlock: true },
  { cfg: "model/SnapshotHistory.cfg", tla: "model/SnapshotHistory.tla", deadlock: false },
  { cfg: "model/ExportVerification.cfg", tla: "model/ExportVerification.tla", deadlock: true },
  { cfg: "model/InspectTool.cfg", tla: "model/InspectTool.tla", deadlock: true },
  { cfg: "model/GraphBoardMerge.cfg", tla: "model/GraphBoardMerge.tla", deadlock: false },
  { cfg: "model/DesktopFrameBridge.cfg", tla: "model/DesktopFrameBridge.tla", deadlock: true },
];
const work = mkdtempSync(join(tmpdir(), "scope-tlc-"));
try {
  for (const { cfg, tla, deadlock } of models) {
    const args = ["-XX:+UseParallelGC", "-cp", jar, "tlc2.TLC", "-workers", "auto"];
    if (!deadlock) args.push("-deadlock");
    args.push("-metadir", work, "-config", cfg, tla);
    const run = spawnSync("java", args, { stdio: "inherit" });
    if (run.error) console.error(run.error.message);
    if ((run.status ?? 1) !== 0) {
      process.exitCode = run.status ?? 1;
      break;
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
