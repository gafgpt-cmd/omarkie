import assert from "node:assert/strict";
import test from "node:test";
import { extractUnits } from "../shared/fold-units.mjs";
import { estudioCard, estudioExam, estudioSource } from "../src/components/fold/estudio-study.ts";

const content = "# Canal lock\n\n| Gate | Action |\n| --- | --- |\n| Upstream | Keep closed unless the chamber is full. |\n| Downstream | Turn counterclockwise. |\n";
const cells = extractUnits(content).find(unit => unit.cells).cells;
const evidence = quote => ({ quote, elementId: cells.find(cell => cell.text === quote).elementId });
const question = evidence("Upstream"), answer = evidence("Keep closed unless the chamber is full.");
const card = { q: "Upstream", a: answer.quote, evidence: [question, answer] };
const grounded = entry => cells.some(cell => cell.elementId === entry.elementId && cell.text === entry.quote);

test("Estudio accepts the full answer and opens the answer cell after a line shift or CRLF", () => {
  const draft = estudioCard(card, grounded);
  assert.equal(draft.front, "Upstream");
  assert.equal(draft.back, "Keep closed unless the chamber is full.");
  const changed = "# Heading still unrelated\n\n" + content;
  const source = estudioSource(changed.replaceAll("\n", "\r\n"), draft.source);
  assert.equal(source.line, 7);
  assert.equal(source.column, 2);
  assert.equal(changed.slice(source.from, source.to), answer.quote);
  assert.equal(estudioSource(changed.replace(answer.quote, "Open immediately."), draft.source), undefined);
});

test("accepting a regenerated Q/A is idempotent but a different cue for the same cell gets its own schedule", () => {
  const draft = estudioCard(card, grounded);
  const regenerated = estudioCard({ ...card, evidence: [answer, question] }, grounded);
  assert.equal(regenerated.magnet, draft.magnet);
  assert.notEqual(estudioCard({ ...card, q: "First gate rule?" }, grounded).magnet, draft.magnet);
  assert.equal(estudioCard({ ...card, evidence: [question, { ...answer, quote: "Missing quote" }] }, grounded), null);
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
