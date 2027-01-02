// Each wording the checker reads as a ban, a limit, an exception or a unit is one a note uses in English, Spanish or Catalan, and a reader
// who loses one loses a safety line ("0 invented facts", docs/fold-eval.md). One row per wording, so a word that drops out of a list fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { extractNumbers, hasRuleException, isBanLabel, isLeaveOrTarget, isMildAdvice, isRedFlag } from "../shared/fold-check.mjs";

// The same words start a line, follow a colon and, in text taken from a PDF, stand more than one space apart.
const placed = text => [text, `Nota: ${text}`, `(${text})`, text.replaceAll(" ", "  ")];
const all = (read, expected, lines) => { for (const line of lines) for (const text of placed(line)) assert.equal(read(text), expected, text); };
const numbers = text => extractNumbers(text).map(({ value, high, unit, direction }) => `${direction ?? ""}${value}${high === undefined ? "" : `-${high}`}${unit ? ` ${unit}` : ""}`);

test("dose limits and boxed warnings are red flags", () => {
  all(isRedFlag, true, [
    "if the vial is cloudy do not use", "if cracked don't use", "if cracked don’t use", "drops not for use in the eye", "not to be used in children",
    "max dose 4 g", "maximum dose 4 g", "maximum daily dose 4 g", "max doses 3", "dosis máxima 4 g", "dosis maxima 4 g", "dosis máximas", "dosi màxima 4 g", "dosi maxima 4 g", "dosis màximes",
    "máx. 4 g", "máximo 4 g", "máxima de 4 g", "max 4 g", "maximum 4 g", "maximum daily dose 4", "max dose 4",
    "not to exceed 4 g", "not exceed 4 g", "never to exceed 4 g", "sin superar 4 g", "no exceder 4 g", "no se debe exceder 4 g", "no se deben sobrepasar 4 g", "que no superi els 4 g", "no supereu els 4 g", "no excedir 4 g", "sense dubte no sobrepassar 4 g",
    "black box", "black-box", "boxed warning", "recuadro negro", "requadre negre", "advertència", "advertències", "warning", "warnings", "advertencia", "advertencias",
  ]);
  all(isRedFlag, false, ["forewarnings", "maximum inspiratory pressure", "the usual dose is 4 g"]);
  assert.equal(isRedFlag("early warning score 5"), false);
});

test("an order not to act is a red flag in each verb a note uses", () => {
  all(isRedFlag, true, [
    "no debe moverse", "no deben moverse", "no debería moverse", "no deberían moverse", "no deberá moverse", "no deberán moverse", "no se debe mover",
    "no administrar", "no administre", "no administren", "no se administre", "no utilizar", "no usar", "no combinar", "no retirar", "no inicie", "no emplear", "no asociar", "no mezclar", "no mezclarse",
    "no suspender", "no suspenda", "no suspendan", "no suspenderse", "no prescribir", "no prescriba", "no prescriban", "no se recomienda", "no recomendado", "no dar", "no dé",
    "no s'ha de moure", "no s’han d'aixecar", "no es han de moure", "no utilitzar", "no utilitzeu", "no utilitzi", "no associar", "no barregin", "no retireu", "no suspendre", "no suspengueu", "no suspengui",
    "no prescriure", "no prescriviu", "no prescrigui", "no recomanat", "no donar", "no doneu",
    "not given", "not be given", "not used", "not recommended", "not be administered", "not combined",
  ]);
  all(isRedFlag, false, ["no debe a esto su nombre", "no darwinismo", "not givens", "no usaría"]);
});

test("a heading that bans, warns or names errors is a ban label", () => {
  all(isBanLabel, true, [
    "nunca", "jamás", "jamas", "never", "mai", "prohibiciones", "prohibit", "forbidden", "evitar", "eviteu", "avoid", "avoidance", "restricciones", "restrictions",
    "error", "errors", "errores", "mistake", "mistakes", "pitfall", "pitfalls", "trap", "traps", "trampa", "trampas", "parany", "paranys",
    "precauciones", "caución", "precaution", "precautions", "caution", "cautions", "cuidado", "compte", "peligro", "peligros", "perill", "perills", "danger", "dangers",
    "qué no", "que no", "què no", "cuándo no", "cuando no", "quan no", "what not", "when not", "who not", "no hacer", "no usar", "no dar", "no fer", "no donar", "do not", "don't", "don’t", "dont", "don'ts", "donts",
  ]);
  all(isBanLabel, false, ["entrapment", "terror", "trapezius", "errorless", "dangerously low", "computer", "what now"]);
});

