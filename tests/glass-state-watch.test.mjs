// The window follows the vault's Glass file through a watcher. A switch saved while the watcher moves
// from `.omarkie` to the new glass folder must still be broadcast, or the overlay sticks on after it was turned off.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { glassFile, readGlass, watchGlass, writeGlass } from "../electron/glass-state.mjs";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("a switch saved while the watcher re-arms on the glass folder is still broadcast", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-watch-"));
  const settings = path.join(root, ".omarkie");
  await mkdir(settings);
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
