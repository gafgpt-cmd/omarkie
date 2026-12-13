import assert from "node:assert/strict";
import { test } from "node:test";
import { examBlankDefaults, examBlanks } from "../src/glass/exam-blanks.ts";

const unit = (key, text, emphasis = [], list) => ({ key, text, emphasis, ...(list ? { list } : {}) });
const bold = (text, word, mark = false) => { const start = text.indexOf(word); return { start, end: start + word.length, mark }; };
const pick = blanks => blanks.map(({ kind, answer, cue }) => ({ kind, answer, cue }));

test("a definition hides its body, or its number when the body carries one", () => {
  assert.deepEqual(pick(examBlanks([
    unit("1", "Hipertermia maligna: crisis hipermetabólica del músculo esquelético."),
    unit("2", "Dantroleno: 2,5 mg/kg IV cada 5 min."),
  ])), [
    { kind: "definition", answer: "crisis hipermetabólica del músculo esquelético", cue: "Hipertermia maligna: _____." },
    { kind: "number", answer: "2,5 mg/kg", cue: "Dantroleno: _____ IV cada 5 min." },
  ]);
});

test("a long definition body hides the term instead", () => {
  const body = "a long explanation that keeps going well past what anyone could recall word for word in an exam answer";
  const [blank] = examBlanks([unit("1", `Carpal tunnel: ${body}.`)]);
  assert.equal(blank.kind, "term");
  assert.equal(blank.answer, "Carpal tunnel");
  assert.ok(blank.cue.startsWith("_____: a long explanation"));
});

test("a definition term never spans a soft line break", () => {
  const body = "a long explanation that keeps going well past what anyone could recall word for word in an exam answer";
  const blanks = examBlanks([unit("1", `Muscle relaxants for RSI\nRocuronium: ${body}.`)]);
  assert.ok(blanks.every(blank => !blank.answer.includes("\n") && !blank.answer.includes("RSI Rocuronium")));
});

test("highlight beats bold; label words and bold lead-ins are never the blank", () => {
  const text = "Note: the median nerve runs through the carpal tunnel to the thenar muscles.";
  const blanks = examBlanks([unit("1", text, [bold(text, "Note"), bold(text, "carpal tunnel"), bold(text, "median nerve", true)])]);
  assert.deepEqual(pick(blanks), [{ kind: "term", answer: "median nerve", cue: "Note: the _____ runs through the carpal tunnel to the thenar muscles." }]);
  const lead = "Triggers: succinylcholine and volatile anaesthetics start the crisis.";
  assert.equal(examBlanks([unit("2", lead, [bold(lead, "Triggers:")])])[0].answer, "succinylcholine and volatile anaesthetics start the crisis");
});

test("numbers need a unit, a comparator, a range or two digits", () => {
  const blanks = examBlanks([
    unit("a", "Fever means a temperature ≥ 38 °C in an adult patient."),
    unit("b", "Give 1 tablet with water, then wait."),
    unit("c", "The lesion recurs in 15 to 20 of every hundred cases."),
    unit("d", "Tidal volume of 6 mL/kg protects the lung."),
  ]);
  assert.deepEqual(blanks.map(blank => [blank.key, blank.answer]), [["a", "≥ 38 °C"], ["c", "15 to 20"], ["d", "6 mL/kg"]]);
});

test("one blank per sentence, at most three per unit, ids stable", () => {
  const text = "First the airway is 12 cm long. Then the cuff takes 10 mL of air. Then wait 30 s for the seal. Finally 5 h later remove it.";
  const blanks = examBlanks([unit("7", text)]);
  assert.equal(blanks.length, examBlankDefaults.perUnit);
  assert.deepEqual(blanks.map(blank => blank.answer), ["12 cm", "10 mL", "30 s"]);
  assert.deepEqual(blanks.map(blank => blank.id), blanks.map(blank => `blank:7:${blank.start}`));
  for (const blank of blanks) assert.equal(text.slice(blank.start, blank.end), blank.answer);
  assert.deepEqual(examBlanks([unit("7", text)]), blanks, "same page, same blanks");
});

test("plain list items: every second item is the blank, siblings are the clue", () => {
  const items = ["succinylcholine", "sevoflurane", "desflurane", "isoflurane"];
  const units = items.map((item, index) => unit(`3.${index}`, item, [], { index, items, lead: "Triggers:" }));
  assert.deepEqual(pick(examBlanks(units)), [
    { kind: "list", answer: "sevoflurane", cue: "Triggers: succinylcholine; _____; desflurane; isoflurane" },
    { kind: "list", answer: "isoflurane", cue: "Triggers: succinylcholine; sevoflurane; desflurane; _____" },
  ]);
});

test("a list item with a fact hides the fact, not the item", () => {
  const items = ["Dantrolene 2.5 mg/kg IV", "Cool the patient"];
  const [blank] = examBlanks([unit("4.0", items[0], [], { index: 0, items })]);
  assert.equal(blank.kind, "number");
  assert.equal(blank.answer, "2.5 mg/kg");
});

test("text with nothing to test hides nothing; the limit holds", () => {
  assert.deepEqual(examBlanks([unit("1", "Short."), unit("2", "This sentence has no fact worth hiding at all.")]), []);
  const many = Array.from({ length: 20 }, (_, index) => unit(String(index), `The dose here is ${index + 10} mg for adults.`));
  assert.equal(examBlanks(many, { limit: 5 }).length, 5);
});
