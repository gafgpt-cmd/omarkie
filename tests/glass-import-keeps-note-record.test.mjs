// Importing a bundle back into a vault that already holds the note's record must not cost the note
// its identity: the bundle row reuses the source record's device and clock with another path or id,
// and two payloads under one op id are both quarantined on the next open.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { exportGlassNote, importGlassBundle } from "../electron/glass-export.mjs";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function vault(files) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-import-record-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(data, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(folder, name), content);
  return { root, folder, data };
}

const open = environment => new GlassService({ root: environment.folder, appData: environment.data, device: "test-device" }).open();
const texts = async (service, note) => (await service.request({ action: "list", note })).magnets.map(magnet => magnet.fields.text);

test("a bundle of a renamed note imports back without dropping the note", async () => {
  const environment = await vault({ "map.md": "# Map\n\nContour lines.\n" });
  const first = await open(environment);
  try {
    await first.request({ action: "add", note: "map.md", text: "steep slope" });
    await rename(path.join(environment.folder, "map.md"), path.join(environment.folder, "atlas.md"));
    await first.recordMove(first.currentNotes().find(note => note.path === "map.md"), "atlas.md", { title: "atlas" });
    assert.deepEqual(await texts(first, "atlas.md"), ["steep slope"]);
  } finally { await first.close(); }

  const exported = await exportGlassNote({ root: environment.folder, note: "atlas.md", mode: "bundle", out: path.join(environment.root, "out"), appData: environment.data });
  const imported = await importGlassBundle({ root: environment.folder, bundle: exported.out, appData: environment.data });
  assert.equal(imported.note, "atlas.md");

  const second = await open(environment);
  try {
    assert.deepEqual(second.currentNotes().map(note => note.path), ["atlas.md"], "the vault still knows its note");
    assert.deepEqual(await texts(second, "atlas.md"), ["steep slope"]);
  } finally { await second.close(); }
});

test("a bundle imported beside an edited note leaves the original note's glass in place", async () => {
  const environment = await vault({ "map.md": "# Map\n\nContour lines.\n" });
  const first = await open(environment);
  try { await first.request({ action: "add", note: "map.md", text: "steep slope" }); }
  finally { await first.close(); }
  const exported = await exportGlassNote({ root: environment.folder, note: "map.md", mode: "bundle", out: path.join(environment.root, "out"), appData: environment.data });
  // The page changes after the export, so the import lands as a copy with its own note id.
  await writeFile(path.join(environment.folder, "map.md"), "# Map\n\nContour lines, edited.\n");
  const imported = await importGlassBundle({ root: environment.folder, bundle: exported.out, appData: environment.data });
  assert.equal(imported.note, "map (imported).md");

  const second = await open(environment);
  try {
    assert.deepEqual(second.currentNotes().map(note => note.path).sort(), ["map (imported).md", "map.md"]);
    assert.deepEqual(await texts(second, "map.md"), ["steep slope"], "the original note keeps its glass");
    assert.deepEqual(await texts(second, "map (imported).md"), ["steep slope"], "the copy shows the bundled glass");
  } finally { await second.close(); }
});
