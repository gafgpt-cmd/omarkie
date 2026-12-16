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
const { didStep, forgetSteps, ownHistory, redidStep, redoLast, undidStep, undoLast } = await import("../src/app-history.ts");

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
