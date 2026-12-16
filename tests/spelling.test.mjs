import assert from "node:assert/strict";
import test from "node:test";
import { spellingWords } from "../shared/spelling.mjs";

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
