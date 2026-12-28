// Intent: the note graph covers every note in the vault, with a filter and a view around the open note.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import fc from "fast-check";
import { wholeVault } from "../electron/document-workflows.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { referenceIndex } from "../shared/references.mjs";
import { around, filterOf, graphOf, neighbours } from "../src/vaultGraph.ts";

const modes = process.platform !== "win32" && process.getuid() !== 0;

async function vault(t, notes) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-graph-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  return opened(root, "vault", notes);
}
async function opened(root, name, notes) {
  const folder = path.join(root, name);
  await mkdir(folder, { recursive: true });
  for (const directory of new Set(Object.keys(notes).map(relative => path.dirname(path.join(folder, relative))))) await mkdir(directory, { recursive: true });
  await Promise.all(Object.entries(notes).map(([relative, content]) => writeFile(path.join(folder, relative), content)));
  const store = new DocumentStore(path.join(root, "session"));
  await store.scan(folder);
  return { root, folder, store };
}
const drawn = whole => graphOf(referenceIndex({ notes: whole.notes, assets: [], truncated: false }, {}));

test("every note of a folder is in the graph exactly once, whatever its folders, names and links", async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-graph-rule-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  // The same few names repeat across folders, so links are often ambiguous, broken or to the note itself.
  const place = fc.record({
    folders: fc.array(fc.constantFrom("Sedación", "Week 1", "a.b", "图"), { maxLength: 12 }),
    name: fc.constantFrom("Dolor crónico", "Index", "index 2", "Résumé", "C# notes", "笔记", "100%"),
    extension: fc.constantFrom(".md", ".markdown"),
  }).map(({ folders, name, extension }) => [...folders, name + extension].join("/"));
  const content = fc.array(fc.constantFrom("[[Index]]", "[[Dolor crónico|pain]]", "[[Missing]]", "![[笔记]]", "[r](Index.md)", "#tag", "---\naliases: [Index]\n---"), { maxLength: 5 }).map(lines => lines.join("\n\n"));
  let run = 0;
  await fc.assert(fc.asyncProperty(fc.uniqueArray(fc.tuple(place, content), { maxLength: 25, selector: ([relative]) => relative }), async entries => {
    const { store } = await opened(root, `vault-${run++}`, Object.fromEntries(entries));
    const whole = await wholeVault(store);
    assert.deepEqual(drawn(whole).notes.map(note => note.relative).sort(), entries.map(([relative]) => relative).sort());
    assert.deepEqual([whole.truncated, whole.unread], [false, 0]);
  }), { seed: 147, numRuns: 60 });
});

test("a vault of 1,250 notes is listed whole, and a note past the folder listing's 1,000 opens from the graph", async t => {
  const names = Array.from({ length: 1250 }, (_, at) => `Week ${1 + Math.floor(at / 100)}/Lecture ${at + 1}.md`);
  const { store } = await vault(t, Object.fromEntries(names.map(name => [name, `# ${name}\n`])));
  const listing = new Set(store.fileTokens.values()), whole = await wholeVault(store);
  assert.equal(drawn(whole).notes.length, 1250);
  const beyond = whole.notes.find(note => !listing.has(note.path));
  assert.equal((await store.openToken(beyond.token)).path, beyond.path);
});

test("a note that cannot be read keeps its place in the graph and is counted", { skip: !modes }, async t => {
  const { folder, store } = await vault(t, { "Airway.md": "[[Locked]]\n", "Locked.md": "[[Airway]]\n" });
  await chmod(path.join(folder, "Locked.md"), 0o000);
  const whole = await wholeVault(store);
  assert.deepEqual(drawn(whole).notes.map(note => note.relative).sort(), ["Airway.md", "Locked.md"]);
  assert.equal(whole.unread, 1);
});

test("notes listed for one folder no longer open after another folder is chosen", async t => {
  const { root, store } = await vault(t, { "Private.md": "# Private\n" });
  const [{ token }] = (await wholeVault(store)).notes, other = path.join(root, "other");
  await mkdir(other);
  await store.scan(other);
  await assert.rejects(store.openToken(token));
});

test("the view around the open note follows links both ways, as far as asked", () => {
  // Airway - Sedation - Doses - Renal, and Travel linked to nothing.
  const note = (relative, content) => ({ token: relative, relative, content });
  const graph = drawn({ notes: [note("Airway.md", "[[Sedation]]"), note("Sedation.md", "[[Airway]] and [[Doses]]"), note("Doses.md", ""), note("Renal.md", "[[Doses]]"), note("Travel.md", "")] });
  const names = steps => around(neighbours(graph), 2, steps).map(place => graph.notes[place].relative);
  assert.deepEqual(names(1), ["Sedation.md", "Doses.md", "Renal.md"]);
  assert.deepEqual(names(2), ["Airway.md", "Sedation.md", "Doses.md", "Renal.md"]);
  assert.deepEqual(names(3), names(2));
});

test("the filter needs every word, ignores case and accents, and # looks at tags only", () => {
  const note = { token: "1", relative: "Sedación/Dosis pediátrica.md", aliases: ["Children's doses"], tags: ["farmacología/iv"] };
  const found = query => filterOf(query)(note);
  assert.deepEqual(["", "sedacion", "PEDIATRICA dosis", "children", "#farmacologia"].map(found), [true, true, true, true, true]);
  assert.deepEqual(["dosis adulto", "#dosis"].map(found), [false, false]);
});
