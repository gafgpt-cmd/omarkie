import assert from "node:assert/strict";
import { test } from "node:test";
import { cardLayer, cardLink, elementCard, linkKey, relinkCard, selectionCard, sendCard } from "../shared/board-links.mjs";
import { parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

test("selection and element cards link back to the note and carry their layer", () => {
  const text = selectionCard({ file: "Cardio/Beta.md", quote: "Beta blockers reduce heart rate.", line: 5, headings: ["Effects"] });
  assert.deepEqual(cardLink(text), { file: "Cardio/Beta.md", line: 5, layer: "text", kind: "text" });
  assert.equal(cardLayer(text), "text");
  assert.match(text.text, /^> Beta blockers/);

  const sticky = elementCard({ file: "Cardio/Beta.md", id: "m1", kind: "sticky", text: "Check dose", line: 7 }, "Sticky note");
  assert.deepEqual(cardLink(sticky), { file: "Cardio/Beta.md", line: 7, layer: "notes", kind: "sticky", id: "m1" });
  assert.match(sticky.text, /^Check dose\n\nSticky note · \[\[Cardio\/Beta\|Beta\]\]$/);
  assert.equal(cardLayer(elementCard({ file: "a.md", id: "i", kind: "image", text: "", line: 0 }, "Image")), "media");
  assert.equal(cardLayer(elementCard({ file: "a.md", id: "c", kind: "card", text: "Q", line: 2 }, "AI card")), "cards");
  assert.equal(cardLayer(elementCard({ file: "a.md", id: "s", kind: "study", layer: "cards", text: "Q", line: 2 }, "Study card")), "cards");
  assert.equal(elementCard({ file: "a.md", id: "i", kind: "image", text: " ", line: 0 }, "Image").text.split("\n")[0], "Image", "an element without words shows its name");
});

test("every Glass kind sends to its layer; a timestamp card keeps the second it plays from", () => {
  const layer = (kind, extra = {}) => cardLayer(elementCard({ file: "a.md", id: kind, kind, text: "x", line: 2, ...extra }, kind));
  assert.deepEqual(["ink", "comment", "voice", "timestamp"].map(kind => layer(kind)), ["ink", "comments", "media", "media"]);
  assert.equal(layer("tile", { layer: "text" }), "text");
  const pin = { ...elementCard({ file: "a.md", id: "p1", kind: "timestamp", text: "▶ 1:05", line: 4, time: 65.5, timeline: "tl1" }, "Timestamp"), id: "n1" };
  const round = parseCanvas(serializeCanvas({ nodes: [pin], edges: [] })).canvas.nodes[0];
  assert.deepEqual(cardLink(round), { file: "a.md", line: 4, layer: "media", kind: "timestamp", id: "p1", time: 65.5, timeline: "tl1" });
  assert.equal(cardLink({ [linkKey]: { file: "a.md", time: -1, timeline: "tl1" } }).time, undefined, "a bad second is dropped");
  assert.equal(cardLink({ [linkKey]: { file: "a.md", time: 3 } }).time, undefined, "a second without its Timeline is dropped");
});

test("links survive a JSON Canvas round trip; board-made and foreign cards have no layer", () => {
  const sticky = { ...elementCard({ file: "a.md", id: "m1", kind: "sticker", text: "★", line: 3 }, "Sticker"), id: "n1" };
  const canvas = parseCanvas(serializeCanvas({ nodes: [sticky, { id: "n2", type: "text", text: "mine", x: 0, y: 0, width: 100, height: 100 }], edges: [] })).canvas;
  assert.deepEqual(cardLink(canvas.nodes[0]), { file: "a.md", line: 3, layer: "notes", kind: "sticker", id: "m1" });
  assert.equal(cardLayer(canvas.nodes[1]), null);
  assert.equal(cardLayer({ id: "f", type: "file", file: "a.md" }), "text");
  assert.equal(cardLink({ [linkKey]: { file: "a.canvas" } }), null, "links only point at notes");
  assert.equal(cardLink({ [linkKey]: { file: "a.md", layer: "bogus", line: -2 } }).layer, "notes");
});

test("the first sent card brings the note card; sent cards stack beside it", () => {
  const board = { nodes: [{ id: "x", type: "text", text: "mine", x: 0, y: 0, width: 200, height: 100 }], edges: [] };

  const one = sendCard(board, selectionCard({ file: "Cardio/Beta.md", quote: "One", line: 2 }));
  const two = sendCard(one.canvas, elementCard({ file: "Cardio/Beta.md", id: "m", kind: "sticky", text: "Two", line: 4 }, "Sticky note"));
  const [mine, note, first, second] = two.canvas.nodes;
  assert.equal(note.file, "Cardio/Beta.md");
  assert.ok(note.x + note.width <= mine.x, "the note card goes left of what was there");
  assert.ok(first.x >= note.x + note.width && second.x === first.x, "cards sit right of the note card");
  assert.ok(second.y >= first.y + first.height, "each card goes below the last one");
  assert.notEqual(one.id, two.id);
  assert.doesNotThrow(() => parseCanvas(serializeCanvas(two.canvas)));
});

test("re-anchor moves only the link line of a linked card", () => {
  const card = elementCard({ file: "Cardio/Beta.md", id: "m1", kind: "sticky", text: "Check dose", line: 7 }, "Sticky note");
  const { canvas, id } = sendCard(parseCanvas("").canvas, card);
  const moved = relinkCard(canvas, id, 12);
  const node = moved.nodes.find(item => item.id === id);
  assert.deepEqual(cardLink(node), { file: "Cardio/Beta.md", line: 12, layer: "notes", kind: "sticky", id: "m1" });
  assert.equal(node.text, card.text);
  assert.equal(relinkCard(moved, id, 12), moved, "same line: no change");
  const plain = moved.nodes.find(item => item.type === "file");
  assert.equal(relinkCard(moved, plain.id, 3), moved, "unlinked card is left alone");
  assert.equal(relinkCard(moved, "missing", 3), moved);
});
