import assert from "node:assert/strict";
import test from "node:test";
import { extractUnits } from "../shared/fold-units.mjs";
import { estudioCard, estudioCases, estudioExam, estudioSource } from "../src/components/fold/estudio-study.ts";
import { srsDefaults } from "../shared/srs-core.mjs";

const content = "# Canal lock\n\n| Gate | Action |\n| --- | --- |\n| Upstream | Keep closed unless the chamber is full. |\n| Downstream | Turn counterclockwise. |\n";
const cells = extractUnits(content).find(unit => unit.cells).cells;
const evidence = quote => ({ quote, elementId: cells.find(cell => cell.text === quote).elementId });
const question = evidence("Upstream"), answer = evidence("Keep closed unless the chamber is full.");
const card = { q: "Upstream", a: answer.quote, evidence: [question, answer] };
const grounded = entry => cells.some(cell => cell.elementId === entry.elementId && cell.text === entry.quote);
const sourceFor = (note, entry) => {
  for (const unit of extractUnits(note)) {
    if (unit.elementId === entry.elementId && unit.text.includes(entry.quote)) return unit;
    const cell = unit.cells?.find(cell => cell.elementId === entry.elementId && cell.text.includes(entry.quote));
    if (cell) return { text: cell.text, headings: unit.headings, column: cell.column,
      row: unit.cells.filter(peer => peer.row === cell.row).map(peer => peer.text) };
  }
};
const source = entry => sourceFor(content, entry);

test("Estudio accepts the full answer and opens the answer cell after a line shift or CRLF", () => {
  const draft = estudioCard(card, source);
  assert.equal(draft.front, "Upstream");
  assert.equal(draft.back, "Keep closed unless the chamber is full.");
  const changed = "# Heading still unrelated\n\n" + content;
  const target = estudioSource(changed.replaceAll("\n", "\r\n"), draft.source);
  assert.equal(target.line, 7);
  assert.equal(target.column, 2);
  assert.equal(changed.slice(target.from, target.to), answer.quote);
  assert.equal(estudioSource(changed.replace(answer.quote, "Open immediately."), draft.source), undefined);
});

test("accepting a regenerated Q/A is idempotent but a different cue for the same cell gets its own schedule", () => {
  const draft = estudioCard(card, source);
  const regenerated = estudioCard({ ...card, evidence: [answer, question] }, source);
  assert.equal(regenerated.magnet, draft.magnet);
  assert.notEqual(estudioCard({ ...card, q: "First gate rule?" }, source).magnet, draft.magnet);
  assert.equal(estudioCard({ ...card, evidence: [question, { ...answer, quote: "Missing quote" }] }, source), null);
});

test("regenerating a paraphrased card with reordered evidence keeps the same review schedule", () => {
  const proposed = { ...card, a: "Close the upstream gate until the chamber fills." };
  const first = estudioCard(proposed, source);
  const regenerated = estudioCard({ ...proposed, evidence: [answer, question] }, source);
  assert.equal(regenerated.magnet, first.magnet);
  assert.equal(regenerated.source, first.source);
});

test("oversized card proposals stay out of Accept all without dropping valid cards", () => {
  const { frontLimit, backLimit } = srsDefaults;
  const proposals = [
    { ...card, q: "x".repeat(frontLimit + 1) },
    { ...card, a: "x".repeat(backLimit + 1) },
    { ...card, q: "x".repeat(frontLimit), a: "x".repeat(backLimit) },
    card,
  ];
  assert.deepEqual(proposals.map(proposal => estudioCard(proposal, source)?.front.length), [undefined, undefined, frontLimit, card.q.length]);
});

test("a source jump refuses a case or accent edit at the same element ID", () => {
  const note = "# Canal lock\n\nUse the Côte gate.\n";
  const unit = extractUnits(note).at(-1);
  const evidence = { elementId: unit.elementId, quote: unit.text };
  const draft = estudioCard({ q: "Which gate?", a: "The Côte gate.", evidence: [evidence] }, entry => sourceFor(note, entry));
  assert.equal(estudioSource(note, draft.source).line, 3);
  for (const changed of [note.replace("Côte", "CÔTE"), note.replace("Côte", "Cote")]) {
    assert.equal(estudioSource(changed, draft.source), undefined);
  }
});

test("a source jump follows the original row past a new cell with an identical answer", () => {
  const note = "| Gate | State |\n| --- | --- |\n| Upstream | Closed |\n| Downstream | Closed |\n";
  const cell = extractUnits(note).find(unit => unit.cells).cells.find(cell => cell.row === 4 && cell.column === 2);
  const evidence = { elementId: cell.elementId, quote: cell.text };
  const draft = estudioCard({ q: "Downstream?", a: "Closed", evidence: [evidence] }, entry => sourceFor(note, entry));
  const changed = note.replace("| Upstream", "| Bypass | Closed |\n| Upstream");
  assert.equal(estudioSource(changed, draft.source).line, 5);
  const ambiguous = note + "| Downstream | Closed |\n";
  assert.equal(estudioSource(ambiguous, draft.source), undefined);
});

test("regenerating a paraphrased card with reordered evidence preserves its review history", () => {
  const paraphrased = { ...card, a: "Wait for a full chamber before opening." };
  const first = estudioCard(paraphrased, source);
  const regenerated = estudioCard({ ...paraphrased, evidence: [answer, question] }, source);
  assert.ok(first);
  assert.deepEqual(regenerated, first);
});

