import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { JSDOM } from "jsdom";
import { captureAnchor } from "../shared/anchor-core.mjs";

// The glass modules import siblings without an extension, as the bundler resolves them.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error; return next(specifier + ".ts", context); }
}`)}`);
const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "Element", "HTMLElement", "localStorage"]) globalThis[key] = dom.window[key];
const { glassMarks } = await import("../src/components/fold/glass-marks.ts");

// A note with two sections; heading lines are not paragraphs, so each section holds one block.
const text = "# Dosing\n\nGive 5 mg once daily with food.\n\n# Monitoring\n\nCheck potassium weekly.\n";
const context = {
  text, from: 0, to: 0, index: 0,
  headings: [{ line: 1, level: 1, text: "Dosing" }, { line: 5, level: 1, text: "Monitoring" }],
  nodes: [
    { id: "n3", line: 3, kind: "paragraph", source: "Give 5 mg once daily with food.", from: 10, to: 41 },
    { id: "n7", line: 7, kind: "paragraph", source: "Check potassium weekly.", from: 55, to: 78 },
  ],
};
const dosing = { block: "Give 5 mg once daily with food.", headings: ["Dosing"], line: 3, from: 10, to: 41 };
const monitoring = { block: "Check potassium weekly.", headings: ["Monitoring"], line: 7, from: 55, to: 78 };
const placed = captureAnchor(dosing, [dosing, monitoring]);
// Only the section survives: the resolver guesses the one paragraph there at low confidence.
const sectionOnly = { version: 2, landmarks: [{ kind: "heading", value: { path: ["Monitoring"] } }] };
const gone = { block: "This paragraph was cut from the new edition.", headings: ["Appendix"], line: 40 };
const vanished = captureAnchor(gone, [monitoring, gone]);
const magnet = (id, fields, extra = {}) => ({ id, fields, ...extra });
const byId = marks => Object.fromEntries(marks.map(mark => [mark.id, mark]));

test("a magnet anchored to an exact paragraph rides that paragraph's source line", () => {
  const [mark] = glassMarks([magnet("c1", { kind: "comment", text: "Why food?", anchor: placed })], context);
  assert.deepEqual(mark, { id: "c1", kind: "magnet", line: 3, type: "comment", text: "Why food?" });
});

test("a magnet in a one-paragraph note, with no neighbours to record, still rides its line", () => {
  const only = { text: "Give 5 mg once daily with food.\n", from: 0, to: 0, index: 0, headings: [],
    nodes: [{ id: "n1", line: 1, kind: "paragraph", source: "Give 5 mg once daily with food.", from: 0, to: 31 }] };
  const block = { block: "Give 5 mg once daily with food.", headings: [], line: 1, from: 0, to: 31 };
  const [mark] = glassMarks([magnet("c1", { kind: "comment", text: "k", anchor: captureAnchor(block, [block]) })], only);
  assert.equal(mark.line, 1);
});

test("a section-only guess keeps its line but asks the reader to check it", () => {
  const [mark] = glassMarks([magnet("c1", { kind: "comment", text: "k", anchor: sectionOnly })], context);
  assert.equal(mark.line, 7);
  assert.equal(mark.check, true);
});

test("a magnet whose paragraph is gone keeps no line (it waits in the tray)", () => {
  const [mark] = glassMarks([magnet("c1", { kind: "comment", text: "k", anchor: vanished })], context);
  assert.equal(mark.line, null);
  assert.equal(mark.check, undefined);
});

test("without a reading context nothing resolves, yet every magnet still folds to a mark", () => {
  const marks = glassMarks([magnet("c1", { kind: "comment", text: "k", anchor: placed })], undefined);
  assert.deepEqual(marks, [{ id: "c1", kind: "magnet", line: null, type: "comment", text: "k" }]);
});

test("deleted magnets are skipped and an unanchored magnet keeps a null line", () => {
  const marks = glassMarks([
    magnet("d1", { kind: "comment", text: "gone", anchor: placed }, { deleted: true }),
    magnet("u1", { kind: "label", text: "loose" }),
    magnet("b1", { kind: "label", text: "bad", anchor: { landmarks: [] } }),
  ], context);
  assert.deepEqual(marks.map(mark => [mark.id, mark.line]), [["u1", null], ["b1", null]]);
});

