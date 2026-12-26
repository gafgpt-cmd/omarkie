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
  return { model, editor, close() { editor.destroy(); container.remove(); } };
}

// A writer puts the caret inside a heading and inserts a math block: the heading stays and the block lands below it.
test("inserting a math block with the caret on a heading keeps the heading text", () => {
  for (const [source, caret] of [["# Results\n", 4], ["## Results\n\nBody text\n", 10], ["Intro\n\n### Results", 12]]) {
    const f = fixture(source), heading = source.split("\n").find(line => line.startsWith("#"));
    f.editor.select({ anchor: caret, head: caret }, false);
    f.editor.command("math-block");
    const lines = f.model.text.split("\n");
    assert.ok(lines.includes(heading), JSON.stringify(f.model.text));
    assert.match(f.model.text, new RegExp(`${heading}\\n\\n\\$\\$\\n\\n\\$\\$`), JSON.stringify(f.model.text));
    assert.equal(f.model.text.slice(f.model.selection.head - 3, f.model.selection.head), "$$\n", "caret sits inside the new block");
    f.editor.undo();
    assert.equal(f.model.text, source);
    f.close();
  }
});

test("inserting a math block on a plain paragraph still wraps that paragraph", () => {
  const f = fixture("x + y\n");
  f.editor.select({ anchor: 2, head: 2 }, false);
  f.editor.command("math-block");
  assert.match(f.model.text, /^\$\$\nx \+ y\n\$\$\n/);
  f.close();
});
