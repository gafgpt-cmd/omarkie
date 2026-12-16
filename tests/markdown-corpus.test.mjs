// Lossless promise on the official corpora: every CommonMark and GFM spec example opened, rendered,
// switched to source and back, then saved, gives back the bytes it was opened from.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { removeNotes, roundTrip } from "./markdown-roundtrip.mjs";

after(removeNotes);

const require = createRequire(import.meta.url);
const commonmark = require("commonmark-spec"), commonmarkVersion = require("commonmark-spec/package.json").version;
// Both specs write a tab as "→".
const tabs = text => text.replaceAll("→", "\t");
const gfmSpec = readFileSync(new URL("fixtures/gfm-spec/spec.txt", import.meta.url), "utf8").split("<!-- END TESTS -->")[0];
const gfm = [...gfmSpec.matchAll(/^`{32} example[^\n]*\n([\s\S]*?)^\.\n[\s\S]*?^`{32}$/gm)]
  .map((match, index) => ({ number: index + 1, markdown: tabs(match[1]) }));
const exceptions = JSON.parse(readFileSync(new URL("fixtures/markdown-corpus-exceptions.json", import.meta.url), "utf8"));

const corpora = [
  { name: "commonmark", label: `CommonMark ${commonmarkVersion}`, examples: commonmark.tests.map(example => ({ ...example, markdown: tabs(example.markdown) })), count: 652 },
  { name: "gfm", label: "GFM 0.29", examples: gfm, count: 672 },
];
// LF as written, and the same bytes saved by Windows tools: a byte-order mark and CRLF line ends.
const variants = [
  { name: "LF", bytes: text => Buffer.from(text) },
  { name: "BOM+CRLF", bytes: text => Buffer.from("\uFEFF" + text.replace(/\n/g, "\r\n")) },
];

for (const corpus of corpora) for (const variant of variants) {
  test(`${corpus.label} examples round trip byte-identical (${variant.name})`, async () => {
    assert.equal(corpus.examples.length, corpus.count, "the whole corpus loaded");
    const changed = {};
    for (const example of corpus.examples) {
      const bytes = variant.bytes(example.markdown), { saved, edits } = await roundTrip(bytes);
      if (!saved.equals(bytes) || edits.length) changed[example.number] = edits.join(",") || "bytes";
    }
    const reviewed = exceptions[corpus.name] || {};
    // A reviewed exception that now round trips is stale and must be removed from the file.
    assert.deepEqual(Object.keys(changed), Object.keys(reviewed), `changed examples: ${JSON.stringify(changed)}`);
  });
}
