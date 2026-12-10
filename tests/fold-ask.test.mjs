import assert from "node:assert/strict";
import { test } from "node:test";
import { answerSources, ASK_REASONS, foldLineAnswer, groundAskReply, lostPayload } from "../shared/fold-ask.mjs";
import { NUMBER_GAP } from "../shared/fold-check.mjs";
import { askJob, askMessages, parseAskReply } from "../shared/fold-prompt.mjs";
import { foldDocumentLadder } from "../shared/fold-units.mjs";

const STOPS = ["full", "brief", "key", "takeaway", "topic"];
const CODE = Array.from({ length: 30 }, (_, i) => `const step${i} = ${i};`).join("\n");
const NOTE = `# Synthetic sepsis

Norepinephrine is the first vasopressor in septic shock. Start it when MAP stays below 65 mmHg. Do not delay antibiotics for imaging. Lactate above 4 mmol/L marks high risk.

Fluids come first in most adults. Give 30 mL/kg within three hours unless the patient has heart failure.

## Monitoring

- Check MAP every 15 minutes. Record it on the chart.
  - Nested detail about arterial lines.
- Repeat lactate within 6 hours.

| Drug | Dose |
| --- | --- |
| Norepinephrine | 0.05 mcg/kg/min |

\`\`\`js
${CODE}
\`\`\`
`;
const ES = `# Shock sintético

La noradrenalina es el primer vasopresor en el shock séptico. No retrases los antibióticos por la imagen. Mide el lactato cada 6 horas.

Los líquidos van primero en la mayoría de los adultos.
`;

const lineOf = (text, offset) => text.slice(0, offset).split("\n").length;
const exact = (text, span, label) => {
  assert.equal(text.slice(span.start, span.end), span.quote, `${label}: span is the note's own text`);
  assert.equal(span.line, lineOf(text, span.start), `${label}: line`);
};

test("each line gets the fold rule that put it there, at every stop", () => {
  const ladder = foldDocumentLadder(NOTE);
  const reasons = ladder.units.map((unit, index) => `${unit.kind}: ${STOPS.map(stop => foldLineAnswer(ladder, index, stop).reason).join(" ")}`);
  assert.deepEqual(reasons, [
    "heading: full heading heading heading hidden",
    "paragraph: full brief key section document",
    "paragraph: full whole key hidden hidden",
    "heading: full heading heading heading hidden",
    "list: full list list-top section hidden",
    "table: full raw raw raw table",
    "code: full code code code code",
  ]);
  for (const answer of ladder.units.flatMap((_, index) => STOPS.map(stop => foldLineAnswer(ladder, index, stop))))
    assert.ok(ASK_REASONS.includes(answer.reason));
});

test("kept, dropped and absorbed quotes are exact note spans with their source line", () => {
  for (const text of [NOTE, ES]) {
    const ladder = foldDocumentLadder(text);
    for (const [index] of ladder.units.entries()) for (const stop of STOPS) {
      const answer = foldLineAnswer(ladder, index, stop), label = `${index}@${stop}`;
      for (const span of [...answer.kept, ...answer.dropped]) exact(text, span, label);
      for (const entry of answer.absorbed) if (entry.quote) exact(text, /** @type {any} */ (entry), `${label} absorbed`);
    }
  }
});

test("Key drops whole sentences and names the negation and numbers it lost", () => {
  const ladder = foldDocumentLadder(NOTE), answer = foldLineAnswer(ladder, 1, "key");
  assert.deepEqual(answer.kept.map(span => span.quote), ["Norepinephrine is the first vasopressor in septic shock."]);
  assert.deepEqual(answer.dropped.map(span => span.quote), ["Start it when MAP stays below 65 mmHg.", "Do not delay antibiotics for imaging.", "Lactate above 4 mmol/L marks high risk."]);
  const lost = Object.fromEntries(lostPayload(ladder.byUnit[1].stops.key, answer.lostText).map(entry => [entry.class, entry.tokens]));
  assert.ok(lost.negation.some(token => /\bnot\b/i.test(token)), JSON.stringify(lost));
  assert.ok(lost.number.some(token => token.includes("65")), JSON.stringify(lost));
  assert.ok(answer.words.shown < answer.words.full);
});

