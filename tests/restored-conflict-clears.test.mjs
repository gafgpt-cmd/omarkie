import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentStore } from "../electron/store.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-restored-conflict-clears-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const original = "# Original\n", draft = "# My draft\n", external = "# Changed by another program\n";

// A draft is left in the session, the file changes while the app is closed, the app restores.
async function restoredConflict() {
  const directory = await mkdtemp(path.join(scratch, "omarkie-restored-conflict-"));
  const file = path.join(directory, "note.md");
  await writeFile(file, original);
  const first = new DocumentStore(path.join(directory, "recovery"));
  const opened = await first.open(file);
  await first.persist({ documents: [{ ...opened, content: draft }], activeId: opened.id });
  await writeFile(file, external);
  const store = new DocumentStore(path.join(directory, "recovery"));
  const { documents: [record] } = await store.restore();
  assert.equal(record.conflict, true);
  await assert.rejects(store.save(record.id, record.content, undefined, false, { expectedHash: record.diskHash }), { code: "EXTERNAL_CHANGE" });
  assert.equal(await readFile(file, "utf8"), external);
  return { store, directory, file, record };
}

test("saving a copy out of a restored conflict leaves a copy that saves normally", async () => {
  const { store, directory, file, record } = await restoredConflict();
  const copy = path.join(directory, "copy.md");
  const saved = await store.save(record.id, record.content, copy);
  assert.ok(!saved.conflict);
  const next = draft + "\nA later edit\n";
  await store.save(record.id, next, undefined, false, { expectedHash: saved.diskHash });
  assert.equal(await readFile(copy, "utf8"), next);
  assert.equal(await readFile(file, "utf8"), external);
});

test("confirming the overwrite of a restored conflict ends the conflict", async () => {
  const { store, file, record } = await restoredConflict();
  const saved = await store.save(record.id, record.content, undefined, true);
  assert.equal(await readFile(file, "utf8"), draft);
  assert.ok(!saved.conflict);
  const next = draft + "\nA later edit\n";
  await store.save(record.id, next, undefined, false, { expectedHash: saved.diskHash });
  assert.equal(await readFile(file, "utf8"), next);
});

test("a restored conflict is over once the disk is back at the version the draft was based on", async () => {
  const { store, file, record } = await restoredConflict();
  await writeFile(file, original);
  assert.equal(await store.check(record.id, record.diskHash), null);
  await store.save(record.id, record.content, undefined, false, { expectedHash: record.diskHash });
  assert.equal(await readFile(file, "utf8"), draft);
});

test("accepting the disk version of a restored conflict lets the next edit save", async () => {
  const { store, file, record } = await restoredConflict();
  const change = await store.check(record.id, record.diskHash);
  const accepted = store.acceptDisk(record.id, change.content, change.diskHash);
  assert.ok(!accepted.conflict);
  const next = external + "\nA later edit\n";
  await store.save(record.id, next, undefined, false, { expectedHash: accepted.diskHash });
  assert.equal(await readFile(file, "utf8"), next);
});
