import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { appReady } from "./app-readiness.mjs";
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

// The user's request: when a close hangs, the log says which wait on quit never ended. Here the native file watcher
// never answers its unsubscribe, so the app cannot quit; the index worker and Glass storage wait behind it.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-teardown-"))), vault = path.join(home, "vault"), file = path.join(vault, "ward.md");
const content = "# Ward Guide\n\nA lever multiplies force.\n";
await mkdir(vault);
await writeFile(file, content);
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault, documents: [
  { id: "fixture", path: file, name: "ward.md", content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }));
const stuckEnv = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete stuckEnv.OMARKIE_DEV_URL; delete stuckEnv.ELECTRON_RUN_AS_NODE;
const stuck = await electron.launch({ args: [process.cwd(), ...headlessArguments], env: stuckEnv });
const stuckMain = stuck.process(), warn = console.warn;
try {
  assert.equal((await appReady(stuck, await stuck.firstWindow())).glass, "ready");
  await stuck.evaluate((_, checkout) => {
    const require = process.getBuiltinModule("node:module").createRequire(checkout);
    require("@parcel/watcher");
    // The app's own subscription calls this native binding.
    const binding = Object.values(require.cache).find(({ filename }) => /watcher[^/\\]*\.node$/.test(filename)).exports;
    binding.unsubscribe = () => new Promise(() => {});
  }, path.join(process.cwd(), "package.json"));
  let logged = "";
  console.warn = line => { warn(line); logged += line; };
  const closing = closeElectron(stuck);
  await expect.poll(() => logged, { message: "the unfinished wait is logged", timeout: 30_000 }).toMatch(/quit waits that never ended: file watcher; ended: .*Glass start/);
  assert.equal(stuckMain.exitCode, null, "Electron is still running");
  stuckMain.kill("SIGKILL");
  await closing;
  console.log("PASS: a close that hangs names the wait on quit that never ended");
} finally {
  console.warn = warn;
  stuckMain.kill("SIGKILL");
}
