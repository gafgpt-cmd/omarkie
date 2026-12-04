import test from "node:test";
import assert from "node:assert/strict";
import * as model from "../src/editor/model.ts";
const { MarkdownDocument, sourceOffset } = model;

// Oracle: the editor works on LF text; the bytes it will save must read back as exactly that text.
const logical = source => source.replace(/\r\n?/g, "\n");
function consistent(doc, label) {
  assert.equal(logical(doc.toMarkdown()), doc.text, `${label}: saved source ${JSON.stringify(doc.toMarkdown())} does not read back as ${JSON.stringify(doc.text)}`);
}

test("Enter after a classic-Mac line break keeps both breaks in the saved file", () => {
  const source = "a\rb", doc = new MarkdownDocument(source, "\n");
  assert.equal(doc.text, "a\nb");
  doc.replace(2, 2, "\n", "typing");
  assert.equal(doc.text, "a\n\nb");
  consistent(doc, "after Enter");
  doc.replace(3, 3, "Z", "typing");
  assert.equal(doc.text, "a\n\nZb");
  consistent(doc, "after typing on the new line");
  doc.undo(); doc.undo();
  assert.equal(doc.toMarkdown(), source);
});

test("deleting the text between a lone CR and an LF keeps two breaks", () => {
  const source = "a\rX\nb\r\nc", doc = new MarkdownDocument(source, "\n");
  doc.replace(2, 3, "");
  assert.equal(doc.text, "a\n\nb\nc");
  consistent(doc, "after delete");
  doc.replace(doc.text.length, doc.text.length, "!");
  assert.equal(doc.text, "a\n\nb\nc!");
  consistent(doc, "after a later edit");
  doc.undo(); doc.undo();
  assert.equal(doc.toMarkdown(), source);
  doc.redo();
  consistent(doc, "after redo");
});

test("replacing a CR-terminated span in front of an LF keeps every break", () => {
  const source = "a\rb\r\nc", doc = new MarkdownDocument(source, "\n");
  // "b\n" (raw "b\r\n") is replaced by "\n": the old CRLF ending is reused and must not merge with the lone CR before it.
  doc.replace(2, 4, "\n");
  assert.equal(doc.text, "a\n\nc");
  consistent(doc, "after replace");
  // "\nq" (raw "\rq") is replaced by "\n": the reused CR ending lands directly in front of the LF that follows.
  const mixed = new MarkdownDocument("x\r\ny\rq\nz", "\r\n");
  mixed.replace(3, 5, "\n");
  assert.equal(mixed.text, "x\ny\n\nz");
  consistent(mixed, "reused CR ending in front of an LF");
  mixed.undo();
  assert.equal(mixed.toMarkdown(), "x\r\ny\rq\nz");
});

test("every single-character edit of a mixed-ending document keeps source and text in step", () => {
  const sources = ["a\rb\nc\r\nd", "\r\n\r\r\n\n", "x\r\ry\n\nz\r", "\r", "a\r"];
  for (const source of sources) for (const ending of ["\n", "\r\n"]) {
    const length = logical(source).length;
    for (let from = 0; from <= length; from++) for (let to = from; to <= Math.min(length, from + 2); to++) for (const insert of ["", "\n", "q", "\n\n", "q\n", "\nq"]) {
      const doc = new MarkdownDocument(source, ending), label = `${JSON.stringify(source)} ${ending === "\n" ? "LF" : "CRLF"} replace(${from},${to},${JSON.stringify(insert)})`;
      const expected = doc.text.slice(0, from) + insert + doc.text.slice(to);
      const changed = doc.replace(from, to, insert);
      assert.equal(doc.text, expected, label);
      consistent(doc, label);
      if (changed) { doc.undo(); assert.equal(doc.toMarkdown(), source, `${label} undo`); doc.redo(); assert.equal(doc.text, expected, `${label} redo`); consistent(doc, `${label} redo`); }
    }
  }
});

test("source-mode edits use the same rule: the inserted text never fuses with a neighbouring lone CR", () => {
  // The source editor rebuilds the saved text from each CodeMirror change with separateBreaks.
  const { separateBreaks } = model;
  assert.equal(typeof separateBreaks, "function", "separateBreaks must be exported");
  const apply = (source, from, to, insert, ending) => {
    const first = sourceOffset(source, from), last = sourceOffset(source, to - from, first);
    return source.slice(0, first) + separateBreaks(source, first, last, insert.replace(/\n/g, ending)) + source.slice(last);
  };
  for (const [source, from, to, insert, ending] of [["a\rb", 2, 2, "\n", "\n"], ["a\rX\nb", 2, 3, "", "\n"], ["a\rb", 2, 2, "\nq", "\n"], ["a\rb\nc", 1, 3, "\n\n", "\r\n"], ["a\nb", 1, 2, "\n", "\r\n"]]) {
    const text = logical(source), expected = text.slice(0, from) + insert + text.slice(to);
    assert.equal(logical(apply(source, from, to, insert, ending)), expected, JSON.stringify([source, from, to, insert]));
  }
  assert.equal(separateBreaks("a\nb", 2, 2, "\n"), "\n", "LF-only text is passed through");
  assert.equal(separateBreaks("a\r\nb", 3, 3, "\r\n"), "\r\n", "CRLF text is passed through");
});
