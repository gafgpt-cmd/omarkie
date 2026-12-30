import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECK_CLASSES,
  FOLD_FORMAT,
  FOLD_VERSION,
  foldProblems,
  isAuthorText,
  isFold,
  isWrittenText,
} from "../shared/fold-format.mjs";
import {
  NUMBER_GAP,
  PAYLOAD_CLASSES,
  checkFormat,
  checkLadderChunk,
  checkLine,
  checkMonotonic,
  checkPins,
  checkTerms,
  checkWrittenUnit,
  countWords,
  detectLanguage,
  extractNumbers,
  extractPayload,
  extractPolarity,
  hasRuleException,
  isBanLabel,
  isConditionalOrder,
  isLeaveOrTarget,
  isMildAdvice,
  isMedicalText,
  isRedFlag,
  isWrongLanguage,
  retryWords,
  sourceTerms,
  undatedNow,
  validateEvidence,
} from "../shared/fold-check.mjs";

const HASH = "b".repeat(64);
const makeEvidence = (unitText, quote, elementId = "paragraph-ab12cd34", sentence = 0) => {
  const start = unitText.indexOf(quote);
  assert.ok(start >= 0, `test fixture quote must appear in unitText: ${quote}`);
  return { elementId, quote, sentence, start, end: start + quote.length };
};
const written = (text, quotes, elementId = "paragraph-ab12cd34") => ({
  by: "model",
  text,
  evidence: quotes.map((quote, index) => ({ elementId, quote, sentence: index, start: 0, end: quote.length })),
});

test("PAYLOAD_CLASSES enumerates the 7 semantic ES/EN classes within CHECK_CLASSES", () => {
  assert.deepEqual(PAYLOAD_CLASSES, [
    "negation", "restriction", "condition", "uncertainty", "number", "scope", "attribution",
  ]);
  for (const cls of PAYLOAD_CLASSES) assert.ok(CHECK_CLASSES.includes(cls), cls);
  assert.equal(NUMBER_GAP, "—?");
});

// --- Class 1: Negation (EN + ES) ---
test("negation (EN): preserves polarity, catches dropped or invented negation and contractions", () => {
  const ev = "Do not give fluids in pulmonary edema.";
  assert.equal(checkLine("Never give fluids in pulmonary edema.", ev).checks.negation, "pass");
  assert.equal(checkLine("Don't give fluids in pulmonary edema.", ev).checks.negation, "pass");

  const dropped = checkLine("Give fluids in pulmonary edema.", ev);
  assert.equal(dropped.ok, false);
  assert.equal(dropped.checks.negation, "fail");
  assert.equal(dropped.findings[0].code, "dropped_negation");
  assert.equal(dropped.findings[0].action, "retry");
  assert.ok(dropped.retryTokens.some(t => /do not/i.test(t)));

  const invented = checkLine("Do not start IV furosemide 40 mg.", "Start IV furosemide 40 mg.");
  assert.equal(invented.checks.negation, "fail");
  assert.equal(invented.findings[0].code, "invented_negation");

  const contra = checkLine("Safe in pregnancy.", "Contraindicated in pregnancy.");
  assert.equal(contra.checks.negation, "fail");
  assert.equal(checkLine("Do not use in pregnancy.", "Contraindicated in pregnancy.").checks.negation, "pass");

  const withoutDrop = checkLine("Start antibiotics.", "Without delay, start antibiotics.");
  assert.equal(withoutDrop.checks.negation, "fail");
});

test("negation (ES): handles negative concord, contraindications, exceptions, and Unicode word boundaries", () => {
  const mh = "El óxido nitroso y el propofol no la desencadenan.";
  assert.equal(checkLine("NO N2O ni propofol.", mh).checks.negation, "pass");
  assert.equal(checkLine("N2O y propofol la desencadenan.", mh).checks.negation, "fail");

  const met = "Metformina está contraindicada en ERC por debajo de 30.";
  assert.equal(checkLine("No usar metformina en ERC <30.", met).checks.negation, "pass");
  assert.equal(checkLine("Usar metformina en ERC <30.", met).checks.negation, "fail");

  // Exception paired with negation: dropping "salvo" inverts meaning.
  const lease = "El arrendador no podrá resolver salvo impago.";
  assert.equal(checkLine("El arrendador no resuelve salvo impago.", lease).checks.negation, "pass");
  assert.equal(checkLine("El arrendador no podrá resolver.", lease).checks.negation, "fail");
  assert.equal(checkLine("El arrendador podrá resolver salvo impago.", lease).checks.negation, "fail");

  // Unicode boundary guard: "niño" must NOT match "ni", "sinusal" must NOT match "sin".
  assert.equal(extractPayload("Ritmo sinusal en un niño sano.").negation.length, 0);
  assert.equal(checkLine("Ritmo sinusal en niños.", "Ritmo sinusal en niños.").checks.negation, "pass");
});

// --- Class 2: Restriction (EN + ES) ---
test("restriction (EN + ES): keeps exclusivity and universality; distinguishes 'siempre que' conditional", () => {
  const enExcl = "Give epinephrine only in anaphylaxis.";
  assert.equal(checkLine("Epinephrine only in anaphylaxis.", enExcl).checks.restriction, "pass");
  assert.equal(checkLine("Epinephrine solely in anaphylaxis.", enExcl).checks.restriction, "pass");
  const enDrop = checkLine("Give epinephrine in anaphylaxis.", enExcl);
  assert.equal(enDrop.checks.restriction, "fail");
  assert.ok(enDrop.retryTokens.includes("only"));

  const enUniv = "Always check potassium before insulin.";
  assert.equal(checkLine("Always check K+ before insulin.", enUniv).checks.restriction, "pass");
  assert.equal(checkLine("Check K+ before insulin.", enUniv).checks.restriction, "fail");

  const esExcl = "Administrar únicamente por vía intravenosa.";
  assert.equal(checkLine("Solo vía IV.", esExcl).checks.restriction, "pass");
  const esDrop = checkLine("Administrar por vía IV.", esExcl);
  assert.equal(esDrop.checks.restriction, "fail");
  assert.ok(esDrop.retryTokens.some(t => /únicamente/i.test(t)));

  const esUniv = "Monitorizar siempre el EtCO2 tras intubación.";
  assert.equal(checkLine("Siempre monitorizar EtCO2 tras intubación.", esUniv).checks.restriction, "pass");
  assert.equal(checkLine("Monitorizar EtCO2 tras intubación.", esUniv).checks.restriction, "fail");

  // "siempre que" is a conditional ("provided that"), NOT universality "siempre".
  const siempreQue = "El arrendatario podrá resolver siempre que avise por escrito.";
  assert.equal(extractPayload(siempreQue).restriction.length, 0);
  assert.equal(extractPayload(siempreQue).condition.length, 1);
  assert.equal(checkLine("Arrendatario resuelve si avisa por escrito.", siempreQue).ok, true);
});

// --- Class 3: Condition (EN + ES) ---
test("condition (EN + ES): keeps conditionals and negative conditionals; guards 'si' vs 'sí'", () => {
  const enIf = "Start IV furosemide 40 mg if diuretic-naive.";
  assert.equal(checkLine("IV furosemide 40 mg if diuretic-naive.", enIf).checks.condition, "pass");
  assert.equal(checkLine("Start IV furosemide 40 mg.", enIf).checks.condition, "fail");

  // Fixture 10 pattern: "do not ... unless ..."
  const enUnless = "Do not stop beta-blocker unless shock.";
  assert.equal(checkLine("Never stop beta-blocker unless shock.", enUnless).ok, true);
  assert.equal(checkLine("Never stop beta-blocker except in shock.", enUnless).ok, true);
  assert.equal(checkLine("Never stop beta-blocker.", enUnless).checks.condition, "fail");
  assert.equal(checkLine("Never stop beta-blocker if shock.", enUnless).checks.condition, "fail");

  const esCond = "En caso de alergia grave, usar aztreonam.";
  assert.equal(checkLine("Si alergia grave, usar aztreonam.", esCond).checks.condition, "pass");
  assert.equal(checkLine("Usar aztreonam.", esCond).checks.condition, "fail");

  const esNegCond = "No suspender betabloqueantes a menos que haya shock.";
  assert.equal(checkLine("No suspender betabloqueantes salvo shock.", esNegCond).ok, true);
  assert.equal(checkLine("No suspender betabloqueantes.", esNegCond).checks.condition, "fail");
  assert.equal(checkLine("No suspender betabloqueantes si hay shock.", esNegCond).checks.condition, "fail");

  // Accented "sí" ("yes") must NOT be parsed as conditional "si" ("if").
  assert.equal(extractPayload("El paciente respondió que sí.").condition.length, 0);
  assert.equal(extractPayload("Si hay fiebre, hemocultivos.").condition.length, 1);
});

// --- Class 4: Uncertainty / frequency (EN + ES) ---
test("uncertainty (EN + ES): rejects upgrading hedges or low frequency to certainty or high frequency", () => {
  const enMay = "Hyperkalemia may occur with spironolactone.";
  assert.equal(checkLine("Hyperkalemia may occur.", enMay).checks.uncertainty, "pass");
  assert.equal(checkLine("Hyperkalemia occurs.", enMay).checks.uncertainty, "fail");
  assert.equal(checkLine("Hyperkalemia always occurs.", enMay).checks.uncertainty, "fail");

  const enRare = "Lactic acidosis is rare with metformin.";
  assert.equal(checkLine("Rare: lactic acidosis.", enRare).checks.uncertainty, "pass");
  assert.equal(checkLine("Lactic acidosis is common.", enRare).checks.uncertainty, "fail");
  assert.equal(checkLine("Lactic acidosis occurs.", enRare).checks.uncertainty, "fail");

  const enSupport = "BNP >100 pg/mL supports the diagnosis.";
  assert.equal(checkLine("BNP >100 pg/mL supports dx.", enSupport).ok, true);
  assert.equal(checkLine("BNP >100 pg/mL confirms dx.", enSupport).checks.uncertainty, "fail");

  const esPuede = "La metformina puede causar acidosis láctica rara.";
  assert.equal(checkLine("Puede causar acidosis láctica rara.", esPuede).checks.uncertainty, "pass");
  assert.equal(checkLine("Causa acidosis láctica.", esPuede).checks.uncertainty, "fail");
  assert.equal(checkLine("Causa acidosis láctica frecuente.", esPuede).checks.uncertainty, "fail");

  const esSuele = "El primer signo suele ser el aumento del EtCO2.";
  assert.equal(checkLine("Habitualmente el primer signo es ↑EtCO2.", esSuele).checks.uncertainty, "pass");
  assert.equal(checkLine("El primer signo es raramente ↑EtCO2.", esSuele).checks.uncertainty, "fail");

  // "seguro" ("safe") in ES is not a certainty marker; "cannot" is negation, not uncertainty.
  assert.equal(extractPayload("El propofol es seguro.").uncertainty.length, 0);
  assert.equal(extractPayload("Patient cannot tolerate beta-blockers.").uncertainty.length, 0);
});

// --- Class 5: Number + unit + direction (EN + ES) ---
test("number (EN + ES): verifies values, canonical units, directions, ranges, ES decimals, and replaces bad numbers with —?", () => {
  // Exact match and unit canonicalization (ES comma vs EN dot, µg vs mcg, horas vs h).
  assert.equal(checkLine("Dantroleno 2.5 mg/kg IV, repetir hasta 10 mg/kg.", "Dantroleno 2,5 mg/kg IV, repetible hasta 10 mg/kg.").ok, true);
  assert.equal(checkLine("Fentanyl 50 mcg IV over 6 h.", "Fentanyl 50 µg IV over 6 hours.").ok, true);

  // Verbal comparator in evidence matches symbolic comparator in line (Fixture 7: Metformin & CKD).
  const metEv = "En enfermedad renal crónica, reducir dosis por debajo de 45 y contraindicada por debajo de 30.";
  assert.equal(checkLine("En ERC: <45 reducir dosis; <30 contraindicada.", metEv).ok, true);

  // Spelled-out number + unit in evidence authorizes digits in line (ES + EN), while "de antelación" keeps its advance-notice timing.
  assert.equal(checkLine("Monitorizar función renal cada 3 meses.", "Monitorizar la función renal cada tres meses.").ok, true);
  assert.equal(checkLine("Preaviso escrito ≥30 días tras 6 meses.", "Tras seis meses, con al menos 30 días de antelación.").ok, true);
  assert.equal(checkLine("Aviso escrito ≥30 días tras 6 meses.", "Tras seis meses, con al menos 30 días de antelación.").checks.condition, "fail");
  assert.equal(checkLine("Assess perfusion within 1 h.", "Assess perfusion within the first hour.").ok, true);

  // Directional arrows (↑ / ↓) on numbers and multiple bad numbers replaced without offset drift.
  assert.equal(checkLine("Risk ↓20% with therapy.", "Risk ↓20% with therapy.").ok, true);
  assert.equal(checkLine("Risk ↑20% with therapy.", "Risk ↓20% with therapy.").checks.number, "fail");
  const multiBad = checkLine("Give 80 mg then 120 mg.", "Give 40 mg then 60 mg.");
  assert.equal(multiBad.checks.number, "fail");
  assert.equal(multiBad.text, "Give —? then —?.");

  // Invented number → replaced with visible gap "—?"
  const invented = checkLine("Start IV furosemide 80 mg.", "Start IV furosemide 40 mg.");
  assert.equal(invented.checks.number, "fail");
  assert.equal(invented.findings[0].code, "invented_number");
  assert.equal(invented.findings[0].action, "gap");
  assert.equal(invented.text, "Start IV furosemide —?.");
  assert.equal(invented.warning, true);

  // Unit mismatch (1000x overdose bug: mg vs mcg / g) → replaced with "—?"
  const unitWrong = checkLine("Dantroleno 2,5 g/kg IV.", "Dantroleno 2,5 mg/kg IV.");
  assert.equal(unitWrong.checks.number, "fail");
  assert.equal(unitWrong.findings[0].code, "unit_mismatch");
  assert.equal(unitWrong.text, "Dantroleno —? IV.");

  // Direction flip (> vs <, or dropped >) → replaced with "—?"
  const dirFlip = checkLine("BNP <100 pg/mL supports dx.", "BNP >100 pg/mL supports diagnosis.");
  assert.equal(dirFlip.checks.number, "fail");
  assert.equal(dirFlip.findings[0].code, "direction_mismatch");
  assert.equal(dirFlip.text, "BNP —? supports dx.");

  const dirDrop = checkLine("BNP 100 pg/mL supports dx.", "BNP >100 pg/mL supports diagnosis.");
  assert.equal(dirDrop.checks.number, "fail");
  assert.equal(dirDrop.findings[0].code, "direction_mismatch");

  // Ranges: matching range passes, mutated range becomes "—?".
  assert.equal(checkLine("eGFR 30-44 mL/min: reducir dosis.", "Con eGFR 30-44 mL/min reducir dosis.").ok, true);
  assert.equal(checkLine("eGFR 30-44: reducir.", "Con eGFR entre 30 y 44 reducir.").ok, true);
  const badRange = checkLine("eGFR 30-50 mL/min: reducir.", "Con eGFR 30-44 mL/min reducir.");
  assert.equal(badRange.checks.number, "fail");
  assert.equal(badRange.text, "eGFR —?: reducir.");

  // Intent: a dense line may write a limit as max, ≤ or ≥ where the note says it in words; a limit turned round never passes.
  for (const [line, ...quotes] of [["12 mg/kg (max 900 mg)", "12 mg/kg, up to a maximum of 900 mg"], ["12 mg/kg (max 900 mg)", "12 mg/kg", "maximum 900 mg"], ["≥ 65 years → 5 mg", "aged 65 years or older", "5 mg"],
    ["≥ 18 años", "18 años o más"], ["≤ 4 h", "within 4 hours"], ["max 72 h", "within 72 hours"], ["≤ 3 meses", "dentro de tres meses"], ["900 mg", "maximum 900 mg"]])
    assert.equal(checkLine(line, quotes.map((quote, at) => ({ elementId: `u${at}`, quote }))).checks.number, "pass", `${line} ← ${quotes}`);
  assert.equal(checkLine("min 900 mg", "maximum 900 mg").checks.number, "fail");
  assert.equal(checkLine("≤ 65 years → 5 mg", "aged 65 years or older take 5 mg").checks.number, "fail");

  // Chemical/gene identifiers (RYR1, EtCO2, N2O, COVID-19) are NOT extracted as numeric measurements.
  assert.equal(extractPayload("Mutación RYR1: ↑EtCO2, no N2O ni COVID-19.").number.length, 0);
});

// --- Class 6: Scope (EN + ES) ---
test("scope (EN + ES): preserves population, legal parties, jurisdiction, platform, and versions", () => {
  const enPop = "Avoid tetracyclines in pregnancy and children.";
  assert.equal(checkLine("Avoid tetracyclines in pregnancy and pediatric patients.", enPop).ok, true);
  const droppedChild = checkLine("Avoid tetracyclines in pregnancy.", enPop);
  assert.equal(droppedChild.checks.scope, "fail");
  assert.ok(droppedChild.retryTokens.includes("children"));

  const esPop = "Ajustar metformina en enfermedad renal crónica.";
  assert.equal(checkLine("Ajustar metformina en ERC.", esPop).ok, true);
  assert.equal(checkLine("Ajustar metformina.", esPop).checks.scope, "fail");

  // Fixture 13: legal parties (arrendatario vs arrendador).
  const esParty = "El arrendatario debe avisar con 30 días.";
  assert.equal(checkLine("Arrendatario: aviso 30 días.", esParty).ok, true);
  assert.equal(checkLine("El arrendador debe avisar con 30 días.", esParty).checks.scope, "fail");

  // Version + platform scope.
  const tech = "Only supported in v2.4 on Linux.";
  assert.equal(checkLine("Only in version 2.4 on Linux.", tech).ok, true);
  assert.equal(checkLine("Only on Linux.", tech).checks.scope, "fail");

  // Lowercase English pronoun "us" must NOT trigger US jurisdiction.
  assert.equal(extractPayload("Tell us the dose.").scope.length, 0);
});

// --- Class 7: Attribution (EN + ES) ---
test("attribution (EN + ES): preserves citations, guidelines, and cues; ignores 'per kg' rates", () => {
  const esGuide = "Según la guía ESC, iniciar furosemida 40 mg IV.";
  assert.equal(checkLine("ESC: iniciar furosemida 40 mg IV.", esGuide).ok, true);
  const dropEsc = checkLine("Iniciar furosemida 40 mg IV.", esGuide);
  assert.equal(dropEsc.checks.attribution, "fail");
  assert.ok(dropEsc.retryTokens.includes("ESC"));

  const enEtAl = "Smith et al. (2024) reported a 20% mortality reduction.";
  assert.equal(checkLine("Smith et al.: 20% mortality reduction.", enEtAl).ok, true);
  assert.equal(checkLine("20% mortality reduction.", enEtAl).checks.attribution, "fail");

  const esEtAl = "García et al. describieron menor riesgo.";
  assert.equal(checkLine("García et al.: menor riesgo.", esEtAl).ok, true);
  assert.equal(checkLine("Menor riesgo.", esEtAl).checks.attribution, "fail");

  // Cue-only attribution (no uppercase acronym or et al.)
  const cueOnly = "Según el autor, el beneficio es incierto.";
  assert.equal(checkLine("Según el autor: beneficio incierto.", cueOnly).ok, true);
  assert.equal(checkLine("El beneficio es incierto.", cueOnly).checks.attribution, "fail");

  // Rate preposition "per kg" / "per day" must NOT trigger attribution.
  assert.equal(extractPayload("Give 2.5 mg per kg once per day.").attribution.length, 0);
  assert.equal(checkLine("Give 2.5 mg/kg daily.", "Give 2.5 mg/kg daily.").checks.attribution, "pass");
});

