import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "DOMParser", "HTMLElement", "Node"]) globalThis[key] = dom.window[key];
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { renderNode } = await import("../src/editor/richRender.ts");

// A Tab typed at the end of a paragraph makes an indented continuation line; its caret slots must map to its own bytes.
test("an indented continuation line maps every caret slot inside the document", () => {
  for (const source of ["Last paragraph.\n\tx1>", "Last paragraph.\n  more text", "First\n\tsecond\n\tthird"]) {
    const model = new MarkdownDocument(source), leaves = new Map();
    for (const node of model.nodes) renderNode(node, "continuation", leaves, model.environment);
    for (const leaf of leaves.values()) {
      assert.ok(leaf.positions.every(position => position >= 0 && position <= source.length), `${JSON.stringify(source)}: ${leaf.positions}`);
      assert.equal(leaf.positions.at(-1), source.length, `${JSON.stringify(source)}: the end slot is the document end`);
      [...leaf.raw].forEach((char, index) => { if (char !== "\n") assert.equal(source[leaf.positions[index]], char, `${JSON.stringify(source)}: slot ${index}`); });
    }
  }
});

// In a list item markdown-it expands that Tab, so the leaf holds spaces that are not in the source.
test("a tab-indented line in a list item maps its text to its own bytes and stays inside the document", () => {
  for (const source of ["- one\n\ttwo", "- one\n\t\ttwo", "1. one\n\ttwo\n\tthree", "- one\n\ttwo\n\nAfter"]) {
    const model = new MarkdownDocument(source), leaves = new Map();
    for (const node of model.nodes) renderNode(node, "tab", leaves, model.environment);
    for (const leaf of leaves.values()) {
      assert.ok(leaf.positions.every((position, index) => position >= (leaf.positions[index - 1] ?? 0) && position <= source.length), `${JSON.stringify(source)}: ${leaf.positions}`);
      [...leaf.raw].forEach((char, index) => { if (char.trim()) assert.equal(source[leaf.positions[index]], char, `${JSON.stringify(source)}: slot ${index}`); });
    }
  }
});

// markdown-it keeps a leading no-break space, or the box of an empty task, in the token text. The caret slots skipped it and ran past the document end.
test("a line that keeps its no-break space or task box maps its text to its own bytes", () => {
  for (const source of ["\u00a0a", "Before\n\n\u00a0\u00a0two words", "\u00a0a\n\u00a0a", "\u00a0a   ", "- [ ] ", "Before\n\n- [x] ", "- [ ] a\n- [ ] ", "#  \u00a01. # ", "- [ ] a\n\t ", "Before\n\n\u00a0a\n\nAfter"]) {
    const model = new MarkdownDocument(source), leaves = new Map();
    for (const node of model.nodes) renderNode(node, "space", leaves, model.environment);
    for (const leaf of leaves.values()) {
      assert.ok(leaf.positions.every((position, index) => position >= (leaf.positions[index - 1] ?? 0) && position <= source.length), `${JSON.stringify(source)}: ${leaf.positions}`);
      [...leaf.raw].forEach((char, index) => { if (char.trim()) assert.equal(source[leaf.positions[index]], char, `${JSON.stringify(source)}: slot ${index}`); });
    }
  }
});
