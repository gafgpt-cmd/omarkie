import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GitSync } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

// The app hands sync a resolved vault path, and a temp folder can be a symlink.
const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "omarkie-git-sync-local-changes-")));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
const tokenStub = { readToken: async () => null, hasToken: async () => false, keychain: () => ({ available: true, backend: "os", secure: true }) };

async function remote(t) {
  const root = await mkdtemp(path.join(scratch, "omarkie-git-local-"));
  const bare = path.join(root, "remote.git");
  git(root, "init", "--bare", bare);
  git(bare, "config", "http.receivepack", "true");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const server = await gitHttpServer(root);
  t.after(() => server.close());
  let count = 0;
  async function machine(files = {}) {
    count += 1;
    const vault = path.join(root, `vault-${count}`);
    await mkdir(vault, { recursive: true });
    for (const [name, content] of Object.entries(files)) await writeFile(path.join(vault, name), content);
    git(vault, "init", "-b", "main");
    git(vault, "config", "user.name", "Test");
    git(vault, "config", "user.email", "test@example.com");
    git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
    return { vault, sync: new GitSync({ root: vault, appData: path.join(root, `appdata-${count}`), tokenStore: tokenStub }) };
  }
  const pushed = name => git(bare, "show", `main:${name}`);
  return { machine, pushed };
}

test("a note created on this machine survives a merge with remote changes and is pushed", async t => {
  const { machine, pushed } = await remote(t);
  const a = await machine({ "one.md": "# One\n" });
  await a.sync.syncNow();
  const b = await machine();
  await b.sync.syncNow();
  await writeFile(path.join(a.vault, "one.md"), "# One\n\nedited on A\n");
  await a.sync.syncNow();

  await writeFile(path.join(b.vault, "new-on-b.md"), "# Brand new on B\n");
  const result = await b.sync.syncNow();

  assert.equal(result.state, "ok");
  assert.ok(existsSync(path.join(b.vault, "new-on-b.md")), "new local note survives merge");
  assert.equal(await readFile(path.join(b.vault, "new-on-b.md"), "utf8"), "# Brand new on B\n");
  assert.equal(await readFile(path.join(b.vault, "one.md"), "utf8"), "# One\n\nedited on A\n");
  assert.equal(pushed("new-on-b.md"), "# Brand new on B\n");
  assert.equal(pushed("one.md"), "# One\n\nedited on A\n");
  await a.sync.syncNow();
  assert.equal(await readFile(path.join(a.vault, "new-on-b.md"), "utf8"), "# Brand new on B\n");
});

test("the first sync of an existing vault against a non-empty remote keeps the local notes", async t => {
  const { machine, pushed } = await remote(t);
  const a = await machine({ "README.md": "# Remote readme\n" });
  await a.sync.syncNow();

  const b = await machine({ "mine.md": "# My local note\n", "second.md": "# Another local note\n" });
  const result = await b.sync.syncNow();

  assert.equal(result.state, "ok");
  assert.ok(existsSync(path.join(b.vault, "mine.md")), "local note survives first sync");
  assert.equal(await readFile(path.join(b.vault, "mine.md"), "utf8"), "# My local note\n");
  assert.equal(await readFile(path.join(b.vault, "second.md"), "utf8"), "# Another local note\n");
  assert.equal(await readFile(path.join(b.vault, "README.md"), "utf8"), "# Remote readme\n");
  assert.equal(pushed("mine.md"), "# My local note\n");
  assert.equal(pushed("second.md"), "# Another local note\n");
  assert.equal(pushed("README.md"), "# Remote readme\n");
});

test("an edit and a deletion made only on this machine survive when the remote brings nothing new", async t => {
  const { machine, pushed } = await remote(t);
  const a = await machine({ "one.md": "# One\n", "two.md": "# Two\n", "three.md": "# Three\n" });
  await a.sync.syncNow();
  const b = await machine();
  await b.sync.syncNow();
  await writeFile(path.join(a.vault, "one.md"), "# One\n\nsame edit on both machines\n");
  await a.sync.syncNow();

  await writeFile(path.join(b.vault, "one.md"), "# One\n\nsame edit on both machines\n");
  await writeFile(path.join(b.vault, "two.md"), "# Two\n\nonly on B\n");
  git(b.vault, "rm", "-q", "three.md");
  const result = await b.sync.syncNow();

  assert.equal(result.state, "ok");
  assert.equal(await readFile(path.join(b.vault, "two.md"), "utf8"), "# Two\n\nonly on B\n");
  await assert.rejects(readFile(path.join(b.vault, "three.md")), { code: "ENOENT" });
  assert.equal(pushed("two.md"), "# Two\n\nonly on B\n");
  assert.throws(() => pushed("three.md"));
  await a.sync.syncNow();
  assert.equal(await readFile(path.join(a.vault, "two.md"), "utf8"), "# Two\n\nonly on B\n");
  await assert.rejects(readFile(path.join(a.vault, "three.md")), { code: "ENOENT" });
});

