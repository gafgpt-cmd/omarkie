import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteSentences, squash } from "../shared/fold-project.mjs";

test("comparison signs around numbers are text, not an HTML tag", () => {
  const sentences = ["Check potassium daily.", "Hold if K <3.5 or >5.5 mmol/L.", "Resume when stable."];
  assert.equal(squash(sentences[1]), "holdifk35or55mmoll");
  assert.deepEqual(quoteSentences(sentences, "K <3.5"), [1]);
  assert.deepEqual(quoteSentences(sentences, "3.5 or >5.5 mmol/L"), [1]);
  assert.deepEqual(quoteSentences(sentences, "daily. Hold if K <3.5"), [0, 1]);
  assert.equal(squash("Si Na < 125 o > 155 mmol/L, avisar."), "sina125o155mmollavisar");
  assert.equal(squash("pH <= 7.1 and pCO2 >= 60"), "ph71andpco260");
});

test("real HTML tags and comments still drop out of the comparison", () => {
  assert.equal(squash('Give <b>furosemide</b> <span class="dose">40 mg</span><br/> now <!-- reviewed -->'), "givefurosemide40mgnow");
  assert.equal(squash("See [the chart](charts/k.md) and ![plot](k.png)."), "seethechartandplot");
});

test("an exam miss stored under the old comparison key is still the same miss", async () => {
  const { gradeMiss, missKey } = await import("../shared/fold-personal.mjs");
  const item = { cue: "Hold potassium if K <3.5 or >5.5 mmol/L?", answer: "Yes", evidence: [] };
  // The id an earlier build stored for this cue: the words between the two signs were read as a tag.
  const stored = [{ id: "holdpotassiumifk55mmoll|yes", cue: item.cue, answer: item.answer, count: 2, evidence: [] }];
  assert.notEqual(missKey(item.cue, item.answer), stored[0].id);
  assert.deepEqual(gradeMiss(stored, item, "good"), []);
  assert.deepEqual(gradeMiss(stored, item, "again").map(miss => [miss.id, miss.count]), [[missKey(item.cue, item.answer), 3]]);
});
