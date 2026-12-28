import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { createActor, fromPromise, matchesState, SimulatedClock } from "xstate";
import { createTestModel, getAdjacencyMap, getShortestPaths, getSimplePaths } from "xstate/graph";
import { propertyOptions, scheduledCall, scheduleSteps } from "./race-harness.mjs";

const { remoteToggleMachine } = await import("../src/machines/remote-toggle.ts");
const { busyTaskMachine } = await import("../src/machines/busy-task.ts");
const { learningModeMachine } = await import("../src/machines/learning-mode.ts");
const { readingViewMachine } = await import("../src/machines/reading-view.ts");

// Model-based tests for the mode and screen machines (src/machines).
// 1. Graph: xstate/graph walks every reachable state; each shortest path and every edge of the adjacency map
//    replays on a real actor and must land where the graph says. Every handler a state declares must be on some edge.
// 2. Random walks (fc.commands) of machine events against a small model.
// 3. fc.scheduler: async replies (writes, reads, tasks) arrive in any order, also in the wrong state.

const never = () => new Promise(() => {});
const afterEvent = (machine, state) => machine.root.states[state].after[0].eventType;
const leafStates = node => Object.values(node.states).flatMap(child => Object.keys(child.states).length ? leafStates(child) : [child]);
// Wait until no reply is scheduled and every settled promise has reached its actor.
const settle = async s => { do { await s.waitIdle(); await new Promise(resolve => setImmediate(resolve)); } while (s.count() > 0); };

// Every reachable state, and every event offered in it, replayed on a real actor: the actor lands where the graph says,
// or stays put when the state ignores the event by design. Every event a state declares must have been offered there.
// TestModel refuses machines that invoke actors; those are walked with the plain graph functions.
function graphCoverage(t, { machine, live, input, events, serializeState }) {
  const serialize = serializeState ?? (snapshot => JSON.stringify({ value: snapshot.value, context: snapshot.context }));
  const options = { input, events, serializeState: serialize };
  const offered = snapshot => typeof events === "function" ? events(snapshot) : events;
  const invokes = Object.values(machine.root.states).some(node => node.invoke.length);
  const model = invokes ? null : createTestModel(machine, options);
  const paths = model ? model.getShortestPaths({ allowDuplicatePaths: true }) : getShortestPaths(machine, options);
  const adjacency = model ? model.getAdjacencyMap() : getAdjacencyMap(machine, options);
  const pathTo = new Map(paths.map(path => [serialize(path.state), path]));
  assert.deepEqual([...pathTo.keys()].sort(), Object.keys(adjacency).sort(), "one shortest path per reachable state");
  const replay = steps => {
    const actor = createActor(live, { input }).start();
    for (const { event } of steps) if (event.type !== "xstate.init") actor.send(event);
    const snapshot = actor.getSnapshot();
    actor.stop();
    return snapshot;
  };
  const seen = new Set(), leaves = leafStates(machine.root);
  let edges = 0;
  for (const [key, path] of pathTo) {
    assert.equal(serialize(replay(path.steps)), key, path.description);
    const transitions = Object.values(adjacency[key].transitions);
    for (const event of offered(path.state)) {
      const edge = transitions.find(item => JSON.stringify(item.event) === JSON.stringify(event));
      if (edge) edges += 1;
      assert.equal(serialize(replay([...path.steps, { event }])), edge ? serialize(edge.state) : key, `${key} --${event.type}-->`);
      for (const node of leaves) if (matchesState(node.path.join("."), path.state.value)) seen.add(`${node.id} ${event.type}`);
    }
  }
  for (const node of leaves) {
    if (node.always?.length) continue;
    assert.ok(paths.some(path => matchesState(node.path.join("."), path.state.value)), `state ${node.id} reachable`);
    for (const type of node.ownEvents) assert.ok(seen.has(`${node.id} ${type}`), `${node.id} handles ${type}`);
  }
  t.diagnostic(`${machine.id}: ${pathTo.size} states, ${edges} edges`);
}