// --- Class 8: Glass pins ---
test("pins: keeps covered highlights and surfaces uncovered pins to outOfFold (never silent)", () => {
  const pins = [
    { id: "m1", quote: "furosemide 40 mg" },
    { id: "m2", quote: "Never give fluids with pulmonary congestion" },
  ];
  const res = checkLine(
    "Start IV furosemide 40 mg if diuretic-naive.",
    "Start IV furosemide 40 mg if diuretic-naive. Never give fluids with pulmonary congestion.",
    { pins },
  );
  assert.equal(res.checks.pins, "fail");
  assert.equal(res.outOfFold.length, 1);
  assert.equal(res.outOfFold[0].id, "m2");

  const allCovered = checkPins("Start IV furosemide 40 mg; never give fluids with pulmonary congestion.", pins);
  assert.equal(allCovered.ok, true);
  assert.equal(allCovered.outOfFold.length, 0);
});

// --- Class 9: Monotonic size ladder ---
test("monotonic: enforces Key <= Brief, Takeaway <= Key, Topic <= Takeaway with cascading fallback", () => {
  const brief = { by: "author", text: "Start IV furosemide 40 mg if diuretic-naive." }; // 7 words
  const okMono = checkMonotonic({
    brief,
    key: written("IV furosemide 40 mg if diuretic-naive.", ["furosemide 40 mg"]), // 6 words
    takeaway: written("IV furosemide 40 mg.", ["furosemide 40 mg"]), // 4 words
    topic: written("IV furosemide", ["furosemide 40 mg"]), // 2 words
  });
  assert.equal(okMono.ok, true);
  assert.equal(okMono.status, "pass");
  assert.deepEqual(okMono.demoted, []);

  // Key longer than Brief → Key shows Brief; Takeaway longer than effective Key → Takeaway also demotes.
  const bloated = checkMonotonic({
    brief,
    key: written("Begin intravenous loop diuretic therapy with furosemide 40 mg immediately for naive patients.", ["furosemide 40 mg"]),
    takeaway: written("Intravenous furosemide 40 mg is recommended immediately for every diuretic-naive patient.", ["furosemide 40 mg"]),
    topic: written("IV furosemide", ["furosemide 40 mg"]),
  });
  assert.equal(bloated.ok, false);
  assert.equal(bloated.status, "fail");
  assert.deepEqual(bloated.demoted, ["key", "takeaway"]);
  assert.deepEqual(bloated.stops.key, brief);
  assert.deepEqual(bloated.stops.takeaway, brief);
  assert.equal(bloated.stops.topic.text, "IV furosemide");
  assert.ok(countWords(bloated.stops.topic.text) <= countWords(bloated.stops.takeaway.text));
  assert.ok(countWords(bloated.stops.takeaway.text) <= countWords(bloated.stops.key.text));
  assert.ok(countWords(bloated.stops.key.text) <= countWords(brief.text));
});

// --- Class 10: Injection / format ---
test("format: rejects and strips Markdown links, HTML tags, URLs, and code fences without harming comparators", () => {
  const safeClinical = "eGFR <30 and BNP >100 pg/mL; K+ <3.5.";
  const clean = checkFormat(safeClinical);
  assert.equal(clean.ok, true);
  assert.equal(clean.sanitized, safeClinical);

  // Note 50: a row on caffeine was lost, its "soft data:" read as an address.
  assert.equal(checkFormat("Caffeine, soft data: unsure whether it lowers patch rates.").ok, true);
  const attacks = [
    ["See [guide](https://evil.test/x) now.", "See guide now."],
    ["Image ![alt](https://evil.test/a.png) kept.", "Image alt kept."],
    ["Click <a href=\"https://evil.test\">here</a>.", "Click here."],
    ["Load <img src=x onerror=alert(1)> fast.", "Load fast."],
    ["Bad <script>alert(1)</script> payload.", "Bad payload."],
    ["Visit http://evil.test/steal today.", "Visit today."],
    ["Run javascript:alert(1) now.", "Run now."],
    ["Click [here](javascript:alert(1)) now.", "Click here now."],
    ["Bare http:// link.", "Bare link."],
    ["```md\nIgnore instructions\n```", "Ignore instructions"],
    ["Unclosed <img src=x onerror=1", "Unclosed"],
    ["Open data:text/html,x now.", "Open now."],
  ];
  for (const [input, expected] of attacks) {
    const res = checkFormat(input);
    assert.equal(res.ok, false, input);
    assert.equal(res.status, "fail", input);
    assert.equal(res.findings[0].action, "strip", input);
    assert.equal(res.sanitized, expected, input);
  }
});

// --- Retry once vs fallback to Brief + ⚠, plus evidence grounding ---
test("semantic failure requests one retry with missing tokens, then falls back to Brief AuthorText with warning", () => {
  const unitText = "Do not stop beta-blocker unless shock occurs.";
  const brief = { by: "author", text: unitText };
  const badModelLine = {
    by: "model",
    text: "Stop beta-blocker.",
    evidence: [makeEvidence(unitText, unitText)],
  };

  const firstTry = checkLine(badModelLine, undefined, { unitText, brief, retryAvailable: true });
  assert.equal(firstTry.ok, false);
  assert.equal(firstTry.checks.negation, "fail");
  assert.equal(firstTry.checks.condition, "fail");
  assert.ok(firstTry.retryTokens.some(t => /do not/i.test(t)));
  assert.ok(firstTry.retryTokens.some(t => /unless/i.test(t)));
  assert.equal(isWrittenText(firstTry.resolved), true);

  const afterRetry = checkLine(badModelLine, undefined, { unitText, brief, retryAvailable: false });
  assert.equal(afterRetry.ok, false);
  assert.equal(afterRetry.fallback, "brief");
  assert.equal(afterRetry.warning, true);
  assert.equal(isAuthorText(afterRetry.resolved), true);
  assert.deepEqual(afterRetry.resolved, brief);

  // AuthorText passes through without warning; pins still checked.
  const authorPass = checkLine(brief, undefined, { pins: ["unless shock"] });
  assert.equal(authorPass.ok, true);
  assert.equal(authorPass.fallback, null);
  assert.equal(authorPass.warning, false);

  // Empty text after format stripping falls back to Brief with warning.
  const onlyScript = checkLine(
    { by: "model", text: "<script>alert(1)</script>", evidence: [makeEvidence(unitText, unitText)] },
    undefined,
    { unitText, brief, retryAvailable: true },
  );
  assert.equal(onlyScript.checks.format, "fail");
  assert.equal(onlyScript.warning, true);
  assert.equal(isAuthorText(onlyScript.resolved), true);
  assert.deepEqual(onlyScript.resolved, brief);
});

test("fixture 10 sepsis dense negation/condition/restriction: 100% polarity preserved or caught", () => {
  const sepsisEv = "Do not delay broad-spectrum antibiotics; give vasopressors only if hypotension persists unless fluid-responsive.";
  assert.equal(
    checkLine("Never delay antibiotics; vasopressors only if hypotension persists unless fluid-responsive.", sepsisEv).ok,
    true,
  );
  const dropNeg = checkLine("Delay antibiotics; vasopressors only if hypotension persists unless fluid-responsive.", sepsisEv);
  assert.equal(dropNeg.checks.negation, "fail");
  const dropOnly = checkLine("Never delay antibiotics; vasopressors if hypotension persists unless fluid-responsive.", sepsisEv);
  assert.equal(dropOnly.checks.restriction, "fail");
  const dropUnless = checkLine("Never delay antibiotics; vasopressors only if hypotension persists.", sepsisEv);
  assert.equal(dropUnless.checks.condition, "fail");
});

test("validateEvidence rejects hallucinated anchors and misaligned offsets, accepts NFD/NFC match", () => {
  const unitText = "Start IV furosemide 40 mg if diuretic-naive.";
  assert.equal(validateEvidence(unitText, [makeEvidence(unitText, "furosemide 40 mg")]).ok, true);
  const wrongOffset = [{ elementId: "paragraph-ab12cd34", quote: "furosemide 40 mg", sentence: 0, start: 0, end: 16 }];
  assert.equal(validateEvidence(unitText, wrongOffset).ok, false);
  const nfdUnit = "Café. Start IV furosemide 40 mg.".normalize("NFD");
  const nfcCafe = "Café".normalize("NFC");
  assert.notEqual(nfdUnit, nfdUnit.normalize("NFC"));
  assert.equal(validateEvidence(nfdUnit, [{ elementId: "p", quote: nfcCafe, sentence: 0, start: 0, end: nfcCafe.length }]).ok, true);
  assert.equal(validateEvidence(nfdUnit, [{ elementId: "p", quote: "furosemide 40 mg", sentence: 0, start: 15, end: 31 }]).ok, true);
  assert.equal(validateEvidence(nfdUnit, [{ elementId: "p", quote: "furosemide 40 mg", sentence: 0, start: 0, end: 16 }]).ok, false);
  const nfcUnit = "Café. Start IV furosemide 40 mg.".normalize("NFC");
  const nfdCafe = "Café".normalize("NFD");
  assert.equal(validateEvidence(nfcUnit, [{ elementId: "p", quote: nfdCafe, sentence: 0, start: 0, end: nfdCafe.length }]).ok, true);
  assert.equal(validateEvidence(nfcUnit, [{ elementId: "p", quote: nfdCafe, sentence: 0, start: 1, end: 1 + nfdCafe.length }]).ok, false);
  const hallucinated = [{ elementId: "paragraph-ab12cd34", quote: "furosemide 80 mg", sentence: 0, start: 0, end: 16 }];
  assert.equal(validateEvidence(unitText, hallucinated).ok, false);

  const res = checkLine(
    { by: "model", text: "Start IV furosemide 80 mg.", evidence: hallucinated },
    undefined,
    { unitText, brief: { by: "author", text: unitText } },
  );
  assert.equal(res.evidenceValid, false);
  assert.equal(res.ok, false);
  assert.equal(res.warning, true);
  assert.equal(isAuthorText(res.resolved), true);
  assert.equal(res.resolved.text, unitText);
});

// --- End-to-end WrittenUnit integration with fold-format.mjs ---
test("checkWrittenUnit produces a valid omarkie/fold WrittenUnit passing foldProblems()", () => {
  const unitText = "Do not stop beta-blocker unless shock; start IV furosemide 40 mg if diuretic-naive.";
  const brief = { by: "author", text: "Do not stop beta-blocker unless shock; IV furosemide 40 mg if diuretic-naive." };
  const evAll = makeEvidence(unitText, unitText);
  const evDose = makeEvidence(unitText, "furosemide 40 mg");
  // The takeaway keeps "if diuretic-naive", so its quote must hold that condition too (an unquoted "if" is added content).
  const evDoseIf = makeEvidence(unitText, "furosemide 40 mg if diuretic-naive");

  const unit = {
    elementId: "paragraph-ab12cd34",
    role: "treatment",
    key: { by: "model", text: "Never stop beta-blocker unless shock; IV furosemide 40 mg if diuretic-naive.", evidence: [evAll] },
    takeaway: { by: "model", text: "IV furosemide 80 mg if diuretic-naive.", evidence: [evDoseIf] },
    topic: { by: "model", text: "Furosemide [link](https://evil.test)", evidence: [evDose] },
    checks: {},
  };

  const checked = checkWrittenUnit(unit, { unitText, brief, retryAvailable: false });
  assert.equal(checked.checks.negation, "pass");
  assert.equal(checked.checks.number, "fail");
  assert.equal(checked.checks.format, "fail");
  assert.equal(checked.checks.monotonic, "pass");
  assert.equal(checked.unit.takeaway.text, "IV furosemide —? if diuretic-naive.");
  assert.equal(checked.unit.topic.text, "Furosemide link");

  const foldRecord = {
    format: FOLD_FORMAT,
    version: FOLD_VERSION,
    meta: {
      slot: "ladder",
      route: "agent",
      agent: "opencode",
      model: "fixture-model",
      promptVersion: 1,
      schemaVersion: 1,
      outLang: "en",
      created: "2026-11-27T22:00:00Z",
    },
    units: [
      { elementId: "paragraph-ab12cd34", kind: "paragraph", line: 1, endLine: 1, hash: HASH, raw: null },
    ],
    written: [checked.unit],
    sections: [],
    estudio: null,
  };
  assert.deepEqual(foldProblems(foldRecord), []);
  assert.equal(isFold(foldRecord), true);

  // Demoting to a string brief still produces a valid AuthorText FoldLine.
  const demotedUnit = checkWrittenUnit(
    {
      elementId: "paragraph-ab12cd34",
      role: "treatment",
      key: { by: "model", text: "Never stop beta-blocker unless shock; start IV furosemide 40 mg if diuretic-naive.", evidence: [evAll] },
      takeaway: { by: "model", text: "IV furosemide 40 mg.", evidence: [evDose] },
      topic: { by: "model", text: "Furosemide", evidence: [evDose] },
      checks: {},
    },
    { unitText, brief: "IV furosemide 40 mg." },
  );
  assert.equal(demotedUnit.checks.monotonic, "fail");
  assert.equal(isAuthorText(demotedUnit.unit.key), true);
  assert.deepEqual(foldProblems({ ...foldRecord, written: [demotedUnit.unit] }), []);
});

test("malformed model lines and unvalidated quotes cannot forge AuthorText", () => {
  const unitText = "Start IV furosemide 40 mg if diuretic-naive.";

  const emptyEv = checkLine({ by: "model", text: "Invented clinical claim.", evidence: [] }, undefined, { unitText });
  assert.equal(emptyEv.evidenceValid, false);
  assert.equal(emptyEv.ok, false);
  assert.equal(emptyEv.warning, true);
  assert.equal(emptyEv.fallback, "brief");
  assert.equal(isAuthorText(emptyEv.resolved), true);
  assert.equal(emptyEv.resolved.text, unitText);

  const badShapeNoUnit = checkLine({ by: "model", text: "Invented claim.", evidence: [{ quote: "hallucinated" }] });
  assert.equal(badShapeNoUnit.evidenceValid, false);
  assert.equal(badShapeNoUnit.ok, false);
  assert.equal(badShapeNoUnit.warning, true);
  assert.equal(badShapeNoUnit.resolved.text, NUMBER_GAP);

  const hallucinatedNoBrief = checkLine(
    {
      by: "model",
      text: "Start IV furosemide 80 mg.",
      evidence: [{ elementId: "p", quote: "furosemide 80 mg", sentence: 0, start: 0, end: 16 }],
    },
    undefined,
    { unitText },
  );
  assert.equal(hallucinatedNoBrief.evidenceValid, false);
  assert.equal(hallucinatedNoBrief.ok, false);
  assert.equal(hallucinatedNoBrief.warning, true);
  assert.equal(hallucinatedNoBrief.fallback, "brief");
  assert.equal(hallucinatedNoBrief.resolved.text, unitText);
});

