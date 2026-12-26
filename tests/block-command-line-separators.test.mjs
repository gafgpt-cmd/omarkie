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
const paste = (root, text) => {
  const event = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files: [], types: ["text/plain"], getData: type => type === "text/plain" ? text : "" } });
  root.dispatchEvent(event);
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const key = (root, name) => root.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name }));

// A writer pastes text copied from a PDF or a web page, which can carry U+2028 / U+2029 inside a line,
// then formats that line from the menu or with Tab: the command applies and the pasted text survives intact.
for (const separator of ["\u2028", "\u2029"]) {
  const line = `Dose${separator}per kilo`;
  test(`heading, list and indent commands format a pasted line holding U+${separator.codePointAt(0).toString(16).toUpperCase()}`, async () => {
    for (const [action, expected] of [
      ["heading-2", `## ${line}`], ["heading-up", `# ${line}`], ["unordered-list", `- ${line}`],
      ["ordered-list", `1. ${line}`], ["task-list", `- [ ] ${line}`], ["indent", `  ${line}`],
    ]) {
      const f = fixture("");
      f.editor.select({ anchor: 0, head: 0 }, false);
      paste(f.root, line);
      await settle();
      assert.equal(f.model.text, line, "paste landed");
      f.editor.select({ anchor: 2, head: 2 }, false);
      if (action === "heading-up") f.editor.command("heading-2");
      assert.doesNotThrow(() => f.editor.command(action), action);
      assert.equal(f.model.text, expected, action);
      f.close();
    }
  });

  test(`Tab and Shift+Tab indent and outdent a list item holding U+${separator.codePointAt(0).toString(16).toUpperCase()}`, () => {
    const source = `- first\n- ${line}\n`;
    const f = fixture(source);
    f.editor.select({ anchor: 10, head: 10 }, false);
    key(f.root, "Tab");
    assert.equal(f.model.text, `- first\n  - ${line}\n`);
    f.root.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Tab", shiftKey: true }));
    assert.equal(f.model.text, source);
    f.close();
  });
}
