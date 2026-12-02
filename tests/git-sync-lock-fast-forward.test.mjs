import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GitSync } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-git-sync-lock-fast-forward-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
const tokenStub = { readToken: async () => null, hasToken: async () => false, keychain: () => ({ available: true, backend: "os", secure: true }) };
const lock = vault => path.join(vault, ".omarkie", "writer.lock");

test("a fast-forward neither pulls another machine's writer lock nor removes this machine's own", async t => {
  const root = await mkdtemp(path.join(scratch, "omarkie-git-ff-lock-"));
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
    await mkdir(path.join(vault, ".omarkie"), { recursive: true });
    for (const [name, content] of Object.entries(files)) await writeFile(path.join(vault, name), content);
    git(vault, "init", "-b", "main");
    git(vault, "config", "user.name", "Test");
    git(vault, "config", "user.email", "test@example.com");
    git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
    return { vault, sync: new GitSync({ root: vault, appData: path.join(root, `appdata-${count}`), tokenStore: tokenStub }) };
  }
  const a = await machine({ "one.md": "# One\n" });
  await a.sync.syncNow();
  const b = await machine();
  await b.sync.syncNow();

  // An older build, or a person, committed A's lock. The push goes straight to the bare repository.
  const claimA = JSON.stringify({ host: "machine-a", token: "claim-a" });
  const claimB = JSON.stringify({ host: "machine-b", token: "claim-b" });
  await writeFile(lock(a.vault), claimA);
  await writeFile(lock(b.vault), claimB);
  await writeFile(path.join(a.vault, "two.md"), "# Two\n");
  git(a.vault, "add", "-f", ".omarkie/writer.lock", "two.md");
  git(a.vault, "commit", "-q", "-m", "lock committed by hand");
  git(a.vault, "push", "-q", bare, "main");

  const pulled = await b.sync.syncNow();
  assert.equal(pulled.state, "ok");
  assert.equal(await readFile(path.join(b.vault, "two.md"), "utf8"), "# Two\n");
  assert.equal(await readFile(lock(b.vault), "utf8"), claimB);

  const c = await machine();
  await c.sync.syncNow();
  assert.equal(await readFile(path.join(c.vault, "two.md"), "utf8"), "# Two\n");
  await assert.rejects(readFile(lock(c.vault)), { code: "ENOENT" });

  // B drops the lock from the repository; A, where it is tracked, still holds its claim.
  await writeFile(path.join(b.vault, "three.md"), "# Three\n");
  git(b.vault, "rm", "-q", "--cached", "--ignore-unmatch", ".omarkie/writer.lock");
  git(b.vault, "add", "three.md");
  git(b.vault, "commit", "-q", "-m", "stop tracking the lock");
  git(b.vault, "push", "-q", bare, "main");

  const followed = await a.sync.syncNow();
  assert.equal(followed.state, "ok");
  assert.equal(await readFile(path.join(a.vault, "three.md"), "utf8"), "# Three\n");
  assert.equal(await readFile(lock(a.vault), "utf8"), claimA);
});