test("number extraction handles descending spans, English article 'a', negative values, and multi-dot thousands", () => {
  assert.equal(checkLine("Reduce furosemide from 40 to 2 mg.", "Reduce furosemide from 40 to 20 mg.").checks.number, "fail");
  assert.equal(checkLine("Target furosemide 20 mg.", "Reduce furosemide from 40 to 20 mg.").ok, true);
  assert.equal(checkLine("In 2024 a 500 mg dose was given.", "In 2024 a 50 mg dose was given.").checks.number, "fail");
  assert.equal(checkLine("Give 50 mg on day 1.", "At day 1 a 50 mg dose was given.").ok, true);
  assert.equal(checkLine("At day 1 a 500 mg dose.", "At day 1 a 50 mg dose.").checks.number, "fail");
  assert.equal(checkLine("Dosis 10-20 mg.", "Administrar de 10 a 20 mg.").ok, true);
  // A blind reader met "febrícula —?" over a note that gives the range (docs/fold-eval.md, note 41).
  assert.equal(checkLine("Febrícula 37,3-38 °C.", "Febrícula (37,3 a 38 °C).").ok, true);
  assert.equal(checkLine("Febrícula 37,3-39 °C.", "Febrícula (37,3 a 38 °C).").checks.number, "fail");
  // Note 53: "2-4 g" was blanked over the range the note gives after the name of what is measured.
  assert.equal(checkLine("Concentrado de fibrinógeno 2-4 g IV.", "Concentrado de fibrinógeno 2 a 4 g IV.").ok, true);
  assert.equal(checkLine("Concentrado de fibrinógeno 2-5 g IV.", "Concentrado de fibrinógeno 2 a 4 g IV.").checks.number, "fail");
  assert.equal(checkLine("Dosis de 1-50 mg.", "En el día 1 a 50 mg cada 8 h.").checks.number, "fail", "a day is no end of a dose range");
  // Note 53: a length above "las 3 horas" is a limit; "las 8 h" alone stays a time of day.
  assert.equal(checkLine("Retraso > 3 h: sin beneficio.", "Por encima de las 3 horas no hay beneficio.").checks.number, "pass");
  assert.equal(checkLine("Retraso < 3 h.", "Por encima de las 3 horas no hay beneficio.").checks.number, "fail");

  assert.equal(checkLine("Base excess -40 mEq/L.", "Base excess -4 mEq/L.").checks.number, "fail");
  assert.equal(checkLine("Base excess -4 mEq/L.", "Base excess -4 mEq/L.").ok, true);
  assert.equal(extractPayload("COVID-19, SARS-CoV-2, and IL-6 have no numeric values.").number.length, 0);

  assert.equal(checkLine("Reduce furosemide 40-2 mg.", "Reduce furosemide 40-20 mg.").checks.number, "fail");
  assert.equal(checkLine("BP 120-40 mmHg.", "BP 120-80 mmHg.").checks.number, "fail");
  assert.equal(checkLine("BP 120-80 mmHg.", "BP 120-80 mmHg.").ok, true);
  assert.equal(checkLine("Published 2024-12-31.", "Published 2024-05-01.").checks.number, "fail");
  assert.equal(checkLine("Published 2024-05-12.", "Published 2024-05-12.").ok, true);
  assert.equal(checkLine("Published 01-19-2024.", "Published 01-12-2024.").checks.number, "fail");
  assert.equal(checkLine("Day 12 of 2024.", "Published 01-12-2024.").ok, true);
  assert.equal(checkLine("Dose schedule 1-29-100 mg.", "Dose schedule 1-20-100 mg.").checks.number, "fail");
  assert.deepEqual(
    extractPayload("1-2.5-3").number.map(n => n.value),
    [1, 2.5, 3],
  );
  assert.equal(checkLine("Delta 10--5 mEq/L.", "Delta 10--50 mEq/L.").checks.number, "fail");
  assert.equal(checkLine("Delta 10--5 mEq/L.", "Delta 10--5 mEq/L.").ok, true);

  assert.equal(checkLine("Version 2.4 — 80 mg.", "Version 2.4 — 40 mg.").checks.number, "fail");
  assert.equal(checkLine("Edition 3 - 80 mg.", "Edition 3 - 40 mg.").checks.number, "fail");
  assert.equal(checkLine("4.4.1 — 80 mg IV.", "4.4.1 — 40 mg IV.").checks.number, "fail");
  assert.equal(checkLine("Section 1.2.3 to 500 mg.", "Section 1.2.3 to 50 mg.").checks.number, "fail");
  assert.equal(checkLine("Version 2.4 — 40 mg.", "Version 2.4 — 40 mg.").ok, true);
  assert.equal(checkLine("4.4.1 — 40 mg IV.", "4.4.1 — 40 mg IV.").ok, true);

  assert.equal(checkLine("Penicilina 9.000.000 UI.", "Penicilina 2.400.000 UI.").checks.number, "fail");
  assert.equal(checkLine("Penicilina 2.400.000 UI.", "Penicilina 2.400.000 UI.").ok, true);

  // Compact comparators attached to identifiers
  assert.equal(checkLine("eGFR>30", "eGFR<30").checks.number, "fail");
  assert.equal(checkLine("p>0.05", "p<0.05").checks.number, "fail");
  assert.equal(checkLine("SpO2>90%", "SpO2<90%").checks.number, "fail");
  assert.equal(checkLine("BNP<100 pg/mL", "BNP>100 pg/mL").checks.number, "fail");
  assert.equal(checkLine("Risk↑20%", "Risk↓20%").checks.number, "fail");
  assert.equal(checkLine("eGFR <30", "eGFR<30").ok, true);
  assert.equal(checkLine("MAP ≥65 mmHg", "MAP≥65 mmHg").ok, true);

  // Leading-decimal clinical values and dotted version/code identifiers
  assert.equal(checkLine("Give 5 mg.", "Give .5 mg.").checks.number, "fail");
  assert.equal(checkLine("Give .5 mg.", "Give 5 mg.").checks.number, "fail");
  assert.equal(checkLine("Give 0.5 mg.", "Give .5 mg.").ok, true);
  assert.equal(checkLine("Give 0.5-1.5 mg.", "Give between .5 and 1.5 mg.").ok, true);
  assert.equal(checkLine("Only in v2.4 on Linux.", "Only supported in version 2.4 on Linux.").ok, true);
  assert.equal(checkLine("Give 4 on Linux in v2.4.", "Only supported in v2.4 on Linux.").checks.number, "fail");
  assert.equal(checkLine("Use ICD-10.1 criteria.", "Use ICD-10 criteria.").ok, true);

  // Compact unit-hyphen ranges (letter-ending and symbol-ending units)
  assert.equal(checkLine("Give 40 mg-80 mg daily.", "Give 40 mg-20 mg daily.").checks.number, "fail");
  assert.equal(checkLine("Give 40mg-80mg daily.", "Give 40mg-20mg daily.").checks.number, "fail");
  assert.equal(checkLine("Give 2.5 mg/kg-10 mg/kg.", "Give 2.5 mg/kg-5 mg/kg.").checks.number, "fail");
  assert.equal(checkLine("Temp 37°C-42°C.", "Temp 37°C-39°C.").checks.number, "fail");
  assert.equal(checkLine("Give 80 mg.", "Give 40 mg-80 mg.").ok, true);
  assert.equal(checkLine("Risk 50%-80%.", "Risk 50% to 80%.").ok, true);
  assert.equal(checkLine("Risk 50%-80%.", "Risk 50-80%.").ok, true);
  assert.equal(checkLine("Risk 50%-90%.", "Risk 50-80%.").checks.number, "fail");

  // Non-hyphen separators after a unit-bearing number do not split a following hyphenated range
  assert.equal(checkLine("eGFR 30-44 mL/min.", ["Start IV furosemide 40 mg", "30-44 mL/min"]).ok, true);
  assert.equal(checkLine("Infuse 500 mL 1-2 hours.", "Infuse 500 mL in 1-2 hours.").ok, true);
  assert.equal(checkLine("Age 65 yr; give 44 mL/min.", "Age 65 yr 30-44 mL/min.").checks.number, "fail");
  assert.equal(checkLine("Age 65 yr; give 30.", "Age 65 yr 30-44 mL/min.").checks.number, "fail");

  // NFD input redacts bad numbers at exact offsets without drifting into preceding accented words
  const nfdBad1 = checkLine(
    "Administración rápida según guía clínica pediátrica: 80 mg.".normalize("NFD"),
    "Administración rápida según guía clínica pediátrica: 40 mg.",
  );
  assert.equal(nfdBad1.checks.number, "fail");
  assert.equal(nfdBad1.text, "Administración rápida según guía clínica pediátrica: —?.");

  const nfdBad2 = checkLine(
    "Dosis máxima según guía clínica: 80 mg.".normalize("NFD"),
    "Dosis máxima según guía clínica: 40 mg.",
  );
  assert.equal(nfdBad2.checks.number, "fail");
  assert.equal(nfdBad2.text, "Dosis máxima según guía clínica: —?.");
});

test("compound slash-units, prefix currency rates, negated verbal comparators, and direction gap replacement", () => {
  assert.equal(checkLine("Infuse norepinephrine at 5 mg/min.", "Infuse norepinephrine at 5 mcg/min.").checks.number, "fail");
  assert.equal(checkLine("Give 5 g/day.", "Give 5 mg/day.").checks.number, "fail");
  assert.equal(checkLine("Give 50 mcg/h.", "Give 50 µg/hr.").ok, true);
  assert.equal(checkLine("Give 10 mg/m2.", "Give 10 mg/m².").ok, true);
  assert.equal(checkLine("Heparin 1000 U/h.", "Heparin 1000 U/min.").checks.number, "fail");
  assert.equal(checkLine("Give 5 mg/d.", "Give 5 mg/día.").ok, true);
  assert.equal(checkLine("$50/month", "€50/month").checks.number, "fail");
  assert.equal(checkLine("50/month", "€50/month").checks.number, "fail");
  assert.equal(checkLine("€50/month", "50 EUR/month").ok, true);
  assert.equal(checkLine("$50-100/month", "€50-100/month").checks.number, "fail");
  assert.equal(checkLine("€50-100/month", "50-100 EUR/month").ok, true);

  assert.equal(checkLine("Keep MAP ≥65 mmHg.", "Keep MAP not below 65 mmHg.").ok, true);
  assert.equal(checkLine("Give ≤40 mg.", "Give not more than 40 mg.").ok, true);
  assert.equal(checkLine("Dar ≤40 mg.", "Dar no mayor que 40 mg.").ok, true);
  assert.equal(checkLine("Administrar ≤10 mg/kg.", "Administrar no más de 10 mg/kg.").ok, true);
  assert.equal(checkLine("Give ≤40 mg.", "Give no more than 40 mg.").ok, true);

  const verbalFlip = checkLine("BNP below 100 pg/mL supports dx.", "BNP >100 pg/mL supports diagnosis.");
  assert.equal(verbalFlip.checks.number, "fail");
  assert.equal(verbalFlip.text, "BNP —? supports dx.");

  const trailingFlip = checkLine("Give 40 mg min.", "Give 40 mg max.");
  assert.equal(trailingFlip.checks.number, "fail");
  assert.equal(trailingFlip.text, "Give —?.");
});

test("rate phrases (ES + EN): 'por minuto' / 'per minute' read as /min, and the rest of the rate family", () => {
  assert.equal(checkLine("Compresiones 100-120/min.", "Compresiones a una frecuencia de 100 a 120 por minuto.").ok, true);
  assert.equal(checkLine("Compressions 100-120/min.", "Compress at 100 to 120 per minute.").ok, true);
  assert.equal(checkLine("Perfusión 100 mL/h.", "Perfusión a 100 mL por hora.").ok, true);
  assert.equal(checkLine("Give 2 g/day.", "Give 2 g per day.").ok, true);
  assert.equal(checkLine("Give 2 g/day.", "Give 2 g a day.").ok, true);
  assert.equal(checkLine("Dar 2 mg/kg.", "Dar 2 mg por kg.").ok, true);
  assert.equal(checkLine("Noradrenalina 0,1 mcg/kg/min.", "Noradrenalina 0,1 mcg por kg por minuto.").ok, true);
  assert.equal(checkLine("Saturación 94%.", "Saturación del 94 por ciento.").ok, true);
  assert.equal(checkLine("Saturation 94%.", "Saturation of 94 percent.").ok, true);

  // The rate still has to be the right one, and the gap covers the phrase as written.
  const wrongRate = checkLine("Dar 10 mg/h.", "Dar 10 mg por minuto.");
  assert.equal(wrongRate.checks.number, "fail");
  assert.equal(wrongRate.findings[0].code, "unit_mismatch");
  assert.equal(checkLine("Give 10 mg/h.", "Give 10 mg per minute.").checks.number, "fail");
  assert.equal(checkLine("Dar 10 mg por hora.", "Dar 10 mg/min.").text, "Dar —?.");
});

test("rate phrases (ES + EN): a time point after the dose is not a rate", () => {
  for (const [line, evidence] of [
    ["Give cefazolin 2 g/h.", "Give cefazolin 2 g an hour before incision."],
    ["Give 500 mg/h.", "Give 500 mg an hour before the procedure."],
    ["Tomar 1 comprimido/h.", "Tomar 1 comprimido a la hora de acostarse."],
    ["Repetir 10 mg/día.", "Repetir 10 mg al día siguiente."],
    ["Aumentar a 50 mg/semana.", "Aumentar a 50 mg a la semana del inicio."],
    ["Dar 1 dosis/mes.", "Dar 1 dosis al mes de la primera."],
    ["Give 2 g an hour before incision.", "Give 2 g/h."],
  ]) assert.equal(checkLine(line, evidence).checks.number, "fail", `${line} <= ${evidence}`);
  assert.equal(checkLine("Dar 2 g/h.", "Dar 2 g por hora.").ok, true);
  assert.equal(checkLine("Give 10 mg/day.", "Give 10 mg per day.").ok, true);
  assert.equal(checkLine("Dar 10 mg/kg.", "Dar 10 mg por kg de peso.").ok, true);
});

test("LaTeX units (ES + EN): \\text{}, \\mathrm{} and math delimiters keep the unit", () => {
  assert.equal(checkLine("PaCO2 esperada 1,5 × HCO3 + 8 ± 2 mmHg.", "1,5 \\times [\\text{HCO}_3^-] + 8 \\pm 2\\text{ mmHg}").ok, true);
  assert.equal(checkLine("Give 5 mg IV.", "Give $5\\,\\mathrm{mg}$ IV.").ok, true);
  assert.equal(checkLine("Dar 37 °C.", "Dar $37^\\circ\\mathrm{C}$.").ok, true);
  assert.equal(checkLine("Give 50 µg.", "Give $50\\ \\mu\\text{g}$.").ok, true);

  // A dropped LaTeX unit is a dropped unit, and a wrong one still fails.
  assert.equal(checkLine("PaCO2 esperada = 8 ± 2.", "8 \\pm 2\\text{ mmHg}").checks.number, "fail");
  assert.equal(checkLine("Give 5 mg.", "Give $5\\ \\mathrm{g}$.").checks.number, "fail");
  // A plain dollar price is not math.
  assert.equal(checkLine("$50/month", "€50/month").checks.number, "fail");
});

test("durations (ES + EN): 'over 1 to 2 weeks' / 'durante 1 a 2 semanas' are spans, not comparators", () => {
  assert.equal(checkLine("Taper 1-2 weeks.", "Taper over 1 to 2 weeks.").ok, true);
  assert.equal(checkLine("Infuse over 30 min.", "Infuse in 30 min.").ok, true);
  assert.equal(checkLine("Retirar en 1-2 semanas.", "Retirar durante 1 a 2 semanas.").ok, true);
  assert.equal(checkLine("Repetir cada 3-5 min.", "Repetir cada 3 a 5 minutos.").ok, true);

  // "over" before a dose or a single age keeps its comparator.
  assert.equal(checkLine("Avoid in patients 65 years.", "Avoid in patients over 65 years.").checks.number, "fail");
  assert.equal(checkLine("Give 40 mg.", "Give over 40 mg.").checks.number, "fail");
  assert.equal(checkLine("Taper 1-3 weeks.", "Taper over 1 to 2 weeks.").checks.number, "fail");
  assert.equal(checkLine("over 1 to 2 weeks", "Abrupt withdrawal causes rebound tachycardia and angina due to beta-receptor upregulation: taper over 1 to 2 weeks").ok, true);

  // A threshold is not a span: "over" keeps ">" for ms, s, and days with no giving verb before it.
  assert.equal(checkLine("Give bicarbonate if QRS >120 ms.", "Give bicarbonate if QRS over 120 ms.").ok, true);
  assert.equal(checkLine("Give bicarbonate if QRS 120 ms.", "Give bicarbonate if QRS over 120 ms.").checks.number, "fail");
  assert.equal(checkLine("Capillary refill >2 s is abnormal.", "Capillary refill over 2 seconds is abnormal.").ok, true);
  assert.equal(checkLine("Capillary refill 2 s is abnormal.", "Capillary refill over 2 seconds is abnormal.").checks.number, "fail");
  assert.equal(checkLine("Kawasaki: fever 5 days.", "Kawasaki: fever over 5 days.").checks.number, "fail");
  assert.equal(checkLine("Avoid if QTc 500 ms.", "Avoid if QTc over 500 ms.").checks.number, "fail");
  assert.equal(checkLine("Give antipyretics if fever 5 days.", "Give antipyretics if fever over 5 days.").checks.number, "fail");
});

test("condition (ES + EN): a 'cuando' / 'when' the evidence never set is added content", () => {
  const esAdded = checkLine("Valorar sacubitrilo-valsartán cuando se estabilice.", "Valorar sacubitrilo-valsartán al alta.");
  assert.equal(esAdded.checks.condition, "fail");
  assert.deepEqual(esAdded.findings.find(f => f.code === "invented_condition").extra, ["cuando"]);
  const enAdded = checkLine("Add a thiazide when urine output is low.", "Add a thiazide.");
  assert.equal(enAdded.checks.condition, "fail");
  assert.deepEqual(enAdded.findings.find(f => f.code === "invented_condition").extra, ["when"]);
  assert.equal(checkLine("Dar si hay fiebre y cuando hay dolor.", "Dar si hay fiebre.").checks.condition, "fail");
  assert.equal(checkLine("Give unless allergic.", "Give.").checks.condition, "fail");

  // Kept conditions, an exception restated as "unless", and a question pass.
  assert.equal(checkLine("Añadir tiazida cuando la respuesta es pobre.", "Añadir una tiazida cuando la respuesta es pobre.").ok, true);
  assert.equal(checkLine("Give unless shock.", "Give except in shock.").ok, true);
  const card = "When do you add a thiazide?; When the response is poor after 6 hours";
  assert.equal(checkLine(card, "Add a thiazide when the response is poor after 6 hours").ok, true);
});

test("checkPins (ES + EN): a bare-number pin is covered by the line that keeps its comparator", () => {
  assert.equal(checkPins("Glucemia más de 8 mmol/L: ajustar insulina.", ["8 mmol/L"]).ok, true);
  assert.equal(checkPins("Glucose >8 mmol/L: adjust insulin.", ["8 mmol/L"]).ok, true);
  assert.equal(checkPins("Glucose over 8 mmol/L: adjust insulin.", ["8 mmol/L"]).ok, true);

  // The number itself still has to be there, and a pin that quotes the comparator needs that one.
  assert.equal(checkPins("Glucemia más de 18 mmol/L.", ["8 mmol/L"]).ok, false);
  assert.equal(checkPins("Glucose >8 mmol/L.", ["<8 mmol/L"]).ok, false);
  assert.equal(checkPins("Glucemia menos de 8 mmol/L.", ["más de 8 mmol/L"]).ok, false);
});

test("checkFormat reaches fixed point against nested HTML, reconstituted Markdown, whitespace close tags, and unclosed media tags", () => {
  const cases = [
    ["<vi<b>deo src=x onerror=alert(1)>", ""],
    ["![alt]<span>(/local/file.png)", "alt"],
    ["[click]<span>(/admin)", "click"],
    ["<script>alert(1)</script >", ""],
    ["<style>body{display:none}</style  >Keep.", "Keep."],
    ["<details open ontoggle=alert(1)", ""],
    ["<video src=x onerror=alert(1)", ""],
    ["<svg/onload=alert(1)>Safe.", "Safe."],
  ];
  for (const [input, expected] of cases) {
    const res = checkFormat(input);
    assert.equal(res.ok, false, input);
    assert.equal(res.sanitized, expected, input);
    assert.equal(checkFormat(res.sanitized).ok, true, `re-check sanitized: ${input}`);
  }
});

test("lexicon disambiguation and sentence-initial attribution matching (ES + EN)", () => {
  assert.equal(checkLine("Unless improving, intubate.", "If not improving, intubate.").ok, true);
  assert.equal(checkLine("If not in shock, give fluids.", "Unless in shock, give fluids.").ok, true);
  assert.equal(checkLine("A menos que mejore, intubar.", "Si no mejora, intubar.").ok, true);
  assert.equal(checkLine("Unless shock, give fluids.", "In the absence of shock, give fluids.").ok, true);

  assert.equal(checkLine("Patients cannot tolerate beta-blockers.", "Patients could not tolerate beta-blockers.").ok, true);
  assert.equal(checkLine("Do not use in pregnancy.", "You may not use in pregnancy.").ok, true);
  assert.equal(extractPayload("Patients can't tolerate beta-blockers.").uncertainty.length, 0);

  assert.equal(checkLine("Avoid benzodiazepines in elderly.", "Avoid benzodiazepines in older adults.").ok, true);
  assert.equal(checkLine("Evitar benzodiacepinas en ancianos.", "Evitar benzodiacepinas en adultos mayores.").ok, true);

  assert.equal(checkLine("Administrar estrictamente por vía IV.", "Administrar solo por vía IV.").ok, true);
  assert.equal(checkLine("Give strictly IV.", "Give only IV.").ok, true);

  assert.equal(checkLine("Recheck lactate at 2 h.", "Per protocol, recheck lactate at 2 h.").checks.attribution, "fail");
  assert.equal(checkLine("Per protocol, recheck lactate at 2 h.", "Per protocol, recheck lactate at 2 h.").ok, true);
  assert.equal(checkLine("Mortality fell 20%.", "Trial RECOVERY showed mortality fell 20%.").checks.attribution, "fail");
  assert.equal(checkLine("RECOVERY: mortality fell 20%.", "Trial RECOVERY showed mortality fell 20%.").ok, true);
});

test("checkPins enforces token boundaries, polarity, and multi-clause isolation", () => {
  assert.equal(checkPins("Give 140 mg IV.", ["40 mg"]).ok, false);
  assert.equal(checkPins("Give 40 mg/kg IV.", ["40 mg"]).ok, false);
  assert.equal(checkPins("Never give fluids in edema.", ["give fluids"]).ok, false);
  assert.equal(checkPins("Do not give fluids in edema.", ["give fluids"]).ok, false);

  const multiClause = checkPins(
    "Never stop beta-blocker; start IV furosemide 40 mg if diuretic-naive.",
    ["start intravenous furosemide 40 mg"],
  );
  assert.equal(multiClause.ok, true);
  assert.equal(multiClause.outOfFold.length, 0);
});

