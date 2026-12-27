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
const blocks = f => f.model.nodes.map(node => [node.kind, node.source]);

// CommonMark: the info string of a backtick fence cannot contain a backtick, so this line is a paragraph of inline code.
test("Enter after a paragraph that starts with triple-backtick inline code does not open a code block", () => {
  for (const line of ["```a``` b", "```js``` is an info string", "- ```x``` item"]) {
    const source = `${line}\n\nnext\n`;
    const f = fixture(source);
    assert.ok(blocks(f).every(([kind]) => kind !== "fence"), line);
    select(f, line.length);
    f.editor.enter(false);
    assert.ok(blocks(f).every(([kind]) => kind !== "fence"), `${line} -> ${JSON.stringify(f.model.text)}`);
    assert.ok(blocks(f).some(([kind, text]) => kind === "paragraph_open" && text === "next"), JSON.stringify(blocks(f)));
    assert.ok(!f.model.text.slice(line.length).includes("`"), JSON.stringify(f.model.text));
    f.close();
  }
});

test("Enter after a real fence opening still closes the fence", () => {
  const f = fixture("```js\n");
  select(f, 5);
  f.editor.enter(false);
  assert.equal(f.model.text, "```js\n\n```\n");
  assert.deepEqual(f.model.selection, { anchor: 6, head: 6 });
  f.close();
  const listed = fixture("- ```js\n");
  select(listed, 7);
  listed.editor.enter(false);
  assert.equal(listed.model.text, "- ```js\n  \n  ```\n");
  listed.close();
  const tilde = fixture("~~~a~~~ b\n");
  select(tilde, 9);
  tilde.editor.enter(false);
  assert.equal(tilde.model.text, "~~~a~~~ b\n\n~~~\n");
  tilde.close();
});