test("advice against something is mild until the text also forbids it", () => {
  const mild = [
    "no recomendada", "no se recomienda", "no es recomendable", "no está recomendado", "no esta recomendado", "no están recomendados", "no aconsejable", "no se aconseja", "no recomanat", "no aconsellable",
    "not recommended", "not advised", "not routinely recommended", "surgery is avoided", "drains are stopped", "can be withheld", "is usually avoided", "usually stopped", "generally avoided", "often withheld", "normally stopped",
    "se suelen suspender", "se suele retirar", "s'eviten", "s’eviten", "suele evitarse", "suelen suspenderse", "sol retirarse", "solen evitarse", "no suele", "no suelen", "not usually", "usually not",
  ];
  all(isMildAdvice, true, mild);
  all(isMildAdvice, false, ["recomendada", "recommended", "avoided", "notrecommended", "unusually nothing"]);
  const flat = [
    "never", "nunca", "jamás", "jamas", "mai", "must", "do not", "don't", "don’t", "cannot", "should not", "should be avoided", "avoid", "evitar", "evite", "evita", "eviteu", "no debe", "no deben", "no se debe", "no puede", "no se pueden",
    "no dar", "no usar", "no administrar", "no hacer", "contraindicado", "contra-indicated", "contraindicated", "prohibido", "forbidden",
  ];
  for (const ban of flat) for (const text of [`${ban}; not recommended`, `not recommended, ${ban}`, `not recommended, ${ban.replaceAll(" ", "  ")}`]) assert.equal(isMildAdvice(text), false, text);
});

test("leave to act or a target is told from a ban", () => {
  for (const text of ["can eat", "may eat", "se puede comer", "se pueden mover", "es pot menjar", "se poate mânca", "target: 6", "goal (ICU): 6", "objetivo: 6", "objectiu: 6", "  can  eat", "glucose target : 6"]) assert.equal(isLeaveOrTarget(text), true, text);
  for (const text of ["can not eat", "can only worsen", "can cause arrest", "may lead to arrest", "can trigger", "can precipitate", "can provoke", "may mask pain", "can kill", "can be fatal", "can be lethal", "may no longer",
    "se puede causar", "se puede provocar", "se puede desencadenar", "se puede precipitar", "se puede enmascarar", "se puede matar", "you can eat"]) assert.equal(isLeaveOrTarget(text), false, text);
});

test("an exception keeps its rule in each language", () => {
  for (const text of ["excepciones", "exceptions", "excepció", "excepcions", "salvo que", "salvo", "excepto", "exceptuando", "a menos que", "solo si", "sólo si", "solo cuando", "sólo cuando", "únicamente si", "únicamente cuando", "except", "unless", "only when", "only if",
    "a menys que", "llevat de", "llevat del", "llevat dels", "llevat que", "llevat si", "tret de", "tret del", "tret dels", "tret que", "tret si", "excepte", "exceptuant", "només si", "només quan", "excepție", "excepția", "excepții", "excepțiile", "exceptând", "decât dacă", "doar dacă", "numai dacă"]) for (const line of [text, `Nota: ${text}`, `(${text})`]) assert.equal(hasRuleException(line), true, line);
  all(hasRuleException, false, ["exceptional", "excepcional", "salvoconducto", "only"]);
});

