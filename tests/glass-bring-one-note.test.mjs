// `glass bring --note <note.md>` brings the known glass of that one note; the other offers stay offers.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function fixture(files, shared = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-bring-one-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = shared.data ?? path.join(root, "app-data"), cache = shared.cache ?? path.join(root, "cache");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(vault, name)), { recursive: true });
    await writeFile(path.join(vault, name), content);
  }
  return { vault, data, cache };
}

async function open(environment) {
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: environment.cache, appData: environment.data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  await sync.start();
  await sync.whenIdle();
  return { service, sync };
}

test("bring with a note brings that note's glass and leaves the other offer standing", async () => {
  const kerma = "# Kerma\n\nDose units.\n", dose = "# Dose\n\nAbsorbed energy per mass.\n";
  const source = await fixture({ "notes/Kerma.md": kerma, "notes/Dose.md": dose });
  const first = await open(source);
  try {
    await first.service.request({ action: "add", note: "notes/Kerma.md", kind: "note", text: "kerma pin" });
    await first.service.request({ action: "add", note: "notes/Dose.md", kind: "note", text: "dose pin" });
    await first.sync.whenIdle();
  } finally { await first.sync.close(); await first.service.close(); }

  const destination = await fixture({ "copied/Kerma.md": kerma, "copied/Dose.md": dose }, { data: source.data, cache: source.cache });
  const second = await open(destination);
  try {
    assert.equal(second.sync.offer?.count, 2, "both copies are offered their known glass");
    const result = await second.sync.bring({ note: "copied/Kerma.md" });
    await second.sync.whenIdle();
    assert.equal(result.brought.length, 1, "the named note is brought");
    const listed = async note => (await second.service.request({ action: "list", note })).magnets.map(magnet => magnet.fields.text);
    assert.deepEqual(await listed("copied/Kerma.md"), ["kerma pin"]);
    assert.deepEqual(await listed("copied/Dose.md"), [], "the other note was not asked for");
    assert.equal(second.sync.offer?.count, 1, "its offer is still there");
  } finally { await second.sync.close(); await second.service.close(); }
});
