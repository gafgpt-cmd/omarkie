// Hostile Markdown opens in bounded time: the model parses each input that makes naive parsers quadratic
// (cmark pathological_tests.py plus GFM tables, strikethrough and autolinks) well inside a fixed cap.
import assert from "node:assert/strict";
import test from "node:test";

const { MarkdownDocument } = await import("../src/editor/model.ts");

const capMs = 5000;
const r = (text, times) => text.repeat(times);
const inputs = {
  "nested strong emph": r("*a **a ", 32500) + "b" + r(" a** a*", 32500),
  "many emph closers with no openers": r("a_ ", 32500),
  "many emph openers with no closers": r("_a ", 32500),
  "many link closers with no openers": r("a]", 32500),
  "many link openers with no closers": r("[a", 32500),
  "mismatched openers and closers": r("*a_ ", 25000),
  "emph openers then closers": r("*a ", 20000) + r("_a*_ ", 20000),
  "openers and closers multiple of 3": "a**b" + r("c* ", 25000),
  "link openers and emph closers": r("[ a_", 25000),
  "pattern [ (]( repeated": r("[ (](", 40000),
  "pattern ![[]() repeated": r("![[]()", 40000),
  "nested brackets": r("[", 25000) + "a" + r("]", 25000),
  "nested block quotes": r("> ", 25000) + "a",
  "deeply nested lists": Array.from({ length: 500 }, (_, depth) => r("  ", depth) + "* a\n").join(""),
  "U+0000 in input": "abc\u0000de\u0000",
  "backticks": Array.from({ length: 2499 }, (_, run) => "e" + r("`", run + 1)).join(""),
  "unclosed links A": r("[a](<b", 30000),
  "unclosed links B": r("[a](b", 30000),
  "unclosed comments": "</" + r("<!--", 50000),
  "empty lines in deeply nested lists": r("- ", 30000) + "x" + r("\n", 30000),
  "empty lines in deeply nested lists in blockquote": "> " + r("- ", 30000) + "x\n" + r(">\n", 30000),
  "emph in deep blockquote": r(">", 100000) + r("a*", 100000),
  "nested inlines": r("*", 20000) + "a" + r("*", 20000),
  "table with many columns": "| " + r("a | ", 5000) + "\n|" + r(" - |", 5000) + "\n",
  "table with many rows": "| a | b |\n| - | - |\n" + r("| c | d |\n", 20000),
  "long strikethrough run": r("~", 50000) + "a" + r("~", 50000),
  "many autolinks": r("www.example.com ", 20000),
};

for (const [name, text] of Object.entries(inputs)) {
  test(`model parses pathological input in bounded time: ${name}`, () => {
    const started = performance.now(), doc = new MarkdownDocument(text, "\n"), elapsed = performance.now() - started;
    assert.equal(doc.toMarkdown(), text);
    assert.ok(elapsed < capMs, `${name}: ${Math.round(elapsed)} ms for ${text.length} chars`);
  });
}
