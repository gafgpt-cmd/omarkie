import assert from "node:assert/strict";
import test from "node:test";
import { forgetGlassLayers, publishGlassLayers, queueGlassRead, queueGlassWrite, readGlassLayers } from "../src/glass/layers.ts";

// The bug: a pen stroke was on the page while Layers still showed the count from before it.
// The rule: whatever order saves land in, whichever are refused and whichever count reads fail,
// the count in Layers is the number of marks the page shows.
const handSteps = 3;
const turn = () => new Promise(resolve => setImmediate(resolve));

// What the page shows: every step of the hand so far, without the refused ones. A step on its way counts as made.
// A mark that was never saved can be neither erased nor put back.
function shownBy(steps) {
  const shown = new Set(["first"]), kept = new Set(["first"]);
  for (const { act, mark, refused } of steps) {
    if (refused) continue;
    if (act === "draw") { shown.add(mark); kept.add(mark); }
    else if (act === "erase") shown.delete(mark);
    else if (kept.has(mark)) shown.add(mark);
  }
  return shown;
}

// Plays one order. `choices` picks each event in turn; past its end the first one possible is taken.
// Returns how many events were possible at each turn, so the caller can walk every order.
async function play(run, choices) {
  const scope = `orders-${run}`, steps = [], saved = new Set(["first"]), everSaved = new Set(["first"]), open = [], path = [];
  let request;
  const ask = (kind, about) => new Promise((resolve, reject) => { request = { kind, about, resolve, reject }; });
  const recount = () => queueGlassRead(scope, () => true, async fresh => {
    const counts = await ask("count").catch(() => undefined);
    if (counts && fresh()) publishGlassLayers(scope, {}, counts);
  });
  const hand = (act, mark) => {
    const step = { act, mark, refused: false };
    steps.push(step);
    void queueGlassWrite(scope, async () => { await ask("save", step); void recount(); }, { mark, layer: "ink", act: { draw: "add", erase: "delete", restore: "restore" }[act] }).catch(() => undefined);
  };
  const land = ({ act, mark }) => {
    if (act === "erase") saved.delete(mark); else { saved.add(mark); everSaved.add(mark); }
  };
  forgetGlassLayers();
  publishGlassLayers(scope, {}, { ink: 1 });
  for (;;) {
    await turn();
    const page = shownBy(steps), told = steps.map(step => `${step.act} ${step.mark}${step.refused ? " (refused)" : ""}`).join(", ");
    assert.equal(readGlassLayers().counts.ink, page.size, `after ${path.join(" > ")}\nthe hand: ${told}`);
    const events = [];
    if (request) {
      const { kind, about, resolve, reject } = request;
      const answer = (label, reply) => events.push([label, () => { request = undefined; reply(); }]);
      if (kind === "count") answer("the count is read", () => resolve({ ink: saved.size }));
      else if (about.act === "draw" || everSaved.has(about.mark)) answer(`${about.act} is saved`, () => { land(about); resolve(); });
      answer(`${kind === "count" ? "the count read" : about.act} fails`, () => { if (about) about.refused = true; reject(new Error("The disk is full.")); });
    }
    if (steps.length < handSteps) {
      events.push(["the hand draws", () => hand("draw", `stroke-${steps.length}`)]);
      const newest = [...page].at(-1), gone = new Set(steps.filter(step => step.act === "draw" && step.refused).map(step => step.mark));
      const erased = steps.filter(step => step.act === "erase" && !page.has(step.mark) && !gone.has(step.mark)).at(-1);
      if (newest) events.push(["the hand erases", () => hand("erase", newest)]);
      if (erased) events.push(["the hand puts it back", () => hand("restore", erased.mark)]);
    }
    if (!events.length) break;
    const [label, happen] = events[choices[open.length] ?? 0];
    open.push(events.length);
    path.push(label);
    happen();
  }
  assert.deepEqual([...saved].sort(), [...shownBy(steps)].sort(), "the page shows what the store holds once everything is answered");
  return open;
}

test("the Layers count is the number of strokes on the page after every event, in every order of three hand steps, their saves and their count reads", async t => {
  let orders = 0;
  for (let choices = []; choices;) {
    const open = await play(orders++, choices);
    const taken = open.map((_, at) => choices[at] ?? 0);
    const last = taken.findLastIndex((choice, at) => choice + 1 < open[at]);
    choices = last < 0 ? undefined : [...taken.slice(0, last), taken[last] + 1];
  }
  t.diagnostic(`${orders} orders`);
  forgetGlassLayers();
});
