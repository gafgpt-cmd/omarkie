import assert from "node:assert/strict";
import { test } from "node:test";
import { linkKey } from "../shared/board-links.mjs";
import { closeNote, toScraps, wrapNote } from "../shared/board-notes.mjs";
import { recallCard, recallScene } from "../shared/board-recall.mjs";

const card = (id, x, y, link) => ({ id, type: "text", text: id, x, y, width: 200, height: 100, ...(link ? { [linkKey]: link } : {}) });
const canvas = {
  nodes: [
    { id: "g", type: "group", label: "Group", x: -1000, y: -1000, width: 4000, height: 4000 },
    card("near", 300, 0), card("far", 5000, 5000), card("other-note", 0, 200, { file: "b.md", layer: "cards", kind: "card", line: 3, id: "m1" }),
    card("target", 0, 0, { file: "a.md", layer: "cards", kind: "card", line: 3, id: "m1" }),
  ],
  edges: [],
};

test("the review card finds its board card by note and Glass element", () => {
  assert.equal(recallCard(canvas, { note: "a.md", magnet: "m1" })?.id, "target");
  assert.equal(recallCard(canvas, { note: "a.md", magnet: "m2" }), null);
  assert.equal(recallCard(canvas, { note: "a.md" }), null);
});

test("the scene frames the card and its nearest neighbours, never groups", () => {
  const scene = recallScene(canvas, { note: "a.md", magnet: "m1" }, 2);
  assert.deepEqual(scene.neighbours.map(node => node.id), ["other-note", "near"]);
  assert.ok(scene.frame.x < 0 && scene.frame.y < 0);
  assert.ok(scene.frame.x + scene.frame.width > 500 && scene.frame.y + scene.frame.height > 300);
  assert.equal(recallScene(canvas, { note: "c.md", magnet: "m1" }), null);
});

test("a card inside a closed note is asked for where it stands once the note opens, and a scrap never is", () => {
  // Bug: spatial recall found no card once its note was closed on the board.
  const a = canvas.nodes.find(node => node.id === "target"), b = card("beside", 0, 160);
  const open = wrapNote({ nodes: [a, b], edges: [] }, ["target", "beside"], { file: "a.md", label: "a", id: "note" });
  const scene = recallScene(closeNote(open, "note"), { note: "a.md", magnet: "m1" });
  assert.deepEqual([scene.target.id, scene.target.x, scene.target.y, scene.neighbours.map(node => node.id)], ["target", 0, 0, ["beside"]]);
  assert.equal(recallScene(toScraps(canvas, ["target"]), { note: "a.md", magnet: "m1" }), null);
  assert.deepEqual(recallScene(toScraps(canvas, ["near"]), { note: "a.md", magnet: "m1" }, 2).neighbours.map(node => node.id), ["other-note", "far"]);
});
