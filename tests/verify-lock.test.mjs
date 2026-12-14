import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  await assert.rejects(lock(file, { timeout: 100 }).shared(), /gave up waiting for the shared lock/);
  alone();
  (await lock(file).shared())();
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
