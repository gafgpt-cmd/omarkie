import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkLine, extractPayload } from "../shared/fold-check.mjs";
import { checkEstudioChunk } from "../shared/fold-estudio.mjs";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

const empty = () => ({ oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) });

test("temporal qualifiers preserve before/after direction across English and Spanish", () => {
  for (const [source, faithful, reversed, missing] of [
    ["Inspect the seal before opening the gate.", "Inspect the seal prior to opening the gate.", "Inspect the seal after opening the gate.", "Inspect the seal and open the gate."],
    ["Inspect the seal after closing the gate.", "Inspect the seal after closing the gate.", "Inspect the seal before closing the gate.", "Inspect the seal and close the gate."],
    ["Inspeccionar el sello antes de abrir la puerta.", "Inspeccionar el sello previo a abrir la puerta.", "Inspeccionar el sello después de abrir la puerta.", "Inspeccionar el sello y abrir la puerta."],
    ["Inspeccionar el sello después de cerrar la puerta.", "Inspeccionar el sello tras cerrar la puerta.", "Inspeccionar el sello antes de cerrar la puerta.", "Inspeccionar el sello y cerrar la puerta."],
    ["Suspender el fármaco 5 días antes del procedimiento.", "Suspender el fármaco 5 días previo al procedimiento.", "Suspender el fármaco 5 días después del procedimiento.", "Suspender el fármaco 5 días con el procedimiento."],
    ["Suspender el fármaco 48 h antes.", "Suspender el fármaco 48 h previas al procedimiento.", "Suspender el fármaco 48 h después.", "Suspender el fármaco 48 h."],
    ["Suspender el fármaco 48 h previas al contraste.", "Suspender el fármaco 48 h antes del contraste.", "Suspender el fármaco 48 h posteriores al contraste.", "Suspender el fármaco 48 h con el contraste."],
    ["Reanudar el fármaco 2 días luego del procedimiento.", "Reanudar el fármaco 2 días después.", "Reanudar el fármaco 2 días antes del procedimiento.", "Reanudar el fármaco 2 días con el procedimiento."],
    ["Reanudar el fármaco 2 días después del procedimiento.", "Reanudar el fármaco 2 días tras el procedimiento.", "Reanudar el fármaco 2 días antes del procedimiento.", "Reanudar el fármaco 2 días con el procedimiento."],
  ]) {
    assert.equal(checkLine(faithful, source).checks.condition, "pass", faithful);
    for (const answer of [reversed, missing]) {
      const result = checkLine(answer, source);
      assert.equal(result.ok, false, answer);
      assert.equal(result.checks.condition, "fail", answer);
      assert.ok(result.retryTokens.length > 0, answer);
    }
  }
});

test("an unsupported temporal qualifier retries rather than inventing the order of actions", () => {
  const source = "Rapid shutdown damages the pump: reduce output over 1 to 2 hours.";
  for (const relation of ["before", "after", "prior to", "antes de", "después de", "tras"]) {
    const result = checkLine(`Reduce output ${relation} rapid shutdown over 1 to 2 hours.`, source);
    assert.equal(result.checks.condition, "fail", relation);
    assert.ok(result.findings.some(finding => finding.code === "invented_temporal_condition" && finding.extra.includes(relation)), relation);
  }
  assert.equal(checkLine("Cuándo reanudar tras el proceso?; Únicamente tras 48 horas si la función renal permanece estable",
    "reanudarla únicamente tras 48 horas si se comprueba que la función renal permanece estable").checks.condition, "pass",
  "a question and its answer can repeat the same temporal context");
  assert.equal(checkLine("Rapid shutdown damages the pump; reduce output over 1 to 2 hours.", source).ok, true);
  assert.deepEqual(extractPayload("Afterload rises; the beforeword and thereafter labels stay unchanged.").condition, []);
});

test("repeated temporal conditions cannot discharge a second missing relation", () => {
  const source = "Inspect before opening. Record before leaving.";
  const result = checkLine("Inspect before opening. Record while leaving.", source);
  assert.equal(result.checks.condition, "fail");
  assert.ok(result.findings.some(finding => finding.code === "dropped_temporal_condition"));
  const fallback = checkLine("Inspect after opening.", "Inspect before opening.", { retryAvailable: false });
  assert.equal(fallback.fallback, "brief");
  assert.deepEqual(fallback.resolved, { by: "author", text: "Inspect before opening." });
});

