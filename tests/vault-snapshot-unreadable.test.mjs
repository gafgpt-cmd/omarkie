import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { vaultSnapshot } from "../electron/document-workflows.mjs";
import { DocumentStore } from "../electron/store.mjs";

// Windows has no ":" in file names and no mode bits; root reads through them.
const posix = process.platform !== "win32", modes = posix && process.getuid() !== 0;

async function vault(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-snapshot-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "vault");
  await mkdir(path.join(folder, "figures"), { recursive: true });
  await writeFile(path.join(folder, "alpha.md"), "# Alpha\n\n![](figures/plot.png)\n");
  await writeFile(path.join(folder, "beta.md"), "# Beta\n");
  await writeFile(path.join(folder, "figures", "plot.png"), "synthetic image");
  const store = new DocumentStore(path.join(root, "session"));
  await store.scan(folder);
  return { folder, store };
}
const names = snapshot => snapshot.notes.map(note => note.relative).sort();

test("a readable vault is a complete inventory", async t => {
  const { store } = await vault(t);
  const snapshot = await vaultSnapshot(store);
  assert.deepEqual(names(snapshot), ["alpha.md", "beta.md"]);
  assert.deepEqual(snapshot.assets, [{ relative: "figures/plot.png" }]);
  assert.equal(snapshot.truncated, false);
});

test("a note named with a colon is included in the inventory on POSIX", { skip: !posix }, async t => {
  const { folder, store } = await vault(t);
  await writeFile(path.join(folder, "Lecture 1: Intro.md"), "# Lecture\n");
  const snapshot = await vaultSnapshot(store);
  assert.deepEqual(names(snapshot), ["Lecture 1: Intro.md", "alpha.md", "beta.md"]);
  assert.deepEqual(snapshot.assets, [{ relative: "figures/plot.png" }]);
  assert.equal(snapshot.truncated, false);
  const chapters = await vaultSnapshot(store, true);
  assert.deepEqual(names(chapters), ["Lecture 1: Intro.md", "alpha.md", "beta.md"]);
  assert.equal(chapters.truncated, false);
});

test("a note without read permission leaves the other notes listed and the inventory marked incomplete", { skip: !modes }, async t => {
  const { folder, store } = await vault(t);
  const locked = path.join(folder, "locked.md");
  await writeFile(locked, "# Locked\n");
  await chmod(locked, 0o000);
  t.after(() => chmod(locked, 0o600).catch(() => {}));
  let snapshot;
  try { snapshot = await vaultSnapshot(store); } catch (error) {
    if (error?.code === "EACCES") assert.fail("unreadable note aborted vaultSnapshot with permission error");
    throw error;
  }
  assert.deepEqual(names(snapshot), ["alpha.md", "beta.md"]);
  assert.equal(snapshot.truncated, true);
});

test("a folder without read permission leaves the rest of the vault listed and the inventory marked incomplete", { skip: !modes }, async t => {
  const { folder, store } = await vault(t);
  const locked = path.join(folder, "private");
  await mkdir(locked);
  await chmod(locked, 0o000);
  t.after(() => chmod(locked, 0o700).catch(() => {}));
  let snapshot;
  try { snapshot = await vaultSnapshot(store); } catch (error) {
    if (error?.code === "EACCES") assert.fail("unreadable folder aborted vaultSnapshot with permission error");
    throw error;
  }
  assert.deepEqual(names(snapshot), ["alpha.md", "beta.md"]);
  assert.deepEqual(snapshot.assets, [{ relative: "figures/plot.png" }]);
  assert.equal(snapshot.truncated, true);
});
