// Machine-wide Electron lock for local verify runs: every worktree and gate on a host shares its CPU and RAM.
// `shard()` holds the main lock shared plus one of N slot locks, so at most N Electron shards run at once across runs;
// `shared()` holds only the main lock (build steps: no Electron, but no timing step may measure beside them);
// `exclusive()` holds it alone (timing-budget steps, serial runs), so nothing else loads the host while it measures.
// An exclusive taker holds `<lock>.gate` while it waits and runs; shared takers pass the gate first, so they queue
// behind it instead of starving it. CI shards take the same two files with `flock(1)`, so both kinds exclude each other.
// The kernel drops a lock when its holder dies, so a killed run never leaves a stale lock.
import { closeSync, constants, fchmodSync, openSync } from "node:fs";
import os from "node:os";

const LOCK_SH = 1, LOCK_EX = 2, LOCK_NB = 4;
const MEMORY_PER_SLOT = 1.5 * 2 ** 30;

// Half the cores, capped by total memory: 4 on 8 cores, 6 on 12. `OMARKIE_VERIFY_SLOTS` overrides.
export function slotCount(env = process.env, cores = os.availableParallelism(), memory = os.totalmem()) {
  const value = env.OMARKIE_VERIFY_SLOTS;
  if (value !== undefined && value !== "") {
    if (!/^[1-9]\d*$/.test(value)) throw new Error(`OMARKIE_VERIFY_SLOTS expects a positive integer, got "${value}"`);
    return Number(value);
  }
  return Math.max(1, Math.min(Math.floor(cores / 2), Math.floor(memory / MEMORY_PER_SLOT)));
}

let flock;
const loadFlock = () => flock ??= import("koffi").then(({ default: koffi }) => koffi.load(null).func("int flock(int fd, int operation)"));

// O_CREAT on another user's file in sticky /tmp fails under fs.protected_regular: open first, create only when missing.
function openLock(file) {
  for (;;) {
    try { return openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) { if (error.code !== "ENOENT") throw error; }
    try {
      const fd = openSync(file, constants.O_RDONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
      fchmodSync(fd, 0o644);
      return fd;
    } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
}

export function verifyLock({ file = process.env.OMARKIE_ELECTRON_LOCK || "/tmp/omarkie-electron.lock", slots = slotCount(), timeout = 1800_000, poll = 250, say = console.log } = {}) {
  const free = async () => () => {};
  if (process.platform === "win32") return { shared: free, shard: free, exclusive: free };
  const gate = `${file}.gate`, slotFiles = Array.from({ length: slots }, (_, index) => `${file}.slot-${index + 1}`);
  // Polls until `attempt` returns fds to keep; one waiting line, then a clear failure at the deadline.
  const wait = async (what, attempt, until = Date.now() + timeout) => {
    const call = await loadFlock();
    let waiting = false;
    for (;;) {
      const fds = attempt(call);
      if (fds) return () => { for (const fd of fds) closeSync(fd); };
      if (Date.now() >= until) throw new Error(`gave up waiting for ${what} on ${file} after ${Math.round(timeout / 1000)} s: another run holds it`);
      if (!waiting) { waiting = true; say(`verify: waiting for ${what} on ${file} (another run holds it)`); }
      await new Promise(resolve => setTimeout(resolve, poll));
    }
  };
  const take = (call, target, mode) => {
    const fd = openLock(target);
    if (call(fd, mode | LOCK_NB) === 0) return fd;
    closeSync(fd);
    return undefined;
  };
  const shared = (call) => {
    const pass = take(call, gate, LOCK_SH);
    if (pass === undefined) return undefined;
    try { return take(call, file, LOCK_SH); } finally { closeSync(pass); }
  };
  return {
    shared: () => wait("the shared lock", call => { const main = shared(call); return main === undefined ? undefined : [main]; }),
    // Shared main lock first, then any free slot; neither is held while the other is missing.
    shard: () => wait(`one of ${slots} Electron slots`, call => {
      const main = shared(call);
      if (main === undefined) return undefined;
      for (const target of slotFiles) {
        const slot = take(call, target, LOCK_EX);
        if (slot !== undefined) return [main, slot];
      }
      closeSync(main);
      return undefined;
    }),
    exclusive: async () => {
      const until = Date.now() + timeout;
      const release = await wait("the gate", call => { const fd = take(call, gate, LOCK_EX); return fd === undefined ? undefined : [fd]; }, until);
      try {
        const main = await wait("the exclusive lock", call => { const fd = take(call, file, LOCK_EX); return fd === undefined ? undefined : [fd]; }, until);
        return () => { main(); release(); };
      } catch (error) {
        release();
        throw error;
      }
    },
  };
}
