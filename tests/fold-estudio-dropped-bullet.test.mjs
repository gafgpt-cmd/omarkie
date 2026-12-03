import assert from "node:assert/strict";
import { test } from "node:test";
import { foldRecord } from "../shared/fold-cache.mjs";
import { checkEstudioChunk } from "../shared/fold-estudio.mjs";
import { ESTUDIO_BLOCKS, foldProblems } from "../shared/fold-format.mjs";
import { ESTUDIO_PROMPT_VERSION, ESTUDIO_SCHEMA_VERSION } from "../shared/fold-prompt.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

const LIMIT = "No corregir más de 8 mmol/L en 24 horas.";
const SEIZURE = "Si hay convulsiones, dar suero hipertónico al 3 %.";
const units = extractUnits(`# Sodio\n\n${LIMIT}\n\n${SEIZURE}\n`);
const at = quote => ({ elementId: units.find(unit => unit.kind !== "heading" && unit.text.includes(quote)).elementId, quote });
const reply = parts => ({ oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])), ...parts });
const meta = {
  slot: "estudio", route: "agent", agent: "claude", model: "fixture", outLang: "es",
  promptVersion: ESTUDIO_PROMPT_VERSION, schemaVersion: ESTUDIO_SCHEMA_VERSION, created: "2026-01-01T00:00:00.000Z",
};
// What the fold service stores for a chunk: a record the storage contract must accept.
const stored = estudio => foldProblems(foldRecord(meta, units, [], [], estudio));
const good = { text: SEIZURE, stars: 1, evidence: [at(SEIZURE)] };

test("a bullet the checker drops for markup leaves a storable sheet with the other bullets", async () => {
  const linked = { text: "[Corregir](https://example.test) despacio", stars: 1, evidence: [at(LIMIT)] };
  const { estudio } = await checkEstudioChunk(async () => reply({ bloques: [{ kind: "tx", bullets: [linked, good] }] }), { units });
  assert.deepEqual(estudio.bloques.map(bloque => [bloque.kind, bloque.bullets.map(bullet => bullet.text)]), [["tx", [SEIZURE]]]);
  assert.deepEqual(estudio.checks.dropped.map(entry => [entry.block, entry.evidence.map(item => item.quote)]), [["bloques", [LIMIT]]]);
  assert.deepEqual(stored(estudio), []);
});

test("a bullet that loses its negation twice is dropped by name and the sheet stays storable", async () => {
  const lost = { text: "Corregir más de 8 mmol/L en 24 horas", stars: 2, evidence: [at(LIMIT)] };
  const asked = [];
  const { estudio } = await checkEstudioChunk(async retry => {
    asked.push(retry);
    return reply({ bloques: [{ kind: "tx", bullets: retry ? [lost] : [lost, good] }] });
  }, { units });
  assert.equal(asked.length, 2, "the refused bullet is asked for once more");
  assert.deepEqual(estudio.bloques.map(bloque => bloque.bullets.map(bullet => bullet.text)), [[SEIZURE]]);
  assert.deepEqual(estudio.checks.dropped.map(entry => [entry.block, entry.evidence.map(item => item.quote)]), [["bloques", [LIMIT]]]);
  assert.deepEqual(stored(estudio), []);
});
