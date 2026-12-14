import { spawn } from "node:child_process";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const desktopTests = [
  "tests/desktop.mjs",
  "tests/shell-regressions-desktop.mjs",
  "tests/glass-regressions-desktop.mjs",
  "tests/glass-ui-regressions-desktop.mjs",
  "tests/glass-study-desktop.mjs",
  "tests/fold-view-regressions-desktop.mjs",
  "tests/fold-estudio-desktop.mjs",
  "tests/fold-proof-core2-desktop.mjs",
  "tests/quick-review-desktop.mjs",
  "tests/tutor-bridge-desktop.mjs",
  "tests/concepts-desktop.mjs",
  "tests/study-up-tutor-desktop.mjs",
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.OMARKIE_RENDERER_COVERAGE) throw new Error("Run through scripts/coverage.mjs to collect renderer coverage");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const hook = fileURLToPath(new URL("./coverage-hooks.mjs", import.meta.url));
  for (const test of desktopTests) {
    console.log(`coverage desktop: ${test}`);
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", hook, test], { cwd: root, env: process.env, stdio: "inherit" });
      child.once("error", reject);
      child.once("exit", (status, signal) => resolve(status ?? 128 + constants.signals[signal]));
    });
    if (code !== 0) { process.exitCode = code; break; }
  }
}
