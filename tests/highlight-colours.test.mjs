import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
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
const channel = value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
// What `color-mix(in srgb, <hex> <strength>, transparent)` looks like over the page.
const over = (hex, strength, paper) => rgb(hex).map((value, index) => value * strength + rgb(paper)[index] * (1 - strength));
function hue([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

// Every light and dark page the app ships: the root tokens and the built-in themes.
async function pages() {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const block = selector => styles.slice(styles.indexOf(`${selector} {`)).split("}")[0];
  const token = (css, name) => new RegExp(`--${name}:\\s*(#[0-9a-f]{3,6}|[\\d.]+%)`, "i").exec(css)?.[1];
  const light = block(":root"), dark = block(':root[data-appearance="dark"]');
  const percent = value => Number.parseFloat(value) / 100;
  const strength = { light: percent(token(light, "highlight-strength")), dark: percent(token(dark, "highlight-strength")) };
  // Yellow is scaled down in dark appearance only (--highlight-yellow-scale, 1 when unset).
  const yellowScale = { light: 1, dark: Number.parseFloat(/--highlight-yellow-scale:\s*([\d.]+)/.exec(dark)[1]) };
  const full = hex => hex.length === 4 ? `#${[...hex.slice(1)].map(digit => digit + digit).join("")}` : hex;
  const page = (name, isDark, paper, ink, own) => ({ name, dark: isDark, paper: full(paper), ink: full(ink), strength: own ? percent(own) : strength[isDark ? "dark" : "light"], yellowScale: yellowScale[isDark ? "dark" : "light"] });
  const list = [page("root light", false, token(light, "paper"), token(light, "ink")), page("root dark", true, token(dark, "paper"), token(dark, "ink"))];
  const { builtInThemes } = await import("../src/themes.ts");
  // A theme with its own --highlight-strength paints with that, as its CSS sets the variable.
  for (const theme of builtInThemes) {
    if (theme.highlightStrength) assert.ok(theme.css.includes(`--highlight-strength:${theme.highlightStrength}`), theme.id);
    list.push(page(theme.id, theme.dark, theme.paper, theme.ink, theme.highlightStrength));
  }
  return list;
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

test("every preset keeps text readable and stays visible on every light and dark page", async () => {
  const list = await pages();
  assert.ok(list.filter(page => page.dark).length >= 3 && list.filter(page => !page.dark).length >= 3, `pages: ${list.map(page => page.name)}`);
  for (const page of list) for (const preset of highlightPresets) {
    const fill = over(preset.hex, page.strength * (preset.id === "yellow" ? page.yellowScale : 1), page.paper);
    const label = `${preset.id} on ${page.name}`;
    assert.ok(contrast(rgb(page.ink), fill) >= 4.5, `${label}: text contrast ${contrast(rgb(page.ink), fill).toFixed(2)}`);
    // Shows on the page: lighter or darker, or clearly another colour (yellow on cream differs in blue, not in light).
    const distance = Math.hypot(...fill.map((value, index) => value - rgb(page.paper)[index]));
    assert.ok(contrast(fill, rgb(page.paper)) >= 1.15 || distance >= 40, `${label}: the mark shows on the page (${distance.toFixed(0)})`);
  }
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
