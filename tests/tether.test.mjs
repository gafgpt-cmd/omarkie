import assert from "node:assert/strict";
import { test } from "node:test";
import { frameFocus, layoutExplode, peekTarget, rectVisible, tetherLive } from "../src/components/explode/explode-model.ts";

const parts = [
  { line: 1, kind: "heading", source: "# Ward Guide" },
  { line: 3, kind: "text", source: "Intravenous furosemide relieves pulmonary congestion quickly." },
  { line: 5, kind: "text", source: "Avoid hypotonic fluids in acute hyponatremia." },
];

const artefacts = [
  { id: "excerpt-1", line: 3, kind: "clip", text: "furosemide relieves pulmonary congestion", quote: "furosemide relieves pulmonary congestion" },
  { id: "card-1", line: 5, kind: "card", text: "Hyponatremia fluid rule?" },
];

test("OM-150: peekTarget resolves artefact focus to its source part and returns undefined on parts/note", () => {
  const layout = layoutExplode(parts, artefacts, "kind");
  assert.deepEqual(peekTarget(layout, { level: "element", id: "a:excerpt-1" }), { from: "a:excerpt-1", to: "p:3" });
  assert.deepEqual(peekTarget(layout, { level: "element", id: "a:card-1" }), { from: "a:card-1", to: "p:5" });
  assert.equal(peekTarget(layout, { level: "element", id: "p:3" }), undefined);
  assert.equal(peekTarget(layout, { level: "note" }), undefined);
});

test("OM-150: tetherLive is true when both source part and excerpt are visible in viewport", () => {
  const layout = layoutExplode(parts, artefacts, "kind");
  const view = { w: 1280, h: 800 };
  const whole = frameFocus(layout, { level: "note" }, view).viewport;
  const excerpt = layout.artefacts.find(item => item.id === "a:excerpt-1");
  assert.ok(excerpt);
  assert.equal(tetherLive(layout, excerpt, whole, view), true, "whole-note map shows both source and excerpt");

  // Viewport panned far below the world: neither is visible.
  assert.equal(rectVisible(excerpt, { x: 0, y: -5000, zoom: 1 }, view), false);
  assert.equal(tetherLive(layout, excerpt, { x: 0, y: -5000, zoom: 1 }, view), false);
});