// Replies and timers exist only while their actor runs, so they are offered only then.
const toggleSerialize = snapshot => JSON.stringify({ value: snapshot.value, ...snapshot.context, generation: undefined });
const toggleEvents = snapshot => [
  { type: "TOGGLE" }, { type: "RESET" },
  { type: "BROADCAST", value: true }, { type: "BROADCAST", value: false }, { type: "BROADCAST", value: true, order: 1 },
  { type: "LOADED", value: true, generation: snapshot.context.generation },
  { type: "LOADED", value: false, generation: snapshot.context.generation },
  { type: "LOADED", value: true, generation: snapshot.context.generation - 1 },
  ...snapshot.matches("writing") ? [
    { type: "xstate.done.actor.write", output: { value: true, order: 2 } }, { type: "xstate.done.actor.write", output: { value: false, order: 2 } },
    { type: "xstate.error.actor.write", error: "refused" },
    { type: afterEvent(remoteToggleMachine, "writing") },
  ] : [],
];

test("remote toggle: every reachable state and transition replays on a real actor", t => {
  const live = remoteToggleMachine.provide({ actors: { write: fromPromise(never) } });
  graphCoverage(t, { machine: remoteToggleMachine, live, input: { value: false }, events: toggleEvents, serializeState: toggleSerialize });
});

const taskEvents = snapshot => [
  { type: "START", request: "a" }, { type: "CANCEL" },
  ...snapshot.matches("running") ? [
    { type: "xstate.done.actor.task", output: 1 }, { type: "xstate.error.actor.task", error: "broken" },
    { type: afterEvent(busyTaskMachine, "running") },
  ] : [],
];

test("busy task: every reachable state and transition replays; simple paths too", t => {
  const live = busyTaskMachine.provide({ actors: { task: fromPromise(never) } });
  graphCoverage(t, { machine: busyTaskMachine, live, input: { timeout: 60_000 }, events: taskEvents });
  const simple = getSimplePaths(busyTaskMachine, { input: { timeout: 60_000 }, events: taskEvents });
  assert.ok(simple.length >= 2);
  for (const path of simple) {
    const actor = createActor(live, { input: { timeout: 60_000 } }).start();
    for (const { event } of path.steps) if (event.type !== "xstate.init") actor.send(event);
    assert.deepEqual(actor.getSnapshot().value, path.state.value, path.description);
    actor.stop();
  }
});

const learningEvents = [
  { type: "TOGGLE" }, { type: "ENABLE" }, { type: "DISABLE" }, { type: "EDIT", command: { action: "undo" } },
  { type: "EDIT_RAN" }, { type: "SYNC", enabled: true }, { type: "SYNC", enabled: false },
];

for (const enabled of [false, true]) test(`learning mode from ${enabled ? "on" : "off"}: every reachable state and transition replays`, t => {
  graphCoverage(t, { machine: learningModeMachine, live: learningModeMachine, input: { enabled }, events: learningEvents });
});

const viewEvents = ["a", "b"].flatMap(doc => [{ type: "OPEN_FOLD", doc }, { type: "OPEN_CLEAN", doc }, { type: "ACTIVE", doc }])
  .concat([{ type: "CLOSE_FOLD" }, { type: "CLOSE_CLEAN" }, { type: "ACTIVE", doc: null }]);

test("reading view: every reachable state and transition replays", t => {
  graphCoverage(t, { machine: readingViewMachine, live: readingViewMachine, events: viewEvents });
});

test("reading view: fold and clean are independent layers; the fold leaves with its note, clean stays", t => {
  fc.assert(fc.property(fc.array(fc.constantFrom(...viewEvents), { maxLength: 40 }), events => {
    const actor = createActor(readingViewMachine).start();
    let fold = null, clean = null;
    for (const event of events) {
      actor.send(event);
      if (event.type === "OPEN_FOLD") { fold = event.doc; if (clean === event.doc) clean = null; }
      if (event.type === "OPEN_CLEAN") { clean = event.doc; fold = null; }
      if (event.type === "CLOSE_FOLD") fold = null;
      if (event.type === "CLOSE_CLEAN") clean = null;
      if (event.type === "ACTIVE" && fold !== event.doc) fold = null;
      const snapshot = actor.getSnapshot();
      assert.deepEqual(snapshot.context, { fold, clean });
      assert.equal(snapshot.matches({ fold: "open" }), fold !== null);
      assert.equal(snapshot.matches({ clean: "open" }), clean !== null);
    }
    actor.stop();
  }), propertyOptions(t));
});

