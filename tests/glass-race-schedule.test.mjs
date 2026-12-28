import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import fc from "fast-check";
import { GlassService } from "../electron/glass-service.mjs";
import { propertyOptions, scheduleSteps, scheduledCall } from "./race-harness.mjs";

// The scheduler picks the order in which writes land, replies come back and the person acts; every order must end the same way.
const dom = new JSDOM("<!doctype html><body></body>", { url: "https://glass.test/" });
for (const key of ["window", "document", "Element", "MutationObserver"]) globalThis[key] = dom.window[key];
const { forgetGlassLayers, patchGlassLayer, publishGlassLayers, queueGlassRead, queueGlassWrite, readGlassLayers } = await import("../src/glass/layers.ts");
const { didStep, forgetSteps, goToStep, historyList, historyPlace, ownHistory, redidStep, redoLast, stepComing, undidStep, undoLast } = await import("../src/app-history.ts");

const settle = async s => { do { await s.waitIdle(); await new Promise(resolve => setImmediate(resolve)); } while (s.count() > 0); };

// Owners write through a reply that lands later; app Undo may ask an owner while its write is still on the way.
test("app undo and redo never take back more than one owner step per press, and every step stays reachable, whatever order writes and undos land in", async t => {
  const step = fc.record({ owner: fc.constantFrom("page", "glass", "cards"), op: fc.constantFrom("edit", "edit", "undo", "redo") });
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(step, { maxLength: 16 }), async (s, steps) => {
    const owners = new Map(), releases = [], answers = [];
    let taken = 0, put = 0, stamp = 0;
    for (const name of ["page", "glass", "cards"]) {
      const own = { done: [], undone: [] };
      owners.set(name, own);
      releases.push(ownHistory(name, {
        undo: () => s.schedule(Promise.resolve(), `${name} undo lands`).then(() => {
          if (!own.done.length) return;
          own.undone.push(own.done.pop()); taken += 1; undidStep(name);
        }),
        redo: () => s.schedule(Promise.resolve(), `${name} redo lands`).then(() => {
          if (!own.undone.length) return;
          own.done.push(own.undone.pop()); put += 1; redidStep(name);
        }),
      }));
    }
    try {
      const stepped = scheduleSteps(s, steps, ({ owner, op }) => {
        const own = owners.get(owner);
        if (op === "edit") void s.schedule(Promise.resolve(), `${owner} write lands`).then(() => { own.done.push(++stamp); own.undone.length = 0; didStep(owner); });
        else answers.push((op === "undo" ? undoLast() : redoLast()).then(took => ({ op, took })));
      });
      await settle(s);
      await stepped();
      const results = await Promise.all(answers);
      const count = op => results.filter(result => result.op === op && result.took).length;
      assert.equal(taken, count("undo"), "every app Undo that answered yes took back exactly one owner step");
      // A new step landing while a Redo is on its way cuts the redo branch: that press is used up and puts nothing back.
      assert.ok(put <= count("redo"), "no app Redo puts back more than one owner step");
      // Every step an owner still holds is reachable from app Undo, newest first, one per press.
      for (;;) {
        const before = taken, pending = undoLast();
        await settle(s);
        if (!(await pending)) break;
        assert.equal(taken, before + 1, "one press, one step");
      }
      for (const [name, own] of owners) assert.deepEqual(own.done, [], `${name} keeps no step app Undo cannot reach`);
    } finally {
      for (const release of releases) release();
      forgetSteps();
    }
  }), propertyOptions(t, { numRuns: 200 }));
});

