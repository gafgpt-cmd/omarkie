import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownElements } from "../shared/element-model.mjs";
import { createMarkdown } from "../shared/markdown.mjs";

const md = createMarkdown();
// The page shows one <th> or <td> per cell; the halo pairs them with the cell elements by position.
const shown = text => [...md.render(text).matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(match => match[1].replace(/<[^>]+>/g, "").trim());
const cells = text => markdownElements(text).filter(element => element.kind === "table-cell");

const nested = {
  quote: "> | a | b |\n> | - | - |\n> | one | two |\n",
  callout: "> [!NOTE]\n> | a | b |\n> | - | - |\n> | one | two |\n",
  "quote in a quote": "> > | a | b |\n> > | - | - |\n> > | one | two |\n",
  "list item": "- | a | b |\n  | - | - |\n  | one | two |\n",
  "numbered item": "1. | a | b |\n   | - | - |\n   | one | two |\n",
  "second line of an item": "- Doses\n\n  | a | b |\n  | - | - |\n  | one | two |\n",
  "quote in an item": "- > | a | b |\n  > | - | - |\n  > | one | two |\n",
};

test("a table inside a quote, a callout or a list has exactly the cells the page shows", () => {
  for (const [where, text] of Object.entries(nested)) {
    assert.deepEqual(shown(text), ["a", "b", "one", "two"], `${where}: the parser reads a 2x2 table`);
    const found = cells(text);
    assert.deepEqual(found.map(cell => cell.markdown), shown(text), where);
    assert.deepEqual(found.map(cell => text.slice(cell.from, cell.to)), ["a", "b", "one", "two"], `${where}: each range holds its own cell`);
    assert.deepEqual(found.map(cell => cell.column), [1, 2, 1, 2], `${where}: columns count from the table's first cell`);
  }
});

test("a top-level table is read as before, with or without its outer pipes", () => {
  for (const text of ["| a | b |\n| - | - |\n| one | two |\n", "a | b\n--- | ---\none | two\n"]) {
    const found = cells(text);
    assert.deepEqual(found.map(cell => cell.markdown), ["a", "b", "one", "two"]);
    assert.deepEqual(found.map(cell => text.slice(cell.from, cell.to)), ["a", "b", "one", "two"]);
  }
});