test("reading view: clean on B survives a fold on A and shows again back on B", () => {
  const actor = createActor(readingViewMachine).start();
  for (const event of [
    { type: "ACTIVE", doc: "b" }, { type: "OPEN_CLEAN", doc: "b" },
    { type: "ACTIVE", doc: "a" }, { type: "OPEN_FOLD", doc: "a" },
  ]) actor.send(event);
  assert.deepEqual(actor.getSnapshot().context, { fold: "a", clean: "b" });
  actor.send({ type: "ACTIVE", doc: "b" });
  assert.deepEqual(actor.getSnapshot().context, { fold: null, clean: "b" });
  actor.send({ type: "OPEN_FOLD", doc: "b" });
  assert.deepEqual(actor.getSnapshot().context, { fold: "b", clean: null });
  actor.stop();
});

// Learning mode as the app drives it: doors send events, and a render step later runs a waiting edit once the mode is off.
// An edit (undo, redo...) pressed while on turns the mode off and runs exactly once, unless the mode comes back first.
class LearningSystem {
  constructor(enabled) {
    this.persisted = [];
    this.ran = [];
    this.actor = createActor(learningModeMachine.provide({ actions: { persist: (_, value) => this.persisted.push(value) } }), { input: { enabled } }).start();
  }
  render() {
    const snapshot = this.actor.getSnapshot();
    if (!snapshot.context.pendingEdit || !snapshot.matches("off")) return;
    this.ran.push(snapshot.context.pendingEdit.action);
    this.actor.send({ type: "EDIT_RAN" });
  }
}
const door = (type, apply) => class {
  constructor(extra) { this.extra = extra; }
  check() { return true; }
  run(model, system) {
    system.actor.send({ type, ...this.extra });
    apply(model, this.extra);
    assert.equal(system.actor.getSnapshot().matches("on"), model.on, `${this}`);
    assert.equal(system.persisted.at(-1) ?? model.start, model.persisted, `${this} persisted`);
  }
  toString() { return `${type}${this.extra ? JSON.stringify(this.extra) : ""}`; }
};
const turnOn = model => { if (!model.on) { model.on = true; model.persisted = true; model.pending = null; } };
const turnOff = model => { if (model.on) { model.on = false; model.persisted = false; } };
const Toggle = door("TOGGLE", model => model.on ? turnOff(model) : turnOn(model));
const Enable = door("ENABLE", turnOn);
const Disable = door("DISABLE", turnOff);
const Edit = door("EDIT", (model, { command }) => { if (model.on) { turnOff(model); model.pending = command.action; } });
const Sync = door("SYNC", (model, { enabled }) => {
  if (enabled && !model.on) { model.on = true; model.pending = null; } else if (!enabled && model.on) model.on = false;
});
class Render {
  check() { return true; }
  run(model, system) {
    system.render();
    if (model.pending) { model.ran.push(model.pending); model.pending = null; }
    assert.deepEqual(system.ran, model.ran, "edits ran");
  }
  toString() { return "render"; }
}

test("learning mode: random doors, edits across mode switches, and late renders keep one mode", t => {
  const commands = [
    fc.constant(new Toggle()), fc.constant(new Enable()), fc.constant(new Disable()), fc.constant(new Render()),
    fc.constantFrom("undo", "redo", "bold").map(action => new Edit({ command: { action } })),
    fc.boolean().map(enabled => new Sync({ enabled })),
  ];
  fc.assert(fc.property(fc.boolean(), fc.commands(commands, { maxCommands: 60 }), (start, steps) => {
    const system = new LearningSystem(start);
    // SYNC follows another window's write without persisting; the model tracks the last value this window wrote.
    const model = { start, on: start, persisted: start, pending: null, ran: [] };
    fc.modelRun(() => ({ model, real: system }), steps);
    system.actor.stop();
  }), propertyOptions(t));
});

