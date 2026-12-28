import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// A process that outlives Electron while holding its stdout and stderr, like a Chromium helper left behind on CI,
// keeps Playwright's app.close() waiting forever. closeElectron must still return and leave nothing running.
const tmp = await mkdtemp(path.join(os.tmpdir(), "omarkie-teardown-"));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: tmp, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
await app.firstWindow();
const main = app.process();
const holder = await app.evaluate(() => process.getBuiltinModule("node:child_process")
  .spawn("sleep", ["300"], { stdio: ["ignore", "inherit", "inherit"] }).pid);
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
try {
  const grace = 2000, started = Date.now();
  await closeElectron(app, grace);
  assert.notEqual(main.exitCode ?? main.signalCode, null, "Electron exited");
  assert.ok(Date.now() - started >= grace, "app.close() alone stayed stuck on the held output");
  // A killed process closes its output before the system drops its pid, so closeElectron can return in between.
  // The holder itself would run for 300 s: only a kill makes it go within this wait.
  await expect.poll(() => alive(holder), { message: "the process holding Electron's output is gone", timeout: 5000 }).toBe(false);
  console.log("PASS: closeElectron returns when a leftover helper holds Electron's output");
} finally {
  if (alive(holder)) process.kill(holder, "SIGKILL");
}