// The page records a letter at once; Glass and the highlights record a mark when its write lands, or never when it fails.
// The person makes a few steps and presses the keys before any of them landed: the end must be what the keys would do with nothing slow.
test("undo and redo follow the order the steps were made in, however late their writes land and whichever of them fail", async t => {
  const edit = fc.record({ owner: fc.constantFrom("page", "glass", "study"), captured: fc.boolean(), lands: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }) });
  const round = fc.record({ edits: fc.array(edit, { maxLength: 4 }), presses: fc.array(fc.constantFrom("undo", "undo", "redo"), { maxLength: 4 }) });
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(round, { minLength: 1, maxLength: 5 }), async (s, rounds) => {
    const owners = new Map(), releases = [];
    for (const name of ["page", "glass", "study"]) {
      const own = { done: [], undone: [], tail: Promise.resolve() };
      own.queue = (label, run) => own.tail = own.tail.then(() => s.schedule(Promise.resolve(), `${name} ${label}`)).then(run);
      owners.set(name, own);
      const replay = (from, to, tell) => own.queue("replay", () => { if (from.length) { to.push(from.pop()); tell(name); } });
      releases.push(ownHistory(name, { undo: () => replay(own.done, own.undone, undidStep), redo: () => replay(own.undone, own.done, redidStep) }));
    }
    let past = [], future = [], id = 0;
    try {
      for (const { edits, presses } of rounds) {
        for (const [index, { owner, captured, lands }] of edits.entries()) {
          const own = owners.get(owner), step = { owner, id: ++id, lands: lands || owner === "page" };
          const land = () => { if (step.lands) { own.done.push(step.id); own.undone.length = 0; didStep(owner); } return step.lands; };
          // A cutout is captured before its write is queued, and its write fails or its capture does.
          if (owner === "page") land();
          else if (owner === "glass" && captured && !edits.slice(index + 1).some(later => later.owner === "glass")) {
            const place = historyPlace(), write = () => stepComing(owner, own.queue("write", land), place);
            void stepComing(undefined, s.schedule(Promise.resolve(), "capture").then(() => lands || step.id % 2 ? write() : undefined), place);
          } else void stepComing(owner, own.queue("write", land));
          past.push(step);
          if (step.lands) future = [];
        }
        for (const press of presses) {
          void (press === "undo" ? undoLast() : redoLast());
          if (press === "undo") { const step = past.pop(); if (step?.lands) future.push(step); }
          else { past = past.filter(step => step.lands); if (future.length) past.push(future.pop()); }
        }
        await settle(s);
        past = past.filter(step => step.lands);
        for (const [name, own] of owners) assert.deepEqual(own.done, past.filter(step => step.owner === name).map(step => step.id), `${name} holds what the keys left`);
        assert.deepEqual(historyList().steps.map(step => step.owner), [...past, ...future.toReversed()].map(step => step.owner), "the History panel lists the steps in the order they were made");
        assert.equal(historyList().at, past.length);
      }
    } finally {
      for (const release of releases) release();
      forgetSteps();
    }
  }), propertyOptions(t, { numRuns: 300 }));
});

test("a step on its way holds a History jump back, keeps later steps ready for Redo, and ends with its document", async () => {
  const done = [], undone = [];
  const release = ownHistory("page", { undo: () => { undone.push(done.pop()); undidStep("page"); }, redo: () => { done.push(undone.pop()); redidStep("page"); } });
  const type = value => { done.push(value); undone.length = 0; didStep("page"); };
  const cut = () => { const write = Promise.withResolvers(); void stepComing("glass", write.promise); return { land() { didStep("glass", "Cut out"); write.resolve(true); }, fail: () => write.reject(new Error("The capture came back empty.")) }; };
  try {
    type("a");
    const failing = cut(), jump = goToStep();
    failing.fail();
    assert.equal(await jump, true);
    assert.deepEqual(done, [], "the jump goes on once the step on its way is settled");
    await redoLast();

    const slow = cut();
    type("b");
    assert.equal(await undoLast(), true, "a step made after the one on its way goes at once");
    assert.deepEqual(done, ["a"]);
    slow.land();
    await redoLast();
    assert.deepEqual(done, ["a", "b"], "and Redo still puts it back once the older step landed");
    assert.deepEqual(historyList().steps.map(step => step.name ?? step.owner), ["page", "Cut out", "page"]);

    // A picture still being read, then a letter and a stroke: Glass holds the stroke under the picture, so the list does too.
    const picture = Promise.withResolvers(), place = historyPlace();
    void stepComing(undefined, picture.promise, place);
    type("d");
    cut().land();
    await stepComing("glass", (async () => didStep("glass", "Add picture") ?? true)(), place);
    picture.resolve(true);
    assert.deepEqual(historyList().steps.slice(3).map(step => step.name ?? step.owner), ["page", "Cut out", "Add picture"]);

    const left = cut();
    const press = undoLast();
    forgetSteps();
    type("c");
    left.fail();
    assert.equal(await press, true);
    assert.deepEqual(done, ["a", "b", "d", "c"], "an Undo pressed in one document takes nothing from the next");
  } finally { release(); forgetSteps(); }
});