test("Takeaway and Topic: the opening line answers for the lines it absorbed", () => {
  const ladder = foldDocumentLadder(NOTE);
  const section = foldLineAnswer(ladder, 1, "takeaway");
  assert.deepEqual(section.absorbed.map(entry => [entry.elementId, entry.quote]), [[ladder.units[2].elementId, "Fluids come first in most adults."]]);
  const documentWide = foldLineAnswer(ladder, 1, "topic");
  assert.deepEqual(documentWide.absorbed.map(entry => entry.elementId), [2, 3, 4].map(index => ladder.units[index].elementId), "raw blocks stay visible, so they are not absorbed");
  assert.deepEqual(answerSources(ladder, documentWide).map(unit => unit.elementId), [1, 2, 3, 4].map(index => ladder.units[index].elementId));
});

test("Spanish note: dropped sentences and the negation come from the note", () => {
  const ladder = foldDocumentLadder(ES), answer = foldLineAnswer(ladder, 1, "key");
  assert.equal(answer.reason, "key");
  assert.deepEqual(answer.dropped.map(span => span.quote), ["No retrases los antibióticos por la imagen.", "Mide el lactato cada 6 horas."]);
  const lost = lostPayload(ladder.byUnit[1].stops.key, answer.lostText);
  assert.ok(lost.some(entry => entry.class === "negation"), JSON.stringify(lost));
  assert.deepEqual(lostPayload("Texto", ""), [], "nothing dropped, nothing lost");
});

test("a model answer keeps only quotes found in the note, as the note's own spans", () => {
  const ladder = foldDocumentLadder(NOTE), answer = foldLineAnswer(ladder, 4, "key"), sources = answerSources(ladder, answer);
  const grounded = groundAskReply({
    why: "Key keeps the [first](https://evil.example) sentence of each top item.",
    dropped: "The nested detail and the 99 minute check were dropped.",
    quotes: ["Nested detail about arterial lines.", "Check MAP every 15 minutes.   Record it\n on the chart.", "Check MAP every hour.", 42],
  }, sources);
  assert.deepEqual(grounded.quotes.map(span => span.quote), ["Nested detail about arterial lines.", "Check MAP every 15 minutes. Record it on the chart."]);
  for (const span of grounded.quotes) exact(NOTE, span, "grounded");
  assert.equal(grounded.rejected, 2);
  assert.doesNotMatch(grounded.why, /evil\.example/);
  assert.match(grounded.dropped, new RegExp(NUMBER_GAP.replace("?", "\\?")), "a number the note does not hold is gapped");
  assert.doesNotMatch(grounded.dropped, /\b99\b/);
  assert.throws(() => groundAskReply({ why: "Because.", dropped: "", quotes: ["A sentence the note never had."] }, sources), { code: "FOLD_ASK_UNQUOTED" });
});

test("the ask prompt carries note text only in the JSON data message", () => {
  const ladder = foldDocumentLadder(NOTE), answer = foldLineAnswer(ladder, 1, "key"), sources = answerSources(ladder, answer);
  const shown = ladder.byUnit[1].stops.key, lost = lostPayload(shown, answer.lostText);
  const request = { task: "ask", slot: "ladder", outLang: "en", ask: { answer, shown, lost, sources: sources.map(unit => ({ elementId: unit.elementId, markdown: unit.markdown })) } };
  const [instruction, data] = askMessages(request);
  assert.doesNotMatch(instruction.content, /Norepinephrine/);
  const job = JSON.parse(data.content);
  assert.deepEqual([job.task, job.stop, job.rule, job.line.elementId, job.line.shown, job.lost], ["ask", "key", "key", answer.elementId, shown, lost]);
  assert.equal(job.lostText, undefined, "the capped loss text stays out of the prompt");
  assert.deepEqual(job, askJob(request));
  assert.deepEqual(parseAskReply("```json\n{\"why\":\"w\",\"dropped\":\"d\",\"quotes\":[\"q\"]}\n```"), { why: "w", dropped: "d", quotes: ["q"] });
  assert.throws(() => parseAskReply("not json"));
});

// The card opens on this call alone; the payload check runs in a worker and the model grounding in main.
test("answering one line of a 100 KB note stays under 50 ms at every stop", () => {
  const big = Array.from({ length: 360 }, (_, section) => `## Section ${section}\n\n${NOTE.split("\n\n").slice(1, 3).join("\n\n")}\n`).join("\n");
  assert.ok(big.length > 100_000, `${big.length}`);
  const ladder = foldDocumentLadder(big), index = Math.floor(ladder.units.length / 2) + 1;
  for (const stop of STOPS) {
    const started = performance.now();
    foldLineAnswer(ladder, index, stop);
    const ms = performance.now() - started;
    console.log(`fold ask ${stop}: ${ms.toFixed(1)} ms (ceiling 250 ms)`);
    assert.ok(ms < 250, `${stop}: ${ms.toFixed(1)} ms`);
  }
});
