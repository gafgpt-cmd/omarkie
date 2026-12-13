import nodeFs, { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import http from "isomorphic-git/http/node";
import { GitSync } from "../electron/git-sync.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { GlassService } from "../electron/glass-service.mjs";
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

async function pair(t, { first = false, filesystem = nodeFs } = {}) {
  const root = await mkdtemp(path.join(scratch, "collision-")), bare = path.join(root, "remote.git");
  git(root, "init", "--bare", bare);
  git(bare, "config", "http.receivepack", "true");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const server = await gitHttpServer(root);
  t.after(() => server.close());
  let onRequest = null;
  const adapter = { request: async request => {
    const hook = onRequest;
    if (hook) await hook(request);
    return http.request(request);
  } };
  const machines = [];
  for (const name of ["a", "b"]) {
    const vault = path.join(root, name), appData = path.join(root, `app-${name}`);
    await mkdir(vault);
    git(vault, "init", "-b", "main");
    git(vault, "config", "user.name", "Test");
    git(vault, "config", "user.email", "test@example.com");
    git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
    const store = new DocumentStore(appData);
    const service = first && name === "b" ? null : await new GlassService({ root: vault, appData }).open();
    if (service) t.after(() => service.close());
    const sync = new GitSync({ root: vault, appData, store, service, tokenStore: tokenStub,
      ...(name === "b" ? { http: adapter, fs: filesystem } : {}) });
    machines.push({ vault, sync, store, service });
  }
  const [a, b] = machines;
  await writeFile(path.join(a.vault, "one.md"), "base\n");
  await a.sync.syncNow();
  if (!first) await b.sync.syncNow();
  return { a, b, duringRequest: hook => { onRequest = hook; } };
}

for (const flow of ["fast-forward", "merge", "first-pull", "push-retry"]) {
  for (const change of ["write", "delete"]) {
    if (flow === "first-pull" && change === "delete") continue;
    test(`${flow} preserves an intervening save against a remote ${change}`, async t => {
      const { a, b, duringRequest } = await pair(t, { first: flow === "first-pull" });
      if (flow === "merge" || flow === "push-retry") await writeFile(path.join(b.vault, "local.md"), "local branch\n");
      const remote = async () => {
        if (change === "delete") await unlink(path.join(a.vault, "one.md"));
        else await writeFile(path.join(a.vault, "one.md"), "remote\n");
        await a.sync.syncNow();
      };
      if (flow !== "push-retry") await remote();
      const record = flow === "first-pull" ? null : await b.store.open(path.join(b.vault, "one.md"));
      let saved = false, advanced = false, beforeApply;
      duringRequest(async request => {
        if (flow === "push-retry" && !advanced && request.url.includes("git-receive-pack")) {
          advanced = true;
          await remote();
        }
        if (!saved && request.url.includes("git-upload-pack") && (flow !== "push-retry" || advanced)) {
          saved = true;
          if (record) await b.store.save(record.id, "saved during fetch\n");
          else await writeFile(path.join(b.vault, "one.md"), "saved during fetch\n");
          beforeApply = await readFile(path.join(b.vault, ".git", "refs", "heads", "main"), "utf8").catch(() => null);
        }
      });
      const result = await b.sync.syncNow();
      assert.equal(saved, true);
      assert.equal(result.state, "conflict");
      assert.ok(result.conflicts.some(conflict => conflict.path === "one.md"));
      assert.equal(await readFile(path.join(b.vault, "one.md"), "utf8"), "saved during fetch\n");
      assert.equal(await readFile(path.join(b.vault, ".git", "refs", "heads", "main"), "utf8").catch(() => null), beforeApply);
      assert.equal((await b.sync.status()).last.state, "conflict");
    });
  }
}

test("a save queued during checkout waits and detects the remote edit", async t => {
  let duringWrite = null;
  const filesystem = { promises: { ...nodeFs.promises, writeFile: async (...args) => {
    // isomorphic-git joins with "/" even on Windows.
    if (duringWrite && /[\\/]one\.md$/.test(String(args[0]))) {
      const run = duringWrite;
      duringWrite = null;
      await run();
    }
    return nodeFs.promises.writeFile(...args);
  } } };
  const { a, b } = await pair(t, { filesystem });
  const record = await b.store.open(path.join(b.vault, "one.md"));
  await writeFile(path.join(a.vault, "one.md"), "remote\n");
  await a.sync.syncNow();
  let save, finished = false;
  duringWrite = async () => {
    save = b.store.save(record.id, "draft\n").then(() => "saved", error => error.code).finally(() => { finished = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false);
  };
  assert.equal((await b.sync.syncNow()).state, "ok");
  assert.equal(duringWrite, null);
  assert.equal(await save, "EXTERNAL_CHANGE");
  assert.equal(await readFile(path.join(b.vault, "one.md"), "utf8"), "remote\n");
});
