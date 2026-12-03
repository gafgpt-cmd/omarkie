// Live calculator cards: named inputs with units, one formula, one fixed output unit.
// Pure functions only; results are recomputed from inputs and never stored.

export const calcLimits = {
  inputs: 12, keyLength: 24, label: 120, unit: 40, formula: 1000, citation: 2000, precision: 6, defaultPrecision: 2,
};

export class CalcError extends Error {
  constructor(key, values = {}) {
    super(key.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match));
    this.name = "CalcError";
    this.key = key;
    this.values = values;
  }
}

// mathjs has no µ glyph in its unit names; these aliases resolve only inside the engine,
// while every result is shown in the unit the card carries.
const engineUnit = value => String(value ?? "").replaceAll("µg", "ug").replaceAll("μg", "ug")
  .replaceAll("mcg", "ug").replaceAll("µ", "u").replaceAll("μ", "u");
// A formula holds input keys, never units: rewriting "mcg" there would rename an input such as dose_mcg.
const engineFormula = value => String(value ?? "").replaceAll("µg", "ug").replaceAll("μg", "ug");
const label = input => input?.label?.trim() || input?.key || "input";

let mathPromise;
function mathematics() {
  // mathjs is Apache-2.0 and ships locally; the module loads only when a card evaluates.
  return mathPromise ??= import("mathjs").then(({ create, all }) => create(all, { number: "BigNumber", precision: 64 }));
}

const operatorNames = new Set(["+", "-", "*", "/", "^", "%", "mod"]);
const nodeTypes = new Set(["ConstantNode", "SymbolNode", "OperatorNode", "ParenthesisNode"]);

// mathjs is not a sandbox, so only constants, declared inputs, parentheses and arithmetic run.
function compileFormula(math, formula, keys) {
  if (typeof formula !== "string" || !formula.trim()) throw new CalcError("The card needs a formula.");
  if (formula.length > calcLimits.formula) throw new CalcError("The formula must be {{max}} characters or fewer.", { max: calcLimits.formula });
  let node;
  try { node = math.parse(engineFormula(formula)); }
  catch { throw new CalcError("The formula does not parse."); }
  const symbols = new Set();
  node.traverse(item => {
    if (!nodeTypes.has(item.type)) throw new CalcError("The formula may only use numbers, its inputs and arithmetic ({{type}}).", { type: item.type });
    if (item.type === "OperatorNode" && !operatorNames.has(item.op)) throw new CalcError("The operator {{operator}} is not allowed in a card formula.", { operator: item.op });
    if (item.type === "SymbolNode") {
      if (!keys.has(item.name)) throw new CalcError("The formula uses {{name}}, which is not one of the card's inputs.", { name: item.name });
      symbols.add(item.name);
    }
  });
  return { node, symbols };
}

export function normalizeCalcInputs(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > calcLimits.inputs)
    throw new CalcError("A calculator card needs 1 to {{max}} inputs.", { max: calcLimits.inputs });
  const keys = new Set();
  return value.map(input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new CalcError("Each input needs a key and a unit.");
    const key = String(input.key ?? "").trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || key.length > calcLimits.keyLength)
      throw new CalcError("An input key starts with a letter and uses letters, digits or _ (max {{max}}).", { max: calcLimits.keyLength });
    if (keys.has(key)) throw new CalcError("The input {{input}} is defined twice.", { input: key });
    keys.add(key);
    const unit = String(input.unit ?? "").trim();
    if (!unit || unit.length > calcLimits.unit || unit.includes("\u0000")) throw new CalcError("The input {{input}} needs a unit.", { input: key });
    const name = input.label === undefined || input.label === null ? "" : String(input.label).trim();
    if (name.length > calcLimits.label || name.includes("\u0000")) throw new CalcError("An input label must be text up to {{max}} characters.", { max: calcLimits.label });
    const range = name => {
      const raw = input[name];
      if (raw === undefined || raw === null || raw === "") return null;
      const number = Number(raw);
      if (!Number.isFinite(number)) throw new CalcError(name === "min" ? "The lower range of {{input}} must be a number." : "The upper range of {{input}} must be a number.", { input: key });
      return number;
    };
    const min = range("min"), max = range("max");
    if (min !== null && max !== null && min > max) throw new CalcError("The range of {{input}} starts above its end.", { input: key });
    return { key, label: name, unit, min, max };
  });
}

