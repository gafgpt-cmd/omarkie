import test from "node:test";
import assert from "node:assert/strict";
import { MarkdownDocument } from "../src/editor/model.ts";

// The mapping the editor handle gives its listeners: offsets after an edit follow the text they pointed at.
function track(doc, offset) {
  const state = { offset };
  doc.onChange((from, to, insert, length) => {
    assert.equal(length - (to - from) + insert.length, doc.text.length, "the reported change accounts for the new length");
    state.offset = state.offset <= from ? state.offset : state.offset >= to ? state.offset + insert.length - (to - from) : from + insert.length;
  });
  return state;
}

test("an offset tracked through onChange follows its text across undo and redo", () => {
  const doc = new MarkdownDocument("alpha\n\nbeta\n\ngamma\n");
  const marker = track(doc, doc.text.indexOf("gamma"));
  doc.replace(0, 0, "inserted line\n\n");
  assert.equal(doc.text.slice(marker.offset, marker.offset + 5), "gamma");
  doc.undo();
  assert.equal(doc.text, "alpha\n\nbeta\n\ngamma\n");
  assert.equal(doc.text.slice(marker.offset, marker.offset + 5), "gamma");
  doc.redo();
  assert.equal(doc.text.slice(marker.offset, marker.offset + 5), "gamma");
  doc.replace(7, 11, "");
  assert.equal(doc.text.slice(marker.offset, marker.offset + 5), "gamma");
  doc.undo(); doc.undo();
  assert.equal(doc.text, "alpha\n\nbeta\n\ngamma\n");
  assert.equal(marker.offset, doc.text.indexOf("gamma"));
});

test("undo and redo of a line-ending-tracked edit report the logical change", () => {
  const doc = new MarkdownDocument("a\r\nb\nc\r\ntail", "\r\n");
  const marker = track(doc, doc.text.indexOf("tail"));
  doc.replace(2, 3, "bbbb\nB");
  assert.equal(doc.text.slice(marker.offset), "tail");
  doc.undo();
  assert.equal(doc.toMarkdown(), "a\r\nb\nc\r\ntail");
  assert.equal(doc.text.slice(marker.offset), "tail");
  doc.redo();
  assert.equal(doc.text.slice(marker.offset), "tail");
});