test("a formula's LaTeX reads as the number and unit it prints", () => {
  for (const [text, expected] of [
    ["5\\,mg", ["5 mg"]], ["5\\;mg", ["5 mg"]], ["5\\:mg", ["5 mg"]], ["5\\ mg", ["5 mg"]], ["5\\!mg", ["5 mg"]], ["90\\%", ["90 %"]], ["5\\quad mg", ["5 mg"]], ["5\\qquad mg", ["5 mg"]],
    ["5 \\mu g", ["5 mcg"]], ["5 \\upmu g", ["5 mcg"]], ["5 \\micro g", ["5 mcg"]], ["10\\pm2 mg", ["10", "2 mg"]], ["10\\mp2 mg", ["10", "2 mg"]], ["3\\times5 mg", ["3", "5 mg"]], ["3\\cdot5 mg", ["3", "5 mg"]],
    ["\\le 5 mg", ["≤5 mg"]], ["\\leq 5 mg", ["≤5 mg"]], ["\\leqslant 5 mg", ["≤5 mg"]], ["\\ge 5 mg", ["≥5 mg"]], ["\\geq 5 mg", ["≥5 mg"]], ["\\geqslant 5 mg", ["≥5 mg"]], ["\\lt 5 mg", ["<5 mg"]], ["\\gt 5 mg", [">5 mg"]],
    ["37 \\degree C", ["37 °C"]], ["37^\\circ C", ["37 °C"]], ["37^{\\circ}C", ["37 °C"]], ["37 ^{ \\circ }C", ["37 °C"]], ["$5 mg/m^2$", ["5 mg/m2"]], ["$5 mg/m^{2}$", ["5 mg/m2"]], ["$5 mg/m^{ 2 }$", ["5 mg/m2"]], ["5 \\text{mg}", ["5 mg"]], ["5 \\mathrm{ mg }", ["5 mg"]], ["\\left(5 mg\\right)", ["5 mg"]],
    ["5 mg\\right", ["5 mg"]],
  ]) assert.deepEqual(numbers(text), expected, text);
});

test("thousands parted by a space are one number, and two numbers side by side stay two", () => {
  for (const [text, expected] of [
    ["10 000 mg", ["10000 mg"]], ["150 000 mg", ["150000 mg"]], ["1 000 mg", ["1000 mg"]], ["1 500 000 mg", ["1500000 mg"]], ["12 345 678 mg", ["12345678 mg"]], ["1\u00a0500 mg", ["1500 mg"]], ["1\u2009500 mg", ["1500 mg"]], ["1\u202f500\u202f000 mg", ["1500000 mg"]], ["12\u00a0500 mg", ["12500 mg"]],
    ["día 1 500 mg", ["1", "500 mg"]], ["2 1 000 mg", ["2", "1", "0 mg"]], ["1 000 000", ["1000000"]], ["10 0005", ["10", "5"]], ["10 000.5 mg", ["10", "0.5 mg"]], ["B10 000 mg", ["0 mg"]],
  ]) assert.deepEqual(numbers(text), expected, text);
});

test("a price span and a percent in words carry their unit to both ends", () => {
  for (const [text, expected] of [
    ["45 € a 70 €/mes", ["45-70 €/mo"]], ["45 € to 70 €/month", ["45-70 €/mo"]], ["45€-70€/mes", ["45-70 €/mo"]], ["45 € – 70 €/mes", ["45-70 €/mo"]], ["45 € — 70 €/mes", ["45-70 €/mo"]], ["45  €  a  70  €/mes", ["45-70 €/mo"]], ["45 $ to 1,070.50 $/month", ["45-1070.5 $/mo"]], ["45 £ to 70 £/month", ["45-70 £/mo"]],
    ["5 por ciento", ["5 %"]], ["5 per cent", ["5 %"]], ["5 percent", ["5 %"]], ["5 por  ciento", ["5 %"]], ["7 primeros días", ["7 d"]], ["7 próximas horas", ["7 h"]], ["3 últimos meses", ["3 mo"]],
  ]) assert.deepEqual(numbers(text), expected, text);
});

test("over before a time is a length after a dose, a route or a giving verb, and a limit elsewhere", () => {
  for (const lead of ["infuse", "inject", "administer", "give", "given", "giving", "taper", "titrate", "deliver", "push", "run", "wean", "reduce", "infuse the whole bag slowly", "40 mg", "1.5 mg/kg", "40 mg IV", "40 mg IM", "40 mg SC", "40 mg IO", "IV", "IM", "SC", "IO", "bolus", "infusion"]) for (const gap of [" ", "  "]) assert.equal(numbers(`${lead}${gap}over${gap}30 min`).at(-1), "30 min", lead);
  for (const lead of ["QRS", "pain", "give if pain", "give when apnoea", "give unless apnoea", "give while apnoea", "forgive", "give one two three four five"]) assert.equal(numbers(`${lead} over 30 min`).at(-1), ">30 min", lead);
  // A pace or a route alone may be either, so the token says both readings hold.
  for (const lead of ["intravenously", "intramuscularly", "subcutaneously", "slowly", "rapidly", "evenly", "gradually", "continuously"]) for (const gap of [" ", "  "]) assert.equal(extractNumbers(`${lead}${gap}over${gap}30 min`)[0].also, null, lead);
  assert.equal(extractNumbers("pain over 30 min")[0].also, undefined);
});
