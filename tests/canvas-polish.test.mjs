import assert from "node:assert/strict";
import { test } from "node:test";
import { initHistory, layerOf, layoutExplode, pushHistory, stepHistory } from "../src/components/explode/explode-model.ts";

test("canvas-polish: layerOf maps artefact kinds into the 5 Explode layers", () => {
  assert.equal(layerOf("card"), "cards");
  assert.equal(layerOf("question"), "cards");
  assert.equal(layerOf("note"), "notes");
  assert.equal(layerOf("label"), "notes");
  assert.equal(layerOf("highlight"), "highlights");
  assert.equal(layerOf("ink"), "ink");
  assert.equal(layerOf("clip"), "clips");
  assert.equal(layerOf("drawing"), "clips");
});

test("canvas-polish: layoutExplode respects per-piece side overrides (fling)", () => {
  const parts = [{ line: 1, kind: "text", source: "Hemodynamics." }];
  const artefacts = [
    { id: "c1", line: 1, kind: "card", text: "Q1" },
    { id: "n1", line: 1, kind: "clip", text: "Excerpt" },
  ];
  const base = layoutExplode(parts, artefacts, "kind");
  assert.equal(base.artefacts.find(a => a.id === "a:c1")?.side, "right");
  assert.equal(base.artefacts.find(a => a.id === "a:n1")?.side, "left");

  const flung = layoutExplode(parts, artefacts, "kind", new Map(), { c1: "left", n1: "right" });
  assert.equal(flung.artefacts.find(a => a.id === "a:c1")?.side, "left");
  assert.equal(flung.artefacts.find(a => a.id === "a:n1")?.side, "right");
});

test("canvas-polish: CameraHistory tracks Alt+Left / Alt+Right and truncates forward stack on new branch", () => {
  let h = initHistory({ level: "element", id: "p:1" });
  h = pushHistory(h, { level: "element", id: "p:3" });
  h = pushHistory(h, { level: "section", section: 0 });
  assert.equal(h.index, 2);

  const back1 = stepHistory(h, -1);
  assert.deepEqual(back1.focus, { level: "element", id: "p:3" });
  const back2 = stepHistory(back1.history, -1);
  assert.deepEqual(back2.focus, { level: "element", id: "p:1" });
  const fwd = stepHistory(back2.history, 1);
  assert.deepEqual(fwd.focus, { level: "element", id: "p:3" });

  // Pushing from middle drops old forward branch.
  const branched = pushHistory(fwd.history, { level: "note" });
  assert.equal(branched.stack.length, 3);
  assert.deepEqual(branched.stack[2], { level: "note" });
});
