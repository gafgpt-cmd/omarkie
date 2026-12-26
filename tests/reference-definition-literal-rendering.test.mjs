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
  return { root, model, close() { editor.destroy(); container.remove(); } };
}
// A note that holds only link reference definitions has no Markdown block; its last line is shown as a literal line.
const cases = [
  '[x]: http://a "<img src=https://example.invalid/t.png>"',
  '\n[x]: y "<img src=q onerror=alert(1)>"',
  '[x]:\n  y\n  "<style>*{display:none}</style>"',
  '[x]: y "a &amp; <b>b</b>"',
];
for (const source of cases) test(`a definition-only line is shown as text, never parsed as HTML: ${JSON.stringify(source)}`, () => {
  const f = fixture(source), shown = source.split("\n").at(-1);
  assert.equal(f.root.querySelectorAll("img,style,b,script").length, 0);
  const leaves = [...f.root.querySelectorAll("[data-leaf]")];
  assert.ok(leaves.some(leaf => leaf.textContent === shown), `no leaf shows ${JSON.stringify(shown)}: ${JSON.stringify(leaves.map(leaf => leaf.textContent))}`);
  assert.equal(f.model.toMarkdown(), source);
  f.close();
});
