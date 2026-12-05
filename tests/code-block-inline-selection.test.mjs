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
// A fence opens in CodeMirror only once it has loaded; loading it first makes every run open the same fences.
await (await import("../src/editor/loadCodeMirror.ts")).loadCodeMirror();
function fixture(text) {
  const container = document.createElement("div"), root = document.createElement("div");
  container.append(root); document.body.append(container);
  const model = new MarkdownDocument(text, "\n");
  const editor = new RichEditor(root, model, "fixture", { change() {}, cursor() {}, image() {}, link() {}, compositionFinished() {} });
  return { root, model, editor, close() { editor.destroy(); container.remove(); } };
}
const select = (f, anchor, head = anchor) => f.editor.select({ anchor, head }, false);
const blocks = f => f.model.nodes.map(node => [node.kind, node.source]);

test("Code Block on a selection inside a line fences only the selection", () => {
  const source = "before word after\n\nnext paragraph\n";
  const f = fixture(source);
  select(f, source.indexOf("word"), source.indexOf("word") + 4);
  f.editor.codeBlock();
  // Oracle: the parsed result. The selection is the whole body of one fence; everything else stays prose.
  assert.deepEqual(blocks(f), [["paragraph_open", "before "], ["fence", "```\nword\n```"], ["paragraph_open", " after"], ["paragraph_open", "next paragraph"], ["empty", ""]]);
  assert.equal(f.model.text.replace(/\n?```\n?/g, ""), source);
  const head = f.model.selection.head;
  assert.equal(f.model.text.slice(head - 4, head), "word");
  f.editor.undo();
  assert.equal(f.model.text, source);
  f.close();
});

test("Code Block at the end of a heading starts the fence on its own line", () => {
  const source = "# Heading\n\nnext\n";
  const f = fixture(source);
  select(f, 9);
  f.editor.codeBlock();
  assert.deepEqual(blocks(f).slice(0, 3), [["heading_open", "# Heading"], ["fence", "```\n\n```"], ["paragraph_open", "next"]]);
  f.close();
});

test("Code Block on whole lines and on a paragraph caret keeps its existing output", () => {
  const lines = fixture("one line\nsecond\n\nnext\n");
  select(lines, 0, 15);
  lines.editor.codeBlock();
  assert.equal(lines.model.text, "```\none line\nsecond\n```\n\nnext\n");
  lines.close();
  const caret = fixture("one line\n\nnext\n");
  select(caret, 3);
  caret.editor.codeBlock();
  assert.equal(caret.model.text, "```\none line\n```\n\nnext\n");
  assert.deepEqual(caret.model.selection, { anchor: 7, head: 7 });
  caret.close();
});
