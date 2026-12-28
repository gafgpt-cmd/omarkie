import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { foldDocumentLadder } from "../shared/fold-units.mjs";
import { cardId, dueStudyCards, parseStudyText } from "../shared/srs-core.mjs";
import { estudioSource } from "../src/components/fold/estudio-study.ts";
import { gradeRecall, gradeTeachBack, recallCard, recallRounds, teachBackMisses, teachBackSections } from "../src/components/fold/recall.ts";

const fixture = name => readFileSync(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const ward = fixture("01-adhf-ward-guide");
const bundle = fixture("10-sepsis-negation-torture");

for (const [name, note] of [["ward guide", ward], ["sepsis bundle", bundle]]) {
  test(`${name}: each stop gives its own cue and grades the hidden author text`, () => {
    const ladder = foldDocumentLadder(note);
    const rounds = recallRounds(ladder);
    assert.deepEqual(rounds.map(round => round.stop), ["topic", "takeaway", "key"]);
    assert.equal(rounds[0].questions.length, 1);
    assert.ok(rounds[2].questions.length > rounds[0].questions.length);
    for (const { stop, questions } of rounds) for (const question of questions) {
      const entry = ladder.byUnit.find(entry => entry.unit === question.unit);
      assert.equal(question.cue, entry.stops[stop]);
      assert.ok(question.hidden.every(detail => !question.cue.includes(detail)));
      assert.equal(gradeRecall(question.hidden, question.hidden.join("\n"), question.cue).grade, "pass", question.hidden.join("\n"));
      assert.equal(gradeRecall(question.hidden, "No sé.", question.cue).grade, "miss");
    }
  });
}

test("a visible cutoff does not hide a second fact with the opposite sign", () => {
  const content = "# Gate travel\n\nThe first offset is 5 mm. The first offset is -5 mm.\n";
  const rounds = recallRounds(foldDocumentLadder(content));
  const key = rounds.find(round => round.stop === "key");
  assert.deepEqual(key?.questions.map(question => question.hidden), [["The first offset is -5 mm."]]);
});

test("recall rejects changed directions, units and invented numbers, including in a separate clause", () => {
  const question = recallRounds(foldDocumentLadder(ward))[0].questions[0];
  const expected = question.hidden.join("\n");
  for (const [wrong, missing, extra] of [
    [expected.replace("above 100 pg/mL", "below 100 pg/mL"), "above 100 pg/mL", "below 100 pg/mL"],
    [expected.replace("100 pg/mL", "100 mg"), "above 100 pg/mL", "above 100 mg"],
    [expected + "\nA cutoff of 800 pg/mL applies.", null, "800 pg/mL"],
  ]) {
    const grade = gradeRecall(question.hidden, wrong, question.cue);
    assert.equal(grade.grade, "partial");
    if (missing) assert.ok(grade.missing.includes(missing), grade.missing.join(", "));
    assert.ok(grade.extra.includes(extra), grade.extra.join(", "));
  }
});

test("negation, scope, restriction and the condition body matter, not just cue words", () => {
  const reference = ["Do not open the gate unless the tank is empty. Only adults may cross."];
  const good = "Don't open the gate unless the tank is empty. Only adults may cross.";
  assert.equal(gradeRecall(reference, good).grade, "pass");
  for (const [from, to, missing] of [["Don't ", "", "Do not"], ["unless", "when", "unless"],
    ["empty", "full", "empty"], ["Only ", "", "Only"], ["adults", "children", "adults"]]) {
    const result = gradeRecall(reference, good.replace(from, to));
    assert.equal(result.grade, "partial");
    assert.ok(result.missing.includes(missing), result.missing.join(", "));
  }
  assert.equal(gradeRecall(["No abrir la puerta si el depósito está lleno."], "No sé").grade, "miss");
  assert.equal(gradeRecall(["No abrir la puerta si el depósito está lleno."], "Abrir la puerta si el depósito está lleno.").grade, "partial");
  assert.equal(gradeRecall(["Give 40 mg only after clearance."], "Give forty milligrams only after clearance.").grade, "pass");
  assert.equal(gradeRecall(["Dar 40 mg si hay dolor."], "Dar cuarenta miligramos si hay dolor.").grade, "pass");
  assert.equal(gradeRecall(["Give 5 mg only after clearance."], "Give forty five milligrams only after clearance.").grade, "partial");
  assert.equal(gradeRecall(["Send the red tag, not the blue tag."], "Send the blue tag, not the red tag.").grade, "partial");
});

test("dictated numbers keep their sign and do not drop the decimal prefix", () => {
  assert.deepEqual(gradeRecall(["Move 5 mm."], "Move minus five mm."), {
    grade: "partial", missing: ["5 mm"], extra: ["minus five mm"],
  });
  assert.equal(gradeRecall(["Move -5 mm."], "Move minus five mm.").grade, "pass");
  assert.equal(gradeRecall(["Move 5 mm."], "Move two point five mm.").grade, "partial");
  assert.equal(gradeRecall(["Mover 5 mm."], "Mover dos coma cinco mm.").grade, "partial");
  assert.equal(gradeRecall(["Mover -5 mm."], "Mover menos cinco mm.").grade, "pass");
});

test("an accepted recall draft is due immediately and opens the original unit after a line shift", () => {
  const question = recallRounds(foldDocumentLadder(ward))[0].questions[0];
  const draft = recallCard(question);
  const now = Date.parse("2026-01-01T00:00:00Z");
  const noteId = "ward", note = "ward.md", id = cardId(noteId, draft.magnet);
  const study = parseStudyText(JSON.stringify({ op: "card", id, noteId, note, ...draft, created: new Date(now).toISOString() }));
  const due = dueStudyCards(study, now);
  assert.deepEqual(due.map(card => card.id), [id]);
  assert.equal(due[0].reps, 0);
  const shifted = "# Cover\n\n" + ward;
  const target = estudioSource(shifted, draft.source);
  assert.equal(target.line, question.unit.line + 2);
  assert.equal(shifted.slice(target.from, target.to), question.unit.markdown);
  assert.deepEqual(recallCard(question), draft);
});

test("overlapping facts are not lost when a combined answer can match either", () => {
  const hidden = ["Record the date.", "Record the name."];
  assert.deepEqual(gradeRecall(hidden, "Record the date and name. Record the date."), {
    grade: "pass", missing: [], extra: [],
  });
});

test("Teach-back uses visible Key prose only, preserving pins and section boundaries", () => {
  const content = "# Canal\n\n## Gate\n\nNever raise both gates. Check the amber lamp. The logs are in the office.\n\n"
    + "- Wait 5 min. Then log the time.\n  - This detail stays folded.\n\n## Pump\n\n> Check the inlet before starting.\n\n```js\nalert(123);\n```\n";
  const ladder = foldDocumentLadder(content, { pins: [{ line: 5, quote: "Check the amber lamp." }] });
  assert.deepEqual(teachBackSections(ladder, "Canal").map(({ title, facts, units }) => ({ title, facts, lines: units.map(unit => unit.line) })), [
    { title: "Gate", facts: ["Never raise both gates.", "Check the amber lamp.", "Wait 5 min."], lines: [5, 5, 7] },
    { title: "Pump", facts: ["Check the inlet before starting."], lines: [12] },
  ]);
});

// Intent: Tutor names what a teach-back missed or got wrong, so an answer it garbles must never read as "nothing missed".
test("Teach-back takes Tutor's points only when every one names a real Key line", () => {
  const [gate] = teachBackSections(foldDocumentLadder("# Canal\n\n## Gate\n\nWait 5 min before opening the gate.\n\nNever cross the marked line.\n"), "Canal");
  const wrong = { line: 1, verdict: "wrong", note: "You said ten minutes; the wait is 5 min. ", question: " How long do you wait before opening the gate?" };
  const missed = { line: 2, verdict: "missed", note: "You left out the marked line.", question: "What must you never cross?" };
  assert.deepEqual(teachBackMisses(gate, [wrong, missed]), [
    { fact: 0, verdict: "wrong", note: "You said ten minutes; the wait is 5 min.", question: "How long do you wait before opening the gate?" },
    { fact: 1, verdict: "missed", note: "You left out the marked line.", question: "What must you never cross?" },
  ]);
  assert.deepEqual(teachBackMisses(gate, []), []);
  for (const bad of [null, "missed", { ...missed, line: 0 }, { ...missed, line: 3 }, { ...missed, line: "2" }, { ...missed, line: 1.5 },
    { ...missed, verdict: "correct" }, { ...missed, note: " " }, { ...missed, question: "" }]) {
    assert.equal(teachBackMisses(gate, [wrong, bad]), null, JSON.stringify(bad));
  }
});

test("Teach-back separates a missed fact, a wrong measurement, and a correct spoken detail", () => {
  const reference = ["Wait 5 min before opening the gate.", "Never cross the marked line.", "Inspect the seal."];
  const answer = "Wait ten minutes before opening the gate. Inspect the seal.";
  assert.deepEqual(gradeTeachBack(reference, answer), {
    facts: [
      { phrase: reference[0], grade: "partial", missing: ["5 min"] },
      { phrase: reference[1], grade: "miss", missing: [] },
      { phrase: reference[2], grade: "pass", missing: [] },
    ],
    extra: ["ten minutes"],
  });
});