test("an arrow rides the paragraph its from end is tied to, else its to end", () => {
  const marks = byId(glassMarks([
    magnet("a1", { kind: "arrow", from: { anchor: placed }, to: { anchor: sectionOnly } }),
    magnet("a2", { kind: "arrow", from: { x: 1 }, to: { anchor: placed } }),
    magnet("a3", { kind: "arrow", from: "loose", to: null }),
  ], context));
  assert.equal(marks.a1.line, 3);
  assert.equal(marks.a1.check, undefined);
  assert.equal(marks.a2.line, 3);
  assert.equal(marks.a3.line, null);
  assert.equal(marks.a1.type, "arrow");
});

test("magnet kinds map to fold types; an unknown kind folds as other", () => {
  const kinds = ["clip", "extra-page", "card", "image", "sticker", "cutout", "trace", "arrow", "label", "sheet-label", "comment", "voice", "map"];
  const marks = glassMarks(kinds.map(kind => magnet(kind, { kind })), context);
  assert.deepEqual(marks.map(mark => mark.type),
    ["clip", "clip", "card", "image", "image", "image", "image", "arrow", "label", "label", "comment", "voice", "other"]);
});

test("the kind falls back to the magnet's own kind when its fields carry none", () => {
  const marks = glassMarks([{ id: "v1", kind: "voice" }, { id: "x1", fields: {} }], context);
  assert.deepEqual(marks.map(mark => [mark.type, mark.text]), [["voice", ""], ["other", ""]]);
});

test("a ? sticker is a question unless it carries an image; other stickers are images", () => {
  const marks = byId(glassMarks([
    magnet("q1", { kind: "sticker", sticker: "question" }),
    magnet("q2", { kind: "sticker", sticker: "question", image: "data:image/png;base64,AA" }),
    magnet("s1", { kind: "sticker", sticker: "star" }),
  ], context));
  assert.deepEqual([marks.q1.type, marks.q2.type, marks.s1.type], ["question", "image", "image"]);
});

test("a clip folds to its title, then its text; others prefer text, title, label, question, name", () => {
  const marks = byId(glassMarks([
    magnet("c1", { kind: "clip", title: "Renal table", text: "body" }),
    magnet("c2", { kind: "clip", title: 7, text: "Only body" }),
    magnet("k1", { kind: "card", title: "Title", label: "Label" }),
    magnet("k2", { kind: "card", label: "Label", question: "Q?" }),
    magnet("k3", { kind: "card", question: "Q?", name: "N" }),
    magnet("k4", { kind: "voice", name: "memo.ogg" }),
    magnet("k5", { kind: "card", text: "  ", title: "Fallback" }),
  ], context));
  assert.deepEqual(["c1", "c2", "k1", "k2", "k3", "k4", "k5"].map(id => marks[id].text),
    ["Renal table", "Only body", "Title", "Label", "Q?", "memo.ogg", "Fallback"]);
});

test("mark words collapse whitespace, trim, and stop at 120 characters", () => {
  const long = `  one\n\ttwo   ${"x".repeat(200)}`;
  const [mark] = glassMarks([magnet("c1", { kind: "comment", text: long })], context);
  assert.equal(mark.text, `one two ${"x".repeat(112)}`);
  assert.equal(mark.text.length, 120);
});

test("a sticky folds to a sticky mark with its words and rides its anchor", () => {
  const [mark] = glassMarks([magnet("s1", { kind: "sticky", text: " Ask  pharmacy ", title: "ignored", anchor: placed })], context);
  assert.deepEqual(mark, { id: "s1", kind: "sticky", line: 3, text: "Ask pharmacy" });
});

test("each ink part becomes its own mark on the line its part is anchored to", () => {
  const part = (anchor, x) => ({ box: { kind: "block" }, anchor, points: [[x, 0.5, 0.5]] });
  const ink = magnet("i1", { kind: "ink", tool: "highlighter", color: "#f5d547", size: 16, parts: [part(placed, 0.1), part(sectionOnly, 0.2), part(vanished, 0.3)] });
  const marks = glassMarks([ink], context);
  assert.deepEqual(marks.map(mark => [mark.id, mark.kind, mark.line, mark.check]),
    [["i1:0", "ink", 3, undefined], ["i1:1", "ink", 7, true], ["i1:2", "ink", null, undefined]]);
  assert.deepEqual({ ...marks[1].ink, part: undefined }, { stroke: "i1", tool: "highlighter", color: "#f5d547", size: 16, part: undefined });
  assert.deepEqual(marks[1].ink.part.points, [[0.2, 0.5, 0.5]]);
});

test("an invalid ink stroke folds to no mark at all", () => {
  const marks = glassMarks([magnet("i1", { kind: "ink", tool: "pen", color: "#f5d547", size: 2, parts: [] })], context);
  assert.deepEqual(marks, []);
});
