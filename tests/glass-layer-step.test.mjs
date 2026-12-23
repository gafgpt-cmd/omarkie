import assert from "node:assert/strict";
import test from "node:test";

globalThis.window ??= new EventTarget();
const { onLayerStep, stepLayer } = await import("../src/glass/layer-step.ts");
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("a layer key pressed while Learning mode mounts waits, then replays once and in order", async () => {
  stepLayer("layer-next", true);
  stepLayer("layer-previous", true);
  const first = [], second = [];
  const offFirst = onLayerStep(event => first.push(event.detail));
  const offSecond = onLayerStep(event => second.push(event.detail));
  assert.deepEqual(first, [], "replay waits for every list mounted in the same pass");
  await settle();
  assert.deepEqual(first, ["layer-next", "layer-previous"]);
  assert.deepEqual(second, ["layer-next", "layer-previous"]);
  stepLayer("layer-next", true);
  assert.deepEqual(first.at(-1), "layer-next", "a mounted list gets the key at once");
  offFirst(); offSecond();
  await settle();
  assert.equal(first.length, 3, "nothing replays twice");
});

test("a layer key with Learning mode off drops, as before, and clears a stale wait", async () => {
  assert.equal(stepLayer("layer-next", true), true);
  assert.equal(stepLayer("layer-previous", false), false, "the caller says that no layer shows");
  const seen = [];
  const off = onLayerStep(event => seen.push(event.detail));
  await settle();
  assert.deepEqual(seen, []);
  off();
});
