import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { DocumentStore } from "../electron/store.mjs";

// A note opened on its own in a broad folder (home, Downloads): the folder lists only that note, nothing walks it.
const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function broad() {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-pinned-")));
  scratch.push(root);
  const home = path.join(root, "home");
  await mkdir(path.join(home, "sub"), { recursive: true });
  await writeFile(path.join(home, "note.md"), "# Note\n\nBody.\n");
  await writeFile(path.join(home, "sibling.md"), "# Sibling\n");
  await writeFile(path.join(home, "sub", "deep.md"), "# Deep\n");
  return { root, home, note: path.join(home, "note.md") };
}

test("a pinned folder lists only its pinned notes, keeps them on rescan and across a restart", async () => {
  const { root, home, note } = await broad();
  const store = new DocumentStore(path.join(root, "data"));
  const record = await store.open(note);
  const scanned = await store.scan(home, [note]);
  assert.equal(scanned.pinned, true);
  assert.deepEqual(scanned.files.map(file => file.name), ["note.md"]);
  assert.deepEqual((await store.scan()).files.map(file => file.name), ["note.md"], "a refresh keeps the pin");
  await store.persist({ documents: [record], activeId: record.id });
  const restored = new DocumentStore(path.join(root, "data"));
  await restored.restore();
  assert.deepEqual((await restored.scan()).files.map(file => file.name), ["note.md"], "a restart keeps the pin");
  const opened = await store.scan(home);
  assert.equal(opened.pinned, undefined, "opening the folder itself lists it whole");
  assert.deepEqual(opened.files.map(file => file.name).sort(), ["deep.md", "note.md", "sibling.md", "sub"]);
});

test("Glass indexes only the pinned note of a broad folder", async () => {
  const { root, home, note } = await broad();
  const data = path.join(root, "app-data");
  await mkdir(data);
  const service = await new GlassService({ root: home, appData: data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: path.join(root, "cache"), appData: data, watcherFactory: async () => ({ close() {} }), only: () => new Set([note]) });
  assert.deepEqual((await sync.walk()).map(entry => entry.path), ["note.md"]);
  await service.close();
});
