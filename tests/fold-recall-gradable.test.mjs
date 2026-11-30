import assert from "node:assert/strict";
import test from "node:test";
import { foldDocumentLadder } from "../shared/fold-units.mjs";
import { gradeRecall, recallRounds } from "../src/components/fold/recall.ts";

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