// Two machines that edited the same files apart: A has pushed, B has not synced yet.
async function diverged(t, names) {
  const { machine, pushed } = await remote(t);
  const a = await machine(Object.fromEntries(names.map(name => [name, "start\n"])));
  await a.sync.syncNow();
  const b = await machine();
  await b.sync.syncNow();
  for (const name of names) {
    await writeFile(path.join(a.vault, name), `from A: ${name}\n`);
    await writeFile(path.join(b.vault, name), `from B: ${name}\n`);
  }
  await a.sync.syncNow();
  const copies = async () => (await readdir(b.vault)).filter(name => name.includes(".omarkie-conflict-")).sort();
  const text = name => readFile(path.join(b.vault, name), "utf8");
  return { a, b, pushed, copies, text };
}

test("notes changed on both machines are settled one after another without losing either side", async t => {
  const { a, b, pushed, copies, text } = await diverged(t, ["keep.md", "take.md"]);
  const first = await b.sync.syncNow();

  assert.equal(first.state, "conflict");
  assert.deepEqual(first.conflicts.map(item => item.path).sort(), ["keep.md", "take.md"]);
  for (const { path: name, copy } of first.conflicts) {
    assert.equal(await text(name), `from B: ${name}\n`);
    assert.equal(await text(copy), `from A: ${name}\n`);
  }
  assert.equal((await b.sync.status()).changed, 0, "the waiting copies are not this machine's changes");
  await b.sync.syncNow();
  assert.equal((await copies()).length, 2, "an unsettled conflict reuses its copy");

  const [keep, take] = ["keep.md", "take.md"].map(name => first.conflicts.find(item => item.path === name).copy);
  // The compare dialog's "Keep this note": the copy leaves the folder and the choice is recorded.
  await rename(path.join(b.vault, keep), path.join(b.vault, "..", "trashed-copy"));
  await b.sync.chosen(path.join(b.vault, keep));
  assert.deepEqual((await b.sync.status()).last.conflicts.map(item => [item.path, item.settled]).sort(), [["keep.md", true], ["take.md", false]]);
  const second = await b.sync.syncNow();
  assert.deepEqual(second.conflicts.map(item => item.path), ["take.md"]);

  // "Use other version": the copy takes the note's place.
  await rename(path.join(b.vault, take), path.join(b.vault, "take.md"));
  await b.sync.chosen(path.join(b.vault, take));
  const third = await b.sync.syncNow();

  assert.equal(third.state, "ok");
  assert.equal(pushed("keep.md"), "from B: keep.md\n");
  assert.equal(pushed("take.md"), "from A: take.md\n");
  assert.equal(await text("keep.md"), "from B: keep.md\n");
  assert.equal(await text("take.md"), "from A: take.md\n");
  assert.throws(() => pushed(keep));
  assert.equal((await b.sync.syncNow()).state, "ok");
  assert.equal((await a.sync.syncNow()).state, "ok");
  assert.equal(await readFile(path.join(a.vault, "keep.md"), "utf8"), "from B: keep.md\n");
});

test("a copy written just before a quit is reused, and a newer remote version asks again", async t => {
  const { a, b, copies, text } = await diverged(t, ["note.md"]);
  await b.sync.syncNow();
  const [copy] = await copies();
  // The app quit after writing the copy and before recording it.
  await rm(path.join(b.vault, "..", "appdata-2", "sync-state"), { recursive: true });
  await b.sync.syncNow();
  assert.deepEqual(await copies(), [copy]);

  await rename(path.join(b.vault, copy), path.join(b.vault, "..", "trashed-copy"));
  await b.sync.chosen(path.join(b.vault, copy));
  await writeFile(path.join(a.vault, "note.md"), "from A again\n");
  await a.sync.syncNow();
  const result = await b.sync.syncNow();

  assert.equal(result.state, "conflict");
  assert.equal(await text("note.md"), "from B: note.md\n");
  assert.equal(await text(result.conflicts[0].copy), "from A again\n");
});

test("files the compare dialog cannot open are reported without a copy", async t => {
  const { b, copies, text } = await diverged(t, ["table.csv", ".hidden.md", "raw.md"]);
  await writeFile(path.join(b.vault, "raw.md"), Buffer.from([0, 1, 2]));
  const result = await b.sync.syncNow();

  assert.equal(result.state, "conflict");
  assert.equal(result.conflicts.length, 3);
  assert.ok(result.conflicts.every(item => !item.copy));
  assert.deepEqual(await copies(), []);
  assert.equal(await text("table.csv"), "from B: table.csv\n");
});

