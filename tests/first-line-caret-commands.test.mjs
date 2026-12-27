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
const { applyBlockCommand } = await import("../src/editor/blockCommands.ts");
const key = (root, name) => root.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name }));

// Oracle: a command issued on the blank first line touches that line only; every later line keeps its text.
test("block commands on a blank first line leave the second line alone", () => {
  for (const action of ["heading-1", "heading-2", "bullet-list", "quote", "indent"]) {
    const doc = new MarkdownDocument("\nfoo\nbar");
    doc.selection = { anchor: 0, head: 0 };
    applyBlockCommand(doc, action);
    assert.deepEqual(doc.text.split("\n").slice(1), ["foo", "bar"], action);
  }
  const doc = new MarkdownDocument("\nfoo");
  doc.selection = { anchor: 0, head: 0 };
  assert.equal(applyBlockCommand(doc, "heading-1"), true);
  assert.equal(doc.text, "# \nfoo");
});

test("the caret at the very start reports line 1, column 1 whatever the first character is", () => {
  for (const source of ["foo", "\nfoo", "\n", ""]) assert.deepEqual(new MarkdownDocument(source).cursorAt(0), { line: 1, column: 1 }, JSON.stringify(source));
  assert.deepEqual(new MarkdownDocument("\nfoo").cursorAt(1), { line: 2, column: 1 });
  assert.deepEqual(new MarkdownDocument("\nfoo").cursorAt(3), { line: 2, column: 3 });
});

test("Enter on a blank first line does not continue the list that starts on line 2", () => {
  const list = fixture("\n- item\n"), plain = fixture("\nfoo\n");
  for (const f of [list, plain]) { select(f, 0); assert.deepEqual(f.editor.bookmark(), { anchor: 0, head: 0 }); f.editor.enter(false); }
  assert.equal(list.model.text.match(/^- /gm).length, 1, JSON.stringify(list.model.text));
  assert.ok(list.model.text.endsWith("\n- item\n"));
  // Same keystroke, same blank line: the text below it must not change the result.
  assert.equal(list.model.text.replace("- item", "foo"), plain.model.text);
  list.close(); plain.close();
});

test("Tab on a blank first line does not indent the list item on line 2", () => {
  const f = fixture("\n- item\n");
  select(f, 0);
  key(f.root, "Tab");
  assert.ok(f.model.text.endsWith("\n- item\n"), JSON.stringify(f.model.text));
  f.editor.undo();
  assert.equal(f.model.text, "\n- item\n");
  f.close();
});

test("the rich heading command on a blank first line keeps the list item text", () => {
  const f = fixture("\n- item\n");
  select(f, 0);
  f.editor.command("heading-2");
  assert.equal(f.model.text.split("\n")[1], "- item");
  f.close();
});
