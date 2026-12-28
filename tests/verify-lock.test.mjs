import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { slotCount, verifyLock } from "../scripts/verify-lock.mjs";

const GiB = 2 ** 30;
const skip = process.platform === "win32" && "the host lock is flock(2): Windows runs skip it";

// Each test gets its own lock file; every lock is a separate open file, so two takers in one process exclude each other like two runs.
function lockFile(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "electron.lock");
}
const lock = (file, options = {}) => verifyLock({ file, slots: 2, poll: 10, timeout: 5000, say: () => {}, ...options });
const settled = promise => Promise.race([promise.then(() => "granted", () => "refused"), new Promise(resolve => setTimeout(resolve, 150, "waiting"))]);

test("slots: half the cores capped by memory, 4 on 8 cores, 6 on 12, OMARKIE_VERIFY_SLOTS overrides", () => {
  assert.equal(slotCount({}, 8, 15 * GiB), 4);
  assert.equal(slotCount({}, 12, 32 * GiB), 6);
  assert.equal(slotCount({}, 8, 3 * GiB), 2);
  assert.equal(slotCount({}, 1, 1 * GiB), 1);
  assert.equal(slotCount({ OMARKIE_VERIFY_SLOTS: "3" }, 8, 15 * GiB), 3);
  assert.throws(() => slotCount({ OMARKIE_VERIFY_SLOTS: "0" }), /OMARKIE_VERIFY_SLOTS expects a positive integer, got "0"/);
});

test("N shards hold the host at once; the next waits for a free slot", { skip }, async t => {
  const file = lockFile(t), first = await lock(file).shard(), second = await lock(file).shard();
  const third = lock(file).shard();
  assert.equal(await settled(third), "waiting");
  first();
  const release = await third;
  second(); release();
});

test("an exclusive taker waits for shards, and shards arriving meanwhile queue behind it", { skip }, async t => {
  const file = lockFile(t), running = await lock(file).shard();
  const exclusive = lock(file).exclusive();
  assert.equal(await settled(exclusive), "waiting");
  const late = lock(file, { timeout: 300 }).shard();
  await assert.rejects(late, /gave up waiting for one of 2 Electron slots on .*electron\.lock after 0 s: another run holds it/);
  running();
  const alone = await exclusive;
  await assert.rejects(lock(file, { timeout: 100 }).shard(), /gave up waiting for one of 2 Electron slots/);
  alone();
  (await lock(file).shard())();
});

// The user's request: runs from different tasks share a computer instead of taking turns.
test("a run going on to its next step lets a waiting run in first", { skip }, async t => {
  for (const kind of ["shard", "exclusive"]) {
    const file = lockFile(t), order = [], one = lock(file, { slots: 1 });
    const next = async (name, release) => { order.push(name); await release(); };
    const release = await one[kind]();
    const other = one[kind]().then(granted => next("other run", granted));
    assert.equal(await settled(other), "waiting");
    await release();
    await next("next step", await one[kind]());
    await other;
    assert.deepEqual(order, ["other run", "next step"], kind);
  }
});

// Every order in which `kinds` (each a start, then a finish) can start and finish; actors of one kind start in index order,
// since swapping two of them gives the same case.
function orders(kinds) {
  const all = [];
  const go = (events, started, finished) => {
    if (events.length === 2 * kinds.length) { all.push(events); return; }
    for (const [actor, kind] of kinds.entries()) {
      if (!started.has(actor) && !kinds.some((other, index) => index < actor && other === kind && !started.has(index)))
        go([...events, [actor, "start"]], new Set([...started, actor]), finished);
      else if (started.has(actor) && !finished.has(actor)) go([...events, [actor, "finish"]], started, new Set([...finished, actor]));
    }
  };
  go([], new Set(), new Set());
  return all;
}