test("a copy deleted or renamed by hand leaves the conflict open with both versions", async t => {
  const { b, pushed, copies, text } = await diverged(t, ["note.md"]);
  await b.sync.syncNow();
  const [copy] = await copies();

  await rename(path.join(b.vault, copy), path.join(b.vault, "theirs.md"));
  const renamed = (await b.sync.status()).last.conflicts[0];
  assert.ok(!renamed.settled);
  assert.equal(await text(renamed.copy), "from A: note.md\n");

  await rm(path.join(b.vault, renamed.copy));
  const result = await b.sync.syncNow();

  assert.equal(result.state, "conflict");
  assert.equal(await text(result.conflicts[0].copy), "from A: note.md\n");
  assert.equal(await text("note.md"), "from B: note.md\n");
  assert.equal(pushed("note.md"), "from A: note.md\n");
});

test("offline then back keeps a waiting conflict, and edits made meanwhile are what Keep this note sends", async t => {
  const { b, pushed, copies, text } = await diverged(t, ["note.md"]);
  await b.sync.syncNow();
  const [copy] = await copies();
  const url = git(b.vault, "remote", "get-url", "origin").trim();
  git(b.vault, "remote", "set-url", "origin", "http://127.0.0.1:1/remote.git");
  await writeFile(path.join(b.vault, "note.md"), "written offline\n");
  await assert.rejects(b.sync.syncNow(), { code: "SYNC_OFFLINE" });

  const waiting = (await b.sync.status()).last;
  assert.equal(waiting.state, "error");
  assert.deepEqual(waiting.conflicts.map(item => item.copy), [copy]);
  assert.equal(await text(copy), "from A: note.md\n");

  git(b.vault, "remote", "set-url", "origin", url);
  assert.equal((await b.sync.syncNow()).state, "conflict");
  await rename(path.join(b.vault, copy), path.join(b.vault, "..", "trashed-copy"));
  await b.sync.chosen(path.join(b.vault, copy));
  assert.equal((await b.sync.syncNow()).state, "ok");
  assert.equal(pushed("note.md"), "written offline\n");
});

test("a note deleted or renamed on one machine and edited on the other stops without losing either", async t => {
  const { machine, pushed } = await remote(t);
  const a = await machine({ "gone.md": "start\n", "moved.md": "start\n", "kept.md": "start\n", "here.md": "start\n" });
  await a.sync.syncNow();
  const b = await machine();
  await b.sync.syncNow();
  const text = name => readFile(path.join(b.vault, name), "utf8");
  const reasons = result => result.conflicts.map(item => [item.path, item.reason]).sort();
  // A deletes and renames what B edits, and the other way round.
  await rm(path.join(a.vault, "gone.md"));
  await rename(path.join(a.vault, "moved.md"), path.join(a.vault, "moved-on-A.md"));
  await writeFile(path.join(a.vault, "kept.md"), "A edit of kept\n");
  await writeFile(path.join(a.vault, "here.md"), "A edit of here\n");
  await a.sync.syncNow();
  await writeFile(path.join(b.vault, "gone.md"), "B edit of gone\n");
  await writeFile(path.join(b.vault, "moved.md"), "B edit of moved\n");
  await rm(path.join(b.vault, "kept.md"));
  await rename(path.join(b.vault, "here.md"), path.join(b.vault, "here-on-B.md"));
  const first = await b.sync.syncNow();

  assert.deepEqual(reasons(first), [["gone.md", "changed locally, deleted remotely"], ["here.md", "deleted locally, changed remotely"],
    ["kept.md", "deleted locally, changed remotely"], ["moved.md", "changed locally, deleted remotely"]]);
  assert.equal(await text("gone.md"), "B edit of gone\n");
  assert.equal(await text("moved.md"), "B edit of moved\n");
  assert.equal(pushed("here.md"), "A edit of here\n");
  assert.equal(pushed("moved-on-A.md"), "start\n");

  // What the dialog says to do: keep by renaming, or drop; for a note gone here, make it again and compare.
  await rename(path.join(b.vault, "gone.md"), path.join(b.vault, "gone-kept.md"));
  await rename(path.join(b.vault, "moved.md"), path.join(b.vault, "moved-kept.md"));
  await writeFile(path.join(b.vault, "here.md"), "new note under the same name\n");
  await writeFile(path.join(b.vault, "kept.md"), "start\n");
  const second = await b.sync.syncNow();

  assert.deepEqual(reasons(second), [["here.md", "changed on both sides"]]);
  const [{ copy }] = second.conflicts;
  assert.equal(await text(copy), "A edit of here\n");
  await rename(path.join(b.vault, copy), path.join(b.vault, "here.md"));
  await b.sync.chosen(path.join(b.vault, copy));
  assert.equal((await b.sync.syncNow()).state, "ok");
  for (const [name, content] of [["gone-kept.md", "B edit of gone\n"], ["moved-kept.md", "B edit of moved\n"], ["moved-on-A.md", "start\n"],
    ["here-on-B.md", "start\n"], ["here.md", "A edit of here\n"], ["kept.md", "A edit of kept\n"]]) {
    assert.equal(pushed(name), content, name);
    assert.equal(await text(name), content, name);
  }
});
