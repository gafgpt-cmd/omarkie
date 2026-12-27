import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://editor.test/" });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "HTMLElement", "HTMLInputElement", "HTMLTableCellElement", "HTMLTableRowElement", "MutationObserver", "DOMParser", "getComputedStyle"])
  globalThis[key] = dom.window[key];
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { RichEditor } = await import("../src/editor/RichEditor.ts");
function fixture(text) {
  const container = document.createElement("div"), root = document.createElement("div");
  container.append(root); document.body.append(container);
  const model = new MarkdownDocument(text, "\n");
  const editor = new RichEditor(root, model, "fixture", { change() {}, cursor() {}, images() {}, link() {}, compositionFinished() {} });
  return { root, model, editor, close() { editor.destroy(); container.remove(); } };
}
const select = (f, anchor, head = anchor) => f.editor.select({ anchor, head }, false);
const { tableRowCells } = await import("../src/editor/richRender.ts");
const { createMarkdown } = await import("../shared/markdown.mjs");

// Oracle: markdown-it decides what each cell holds (it drops the backslash of an escaped pipe); the editor's own row splitter must agree with it.
function parsedCells(row) {
  const tokens = createMarkdown().parse(`| h1 | h2 | h3 | h4 |\n| --- | --- | --- | --- |\n${row}\n`, {});
  const body = tokens.findIndex(token => token.type === "tbody_open");
  assert.ok(body > 0, `not a table row: ${row}`);
  return tokens.slice(body).filter(token => token.type === "inline").map(token => token.content);
}
test("a table row is split into the cells markdown-it sees", () => {
  const rows = ["| a | b | c | d |", "| a \\| b | c | d | e |", "| a \\\\| b | c | d | e |", "| a \\\\\\| b | c | d | e |", "| a \\\\ | b | c | d |", "| $\\\\|x\\\\|$ | norm | c | d |", "| `p\\|q` | r | s | t |"];
  for (const row of rows) {
    const cells = tableRowCells(row), parsed = parsedCells(row);
    assert.equal(parsed.length, 4, row);
    assert.deepEqual(cells.map(cell => cell.raw.replaceAll("\\|", "|")), parsed, row);
    for (const cell of cells) assert.equal(row.slice(cell.start, cell.end), cell.raw, row);
  }
});

test("table commands keep a cell that contains a backslash followed by an escaped pipe", () => {
  const row = "| $\\\\|x\\\\|$ | norm |", source = `| formula | name |\n| --- | --- |\n${row}\n`;
  const f = fixture(source);
  const widths = () => [...f.root.querySelectorAll("tr")].map(line => line.cells.length);
  assert.deepEqual(widths(), [2, 2]);
  select(f, source.indexOf("norm"));
  f.editor.command("table-format");
  assert.equal(f.model.text, source);
  f.editor.command("table-row");
  assert.deepEqual(widths(), [2, 2, 2]);
  assert.ok(f.model.text.includes(row), JSON.stringify(f.model.text));
  f.editor.command("table-column");
  assert.deepEqual(widths(), [3, 3, 3]);
  assert.ok(f.model.text.includes("| $\\\\|x\\\\|$ | norm |  |"), JSON.stringify(f.model.text));
  f.close();
});
