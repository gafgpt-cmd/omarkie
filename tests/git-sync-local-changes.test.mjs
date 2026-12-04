import { existsSync, mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GitSync } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-git-sync-local-changes-"));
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