// The host side of a remote switch: one stored value, writes and reads that travel through the scheduler.
function toggleHost(s, { refuse = () => false } = {}) {
  // RESET moves the switch to another store (another folder): a write still on its way belongs to the old one.
  const host = { stored: false, store: 0, inFlight: new Map(), most: 0, order: 0 };
  host.write = scheduledCall(s, "write", value => {
    if (refuse(value)) throw new Error("refused");
    host.stored = value;
    return { value, order: ++host.order };
  });
  host.read = scheduledCall(s, "read", () => host.stored);
  return host;
}
function toggleActor(host) {
  const problems = [];
  const actor = createActor(remoteToggleMachine.provide({
    actors: {
      write: fromPromise(async ({ input }) => {
        const store = host.store, count = (host.inFlight.get(store) ?? 0) + 1;
        host.inFlight.set(store, count); host.most = Math.max(host.most, count);
        try { return await host.write(input.value); } finally { host.inFlight.set(store, host.inFlight.get(store) - 1); }
      }),
    },
    actions: { report: (_, problem) => problems.push(problem) },
  }), { input: { value: host.stored } }).start();
  // The app's read: the generation is taken when asked, so a press before the reply wins.
  const read = () => {
    const generation = actor.getSnapshot().context.generation;
    void host.read().then(value => actor.send({ type: "LOADED", value, generation }));
  };
  return { actor, problems, read };
}

test("remote toggle: presses and reads in any order end on the stored value, one write at a time", async t => {
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(fc.constantFrom("toggle", "read"), { minLength: 1, maxLength: 12 }), async (s, steps) => {
    const host = toggleHost(s);
    const { actor, problems, read } = toggleActor(host);
    const expected = steps.filter(step => step === "toggle").length % 2 === 1;
    const done = scheduleSteps(s, steps, step => step === "toggle" ? actor.send({ type: "TOGGLE" }) : read());
    await settle(s);
    await done();
    const snapshot = actor.getSnapshot();
    assert.equal(snapshot.value, "idle");
    assert.equal(host.most <= 1, true, "never two writes at once");
    assert.deepEqual(problems, []);
    assert.equal(snapshot.context.value, expected, "screen shows the last press");
    assert.equal(host.stored, expected, "host stores the last press");
    assert.equal(snapshot.context.confirmed, expected);
    actor.stop();
  }), propertyOptions(t, { numRuns: 150 }));
});

test("remote toggle: the host's news of its own store, however late it arrives, never undoes a press", async t => {
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(fc.constantFrom("toggle", "news"), { minLength: 2, maxLength: 12 }), async (s, steps) => {
    const host = toggleHost(s), { actor } = toggleActor(host);
    // The host reads its store when it sends the news; only the way to the window is slow.
    const arrive = scheduledCall(s, "news", event => actor.send(event));
    const expected = steps.filter(step => step === "toggle").length % 2 === 1;
    const done = scheduleSteps(s, steps, step => step === "toggle" ? actor.send({ type: "TOGGLE" })
      : void arrive({ type: "BROADCAST", value: host.stored, order: ++host.order }));
    await settle(s);
    await done();
    assert.equal(actor.getSnapshot().value, "idle");
    assert.equal(actor.getSnapshot().context.value, expected, "screen shows the last press");
    assert.equal(host.stored, expected, "host stores the last press");
    actor.stop();
  }), propertyOptions(t, { numRuns: 150 }));
});

