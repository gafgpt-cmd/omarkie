import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownElements } from "../shared/element-model.mjs";
import { swapDiff } from "../shared/element-swap.mjs";
import { createMarkdown } from "../shared/markdown.mjs";

const md = createMarkdown();
// GFM: every row shows as many cells as the header; a short row is padded and a long one is cut.
// The halo pairs the page's <th>/<td> with the cell elements by position, so the two lists must line up.
const shown = text => [...md.render(text).matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(match => match[1].replace(/<[^>]+>/g, "").trim());
const cells = text => markdownElements(text).filter(element => element.kind === "table-cell");

test("a row shorter than the header still lines up with the page, and so does every row after it", () => {
  const text = "| a | b |\n| - | - |\n| 1 |\n| 2 | 3 |\n";
  assert.deepEqual(shown(text), ["a", "b", "1", "", "2", "3"]);
  assert.deepEqual(cells(text).map(cell => cell.markdown), shown(text));
  assert.deepEqual(cells(text).map(cell => [cell.row, cell.column]), [[1, 1], [1, 2], [3, 1], [3, 2], [4, 1], [4, 2]]);
});

test("a row longer than the header keeps only the cells the page shows", () => {
  const text = "| a | b |\n| - | - |\n| 1 | 2 | 3 |\n| 4 | 5 |\n";
  assert.deepEqual(shown(text), ["a", "b", "1", "2", "4", "5"]);
  assert.deepEqual(cells(text).map(cell => cell.markdown), shown(text));
});

test("rewriting the cell under the pointer changes that cell, whatever rows came before", () => {
  for (const text of ["| a | b |\n| - | - |\n| 1 |\n| 2 | 3 |\n", "| a | b |\n| - | - |\n| 1 | 2 | 3 |\n| 2 | 3 |\n"]) {
    const at = shown(text).lastIndexOf("3");
    const next = swapDiff(text, cells(text)[at], ["new"]).next;
    assert.equal(next.split("\n")[3], "| 2 | new |");
    assert.deepEqual(next.split("\n").slice(0, 3), text.split("\n").slice(0, 3), "earlier rows are untouched");
  }
});

test("filling the padded cell of a short row gives that row its second cell", () => {
  const text = "| a | b |\n| - | - |\n| 1 |\n";
  const [, , , padded] = cells(text);
  assert.ok(padded, "short row includes a padded second cell");
  assert.equal(padded.markdown, "");
  assert.deepEqual(shown(swapDiff(text, padded, [" filled |"]).next), ["a", "b", "1", "filled"]);
});

test("even rows are read as before", () => {
  const text = "| a | b |\n| - | - |\n| | 3 |\n| 4 | |\n";
  assert.deepEqual(cells(text).map(cell => cell.markdown), ["a", "b", "", "3", "4", ""]);
  assert.deepEqual(cells(text).map(cell => text.slice(cell.from, cell.to)), ["a", "b", "", "3", "4", ""]);
});