// The rule, from the user's request that runs share a computer while timing suites still run alone and memory stays bounded:
// whatever order steps start and finish in, a timing step never runs beside another step, at most N others run at once,
// and every waiting step gets its turn. Bound: every order of up to 4 steps on 2 slots.
test("in every order of up to 4 steps on 2 slots a timing step runs alone, at most 2 others run, and none waits forever", { skip }, async t => {
  const dir = path.dirname(lockFile(t)), cases = [];
  for (let steps = 1; steps <= 4; steps++) for (let timing = 0; timing <= steps; timing++) {
    const kinds = Array.from({ length: steps }, (_, index) => index < timing ? "exclusive" : "shard");
    for (const events of orders(kinds)) cases.push({ kinds, events });
  }
  assert.equal(cases.length, 1 + 1 + 3 + 6 + 3 + 15 + 45 + 45 + 15 + 105 + 420 + 630 + 420 + 105);
  let together = 0;
  const play = async ({ kinds, events }, index) => {
    const name = `${kinds.join(",")}: ${events.map(([actor, event]) => `${event} ${actor}`).join(", ")}`;
    mkdirSync(path.join(dir, String(index)));
    const host = verifyLock({ file: path.join(dir, String(index), "lock"), slots: 2, poll: 5, timeout: 20_000, say: () => {} });
    const running = new Set(), finish = kinds.map(() => Promise.withResolvers());
    const run = async actor => {
      const release = await host[kinds[actor]]();
      running.add(actor);
      try {
        const timing = [...running].some(other => kinds[other] === "exclusive");
        assert.ok(timing ? running.size === 1 : running.size <= 2, `${name}: ${[...running]} run together`);
        if (!timing) together = Math.max(together, running.size);
        await finish[actor].promise;
      } finally {
        running.delete(actor);
        await release();
      }
    };
    const done = [];
    for (const [actor, event] of events) {
      if (event === "finish") finish[actor].resolve();
      else {
        const step = run(actor);
        // Reported by the wait below, once the whole order has played.
        step.catch(() => {});
        done.push(step);
      }
      // Long enough for every waiting step to look again.
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    await Promise.all(done);
  };
  const queue = cases.entries();
  await Promise.all(Array.from({ length: 64 }, async () => { for (const [index, entry] of queue) await play(entry, index); }));
  assert.equal(together, 2, "two steps do share the computer");
});

test("a CI shard's flock(1) line waits for a local step, runs alone, and local steps arriving meanwhile queue behind it", { skip: process.platform !== "linux" && "CI's flock(1)" }, async t => {
  const line = /\bflock -w 1800 (\S+) flock -w 1800 (\S+) /.exec(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  assert.ok(line, "ci.yml takes the lock with flock(1)");
  const file = lockFile(t), here = target => target.replace("/tmp/omarkie-electron.lock", file);
  const local = await lock(file).shard(), said = [];
  const ci = spawn("flock", ["-w", "20", here(line[1]), "flock", "-w", "20", here(line[2]), "sh", "-c", "echo held; read done"], { stdio: ["pipe", "pipe", "inherit"], detached: true });
  t.after(() => { try { process.kill(-ci.pid, "SIGKILL"); } catch { /* already gone */ } });
  const held = new Promise(resolve => ci.stdout.on("data", resolve));
  // The CI shard queues once it holds the gate.
  while (spawnSync("flock", ["-n", "-s", here(line[1]), "true"]).status === 0) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(await settled(held), "waiting");
  const late = lock(file, { say: text => said.push(text) }).shard();
  assert.equal(await settled(late), "waiting");
  await local();
  await held;
  assert.equal(await settled(late), "waiting");
  ci.stdin.end("done\n");
  await (await late)();
  assert.equal(said.length, 1);
});

test("a waiting run says so once, and a lock held by a killed run frees itself", { skip }, async t => {
  const file = lockFile(t), module = fileURLToPath(new URL("../scripts/verify-lock.mjs", import.meta.url));
  const holder = spawn(process.execPath, ["--input-type=module", "-e",
    `const { verifyLock } = await import(${JSON.stringify(module)}); await verifyLock({ file: ${JSON.stringify(file)}, slots: 1 }).exclusive(); console.log("held"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => holder.kill("SIGKILL"));
  await new Promise(resolve => holder.stdout.on("data", chunk => { if (String(chunk).includes("held")) resolve(); }));
  const said = [];
  const waiting = lock(file, { say: line => said.push(line) }).shard();
  assert.equal(await settled(waiting), "waiting");
  holder.kill("SIGKILL");
  (await waiting)();
  assert.deepEqual(said, [`verify: waiting for one of 2 Electron slots on ${file} (another run holds it)`]);
});

test("a run inside the caller's flock(1) on the lock runs under it; a run beside a holder still waits", { skip: process.platform !== "linux" && "reads /proc/locks" }, async t => {
  const file = lockFile(t), module = fileURLToPath(new URL("../scripts/verify-lock.mjs", import.meta.url));
  writeFileSync(file, "");
  const take = ["--input-type=module", "-e", `const { verifyLock } = await import(${JSON.stringify(module)});
const release = await verifyLock({ file: ${JSON.stringify(file)}, slots: 1, timeout: 500, poll: 10 }).exclusive(); release(); console.log("granted");`];
  const inside = spawnSync("flock", [file, process.execPath, ...take], { encoding: "utf8", timeout: 20_000 });
  assert.equal(inside.status, 0, inside.stdout + inside.stderr);
  assert.match(inside.stdout, /verify: running under the caller's exclusive lock on .*electron\.lock\ngranted/);
  // Own process group: killing only flock would leave its sleep holding the pipe, and the file open, for 30 s.
  const holder = spawn("flock", [file, "sh", "-c", "echo held; sleep 30"], { stdio: ["ignore", "pipe", "inherit"], detached: true });
  t.after(() => process.kill(-holder.pid, "SIGKILL"));
  await new Promise(resolve => holder.stdout.on("data", chunk => { if (String(chunk).includes("held")) resolve(); }));
  const beside = spawnSync(process.execPath, take, { encoding: "utf8", timeout: 20_000 });
  assert.notEqual(beside.status, 0);
  assert.match(beside.stderr, /gave up waiting for the exclusive lock/);
});
