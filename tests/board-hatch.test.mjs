import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutExplode } from "../src/components/explode/explode-model.ts";
import { boardFileForNote, explodeToCanvas } from "../src/components/explode/explode-canvas.ts";
import { canvasEdges, canvasNodes } from "../shared/json-canvas.mjs";

test("OM-154: boardFileForNote pairs each Markdown note with the same .canvas file", () => {
  assert.equal(boardFileForNote("ward.md"), "ward.canvas");
  assert.equal(boardFileForNote("clinic/notes.markdown"), "clinic/notes.canvas");
});

test("OM-154: explodeToCanvas maps parts & artefacts to JSON Canvas nodes without duplicating on re-open", () => {
  const layout = layoutExplode(
    [
      { line: 1, kind: "heading", source: "# Ward Guide" },
      { line: 3, kind: "text", source: "Intravenous furosemide relieves congestion." },
    ],
    [{ id: "sticky-1", line: 3, kind: "note", text: "Check potassium" }],
    "kind",
  );

  const first = explodeToCanvas(layout, "ward.md");
  const nodes1 = canvasNodes(first.canvas);
  const edges1 = canvasEdges(first.canvas);
  assert.equal(nodes1.length, 3);
  assert.equal(edges1.length, 1);
  assert.ok(first.focusMap["p:3"], "part focus maps to a canvas node id");
  assert.ok(first.focusMap["a:sticky-1"], "artefact focus maps to a canvas node id");

  // Re-opening the same .canvas file preserves existing nodes and adds zero duplicates.
  const second = explodeToCanvas(layout, "ward.md", first.canvas);
  assert.equal(canvasNodes(second.canvas).length, 3);
  assert.equal(canvasEdges(second.canvas).length, 1);
  assert.equal(second.focusMap["p:3"], first.focusMap["p:3"]);
  assert.equal(second.focusMap["a:sticky-1"], first.focusMap["a:sticky-1"]);
});

test("OM-154: re-opening after a paragraph is inserted above keeps each card on its own text", () => {
  const heading = { line: 1, kind: "heading", source: "# Ward Guide" };
  const furosemide = "Intravenous furosemide relieves congestion.";
  const before = layoutExplode([heading, { line: 3, kind: "text", source: furosemide }],
    [{ id: "sticky-1", line: 3, kind: "note", text: "Check potassium" }], "kind");
  const first = explodeToCanvas(before, "ward.md");

  const after = layoutExplode([heading, { line: 3, kind: "text", source: "Monitor urine output." }, { line: 5, kind: "text", source: furosemide }],
    [{ id: "sticky-1", line: 5, kind: "note", text: "Check potassium" }], "kind");
  const second = explodeToCanvas(after, "ward.md", first.canvas);
  const nodes = canvasNodes(second.canvas);
  assert.equal(nodes.length, 4);
  assert.equal(nodes.filter(node => node.text === furosemide).length, 1);
  assert.equal(second.focusMap["p:5"], first.focusMap["p:3"]);
  assert.equal(nodes.find(node => node.id === second.focusMap["p:3"])?.text, "Monitor urine output.");
  assert.equal(canvasEdges(second.canvas).length, 1);
});

test("OM-154: re-opening after a typo fix updates the same card in place and keeps its edge", () => {
  const heading = { line: 1, kind: "heading", source: "# Ward Guide" };
  const sticky = [{ id: "sticky-1", line: 3, kind: "note", text: "Check potassium" }];
  const first = explodeToCanvas(layoutExplode([heading, { line: 3, kind: "text", source: "Intravenous furosemid relieves congestion." }], sticky, "kind"), "ward.md");
  const fixed = "Intravenous furosemide relieves congestion.";
  const second = explodeToCanvas(layoutExplode([heading, { line: 3, kind: "text", source: fixed }], sticky, "kind"), "ward.md", first.canvas);

  const nodes = canvasNodes(second.canvas), edges = canvasEdges(second.canvas);
  assert.equal(nodes.length, 3);
  assert.equal(second.focusMap["p:3"], first.focusMap["p:3"]);
  assert.equal(nodes.find(node => node.id === second.focusMap["p:3"])?.text, fixed);
  assert.equal(edges.length, 1);
  assert.equal(edges[0].fromNode, second.focusMap["p:3"]);

  const third = explodeToCanvas(layoutExplode([heading, { line: 3, kind: "text", source: fixed }], sticky, "kind"), "ward.md", second.canvas);
  assert.equal(canvasNodes(third.canvas).length, 3);
  assert.equal(canvasEdges(third.canvas).length, 1);
});

test("a paragraph changed in the note never overwrites a card rewritten on the board", () => {
  const heading = { line: 1, kind: "heading", source: "# Ward Guide" };
  const layout = source => layoutExplode([heading, { line: 3, kind: "text", source }], [], "kind");
  const first = explodeToCanvas(layout("Give furosemide."), "ward.md");
  const mine = "My own summary: watch the potassium.";
  const edited = { ...first.canvas, nodes: canvasNodes(first.canvas).map(node => node.id === first.focusMap["p:3"] ? { ...node, text: mine } : node) };
  const second = explodeToCanvas(layout("Give torasemide."), "ward.md", edited);
  const card = canvasNodes(second.canvas).find(node => node.id === first.focusMap["p:3"]);
  assert.equal(card.text, mine);
  const added = canvasNodes(second.canvas).find(node => node.id === second.focusMap["p:3"]);
  assert.equal(added.text, "Give torasemide.");
  assert.ok(added.x >= card.x + card.width || added.y >= card.y + card.height, "the new card does not cover the rewritten one");
  const third = explodeToCanvas(layout("Give bumetanide."), "ward.md", second.canvas);
  assert.equal(canvasNodes(third.canvas).length, 3);
  assert.equal(third.focusMap["p:3"], second.focusMap["p:3"]);
});
