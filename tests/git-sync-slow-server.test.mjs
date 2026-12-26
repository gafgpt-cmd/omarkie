import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer, globalAgent } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import stockHttp from "isomorphic-git/http/node";
import { GitSync, patientHttp } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "omarkie-git-sync-slow-server-")));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
const tokenStub = { readToken: async () => null, hasToken: async () => false, keychain: () => ({ available: true, backend: "os", secure: true }) };
const tooSlow = "The server took too long to answer. It may be slow or offline. Work stays local; try again later.";

async function remote(t) {
  const root = await mkdtemp(path.join(scratch, "remote-")), bare = path.join(root, "remote.git");
  git(root, "init", "--bare", bare);
  git(bare, "config", "http.receivepack", "true");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const seen = [];
  let before = null;
  const server = await gitHttpServer(root, { before: (request, response) => {
    seen.push(request.url);
    return before?.(request, response);
  } });
  t.after(() => server.close());
  async function machine(name, files = {}, http) {
    const vault = path.join(root, name);
    await mkdir(vault);
    for (const [file, content] of Object.entries(files)) await writeFile(path.join(vault, file), content);
    git(vault, "init", "-b", "main");
    git(vault, "config", "user.name", "Test");
    git(vault, "config", "user.email", "test@example.com");
    git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
    return { vault, sync: new GitSync({ root: vault, appData: path.join(root, `app-${name}`), tokenStore: tokenStub, ...(http ? { http } : {}) }) };
  }
  return { machine, seen, pushed: file => git(bare, "show", `main:${file}`), answer: hook => { before = hook; } };
}

test("a pull and a push finish against a server that answers after Node's shared limit", async t => {
  const { machine, pushed, answer } = await remote(t);
  // The app meets this limit at 5 s. Lowered here, the same cut-off comes without a wait of that length.
  const shared = globalAgent.options.timeout;
  t.after(() => { globalAgent.options.timeout = shared; });
  globalAgent.options.timeout = 200;
  const late = service => request => request.url.includes(service) ? wait(600) : undefined;

  const a = await machine("a", { "one.md": "# One\n" });
  answer(late("git-receive-pack"));
  assert.equal((await a.sync.syncNow()).pushed, true);
  assert.equal(pushed("one.md"), "# One\n");

  const b = await machine("b");
  answer(late("git-upload-pack"));
  assert.equal((await b.sync.syncNow()).state, "ok");
  assert.equal(await readFile(path.join(b.vault, "one.md"), "utf8"), "# One\n");
});

test("a server that never answers ends the push with a clear message, and the next sync sends the note", async t => {
  const { machine, seen, pushed, answer } = await remote(t);
  const hasty = patientHttp(stockHttp, 200);
  const a = await machine("a", { "one.md": "# One\n" }, { request: request => (request.url.includes("git-receive-pack") ? hasty : stockHttp).request(request) });
  answer(request => request.url.includes("git-receive-pack") ? new Promise(() => {}) : undefined);
  await assert.rejects(a.sync.syncNow(), { code: "SYNC_TIMEOUT", message: tooSlow });
  assert.equal(seen.filter(url => url.includes("git-receive-pack")).length, 1, "a server that is not answering is not asked again");
  const { last } = await a.sync.status();
  assert.equal(last.state, "error");
  assert.equal(last.message, tooSlow);
  assert.equal(await readFile(path.join(a.vault, "one.md"), "utf8"), "# One\n");

  a.sync.http = stockHttp;
  answer(null);
  assert.equal((await a.sync.syncNow()).pushed, true);
  assert.equal(pushed("one.md"), "# One\n");
});

test("a server that stops in the middle of its answer is a failure, not an empty remote", { timeout: 20_000 }, async t => {
  const { machine, answer } = await remote(t);
  answer((request, response) => {
    const zipped = /gzip/.test(request.headers["accept-encoding"] ?? "");
    response.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement", ...(zipped ? { "content-encoding": "gzip" } : {}) });
    const start = Buffer.from("001e# service=git-upload-pack\n0000");
    response.write(zipped ? gzipSync(start).subarray(0, 20) : start);
    return new Promise(() => {});
  });
  const a = await machine("a", {}, patientHttp(stockHttp, 200));
  await assert.rejects(a.sync.syncNow(), { code: "SYNC_OFFLINE", message: "Remote is unreachable. Work stays local; try again when online." });
});

test("a large upload is given longer than a small one", async t => {
  const server = createServer((request, response) => {
    request.resume().on("end", () => setTimeout(() => response.end("ok"), 600));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const send = size => patientHttp(stockHttp, 200).request({ url: `http://127.0.0.1:${server.address().port}`, method: "POST", body: [Buffer.alloc(size / 2), Buffer.alloc(size / 2)] });
  await assert.rejects(send(200), /timed out/);
  assert.equal((await send(1_000_000)).statusCode, 200);
});