// The layer panel toggles first on screen, writes behind a per-note queue, then reloads; a reload reply that left before a newer
// toggle must never paint the old value back.
test("a layer reload reply never paints a value older than the newest toggle", async t => {
  const step = fc.oneof(fc.constantFrom(0, 35, 70, 100).map(opacity => ({ toggle: opacity })), fc.constant({ reload: true }));
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(step, { maxLength: 12 }), async (s, steps) => {
    const scope = "Notes/Race.md";
    const store = { opacity: 100 };
    let issued = 100, seq = 0;
    const painted = [];
    forgetGlassLayers();
    const glass = scheduledCall(s, "glass", request => {
      if (request.action === "layer") { store.opacity = request.opacity; return { ok: true }; }
      return { ok: true, value: { layers: { ink: { visible: true, locked: false, opacity: store.opacity } } } };
    });
    const load = async () => {
      const mine = ++seq;
      await queueGlassRead(scope, () => mine === seq, async fresh => {
        const reply = await glass({ action: "layers" });
        if (!fresh()) return;
        publishGlassLayers(scope, reply.value.layers);
        painted.push({ shown: reply.value.layers.ink.opacity, newest: issued });
      });
    };
    const toggle = async opacity => {
      patchGlassLayer(scope, "ink", { opacity });
      issued = opacity;
      await queueGlassWrite(scope, () => glass({ action: "layer", layer: "ink", opacity }));
      await load();
    };
    const stepped = scheduleSteps(s, steps, value => void ("toggle" in value ? toggle(value.toggle) : load()));
    await settle(s);
    await stepped();
    for (const { shown, newest } of painted) assert.equal(shown, newest, "a painted reload shows the newest toggle");
    assert.equal(store.opacity, issued, "the store ends on the newest toggle");
    if (readGlassLayers().note === scope) assert.equal(readGlassLayers().layers.ink.opacity, issued, "the screen ends on the newest toggle");
  }), propertyOptions(t, { numRuns: 200 }));
});

// Requests from several panels reach the service in any order while earlier ones are still writing.
// Mutations and history queue behind each other, so the end state must match the same requests sent one at a time,
// and reads racing the writes must keep the note's id.
const anchor = { version: 2, landmarks: [{ kind: "block", block: "A paragraph.", headings: ["Note"] }] };
async function vault(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-race-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data");
  await mkdir(root); await mkdir(appData);
  await writeFile(path.join(root, "note.md"), "# Note\n\nA paragraph.\n");
  const service = await new GlassService({ root, appData, device: "race-device" }).open({ passive: true });
  return {
    request: (action, value = {}) => service.request({ note: "note.md", action, ...value }),
    close: () => service.close(),
  };
}
const outcome = promise => promise.then(value => ({ ok: true, history: value?.undoState ?? value?.history ?? null }), error => ({ ok: false, error: error.message }));
const view = async request => {
  const list = await request("list"), layers = await request("layers");
  return { magnets: list.magnets.map(({ id, fields }) => ({ id, fields })), trash: list.trash.map(item => item.id), layers: layers.layers, stack: layers.stack,
    history: await request("history") };
};

test("Glass requests issued in any order while earlier ones still write end where the same order sent one at a time ends", async t => {
  const call = fc.oneof(
    fc.constantFrom("a", "b").map(magnet => ["add", { magnet, fields: { kind: "sticky", text: "New", anchor } }]),
    fc.tuple(fc.constantFrom("a", "b"), fc.constantFrom("One", "Two")).map(([magnet, text]) => ["set", { magnet, fields: { text } }]),
    fc.constantFrom("a", "b").map(magnet => ["delete", { magnet }]),
    fc.constantFrom(0, 40).map(opacity => ["layer", { layer: "ink", opacity }]),
    fc.constant(["layer", { layer: "user-r", name: "Review", order: 2 }]),
    fc.constant(["undo", {}]),
    fc.constant(["redo", {}]),
  );
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(call, { minLength: 1, maxLength: 8 }), async (s, calls) => {
    const racing = await vault(t), sequential = await vault(t);
    try {
      const order = [], outcomes = [], reads = [];
      for (const [action, value] of calls) {
        void s.schedule(Promise.resolve(), `${action} ${JSON.stringify(value).slice(0, 40)}`).then(() => {
          order.push([action, value]);
          outcomes.push(outcome(racing.request(action, value)));
          reads.push(racing.request("list").then(list => list.id));
        });
      }
      await settle(s);
      const raced = await Promise.all(outcomes), ids = await Promise.all(reads);
      const expected = [];
      for (const [action, value] of order) expected.push(await outcome(sequential.request(action, value)));
      assert.deepEqual(raced, expected, "each request answers as it would alone, in the order it arrived");
      const end = await view(racing.request);
      assert.deepEqual(end, await view(sequential.request), "the Glass ends the same");
      assert.ok(ids.every(id => id === ids[0]), "reads racing the writes keep one note id");
    } finally {
      await racing.close(); await sequential.close();
    }
  }), propertyOptions(t, { numRuns: 25 }));
});
