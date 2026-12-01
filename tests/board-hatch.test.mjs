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
