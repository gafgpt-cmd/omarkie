import assert from "node:assert/strict";
import { test } from "node:test";
import {
  glassLayerDefaults, glassLayerIds, glassLayerOf, glassLayerNames, layerCounts, layerCreated, layerPatch,
  layerMembers, layerMeta, layerStack, layerState, layerStates, magnetLayerOf, manualLayerId, manualLayers, newManualLayerId,
  studySheetLayer, validGlassLayer, validLayerId,
} from "../shared/glass-layers.mjs";

test("every magnet kind joins one of five shared layers, never its own", () => {
  assert.deepEqual([...glassLayerIds], ["ink", "notes", "media", "cards", "comments"]);
  assert.equal(new Set(glassLayerIds.map(id => glassLayerNames[id])).size, 5);
  assert.equal(glassLayerOf("ink"), "ink");
  assert.equal(glassLayerOf("sticky"), "notes");
  assert.equal(glassLayerOf("sticker"), "notes");
  assert.equal(glassLayerOf("arrow"), "notes");
  assert.equal(glassLayerOf("image"), "media");
  assert.equal(glassLayerOf("card"), "cards");
  assert.equal(glassLayerOf("comment"), "comments");
  assert.equal(glassLayerOf("mystery"), null);
  assert.equal(validGlassLayer("notes"), true);
  assert.equal(validGlassLayer("element-42"), false);
});

test("counts add up per layer and a layer is created on first use", () => {
  const counts = layerCounts([{ kind: "sticky" }, { kind: "image" }, { kind: "sticker" }, { fields: { kind: "card" } }, { kind: "sticker" }]);
  assert.deepEqual(counts, { ink: 0, notes: 3, media: 1, cards: 1, comments: 0 });
  assert.equal(layerCreated("media", glassLayerDefaults, 1), true);
  assert.equal(layerCreated("media", glassLayerDefaults, 0), false);
  assert.equal(layerCreated("comments", glassLayerDefaults, 0, 2), true);
  assert.equal(layerCreated("ink", { visible: true, locked: false, opacity: 60 }, 0), true);
  assert.equal(layerCreated("ink", { visible: false, locked: false, opacity: 100 }, 0), true);
  assert.equal(layerCreated("element-42", glassLayerDefaults, 5), false);
});

test("study sheets keep their content filters but draw on one of the five layers", () => {
  assert.equal(studySheetLayer("highlights"), "ink");
  assert.equal(studySheetLayer("images"), "media");
  assert.equal(studySheetLayer("notes"), "notes");
  assert.equal(studySheetLayer("doubts"), "notes");
  assert.equal(studySheetLayer("tutor-answers"), "cards");
  assert.equal(studySheetLayer("proposals"), "cards");
  assert.equal(studySheetLayer("unknown"), "notes");
});

test("existing study sheets migrate into the shared layers without loss", () => {
  const sheets = ["notes", "doubts", "highlights", "images", "tutor-answers", "proposals", "exam", "glossary"];
  for (const sheet of sheets) {
    const layer = studySheetLayer(sheet);
    assert.equal(validGlassLayer(layer), true);
    // A sheet that already holds content makes its target layer exist even before any magnet lands.
    assert.equal(layerCreated(layer, glassLayerDefaults, 0, 1), true);
  }
  assert.equal(layerCounts([{ kind: "sticky" }]).notes, 1);
});

test("layer patches accept only the three controls with sane values", () => {
  assert.deepEqual(layerPatch({ visible: false }), { visible: false });
  assert.deepEqual(layerPatch({ locked: true, opacity: 42.6 }), { locked: true, opacity: 43 });
  assert.throws(() => layerPatch({}), /Supply a layer change/);
  assert.throws(() => layerPatch({ visible: "yes" }), /true or false/);
  assert.throws(() => layerPatch({ opacity: 101 }), /between 0 and 100/);
  assert.throws(() => layerPatch({ opacity: "half" }), /between 0 and 100/);
});

