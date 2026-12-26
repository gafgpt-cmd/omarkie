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
function input(root, type, data = null) {
  root.dispatchEvent(new window.InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: type, data }));
}
// CommonMark lets a block start with up to three spaces of indentation; the footnote rule follows it.
for (const indent of ["", " ", "  ", "   "]) test(`a footnote definition indented by ${indent.length} spaces opens in the rich editor and edits in place`, () => {
  const source = `Text[^n1]\n\n${indent}[^n1]: the note\n`;
  const f = fixture(source);
  assert.deepEqual(f.model.nodes.map(node => node.kind), ["paragraph_open", "footnote_definition", "empty"]);
  const definition = f.root.querySelector(".md-footnote-definition");
  assert.ok(definition, "the definition is rendered");
  assert.equal(definition.querySelector("[data-leaf]").textContent, "the note");
  assert.equal(definition.querySelector(".footnote-label").textContent, "1.");
  const at = source.indexOf("note");
  f.editor.model.selection = { anchor: at, head: at }; f.editor.restore();
  input(f.root, "insertText", "short ");
  assert.equal(f.model.toMarkdown(), `Text[^n1]\n\n${indent}[^n1]: the short note\n`);
  f.close();
});
