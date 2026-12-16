// Hostile Markdown opens in bounded time: the model parses each input that makes naive parsers quadratic
// (cmark pathological_tests.py plus GFM tables, strikethrough and autolinks) well inside a fixed cap.
import assert from "node:assert/strict";
import test from "node:test";
import { inputs } from "./markdown-pathological-inputs.mjs";

const { MarkdownDocument } = await import("../src/editor/model.ts");

const capMs = 5000;

for (const [name, text] of Object.entries(inputs)) {
  test(`model parses pathological input in bounded time: ${name}`, () => {
    const started = performance.now(), doc = new MarkdownDocument(text, "\n"), elapsed = performance.now() - started;
    assert.equal(doc.toMarkdown(), text);
    assert.ok(elapsed < capMs, `${name}: ${Math.round(elapsed)} ms for ${text.length} chars`);
  });
}

// A keystroke re-checks the edited window for display math; that scan must stay linear in the window.
for (const name of ["empty lines in deeply nested lists", "empty lines in deeply nested lists in blockquote"]) {
  test(`model applies a keystroke to pathological input in bounded time: ${name}`, () => {
    const doc = new MarkdownDocument(inputs[name], "\n"), started = performance.now();
    doc.replace(0, 0, "Z", "typing");
    const elapsed = performance.now() - started;
    assert.equal(doc.toMarkdown(), "Z" + inputs[name]);
    assert.ok(elapsed < 1000, `${name}: ${Math.round(elapsed)} ms`);
  });
}
