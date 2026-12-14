import assert from "node:assert/strict";
import test from "node:test";
import { indexBlocks, matchBlock, matchIndexed, placeLandmarks, resolveAnchor, textHash } from "../src/glass/anchor-map.ts";

const copy = "Shared copy line about dosing.";
const blocks = [
  { block: "Alpha paragraph text here.", headings: ["A"], line: 1, from: 0, to: 30 },
  { block: copy, headings: ["A"], line: 3, from: 32, to: 62 },
  { block: copy, headings: ["B"], line: 5, from: 64, to: 94 },
  { block: copy, headings: ["B"], line: 7, from: 96, to: 126 },
  { block: "Closing words for the chapter.", headings: ["B"], line: 9, from: 200, to: 230 },
];
const fingerprint = text => ({ kind: "fingerprint", value: { tag: "p", hash: textHash(text) } });
const heading = path => ({ kind: "heading", value: { path } });
const quote = (exact, prefix = "", suffix = "") => ({ kind: "quote", value: { exact, prefix, suffix } });
const position = value => ({ kind: "position", value: { line: NaN, char: NaN, word: 0, percent: NaN, ...value } });
const resolve = (landmarks, options) => resolveAnchor({ version: 2, landmarks }, blocks, options);

test("a copied paragraph never guesses: no section, or two copies in the same section, stays unresolved", () => {
  assert.deepEqual(resolve([fingerprint(copy)]), { line: null, confidence: 0, tier: "none" });
  assert.equal(resolve([fingerprint(copy), heading(["B"])]).line, null);
  assert.equal(resolve([fingerprint(copy), heading(["A"])]).line, 3);
});

test("quotes too short, tied on context, or fuzzily tied do not pick a block", () => {
  assert.equal(resolve([quote("dos")]).line, null);
  assert.equal(resolve([quote("copy line")]).line, null, "three exact hits and no context");
  assert.equal(resolve([quote("copy line", "", "dosing")]).line, null, "context matches all three");
  const twins = [
    { block: "Ketamine lowers the dose of opioids needed.", headings: [], line: 1 },
    { block: "Ketamine lowers the dose of opioids needed.", headings: [], line: 2 },
  ];
  assert.equal(resolveAnchor({ landmarks: [quote("Ketamine lowers teh dose of opioids needed.")] }, twins).line, null);
});

test("neighbours alone search the whole note", () => {
  const found = resolve([{ kind: "neighbours", value: { before: textHash("Alpha paragraph text here.") } }]);
  assert.equal(found.line, 3); assert.equal(found.tier, "neighbours");
});

test("positions fall back from live offset to char, line and percent, with a tolerance", () => {
  const sparse = [...blocks, { block: "Unmounted.", headings: ["B"], line: 11 }, { block: "Open end.", headings: ["B"], line: 13, from: 400 }];
  const at = (landmarks, options) => resolveAnchor({ landmarks }, sparse, options);
  assert.deepEqual(at([], { liveChar: 150 }), { line: 7, confidence: 0.9, tier: "live" });
  assert.equal(at([], { liveChar: 9_000 }).line, null);
  assert.deepEqual(at([position({ char: 140 })]), { line: 7, confidence: 0.55, tier: "position" });
  assert.deepEqual(at([position({ char: 410 })]), { line: 13, confidence: 0.55, tier: "position" });
  assert.deepEqual(at([position({ line: 4, percent: 0.48 })]), { line: 7, confidence: 0.5, tier: "position" });
  assert.equal(at([position({ char: 9_000, line: 4 })]).line, null);
  assert.equal(at([position({ char: 40 }), heading(["Gone"])]).line, null, "a missing section rules the position out");
});

test("legacy matching: fingerprint-only anchors and ambiguous copies", () => {
  assert.equal(matchBlock({ landmarks: [fingerprint("Closing words for the chapter.")] }, blocks), 9);
  assert.equal(matchBlock({ landmarks: [fingerprint(copy)] }, blocks), null, "three copies, no section");
  assert.equal(matchBlock({ landmarks: [fingerprint("Nowhere.")] }, blocks), null);
});

test("the block index narrows copies by section, refuses tied prefixes, and hashes only when there is no text", () => {
  const index = indexBlocks([...blocks, { block: "   ", headings: ["A"], line: 15 },
    { block: "Prefix block one, longer.", headings: ["C"], line: 17 }, { block: "Prefix block one, longest", headings: ["C"], line: 19 }]);
  assert.equal(index.texts.has(""), false);
  assert.equal(matchIndexed(index, { landmarks: [quote(copy), heading(["A"])] }), 3);
  assert.equal(matchIndexed(index, { landmarks: [quote(copy), heading(["B"])] }), null);
  assert.equal(matchIndexed(index, { landmarks: [quote("Prefix block one, long"), heading(["C"])] }), null);
  assert.equal(matchIndexed(index, { landmarks: [fingerprint("Closing words for the chapter."), heading(["B"])] }), 9);
  assert.equal(matchIndexed(index, { landmarks: [fingerprint(copy), heading(["B"])] }), null);
  assert.equal(matchIndexed(index, { landmarks: [heading(["B"])] }), null);
});

test("a spot landmark offsets the placement inside its block; unmatched anchors orphan", () => {
  const rect = (left, top, width, height) => ({ getBoundingClientRect: () => ({ left, top, width, height }) });
  const placed = [{ ...blocks[0], element: rect(110, 220, 200, 40) }];
  const glass = rect(10, 20, 0, 0);
  const anchor = { landmarks: [fingerprint("Alpha paragraph text here."), heading(["A"]), { kind: "spot", value: { x: 0.5, y: 1, px: 3, py: -2 } }] };
  const hit = placeLandmarks(anchor, { x: 1, y: 1 }, placed, glass);
  assert.equal(hit.status, "resolved"); assert.equal(hit.x, 100 + 1 + 100 + 3); assert.equal(hit.y, 200 + 1 + 40 - 2);
  const weak = placeLandmarks({ landmarks: [{ kind: "block", block: "x", headings: ["Z"], line: 2 }] }, { x: 0, y: 0 }, placed, glass);
  assert.equal(weak.status, "orphan");
});
