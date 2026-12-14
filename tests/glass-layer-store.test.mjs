import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://glass.test/" });
for (const key of ["window", "document", "Element", "MutationObserver"]) globalThis[key] = dom.window[key];
const {
  activeGlassLayer, forgetGlassLayers, patchGlassLayer, publishGlassLayers, readGlassLayers, setActiveGlassLayer, soloGlassLayer,
  useGlassLayerCounts, useGlassLayerSnapshot, useGlassLayers,
} = await import("../src/glass/layers.ts");
const { layerStack } = await import("../shared/glass-layers.mjs");

const note = "Notes/Plexus.md", manual = "user-review";
const stack = [{ id: manual, manual: true, name: "Review", order: 9, removed: false }, ...layerStack()];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const css = name => document.documentElement.style.getPropertyValue(name);
function mark(attributes) {
  const node = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  document.body.append(node);
  return node;
}
function publish(layers = {}, members = { s1: manual }) {
  publishGlassLayers(note, { [manual]: { visible: true, locked: false, opacity: 100 }, ...layers }, { ink: 2, [manual]: 1, "not-a-layer": 5 }, { stack, members });
}

test("a magnet moved onto a manual layer is shown, hidden and dimmed by that layer's generated rule", () => {
  forgetGlassLayers();
  publish();
  const rule = () => document.getElementById("omarkie-manual-layers")?.textContent;
  assert.match(rule(), /\[data-magnet="s1"\],\[data-card="s1"\],\[data-glass-magnet="s1"\]\{opacity:1 !important;visibility:visible !important\}/);
  patchGlassLayer(note, manual, { opacity: 40 });
  assert.match(rule(), /opacity:0\.4 !important;visibility:visible/);
  patchGlassLayer(note, manual, { visible: false });
  assert.match(rule(), /visibility:hidden !important/);
  assert.deepEqual(readGlassLayers().counts, { ink: 2, notes: 0, media: 0, cards: 0, comments: 0, [manual]: 1 }, "unknown layers are not counted");
});

test("solo shows one layer for the session and every other layer, manual ones too, hides", () => {
  forgetGlassLayers();
  publish();
  soloGlassLayer(note, "ink");
  assert.equal(css("--glass-layer-ink-visibility"), "visible");
  assert.equal(css("--glass-layer-notes-visibility"), "hidden");
  assert.match(document.getElementById("omarkie-manual-layers").textContent, /visibility:hidden !important/);
  assert.equal(readGlassLayers().solo, "ink");
  publish();
  assert.equal(readGlassLayers().solo, "ink", "a fresh reply for the same note keeps the session's solo");
  soloGlassLayer(note, undefined);
  assert.equal(css("--glass-layer-notes-visibility"), "visible");
});

test("locking a manual layer makes its magnets inert, and unlocking leaves inert only what a locked shelf still holds", () => {
  forgetGlassLayers();
  document.body.replaceChildren();
  const moved = mark({ "data-magnet": "s1", "data-glass-layer": "notes" });
  const card = mark({ "data-card": "c1", "data-glass-layer": "cards" });
  publish({}, { s1: manual, c1: manual });
  patchGlassLayer(note, manual, { locked: true });
  assert.equal(moved.hasAttribute("inert"), true);
  assert.equal(card.hasAttribute("inert"), true);
  patchGlassLayer(note, "cards", { locked: true });
  patchGlassLayer(note, manual, { locked: false });
  assert.equal(moved.hasAttribute("inert"), false, "the notes shelf is open");
  assert.equal(card.hasAttribute("inert"), true, "the cards shelf is still locked");
  patchGlassLayer(note, "cards", { locked: false });
  assert.equal(card.hasAttribute("inert"), false);
});

test("a mark mounted after a lock arrives inert, whether its own shelf or its manual layer is locked", async () => {
  forgetGlassLayers();
  document.body.replaceChildren();
  publish({ ink: { locked: true }, [manual]: { locked: true } }, { s2: manual });
  const wrapper = document.createElement("section");
  wrapper.innerHTML = '<div data-glass-layer="ink"></div><div data-glass-magnet="s2" data-glass-layer="notes"></div><div data-glass-layer="notes"></div><div data-glass-layer="mystery"></div>';
  document.body.append(wrapper, "plain text");
  const ink = mark({ "data-glass-layer": "ink" });
  await tick();
  const [shelf, member, open, unknown] = wrapper.children;
  assert.equal(shelf.hasAttribute("inert"), true);
  assert.equal(member.hasAttribute("inert"), true, "its manual layer is locked though its shelf is open");
  assert.equal(open.hasAttribute("inert"), false);
  assert.equal(unknown.hasAttribute("inert"), false);
  assert.equal(ink.hasAttribute("inert"), true, "a mark that is itself the added node is checked too");
});

test("the pencil names the active manual layer for its own note only, and forgetting clears it", () => {
  forgetGlassLayers();
  publish();
  setActiveGlassLayer(note, manual);
  assert.equal(activeGlassLayer(note), manual);
  assert.equal(activeGlassLayer("Other.md"), undefined);
  setActiveGlassLayer(note, "user-gone");
  assert.equal(activeGlassLayer(note), undefined, "a layer that no longer exists is not active");
  setActiveGlassLayer("Other.md", manual);
  assert.equal(readGlassLayers().note, "Other.md", "another note starts from a fresh snapshot");
  assert.deepEqual(readGlassLayers().members, {});
  forgetGlassLayers();
  assert.equal(readGlassLayers().note, null);
  assert.equal(activeGlassLayer(null), undefined);
});

test("the hooks answer for their own note and defaults for any other", () => {
  forgetGlassLayers();
  publish({ ink: { opacity: 250 }, notes: { opacity: Number.NaN, visible: "yes" } });
  let seen;
  const View = ({ of }) => { seen = { layers: useGlassLayers(of), counts: useGlassLayerCounts(of), snapshot: useGlassLayerSnapshot(of) }; return null; };
  renderToString(createElement(View, { of: note }));
  assert.equal(seen.layers.ink.opacity, 100, "opacity is clamped");
  assert.equal(seen.layers.notes.opacity, 100, "a bad opacity falls back");
  assert.equal(seen.layers.notes.visible, true, "a bad visibility falls back");
  assert.equal(seen.counts.ink, 2);
  assert.equal(seen.snapshot.members.s1, manual);
  renderToString(createElement(View, { of: "Other.md" }));
  assert.equal(seen.counts.ink, 0);
  assert.equal(seen.layers[manual], undefined);
  assert.equal(seen.snapshot.note, "Other.md");
  assert.deepEqual(seen.snapshot.members, {});
});
