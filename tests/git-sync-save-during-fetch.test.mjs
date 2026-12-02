import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import http from "isomorphic-git/http/node";
import { GitSync } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-git-sync-save-during-fetch-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
const tokenStub = { readToken: async () => null, hasToken: async () => false, keychain: () => ({ available: true, backend: "os", secure: true }) };

test("a note saved while the fetch is on the wire survives the pull and reaches the other machine", async t => {
  const root = await mkdtemp(path.join(scratch, "omarkie-git-save-during-fetch-"));
  const bare = path.join(root, "remote.git");
  git(root, "init", "--bare", bare);
  git(bare, "config", "http.receivepack", "true");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const server = await gitHttpServer(root);
  t.after(() => server.close());
  let count = 0;
  async function machine(files = {}, adapter) {
    count += 1;
    const vault = path.join(root, `vault-${count}`);
    await mkdir(vault, { recursive: true });
    for (const [name, content] of Object.entries(files)) await writeFile(path.join(vault, name), content);
    git(vault, "init", "-b", "main");
    git(vault, "config", "user.name", "Test");
    git(vault, "config", "user.email", "test@example.com");
    git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
    return { vault, sync: new GitSync({ root: vault, appData: path.join(root, `appdata-${count}`), tokenStore: tokenStub, ...(adapter ? { http: adapter } : {}) }) };
  }
  // The save lands once the next response from the remote is back: after the local commit, before the checkout.
  let save = null;
  const adapter = { request: async request => {
    const response = await http.request(request);
    if (save) { const run = save; save = null; await run(); }
    return response;
  } };

  const a = await machine({ "one.md": "# One\n", "two.md": "# Two\n" });
  await a.sync.syncNow();
  const b = await machine({}, adapter);
  await b.sync.syncNow();
  await writeFile(path.join(a.vault, "one.md"), "# One\n\nfrom A\n");
  await a.sync.syncNow();

  const typed = "# Two\n\ntyped during the sync\n";
  save = () => writeFile(path.join(b.vault, "two.md"), typed);
  const pulled = await b.sync.syncNow();
  assert.equal(save, null, "the save ran during the sync");
  assert.equal(pulled.state, "ok");
  assert.equal(await readFile(path.join(b.vault, "one.md"), "utf8"), "# One\n\nfrom A\n");
  assert.equal(await readFile(path.join(b.vault, "two.md"), "utf8"), typed);

  await b.sync.syncNow();
  await a.sync.syncNow();
  assert.equal(await readFile(path.join(a.vault, "two.md"), "utf8"), typed);
});
