// A large block is judged slow against ordinary text read on the same computer at the same moment, never by the clock alone:
// a busy computer gives the verdict a quiet one gives, for harmless and for hostile text.
import assert from "node:assert/strict";
import test from "node:test";
import { judgeMarkdown } from "../src/editor/markdownVerdict.ts";
import { inputs } from "./markdown-pathological-inputs.mjs";

const words = Array.from({ length: 40_000 }, (_, index) => `word${index}`).join(" ");
const paragraphs = (text, size, count) => Array(count).fill(text.repeat(Math.ceil(size / text.length)).slice(0, size).trim());
const harmless = {
  "a 360 kB paragraph": words,
  "a paragraph with marks and links": "Some *text* with [a link](x.md) and `code` in it, then more plain words to read. ".repeat(1_200),
  "an image kept in the note": `![x](data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAA".repeat(20_000)})`,
  "a note of 2,000 paragraphs and tables": [...paragraphs("Some *text* with [a link](x.md) and `code` in it. ", 600, 1_000), ...Array(1_000).fill(`| a | b |\n|---|---|\n${"| one | [two](x.md) |\n".repeat(20)}`), words.slice(0, 20_000)],
  // One word this long is too much for a block of its own size to lay out, but not worth refusing a short one for.
  "a short paragraph with one long word beside a long one": ["x".repeat(6_000), words.slice(0, 20_000)],
};
// How many times slower than now the computer is.
const speeds = [1, 10, 50];
const judge = (text, slower) => judgeMarkdown([text].flat(), () => {}, () => performance.now() * slower);

for (const [name, text] of Object.entries(harmless)) test(`${name} is safe however slow the computer is`, () => {
  for (const slower of speeds) assert.equal(judge(text, slower), true, `${slower} times slower`);
});

// The first three are refused for their shape, the last for the time the source highlighter needs.
const hostile = { ...inputs, "many emph closers with no openers": inputs["many emph closers with no openers"].slice(0, 60_000) };
for (const name of ["nested strong emph", "table with many rows", "unclosed links A", "many emph closers with no openers"]) test(`${name} is refused on a quiet and on a busy computer`, () => {
  for (const slower of [1, 10]) assert.equal(judge(hostile[name], slower), false, `${slower} times slower`);
});

// No single one of these paragraphs is slow enough to be refused: together they would hold the window for seconds.
for (const size of [7_900, 12_000]) test(`a note of many hostile paragraphs of ${size} characters is refused on a quiet and on a busy computer`, () => {
  assert.equal(judge(paragraphs("![> ", size, 1), 1), true, "one of them alone");
  for (const slower of [1, 10]) assert.equal(judge(paragraphs("![> ", size, 30), slower), false, `${slower} times slower`);
});

// Runs the real reads of one plain block against a clock where each read takes the listed milliseconds, then `rest`.
function scripted(durations, rest) {
  let at = 0, reading = false, steps = 0;
  const queue = [...durations];
  const safe = judgeMarkdown(["A plain block. ".repeat(600)], () => steps++, () => { if (reading) at += queue.shift() ?? rest; reading = !reading; return at; });
  return { safe, steps };
}

test("a pause that falls on one read alone does not condemn the note", () => {
  // 700 ms against twelve ordinary reads of 20 ms, then 20 ms when read again; the highlighter's read follows.
  assert.deepEqual(scripted([700], 20), { safe: true, steps: 1 + 12 + 1 + 1 });
});

test("a block that stays slower than ordinary text is refused", () => {
  assert.deepEqual(scripted([700, ...Array(12).fill(20), 700], 20), { safe: false, steps: 2 * (1 + 12) });
  // Far slower than ordinary text: no second read is needed.
  assert.deepEqual(scripted([2_000], 20), { safe: false, steps: 1 + 12 });
});

test("a block within the budget is read once by each parser", () => {
  assert.deepEqual(scripted([250, 250], 0), { safe: true, steps: 2 });
});