test("the cell exam asks by row and column, skips gaps and stale evidence, and keeps marked facts", () => {
  const missing = { elementId: "missing", quote: "Not grounded" };
  const sheet = { vs: [{ title: "Gate direction", columns: ["Action", "Missing"], rows: [
    { label: "Upstream", stars: 0, cells: [{ text: answer.quote, evidence: [answer] }, { text: "—?", evidence: [answer] }] },
    { label: "Downstream", stars: 0, cells: [{ text: "Turn counterclockwise.", evidence: [missing] }] },
  ] }], numeros: [{ label: "Example", value: "—?", unit: "min", consequence: "Keep closed", evidence: [answer], stars: 1 }] };
  const items = estudioExam(sheet, grounded, () => false, { value: "Value", consequence: "Consequence" });
  assert.deepEqual(items.map(({ cue, answer, marked }) => [cue, answer, marked]), [
    ["Gate direction · Upstream · Action", "Keep closed unless the chamber is full.", false],
    ["Example · Consequence", "Keep closed", true],
  ]);
});

test("the number quiz never treats a unit as the answer to a missing value", () => {
  const evidence = [answer];
  const sheet = { vs: [], numeros: [
    { label: "Empty duration", value: "  ", unit: "min", consequence: "Keep closed", evidence, stars: 0 },
    { label: "Zero duration", value: "0", unit: "min", consequence: "Keep closed", evidence, stars: 0 },
  ] };
  const items = estudioExam(sheet, grounded, () => false, { value: "Value", consequence: "Consequence" });
  assert.deepEqual(items.map(({ cue, answer }) => [cue, answer]), [
    ["Empty duration · Consequence", "Keep closed"],
    ["Zero duration · Value", "0 min"],
    ["Zero duration · Consequence", "Keep closed"],
  ]);
});

const compared = (text, elementId = text) => ({ text, evidence: [{ elementId, quote: text, start: 0, end: text.length }] });
const typical = (entity, text) => ({ entity, ...compared(text), stars: 0 });
const row = (label, ...cells) => ({ label, stars: 0, cells });
const liveCases = sheet => estudioCases(sheet, entry => entry.elementId !== "stale", entry => entry.quote === "Deep rust");

test("case options come from one comparison axis, using the best grounded discriminator", () => {
  const gold = typical("Café", "The rim feels rough.");
  const silver = typical("Tin", "The surface has a dull shine.");
  const table = { title: "Coatings", columns: ["Temperature", "Patina"], rows: [
    row("CAFE\u0301", compared("Cool"), compared("Deep rust")),
    row("Tin", compared("Cool"), compared("Gray")),
    row("Zinc", compared("Warm"), compared("White")),
    row("Copper", compared("Cold", "stale"), compared("—?")),
    row("Bronze", compared("Cool"), compared("deep rust.")),
  ] };
  const sheet = { caso: [gold, silver], vs: [table, { title: "Off-topic", columns: ["Patina"], rows: [
    row("Lead", compared("Black")), row("Iron", compared("Red")),
  ] }] };
  const questions = liveCases(sheet);
  assert.deepEqual(questions.map(({ cue, clue, answer, choices }) => ({ cue, clue, answer, choices })), [
    { cue: gold.text, clue: "Patina: Deep rust", answer: "CAFE\u0301", choices: ["CAFE\u0301", "Tin", "Zinc"] },
    { cue: silver.text, clue: "Patina: Gray", answer: "Tin", choices: ["CAFE\u0301", "Tin", "Zinc", "Bronze"] },
  ]);
  assert.deepEqual(questions[0].evidence, [...gold.evidence, ...table.rows[0].cells[1].evidence]);
  assert.equal(questions[0].marked, true);
  assert.equal(questions[1].marked, false, "a mark on a distractor is not a mark on the question");
  assert.deepEqual(liveCases(structuredClone(sheet)), questions);
});

test("transposed comparisons work without guessing which labels are entities", () => {
  const profile = typical("Zinc", "The finished surface is slightly rough.");
  const table = { title: "Coatings", columns: ["Tin", "Zinc", "TIN."], rows: [
    row("Colour", compared("Gray"), compared("White"), compared("Gray")),
    row("Finish", compared("Smooth"), compared("Textured"), compared("Smooth")),
  ] };
  assert.deepEqual(liveCases({ caso: [profile], vs: [table] }), [], "duplicate peer labels do not count as choices");
  const distinct = { ...table, columns: ["Tin", "Zinc", "Copper"] };
  const [question] = liveCases({ caso: [profile], vs: [distinct] });
  assert.deepEqual(question.choices, ["Zinc", "Tin", "Copper"]);
  assert.equal(question.clue, "Colour: White");
  assert.deepEqual(liveCases({ caso: [profile, typical("Finish", "Some surfaces resist sanding.")], vs: [distinct] }), []);
});

test("no case is offered with a revealed answer, stale support or no discriminating option", () => {
  const profile = typical("Zinc", "The finished surface is slightly rough.");
  const table = { title: "Coatings", columns: ["Colour"], rows: [row("Zinc", compared("White")), row("Tin", compared("Gray"))] };
  for (const changed of [
    { caso: [typical("Zinc", "Zinc's finished surface is slightly rough.")], vs: [table] },
    { caso: [{ ...profile, evidence: compared(profile.text, "stale").evidence }], vs: [table] },
    { caso: [profile], vs: [{ ...table, rows: [row("Zinc", compared("White", "stale")), table.rows[1]] }] },
    { caso: [profile], vs: [{ ...table, rows: [table.rows[0], row("Tin", compared("WHITE!"))] }] },
    { caso: [profile], vs: [{ ...table, rows: [row("Zinc", compared("Zinc white")), table.rows[1]] }] },
  ]) assert.deepEqual(liveCases(changed), []);
});
