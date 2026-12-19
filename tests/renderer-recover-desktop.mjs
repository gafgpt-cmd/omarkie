import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { appReady } from "./app-readiness.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// A renderer that dies leaves a blank window. The app says why, loads the note again by itself,
// stops retrying a renderer that keeps dying, and still quits clean.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-renderer-recover-")));
const vault = path.join(home, "vault"), file = path.join(vault, "ward.md"), log = path.join(home, "debug.log");
const source = "# Ward Guide\n\nMonitor serum potassium every six hours.\n";
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: "ward.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_DEBUG_LOG: log });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const child = app.process(), exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
const events = async name => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(line => line.split(" ").slice(1).join(" ").startsWith(name)).length;
// Read from the main process: the test's own page handle does not survive the crash.
const heading = () => app.evaluate(({ BrowserWindow }) => {
  const contents = BrowserWindow.getAllWindows()[0]?.webContents;
  if (!contents || contents.isCrashed()) return "crashed";
  return contents.executeJavaScript('document.querySelector(".document-editor:not([hidden]) .rich-document h1")?.textContent ?? ""').catch(() => "");
});
const crash = () => app.evaluate(({ BrowserWindow }) => { process.kill(BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(), "SIGKILL"); });
let closed = false;
try {
  const page = await app.firstWindow();
  await appReady(app, page);
  assert.equal(await heading(), "Ward Guide");

  for (let round = 1; round <= 3; round++) {
    await crash();
    await expect.poll(() => events("renderer gone"), { timeout: 60_000 }).toBe(round);
    await expect.poll(heading, { timeout: 60_000, message: `the note must be back after renderer death ${round}` }).toBe("Ward Guide");
  }
  assert.equal(await events("renderer reload"), 3);

  // The fourth death inside a minute is not retried: no reload loop on a renderer that cannot stay up.
  await crash();
  await expect.poll(() => events("renderer gone"), { timeout: 60_000 }).toBe(4);
  assert.equal(await events("renderer reload"), 3);
  assert.equal(await heading(), "crashed");

  // The window with the dead renderer still closes and the app exits clean.
  closed = true;
  await app.evaluate(({ app }) => { app.quit(); }).catch(() => {});
  const status = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve({ hung: true }), 30_000))]);
  if (status.hung) { child.kill("SIGKILL"); await exited; }
  assert.deepEqual(status, { code: 0, signal: null }, "quit with a dead renderer must exit clean");
  console.log("renderer recover desktop: ok (three renderer deaths reloaded the note, the fourth is left alone, quit is clean)");
} finally {
  if (!closed) await closeElectron(app).catch(() => {});
  await rm(home, { recursive: true, force: true });
}