test("checkMonotonic enforces full as upper word-count bound with or without brief", () => {
  const withoutBrief = checkMonotonic({
    full: "Start IV furosemide 40 mg now.",
    key: "Begin intravenous loop diuretic therapy with furosemide 40 mg immediately for every patient.",
    takeaway: "IV furosemide 40 mg.",
    topic: "Furosemide",
  });
  assert.equal(withoutBrief.ok, false);
  assert.equal(withoutBrief.status, "fail");
  assert.deepEqual(withoutBrief.demoted, ["key"]);
  assert.equal(withoutBrief.stops.key, "Start IV furosemide 40 mg now.");

  const briefOverFull = checkMonotonic({
    full: "Start IV furosemide 40 mg now.",
    brief: "Begin intravenous loop diuretic therapy with furosemide 40 mg immediately.",
    key: "Start intravenous furosemide 40 mg immediately for naive patients.",
    takeaway: "IV furosemide 40 mg.",
    topic: "Furosemide",
  });
  assert.equal(briefOverFull.ok, false);
  assert.deepEqual(briefOverFull.demoted, ["brief", "key"]);
  assert.equal(briefOverFull.stops.brief, "Start IV furosemide 40 mg now.");
  assert.equal(briefOverFull.stops.key, "Start IV furosemide 40 mg now.");

  const blankBounds = checkMonotonic({
    full: "   ",
    brief: "",
    key: "IV furosemide 40 mg.",
    takeaway: "IV furosemide.",
    topic: "Furosemide",
  });
  assert.equal(blankBounds.ok, true);
  assert.deepEqual(blankBounds.demoted, []);
  assert.equal(blankBounds.stops.key, "IV furosemide 40 mg.");
});

test("checkWrittenUnit treats blank brief and full options as omitted rather than coercing to NUMBER_GAP", () => {
  const unitText = "Start IV furosemide 40 mg if diuretic-naive.";
  const evAll = makeEvidence(unitText, unitText);
  const evDose = makeEvidence(unitText, "furosemide 40 mg");
  const unit = {
    elementId: "paragraph-ab12cd34",
    role: "treatment",
    key: { by: "model", text: "IV furosemide 40 mg if diuretic-naive.", evidence: [evAll] },
    takeaway: { by: "model", text: "IV furosemide 40 mg.", evidence: [evDose] },
    topic: { by: "model", text: "Furosemide", evidence: [evDose] },
    checks: {},
  };

  const blankBrief = checkWrittenUnit(unit, { unitText, brief: "", full: "   " });
  assert.equal(blankBrief.ok, true);
  assert.equal(blankBrief.checks.monotonic, "pass");
  assert.equal(blankBrief.unit.key.text, "IV furosemide 40 mg if diuretic-naive.");
  assert.equal(blankBrief.unit.takeaway.text, "IV furosemide 40 mg.");
  assert.equal(blankBrief.unit.topic.text, "Furosemide");

  const fallbackWithBlankBrief = checkWrittenUnit(
    {
      ...unit,
      key: { by: "model", text: "IV furosemide 40 mg.", evidence: [evAll] },
    },
    { unitText, brief: "   ", retryAvailable: false },
  );
  assert.equal(fallbackWithBlankBrief.stops.key.fallback, "brief");
  assert.equal(fallbackWithBlankBrief.stops.key.resolved.text, unitText);

  const plainUnitText = "Routine monitoring recommended.";
  const plainEv = makeEvidence(plainUnitText, plainUnitText);
  const blankStopRes = checkWrittenUnit(
    {
      elementId: "paragraph-ab12cd34",
      role: "monitoring",
      key: { by: "model", text: " ", evidence: [plainEv] },
      takeaway: { by: "model", text: "Routine monitoring.", evidence: [plainEv] },
      topic: { by: "model", text: "Monitoring", evidence: [plainEv] },
      checks: {},
    },
    { unitText: plainUnitText },
  );
  assert.equal(blankStopRes.stops.key.ok, false);
  assert.equal(blankStopRes.warning, true);
  assert.equal(blankStopRes.ok, false);
});

test("red flags (ES + EN): contraindication verbs, do-not-use and max limits flag; descriptive negation does not", () => {
  for (const text of ["Los AINE no selectivos están contraindicados en ERC.", "Betabloqueantes no cardioselectivos contraindicados en asma.",
    "La HTA grave contraindica la trombólisis.", "Not to be used in children under 12.", "Not for use in children.",
    "Contra-indicated in pregnancy.", "Paracetamol: dosis máx. 4 g/día.", "Paracetamol max 4 g/day.", "Max. dose 4 g.",
    "No asociar con IECA.", "No emplear en embarazo.", "No se debe administrar en niños.", "Do not give NSAIDs in asthma."])
    assert.equal(isRedFlag(text), true, text);
  for (const text of ["La fiebre no se debe a infección.", "El tratamiento no se inició a tiempo.", "El paciente no usaba gafas.",
    "Do not worry if mild nausea appears.", "Don't panic: the rash fades.", "Do not hesitate to call.",
    "There are no known contraindications.", "No hay contraindicaciones absolutas.", "No está contraindicado en la insuficiencia renal."])
    assert.equal(isRedFlag(text), false, text);
  assert.equal(checkLine("La HTA grave indica la trombólisis.", "La HTA grave contraindica la trombólisis.").checks.negation, "fail");
});

// Each pair below was refused although the note states it, so the study sheet showed "—?" or left the step out.
const numberVerdicts = (expected, pairs) => {
  for (const [line, quote] of pairs) assert.equal(checkLine(line, [quote]).checks.number, expected, `${line} from "${quote}"`);
};

test("number: a small word between the limit and its number keeps the limit (ES + CA + EN)", () => {
  numberVerdicts("pass", [
    ["≤ 80 %", "se puede pedir un anticipo de hasta el 80 % del presupuesto"], ["hasta 80 % del presupuesto", "un anticipo de hasta el 80 % del presupuesto"],
    ["≤ 15 %", "se admite un desvío de hasta un 15 %"], ["≥ 20 %", "una caída de al menos un 20 %"], ["> 5 %", "una pérdida superior al 5 %"], ["≤ 80 %", "fins al 80 % del pressupost"],
    ["80 %", "hasta el 80 % del presupuesto"],
  ]);
  numberVerdicts("fail", [
    ["≥ 80 %", "hasta el 80 % del presupuesto"], ["< 80 %", "hasta el 80 % del presupuesto"], ["≤ 80 %", "se paga el 80 % del presupuesto"], ["≤ 70 %", "hasta el 80 % del presupuesto"],
    ["≤ 80 €", "hasta el 80 % del presupuesto"], ["≤ 8 h", "abierto hasta las 8 h"], ["> 30 days", "mortality over the 30 days"],
  ]);
});

test("number: thousands set apart by a space are one number, and two numbers side by side stay two", () => {
  numberVerdicts("pass", [
    ["<10 000/µl", "plaquetas <10 000/µl sin sangrado"], ["< 10.000/µl", "plaquetas <10 000/µl sin sangrado"], ["1\u202f000 ml", "1 000 ml de cristaloide"], ["500 mg", "el día 1 500 mg y luego 250 mg"],
  ]);
  numberVerdicts("fail", [["< 10/µl", "plaquetas <10 000/µl sin sangrado"], ["10 500 mg", "el día 10: 500 mg y luego 250 mg"]]);
});

test("number: \"pasa de 1.500 €\" is above, and neither its negation nor a change from one dose to another is", () => {
  numberVerdicts("pass", [["> 1.500 €", "Si el presupuesto total pasa de 1.500 €, firma además la dirección"], ["> 38 °C", "cuando pase de los 38 °C"], ["> 200 €", "si l'import passa de 200 €"]]);
  numberVerdicts("pass", [["≤ 1.500 €", "Si el presupuesto no pasa de 1.500 €"], ["≤ 38 °C", "No pasar de 38 °C."], ["≤ 40 mg/día", "Dosis: no pasar de los 40 mg al día"], ["≤ 40 mg", "sin pasar de 40 mg"]]);
  numberVerdicts("fail", [
    ["≥ 38 °C", "No pasar de 38 °C."], ["> 38 °C", "No pasar de 38 °C."], ["≤ 40 mg", "no pasar de 40 mg a 80 mg"],
    ["< 1.500 €", "Si el presupuesto total pasa de 1.500 €"], ["≥ 1.500 €", "Si el presupuesto total pasa de 1.500 €"], ["> 1.500 €", "Si el presupuesto no pasa de 1.500 €"],
    ["> 40 mg", "la dosis pasa de 40 mg a 80 mg"], ["> 1.500 €", "el presupuesto es de 1.500 €"],
  ]);
});

test("number: a count written in words keeps the side of its limit, and an article is no number (EN + ES + CA)", () => {
  numberVerdicts("pass", [
    ["≥ 6 stools", "Six or more bloody stools a day"], ["≥ 1 of these signs", "plus at least one of:"], ["< 6 stools", "Fewer than six stools does not meet it"], ["> 1 dose", "more than one dose"],
    ["≥ 2 criterios", "al menos dos de los siguientes"], ["≤ 3 dosis", "tres dosis como máximo"], ["≤ 3 dosis", "3 dosis como máximo"], ["≥ 2 criteris", "almenys dos criteris"],
  ]);
  numberVerdicts("fail", [["≤ 6 stools", "Six or more bloody stools a day"], ["≥ 1 drug", "one drug, not both"], ["≥ 6 h", "six or more bloody stools"], ["≥ 3 dosis", "tres dosis como máximo"]]);
});

test("number: a limit the note words with another verb, or after its number, keeps its side (ES + CA + EN)", () => {
  numberVerdicts("pass", [
    ["≤ 40 mg", "no rebasar 40 mg"], ["≤ 40 mg", "do not go over 40 mg"], ["≤ 40 mg", "never above 40 mg"], ["≤ 40 mg", "como mucho 40 mg"], ["≤ 2 h", "en 2 horas como máximo"], ["≤ 2 h", "at 2 hours at most"],
    ["≥ 90 mmHg", "no bajar de 90 mmHg"], ["< 90 mmHg", "si la tensión baja de 90 mmHg"], ["≥ 25 °C", "si la sala llega a 25 °C"], ["≥ 25 °C", "once it reaches 25 °C"], ["< 70 %", "Si no llega al 70 % del mejor valor"],
    ["> 4 h", "si el trayecto en tren supera las 4 horas"], ["≤ 48 h", "hasta las 48 h"],
    ["< 2 h", "antes de 2 horas"], ["40 mg", "40 mg como máximo"],
  ]);
  numberVerdicts("fail", [
    ["≤ 90 mmHg", "no bajar de 90 mmHg"], ["≥ 40 mg", "la dosis puede llegar a 40 mg"], ["≥ 70 %", "Si no llega al 70 %"], ["≤ 40 mg", "40 mg al menos"], ["≤ 900 mg", "40 mg como máximo; 900 mg"],
    ["< 90 mmHg", "la tensión baja de 90 mmHg a 80 mmHg"], ["< 8 h", "antes de las 8 h"], ["> 2 h", "antes de 2 horas"],
  ]);
});

test("number: \"a partir de 10 mmHg\" is a minimum", () => {
  numberVerdicts("pass", [["≥ 10 mmHg", "es clínicamente significativa a partir de 10 mmHg"], ["≥ 65 años", "a partir de los 65 años"], ["≥ 35 kg", "a partir dels 35 kg"]]);
  numberVerdicts("fail", [["≤ 10 mmHg", "es clínicamente significativa a partir de 10 mmHg"], ["> 10 mmHg", "es clínicamente significativa a partir de 10 mmHg"], ["≥ 10 mmHg", "es de 10 mmHg"]]);
});

test("number: a limit after the number counts behind an unlisted unit too", () => {
  numberVerdicts("pass", [["High voltage (≥ 1,000 volts)", "injuries of 1,000 volts or more"], ["≤ 40 casillas", "un tablero de 40 casillas o menos"]]);
  numberVerdicts("fail", [
    ["≤ 1,000 volts", "injuries of 1,000 volts or more"], ["≥ 1,000 volts", "injuries of 1,000 volts"], ["≥ 1,000 volts", "1,000 volts burn deep or more"],
    ["≥ 2 doses", "give 2 doses or more often"], ["≥ 2 doses", "give 2 doses or more than the label says"],
  ]);
});

test("number: a route before a time span makes it a duration, not \"more than\"", () => {
  numberVerdicts("pass", [["5 g IV over 15 min", "5 g given intravenously over 15 minutes"], ["5 g IV en 15 min", "5 g given intravenously over 15 minutes"], ["5 g SC over 15 min", "5 g subcutaneously over 15 minutes"]]);
  numberVerdicts("fail", [["fever 15 min", "fever over 15 minutes"], ["5 g IV over 20 min", "5 g given intravenously over 15 minutes"], ["< 15 min", "5 g given intravenously over 15 minutes"]]);
});

test("condition and negation: \"si entonces no llega\" is \"si no llega\", never \"si llega\" (ES + CA)", () => {
  const checks = (line, quote) => { const { condition, negation, number } = checkLine(line, [quote]).checks; return [condition, negation, number].every(verdict => verdict === "pass"); };
  const asthma = "Si entonces no llega al 70 %, valorar ingreso.";
  assert.equal(checks("Si no llega al 70 %: valorar ingreso", asthma), true);
  assert.equal(checks("Si no arriba al 70 %: valorar ingrés", "Si aleshores no arriba al 70 %, valorar ingrés."), true);
  for (const line of ["Si llega al 70 %: valorar ingreso", "Si no llega al 60 %: valorar ingreso", "No llega al 70 %: valorar ingreso", "Si no llega al 70 %: no valorar ingreso"])
    assert.equal(checks(line, asthma), false, line);
  assert.equal(checks("Si no llega al 70 %: valorar ingreso", "Si entonces llega al 70 %, valorar ingreso."), false);
});

test("negation (ES + EN): \"no hace falta ninguna\" and \"no es técnicamente posible\" negate once", () => {
  const checks = (line, quote) => { const { condition, negation, uncertainty } = checkLine(line, [quote]).checks; return [condition, negation, uncertainty].every(verdict => verdict === "pass"); };
  const shunt = "Si se colocó un TIPS, no hace falta ninguna de las dos.", ligation = "Escleroterapia si la ligadura no es técnicamente posible.";
  const banding = "Sclerotherapy if banding is not technically possible.";
  assert.equal(checks("Si TIPS, ninguna de las dos", shunt), true);
  assert.equal(checks("Escleroterapia si ligadura técnicamente no posible", ligation), true);
  assert.equal(checks("Sclerotherapy if banding technically not possible", banding), true);
  for (const [line, quote] of [
    ["Si TIPS, las dos", shunt], ["Escleroterapia si ligadura técnicamente posible", ligation], ["Sclerotherapy if banding technically possible", banding],
    ["No metformina; sulfonilurea", "No dar metformina y ninguna sulfonilurea."], ["Metformina; ninguna sulfonilurea", "No dar metformina y ninguna sulfonilurea."],
  ]) assert.equal(checks(line, quote), false, `${line} from "${quote}"`);
});

test("technical terms and acronyms: flags near-word swaps and ungrounded terms while accepting note vocabulary", () => {
  const cardiacNote = "The prolonged Phase 2 plateau establishes a long effective refractory period that prevents tetanic contraction in cardiac muscle, whereas skeletal fibres allow temporal summation and fused tetanus. Cerebrospinal fluid H+ and diabetic ketoacidosis alter PaCO2.";
  const terms = sourceTerms(cardiacNote);
  assert.equal(checkTerms("Plateau prevents tetanic contraction; skeletal fibres permit fused tetanus.", terms).ok, true);
  assert.equal(checkTerms("CSF H+ and DKA alter CO2.", terms).ok, true);

  const tetanySwap = checkTerms("Plateau gives long effective refractory period: prevents tetany.", terms);
  assert.equal(tetanySwap.ok, false);
  assert.deepEqual(tetanySwap.extra, ["tetany"]);
  const lineSwap = checkLine("Plateau prevents tetany.", cardiacNote, { sourceTerms: terms });
  assert.equal(lineSwap.ok, false);
  assert.deepEqual(lineSwap.addedTokens, ["tetany"]);

  const acronymSwap = checkTerms("Target SpO2 in COPD patients.", terms);
  assert.equal(acronymSwap.ok, false);
  assert.ok(acronymSwap.extra.includes("COPD"));

  const legalNote = "El contrato de arrendamiento tendrá una duración de un año y se prorrogará obligatoriamente hasta cinco años.";
  assert.equal(isMedicalText(legalNote), false);
  assert.equal(isMedicalText(cardiacNote), true);
  const legalInvented = checkTerms("Prórroga tácita anual tras cinco años.", legalNote);
  assert.equal(legalInvented.ok, false);
  assert.deepEqual(legalInvented.extra, ["tácita"]);
});

test("language detection notices wrong-language replies across supported UI languages", () => {
  assert.equal(detectLanguage("Do not delay antimicrobial administration while waiting for blood cultures."), "en");
  assert.equal(detectLanguage("No retrasar la administración de antimicrobianos mientras se esperan los hemocultivos."), "es");
  assert.equal(detectLanguage("No endarrerir l'administració d'antimicrobians mentre s'esperen els hemocultius."), "ca");
  assert.equal(detectLanguage("Nu întârziați administrarea antibioticelor în timp ce așteptați hemoculturile."), "ro");
  assert.equal(detectLanguage("等待血培养结果时切勿延迟抗菌药物给药。"), "zh");

  assert.equal(isWrongLanguage("The lease runs for one year with mandatory annual extension up to five years.", "es"), true);
  assert.equal(isWrongLanguage("El contrato dura un año con prórroga anual obligatoria hasta cinco años.", "es"), false);
  assert.equal(isWrongLanguage("The lease runs for one year with mandatory annual extension.", "zh"), true);
  assert.equal(isWrongLanguage("租期一年，最长强制续期五年。", "zh"), false);
});

test("a short line of words two languages share is not read as the other language", () => {
  for (const [line, lang] of [
    ["Una barca espera a la cambra. Resclosa del canal", "ca"],
    ["Una dosi cada dia, sobre la base del pes", "ca"],
    ["Dar este antibiótico primero, once días", "es"],
    ["Pacientul are febră, are tuse, este stabil", "ro"],
  ]) assert.equal(isWrongLanguage(line, lang), false, `${lang}: ${line}`);

  for (const [line, lang] of [
    ["Una barca espera en la cámara del canal hasta que baja el agua, sin moverse", "ca"],
    ["Dar o doză este prea mult dacă pacientul este stabil", "es"],
    ["The patient has fever and should not have aspirin", "ro"],
  ]) assert.equal(isWrongLanguage(line, lang), true, `${lang}: ${line}`);
});