test("saved fields decode to defaults and clamp opacity", () => {
  const saved = new Map([
    ["notes", new Map([["visible", { value: false }], ["locked", { value: true }], ["opacity", { value: 150 }]])],
    ["media", new Map([["opacity", { value: "x" }]])],
  ]);
  assert.deepEqual(layerState(saved, "notes"), { visible: false, locked: true, opacity: 100 });
  assert.deepEqual(layerState(saved, "media"), { ...glassLayerDefaults });
  assert.deepEqual(layerStates(saved).ink, { ...glassLayerDefaults });
  assert.deepEqual(layerState({ notes: { opacity: { value: 42.6 } } }, "notes"), { visible: true, locked: false, opacity: 43 });
});

test("manual layers get user- ids, names, an order and can be removed", () => {
  const id = newManualLayerId();
  assert.equal(manualLayerId(id), true);
  assert.equal(validLayerId(id), true);
  assert.equal(validLayerId("notes"), true);
  assert.equal(manualLayerId("notes"), false);
  assert.equal(manualLayerId("user-"), false);
  assert.equal(manualLayerId(`user-${"x".repeat(33)}`), false);
  assert.deepEqual(layerPatch({ name: "  Exam  ", order: 5.5 }), { name: "Exam", order: 5.5 });
  assert.deepEqual(layerPatch({ removed: true }), { removed: true });
  assert.throws(() => layerPatch({ name: " " }), /1-60 characters/);
  assert.throws(() => layerPatch({ name: "x".repeat(61) }), /1-60 characters/);
  assert.throws(() => layerPatch({ order: Infinity }), /order must be a number/);
  assert.throws(() => layerPatch({ order: 2e6 }), /order must be a number/);
  assert.throws(() => layerPatch({ removed: "yes" }), /true or false/);
});

test("the stack lists every layer top first and a manual layer sits where its order puts it", () => {
  assert.deepEqual(layerStack(new Map()).map(entry => entry.id), ["ink", "notes", "media", "cards", "comments"]);
  const saved = {
    "user-top": { name: { value: "Top" }, order: { value: 5 } },
    "user-mid": { name: { value: "Middle" }, order: { value: 2.5 } },
    "user-gone": { name: { value: "Gone" }, order: { value: 9 }, removed: { value: true } },
    "user-noname": { order: { value: 7 } },
  };
  const stack = layerStack(saved);
  assert.deepEqual(stack.map(entry => entry.id), ["user-top", "ink", "notes", "user-mid", "media", "cards", "comments"]);
  assert.deepEqual(stack.filter(entry => entry.manual).map(entry => entry.name), ["Top", "Middle"]);
  assert.deepEqual(manualLayers(saved).map(layer => layer.id), ["user-top", "user-mid"]);
  assert.deepEqual(Object.keys(layerStates(saved)), ["ink", "notes", "media", "cards", "comments", "user-top", "user-mid"]);
  assert.equal(layerMeta(saved, "notes").name, glassLayerNames.notes);
  assert.equal(layerCreated("user-mid", glassLayerDefaults, 0), true);
});

test("a moved magnet sits on its manual layer until that layer is deleted; ink never moves", () => {
  const saved = { "user-a": { name: { value: "A" } }, "user-b": { name: { value: "B" }, removed: { value: true } } };
  const magnets = [
    { id: "s1", kind: "sticky", fields: { layer: "user-a" } },
    { id: "c1", fields: { kind: "card", layer: "user-a" } },
    { id: "s2", kind: "sticky", fields: { layer: "user-b" } },
    { id: "i1", kind: "ink", fields: { layer: "user-a" } },
    { id: "m1", kind: "image", fields: { layer: "notes" } },
  ];
  assert.equal(magnetLayerOf(magnets[0], saved), "user-a");
  assert.equal(magnetLayerOf(magnets[2], saved), "notes");
  assert.equal(magnetLayerOf(magnets[2]), "user-b");
  assert.equal(magnetLayerOf(magnets[3], saved), "ink");
  assert.equal(magnetLayerOf(magnets[4], saved), "media");
  assert.deepEqual(layerCounts(magnets, saved), { ink: 1, notes: 1, media: 1, cards: 0, comments: 0, "user-a": 2 });
  assert.deepEqual(layerMembers(magnets, saved), { s1: "user-a", c1: "user-a" });
});
