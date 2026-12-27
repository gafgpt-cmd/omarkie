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
  const editor = new RichEditor(root, model, "fixture", { change() {}, cursor() {}, images() {}, link() {}, compositionFinished() {} });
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

const { applyBlockCommand } = await import("../src/editor/blockCommands.ts");

// Oracle: the saved Markdown after a second press is the text the writer started with.
test("a second press takes code, math and a heading away again", () => {
  const source = "one line\n\nnext\n";
  const code = fixture(source);
  select(code, 3);
  code.editor.codeBlock(); code.editor.codeBlock();
  assert.equal(code.model.text, source);
  code.close();
  for (const action of ["math-block", "heading-1", "heading-3"]) {
    const model = new MarkdownDocument(source, "\n");
    model.selection = { anchor: 3, head: 3 };
    applyBlockCommand(model, action);
    assert.notEqual(model.text, source, action);
    applyBlockCommand(model, action);
    assert.equal(model.text, source, action);
  }
  const named = fixture("```js\nx\n```\n");
  select(named, 6);
  named.editor.codeBlock();
  assert.equal(named.model.text, "```js\nx\n```\n");
  named.close();
});

test("a second press takes superscript, subscript and comment away again", () => {
  const source = "alpha beta gamma\n\nsecond line\n";
  for (const [before, after] of [["^", "^"], ["~", "~"], ["<!-- ", " -->"]]) {
    for (const [from, to] of [[0, 16], [6, 10], [0, source.length - 1]]) {
      const f = fixture(source);
      select(f, from, to);
      f.editor.wrap(before, after);
      assert.notEqual(f.model.text, source, before);
      f.editor.wrap(before, after);
      assert.equal(f.model.text, source, `${before} ${from}-${to}`);
      f.close();
    }
  }
});

test("part of an existing mark is taken away whole, and look-alike markers are left alone", () => {
  for (const [source, from, to, before, after, expected] of [
    ["x^abc^ y\n", 3, 4, "^", "^", "xabc y\n"],
    ["^a^ b ^c^\n", 0, 9, "^", "^", "a b c\n"],
    ["a <!-- note --> b\n", 0, 16, "<!-- ", " -->", "a note b\n"],
    ["~~struck~~\n", 2, 8, "~", "~", "~~~struck~~~\n"],
    ["~5 mg to ~10 mg\n", 3, 8, "~", "~", "~5 ~mg\\ to~ ~10 mg\n"],
  ]) {
    const f = fixture(source);
    select(f, from, to);
    f.editor.wrap(before, after);
    assert.equal(f.model.text, expected, source);
    f.close();
  }
});

test("superscript and subscript over spaces, accents, bold, links and lines render, and a second press restores the text", () => {
  for (const marker of ["^", "~"]) {
    const tag = marker === "^" ? "sup" : "sub";
    for (const [source, picked, expected, marked] of [
      ["alpha beta gamma\n", "alpha beta gamma", "@alpha\\ beta\\ gamma@\n", ["alpha beta gamma"]],
      ["la presión más alta aquí\n", "presión más alta", "la @presión\\ más\\ alta@ aquí\n", ["presión más alta"]],
      ["one **two three** four\n", "one **two three** four", "@one@ **@two\\ three@** @four@\n", ["one", "two three", "four"]],
      ["see [the guide](g.md) now\n", "see [the guide](g.md) now", "@see@ [@the\\ guide@](g.md) @now@\n", ["see", "the guide", "now"]],
      ["first line\nsecond line\n", "first line\nsecond line", "@first\\ line@\n@second\\ line@\n", ["first line", "second line"]],
    ]) {
      const f = fixture(source);
      select(f, source.indexOf(picked), source.indexOf(picked) + picked.length);
      f.editor.wrap(marker, marker);
      assert.equal(f.model.text, expected.replaceAll("@", marker), `${marker} ${source}`);
      // The saved text reopens with the script rendered and no marker left on the page.
      const reopened = fixture(f.model.text);
      const shown = [...reopened.root.querySelectorAll(tag)].map(element => { const copy = element.cloneNode(true); copy.querySelectorAll(".md-meta").forEach(meta => meta.remove()); return copy.textContent; });
      assert.deepEqual(shown, marked, f.model.text);
      reopened.close();
      f.editor.wrap(marker, marker);
      assert.equal(f.model.text, source, `second press ${marker} ${source}`);
      f.editor.wrap(marker, marker);
      select(f, 0, f.model.text.length - 1);
      f.editor.clearFormat();
      assert.doesNotMatch(f.model.text, /[\\^~]/, `clear format ${marker} ${source}`);
      f.close();
    }
  }
});

test("a comment that fills its block stays visible on the page", () => {
  const f = fixture("<!-- remember this -->\n\nnext\n");
  assert.equal(f.root.querySelector(".md-comment-view")?.textContent, "remember this");
  f.close();
});

test("a link reference without display text shows its address, apart from the word before", () => {
  const model = new MarkdownDocument("see\n", "\n");
  model.selection = { anchor: 3, head: 3 };
  applyBlockCommand(model, "reference-link", { value: "https://example.org" });
  assert.equal(model.text, "see [https://example.org][link]\n\n[link]: https://example.org\n");
});
