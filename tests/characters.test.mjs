import test from "node:test";
import assert from "node:assert/strict";
import { countCharacters } from "../src/characters.ts";

const oracle = text => Array.from(text.replace(/\s/g, "")).length;

test("countCharacters matches non-whitespace Unicode code points across ASCII, CJK, emoji and whitespace", () => {
  const samples = [
    "",
    "   \t\r\n\v\f\u00a0\u2003\u3000\ufeff",
    "!",
    "~",
    " !~ ",
    "\x00\x1f\x20\x21\x7e\x7f",
    "Hello, world!",
    "中文 測試\n日本語",
    "😀",
    "😀😀",
    "a 😀 b 𠮷 c",
    "\uD800\uDC00",
    "\uDBFF\uDFFF",
    "\uD7FF\uE000",
    "a\u00a0b\u2028c\u2029d",
  ];
  for (const sample of samples) {
    assert.equal(countCharacters(sample), oracle(sample), JSON.stringify(sample));
  }
});

test("countCharacters keyed by document recounts edited text and keeps other documents' counts", () => {
  assert.equal(countCharacters("a b", "A"), 2);
  assert.equal(countCharacters("x", "B"), 1);
  for (const edit of ["xy", "xyz", "x y z w", "xyzwv"]) assert.equal(countCharacters(edit, "B"), oracle(edit));
  assert.equal(countCharacters("a b", "A"), 2);
  assert.equal(countCharacters("a b c", "A"), 3);
  assert.equal(countCharacters("a b c"), 3);
});

test("countCharacters handles unpaired surrogates and surrogate boundary code units without under- or over-counting", () => {
  assert.equal(countCharacters("\uDC00"), 1);
  assert.equal(countCharacters("\uDFFF"), 1);
  assert.equal(countCharacters("a\uDC00"), 2);
  assert.equal(countCharacters("\uD7FF\uDC00"), 2);
  assert.equal(countCharacters("\uDC00\uDC00"), 2);
  assert.equal(countCharacters("\uD800"), 1);
  assert.equal(countCharacters("a\uDBFF"), 2);
  assert.equal(countCharacters("\uD800 "), 1);
  assert.equal(countCharacters("\uD800\uDBFF"), 2);
  assert.equal(countCharacters("\uD800\uE000"), 2);
  assert.equal(countCharacters("\uD800\uDC00\uDC00"), 2);
  assert.equal(countCharacters("\uDBFF\uDFFF\uD800\uDC00"), 2);
});
