import assert from "node:assert/strict";
import test from "node:test";
import { spellingScan, spellingWords } from "../shared/spelling.mjs";

const words = text => spellingWords(text).map(item => item.word);

test("spelling checks prose words with their Markdown offsets", () => {
  const text = "# Titel\n\nA **mispeled** wurd, don't.";
  const found = spellingWords(text);
  assert.deepEqual(found.map(item => item.word), ["Titel", "mispeled", "wurd", "don't"]);
  for (const item of found) assert.equal(text.slice(item.from, item.to), item.word);
});

test("spelling skips code, math, links, HTML, URLs, emails and acronyms", () => {
  const text = [
    "---", "title: Frontmattr", "---",
    "Keep `codez` and ```", "```js", "constt foo", "```",
    "$$ sqrtt $$ and $x^2 = yy$",
    "[label](https://exmple.com/pathh) [[Wikki]] <spann> www.exmpl.org user@mailz.com",
    "NASA x2y my_var CAPS ok",
  ].join("\n");
  assert.deepEqual(words(text), ["Keep", "and", "and", "label", "ok"]);
});

test("spelling scan packs the same words for the worker: each word once, spans point back to it", () => {
  const text = "# Titel\n\nA wurd, a wurd again, `codez` and don't.";
  const { words, spans } = spellingScan(text), unpacked = [];
  for (let at = 0; at < spans.length; at += 3) unpacked.push({ from: spans[at], to: spans[at + 1], word: words[spans[at + 2]] });
  assert.deepEqual(unpacked, spellingWords(text));
  assert.equal(new Set(words).size, words.length);
});