export function normalizePrecision(value) {
  if (value === undefined || value === null || value === "") return calcLimits.defaultPrecision;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > calcLimits.precision)
    throw new CalcError("Precision must be a whole number of decimals between 0 and {{max}}.", { max: calcLimits.precision });
  return number;
}

export async function unitError(unit) {
  const value = String(unit ?? "").trim();
  if (!value || value.length > calcLimits.unit || value.includes("\u0000")) return { key: "A unit must be text up to {{max}} characters.", values: { max: calcLimits.unit } };
  const math = await mathematics();
  try { math.unit(1, engineUnit(value)); return null; }
  catch { return { key: "{{unit}} is not a unit maths can read.", values: { unit: value } }; }
}

// Creation-time check: the formula, every input unit and the output unit must agree before the card saves.
export async function assertCalcDefinition({ formula, inputs, unit } = {}) {
  const keys = new Set((inputs ?? []).map(input => input.key));
  const math = await mathematics();
  compileFormula(math, formula, keys);
  for (const input of inputs ?? []) {
    const problem = await unitError(input.unit);
    if (problem) throw new CalcError("The input {{input}} has an unreadable unit {{unit}}.", { input: input.key, unit: input.unit });
  }
  const problem = await unitError(unit);
  if (problem) throw new CalcError("The output has an unreadable unit {{unit}}.", { unit });
  return true;
}

export function formatCalcValue(value, precision = calcLimits.defaultPrecision) {
  const digits = normalizePrecision(precision);
  if (!Number.isFinite(value)) return "";
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0 && value !== 0) return value.toExponential(2);
  return String(rounded);
}

export function calcRangeText(input) {
  if (!input || (input.min === null && input.max === null)) return "";
  return `${input.min === null ? "…" : input.min} – ${input.max === null ? "…" : input.max} ${input.unit}`.trim();
}

// Values are a session record {key: number}; out-of-range inputs are flagged, never silently clamped.
export async function evaluateCalc(card, values = {}) {
  const inputs = normalizeCalcInputs(card?.inputs);
  const precision = normalizePrecision(card?.precision);
  const math = await mathematics();
  const flags = [];
  const scope = {};
  for (const input of inputs) {
    const raw = values?.[input.key];
    if (raw === undefined || raw === null || String(raw).trim() === "")
      return { ok: false, error: { key: "Fill in {{label}}.", values: { label: label(input) } } };
    const number = Number(String(raw).replace(",", "."));
    if (!Number.isFinite(number)) return { ok: false, error: { key: "{{label}} must be a number.", values: { label: label(input) } } };
    if (input.min !== null && number < input.min)
      flags.push({ key: input.key, side: "below" });
    if (input.max !== null && number > input.max)
      flags.push({ key: input.key, side: "above" });
    const problem = await unitError(input.unit);
    if (problem) return { ok: false, error: { key: "The input {{input}} has an unreadable unit {{unit}}.", values: { input: input.key, unit: input.unit } } };
    scope[input.key] = math.unit(number, engineUnit(input.unit));
  }
  const outputProblem = await unitError(card?.unit);
  if (outputProblem) return { ok: false, error: { key: "The output has an unreadable unit {{unit}}.", values: { unit: card?.unit ?? "" } } };
  let node;
  try { ({ node } = compileFormula(math, card?.formula, new Set(inputs.map(input => input.key)))); }
  catch (error) { return { ok: false, error: error instanceof CalcError ? { key: error.key, values: error.values } : { key: "The formula could not be compiled.", values: {} } }; }
  let result;
  try { result = node.evaluate(scope); }
  catch { return { ok: false, error: { key: "The formula cannot run with these inputs.", values: {} } }; }
  if (!math.isUnit(result)) {
    let shown = "";
    try { shown = math.format(result); } catch { shown = String(result); }
    return { ok: false, error: { key: "The formula must produce {{unit}}; it produced {{value}}, which has no unit.", values: { unit: card.unit, value: shown } } };
  }
  let number;
  try { number = result.toNumber(engineUnit(card.unit)); }
  catch { return { ok: false, error: { key: "The formula gives {{value}}, but this card outputs {{unit}}. Choose one unit.", values: { value: result.toString(), unit: card.unit } } }; }
  if (!Number.isFinite(number)) return { ok: false, error: { key: "The formula did not produce a finite number.", values: {} } };
  const rounded = Number(number.toFixed(precision));
  if (rounded === 0 && number !== 0)
    flags.push({ key: "result", side: "precision" });
  return { ok: true, value: number, display: formatCalcValue(number, precision), unit: card.unit, precision, flags };
}