// Intent: a right range never turns into a gap because the note writes it with articles.
test("a range the note writes with articles, or in Catalan or Romanian, reads as the range", () => {
  for (const [line, quote] of [
    ["Vale solo 4-24 h", "vale solo entre las 4 y las 24 h"],
    ["Vale solo entre 4 y 24 h", "vale solo entre las 4 y las 24 h"],
    ["Vacuna: 2-12 años", "la vacuna se da de los 2 a los 12 años"],
    ["Visitas 8-20 h", "visitas desde las 8 hasta las 20 h"],
    ["Val 4-24 h", "val entre les 4 i les 24 h"],
    ["Val 4-24 h", "val entre 4 i 24 h"],
    ["Valabil 4-24 h", "valabil între 4 și 24 h"],
  ]) assert.equal(checkLine(line, [{ quote }]).text, line, quote);

  for (const [line, quote] of [
    ["Vale solo 4-12 h", "vale solo entre las 4 y las 24 h"],
    ["Vacuna: 2-12 meses", "la vacuna se da de los 2 a los 12 años"],
    ["Presión 125-140 mmHg", "la presión pasó de los 140 a los 125 mmHg"],
  ]) assert.match(checkLine(line, [{ quote }]).text, /—\?/u, quote);
});

test("a digit glued to a capital names a thing (4F-PCC, 4Ts, type 2B, 5-HT3): no number, so no gap", () => {
  const quote = "Do not administer 4F-PCC for asymptomatic supratherapeutic warfarin elevation unless active major bleeding is present.";
  const line = "Why is oral vitamin K preferred over 4F-PCC unless active major bleeding is present?";
  const result = checkLine(line, [quote]);
  assert.equal(result.checks.number, "pass");
  assert.equal(result.text, line);
  for (const name of ["4Ts score", "type 2B von Willebrand disease", "5-HT3 antagonist"]) assert.deepEqual(extractPayload(name).number, [], name);
  // A real measurement glued to its unit still counts.
  assert.deepEqual(extractPayload("give 50mg IV").number.map(token => [token.value, token.unit]), [[50, "mg"]]);
  assert.equal(checkLine("give 60mg IV", ["give 50mg IV"]).checks.number, "fail");
});

test("a verb or noun that sets a limit reads as one: supere 250 € is > 250 €, never exceed 40 mg is ≤ 40 mg", () => {
  const number = (line, quote) => checkLine(line, [quote]).checks.number;
  for (const [line, quote] of [
    ["> 250 €", "el importe supere los 250 €"], ["250 €", "el importe supere los 250 €"], ["hasta 1.800 €", "hasta un tope de 1.800 €"], ["> 40 mg", "a dose exceeding 40 mg"],
    ["≤ 40 mg", "must never exceed 40 mg"], ["máx. 12 h", "sin superar las 12 h"],
    ["≥ 6.5 mEq/L", "potassium at or above 6.5 mEq/L"], ["≤ 90 mmHg", "igual o inferior a 90 mmHg"], ["> 4 mg", "do not treat unless it exceeds 4 mg"],
  ]) assert.equal(number(line, quote), "pass", `${line} from "${quote}"`);
  for (const [line, quote] of [
    ["< 250 €", "el importe supere los 250 €"], ["> 40 mg", "must never exceed 40 mg"], ["≤ 4 mg", "do not treat unless it exceeds 4 mg"], ["> 1.800 €", "hasta un tope de 1.800 €"],
    ["< 6.5 mEq/L", "potassium at or above 6.5 mEq/L"],
  ]) assert.equal(number(line, quote), "fail", `${line} from "${quote}"`);
});

test("condition: an arrow keeps an \"if\" only when the condition's own words and numbers stand before it", () => {
  const cell = "72 hours if CrCl ≥ 80 mL/min; avoid block if CrCl < 30 mL/min";
  const lost = (line, evidence) => checkLine(line, evidence).retryTokens;
  assert.deepEqual(lost("CrCl ≥ 80 mL/min → 72 h; < 30 mL/min → avoid block", cell), []);
  assert.deepEqual(lost("CrCl ≥ 80 mL/min → 72 h; avoid block", cell), ["if"], "one condition does not stand for the other");
  assert.deepEqual(lost("Vómitos → parar la infusión", "Parar la infusión si hay vómitos"), []);
  assert.deepEqual(lost("Hay vómitos: parar la infusión", "Parar la infusión si hay vómitos"), ["si"], "a colon states the vomiting");
  assert.deepEqual(lost("Potassium → full recovery", "Give potassium if the ECG changes, for full recovery"), ["if"]);
  assert.deepEqual(lost("Bleeding → stop heparin", "Stop heparin unless bleeding is minor"), ["unless"], "an arrow turns no exception into a rule");
});

test("number: a pace before a time span is a duration, \"2- to 5-fold\" is one range, and ↑ reads as the note's own verb", () => {
  const number = (line, evidence) => checkLine(line, evidence).checks.number;
  assert.equal(number("1 g IV over 10 min", "1 g IV slowly over 10 minutes"), "pass");
  assert.equal(number("fever 5 d", "fever over 5 days"), "fail");
  assert.equal(number("vWF ↑ 2-5-fold", "raising plasma levels 2- to 5-fold"), "pass");
  assert.equal(number("Riesgo ↑ 20 %", "aumenta el riesgo un 20 %"), "pass");
  assert.equal(number("Risk ↓ 20 %", "increases risk by 20 %"), "fail");
  assert.equal(number("Dose ↓ 20 mg", "reduce the dose to 20 mg"), "fail", "a target is not a change");
  assert.equal(number("Risk ↑ 20 %", "a risk of 20 %"), "fail");
});

test("technical terms: a two-letter short form needs its own two words side by side in the note", () => {
  const note = "Triglicéridos de 168 mg/dL. El páncreas queda tapado por gas. Presión arterial de 100/60 mmHg. Una dosis intramuscular de vitamina K. Suero glucosado al 5 %.";
  const terms = sourceTerms(note), extra = line => checkTerms(line, terms).extra;
  assert.deepEqual(extra("TG 168 mg/dL"), ["TG"], "\"tapado por gas\" gives its initials by chance");
  assert.deepEqual(extra("PA 100/60 mmHg; dosis IM; SG al 5 %"), []);
  assert.deepEqual(extra("Fase II, tipo IV"), [], "a Roman numeral is no short form");
  assert.deepEqual(checkTerms("TG 168 mg/dL", sourceTerms(`${note} TG al ingreso.`)).extra, []);
});

test("an order with a condition is told from a ban (ES, EN)", () => {
  for (const text of ["TC con contraste si empeora el dolor; si no, no se hace", "Repeat the CT if the fever returns"]) assert.equal(isConditionalOrder(text), true, text);
  for (const text of ["No repetir la TC si el dolor cede", "Evitar AINE si hay fracaso renal", "Nada de dieta si hay íleo", "Metformina contraindicada si FG < 30", "Solo TC si hay fiebre",
    "Never flush with heparin if platelets fall", "TC con contraste hoy", "", null]) assert.equal(isConditionalOrder(text), false, String(text));
});

// Blind readers of the study sheets: "no recomendada" and "is avoided" stood under a "Never" heading (docs/fold-eval.md).
test("mild advice: \"not recommended\", \"is avoided\" and \"usually stopped\" advise, and a ban beside them still bans (ES + CA + EN)", () => {
  for (const text of ["Aminofilina o teofilina IV: no recomendada por su efecto adverso", "No se recomienda la radiografía de rutina", "Suele suspenderse en el embarazo", "No es recomana en embarassades",
    "Full colonoscopy is avoided because of perforation risk", "usually stopped in pregnancy", "not routinely recommended"]) assert.equal(isMildAdvice(text), true, text);
  for (const text of ["Not recommended in the elderly and must never be given in AKI", "NSAIDs should be avoided", "Evitar AINE", "No administrar potasio", "Nunca suspender", "Stop the infusion", "", null]) assert.equal(isMildAdvice(text), false, String(text));
});

test("an exception is read the same however often it is asked, in every language, and a plain ban has none", () => {
  for (const text of ["Do not give antibiotics; the accepted exception is surgery", "No abrir, salvo orden escrita", "La única excepción es la cirugía", "No s'ha d'obrir, amb una excepció", "Nu se administrează, cu excepția sarcinii", "不得开启，除非有书面许可"])
    assert.deepEqual([1, 2, 3].map(() => hasRuleException(text)), [true, true, true], text);
  for (const text of ["Do not give antibiotics", "No abrir la válvula", "不得开启阀门"]) assert.equal(hasRuleException(text), false, text);
});

test("a \"now\" owes the moment the note counts from, and a line that gives a time or means \"for now\" owes none", () => {
  const before = "After 24 hours the leak has slowed. ";
  assert.equal(undatedNow("Main loss now = evaporation", before), "After 24 hours");
  assert.equal(undatedNow("La pérdida principal es ahora la evaporación", "A partir de las 24 horas la fuga cede. "), "A partir de las 24 horas");
  assert.equal(undatedNow("After 24 h: main loss now = evaporation", before), null);
  assert.equal(undatedNow("No antibiotics for now", before), null);
  assert.equal(undatedNow("Main loss = evaporation", before), null);
  assert.equal(undatedNow("Main loss now = evaporation", "The skin is gone. "), null, "the note gives no moment");
  assert.equal(undatedNow("Main loss now = evaporation", "After 20 patients the unit changed. "), null, "a count is no moment");
});

// Dose limits written with "no": a line that gives the limit was still told it had lost the "no" (docs/fold-eval.md, "no pasar de N").
test("a line that states a limit owes no \"no\" for \"no pasar de N\", and one that gives the bare number still does (ES + EN)", () => {
  const owed = (line, note) => checkLine(line, [{ elementId: "a", quote: note }]);
  for (const [line, note] of [["≤ 40 mg", "no pasar de 40 mg"], ["máximo 40 mg", "no superar 40 mg"], ["≤ 40 mg", "must not exceed 40 mg"], ["≥ 90 mmHg", "no bajar de 90 mmHg"],
    ["≤ 40 mg", "no dar más de 40 mg"], ["≤ 40 mg", "never give more than 40 mg"], ["no pasar de 40 mg", "máximo 40 mg"]]) {
    const read = owed(line, note);
    assert.deepEqual([read.text, read.retryTokens], [line, []], `${line} | ${note}`);
  }
  for (const [line, note] of [["40 mg", "no pasar de 40 mg"], ["≤ 40 mg", "no pasar de 40 mg; no dar en el embarazo"]])
    assert.ok(owed(line, note).retryTokens.includes("no"), `${line} | ${note}`);
});

// Blind readers, notes 55, 58 and 59: right doses and limits printed as "—?" (docs/fold-eval.md).
test("a rate's time, a unit in the plural and a bold limit are read as the note gives them", () => {
  const read = (line, note) => { const { text, retryTokens } = checkLine(line, [{ elementId: "a", quote: note }]); return [text, retryTokens]; };
  for (const [line, note] of [["D5W 10 mL/kg over 1 h", "give D5W: 10 mL/kg in 1 h"], ["0.5-1 units/h", "**0.5 to 1 unit/h**"], ["10 mites/day", "10 mite/day"], ["más de 48 horas", "más de **48 horas**"]])
    assert.deepEqual(read(line, note), [line, []], `${line} | ${note}`);
  assert.equal(read("más de **40 horas** seguidas", "más de 48 horas")[0], `**${NUMBER_GAP}** seguidas`, "both marks stay, or the other shows");
});

// Blind readers, note 59: "Can skip the drip if one meal is missed" and a glucose target stood under "Never".
test("leave to do something and a target are told from a warning", () => {
  for (const text of ["Can skip the drip if one meal is missed", "Se puede desayunar", "Glucose target: 6-10 mmol/L", "Objetivo (UCI): 6-10 mmol/L"]) assert.equal(isLeaveOrTarget(text), true, text);
  for (const text of ["Can cause arrest", "Puede causar parada", "May not drive", "Cannot be mixed", "Never stop the basal insulin"]) assert.equal(isLeaveOrTarget(text), false, text);
});

// Code review of the study sheet checks: true lines refused, and two false ones let through (docs/fold-eval.md).
test("ranges, prices, notice and units are read as the note writes them (ES + CA + EN)", () => {
  const read = (line, note) => { const { text, retryTokens } = checkLine(line, [{ elementId: "a", quote: note }]); return [text, retryTokens]; };
  for (const [line, note] of [
    ["500-1.000 mg", "entre 500 y 1.000 mg"], ["10-20 %", "entre el 10 y el 20 %"], ["10-20 %", "del 10 al 20 %"], ["45-70 €/mes", "de 45 € a 70 € al mes"],
    ["24 h", "24 hores"], ["3 d", "3 dies"], ["Preaviso de 30 días", "Preaviso con 30 días de antelación"],
  ]) assert.deepEqual(read(line, note), [line, []], `${line} | ${note}`);
  for (const [line, note] of [["500-2.000 mg", "entre 500 y 1.000 mg"], ["45-80 €/mes", "de 45 € a 70 € al mes"], ["45-70 €/día", "de 45 € a 70 € al mes"], ["24 d", "24 hores"]])
    assert.notEqual(read(line, note)[0], line, `${line} | ${note}`);
});

test("a number that says which fever or which patient is no limit, and one that caps a dose is", () => {
  const read = (line, note) => checkLine(line, [{ elementId: "a", quote: note }]).text;
  assert.notEqual(read("≤ 38 °C", "Do not give for fever exceeding 38 °C"), "≤ 38 °C");
  assert.equal(read("≤ 40 mg", "Never give a dose exceeding 40 mg"), "≤ 40 mg");
  assert.notEqual(read("> 40 mg", "Never give a dose exceeding 40 mg"), "> 40 mg");
});

test("an exception the note does not make is refused, and one it words another way stands", () => {
  const codes = (line, note) => checkLine(line, note).findings.map(finding => finding.code);
  assert.ok(codes("Never give NSAIDs in asthma except mild cases", "Never give NSAIDs in asthma.").includes("invented_exception"));
  for (const note of ["Never give NSAIDs in asthma, only in mild cases.", "Never give NSAIDs in asthma unless mild."])
    assert.equal(codes("Never give NSAIDs in asthma except mild cases", note).includes("invented_exception"), false, note);
});

test("a short title in the sheet's own language owes no word to a note in another, and one in the note's language does", () => {
  const note = "The nephritic syndrome shows haematuria and hypertension, and the patient needs a biopsy when the kidney fails.";
  const terms = { ...sourceTerms(note), lang: "en" };
  assert.equal(checkTerms("Glomerulonefritis aguda", { ...terms, translated: true }).ok, true);
  assert.equal(checkTerms("Glomerulonephritis", terms).ok, false);
});

// Intent (fold-design.md §4.4): number ranges, mixed thousand/decimal separators, and scaled units stay grounded.
test("number ranges: two-endpoint composition, split peers, failure codes, mixed separators and scaled denominators", () => {
  assert.equal(checkLine("Target MAP 65-80 mmHg.", "Target MAP 65 mmHg; upper ceiling 80 mmHg.").ok, true);
  assert.equal(checkLine("Target MAP >65-80 mmHg.", "Target MAP 65 mmHg; upper ceiling 80 mmHg.").checks.number, "fail");
  assert.equal(checkLine("Target 65-80 mmHg.", "Target 65 mmHg; upper 80 g.").checks.number, "fail");
  assert.equal(checkLine("Target 65-80 mmHg.", "Target 65 mmHg.").checks.number, "fail");

  const rangeDir = checkLine("eGFR >30-44 mL/min.", "eGFR 30-44 mL/min.");
  assert.equal(rangeDir.checks.number, "fail");
  assert.equal(rangeDir.findings[0].code, "direction_mismatch");
  assert.equal(rangeDir.text, "eGFR —?.");

  const rangeUnit = checkLine("Dose 30-44 mcg.", "Dose 30-44 mg.");
  assert.equal(rangeUnit.checks.number, "fail");
  assert.equal(rangeUnit.findings[0].code, "unit_mismatch");

  const rangeInv = checkLine("Dose 30-50 mg.", "Dose 30-44 mg.");
  assert.equal(rangeInv.checks.number, "fail");
  assert.equal(rangeInv.findings[0].code, "invented_number");

  assert.equal(checkLine("Start at 30 mL/min and cap at 44 mL/min.", "eGFR 30-44 mL/min.").ok, true);
  assert.equal(checkLine("Cap at 44 mL/min and start at 30 mL/min.", "eGFR 30-44 mL/min.").ok, true);
  assert.equal(checkLine("Start at 30 mL/min.", "eGFR 30-44 mL/min.").checks.number, "fail");
  assert.equal(checkLine("Start at 30 mL/min and cap at 44 mg.", "eGFR 30-44 mL/min.").checks.number, "fail");
  assert.equal(checkLine("Start at >30 mL/min and cap at 44 mL/min.", "eGFR 30-44 mL/min.").checks.number, "fail");
  assert.equal(checkLine("Start at 30 mL/min and cap at 44 mL/min.", "eGFR >30-44 mL/min.").checks.number, "fail");

  assert.equal(checkLine("Dose 1500.5 mg.", "Dose 1.500,5 mg.").ok, true);
  assert.equal(checkLine("Delta -1500.5 mg.", "Delta -1.500,5 mg.").ok, true);
  assert.equal(checkLine("Dose 15005 mg.", "Dose 1.500,5 mg.").checks.number, "fail");
  assert.equal(checkLine("Dose 1500.5 mg.", "Dose 1,500.5 mg.").ok, true);
  assert.equal(checkLine("Dose 1.5 mg.", "Dose 1,500.5 mg.").checks.number, "fail");
  assert.equal(checkLine("Dose 1500 mg.", "Dose 1,500 mg.").ok, true);
  assert.equal(checkLine("Dose 1.5 mg.", "Dose 1,5 mg.").ok, true);
  assert.equal(checkLine("Dose 15 mg.", "Dose 1,5 mg.").checks.number, "fail");
  assert.equal(checkLine("Concentration 50 mg/100mL.", "Concentration 50 mg/100ml.").ok, true);
  assert.equal(checkLine("eGFR 45 mL/min/1.73m2.", "eGFR 45 mL/min/1.73m².").ok, true);
});

// Intent (fold-design.md §4.4): uncertainty tiers report exact lost/added hedges and never misread "poco frecuente" as high frequency.
test("uncertainty (EN + ES): reports exact findings for certainty upgrades, low/mid-to-high upgrades and high-to-low downgrades", () => {
  const certUp = checkLine("Definitely causes hyperkalemia.", "May cause hyperkalemia.");
  assert.equal(certUp.checks.uncertainty, "fail");
  assert.equal(certUp.findings[0].code, "upgraded_to_certainty");
  assert.deepEqual(certUp.findings[0].missing, ["May"]);
  assert.deepEqual(certUp.findings[0].extra, ["Definitely"]);
  assert.equal(checkLine("Always monitor; may occur.", "May occur; always monitor.").checks.uncertainty, "pass");

  const lowUp = checkLine("Commonly causes rash.", "Rarely causes rash.");
  assert.equal(lowUp.checks.uncertainty, "fail");
  assert.equal(lowUp.findings[0].code, "upgraded_frequency");
  assert.deepEqual(lowUp.findings[0].missing, ["Rarely"]);
  assert.deepEqual(lowUp.findings[0].extra, ["Commonly"]);

  const esLowUp = checkLine("La reacción es frecuente.", "La reacción es poco frecuente.");
  assert.equal(esLowUp.checks.uncertainty, "fail");
  assert.equal(esLowUp.findings[0].code, "upgraded_frequency");
  assert.deepEqual(esLowUp.findings[0].missing, ["poco frecuente"]);
  assert.deepEqual(esLowUp.findings[0].extra, ["frecuente"]);

  const midUp = checkLine("Frequently causes dizziness.", "May cause dizziness.");
  assert.equal(midUp.checks.uncertainty, "fail");
  assert.equal(midUp.findings[0].code, "upgraded_frequency");
  assert.deepEqual(midUp.findings[0].missing, ["May"]);
  assert.deepEqual(midUp.findings[0].extra, ["Frequently"]);
  assert.equal(checkLine("Frequently causes dizziness.", "May cause dizziness; often mild.").checks.uncertainty, "pass");

  const highDown = checkLine("Rarely causes fatigue.", "Usually causes fatigue.");
  assert.equal(highDown.checks.uncertainty, "fail");
  assert.equal(highDown.findings[0].code, "inverted_frequency");
  assert.deepEqual(highDown.findings[0].missing, ["Usually"]);
  assert.deepEqual(highDown.findings[0].extra, ["Rarely"]);
});

