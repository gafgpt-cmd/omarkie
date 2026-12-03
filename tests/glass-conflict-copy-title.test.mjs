// Sync conflict copies are grouped by journal id. A note title may carry its own ` ~word `
// ("Costs ~2024 draft"), and two such notes are two journals, not one journal and its copy.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function vault(files) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-conflict-title-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(data, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(folder, name), content);
  return { folder, data, glass: path.join(folder, ".omarkie", "glass"), merged: path.join(folder, ".omarkie", "merged") };
}

const open = environment => new GlassService({ root: environment.folder, appData: environment.data, device: "test-device" }).open();
const texts = async (service, note) => (await service.request({ action: "list", note })).magnets.map(magnet => magnet.fields.text).sort();

const costs = "Costs ~2024 draft.md", sales = "Sales ~2024 draft.md";

async function twoNotes() {
  const environment = await vault({ [costs]: "# Costs\n\nRent and power.\n", [sales]: "# Sales\n\nShop and fairs.\n" });
  const service = await open(environment);
  try {
    await service.request({ action: "add", note: costs, text: "costs pin" });
    await service.request({ action: "add", note: sales, text: "sales pin" });
  } finally { await service.close(); }
  return environment;
}

test("two notes whose titles share a ` ~word ` keep their own journals", async () => {
  const environment = await twoNotes();
  const journals = (await readdir(environment.glass)).sort();
  assert.equal(journals.length, 2, "one journal per note");
  const service = await open(environment);
  try {
    assert.deepEqual(await texts(service, costs), ["costs pin"]);
    assert.deepEqual(await texts(service, sales), ["sales pin"]);
    assert.deepEqual((await readdir(environment.glass)).sort(), journals, "neither journal was taken for a conflict copy");
    assert.deepEqual(await readdir(environment.merged).catch(() => []), []);
  } finally { await service.close(); }
});

test("a real conflict copy of such a note is absorbed into that note only", async () => {
  const environment = await twoNotes();
  const journal = (await readdir(environment.glass)).find(name => name.startsWith("Costs "));
  const copy = journal.replace(/\.jsonl$/, ".sync-conflict-20260301-101530-LAPTOPA.jsonl");
  const remote = { op: "set", magnetId: "m-remote", field: "text", value: "remote pin", hlc: "18f00000000-0", device: "other-device" };
  const canonical = await readFile(path.join(environment.glass, journal), "utf8");
  await writeFile(path.join(environment.glass, copy), `${canonical}${JSON.stringify(remote)}\n`);
  const service = await open(environment);
  try {
    assert.deepEqual(await texts(service, costs), ["costs pin", "remote pin"]);
    assert.deepEqual(await texts(service, sales), ["sales pin"]);
    assert.equal(await readFile(path.join(environment.glass, journal), "utf8"), canonical, "reading the union leaves the canonical file untouched");
    assert.deepEqual(await readdir(environment.merged).catch(() => []), [], "reading does not move conflict copies");
    assert.ok((await readdir(environment.glass)).includes(copy), "the copy remains until a genuine mutation");
    await service.request({ action: "add", note: costs, text: "new pin" });
    assert.deepEqual(await texts(service, costs), ["costs pin", "new pin", "remote pin"]);
    assert.deepEqual(await readdir(environment.merged), [copy], "only the copy is set aside");
    assert.equal((await readdir(environment.glass)).length, 2, "both journals stay");
  } finally { await service.close(); }
});

test("a reader keeps the note's own journal when a copy under another title has the same id", async () => {
  const environment = await twoNotes();
  const journal = (await readdir(environment.glass)).find(name => name.startsWith("Costs "));
  const id = / ~([a-z0-9]{4,32})\.jsonl$/.exec(journal)[1];
  const remote = { op: "set", magnetId: "m-remote", field: "text", value: "remote pin", hlc: "18f00000000-0", device: "other-device" };
  await writeFile(path.join(environment.glass, `Zeta ~${id}.jsonl`), `${JSON.stringify(remote)}\n`);
  const service = await open(environment);
  try {
    assert.deepEqual(await texts(service, costs), ["costs pin", "remote pin"]);
    assert.deepEqual(await texts(service, sales), ["sales pin"]);
  } finally { await service.close(); }
});
