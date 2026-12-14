import assert from "node:assert/strict";
import { test } from "node:test";
import { boardOutline, cardTitle } from "../shared/board-outline.mjs";

const card = (id, x, y, extra) => ({ id, x, y, width: 100, height: 60, ...extra });

test("a board folds into an outline: group = heading, card = bullet in reading order, edge = arrow line", () => {
  const canvas = {
    nodes: [
      card("outer", 0, 0, { type: "group", label: "Heart", width: 800, height: 600 }),
      card("inner", 20, 200, { type: "group", label: "Drugs", width: 400, height: 300 }),
      card("b", 300, 40, { type: "text", text: "## Rate\nmore words" }),
      card("a", 40, 40, { type: "text", text: "> Beta blockers" }),
      card("c", 40, 240, { type: "file", file: "Cardio/Beta.md", subpath: "#Effects" }),
      card("free", 1000, 0, { type: "link", url: "https://example.org" }),
      card("same", 20, 200, { type: "group", label: "", width: 400, height: 300 }),
    ],
    edges: [{ id: "e1", fromNode: "a", toNode: "c", label: "see" }, { id: "e2", fromNode: "b", toNode: "free" }, { id: "e3", fromNode: "a", toNode: "gone" }],
  };
  assert.equal(boardOutline(canvas, "Cardio"), [
    "# Cardio", "",
    "- https://example.org", "",
    "## Heart", "",
    "- Beta blockers", "- Rate", "",
    "### Drugs", "",
    "#### Group", "",
    "- Cardio/Beta.md#Effects", "",
    "## Connections", "",
    "- Beta blockers → Cardio/Beta.md#Effects (see)", "- Rate → https://example.org", "",
  ].join("\n"));
});

test("outline words are translatable and an empty board is just its title", () => {
  assert.equal(boardOutline({ nodes: [], edges: [] }, "B"), "# B\n");
  assert.equal(cardTitle({ id: "x", type: "text", text: "  \n" }, { empty: "(vacía)" }), "(vacía)");
  assert.match(boardOutline({ nodes: [card("a", 0, 0, { type: "text", text: "A" }), card("b", 0, 99, { type: "text", text: "B" })], edges: [{ id: "e", fromNode: "a", toNode: "b" }] }, "B", { connections: "Enlaces" }), /## Enlaces\n\n- A → B\n$/);
});