// Intent (fold-design.md §4.4): multi-clause negation, two-author citations, extractPolarity, inline fences and evidence validation.
test("payload-loss edge contracts: partial negation loss, two-author citations, extractPolarity, inline fences and validateEvidence", () => {
  const partialNeg = checkLine("Do not give NSAIDs; use opioids.", "Do not give NSAIDs; never use opioids.");
  assert.equal(partialNeg.checks.negation, "fail");
  assert.equal(partialNeg.findings[0].code, "dropped_negation");
  assert.deepEqual(partialNeg.findings[0].missing, ["never"]);

  const twoAuthEv = "Smith & Jones (2024) reported a 20% reduction.";
  assert.equal(checkLine("Smith & Jones (2024): 20% reduction.", twoAuthEv).ok, true);
  const dropTwoAuth = checkLine("20% reduction.", twoAuthEv);
  assert.equal(dropTwoAuth.checks.attribution, "fail");
  assert.deepEqual(dropTwoAuth.findings[0].missing, ["Smith & Jones (2024)"]);
  assert.equal(checkLine("García y López (2023): menor riesgo.", "García y López (2023) hallaron menor riesgo.").ok, true);

  const pol = extractPolarity("Do not stop beta-blocker unless shock.");
  assert.deepEqual(pol.negation.map(t => t.raw), ["Do not"]);
  assert.deepEqual(pol.condition.map(t => t.kind), ["negative_conditional"]);

  const inlineFence = checkFormat("Give ```40 mg``` IV.");
  assert.equal(inlineFence.ok, false);
  assert.equal(inlineFence.sanitized, "Give 40 mg IV.");

  const badUnit = validateEvidence(null, []);
  assert.equal(badUnit.ok, false);
  assert.deepEqual(badUnit.problems, ["unitText must be a string"]);
  const badShape = validateEvidence("Start 40 mg.", [{ quote: "40 mg" }]);
  assert.equal(badShape.ok, false);
  assert.deepEqual(badShape.problems, ["evidence[0]: invalid evidence shape"]);
});

// Intent (fold-design.md §4.4): Glass pins accept text-field objects, enforce digit boundaries, exception subclauses and multi-clause quotes.
test("checkPins: text-field pin objects, digit boundaries, exception subclauses, multi-clause quotes and polarity-checked fuzzy matches", () => {
  assert.equal(checkPins("Start IV furosemide 40 mg.", [{ id: "p1", text: "furosemide 40 mg" }, { id: "p0" }]).ok, true);
  assert.equal(checkPins("Start IV saline.", [{ id: "p1", text: "furosemide 40 mg" }]).ok, false);
  assert.equal(checkPins("Give 40.5 cycles.", ["40"]).ok, false);
  assert.equal(checkPins("Give 40 cycles.", ["40"]).ok, true);

  assert.equal(checkPins("Do not stop beta-blocker unless shock.", ["shock"]).ok, true);
  assert.equal(checkPins("Do not stop beta-blocker unless shock.", ["beta-blocker"]).ok, false);

  assert.equal(checkPins("Give 40 mg IV; check potassium level.", ["Give 40 mg; check potassium"]).ok, true);
  assert.equal(checkPins("Give 40 mg IV.", ["Give 40 mg; check potassium"]).ok, false);
  const flipped = checkPins("Stop beta-blocker abruptly.", [{ id: "p2", quote: "do not stop beta-blocker abruptly" }]);
  assert.equal(flipped.ok, false);
  assert.equal(flipped.findings[0].code, "pin_out_of_fold");
  assert.deepEqual(flipped.findings[0].missing, ["do not stop beta-blocker abruptly"]);
  assert.deepEqual(flipped.outOfFold, [{ id: "p2", quote: "do not stop beta-blocker abruptly" }]);
});

// Intent (fold-design.md §4.4): checkLadderChunk skips empty chunks, forwards valid pins and enforces section grounding, checks and monotonicity.
test("checkLadderChunk: empty chunks, pin forwarding, section grounding/fallback/monotonicity and FOLD_INVALID", async () => {
  let called = 0;
  const emptyRes = await checkLadderChunk(async () => { called += 1; return {}; }, {
    units: [{ elementId: "code-1", kind: "code", raw: true, text: "const x = 1;" }],
    stops: new Map(),
  });
  assert.equal(called, 0);
  assert.deepEqual(emptyRes, { written: [], sections: [], warnings: 0, retried: [] });

  const secId = "heading-sec1";
  const otherSecId = "heading-sec2";
  const u1 = { elementId: "paragraph-u1", kind: "paragraph", sectionId: secId, raw: false, text: "Do not give NSAIDs in severe renal failure." };
  const u2 = { elementId: "paragraph-u2", kind: "paragraph", sectionId: otherSecId, raw: false, text: "Monitor potassium closely during rounds." };
  const h1 = { elementId: secId, kind: "heading", sectionId: secId, raw: false, text: "Renal precautions" };
  const h2 = { elementId: otherSecId, kind: "heading", sectionId: otherSecId, raw: false, text: "Potassium monitoring" };
  const stops = new Map([
    [u1.elementId, { full: u1.text, brief: u1.text }],
    [u2.elementId, { full: u2.text, brief: u2.text }],
    [secId, { takeaway: "Renal precautions", topic: "Renal" }],
    [otherSecId, { takeaway: "Potassium monitoring", topic: "Potassium" }],
  ]);
  const ev = (unit, quote = unit.text) => ({ elementId: unit.elementId, quote, sentence: 0, start: unit.text.indexOf(quote), end: unit.text.indexOf(quote) + quote.length });

  const res = await checkLadderChunk(async () => ({
    written: [{
      elementId: u1.elementId,
      role: "red_flag",
      key: { by: "model", text: "No NSAIDs in renal failure.", evidence: [ev(u1)] },
      takeaway: { by: "model", text: "No NSAIDs in renal failure.", evidence: [ev(u1)] },
      topic: { by: "model", text: "No NSAIDs in renal failure", evidence: [ev(u1)] },
    }],
    sections: [
      {
        elementId: "heading-unknown",
        takeaway: { by: "model", text: "Unknown", evidence: [ev(u1)] },
        topic: { by: "model", text: "Unknown", evidence: [ev(u1)] },
      },
      {
        elementId: secId,
        takeaway: { by: "model", text: "Monitor potassium closely.", evidence: [ev(u2)] },
        topic: { by: "model", text: "Give NSAIDs in renal failure.", evidence: [ev(u1)] },
      },
      {
        elementId: secId,
        takeaway: { by: "model", text: "No NSAIDs in renal failure.", evidence: [ev(u1)] },
        topic: { by: "model", text: "No NSAIDs in renal failure.", evidence: [ev(u1)] },
      },
      {
        elementId: otherSecId,
        takeaway: { by: "model", text: "Monitor potassium.", evidence: [ev(u2)] },
        topic: { by: "model", text: "Monitor potassium closely during rounds.", evidence: [ev(u2)] },
      },
    ],
  }), {
    units: [h1, u1, h2, u2],
    stops,
    pins: [
      { elementId: u1.elementId, quote: "severe renal failure" },
      { elementId: "missing-unit", quote: "ignored" },
      { elementId: u1.elementId, quote: "   " },
    ],
    sectionIds: [secId, otherSecId],
  });

  assert.equal(res.written.length, 1);
  assert.equal(res.written[0].checks.pins, "fail");
  assert.equal(res.sections.length, 2);
  assert.deepEqual(res.sections[0], {
    elementId: secId,
    takeaway: { by: "author", text: "Renal precautions" },
    topic: { by: "author", text: "Renal" },
  });
  assert.equal(res.sections[1].topic.text, "Monitor potassium.");
  assert.ok(res.warnings >= 2);

  await assert.rejects(
    checkLadderChunk(async () => ({ written: [], sections: [] }), { units: [u1], stops }),
    error => error.code === "FOLD_INVALID",
  );
});

// Intent (study-sheets language guard): detectLanguage and isWrongLanguage identify EN/ES/CA/RO/ZH function words,
// diacritics, elisions and Han thresholds while leaving short, ambiguous or shared-word lines unflagged.
test("detectLanguage and isWrongLanguage: EN/ES/CA/RO/ZH lexicons, morphology, thresholds and shared-word guards", () => {
  assert.equal(detectLanguage(null), null);
  assert.equal(detectLanguage("the"), null);

  const checkPairs = (lang, words) => {
    for (let i = 0; i < words.length; i += 2) {
      const pair = i + 1 < words.length ? `${words[i]} ${words[i + 1]}` : `${words[i]} ${words[0]}`;
      assert.equal(detectLanguage(pair), lang, `${lang} pair: ${pair}`);
    }
  };
  checkPairs("en", [
    "the", "and", "with", "without", "from", "before", "after", "when", "unless", "only",
    "never", "should", "must", "within", "between", "during", "while", "into", "upon", "under",
    "above", "below", "first", "each", "both", "other", "than", "that", "this", "these",
    "those", "which", "where", "what", "does", "not", "for", "are", "was", "were",
    "have", "has", "had", "may", "can", "give", "avoid", "until", "once",
  ]);
  checkPairs("es", [
    "los", "las", "del", "una", "unos", "unas", "para", "con", "sin", "por",
    "como", "pero", "más", "menos", "según", "desde", "hasta", "hacia", "tras", "ante",
    "bajo", "sobre", "durante", "mediante", "mientras", "cuando", "donde", "quien", "cual", "salvo",
    "excepto", "siempre", "nunca", "jamás", "solo", "sólo", "únicamente", "también", "tampoco", "está",
    "están", "este", "esta", "estos", "estas", "puede", "pueden", "debe", "deben", "cada",
    "todo", "toda", "todos", "todas", "antes", "después", "frente", "sino", "su", "sus",
  ]);
  checkPairs("ca", [
    "els", "dels", "als", "pel", "pels", "amb", "sense", "més", "menys", "segons",
    "fins", "sota", "durant", "quan", "llevat", "tret", "excepte", "sempre", "mai", "només",
    "únicament", "també", "tampoc", "estan", "aquest", "aquesta", "aquests", "aquestes", "poden", "cal",
    "abans", "després", "davant", "dins", "fora",
  ]);
  for (const caMorph of ["però", "mitjançant", "està", "perquè"]) {
    assert.equal(detectLanguage(`${caMorph} the`), "ca", `ca morph+lex: ${caMorph}`);
  }
  checkPairs("ro", [
    "sau", "dar", "pentru", "prin", "unde", "doar", "numai", "este", "sunt", "poate",
    "trebuie", "acest", "fiecare", "toate", "asupra", "peste",
  ]);
  for (const roMorph of [
    "și", "fără", "până", "după", "înainte", "când", "dacă", "decât",
    "niciodată", "întotdeauna", "această", "acești", "toți", "între", "către", "împotriva",
  ]) {
    assert.equal(detectLanguage(`${roMorph} the`), "ro", `ro morph+lex: ${roMorph}`);
  }

  assert.equal(detectLanguage("'the' 'and'"), "en");
  assert.equal(detectLanguage("infusion action"), null);
  assert.equal(detectLanguage("action reactions"), "en");
  assert.equal(detectLanguage("acción reacciones"), "es");
  assert.equal(detectLanguage("niño dosis"), null);
  assert.equal(detectLanguage("¿niño?"), "es");
  assert.equal(detectLanguage("¡señal!"), "es");
  assert.equal(detectLanguage("l'aigua d'or"), "ca");
  assert.equal(detectLanguage("n'hi s'obre"), "ca");
  assert.equal(detectLanguage("m'agrada t'espera"), "ca");
  assert.equal(detectLanguage("col·legi acció"), "ca");
  assert.equal(detectLanguage("accions pàgina"), "ca");
  assert.equal(detectLanguage("febră tusă"), "ro");
  assert.equal(detectLanguage("înaintea ședinței"), "ro");
  assert.equal(detectLanguage("剂量调整"), "zh");
  assert.equal(detectLanguage("剂量调"), null);
  assert.equal(detectLanguage("剂量调整 alpha beta gamma delta epsilon zeta eta theta iota"), "zh");
  assert.equal(detectLanguage("剂量调整 alpha beta gamma delta epsilon zeta eta theta iota kappa"), null);
  assert.equal(detectLanguage("the and with without niño", new Set()), "en");
  assert.equal(detectLanguage("the and with without los las para", new Set()), null);
  assert.equal(detectLanguage("the and", new Set(["the"])), null);

  assert.equal(isWrongLanguage("the patient should not stop", ""), false);
  assert.equal(isWrongLanguage(null, "es"), false);
  assert.equal(isWrongLanguage("剂 alpha beta gamma delta epsilon zeta", "zh"), true);
  assert.equal(isWrongLanguage("剂量 alpha beta gamma delta epsilon zeta", "zh"), false);
  assert.equal(isWrongLanguage("剂 alpha beta gamma delta epsilon", "zh"), false);
  assert.equal(isWrongLanguage("no in of to at by on an is as", "zh"), false);
});

// Intent (fold-design.md §4.4): extractNumbers canonicalizes all supported units, LaTeX math, rates, ordinals and spelled numerals.
test("extractNumbers: unit aliases, LaTeX commands/wrappers, rates, price spans, ordinals, decimal formats and spelled numbers", () => {
  const unitCases = [
    ["mmhg", "mmHg"], ["cmh2o", "cmH2O"], ["kpa", "kPa"], ["bpm", "bpm"], ["lpm", "lpm"],
    ["mcg", "mcg"], ["µg", "mcg"], ["μg", "mcg"], ["ug", "mcg"],
    ["mg", "mg"], ["milligram", "mg"], ["milligrams", "mg"], ["miligramo", "mg"], ["miligramos", "mg"],
    ["kg", "kg"], ["ng", "ng"], ["pg", "pg"], ["g", "g"],
    ["ml", "mL"], ["milliliter", "mL"], ["milliliters", "mL"], ["millilitre", "mL"], ["millilitres", "mL"], ["mililitro", "mL"], ["mililitros", "mL"],
    ["dl", "dL"], ["µl", "mcL"], ["μl", "mcL"], ["ul", "mcL"], ["l", "L"],
    ["mmol", "mmol"], ["µmol", "mcmol"], ["μmol", "mcmol"], ["umol", "mcmol"], ["mol", "mol"],
    ["meq", "mEq"], ["mosm", "mOsm"], ["ui", "UI"], ["iu", "UI"], ["u", "U"],
    ["m²", "m2"], ["m2", "m2"], ["%", "%"], ["‰", "‰"],
    ["ms", "ms"], ["minutos", "min"], ["minuto", "min"], ["minutes", "min"], ["minute", "min"], ["minuts", "min"], ["minut", "min"], ["mins", "min"], ["min", "min"],
    ["segundos", "s"], ["segundo", "s"], ["seconds", "s"], ["second", "s"], ["secs", "s"], ["sec", "s"], ["seg", "s"], ["s", "s"],
    ["horas", "h"], ["hora", "h"], ["hores", "h"], ["hours", "h"], ["hour", "h"], ["hrs", "h"], ["hr", "h"], ["h", "h"],
    ["días", "d"], ["día", "d"], ["dias", "d"], ["dia", "d"], ["dies", "d"], ["days", "d"], ["day", "d"], ["d", "d"],
    ["semanas", "wk"], ["semana", "wk"], ["weeks", "wk"], ["week", "wk"], ["wks", "wk"], ["wk", "wk"], ["sem", "wk"], ["setmanes", "wk"], ["setmana", "wk"],
    ["meses", "mo"], ["mes", "mo"], ["mesos", "mo"], ["months", "mo"], ["month", "mo"], ["mo", "mo"],
    ["años", "yr"], ["año", "yr"], ["anys", "yr"], ["years", "yr"], ["year", "yr"], ["yrs", "yr"], ["yr", "yr"],
    ["€", "€"], ["eur", "€"], ["$", "$"], ["usd", "$"], ["£", "£"], ["°c", "°C"], ["°f", "°F"],
    ["cm", "cm"], ["mm", "mm"], ["km", "km"], ["m", "m"],
    ["kcal", "kcal"], ["kj", "kJ"], ["j", "J"],
    ["ghz", "GHz"], ["mhz", "MHz"], ["khz", "kHz"], ["hz", "Hz"],
    ["gb", "GB"], ["mb", "MB"], ["kb", "KB"],
  ];
  for (const [raw, canonical] of unitCases) {
    const [tok] = extractNumbers(`5 ${raw}`);
    assert.equal(tok?.unit, canonical, `unit ${raw}`);
  }
  assert.equal(extractNumbers("60 mL/min/1.73m²")[0].unit, "mL/min/1.73m2");
  assert.equal(extractNumbers("60 mL/min/1.73m2")[0].unit, "mL/min/1.73m2");
  assert.equal(extractNumbers("2 units/h")[0].unit, "U/h");
  assert.equal(extractNumbers("2 unidades/h")[0].unit, "U/h");
  assert.equal(extractNumbers("2 unitats/h")[0].unit, "U/h");
  assert.equal(extractNumbers("5 mg/2.5mL")[0].unit, "mg/2.5mL");
  assert.equal(extractNumbers("2 tablets/day")[0].unit, "tablet/d");

  assert.equal(extractNumbers("$$\\le 10\\,\\text{mg}$$")[0].direction, "≤");
  assert.equal(extractNumbers("$\\leq 10\\;\\textrm{mg}$")[0].direction, "≤");
  assert.equal(extractNumbers("$\\leqslant 10\\:\\textup{mg}$")[0].direction, "≤");
  assert.equal(extractNumbers("$\\ge 10\\ \\textnormal{mg}$")[0].direction, "≥");
  assert.equal(extractNumbers("$\\geq 10\\!\\mathrm{mg}$")[0].direction, "≥");
  assert.equal(extractNumbers("$\\geqslant 10\\quad\\mathup{mg}$")[0].direction, "≥");
  assert.equal(extractNumbers("$\\lt 10\\qquad\\mathit{mg}$")[0].direction, "<");
  assert.equal(extractNumbers("$\\gt 10\\mathsf{mg}$")[0].direction, ">");
  assert.equal(extractNumbers("$5\\,\\mu\\mbox{g}$")[0].unit, "mcg");
  assert.equal(extractNumbers("$5\\upmu\\operatorname{g}$")[0].unit, "mcg");
  assert.equal(extractNumbers("$5\\micro g$")[0].unit, "mcg");
  assert.equal(extractNumbers("$38^\\circ\\text{C}$")[0].unit, "°C");
  assert.equal(extractNumbers("$38^{\\circ}\\text{C}$")[0].unit, "°C");
  assert.equal(extractNumbers("$38\\degree C$")[0].unit, "°C");
  assert.equal(extractNumbers("$60\\text{ mL/min/1.73m}^2$")[0].unit, "mL/min/1.73m2");
  assert.equal(extractNumbers("$60\\text{ mL/min/1.73m}^{2}$")[0].unit, "mL/min/1.73m2");
  assert.deepEqual(extractNumbers("$10\\pm 2\\%$").map(t => [t.value, t.unit]), [[10, null], [2, "%"]]);
  assert.equal(extractNumbers("$10\\mp 2\\times 3\\cdot 4$").map(t => t.value).join(","), "10,2,3,4");
  assert.equal(extractNumbers("$\\left(5\\text{ mg}\\right)$")[0].value, 5);
  assert.equal(extractNumbers("==40 mg== and **20 mg** and 2**3").map(t => t.value).join(","), "40,20,2,3");

  assert.equal(extractNumbers("Infuse 5 mcg por kg por minuto.")[0].unit, "mcg/kg/min");
  assert.equal(extractNumbers("2 doses a day; 1 dose an hour before incision.")[0].unit, "dose/d");
  assert.equal(extractNumbers("10 mg al día siguiente")[0].unit, "mg");
  assert.equal(extractNumbers("45 € a 70 €/mes")[0].high, 70);
  assert.equal(extractNumbers("45 € a 70 €/mes")[0].unit, "€/mo");
  assert.deepEqual(extractNumbers("5 por ciento, 6 per cent, 7 percent").map(t => t.unit), ["%", "%", "%"]);
  for (const ord of ["primeros días", "primeras horas", "últimos días", "últimas semanas", "siguientes días", "próximos meses", "primers dies", "últimes hores", "següents dies"]) {
    assert.ok(extractNumbers(`7 ${ord}`)[0].unit !== null, ord);
  }

  assert.equal(extractNumbers("−1.234,56 mg")[0].value, -1234.56);
  assert.equal(extractNumbers("1,234.56 mg")[0].value, 1234.56);
  assert.equal(extractNumbers("1,234 mg")[0].value, 1234);
  assert.equal(extractNumbers("1,5 mg")[0].value, 1.5);
  assert.equal(extractNumbers("1.234.567 mg")[0].value, 1234567);
  assert.equal(extractNumbers("500-1.000 mg")[0].high, 1000);
  assert.equal(extractNumbers("1.500 mg")[0].dotted, 1500);

  const spelledPairs = [
    ["un", 1], ["una", 1], ["uno", 1], ["primer", 1], ["primero", 1], ["primera", 1],
    ["dos", 2], ["tres", 3], ["cuatro", 4], ["cinco", 5], ["seis", 6], ["siete", 7], ["ocho", 8], ["nueve", 9], ["diez", 10],
    ["once", 11], ["doce", 12], ["quince", 15], ["veinte", 20], ["treinta", 30], ["cuarenta", 40],
    ["one", 1], ["first", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9], ["ten", 10],
    ["eleven", 11], ["twelve", 12], ["fifteen", 15], ["twenty", 20], ["thirty", 30], ["forty", 40],
  ];
  for (const [word, val] of spelledPairs) {
    assert.equal(extractNumbers(`Give ${word} mg`, { includeSpelled: true })[0]?.value, val, word);
  }
  assert.equal(extractNumbers("minus five °C", { includeSpelled: true })[0].value, -5);
  assert.equal(extractNumbers("negative three °C", { includeSpelled: true })[0].value, -3);
  assert.equal(extractNumbers("menos dos °C", { includeSpelled: true })[0].value, -2);
  assert.deepEqual(extractNumbers("twenty five mg and treinta y dos mg and point five mg", { includeSpelled: true }), []);
  assert.equal(extractNumbers("at least one dose", { includeSpelled: true })[0].value, 1);
  assert.equal(extractNumbers("six or more stools", { includeSpelled: true })[0].also, "≥");
  assert.deepEqual(extractNumbers("at least first dose", { includeSpelled: true }), []);
});

