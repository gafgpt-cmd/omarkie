// A note's identity is its id, not the spelling of its path. A vault synced between Linux and macOS
// holds the composed (NFC) path in the store while the disk hands the file back decomposed (NFD).
// The glass must be found under either spelling, and the note must not be reported as lost.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const nfd = "Fluoroscopi\u0301a.md", nfc = nfd.normalize("NFC");

// Glass is added under the composed name, then the disk shows the same file decomposed.
async function composedThenDecomposed() {
  assert.notEqual(nfd, nfc);
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-path-normalization-"));
  scratch.push(root);
  const environment = { vault: path.join(root, "vault"), data: path.join(root, "app-data"), cache: path.join(root, "cache") };
  await mkdir(environment.vault, { recursive: true });
  await mkdir(environment.data, { recursive: true });
  await writeFile(path.join(environment.vault, nfc), "# Fluoroscopia\n\nDose.\n");
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  try { await service.request({ action: "add", note: nfc, magnet: "m-accent", text: "accent pin" }); }
  finally { await service.close(); }
  await rename(path.join(environment.vault, nfc), path.join(environment.vault, nfd));
  return environment;
}

const texts = async (service, note) => (await service.request({ action: "list", note })).magnets.map(magnet => magnet.fields.text).sort();

test("glass stored under the composed path is found when the disk name is decomposed", async () => {
  const environment = await composedThenDecomposed();
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  try {
    assert.deepEqual(await texts(service, nfd), ["accent pin"]);
    assert.deepEqual(await texts(service, nfc), ["accent pin"]);
    await service.request({ action: "add", note: nfd, magnet: "m-second", text: "second pin" });
    assert.equal(service.currentNotes().length, 1, "one note, not one per spelling");
    assert.deepEqual(await texts(service, nfc), ["accent pin", "second pin"]);
  } finally { await service.close(); }
});

test("a scan does not report the decomposed note as lost", async () => {
  const environment = await composedThenDecomposed();
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: environment.cache, appData: environment.data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  try {
    await sync.start();
    await sync.whenIdle();
    assert.deepEqual(sync.lost, [], "the note is on disk");
    assert.equal(service.currentNotes().length, 1);
    assert.deepEqual(await texts(service, nfd), ["accent pin"]);
  } finally { await sync.close(); await service.close(); }
});