test("remote toggle: refused writes and news during a write never leave the switch stuck or two writes in flight", async t => {
  const step = fc.oneof(fc.constant({ type: "TOGGLE" }), fc.constant({ type: "RESET" }), fc.boolean().map(value => ({ type: "BROADCAST", value })), fc.constant("read"));
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(step, { minLength: 1, maxLength: 12 }), fc.boolean(), async (s, steps, refuseTrue) => {
    const host = toggleHost(s, { refuse: value => refuseTrue && value });
    const { actor, problems, read } = toggleActor(host);
    const done = scheduleSteps(s, steps, event => {
      if (event === "read") return read();
      if (event.type === "RESET") host.store += 1;
      actor.send(event);
    });
    await settle(s);
    await done();
    const snapshot = actor.getSnapshot();
    assert.equal(snapshot.value, "idle", "every write settles");
    assert.equal(host.most <= 1, true, "never two writes at once to one store");
    assert.equal(snapshot.context.queued, false);
    assert.equal(snapshot.context.value, snapshot.context.confirmed, "idle shows what the host confirmed");
    for (const problem of problems) assert.deepEqual(problem, { reason: "failed", message: "refused" });
    actor.stop();
  }), propertyOptions(t, { numRuns: 150 }));
});

test("remote toggle: a write that never answers times out back to the confirmed value with a message", async () => {
  const problems = [], clock = new SimulatedClock();
  const actor = createActor(remoteToggleMachine.provide({
    actors: { write: fromPromise(never) }, delays: { writeTimeout: 5 },
    actions: { report: (_, problem) => problems.push(problem) },
  }), { input: { value: false }, clock }).start();
  actor.send({ type: "TOGGLE" });
  assert.equal(actor.getSnapshot().context.value, true);
  clock.increment(5);
  assert.equal(actor.getSnapshot().value, "idle");
  assert.equal(actor.getSnapshot().context.value, false);
  assert.deepEqual(problems, [{ reason: "timeout" }]);
  actor.send({ type: "BROADCAST", value: true });
  assert.equal(actor.getSnapshot().context.value, true, "host news is heard again");
  actor.stop();
});

test("busy task: starts while busy are ignored, cancels drop late replies, every run ends once", async t => {
  const step = fc.constantFrom("START", "CANCEL");
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(step, { minLength: 1, maxLength: 12 }), fc.boolean(), async (s, steps, fail) => {
    let inFlight = 0, most = 0, runs = 0;
    const ends = [];
    const call = scheduledCall(s, "task", run => { if (fail) throw new Error("broken"); return run; });
    const actor = createActor(busyTaskMachine.provide({
      actors: {
        task: fromPromise(async () => {
          runs += 1; inFlight += 1; most = Math.max(most, inFlight);
          try { return await call(runs); } finally { inFlight -= 1; }
        }),
      },
      actions: { finished: (_, output) => ends.push(`done ${output}`), failed: (_, problem) => ends.push(problem.reason) },
    }), { input: { timeout: 60_000 } }).start();
    let accepted = 0, cancelled = 0;
    const done = scheduleSteps(s, steps, type => {
      const busy = actor.getSnapshot().matches("running");
      if (type === "START" && !busy) accepted += 1;
      if (type === "CANCEL" && busy) cancelled += 1;
      actor.send({ type });
    });
    await settle(s);
    await done();
    assert.equal(actor.getSnapshot().value, "idle");
    assert.equal(runs, accepted, "one run per start from idle");
    // A cancelled run may still be on its way when the next starts; the machine has stopped listening to it.
    assert.equal(ends.length, accepted - cancelled, "every run that was not cancelled ends exactly once");
    for (const end of ends) assert.match(end, fail ? /^failed$/ : /^done \d+$/);
    assert.ok(most >= 1 || accepted === 0);
    actor.stop();
  }), propertyOptions(t, { numRuns: 150 }));
});

test("busy task: a task that never answers times out once with a message", async () => {
  const ends = [], clock = new SimulatedClock();
  const actor = createActor(busyTaskMachine.provide({
    actors: { task: fromPromise(never) },
    actions: { finished: () => ends.push("done"), failed: (_, problem) => ends.push(problem.reason) },
  }), { input: { timeout: 5 }, clock }).start();
  actor.send({ type: "START" });
  actor.send({ type: "START" });
  clock.increment(5);
  assert.equal(actor.getSnapshot().value, "idle");
  assert.deepEqual(ends, ["timeout"]);
  actor.stop();
});