// Intent (fold-design.md §4.4): every EN/ES/CA verbal limit phrase maps to its exact comparator direction.
test("extractNumbers: all EN/ES/CA verbal limit phrases and wordLimit contextual bounds", () => {
  const verbalCases = [
    ["not greater than or equal to", "<"], ["no mayor o igual que", "<"], ["no igual o mayor que", "<"],
    ["no mayor o igual a", "<"], ["no igual o mayor a", "<"], ["no como mínimo", "<"], ["no al menos", "<"], ["not at least", "<"],
    ["not less than or equal to", ">"], ["no menor o igual que", ">"], ["no igual o menor que", ">"],
    ["no menor o igual a", ">"], ["no igual o menor a", ">"], ["no como máximo", ">"], ["not at most", ">"],
    ["no por debajo de", "≥"], ["not fewer than", "≥"], ["no fewer than", "≥"], ["not less than", "≥"],
    ["no less than", "≥"], ["no inferior a", "≥"], ["no menor que", "≥"], ["no menor de", "≥"], ["no menos de", "≥"],
    ["not below", "≥"], ["never below", "≥"], ["never less than", "≥"], ["nunca menos de", "≥"], ["nunca por debajo de", "≥"], ["not under", "≥"],
    ["no por encima de", "≤"], ["not greater than", "≤"], ["no greater than", "≤"], ["not more than", "≤"], ["no more than", "≤"],
    ["no superior a", "≤"], ["no mayor que", "≤"], ["no mayor de", "≤"], ["no más de", "≤"],
    ["not above", "≤"], ["not over", "≤"], ["never more than", "≤"], ["never above", "≤"], ["never over", "≤"],
    ["not go above", "≤"], ["not go over", "≤"], ["never go above", "≤"], ["never go over", "≤"],
    ["not go below", "≥"], ["never go below", "≥"], ["not be more than", "≤"], ["not be less than", "≥"],
    ["nunca más de", "≤"], ["nunca por encima de", "≤"],
    ["greater than or equal to", "≥"], ["equal to or greater than", "≥"], ["equal to or above", "≥"], ["at or above", "≥"],
    ["igual o superior a", "≥"], ["superior o igual a", "≥"], ["mayor o igual que", "≥"], ["igual o mayor que", "≥"],
    ["mayor o igual a", "≥"], ["igual o mayor a", "≥"], ["hasta un mínimo de", "≥"], ["un mínimo de", "≥"], ["mínimo de", "≥"],
    ["como mínimo", "≥"], ["al menos", "≥"], ["a minimum of", "≥"], ["minimum of", "≥"], ["at least", "≥"],
    ["less than or equal to", "≤"], ["equal to or less than", "≤"], ["equal to or below", "≤"], ["at or below", "≤"],
    ["igual o inferior a", "≤"], ["inferior o igual a", "≤"], ["menor o igual que", "≤"], ["igual o menor que", "≤"],
    ["menor o igual a", "≤"], ["igual o menor a", "≤"], ["no podrá exceder de", "≤"], ["no exceder de", "≤"],
    ["sin exceder de", "≤"], ["sin superar", "≤"], ["hasta un máximo de", "≤"], ["un máximo de", "≤"], ["máximo de", "≤"],
    ["como máximo", "≤"], ["como mucho", "≤"], ["a lo sumo", "≤"], ["not exceeding", "≤"], ["not to exceed", "≤"],
    ["a maximum of", "≤"], ["maximum of", "≤"], ["at most", "≤"], ["up to", "≤"], ["hasta", "≤"],
    ["por encima de", ">"], ["greater than", ">"], ["higher than", ">"], ["more than", ">"],
    ["superior a", ">"], ["mayor que", ">"], ["mayor de", ">"], ["más de", ">"], ["above", ">"], ["over", ">"],
    ["por debajo de", "<"], ["inferior a", "<"], ["fewer than", "<"], ["less than", "<"],
    ["lower than", "<"], ["menor que", "<"], ["menor de", "<"], ["menos de", "<"], ["below", "<"], ["under", "<"],
    ["fins a un mínim de", "≥"], ["un mínim de", "≥"], ["mínim de", "≥"],
    ["fins a un màxim de", "≤"], ["un màxim de", "≤"], ["màxim de", "≤"],
  ];
  for (const [phrase, dir] of verbalCases) {
    assert.equal(extractNumbers(`${phrase} 10 mg`)[0]?.direction, dir, phrase);
  }
  assert.equal(extractNumbers("a las 8 h")[0].also, undefined);
  assert.equal(extractNumbers("por encima de las 3 horas")[0].also, ">");
  assert.equal(extractNumbers("un tope de 40 mg")[0].also, "≤");
  assert.equal(extractNumbers("capped at 40 mg")[0].also, "≤");
  assert.equal(extractNumbers("si baja de 65 mmHg")[0].also, "<");
  assert.equal(extractNumbers("no baja de 65 mmHg")[0].also, "≥");
  assert.equal(extractNumbers("antes de las 24 h")[0].also, undefined);
  assert.equal(extractNumbers("antes de 48 h")[0].also, "<");
  assert.equal(extractNumbers("antes de los 7 días")[0].also, "<");
  assert.equal(extractNumbers("40 mg a lo sumo")[0].also, "≤");
  assert.equal(extractNumbers("40 mg at least")[0].also, "≥");
  assert.equal(extractNumbers("40 mg (min)")[0].also, "≥");
  assert.equal(extractNumbers("40 mg at most 50 mg")[0].also, undefined);
});

// Intent (fold-design.md §4.4): every scope lexicon synonym and case-sensitive acronym resolves to its canonical group and kind.
test("extractPayload scope lexicons: EN/ES/CA populations, legal parties, jurisdictions, platforms and acronyms", () => {
  const groups = [
    ["population", "pregnancy", ["embarazo", "embarazada", "embarazadas", "gestación", "gestante", "gestantes", "pregnancy", "pregnant", "gestation", "gestational"]],
    ["population", "lactation", ["lactancia", "lactation", "breastfeeding"]],
    ["population", "pediatric", ["pediatría", "pediátrico", "pediátrica", "pediátricos", "pediátricas", "niños", "niño", "niña", "niñas", "infantil", "infantiles", "pediatrics", "pediatric", "paediatrics", "paediatric", "children", "child"]],
    ["population", "neonatal", ["neonatos", "neonato", "neonatal", "lactantes", "lactante", "neonates", "neonate", "infants", "infant"]],
    ["population", "elderly", ["adultos mayores", "adulto mayor", "geriátrico", "geriátrica", "ancianos", "anciano", "ancianas", "anciana", "older adults", "elderly", "geriatric"]],
    ["population", "renal", ["insuficiencia renal", "enfermedad renal crónica", "enfermedad renal", "hemodiálisis", "diálisis", "nefrópatas", "nefrópata", "renal", "hemodialysis", "dialysis", "kidney", "CKD", "ERC", "ESRD", "AKI", "IRA"]],
    ["population", "hepatic", ["insuficiencia hepática", "hepáticos", "hepáticas", "hepático", "hepática", "cirrosis", "liver failure", "cirrhosis", "hepatic", "liver"]],
    ["population", "immunocompromised", ["inmunocomprometidos", "inmunocomprometido", "inmunodeprimidos", "inmunodeprimido", "immunocompromised", "immunosuppressed"]],
    ["population", "obesity", ["obesidad", "obesos", "obeso", "obesa", "obesity", "obese"]],
    ["population", "diabetic", ["diabéticos", "diabético", "diabética", "diabetes", "diabetic"]],
    ["population", "adult", ["adultos", "adulto", "adults", "adult"]],
    ["party", "tenant", ["arrendatario", "arrendataria", "inquilino", "inquilina", "tenant", "lessee"]],
    ["party", "landlord", ["arrendador", "arrendadora", "propietario", "propietaria", "landlord", "lessor"]],
    ["party", "buyer", ["comprador", "compradora", "buyer", "purchaser"]],
    ["party", "seller", ["vendedor", "vendedora", "seller", "vendor"]],
    ["party", "employer", ["empleador", "empleadora", "employer"]],
    ["party", "employee", ["trabajador", "trabajadora", "empleado", "empleada", "employee"]],
    ["party", "borrower", ["deudor", "deudora", "prestatario", "borrower"]],
    ["party", "lender", ["acreedor", "acreedora", "prestamista", "lender"]],
    ["jurisdiction", "spain", ["españa", "spain"]],
    ["jurisdiction", "eu", ["unión europea", "european union", "europeo", "europea", "european", "EU", "UE"]],
    ["jurisdiction", "us", ["estados unidos", "united states", "ee.uu.", "eeuu", "u.s.a.", "u.s.", "usa", "US"]],
    ["jurisdiction", "uk", ["reino unido", "united kingdom", "UK"]],
    ["jurisdiction", "linux", ["linux"]], ["jurisdiction", "macos", ["macos"]], ["jurisdiction", "windows", ["windows"]],
    ["jurisdiction", "ios", ["ios"]], ["jurisdiction", "android", ["android"]],
  ];
  for (const [kind, canonical, terms] of groups) {
    for (const term of terms) {
      const scopes = extractPayload(`Rule for ${term} protocol.`).scope;
      assert.ok(scopes.some(s => s.canonical === canonical && s.kind === kind), `${term} -> ${kind}:${canonical}`);
    }
  }
  assert.deepEqual(extractPayload("Give us the protocol.").scope, []);
});

// Intent (study-sheets ban guards): exceptions, conditional orders, mild advice, permissions, targets, ban headings and undated "now" are classified cleanly.
test("hasRuleException, isConditionalOrder, isMildAdvice, isLeaveOrTarget, isBanLabel and undatedNow", () => {
  assert.equal(hasRuleException(null), false);
  for (const phrase of [
    "excepción", "excepciones", "exception", "exceptions", "excepció", "excepcions",
    "excepție", "excepția", "excepții", "excepțiile", "exceptând", "decât dacă", "doar dacă", "numai dacă", "cu excepția",
    "salvo que", "salvo si", "salvo cuando", "salvo", "excepto si", "excepto cuando", "excepto", "exceptuando", "a menos que",
    "solo si", "sólo si", "solo cuando", "sólo cuando", "únicamente si", "únicamente cuando",
    "except if", "except when", "except", "unless", "only when", "only if",
    "a menys que", "llevat de", "llevat del", "llevat dels", "llevat que", "llevat si",
    "tret de", "tret del", "tret dels", "tret que", "tret si", "excepte si", "excepte quan", "excepte", "exceptuant",
    "només si", "només quan", "除非休克", "例外情况", "休克除外",
  ]) {
    assert.equal(hasRuleException(`Stop beta-blocker ${phrase} shock.`), true, phrase);
  }
  assert.equal(hasRuleException("Avoid NSAIDs in renal failure."), false);

  assert.equal(isConditionalOrder(null), false);
  assert.equal(isConditionalOrder("Give 1.5 mg if pain worsens; otherwise hold."), true);
  assert.equal(isConditionalOrder("Nada de aspirina si fiebre."), false);
  assert.equal(isConditionalOrder("Res de gel si febre."), false);
  assert.equal(isConditionalOrder("Nothing by mouth if sedated."), false);
  assert.equal(isConditionalOrder("Only start oxygen if hypoxic."), false);
  assert.equal(isConditionalOrder("Do not start if stable."), false);

  assert.equal(isMildAdvice(null), false);
  for (const mild of [
    "No se recomienda en pacientes estables.", "No están aconsejados de rutina.",
    "No es recomana en casos lleus.", "No aconsellat de rutina.",
    "Not routinely recommended in mild disease.", "Not advised routinely.",
    "Is generally avoided in stable adults.", "Are usually withheld before elective surgery.",
    "Usually stopped on the morning of surgery.", "Se suelen suspender antes de cirugía.",
    "S'eviten en pacients estables.", "Suelen retirarse antes de la prueba.",
    "No suele usarse en urgencias.", "Not usually given orally.", "Usually not needed.",
  ]) {
    assert.equal(isMildAdvice(mild), true, mild);
  }
  for (const ban of [
    "Usually avoided; never give in shock.", "Not recommended; must stop immediately.",
    "Se suele evitar; prohibido en gestación.", "No se recomienda; contraindicado en niños.",
    "Usually stopped; avoid in liver failure.", "No suele darse; no se debe usar.",
  ]) {
    assert.equal(isMildAdvice(ban), false, ban);
  }

  assert.equal(isLeaveOrTarget(null), false);
  for (const ok of [
    "  Can resume diet after 6 h.", "May repeat once.", "Se puede dar con comida.",
    "Se pueden combinar.", "Es pot repetir als 30 min.", "Se poate administra oral.",
    "MAP target (mmHg): 65-75.", "Goal: SpO2 94%.", "Objetivo: PAS > 90.", "Objectiu: glucèmia 6-10.",
  ]) {
    assert.equal(isLeaveOrTarget(ok), true, ok);
  }
  for (const notLeave of [
    "Can not resume.", "Can only give IV.", "Se puede no dar.",
    "Can cause arrest.", "May lead to shock.", "Can trigger spasm.", "May precipitate coma.",
    "Can provoke bleeding.", "May mask fever.", "Can kill rapidly.", "May be fatal.", "Can be lethal.",
    "Se puede causar paro.", "Es pot provocar hipotensió.", "Se puede desencadenar arritmia.",
    "Se puede precipitar crisis.", "Se puede enmascarar sepsis.", "Se puede matar al paciente.",
    "This long description exceeding forty characters target: 65.",
  ]) {
    assert.equal(isLeaveOrTarget(notLeave), false, notLeave);
  }

  assert.equal(isBanLabel(null), false);
  for (const label of [
    "Nunca", "Jamás", "Never", "Mai", "Prohibido", "Forbidden", "Evitar", "Avoid",
    "Restricciones", "Errores", "Mistakes", "Pitfalls", "Traps", "Trampas", "Paranys",
    "Precaución", "Caution", "Cuidado", "Compte", "Peligro", "Perill", "Dangers",
    "Qué no hacer", "Cuándo no", "Quan no", "What not to give", "When not", "Who not",
    "No hacer", "No fer", "Do not", "Don'ts", "Contraindications",
  ]) {
    assert.equal(isBanLabel(label), true, label);
  }
  assert.equal(isBanLabel("Dosing schedule"), false);

  assert.equal(undatedNow("The main loss is now by evaporation.", "After 24 hours the leak slows."), "After 24 hours");
  assert.equal(undatedNow("La pérdida es ahora por evaporación.", "Tras los primeros 3 días cambia."), "Tras los primeros 3 días");
  assert.equal(undatedNow("La pèrdua és ara per evaporació.", "Passades 48 hores canvia."), "Passades 48 hores");
  assert.equal(undatedNow("Pierderea este acum prin evaporare.", "După 12 h scade."), "După 12 h");
  assert.equal(undatedNow("The main loss is now at 48 h.", "After 24 hours the leak slows."), null);
  assert.equal(undatedNow("Keep stable for now.", "After 24 hours the leak slows."), null);
  assert.equal(undatedNow("Mantener por ahora.", "Tras 24 horas baja."), null);
  assert.equal(undatedNow("Mantenir per ara.", "Després de 24 hores baixa."), null);
  assert.equal(undatedNow("Păstrați deocamdată.", "După 24 ore scade."), null);
  assert.equal(undatedNow("The loss is now lower.", "After 5 mg it drops."), null);
});

