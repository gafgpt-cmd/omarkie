// The window follows the vault's Glass file through a watcher. A switch saved while the watcher moves
// from `.omarkie` to the new glass folder must still be broadcast, or the overlay sticks on after it was turned off.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { glassFile, readGlass, watchGlass, writeGlass, writeGlassSettings, writeShared } from "../electron/glass-state.mjs";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("a switch saved while the watcher re-arms on the glass folder is still broadcast", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-watch-"));
  const settings = path.join(root, ".omarkie");
  await mkdir(settings);
  await writeFile(path.join(settings, "settings.json"), JSON.stringify({ version: 1, vaultId: "watch-vault-123", mode: "inside" }));
  const seen = [];
  let saved = false;
  // Glass is turned off right after the first broadcast reports it on: the watcher still sits on
  // `.omarkie`, which sees no change inside the glass folder, and has not armed that folder yet.
  const close = watchGlass(root, visible => {
    seen.push(visible);
    if (visible && !saved) {
      saved = true;
      writeFileSync(glassFile(root), `${JSON.stringify({ version: 1, visible: false, neverOnline: false, shared: false })}\n`);
    }
  });
  try {
    // The watcher arms asynchronously; a change in `.omarkie` shows when it listens.
    for (let wait = 0; !seen.length && wait < 100; wait += 1) {
      if (wait % 10 === 0) await writeFile(path.join(settings, `armed-${wait}`), "");
      await sleep(20);
    }
    assert.deepEqual(seen, [false], "the watcher listens on .omarkie before Glass is turned on");
    await writeGlass(root, true);
    for (let wait = 0; !(saved && seen.at(-1) === false) && wait < 100; wait += 1) await sleep(20);
    assert.ok(saved, "the watcher reported the switch turning on");
    assert.equal(await readGlass(root), false);
    assert.equal(seen.at(-1), false, `the last broadcast matches the saved switch (${seen.join(", ")})`);
  } finally {
    await close();
  }
});

test("a running fresh vault follows external preferences in app data without creating a vault store", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-prefs-watch-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data");
  await mkdir(root); await mkdir(appData);
  const seen = [];
  const close = watchGlass(root, (_visible, settings) => seen.push(settings), { appData });
  try {
    const saved = await writeGlassSettings(root, { visible: true }, { appData });
    for (let wait = 0; !seen.at(-1)?.visible && wait < 100; wait++) await sleep(10);
    assert.equal(seen.at(-1)?.visible, true, "the app-data registry creation is observed");
    assert.ok(seen.at(-1).order > saved.order, `news read after a write counts as newer than its answer (${seen.at(-1).order}, ${saved.order})`);
    await writeShared(root, true, { appData });
    for (let wait = 0; !seen.at(-1)?.shared && wait < 100; wait++) await sleep(10);
    assert.equal(seen.at(-1)?.shared, true, "later writes to the existing app-data preference file are observed");
    await writeGlass(root, false, { appData });
    for (let wait = 0; seen.at(-1)?.visible !== false && wait < 100; wait++) await sleep(10);
    assert.equal(seen.at(-1)?.visible, false);
    await assert.rejects(stat(path.join(root, ".omarkie")), error => error.code === "ENOENT");
  } finally { await close(); }
});
