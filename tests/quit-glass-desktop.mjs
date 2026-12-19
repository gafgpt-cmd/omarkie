import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { prepareElectronApplication } from "../scripts/prepare-electron.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { appReady } from "./app-readiness.mjs";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { learning } from "./fold-desktop.mjs";

// Quitting the packaged app with a Glass close still in flight exits clean: the close finishes first,
// the last Glass write is on disk and the process is not aborted by a watcher unsubscribe cut mid-way.
const note = "# Ward Guide\n\nIntravenous furosemide relieves pulmonary congestion rapidly.\n";
const anchor = { version: 2, landmarks: [{ kind: "block", block: note.split("\n")[2], headings: ["Ward Guide"], line: 3 }] };
const sticky = text => ({ note: "ward.md", action: "add", magnet: "note-1", fields: { kind: "sticky", text, color: "yellow", x: 10, y: 10, w: 180, h: 120, anchor } });
const t = createTranslator("en");

await promisify(execFile)(process.execPath, ["scripts/icon.mjs"]);
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-quit-glass-")));
// Own application copy per run: shards share build/ and one shard's prepare would delete another's app.
const application = await prepareElectronApplication(process.platform === "win32" ? "windows" : process.platform, path.join(root, "application"));

// Every app started: one still running when a step fails is stopped before the cleanup, or deleting its
// folder under it fails and that error replaces the step's own.
const alive = new Set();
async function start(name) {
  const home = path.join(root, name), vault = path.join(home, "vault"), file = path.join(vault, "ward.md"), log = path.join(home, "debug.log");
  await mkdir(vault, { recursive: true });
  await writeFile(file, note, "utf8");
  const record = { id: "fixture", path: file, name: "ward.md", content: note, savedContent: note, diskHash: createHash("sha256").update(note).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_DEBUG_LOG: log, OMARKIE_TEST_GLASS_CLOSE_DELAY_MS: "1500" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await launch.launch({ args: [application, ...headlessArguments], env });
  const child = app.process(), exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  alive.add({ child, exited });
  const page = await app.firstWindow();
  assert.equal((await appReady(app, page)).glass, "ready", `${name}: Glass must be up before the quit`);
  return { app, child, exited, page, vault, log };
}

// The exit must come from the quit itself, with the Glass close finished: a killed or timed out run fails here.
async function quitClean(name, run, quit) {
  await quit();
  const status = await Promise.race([run.exited, new Promise(resolve => setTimeout(() => resolve({ hung: true }), 30_000))]);
  if (status.hung) { run.child.kill("SIGKILL"); await run.exited; }
  assert.deepEqual(status, { code: 0, signal: null }, `${name}: quit must exit clean`);
  const events = (await readFile(run.log, "utf8")).split("\n").map(line => line.split(" ").slice(1).join(" "));
  assert.ok(events.includes("glass closed"), `${name}: the process left before the Glass close finished:\n${events.join("\n")}`);
}

async function stored(vault) {
  const store = path.join(vault, ".omarkie"), texts = [];
  for (const entry of await readdir(store, { recursive: true, withFileTypes: true })) if (entry.isFile()) texts.push(await readFile(path.join(entry.parentPath, entry.name), "utf8").catch(() => ""));
  return texts.join("\n");
}

try {
  // A Glass write fired right before the window's own quit: the record lands and the writer lock is released.
  const pending = await start("pending-save");
  await quitClean("pending save", pending, () => pending.page.evaluate(request => { void window.desktop.glass(request); void window.desktop.closeWindow(); }, sticky("Weigh daily before round")).catch(() => {}));
  assert.ok((await stored(pending.vault)).includes("Weigh daily before round"), "the Glass write fired before the quit must be on disk");
  await assert.rejects(access(path.join(pending.vault, ".omarkie", "writer.lock")), { code: "ENOENT" }, "the Glass writer lock must be released at quit");

  // The free board open over the note, then the window's own quit.
  const board = await start("board");
  await board.page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await board.page.reload();
  await board.page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(board.page, t);
  await board.page.evaluate(async request => { const reply = await window.desktop.glass(request); if (!reply?.ok) throw new Error(reply?.error ?? "seed failed"); }, sticky("Check potassium"));
  const explode = board.page.locator(".explode-view");
  // X only listens once Learning mode has its reading context after the reload; the explode button is
  // enabled by that same context, so it says when one press is enough. The Layers chips hold it, shown or not.
  await expect(board.page.locator(".study-chips [data-explode-open]")).toBeEnabled();
  await board.page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await board.page.keyboard.press("x");
  await expect(explode).toHaveAttribute("data-ready", "true");
  // Under host load the explode layout keeps moving after data-ready; click only once the node stops moving.
  const exploded = explode.locator('.react-flow__node[data-id="a:note-1"]');
  await expect.poll(async () => {
    const before = JSON.stringify(await exploded.boundingBox());
    await board.page.waitForTimeout(150);
    return before === JSON.stringify(await exploded.boundingBox());
  }, { timeout: 15000 }).toBe(true);
  await exploded.click();
  await explode.locator("[data-explode-board]").click();
  await expect(board.page.locator(".canvas-shell")).toContainText("ward.canvas");
  await quitClean("open board", board, () => board.page.evaluate(() => { void window.desktop.closeWindow(); }).catch(() => {}));

  // A terminate signal from the desktop session. Windows has no such signal: a kill there is never a quit.
  if (process.platform !== "win32") {
    const signal = await start("signal");
    await quitClean("terminate signal", signal, () => { signal.child.kill("SIGTERM"); });
  }
  console.log("quit glass desktop: ok (pending save, open board and terminate signal all exit clean after the Glass close)");
} finally {
  await Promise.all([...alive].map(({ child, exited }) => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); return exited; }));
  await rm(root, { recursive: true, force: true });
}
