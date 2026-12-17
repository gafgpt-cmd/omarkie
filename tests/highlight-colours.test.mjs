import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import readingCore from "../shared/reading-core.cjs";
import { readingStore } from "../electron/reading-store.mjs";
import { digest, DocumentStore } from "../electron/store.mjs";
import { quoteMarkFields } from "../shared/glass-quote-marks.mjs";
import { artefactFrom } from "../src/components/explode/explode-model.ts";
import {
  defaultHighlightColour, highlightColour, highlightHex, highlightKey, highlightPresets, legacyHighlightColours,
  maxCustomHighlights, parseHexColour, rememberHighlight, storedHighlightColour,
} from "../shared/highlight-colours.mjs";

const core = readingCore(digest);
const rgb = hex => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16));
function hue([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

test("eight presets, yellow and green among them, keys 1-4 keep their old slots", () => {
  assert.equal(highlightPresets.length, 8);
  assert.deepEqual(highlightPresets.map(preset => preset.id), ["yellow", "blue", "pink", "green", "orange", "purple", "red", "gray"]);
  assert.equal(new Set(highlightPresets.map(preset => preset.hex)).size, 8);
  assert.equal(defaultHighlightColour, "yellow");
  // A highlighter yellow, not the old tan: hue between 48 and 60 degrees, bright and saturated.
  const yellow = rgb(highlightHex("yellow"));
  assert.ok(hue(yellow) >= 48 && hue(yellow) <= 60, `yellow hue ${hue(yellow)}`);
  assert.ok(Math.min(yellow[0], yellow[1]) >= 220 && yellow[2] <= 100, `yellow ${yellow}`);
  const green = rgb(highlightHex("green"));
  assert.ok(hue(green) >= 100 && hue(green) <= 140, `green hue ${hue(green)}`);
});

test("hex input: #rgb, #rrggbb and a missing # parse; anything else is refused", () => {
  assert.equal(parseHexColour("#ABC"), "#aabbcc");
  assert.equal(parseHexColour(" 12ab9F "), "#12ab9f");
  assert.equal(parseHexColour("#12ab9f"), "#12ab9f");
  for (const bad of ["", "#12ab9", "#12ab9fz", "yellow", "rgb(0,0,0)", "#1234", null, 7]) assert.equal(parseHexColour(bad), null, String(bad));
});

test("stored colours: presets, the four first names and #rrggbb; old names paint as their nearest preset", () => {
  for (const preset of highlightPresets) assert.equal(storedHighlightColour(preset.id), preset.id);
  assert.equal(storedHighlightColour("amber"), "amber");
  assert.equal(storedHighlightColour("#12AB9F"), "#12ab9f");
  for (const bad of ["#abc", "teal", "", undefined, "#12ab9fz"]) assert.equal(storedHighlightColour(bad), null, String(bad));
  assert.deepEqual(legacyHighlightColours, { amber: "orange", rose: "pink" });
  assert.equal(highlightColour("amber"), "orange");
  assert.equal(highlightColour("rose"), "pink");
  assert.equal(highlightColour("blue"), "blue");
  assert.equal(highlightColour("nonsense"), "yellow");
  assert.equal(highlightKey("amber"), highlightKey("orange"));
  assert.equal(highlightKey("#12AB9F"), "c12ab9f");
  assert.equal(highlightHex("#12ab9f"), "#12ab9f");
});

test("reading-core accepts exactly the colours the shared module stores", () => {
  const anchor = { block: "Alpha beta gamma", headings: ["Note"], line: 3, quote: "beta" };
  const samples = [...highlightPresets.map(preset => preset.id), "amber", "rose", "#12ab9f", "#12AB9F", "#abc", "teal", "", "#12ab9fz", "constructor", "__proto__"];
  for (const value of samples) {
    const expected = storedHighlightColour(value);
    const run = () => core.validate({ action: "put", item: { type: "mark", id: "m", sheet: "highlights", anchor, start: 6, end: 10, colour: value } }).item.colour;
    if (expected) assert.equal(run(), expected, value);
    else assert.throws(run, undefined, value);
  }
});

test("recent custom colours: most recent first, unique, capped", () => {
  let list = [];
  for (let index = 0; index < maxCustomHighlights + 3; index++) list = rememberHighlight(list, `#0000${index.toString(16).padStart(2, "0")}`);
  assert.equal(list.length, maxCustomHighlights);
  assert.equal(list[0], `#0000${(maxCustomHighlights + 2).toString(16).padStart(2, "0")}`);
  assert.deepEqual(rememberHighlight(list, list[3])[0], list[3]);
  assert.equal(rememberHighlight(list, list[3]).length, maxCustomHighlights);
  assert.deepEqual(rememberHighlight(["#ABC", "zzz", "#aabbcc", 4], "nope"), ["#aabbcc"]);
  assert.deepEqual(rememberHighlight("not a list", "#123456"), ["#123456"]);
});

test("a custom colour survives save and reopen, and travels to the glass and explode views", async t => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-highlight-colours-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const vault = path.join(home, "vault"), file = path.join(vault, "source.md");
  const body = "This long paragraph has enough distinct words to keep its identity after a minor spelling edit.";
  await mkdir(vault);
  await writeFile(file, body, "utf8");
  const block = { block: body, headings: ["Title"], line: 4 };
  const anchor = { ...block, quote: "distinct words" }, start = body.indexOf("distinct"), end = start + "distinct words".length;
  const open = async () => { const store = new DocumentStore(home); store.folder = vault; return { store, source: await store.open(file) }; };
  const first = await open();
  for (const [id, colour] of [["custom", "#12AB9F"], ["green", "green"], ["old", "amber"]])
    await readingStore(first.store, first.source.id, { action: "put", item: { type: "mark", id, sheet: "highlights", colour, anchor, start, end } });
  const again = await open();
  const marks = (await readingStore(again.store, again.source.id, { action: "study", blocks: [block] })).entries.filter(entry => entry.type === "mark");
  assert.deepEqual(Object.fromEntries(marks.map(mark => [mark.id, mark.colour])), { custom: "#12ab9f", green: "green", old: "amber" });

  const glassAnchor = { version: 2, landmarks: [{ kind: "block", block: "Alpha beta gamma", headings: ["Note"], line: 3 }] };
  assert.equal(quoteMarkFields("highlight", { kind: "highlight", anchor: glassAnchor, quote: "beta", color: "#12AB9F" }, false).color, "#12ab9f");
  assert.equal(quoteMarkFields("highlight", { kind: "highlight", anchor: glassAnchor, quote: "beta", color: "amber" }, false).color, "amber");
  assert.throws(() => quoteMarkFields("highlight", { kind: "highlight", anchor: glassAnchor, quote: "beta", color: "teal" }, false), /#rrggbb/);
  assert.equal(artefactFrom({ id: "h", kind: "highlight", line: 3, quote: "words", colour: "#12ab9f" }).colour, "#12ab9f");
});
