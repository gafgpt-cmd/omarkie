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
const { renderMarkdown } = await import("../src/editor/markdown.ts");
function fixture(text) {
  const container = document.createElement("div"), root = document.createElement("div");
  container.append(root); document.body.append(container);
  const model = new MarkdownDocument(text, "\n");
  const editor = new RichEditor(root, model, "fixture", { change() {}, cursor() {}, image() {}, link() {}, compositionFinished() {} });
  return { root, model, editor, close() { editor.destroy(); container.remove(); } };
}
// Oracle: the document rendered as HTML. Each visible character carries the set of marks around it.
function marks(markdown) {
  const template = document.createElement("template");
  template.innerHTML = renderMarkdown(markdown);
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT), characters = [];
  for (let node; (node = walker.nextNode());) {
    const around = [];
    for (let element = node.parentElement; element; element = element.parentElement) if (["STRONG", "EM", "S", "DEL", "MARK"].includes(element.tagName)) around.push(element.tagName);
    for (const character of node.data) if (character !== "\n") characters.push([character, around.sort().join("+")]);
  }
  return characters;
}
// Clear Format on source[from, to): the characters named in `cleared` lose every mark, all others keep theirs.
function clear(source, from, to, cleared) {
  const f = fixture(source), before = marks(source);
  f.editor.select({ anchor: from, head: to }, false);
  assert.deepEqual(f.editor.bookmark(), { anchor: from, head: to });
  f.editor.clearFormat();
  const text = f.model.text, selection = { ...f.model.selection };
  const expected = before.map(([character, around]) => [character, cleared.includes(character) ? "" : around]);
  assert.deepEqual(marks(text), expected, `${JSON.stringify(source)} [${from}, ${to}) became ${JSON.stringify(text)}`);
  f.editor.undo();
  assert.equal(f.model.text, source);
  f.close();
  return { text, selected: text.slice(Math.min(selection.anchor, selection.head), Math.max(selection.anchor, selection.head)) };
}

test("clearing a bold run inside strikethrough keeps the strikethrough on the text before it", () => {
  const source = "~~a**b**~~ tail\n";
  assert.deepEqual(marks(source).slice(0, 2), [["a", "S"], ["b", "S+STRONG"]]);
  const result = clear(source, source.indexOf("**"), source.indexOf("~~ tail"), "b");
  assert.equal(result.selected, "b");
});

test("clearing the text of a bold-italic word removes both marks", () => {
  const source = "***both*** rest\n";
  assert.deepEqual(marks(source)[0], ["b", "EM+STRONG"]);
  const result = clear(source, 3, 7, "both");
  assert.equal(result.text, "both rest\n");
  assert.equal(result.selected, "both");
});

test("clearing part of a nested mark keeps the styles on both sides and selects the cleared text", () => {
  const nested = clear("**x*abc*y**\n", 5, 6, "b");
  assert.equal(nested.selected, "b");
  const inner = clear("==m**n**o==\n", 5, 6, "n");
  assert.equal(inner.text, "==m==n==o==\n");
  assert.equal(inner.selected, "n");
  const whole = clear("~~a**b**~~ tail\n", 0, 10, "ab");
  assert.equal(whole.text, "ab tail\n");
  assert.equal(whole.selected, "ab");
});
