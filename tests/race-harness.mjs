// Shared by the model and race property tests.
// Seed: OMARKIE_PROPERTY_SEED replays one run; the nightly CI schedule rotates it by UTC day; every other run is fixed.
const fixedSeed = 0x5eed2026;

function propertySeed(env = process.env, now = Date.now()) {
  const pinned = env.OMARKIE_PROPERTY_SEED;
  if (pinned !== undefined && pinned !== "") {
    const seed = Number(pinned);
    if (!Number.isSafeInteger(seed)) throw new Error(`OMARKIE_PROPERTY_SEED must be an integer, got ${pinned}`);
    return seed | 0;
  }
  if (env.GITHUB_EVENT_NAME === "schedule") return (fixedSeed ^ Math.floor(now / 86_400_000)) | 0;
  return fixedSeed;
}

// Options for fc.assert; the seed is printed so a failing run can be replayed.
export function propertyOptions(t, settings = {}) {
  const seed = propertySeed();
  t.diagnostic(`property seed ${seed} (replay: OMARKIE_PROPERTY_SEED=${seed})`);
  return { seed, ...settings };
}

// A way for messages to travel: each one arrives when the scheduler says, then its work runs.
// loose: any message may overtake another. ordered: one pipe, first sent first arrived (an IPC channel, a serialized handler).
const loose = s => (label, work) => s.schedule(Promise.resolve(), label).then(work);
export function ordered(s) {
  let tail = Promise.resolve();
  return (label, work) => {
    const arrived = tail.then(() => s.schedule(Promise.resolve(), label)).then(work);
    tail = arrived.catch(() => {});
    return arrived;
  };
}
// One IPC call as two scheduler steps: the request lands (the handler reads and changes state then), and the reply comes back.
// The handler may throw; the caller sees the rejection at the reply step.
export function scheduledCall(s, label, handler, { inbound = loose(s), outbound = loose(s) } = {}) {
  return (...args) => {
    const name = `${label}(${args.map(brief).join(", ")})`;
    return inbound(`${name} lands`, () => handler(...args))
      .then(value => outbound(`${name} replies`, () => value),
        error => outbound(`${name} fails: ${error.message}`, () => { throw error; }));
  };
}

function brief(value) {
  const text = typeof value === "string" ? JSON.stringify(value) : value === undefined ? "" : JSON.stringify(value) ?? String(value);
  return text.length > 24 ? `${text.slice(0, 21)}...` : text;
}

// User steps that keep their own order while the scheduler interleaves them with every reply.
// Each step starts its work and returns at once, so a save can still be on its way when the next key lands.
// Returns a check to await once the scheduler is idle: it throws the error that stopped a step, so no step is skipped silently.
export function scheduleSteps(s, steps, run) {
  let failure;
  const { task } = s.scheduleSequence(steps.map((step, at) => ({
    label: `${at}: ${JSON.stringify(step)}`,
    builder: async () => { try { run(step); } catch (error) { failure = error; throw error; } },
  })));
  return async () => {
    const { done, faulty } = await task;
    if (faulty) throw failure;
    if (!done) throw new Error("user steps did not all run");
  };
}