test("the recorded beta-blocker Numbers item retries and drops its unsupported after label without rewriting source", async () => {
  const source = readFileSync(new URL("./fixtures/fold/04-beta-blockers/input.md", import.meta.url), "utf8");
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/fold/04-beta-blockers/estudio-reply-v1.json", import.meta.url), "utf8"));
  const item = recorded.numeros.find(item => item.label === "Taper after abrupt withdrawal");
  assert.ok(item, "the unchanged recorded producer reply contains the observed label");
  const units = extractUnits(source);
  const quote = item.evidence[0].quote;
  const unit = units.find(unit => unit.text.includes(quote));
  assert.ok(unit, "the recorded quote is grounded in the unchanged source");
  const reply = { ...empty(), numeros: [{ ...item, evidence: [{ elementId: unit.elementId, quote }] }] };
  const asked = [];
  const { estudio } = await checkEstudioChunk(async retry => { asked.push(retry); return reply; }, { units: [unit] });
  assert.equal(asked.length, 2);
  assert.equal(asked[0], null);
  assert.deepEqual(asked[1].map(entry => [entry.block, entry.lost, entry.added]), [["numeros", undefined, ["after"]]]);
  assert.deepEqual(estudio.numeros, []);
  assert.deepEqual(estudio.checks.dropped.map(entry => [entry.block, entry.evidence.map(entry => entry.quote)]), [["numeros", [quote]]]);
});

test("a temporal retry accepts only the producer's grounded correction", async () => {
  const source = "Inspect before opening the gate.";
  const [unit] = extractUnits(source);
  const item = { text: "Inspect after opening the gate.", stars: 1, evidence: [{ elementId: unit.elementId, quote: source }] };
  const first = { ...empty(), bloques: [{ kind: "monitoring", bullets: [item] }] };
  const corrected = { ...empty(), bloques: [{ kind: "monitoring", bullets: [{ ...item, text: source }] }] };
  const asked = [];
  const { estudio } = await checkEstudioChunk(async retry => { asked.push(retry); return retry ? corrected : first; }, { units: [unit] });
  assert.equal(asked.length, 2);
  assert.deepEqual(estudio.bloques.map(block => block.bullets.map(bullet => bullet.text)), [[source]]);
  assert.deepEqual(estudio.checks.dropped, []);
});

test("Spanish 'de antelación' reads as 'in advance' / 'before', and tenancy timing and amounts are preserved", () => {
  const noticeEs = "comunique su voluntad de no renovar con al menos 30 días de antelación al vencimiento";
  for (const faithful of [
    "give non-renewal notice at least 30 days in advance of expiry",
    "give non-renewal notice ≥30 days before expiry",
    "advance notice of non-renewal ≥30 days",
    "preaviso de no renovación ≥30 días",
    "notificar no renovación con ≥30 días de antelación",
  ]) {
    const verdict = checkLine(faithful, noticeEs);
    assert.equal(verdict.ok, true, faithful);
    assert.equal(verdict.checks.condition, "pass", faithful);
  }
  for (const bad of [
    "give non-renewal notice ≥30 days after expiry",
    "give non-renewal notice of ≥30 days",
    "notificar no renovación ≥30 días tras el vencimiento",
  ]) {
    const verdict = checkLine(bad, noticeEs);
    assert.equal(verdict.ok, false, bad);
    assert.equal(verdict.checks.condition, "fail", bad);
  }

  const capEs = "Al finalizar dicho periodo mínimo, si ninguna parte notifica lo contrario (el Arrendador con 4 meses de antelación o el Arrendatario con 2 meses), el contrato se prorrogará por anualidades hasta un máximo de 3 años adicionales.";
  assert.equal(
    checkLine(
      "After the minimum period, if neither party gives notice (Landlord 4 months in advance or Tenant 2 months), extends annually up to ≤3 years.",
      capEs,
    ).ok,
    true,
  );
  assert.equal(checkLine("Notificar amb 30 dies d'antelació.", "Comunicar amb 30 dies d'antelació.").ok, true);
  assert.equal(checkLine("Monthly rent 1,100 € within first 7 days; deposit 2,200 €.", "Renta de 1.100 € mensuales dentro de los 7 primeros días de cada mes; fianza de 2.200 €.").ok, true);
});
