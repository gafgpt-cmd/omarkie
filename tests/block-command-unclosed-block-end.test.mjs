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

// A writer is mid-way through a code fence or an html block at the end of the note (not closed yet),
// with the caret on the blank last line, and clicks quote, list or heading: that line belongs to the
// open block, so the command must not stamp markdown syntax into it.
const actions = ["quote", "unordered-list", "ordered-list", "task-list", "heading-1", "heading-up", "heading-down"];
for (const source of ["Intro\n\n```js\nconst dose = 1;\n", "Intro\n\n```js\nconst dose = 1;\n\n", "Intro\n\n<div>\nhello\n", "<!--\nnote\n\n", "~~~\ncode\n "]) {
  test(`block commands leave the blank last line of an unclosed block alone: ${JSON.stringify(source)}`, () => {
    for (const action of actions) {
      const f = fixture(source);
      f.editor.select({ anchor: source.length, head: source.length }, false);
      f.editor.command(action);
      assert.equal(f.model.text, source, action);
      f.close();
    }
  });
}

// Control: once the block is closed (a closing fence, or a blank line after a div), the last line is ordinary text and the commands apply.
for (const source of ["```\ncode\n```\n", "```\ncode\n```\n\n", "<div>\nhello\n\n"]) test(`block commands still format the blank last line after a closed block: ${JSON.stringify(source)}`, () => {
  for (const [action, prefix] of [["quote", "> "], ["unordered-list", "- "], ["heading-1", "# "]]) {
    const f = fixture(source);
    f.editor.select({ anchor: source.length, head: source.length }, false);
    f.editor.command(action);
    assert.equal(f.model.text, source + prefix, action);
    f.close();
  }
});
