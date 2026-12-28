import assert from "node:assert/strict";
import test from "node:test";
import { extractUnits } from "../shared/fold-units.mjs";
import { slotChunks } from "../shared/fold-cache.mjs";
import { checkEstudioChunk, estudioElements, mergeEstudio } from "../shared/fold-estudio.mjs";
import { recorded, stageRecordedChunk } from "./fold-density-fixture.mjs";

const staged = fixture => ({ items: fixture.items.map(item => ({ ...item, chunks: [] })), chunks: [], retries: [] });
// All visible facts in this recorded fixture, not just the Esmolol row that originally exposed the duplicate response.
const facts = sheet => [
  sheet.oneLiner.text,
  ...sheet.vs.flatMap(table => [table.title, ...table.columns, ...table.rows.flatMap(row => [row.label, ...row.cells.map(cell => cell.text)])]),
  ...sheet.numeros.map(item => [item.label, item.value, item.unit, item.consequence].join(" ")),
  ...sheet.bloques.flatMap(block => block.bullets.map(item => item.text)),
  ...sheet.nunca.map(item => [item.text, item.why].join(" ")),
  ...sheet.buzzwords.map(item => [item.term, item.concept].join(" ")),
  ...sheet.cards.map(item => [item.q, item.a].join(" → ")),
].sort();

test("density loopback declines refused retry facts without duplicating or dropping accepted recorded facts", async () => {
  const fixture = recorded("04-beta-blockers", "estudio-reply-v1.json"), original = JSON.stringify(fixture.reply);
  const units = extractUnits(fixture.markdown), current = staged(fixture), replies = [];
  let calls = 0;
  for (const chunk of slotChunks(units, "estudio")) {
    const group = chunk.unitIds.map(id => units.find(unit => unit.elementId === id));
    const result = await checkEstudioChunk(async retry => {
      calls++;
      const reply = stageRecordedChunk(current, { units: group, slot: "estudio", retry });
      if (retry) {
        assert.equal(reply.oneLiner, null);
        assert.ok(Object.entries(reply).filter(([key]) => key !== "oneLiner").every(([, items]) => items.length === 0),
          "a missing recorded correction declines; it never invents a replacement or repeats the full first response");
      }
      return reply;
    }, { units: group, pins: [] });
    replies.push(result.estudio);
  }
  assert.equal(calls, current.chunks.length + 1, "one real safety retry is separate from the number of source chunks");
  assert.deepEqual(current.retries.flatMap(({ retry }) => retry), fixture.refusals.map(({ block, text, added }) => ({ block, text, added })));
  for (const item of current.items) assert.equal(item.chunks.length, 1, `${item.needle}: served exactly once, not excused by needle collisions`);
  const sheet = mergeEstudio(replies, { elements: estudioElements(units) });
  const unsupported = fixture.items.find(item => item.refused === 0).value;
  assert.equal(unsupported.label, "Taper after abrupt withdrawal", "the recorded negative evidence is not rewritten");
  assert.equal(sheet.checks.dropped.length, 1, "no accepted Esmolol, contraindication, treatment or card is silently dropped");
  assert.equal(sheet.checks.dropped[0].block, "numeros");
  assert.deepEqual(sheet.checks.dropped[0].evidence.map(entry => entry.quote), unsupported.evidence.map(entry => entry.quote));
  assert.equal(sheet.numeros.some(item => item.label === unsupported.label), false, "the unsupported temporal claim stays rejected");
  assert.deepEqual(facts(sheet), facts({ ...fixture.reply, numeros: fixture.reply.numeros.filter(item => item !== unsupported) }),
    "every other recorded fact and source-backed taper rule survives verbatim, exactly once");
  assert.equal(sheet.numeros.filter(item => item.label === "Esmolol ultra-short half-life").length, 1);
  assert.equal(JSON.stringify(fixture.reply), original, "the original first response remains unchanged");
});

test("density protocol still rejects duplicate first responses and retries for unserved source chunks", () => {
  const fixture = recorded("04-beta-blockers", "estudio-reply-v1.json"), current = staged(fixture), units = extractUnits(fixture.markdown);
  const request = { units: [units[0]], slot: "estudio", retry: null };
  stageRecordedChunk(current, request);
  assert.throws(() => stageRecordedChunk(current, request), /first response is served exactly once/u);
  assert.throws(() => stageRecordedChunk(current, { units: [units[1]], slot: "estudio", retry: fixture.refusals }), /already served/u);
  assert.equal(current.chunks.length, 1);
  assert.equal(current.retries.length, 0);
});
