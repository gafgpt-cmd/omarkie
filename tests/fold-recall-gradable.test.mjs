import assert from "node:assert/strict";
import test from "node:test";
import { foldDocumentLadder } from "../shared/fold-units.mjs";
import { gradeRecall, gradeTeachBack, recallRounds } from "../src/components/fold/recall.ts";

const fillerOnly = [
  "# Dosing\n\nGive 5 mg of the drug daily. That is it.\n",
  "# Dosis\n\nDar 5 mg del fármaco cada día. Es lo de la a.\n",
];
const mixed = "# Dosing\n\nGive 5 mg of the drug daily. This is it. Stop after 7 days.\n";

test("every recall question passes when its hidden lines are typed back word for word", () => {
  for (const note of [...fillerOnly, mixed]) {
    for (const { stop, questions } of recallRounds(foldDocumentLadder(note))) {
      for (const question of questions) {
        const { grade } = gradeRecall(question.hidden, question.hidden.join("\n"), question.cue);
        assert.equal(grade, "pass", `${stop}: ${JSON.stringify(question.hidden)}`);
      }
    }
  }
});

test("a line hidden beside a filler-only sentence is still asked, with the whole hidden text", () => {
  const rounds = recallRounds(foldDocumentLadder(mixed));
  assert.deepEqual(rounds.map(round => round.stop), ["topic", "takeaway", "key"]);
  for (const round of rounds) assert.deepEqual(round.questions.map(question => question.hidden), [["This is it.", "Stop after 7 days."]]);
});

test("exact one-word and one-line answers already grade by correctness, not length", () => {
  for (const reference of ["Dantrolene.", "Close the upstream gate."]) {
    assert.deepEqual(gradeRecall([reference], reference), { grade: "pass", missing: [], extra: [] });
  }
  for (const answer of ["Succinylcholine.", "No dantrolene.", "Do not close the upstream gate."]) {
    const reference = answer.includes("gate") ? "Close the upstream gate." : "Dantrolene.";
    assert.notEqual(gradeRecall([reference], answer).grade, "pass");
  }
});

test("a correct one-word key answer need not repeat the context visible in its recall cue", () => {
  const source = "# Gate\n\nThe gate state is recorded. The gate is closed.\n";
  const question = recallRounds(foldDocumentLadder(source)).find(round => round.stop === "key").questions[0];
  assert.equal(question.cue, "The gate state is recorded. …");
  assert.deepEqual(question.hidden, ["The gate is closed."]);
  assert.deepEqual(gradeRecall(question.hidden, "Closed.", question.cue), { grade: "pass", missing: [], extra: [] });
  assert.equal(gradeRecall(question.hidden, "Closed.").grade, "partial", "without a cue, the subject is still required");
  for (const answer of ["Open.", "Not closed.", "Closed or open.", "Not sure."]) {
    assert.notEqual(gradeRecall(question.hidden, answer, question.cue).grade, "pass", answer);
  }
});

test("concise key answers retain protected numbers, negation, restriction, conditions and population scope", () => {
  const cases = [
    { cue: "Gate state", hidden: "The gate is not closed.", good: "Not closed.", wrong: ["Closed.", "Not open."] },
    { cue: "The pressure threshold", hidden: "The pressure is above 65 mmHg.", good: "Above 65 mmHg.", wrong: ["Below 65 mmHg.", "Above 65 mg.", "65 mmHg."] },
    { cue: "Open the gate", hidden: "Only open the gate when the tank is empty.", good: "Only when the tank is empty.", wrong: ["When the tank is empty.", "Only when the tank is full."] },
    { cue: "Give the drug", hidden: "Only give the drug to adults.", good: "Only to adults.", wrong: ["Only to children.", "To adults."] },
  ];
  for (const { cue, hidden, good, wrong } of cases) {
    assert.deepEqual(gradeRecall([hidden], good, cue), { grade: "pass", missing: [], extra: [] }, good);
    for (const answer of wrong) assert.notEqual(gradeRecall([hidden], answer, cue).grade, "pass", answer);
  }
});

test("omitted numeric dates stay intact in Recall and Teach Back feedback without changing the grade", () => {
  for (const date of ["12/03/2026", "12-03-2026", "2026-03-12", "12.03.2026"]) {
    const reference = `Review ${date}.`;
    assert.deepEqual(gradeRecall([reference], "Review."), { grade: "partial", missing: [date], extra: [] }, date);
    assert.deepEqual(gradeRecall([reference], reference), { grade: "pass", missing: [], extra: [] }, date);
    assert.deepEqual(gradeTeachBack([reference], "Review.").facts.map(fact => fact.missing), [[date]], date);
  }
  assert.deepEqual(gradeRecall(["Review on 12/03/2026."], "Review on 12/03/2025."),
    { grade: "partial", missing: ["2026"], extra: ["2025"] }, "a partially correct date names only its wrong component");
  assert.deepEqual(gradeRecall(["Review on 12/03/2026."], "Review on 09/04/2025."),
    { grade: "partial", missing: ["12/03/2026"], extra: ["09/04/2025"] }, "a wholly wrong date is shown intact on both sides");
  assert.notEqual(gradeRecall(["Review on 12/03/2026."], "Review on 03/12/2026.").grade, "pass", "date-component order remains protected");
});
