import test from "node:test";
import assert from "node:assert/strict";
import { MarkdownDocument } from "../src/editor/model.ts";

const blocks = doc => doc.nodes.map(node => [node.kind, node.from, node.to, node.source, node.line]);
// Oracle: a document parsed from scratch from the same text and caret.
function parsedFresh(doc) {
  const twin = new MarkdownDocument(doc.toMarkdown(), doc.lineEnding);
  twin.selection = { ...doc.selection }; twin.refreshCaret();
  return twin;
}
function compose(doc, steps) {
  doc.beginComposition();
  for (const [from, to, text] of steps) doc.replace(from, to, text, "composition");
  return doc.endComposition();
}

test("committing an IME composition leaves the block tree of the committed text", () => {
  const cases = [
    ["hello world wonderful", { anchor: 0, head: 5 }, [[0, 5, "n"], [0, 1, "你"]], "你 world wonderful"],
    ["hello", { anchor: 5, head: 5 }, [[5, 5, "ni"], [5, 7, "你"]], "hello你"],
    ["# 标题\n\n第一段文字\n\n第二段\n", { anchor: 9, head: 9 }, [[9, 9, "zhong"], [9, 14, "中"], [10, 10, "wen"], [10, 13, "文"]], "# 标题\n\n第一段中文文字\n\n第二段\n"],
    ["one\n\ntwo\n\nthree\n", { anchor: 8, head: 8 }, [[8, 8, "x"], [8, 9, "\n\nfour"]], "one\n\ntwo\n\nfour\n\nthree\n"],
  ];
  for (const [source, selection, steps, expected] of cases) {
    const doc = new MarkdownDocument(source);
    doc.selection = selection;
    assert.equal(compose(doc, steps), true, source);
    assert.equal(doc.text, expected);
    assert.deepEqual(blocks(doc), blocks(parsedFresh(doc)), source);
    for (const node of doc.nodes) assert.equal(doc.text.slice(node.from, node.to), node.source, source);
    doc.undo();
    assert.equal(doc.text, source);
    assert.deepEqual(blocks(doc), blocks(parsedFresh(doc)), `${source} after undo`);
  }
});

test("mixed line endings: the committed composition keeps a tree that matches its text", () => {
  const doc = new MarkdownDocument("A\r\nfirst paragraph here\n\nC\r", "\r\n"), at = doc.text.indexOf("first");
  doc.selection = { anchor: at, head: at + 5 };
  assert.equal(compose(doc, [[at, at + 5, "di"], [at, at + 2, "第一"]]), true);
  assert.equal(doc.toMarkdown(), "A\r\n第一 paragraph here\n\nC\r");
  assert.deepEqual(blocks(doc), blocks(parsedFresh(doc)));
});

test("change listeners see each composition edit once, so a tracked offset stays on its character", () => {
  const doc = new MarkdownDocument("hello world wonderful");
  let tracked = doc.text.indexOf("wonderful"), calls = 0;
  doc.onChange((from, to, insert) => {
    calls++;
    tracked = tracked <= from ? tracked : tracked >= to ? tracked + insert.length - (to - from) : from + insert.length;
  });
  doc.selection = { anchor: 0, head: 5 };
  compose(doc, [[0, 5, "n"], [0, 1, "你"]]);
  assert.equal(doc.text, "你 world wonderful");
  assert.equal(doc.text.slice(tracked, tracked + 9), "wonderful");
  assert.equal(calls, 2);
});
