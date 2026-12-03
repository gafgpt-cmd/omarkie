// Moving some notes out of a folder is not a folder rename. The notes that stayed keep their paths
// and their glass, whether the move is seen by a full scan or by a watcher batch.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const units = [0, 1, 2, 3, 4];

async function trackedFolder() {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-partial-folder-"));
  scratch.push(root);
  const environment = { vault: path.join(root, "vault"), data: path.join(root, "app-data"), cache: path.join(root, "cache") };
  await mkdir(path.join(environment.vault, "Old"), { recursive: true });
  await mkdir(environment.data, { recursive: true });
  for (const unit of units) await writeFile(path.join(environment.vault, `Old/Unit ${unit}.md`), `# Unit ${unit}\n\nUnique body ${unit}.\n`);
  const opened = await open(environment);
  for (const unit of units) await opened.service.request({ action: "add", note: `Old/Unit ${unit}.md`, kind: "note", text: `pin ${unit}` });
  await opened.sync.whenIdle();
  return { environment, ...opened };
}

async function open(environment) {
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: environment.cache, appData: environment.data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  await sync.start();
  await sync.whenIdle();
  return { service, sync };
}

async function moveTwo(environment) {
  await mkdir(path.join(environment.vault, "Archive"));
  for (const unit of [1, 2]) await rename(path.join(environment.vault, `Old/Unit ${unit}.md`), path.join(environment.vault, `Archive/Unit ${unit}.md`));
}

async function assertEveryNoteKeepsItsGlass(service, sync) {
  const expected = units.map(unit => `${unit === 1 || unit === 2 ? "Archive" : "Old"}/Unit ${unit}.md`);
  assert.deepEqual(service.currentNotes().map(note => note.path).sort(), [...expected].sort());
  assert.deepEqual(sync.lost, []);
  for (const [unit, note] of expected.entries())
    assert.deepEqual((await service.request({ action: "list", note })).magnets.map(magnet => magnet.fields.text), [`pin ${unit}`], note);
}

test("a watcher batch that moves two of five notes leaves the other three in place", async () => {
  const { environment, service, sync } = await trackedFolder();
  try {
    await moveTwo(environment);
    await sync.handleBatch([1, 2].flatMap(unit => [{ type: "delete", path: `Old/Unit ${unit}.md` }, { type: "create", path: `Archive/Unit ${unit}.md` }]));
    await sync.whenIdle();
    await assertEveryNoteKeepsItsGlass(service, sync);
  } finally { await sync.close(); await service.close(); }
});

test("a scan after two of five notes moved while the app was closed leaves the other three in place", async () => {
  const first = await trackedFolder();
  await first.sync.close();
  await first.service.close();
  await moveTwo(first.environment);
  const { service, sync } = await open(first.environment);
  try { await assertEveryNoteKeepsItsGlass(service, sync); }
  finally { await sync.close(); await service.close(); }
});
