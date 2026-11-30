import assert from "node:assert/strict";
import { test } from "node:test";
import { checkEstudioChunk } from "../shared/fold-estudio.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { ESTUDIO_BLOCKS, estudioProblems } from "../shared/fold-format.mjs";
import { extractUnits } from "../shared/fold-units.mjs";
import { sheetNumberClaims } from "../shared/fold-verify.mjs";

const LIMIT = "No corregir más de 8 mmol/L en 24 horas.";
const MIX = "Nunca dar tolvaptán con suero hipertónico: la corrección se acelera.";
const units = extractUnits(`# Sodio\n\n${LIMIT}\n\n${MIX}\n`);
const at = quote => ({ elementId: units.find(unit => unit.kind !== "heading" && unit.text.includes(quote)).elementId, quote });
const meta = { agent: "claude", model: "fixture" };

async function sheetOf(nunca) {
  const reply = { oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])), nunca };
  const { estudio } = await checkEstudioChunk(async () => reply, { units });
  assert.deepEqual(estudioProblems(estudio), []);
  assert.equal(estudio.nunca.length, nunca.length, "the checker keeps every Never item");
  return estudio;
}
const neverLines = markdown => markdown.split("\n").filter(line => line.startsWith("- **"));

test("a Never item without a reason exports without a dangling separator; a reason still follows its dot", async () => {
  const estudio = await sheetOf([
    { text: "No corregir más de 8 mmol/L en 24 horas", why: "", stars: 1, evidence: [at(LIMIT)] },
    { text: "Nunca dar tolvaptán con suero hipertónico", why: "la corrección se acelera", stars: 0, evidence: [at(MIX)] },
  ]);
  const fold = { estudio, meta };
  assert.deepEqual(neverLines(estudioMarkdown("Sodio", fold, false)), [
    "- **No corregir más de 8 mmol/L en 24 horas** ★[^e1]",
    "- **Nunca dar tolvaptán con suero hipertónico** · la corrección se acelera[^e2]",
  ]);
  assert.deepEqual(neverLines(estudioMarkdown("Sodio", fold, false, { canvasLabel: key => key })), [
    "- **No corregir más de 8 mmol/L en 24 horas** ★[^e1]",
    "- **Nunca dar tolvaptán con suero hipertónico** · la corrección se acelera[^e2]",
  ]);
  assert.deepEqual(neverLines(estudioMarkdown("Sodio", fold, false, { slides: true })).slice(0, 2), [
    "- **No corregir más de 8 mmol/L en 24 horas** ★ (e1)",
    "- **Nunca dar tolvaptán con suero hipertónico** · la corrección se acelera (e2)",
  ]);
});

test("a Never item without a reason and without stars ends at its source", async () => {
  const estudio = await sheetOf([{ text: "No corregir más de 8 mmol/L en 24 horas", why: "", stars: 0, evidence: [at(LIMIT)] }]);
  assert.deepEqual(neverLines(estudioMarkdown("Sodio", { estudio, meta }, false)), ["- **No corregir más de 8 mmol/L en 24 horas**[^e1]"]);
});

test("the verification cell of a Never item without a reason is its text alone", async () => {
  const bare = await sheetOf([{ text: "No corregir más de 8 mmol/L en 24 horas", why: "", stars: 1, evidence: [at(LIMIT)] }]);
  const reasoned = await sheetOf([{ text: "No corregir más de 8 mmol/L", why: "en 24 horas", stars: 1, evidence: [at(LIMIT)] }]);
  assert.equal(sheetNumberClaims(bare).get("never-0").text, "No corregir más de 8 mmol/L en 24 horas");
  assert.equal(sheetNumberClaims(reasoned).get("never-0").text, "No corregir más de 8 mmol/L · en 24 horas");
});
