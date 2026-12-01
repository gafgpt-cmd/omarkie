// A vault whose glass store lives in app data keeps its switches there too. The watcher that follows
// the switch for the window must read it the same way: a change in the vault folder is no reason to
// broadcast "off" while the saved switch says "on".
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { readGlass, watchGlass, writeGlass } from "../electron/glass-state.mjs";
import { lockDirectory, unlockDirectory } from "./readonly-dir.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("a note saved in a vault with an outside store does not broadcast the overlay off", { skip: process.getuid?.() === 0 && "root ignores read-only file modes" }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-watch-outside-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), appData = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(appData, { recursive: true });
  await writeFile(path.join(folder, "note.md"), "# Note\n\nText.\n");
  // A read-only vault opens its store in app data, and the store stays there once the vault is writable again.
  await lockDirectory(folder, 0o500);
  let service;
  try {
    service = await new GlassService({ root: folder, appData, device: "state-device" }).open();
    await service.initialize();
    assert.equal(service.mode, "outside", "the read-only vault runs on the app data store");
  } finally {
    await unlockDirectory(folder, 0o700);
    await service?.close().catch(() => {});
  }
  await writeGlass(folder, true, { appData });
  assert.equal(await readGlass(folder, { appData }), true);

  const seen = [];
  const close = watchGlass(folder, visible => seen.push(visible), { appData });
  try {
    // The watcher arms asynchronously; saving the note again shows when it listens.
    for (let wait = 0; !seen.length && wait < 500; wait += 1) {
      if (wait % 10 === 0) await writeFile(path.join(folder, "note.md"), `# Note\n\nText, saved ${wait}.\n`);
      await sleep(20);
    }
    assert.ok(seen.length, "the watcher reported after the note was saved");
    assert.deepEqual([...new Set(seen)], [true], `every broadcast matches the saved switch (${seen.join(", ")})`);
  } finally { await close(); }
});