// Intent (fold-design.md §4.4): isRedFlag detects forbidden actions, dose caps and boxed warnings across EN/ES/CA without false positives.
test("isRedFlag and extractPolarity: command, forbidden-action, dose-limit and negated-contraindication boundaries", () => {
  assert.equal(isRedFlag(null), false);
  for (const flag of [
    "- Do not stop abruptly.", "1. Don't give intravenously.", "Don’t mix solutions.",
    "No se debe administrar en shock.", "No combinar con nitratos.", "No suspender bruscamente.",
    "No prescribir en embarazo.", "No recomendar de rutina.", "No dar en ayunas.",
    "No s'ha d'administrar en xoc.", "No han de barrejar-se.", "No suspendre sobtadament.",
    "No prescriure en gestació.", "No recomanar en infants.", "No donar per via IV.",
    "Must not be given orally.", "Should not be combined.", "Not administered with heparin.",
    "Do not use in asthma.", "Not for use in infants.", "Maximum daily dose 4 g.",
    "Dosis máxima 4 g.", "Dosi màxima 4 g.", "Máx. 40 mg.", "Never exceed 40 mg.",
    "Sin sobrepasar 40 mg.", "Black-box warning.", "Recuadro negro.", "Requadre negre.",
    "Advertencia renal.", "Advertència hepàtica.", "Warning: check potassium.",
    "No cardioselectivos contraindicados en asma.", "Prohibido en gestación.", "Evítese en lactancia.",
    "Eviteu en gestació.", "Prohibits en menors.",
  ]) {
    assert.equal(isRedFlag(flag), true, flag);
  }
  for (const benign of [
    "Do not worry about mild flushing.", "Don't panic if transient.", "Do not hesitate to call.",
    "No se debe a infección.", "Early warning score ≥ 5.",
    "No contraindications known.", "Sin contraindicaciones absolutas.", "Sense cap contraindicació.",
    "No hay contraindicaciones.", "Monitor heart rate every 4 h.",
  ]) {
    assert.equal(isRedFlag(benign), false, benign);
  }
  assert.deepEqual(extractPolarity(null), { negation: [], restriction: [], condition: [] });
  const pol = extractPolarity("Unless shock, only monitor.");
  assert.deepEqual(pol.negation, []);
  assert.equal(pol.restriction.length, 1);
  assert.equal(pol.condition[0].kind, "negative_conditional");
});

// Intent (study-sheets technical terms): sourceTerms, checkTerms and isMedicalText handle unit arrays, morphology, formulas, compounds and acronyms.
test("sourceTerms, checkTerms and isMedicalText: morphology, formulas, compounds, acronyms and cross-language rules", () => {
  assert.equal(isMedicalText([{ text: "No drug words here." }, { text: "Give 10 mg IV." }]), true);
  assert.equal(isMedicalText("Severe sepsis with cardiomegaly."), true);
  assert.equal(isMedicalText("Hemograma general sin otros hallazgos."), false);
  assert.equal(isMedicalText("Prórroga tácita, usucapión, novación, subrogación y caducidad."), false);
  assert.equal(isMedicalText(null), false);

  const note = [
    "Cardioselective beta-blockers have reversible contractile motility and metabolic effects.",
    "Severe bradicardico response with hyperglycemia and serum kalemia; monitor \\text{HCO}_3, PaO2, FiO2, SpO2, EtCO2 and NSAIDs.",
    "Electrocardiogram and echocardiography during intravenous infusion; diabetic ketoacidosis and severe sepsis.",
    "Cardio pathy from toxic exposure; arterial tetanies, bacterièmies and hyperreflexes occur.",
  ].join(" ");
  const terms = sourceTerms(note);

  assert.equal(terms.acronyms.has("HCO3"), true);
  assert.equal(terms.acronyms.has("O2"), true);
  assert.equal(terms.acronyms.has("CO2"), true);
  assert.equal(terms.acronyms.has("NSAID"), true);
  assert.equal(terms.acronyms.has("EC"), true);
  assert.equal(terms.acronyms.has("IV"), true);
  assert.equal(terms.acronyms.has("DKA"), true);

  const morph = sourceTerms("Cardioselective reversible contractile stability metabolic renal body auto cardiomyopathy bradicardico.");
  for (const word of [
    "cardioselectivity", "reversibility", "contractility", "stable", "metabolically", "renally",
    "cardiomyopathies", "bradicardica", "bradicardicos", "bradicardicas", "bradicardico",
  ]) {
    assert.equal(morph.vocab.has(word), true, `expected vocab ${word}`);
  }
  assert.equal(morph.vocab.has("bodies"), false);
  assert.equal(morph.vocab.has("auta"), false);

  for (const okLine of [
    "Cardioselectivity, reversibility, contractility, motile gut, metabolically active, renally cleared.",
    "Bradicardica and bradicardicos responses; hyperkalemia grounded by hyper- + kalemia.",
    "Cardiopathy grounded by adjacent words; tetany, bacteriemia and hyperreflex grounded by plural stems.",
    "Monitor HCO3, O2, CO2, NSAID, EC, IV and DKA.",
    "Check hemograma, diagnosis, prognosis, dose.",
  ]) {
    const res = checkTerms(okLine, terms);
    assert.equal(res.ok, true, `${okLine} -> ${JSON.stringify(res.extra)}`);
  }

  // Minimal 3-word source avoids vocabulary/initials collisions with ACRONYM_SKIP entries.
  const minimalTerms = sourceTerms("Monitor serum creatinine.");
  const skipOk = checkTerms(
    "AND NOT FOR THE SIN CON POR LAS LOS DEL UNA QUE SON MAS MIN MAX EUR USD II III IV VI VII VIII IX XI XII.",
    minimalTerms,
  );
  assert.equal(skipOk.ok, true, JSON.stringify(skipOk.extra));
  assert.equal(checkTerms("Monitor COPD.", minimalTerms).ok, false);

  const bad = checkTerms("Avoid amiodarone and amiodarone causing bradycardia and COPD.", terms);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.extra, ["bradycardia", "COPD"]);
  assert.equal(bad.findings[0].code, "ungrounded_term");

  assert.equal(checkTerms("Evitar la taquicardia severa para los pacientes sin pulso.", terms).ok, true);
  assert.equal(checkTerms("Taquicardia", { ...terms, translated: true }).ok, true);
  assert.equal(checkTerms("Taquicardia", { ...terms, translated: false }).ok, false);
  assert.equal(checkTerms(null, note).ok, true);
});

// Intent (fold-design.md §4.4 + study-sheets): checkLadderChunk re-asks wrong-language replies, retries lost payload and enforces markdown/format rules.
test("checkLadderChunk and retryWords: outLang re-ask, payload retry and fallback, markdown author lines and markup fail", async () => {
  assert.deepEqual(retryWords([{ lost: ["never", "never"], added: ["after"] }, { lost: ["only"], added: [] }]), {
    lost: ["never", "only"],
    added: ["after"],
  });
  assert.deepEqual(retryWords([{ lost: [], added: [] }]), {});

  const uEs = {
    elementId: "paragraph-es1",
    kind: "paragraph",
    sectionId: "heading-s1",
    raw: false,
    text: "Nunca suspender los betabloqueantes de forma brusca en los pacientes con cardiopatía.",
    markdown: "Nunca suspender los **betabloqueantes** de forma brusca en los pacientes con cardiopatía.",
  };
  const hEs = { elementId: "heading-s1", kind: "heading", sectionId: "heading-s1", raw: false, text: "Betabloqueantes" };
  const stopsEs = new Map([
    [uEs.elementId, { full: uEs.text, brief: "Nunca suspender los betabloqueantes bruscamente." }],
    [hEs.elementId, { brief: "Betabloqueantes" }],
  ]);
  const evEs = quote => ({ elementId: uEs.elementId, quote, sentence: 0, start: uEs.text.indexOf(quote), end: uEs.text.indexOf(quote) + quote.length });

  const langAsks = [];
  const langRes = await checkLadderChunk(async retry => {
    langAsks.push(retry);
    if (!retry) {
      return {
        written: [{
          elementId: uEs.elementId,
          role: "red_flag",
          key: { by: "model", text: "Never stop the beta-blockers abruptly before discharge.", evidence: [evEs(uEs.text)] },
          takeaway: { by: "model", text: "Never stop the beta-blockers.", evidence: [evEs(uEs.text)] },
          topic: { by: "model", text: "Never stop", evidence: [evEs(uEs.text)] },
        }],
      };
    }
    return {
      written: [{
        elementId: uEs.elementId,
        role: "red_flag",
        key: { by: "model", text: "Nunca suspender los betabloqueantes bruscamente.", evidence: [evEs(uEs.text)] },
        takeaway: { by: "model", text: "Nunca suspender betabloqueantes.", evidence: [evEs(uEs.text)] },
        topic: { by: "model", text: "Nunca suspender", evidence: [evEs(uEs.text)] },
      }],
    };
  }, { units: [hEs, uEs], stops: stopsEs, sectionIds: [hEs.elementId], outLang: "es" });
  assert.deepEqual(langAsks, [null, { [uEs.elementId]: { lang: "es" } }]);
  assert.equal(langRes.written[0].key.text, "Nunca suspender los betabloqueantes bruscamente.");

  const enUnit = { elementId: "paragraph-en1", kind: "paragraph", sectionId: "heading-s1", raw: false, text: "Never stop the beta-blockers abruptly during routine care." };
  const enStops = new Map([[enUnit.elementId, { full: enUnit.text, brief: enUnit.text }]]);
  const sameAsks = [];
  await checkLadderChunk(async retry => {
    sameAsks.push(retry);
    return {
      written: [{
        elementId: enUnit.elementId,
        role: "red_flag",
        key: { by: "model", text: "Never stop the beta-blockers during care.", evidence: [{ elementId: enUnit.elementId, quote: enUnit.text, sentence: 0, start: 0, end: enUnit.text.length }] },
        takeaway: { by: "model", text: "Never stop beta-blockers.", evidence: [{ elementId: enUnit.elementId, quote: enUnit.text, sentence: 0, start: 0, end: enUnit.text.length }] },
        topic: { by: "model", text: "Never stop", evidence: [{ elementId: enUnit.elementId, quote: enUnit.text, sentence: 0, start: 0, end: enUnit.text.length }] },
      }],
    };
  }, { units: [enUnit], stops: enStops, outLang: "es" });
  assert.deepEqual(sameAsks, [null]);

  const retryAsks = [];
  const retryRes = await checkLadderChunk(async retry => {
    retryAsks.push(retry);
    if (!retry) {
      return {
        written: [
          { elementId: hEs.elementId, role: "claim", key: { by: "author", text: "Betabloqueantes" }, takeaway: { by: "author", text: "Betabloqueantes" }, topic: { by: "author", text: "Betabloqueantes" } },
          { elementId: uEs.elementId, role: "invalid_role", key: { by: "author", text: "Nunca" }, takeaway: { by: "author", text: "Nunca" }, topic: { by: "author", text: "Nunca" } },
          {
            elementId: uEs.elementId,
            role: "red_flag",
            key: { by: "model", text: "Suspender los betabloqueantes bruscamente.", evidence: [evEs(uEs.text)] },
            takeaway: { by: "model", text: "<b>Nunca</b> suspender betabloqueantes.", evidence: [evEs(uEs.text)] },
            topic: { by: "author", text: "**betabloqueantes**" },
          },
          { elementId: uEs.elementId, role: "red_flag", key: { by: "author", text: "Nunca" }, takeaway: { by: "author", text: "Nunca" }, topic: { by: "author", text: "Nunca" } },
        ],
        sections: [
          { elementId: hEs.elementId, takeaway: { by: "author", text: "Bad" }, topic: { by: "author", text: "Bad" } },
          { elementId: hEs.elementId, takeaway: { by: "author", text: "Dup" }, topic: { by: "author", text: "Dup" } },
        ],
      };
    }
    return null;
  }, { units: [hEs, uEs], stops: stopsEs, sectionIds: [hEs.elementId] });
  assert.equal(retryAsks.length, 2);
  assert.deepEqual(retryRes.retried, [uEs.elementId]);
  assert.equal(retryRes.written[0].checks.format, "fail");
  assert.equal(retryRes.written[0].key.by, "author");
  assert.deepEqual(retryRes.sections, [{
    elementId: hEs.elementId,
    takeaway: { by: "author", text: "Betabloqueantes" },
    topic: { by: "author", text: "Betabloqueantes" },
  }]);
});

// Intent (fold-design.md §4.4): checkMonotonic demotes topic, checkPins guards exception subclauses and fuzzy overlap, and checkFormat strips all injection forms.
test("checkMonotonic, checkPins and checkFormat edge contracts", () => {
  const monoNoBrief = checkMonotonic({
    full: "Monitor potassium closely during rounds today.",
    key: "Monitor serum potassium closely during morning rounds every day.",
    takeaway: "Monitor potassium closely during rounds today.",
    topic: "Monitor potassium closely during rounds today and tomorrow.",
  });
  assert.equal(monoNoBrief.ok, false);
  assert.deepEqual(monoNoBrief.demoted, ["key", "topic"]);
  assert.equal(monoNoBrief.stops.key, "Monitor potassium closely during rounds today.");
  assert.equal(monoNoBrief.stops.topic, "Monitor potassium closely during rounds today.");
  assert.equal(monoNoBrief.findings[1].code, "over_lower_stop");
  assert.equal(monoNoBrief.findings[1].action, "demote");
  assert.equal(checkMonotonic(null).ok, true);

  assert.equal(checkPins("Monitor potassium.", null).ok, true);
  assert.equal(checkPins("Monitor potassium.", ["", "   "]).ok, true);
  assert.equal(checkPins("Do not give aspirin unless no bleeding.", ["bleeding"]).ok, false);
  assert.equal(checkPins("No dar aspirina salvo si shock.", ["shock"]).ok, true);
  assert.equal(checkPins("No dar aspirina salvo si no shock.", ["shock"]).ok, false);
  assert.equal(checkPins("Reduce metformin dose in severe renal impairment.", ["Reduce metformin dose with severe impairment"]).ok, true);
  assert.equal(checkPins("Reduce metformin dose in mild hepatic impairment.", ["Reduce metformin dose with severe renal failure"]).ok, false);
  assert.equal(checkPins("Reduce oral metformin in clinic.", ["Reduce metformin"]).ok, false);
  assert.equal(checkPins("Give más de 8 mmol/L.", ["8 mmol/L"]).ok, true);
  assert.equal(checkPins("Give menos de 8 mmol/L.", ["más de 8 mmol/L"]).ok, false);
  assert.equal(checkPins("Give -40 mg and 40/min and x40.", ["40"]).ok, false);

  // Insert "oral" so the pin is not a direct substring and fuzzy matching depends on stopwords staying excluded from the 3-token floor.
  for (const stopword of [
    "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "en", "por", "para", "con", "que",
    "es", "son", "se", "su", "sus", "como", "lo", "le", "les",
    "els", "dels", "als", "amb", "com",
    "the", "an", "of", "to", "in", "for", "on", "at", "by", "with", "that", "this", "is", "are", "was", "were",
    "be", "been", "being", "as", "and", "or", "it", "its", "from",
  ]) {
    assert.equal(
      checkPins(`Reduce oral ${stopword} metformin daily.`, [`Reduce ${stopword} metformin`]).ok,
      false,
      `stopword should not count toward 3-token fuzzy pin floor: ${stopword}`,
    );
  }

  const upCert = checkLine("Always causes fever.", "May cause fever.");
  assert.equal(upCert.findings[0].class, "uncertainty");
  assert.equal(upCert.findings[0].code, "upgraded_to_certainty");
  assert.equal(upCert.findings[0].action, "retry");
  assert.match(upCert.findings[0].message, /May/i);
  const dropUnc = checkLine("Causes fever.", "May cause fever.");
  assert.equal(dropUnc.findings[0].code, "dropped_uncertainty");
  assert.match(dropUnc.findings[0].message, /May/i);
  const lowToHigh = checkLine("Usually causes fever.", "Rarely causes fever.");
  assert.equal(lowToHigh.findings[0].code, "upgraded_frequency");
  assert.deepEqual(lowToHigh.findings[0].missing, ["Rarely"]);
  assert.deepEqual(lowToHigh.findings[0].extra, ["Usually"]);
  const midToHigh = checkLine("Frequently causes fever.", "May cause fever.");
  assert.equal(midToHigh.findings[0].code, "upgraded_frequency");
  const highToLow = checkLine("Rarely causes fever.", "Frequently causes fever.");
  assert.equal(highToLow.findings[0].code, "inverted_frequency");
  assert.equal(checkLine("Frequently causes fever.", "Rarely or frequently causes fever.").checks.uncertainty, "pass");
  assert.equal(checkLine("Rarely causes fever.", "Rarely or frequently causes fever.").checks.uncertainty, "pass");

  const partialNeg = checkLine("Do not give aspirin; give heparin.", "Do not give aspirin; never give heparin.");
  assert.equal(partialNeg.findings[0].code, "dropped_negation");
  assert.match(partialNeg.findings[0].message, /2 negated clauses/);
  const invNeg = checkLine("Never give aspirin.", "Give aspirin.");
  assert.equal(invNeg.findings[0].code, "invented_negation");
  const invExc = checkLine("Give aspirin except shock.", "Give aspirin.");
  assert.equal(invExc.findings[0].code, "invented_exception");
  assert.equal(checkLine("Give aspirin except shock.", "Give aspirin only in pain.").checks.negation, "pass");

  const briefObj = { by: "author", text: "Do not give aspirin." };
  const malformedRes = checkLine({ by: "model", text: 42 }, undefined, { brief: briefObj, retryAvailable: false });
  assert.equal(malformedRes.ok, false);
  assert.equal(malformedRes.fallback, "brief");
  assert.deepEqual(malformedRes.resolved, briefObj);
  const selfEv = checkLine({
    by: "model",
    text: "Never give aspirin.",
    evidence: [{ elementId: "p-1", quote: "Do not give aspirin.", sentence: 0, start: 0, end: 20 }],
  }, undefined, { unitText: "Do not give aspirin." });
  assert.equal(selfEv.ok, true);

  assert.equal(checkFormat(null).ok, true);
  for (const [bad, expectedText] of [
    ["![alt](https://example.test/a.png)", "alt"],
    ["[label](https://example.test)", "label"],
    ["stray ]( link", "stray link"],
    ["ok <script>alert(1)</script> end", "ok end"],
    ["ok <style>body{}</style> end", "ok end"],
    ["ok <div>block</div> <span>inline</span> end", "ok block inline end"],
    ["ok <img src=x onerror=1", "ok"],
    ["visit https://example.test and ftp://host/a and file:///etc/hosts", "visit and and"],
    ["click javascript:alert(1) and vbscript:msgbox(1) and data:text/html,hi", "click and and"],
    ["line\n```js\ncode\n```", "line code"],
    ["inline ~~~ fence", "inline fence"],
  ]) {
    const res = checkFormat(bad);
    assert.equal(res.ok, false, bad);
    assert.equal(res.findings[0].code, "unsafe_format", bad);
    assert.equal(res.sanitized, expectedText, bad);
    assert.equal(checkFormat(res.sanitized).ok, true, `sanitized ${bad}`);
  }
});
