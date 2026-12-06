import assert from "node:assert/strict";
import { test } from "node:test";
import { assertCalcDefinition, evaluateCalc } from "../shared/calc-model.mjs";

// Synthetic numbers only: no real drug, protocol or dose table lives in these tests.
const weight = { key: "weight", label: "Weight", unit: "kg", min: 0, max: 200 };

test("an input whose key spells mcg is still the card's own input", async () => {
  const card = { formula: "dose_mcg * weight", unit: "mcg", precision: 0, citation: "Synthetic",
    inputs: [{ key: "dose_mcg", label: "Dose", unit: "mcg/kg", min: 0, max: 100 }, weight] };
  await assert.doesNotReject(assertCalcDefinition(card));
  const result = await evaluateCalc(card, { dose_mcg: 2, weight: 70 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.display, "140", "2 mcg/kg x 70 kg");
  assert.equal(result.unit, "mcg");
});

test("a key that is exactly mcg, or only contains it, evaluates like any other name", async () => {
  const bare = { formula: "mcg / hours", unit: "mcg/h", precision: 1, citation: "Synthetic",
    inputs: [{ key: "mcg", label: "Amount", unit: "mcg" }, { key: "hours", label: "Hours", unit: "h" }] };
  const rate = await evaluateCalc(bare, { mcg: 300, hours: 8 });
  assert.equal(rate.ok, true, JSON.stringify(rate.error));
  assert.equal(rate.display, "37.5", "300 mcg over 8 h");
  const inside = { formula: "amcgb + amcgb", unit: "mg", precision: 0, citation: "Synthetic", inputs: [{ key: "amcgb", label: "Part", unit: "mg" }] };
  const sum = await evaluateCalc(inside, { amcgb: 4 });
  assert.equal(sum.ok, true, JSON.stringify(sum.error));
  assert.equal(sum.display, "8");
});

test("a formula naming something that is no input is still refused, by the name the author wrote", async () => {
  const card = { formula: "dose_mcg * mass", unit: "mcg", inputs: [{ key: "dose_mcg", label: "Dose", unit: "mcg/kg" }, weight] };
  await assert.rejects(assertCalcDefinition(card), error => error.key === "The formula uses {{name}}, which is not one of the card's inputs." && error.values.name === "mass");
});

test("a formula whose units cancel is refused with the number it produced", async () => {
  const card = { formula: "weight / weight", unit: "kg", precision: 0, citation: "Synthetic", inputs: [weight] };
  const result = await evaluateCalc(card, { weight: 70 });
  assert.equal(result.ok, false);
  assert.equal(result.error.key, "The formula must produce {{unit}}; it produced {{value}}, which has no unit.");
  assert.deepEqual(result.error.values, { unit: "kg", value: "1" });
});
