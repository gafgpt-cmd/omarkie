import assert from "node:assert/strict";
import { test } from "node:test";
import { claimLedger, followString, inkSvg, searchMatches, stringOrder, tidyLayout } from "../shared/board-powers.mjs";
import { canvasHistory, commitCanvas, parseCanvas, serializeCanvas, setGeometry, undoCanvas } from "../shared/json-canvas.mjs";

const card = (id, x, y, extra = {}) => ({ id, type: "text", text: id, x, y, width: 100, height: 60, ...extra });
const edge = (id, fromNode, toNode, extra = {}) => ({ id, fromNode, toNode, ...extra });
// a in the middle, b to its right, c below, d far right but not connected.
const board = () => ({
  nodes: [card("a", 0, 0), card("b", 300, 20), card("c", 10, 300), card("d", 900, 0), { id: "g", type: "group", x: -50, y: -50, width: 1200, height: 600 }],
  edges: [edge("ab", "a", "b"), edge("ca", "c", "a")],
});

test("follow the string walks only to connected cards in the arrow's direction", () => {
  const canvas = board();
  assert.equal(followString(canvas, "a", "right"), "b");
  assert.equal(followString(canvas, "a", "down"), "c");
  assert.equal(followString(canvas, "c", "up"), "a");
  assert.equal(followString(canvas, "a", "left"), null);
  assert.equal(followString(canvas, "b", "right"), null, "d is nearer to the right but has no string");
  assert.equal(followString(canvas, "missing", "right"), null);
});

test("search matches words in any order, without case or accents; empty dims nothing", () => {
  const canvas = { nodes: [card("x", 0, 0, { text: "Cálculo renal" }), card("y", 0, 0, { text: "Hígado" }), { id: "f", type: "file", file: "notes/Renal.md", x: 0, y: 0, width: 100, height: 60 }] };
  assert.deepEqual([...searchMatches(canvas, "RENAL calculo")], ["x"]);
  assert.deepEqual([...searchMatches(canvas, "renal")].sort(), ["f", "x"]);
  assert.equal(searchMatches(canvas, "  "), null);
});

for (const mode of ["tree", "radial"]) test(`tidy as ${mode}: root stays, pinned stays, no two cards overlap, one undo restores`, () => {
  const canvas = {
    nodes: [card("r", 0, 0), card("k1", 5, 5), card("k2", 7, 9), card("k3", 3, 1, { "x-omarkie-pin": true }), card("g1", 2, 2), card("lone", 50, 50)],
    edges: [edge("1", "r", "k1"), edge("2", "r", "k2"), edge("3", "r", "k3"), edge("4", "k1", "g1")],
  };
  const changes = tidyLayout(canvas, { root: "r", mode });
  assert.equal(changes.r, undefined);
  assert.equal(changes.k3, undefined);
  assert.equal(changes.lone, undefined, "a card with no string is left alone");
  const tidied = setGeometry(canvas, changes);
  const moved = tidied.nodes.filter(node => ["r", "k1", "k2", "g1"].includes(node.id));
  for (const a of moved) for (const b of moved) if (a !== b)
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id} overlaps ${b.id}`);
  if (mode === "tree") assert.ok(tidied.nodes.find(node => node.id === "g1").x > tidied.nodes.find(node => node.id === "k1").x, "grandchild one column right");
  const history = commitCanvas(canvasHistory(canvas), tidied);
  assert.deepEqual(undoCanvas(history).canvas, canvas);
});

test("story order follows the arrows from the start of the string", () => {
  const canvas = { nodes: [card("end", 0, 300), card("start", 0, 0), card("mid", 0, 150), card("side", 200, 0)], edges: [edge("1", "start", "mid"), edge("2", "mid", "end")] };
  assert.deepEqual(stringOrder(canvas), ["start", "mid", "end"]);
  assert.deepEqual(stringOrder(canvas, "mid"), ["mid", "end", "start"]);
});

test("claim ledger lists contradictions and text cards with no source", () => {
  const canvas = {
    nodes: [card("bare", 0, 0), card("clip", 0, 100, { "x-omarkie-clip": { file: "a.md", quote: "q" } }), card("cite", 0, 200, { text: "see [[Renal]]" }),
      card("sticky", 0, 300, { "x-omarkie-kind": "sticky" }), card("other", 0, 400)],
    edges: [edge("c", "bare", "clip", { "x-omarkie-relation": "contradicts" }), edge("s", "cite", "clip", { "x-omarkie-relation": "supports" })],
  };
  const ledger = claimLedger(canvas);
  assert.deepEqual(ledger.contradictions, [{ edge: "c", from: "bare", to: "clip" }]);
  assert.deepEqual(ledger.unsourced, ["bare", "other"]);
});

test("ink becomes a standalone SVG card where it was drawn; the board stays valid JSON Canvas", () => {
  const stroke = inkSvg([[100, 100, 0.5], [140, 120, 0.5], [180, 100, 0.5]], { color: "#b42318", size: 4 });
  assert.match(stroke.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]*><path d="M[^"]+" fill="#b42318"\/><\/svg>\n$/);
  assert.ok(stroke.x < 100 && stroke.y < 100 && stroke.x + stroke.width > 180 && stroke.height >= 40);
  const arrow = inkSvg([[0, 0], [10, 3], [200, 0]], { arrow: true, size: 3 });
  assert.match(arrow.svg, /stroke-width="3"/);
  assert.equal(inkSvg([]), null);
  const canvas = { nodes: [{ id: "i", type: "file", file: "b files/ink-i.svg", x: stroke.x, y: stroke.y, width: stroke.width, height: stroke.height, "x-omarkie-kind": "ink" }] };
  const { issues, editable } = parseCanvas(serializeCanvas(canvas));
  assert.deepEqual(issues, []);
  assert.equal(editable, true);
});
