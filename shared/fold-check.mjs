// Payload-loss checker for `omarkie/fold` v1 (fold-design.md §4.4).
// Pure, deterministic checks on model lines vs evidence quotes across 7 ES/EN/CA payload classes
// plus Glass pins, size-ladder monotonicity, and format/injection stripping.

import {
  CHECK_CLASSES,
  evidenceFits,
  isAuthorText,
  isEvidence,
  isFoldLine,
  isRole,
  NUMBER_GAP,
} from "./fold-format.mjs";

export { NUMBER_GAP };

export const PAYLOAD_CLASSES = Object.freeze([
  "negation",
  "restriction",
  "condition",
  "uncertainty",
  "number",
  "scope",
  "attribution",
]);

const BOUND_L = "(?<![\\p{L}\\p{N}_])";
const BOUND_R = "(?![\\p{L}\\p{N}_])";
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseAlt = list =>
  [...list].sort((a, b) => b.length - a.length).map(item => escapeRe(item).replace(/\\ /g, "\\s+")).join("|");
const wordRegex = (list, flags = "giu") => new RegExp(`${BOUND_L}(?:${phraseAlt(list)})${BOUND_R}`, flags);

function foldAscii(text) {
  return String(text ?? "").normalize("NFC").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

function normalizeSpace(text) {
  return String(text ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

export function countWords(text) {
  if (typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let count = 0;
  for (const token of trimmed.split(/\s+/u)) {
    if (/[\p{L}\p{N}]/u.test(token)) count += 1;
  }
  return count;
}

function lineText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.text === "string") return value.text;
  return "";
}

function collectMatches(text, regex) {
  const results = [];
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    results.push({ raw: match[0], index: match.index, end: match.index + match[0].length, groups: match });
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return results;
}

// --- 1. Negation lexicons (ES + EN + CA) ---
const NEGATION_PLAIN = [
  // Multi-word English first
  "do not", "does not", "did not", "must not", "should not", "will not", "would not", "could not", "can not", "may not",
  // Contractions (ASCII and curly apostrophe handled via normalization below)
  "don't", "doesn't", "didn't", "won't", "wouldn't", "can't", "couldn't", "shouldn't", "mustn't",
  "isn't", "aren't", "wasn't", "weren't", "haven't", "hasn't", "hadn't", "needn't", "shan't",
  // Single-word EN
  "cannot", "never", "without", "neither", "nor", "none", "avoid", "prohibit", "prohibited", "forbid", "forbidden", "absence", "not", "no",
  // ES
  "nunca", "jamás", "ningún", "ninguno", "ninguna", "ningunos", "ningunas", "tampoco", "sin",
  "evitar", "evite", "evítese", "prohibido", "prohibida", "prohibidos", "prohibidas", "prohíbe", "ausencia", "ni",
  // CA
  "mai", "ningú", "tampoc", "enlloc", "eviteu", "eviti", "prohibits", "prohibides", "prohibeix", "absència",
];
const NEGATION_EXCEPTION = [
  "salvo", "excepto", "excluyendo", "exceptuando",
  "except", "excluding",
  "excepte", "llevat de", "llevat del", "llevat dels", "tret de", "tret del", "tret dels", "exceptuant", "excloent",
];
// Catalan "sense" (without) is also an English noun and verb: it negates only with words after it and no English
// word beside it ("sense dolor", never "a sense of", "makes sense", "in this sense, the").
const SENSE_CA = "(?<!(?<![\\p{L}])(?:a|an|the|this|that|any|some|common|no|of|in|makes?|made|making|to|can|could|may|patients?|they|you|we|clinical)\\s+)"
  + "sense(?=\\s+[\\p{L}\\p{N}\"'«“])(?!\\s+(?:of|that|the|and|or|in|is|was|it|to|for|when|as|by|with|this|an)(?![\\p{L}]))";
// Catalan "cap" (no, none) is also "head", so it needs a clinical noun, "dels/de les" or a set phrase, and it adds
// nothing to a clause already negated ("no hi ha cap risc" is one negation).
const CAP_CA = "(?<!(?<![\\p{L}])(?:no|sense|mai|ni)(?![\\p{L}])[^.;:!?\\n]{0,60})"
  + "cap\\s+(?:dels|de\\s+les|cas|manera|moment|pacients?|persona|contra-?indicaci[oó]|evid[eè]ncia|difer[eè]ncia|risc|efecte|benefici|tractament|f[aà]rmac|medicament|estudi|assaig|dosi|canvi|signe|s[ií]mptoma|prova|motiu|altr[ea]|d['’]ells|d['’]elles)";
const NEGATION_PLAIN_RE = new RegExp(
  `${BOUND_L}(?:${phraseAlt(NEGATION_PLAIN)}|non-[\\p{L}]+|${SENSE_CA}|${CAP_CA})${BOUND_R}`,
  "giu",
);
const NEGATION_EXCEPTION_RE = wordRegex(NEGATION_EXCEPTION);
const CONTRAINDICATION_RE = new RegExp(
  `${BOUND_L}(?:contra-?indicad[\\p{L}]*|contra-?indicaci[oó](?:n|ns|nes)?|contra-?indicat[\\p{L}]*|contraindi(?:can?|quen))${BOUND_R}`,
  "giu",
);

function extractNegation(text, suppressedSpans = [], saidAt = []) {
  const normalized = text.replace(/’/g, "'");
  const isSuppressed = m => suppressedSpans.some(([s, e]) => m.index >= s && m.end <= e) || saidAt.some(at => m.index <= at && at < m.end);
  const out = [];
  for (const m of collectMatches(normalized, CONTRAINDICATION_RE)) {
    out.push({ raw: m.raw, kind: "contraindication", index: m.index });
  }
  for (const m of collectMatches(normalized, NEGATION_PLAIN_RE)) {
    if (isSuppressed(m)) continue;
    out.push({ raw: m.raw, kind: "negation", index: m.index });
  }
  for (const m of collectMatches(normalized, NEGATION_EXCEPTION_RE)) {
    if (isSuppressed(m)) continue;
    out.push({ raw: m.raw, kind: "exception", index: m.index });
  }
  out.sort((a, b) => a.index - b.index);
  return out.map(({ raw, kind }) => ({ raw, kind }));
}

// --- 2. Restriction lexicons (ES + EN + CA) ---
const RESTRICTION_EXCLUSIVITY = [
  "tan solo", "tan sólo", "únicamente", "exclusivamente", "solamente", "solo", "sólo", "estrictamente",
  "exclusively", "solely", "only", "strictly",
  "només", "tan sols", "únicament", "exclusivament", "solament", "estrictament",
];
const RESTRICTION_UNIVERSALITY = [
  "en todos los casos", "invariablemente", "obligatoriamente",
  "in all cases", "every time", "invariably", "mandatory", "always",
  "en tots els casos", "invariablement", "obligatòriament",
];
const RESTRICTION_EXCL_RE = wordRegex(RESTRICTION_EXCLUSIVITY);
// Exclude "siempre que" / "siempre y cuando" and "sempre que" / "sempre i quan" (conditionals, not universality).
const RESTRICTION_UNIV_RE = new RegExp(
  `${BOUND_L}(?:${phraseAlt(RESTRICTION_UNIVERSALITY)}|siempre(?!\\s+(?:que|y\\s+cuando)${BOUND_R})|sempre(?!\\s+(?:que|i\\s+quan)${BOUND_R}))${BOUND_R}`,
  "giu",
);

function extractRestriction(text) {
  const out = [];
  for (const m of collectMatches(text, RESTRICTION_EXCL_RE)) {
    out.push({ raw: m.raw, kind: "exclusivity", index: m.index });
  }
  for (const m of collectMatches(text, RESTRICTION_UNIV_RE)) {
    out.push({ raw: m.raw, kind: "universality", index: m.index });
  }
  out.sort((a, b) => a.index - b.index);
  return out.map(({ raw, kind }) => ({ raw, kind }));
}

// --- 3. Condition lexicons (ES + EN + CA) ---
const CONDITION_NEGATIVE = [
  "a menos que", "salvo que", "salvo si", "salvo cuando", "excepto si", "excepto cuando", "en ausencia de", "si no",
  "in the absence of", "except if", "except when", "if not", "unless",
  "a menys que", "llevat que", "tret que", "llevat si", "tret si", "excepte si", "excepte quan", "en absència",
];
const CONDITION_POSITIVE = [
  "siempre y cuando", "siempre que", "en caso de que", "en caso de", "con tal de que", "en presencia de", "cuando", "mientras", "si",
  "in the presence of", "provided that", "as long as", "in case of", "in case", "whenever", "only if", "even if", "when", "if",
  "sempre i quan", "sempre que", "en cas", "amb la condició que", "en presència", "quan", "mentre",
];
const CONDITION_NEG_RE = wordRegex(CONDITION_NEGATIVE);
const CONDITION_POS_RE = wordRegex(CONDITION_POSITIVE);
const TEMPORAL_BEFORE_RE = wordRegex([
  "before", "prior to", "in advance", "advance notice", "prior notice",
  "antes", "antes de", "antes del", "de antelación", "con antelación", "antelación", "preaviso",
  "previo a", "previo al", "previa a", "previa al", "previos a", "previos al", "previas a", "previas al",
  "abans", "d'antelació", "d’antelació", "amb antelació", "antelació", "preavís",
  "previ a", "previ al", "prèvia a", "prèvia al", "previs a", "previs al", "prèvies a", "prèvies al",
]);
// "Preaviso con 30 días de antelación" sets one time, said twice.
const NOTICE_LEAD_RE = new RegExp(`${BOUND_L}(?:preaviso|preavís)\\s+(?:(?:de|con|amb)\\s+)?[^.,;:\\n]{0,40}?\\s(?:de|con|amb|d['’])?\\s*$`, "iu");
const TEMPORAL_AFTER_RE = wordRegex([
  "after", "upon completion of", "at the end of",
  "después", "despues", "después de", "después del", "despues de", "despues del",
  "posterior a", "posterior al", "posteriores a", "posteriores al", "luego de", "luego del", "tras",
  "al finalizar", "al terminar", "al concluir",
  "una vez transcurridos", "una vez transcurrido", "una vez transcurridas", "una vez transcurrida",
  "després", "posteriors a", "posteriors al", "en finalitzar", "un cop transcorreguts", "un cop transcorregut",
  "un cop transcorregudes", "un cop transcorreguda",
]);

// Questions ask for a condition rather than asserting one. Existing condition leads must open their clause.
const CLAUSE_OPEN_RE = /(?:^|[.;:!?¿(\n])\s*$/u;
const isQuestionClause = (text, m) => text.slice(m.end).match(/\.(?!\d)|[;!?\n]/u)?.[0] === "?";
const isQuestionLead = (text, m) => CLAUSE_OPEN_RE.test(text.slice(0, m.index)) && isQuestionClause(text, m);

function extractConditionWithSpans(text) {
  const negMatches = collectMatches(text, CONDITION_NEG_RE);
  const posMatches = collectMatches(text, CONDITION_POS_RE).filter(pos =>
    !negMatches.some(neg => pos.index >= neg.index && pos.end <= neg.end),
  );
  const token = (kind, question = isQuestionLead) => m => ({ raw: m.raw, kind, index: m.index, end: m.end, ...(question(text, m) ? { question: true } : {}) });
  const out = [
    ...negMatches.map(token("negative_conditional")), ...posMatches.map(token("conditional")),
    ...collectMatches(text, TEMPORAL_BEFORE_RE).filter(m => !NOTICE_LEAD_RE.test(text.slice(0, m.index))).map(token("temporal_before", isQuestionClause)),
    ...collectMatches(text, TEMPORAL_AFTER_RE).map(token("temporal_after", isQuestionClause)),
  ];
  out.sort((a, b) => a.index - b.index);
  return out;
}

// --- 4. Uncertainty / frequency lexicons (ES + EN + CA) ---
const UNCERTAINTY_LOW = [
  "poco frecuente", "en ocasiones", "a veces", "excepcionalmente", "excepcional", "raramente", "infrecuentes", "infrecuente",
  "ocasionalmente", "ocasionales", "ocasional", "improbable", "raros", "raras", "raro", "rara",
  "infrequently", "infrequent", "occasionally", "occasional", "sometimes", "uncommon", "unlikely", "rarely", "rare", "seldom",
  "poc freqüents", "poc freqüent", "poques vegades", "de vegades", "a vegades", "en ocasions", "excepcionalment", "rarament",
  "infreqüents", "infreqüent", "ocasionalment", "ocasionals", "rars", "és rar", "molt rar", "rares",
];
const UNCERTAINTY_MID = [
  "aproximadamente", "potencialmente", "posiblemente", "posibilidad", "posibles", "posible", "potenciales", "potencial",
  "podrían", "podría", "pueden", "puede", "tal vez", "quizás", "quizá", "sugieren", "sugiere", "apoyan", "apoya",
  "orienta", "sospechoso", "sospecha", "aprox",
  "approximately", "potentially", "possibly", "possible", "potential", "suspected", "suggests", "suggest",
  "supports", "support", "roughly", "perhaps", "approx", "might", "could", "maybe", "may", "can",
  "aproximadament", "potencialment", "possiblement", "possibilitat", "possibles", "potencials", "podrien", "podria", "poden", "pot",
  "potser", "suggereixen", "suggereix", "recolzen", "recolza", "sospitós", "sospitosa", "sospita",
];
const UNCERTAINTY_HIGH = [
  "por lo general", "en general", "frecuentemente", "habitualmente", "probablemente", "generalmente", "típicamente",
  "comúnmente", "a menudo", "frecuentes", "frecuente", "habituales", "habitual", "probables", "probable",
  "comunes", "común", "típico", "típica", "suelen", "suele",
  "frequently", "frequent", "commonly", "common", "usually", "typically", "generally", "probably", "probable",
  "likely", "often", "tends", "tend",
  // Bare "sol" is left out: it is also the sun.
  "per regla general", "generalment", "freqüentment", "habitualment", "probablement", "típicament", "comunament", "sovint",
  "freqüents", "freqüent", "habituals", "comuns", "comú", "comuna", "típic", "solen", "sol ser", "se sol", "es sol",
];
const UNCERTAINTY_CERTAINTY = [
  "con seguridad", "con certeza", "definitivamente", "invariablemente", "inevitablemente", "seguramente",
  "confirman", "confirma", "demuestran", "demuestra", "garantizan", "garantiza", "inevitable",
  "definitely", "invariably", "inevitably", "certainly", "guarantees", "guarantee", "confirms", "confirm",
  "proves", "prove", "always", "inevitable",
  "amb seguretat", "amb certesa", "definitivament", "invariablement", "inevitablement", "confirmen", "demostren", "demostra",
  "garanteixen", "garanteix",
];
const UNCERTAINTY_LOW_RE = wordRegex(UNCERTAINTY_LOW);
const UNCERTAINTY_MID_RE = wordRegex(UNCERTAINTY_MID);
const UNCERTAINTY_HIGH_RE = wordRegex(UNCERTAINTY_HIGH);
const UNCERTAINTY_CERT_RE = new RegExp(
  `${BOUND_L}(?:${phraseAlt(UNCERTAINTY_CERTAINTY)}|siempre(?!\\s+(?:que|y\\s+cuando)${BOUND_R})|sempre(?!\\s+(?:que|i\\s+quan)${BOUND_R}))${BOUND_R}`,
  "giu",
);
const NEGATED_MODAL_PREFIX_RE = new RegExp(`${BOUND_L}(?:no|not|nunca|never|jamás|mai)\\s+$`, "iu");

function extractUncertainty(text) {
  const out = [];
  const lowMatches = collectMatches(text, UNCERTAINTY_LOW_RE);
  const midMatches = collectMatches(text, UNCERTAINTY_MID_RE);
  const highMatches = collectMatches(text, UNCERTAINTY_HIGH_RE);
  const certMatches = collectMatches(text, UNCERTAINTY_CERT_RE);

  const isNegatedBefore = index => NEGATED_MODAL_PREFIX_RE.test(text.slice(Math.max(0, index - 16), index));

  for (const m of lowMatches) {
    if (isNegatedBefore(m.index)) continue;
    out.push({ raw: m.raw, tier: "low", index: m.index, end: m.end });
  }
  for (const m of midMatches) {
    if (isNegatedBefore(m.index)) continue;
    if (/^(?:can|could|may)$/iu.test(m.raw) && /^(?:\s+not|['’]t)(?![\p{L}\p{N}_])/iu.test(text.slice(m.end))) continue;
    out.push({ raw: m.raw, tier: "mid", index: m.index, end: m.end });
  }
  for (const m of highMatches) {
    // Avoid "frecuente" inside "poco frecuente"
    if (lowMatches.some(low => m.index >= low.index && m.end <= low.end)) continue;
    if (isNegatedBefore(m.index)) continue;
    out.push({ raw: m.raw, tier: "high", index: m.index, end: m.end });
  }
  for (const m of certMatches) {
    if (isNegatedBefore(m.index)) continue;
    out.push({ raw: m.raw, tier: "certainty", index: m.index, end: m.end });
  }
  out.sort((a, b) => a.index - b.index);
  return out.map(({ raw, tier }) => ({ raw, tier }));
}

// --- 5. Number + unit + direction extraction (ES + EN + CA) ---
const UNIT_CANONICAL = new Map([
  // Pressure / vitals
  ["mmhg", "mmHg"],
  ["cmh2o", "cmH2O"],
  ["kpa", "kPa"],
  ["bpm", "bpm"],
  ["lpm", "lpm"],
  // Simple mass / volume / molar / activity / area
  ["mcg", "mcg"],
  ["µg", "mcg"],
  ["μg", "mcg"],
  ["ug", "mcg"],
  ["mg", "mg"],
  ["milligram", "mg"], ["milligrams", "mg"], ["miligramo", "mg"], ["miligramos", "mg"],
  ["kg", "kg"],
  ["ng", "ng"],
  ["pg", "pg"],
  ["g", "g"],
  ["ml", "mL"],
  ["milliliter", "mL"], ["milliliters", "mL"], ["millilitre", "mL"], ["millilitres", "mL"], ["mililitro", "mL"], ["mililitros", "mL"],
  ["dl", "dL"],
  ["µl", "mcL"],
  ["μl", "mcL"],
  ["ul", "mcL"],
  ["l", "L"],
  ["mmol", "mmol"],
  ["µmol", "mcmol"],
  ["μmol", "mcmol"],
  ["umol", "mcmol"],
  ["mol", "mol"],
  ["meq", "mEq"],
  ["mosm", "mOsm"],
  ["ui", "UI"],
  ["iu", "UI"],
  ["u", "U"],
  ["1.73m²", "1.73m2"],
  ["1.73m2", "1.73m2"],
  ["m²", "m2"],
  ["m2", "m2"],
  // Percent
  ["%", "%"],
  ["‰", "‰"],
  // Time
  ["ms", "ms"],
  ["minutos", "min"],
  ["minuto", "min"],
  ["minutes", "min"],
  ["minute", "min"],
  ["minuts", "min"],
  ["minut", "min"],
  ["mins", "min"],
  ["min", "min"],
  ["segundos", "s"],
  ["segundo", "s"],
  ["seconds", "s"],
  ["second", "s"],
  ["secs", "s"],
  ["sec", "s"],
  ["seg", "s"],
  ["s", "s"],
  ["horas", "h"],
  ["hora", "h"],
  ["hores", "h"],
  ["hours", "h"],
  ["hour", "h"],
  ["hrs", "h"],
  ["hr", "h"],
  ["h", "h"],
  ["días", "d"],
  ["día", "d"],
  ["dias", "d"],
  ["dia", "d"],
  ["dies", "d"],
  ["days", "d"],
  ["day", "d"],
  ["d", "d"],
  ["semanas", "wk"],
  ["semana", "wk"],
  ["weeks", "wk"],
  ["week", "wk"],
  ["wks", "wk"],
  ["wk", "wk"],
  ["sem", "wk"],
  ["setmanes", "wk"],
  ["setmana", "wk"],
  ["meses", "mo"],
  ["mes", "mo"],
  ["mesos", "mo"],
  ["months", "mo"],
  ["month", "mo"],
  ["mo", "mo"],
  ["años", "yr"],
  ["año", "yr"],
  ["anys", "yr"],
  ["years", "yr"],
  ["year", "yr"],
  ["yrs", "yr"],
  ["yr", "yr"],
  // Currency / temperature / length / data
  ["€", "€"],
  ["eur", "€"],
  ["$", "$"],
  ["usd", "$"],
  ["£", "£"],
  ["°c", "°C"],
  ["°f", "°F"],
  ["cm", "cm"],
  ["mm", "mm"],
  ["km", "km"],
  ["m", "m"],
  ["kcal", "kcal"],
  ["kj", "kJ"],
  ["j", "J"],
  ["ghz", "GHz"],
  ["mhz", "MHz"],
  ["khz", "kHz"],
  ["hz", "Hz"],
  ["gb", "GB"],
  ["mb", "MB"],
  ["kb", "KB"],
]);

const UNIT_KEYS_SORTED = [...UNIT_CANONICAL.keys()].sort((a, b) => b.length - a.length);
const SYMBOL_UNITS = new Set(["%", "‰", "€", "$", "£", "°c", "°f"]);
const WORD_UNIT_ALT = UNIT_KEYS_SORTED.filter(u => !SYMBOL_UNITS.has(u)).map(escapeRe).join("|");
const SYMBOL_UNIT_ALT = UNIT_KEYS_SORTED.filter(u => SYMBOL_UNITS.has(u)).map(escapeRe).join("|");
const COMPOUND_DENOM = "(?:(?:\\d+(?:\\.\\d+)?)?[\\p{L}µμ][\\p{L}\\p{N}µμ²³]*)";
const UNIT_END_GUARD = "(?![\\p{L}\\p{N}_])(?!\\/[\\p{L}µμ])";
const UNIT_ALT = `(?:(?:${WORD_UNIT_ALT})(?:\\/${COMPOUND_DENOM})*${UNIT_END_GUARD}|[\\p{L}µμ][\\p{L}\\p{N}µμ²³]*\\/(?:${WORD_UNIT_ALT})(?:\\/${COMPOUND_DENOM})*${UNIT_END_GUARD}|(?:${SYMBOL_UNIT_ALT})(?:(?:\\/${COMPOUND_DENOM})+${UNIT_END_GUARD})?|\\/(?:${WORD_UNIT_ALT})(?:\\/${COMPOUND_DENOM})*${UNIT_END_GUARD})`;

function canonicalizeUnitPart(part) {
  if (!part) return "";
  const direct = UNIT_CANONICAL.get(part.toLowerCase());
  if (direct !== undefined) return direct;
  const scaled = part.match(/^(\d+(?:\.\d+)?)(.+)$/);
  if (scaled) {
    const unitMapped = UNIT_CANONICAL.get(scaled[2].toLowerCase());
    if (unitMapped !== undefined) return `${scaled[1]}${unitMapped}`;
  }
  // A counted thing agrees with its number ("1 unit/h", "2 units/h"); only beside a rate is "unit" the drug's unit "U".
  if (/^(?:units?|unidad(?:es)?|unitats?)$/iu.test(part)) return "U";
  return part.replace(/²/g, "2").replace(/µ|μ/g, "mc").replace(/(?<=\p{L}{3})s$/u, "");
}

function canonicalizeUnit(rawUnit) {
  if (!rawUnit) return null;
  const trimmed = rawUnit.trim();
  const direct = UNIT_CANONICAL.get(trimmed.toLowerCase());
  if (direct !== undefined) return direct;
  if (trimmed.includes("/")) {
    return trimmed.split("/").map(canonicalizeUnitPart).join("/");
  }
  return trimmed;
}

// Number source: LaTeX units (`\text{ mmHg}`, `\mathrm{mg}`, `\mu g`, math `$`) and spelled-out rates
// ("por minuto", "per day", "mg por kg", "por ciento") rewritten to plain units, with a map back to the original
// offsets so tokens keep their source span and gaps land on the source text.
const LATEX_MATH_DELIM_RE = /\$\$([\s\S]*?)\$\$|(?<![\\$])\$(?!\$)([^$\n]*?[\\{}^_][^$\n]*?)(?<!\\)\$/g;
const LATEX_SUPERSCRIPT_RE = /(?<=[\p{L}°}])\^(?:\{\s*([23])\s*\}|([23])(?!\d))|(?<=[\p{L}\p{N}°}\s])\^\s*\{?\s*\\circ\s*\}?/gu;
const LATEX_WRAP_RE = /\\(?:text(?:rm|up|normal)?|math(?:rm|up|it|sf)|mbox|operatorname)\s*\{([^{}]*)\}/g;
const LATEX_COMMAND_RE = /\\(?:([a-zA-Z]+)\s*|([,;:! %]))/g;
const LATEX_COMMANDS = new Map([
  ["mu", "µ"], ["upmu", "µ"], ["micro", "µ"], ["pm", "±"], ["mp", "∓"], ["times", "×"], ["cdot", "·"],
  ["le", "≤"], ["leq", "≤"], ["leqslant", "≤"], ["ge", "≥"], ["geq", "≥"], ["geqslant", "≥"], ["lt", "<"], ["gt", ">"],
  ["degree", "°"], ["quad", " "], ["qquad", " "], ["left", ""], ["right", ""],
  [",", " "], [";", " "], [":", " "], [" ", " "], ["!", ""], ["%", "%"],
]);
const LATEX_KEEP_SPACE = new Set(["pm", "mp", "times", "cdot", "le", "leq", "leqslant", "ge", "geq", "geqslant", "lt", "gt", "quad", "qquad"]);
// A rate preposition right after a number (optionally with its unit or one counted noun) becomes "/".
// Not before a time point: "an hour before incision", "al día siguiente", "a la semana del inicio".
const TIME_WORD_ALT = UNIT_KEYS_SORTED.filter(u => ["s", "min", "h", "d", "wk", "mo", "yr"].includes(UNIT_CANONICAL.get(u))).map(escapeRe).join("|");
const TIME_POINT_TAIL = `(?!(?:${TIME_WORD_ALT})\\s+(?:de|del|siguiente|antes|después|despues|previo|previa|posterior|before|after|prior|later|ago|earlier)${BOUND_R})`;
// The lookahead first: it drops no match, and spares each other character of a long note the costly lookbehind.
const RATE_PHRASE_RE = new RegExp(
  `(?=\\s+(?:por|per|al|an?)\\s)(?<=\\d(?:\\s*[\\p{L}µμ%°€$£][\\p{L}\\p{N}µμ²³]*(?:\\/[\\p{L}µμ][\\p{L}\\p{N}µμ²³]*)*)?)\\s+(?:(?:por|per|al|a\\s+la)\\s+(?=(?:${WORD_UNIT_ALT})${BOUND_R})${TIME_POINT_TAIL}|an?\\s+(?=(?:minute|hour|day|week|month|year)${BOUND_R})${TIME_POINT_TAIL})`,
  "giu",
);
// "45 € a 70 €/mes": the rate said after the second price is the first one's too.
const PRICE_SPAN_RE = /(?<=\d)\s*([€$£])\s*(?:a|to|[-–—])\s*(?=\d[\d.,]*\s*\1\/)/giu;
const PERCENT_PHRASE_RE = new RegExp(`(?<=\\d)\\s*(?:por\\s+ciento|per\\s*cent|percent)${BOUND_R}`, "giu");
// Spanish/Catalan "dentro de los 7 primeros días" puts an ordinal adjective between the number and its time unit.
const INTERPOSED_ORDINAL_RE = new RegExp(
  `(?<=\\d)\\s+(?:primeros|primeras|últimos|últimas|ultimos|ultimas|siguientes|próximos|próximas|proximos|proximas|primers|primeres|últims|últimes|següents)(?=\\s+(?:${TIME_WORD_ALT})${BOUND_R})`,
  "giu",
);

// "10 000/µl" is one number: Spanish and the SI part thousands with a space. An ordinary space may also part two numbers
// ("día 1 500 mg"), so a lone digit before it counts only when the group after it is 000.
const SPACED_THOUSANDS_RE = /(?<![\p{L}\d.,]|\d\s)(?:[1-9]\d{0,2}(?:[\u00a0\u2009\u202f]\d{3})+|[1-9]\d{1,2}(?: \d{3})+|[1-9] 000|[1-9](?: \d{3}){2,})(?!\d|[.,]\d| \d{3}(?!\d))/gu;

function applyEdits(src, edits) {
  if (!edits.length) return src;
  const starts = src.starts ?? Array.from(src.text, (_, i) => i);
  const ends = src.ends ?? Array.from(src.text, (_, i) => i + 1);
  let text = "";
  const nextStarts = [];
  const nextEnds = [];
  const copy = (from, to) => {
    text += src.text.slice(from, to);
    for (let i = from; i < to; i += 1) {
      nextStarts.push(starts[i]);
      nextEnds.push(ends[i]);
    }
  };
  let pos = 0;
  for (const edit of edits) {
    copy(pos, edit.start);
    // A dropped closing brace belongs to the character before it, so a token ending there spans it.
    if (edit.glue && nextEnds.length) nextEnds[nextEnds.length - 1] = ends[edit.end - 1];
    for (let k = 0; k < edit.insert.length; k += 1) {
      text += edit.insert[k];
      nextStarts.push(starts[edit.start]);
      nextEnds.push(ends[edit.end - 1]);
    }
    pos = edit.end;
  }
  copy(pos, src.text.length);
  return { text, starts: nextStarts, ends: nextEnds };
}

function editPass(src, regex, toEdits) {
  const edits = [];
  for (const m of collectMatches(src.text, regex)) edits.push(...toEdits(m));
  return applyEdits(src, edits);
}

function numberSource(text) {
  let src = { text, starts: null, ends: null };
  if (/[\\$]/.test(text)) {
    src = editPass(src, LATEX_MATH_DELIM_RE, m => {
      const width = m.raw.startsWith("$$") ? 2 : 1;
      return [{ start: m.index, end: m.index + width, insert: "" }, { start: m.end - width, end: m.end, insert: "" }];
    });
    src = editPass(src, LATEX_SUPERSCRIPT_RE, m => [{
      start: m.index, end: m.end, insert: { 2: "²", 3: "³" }[m.groups[1] ?? m.groups[2]] ?? "°",
    }]);
    // Commands before wrappers: "\mu\text{g}" must not fuse into "\mug".
    src = editPass(src, LATEX_COMMAND_RE, m => {
      const name = m.groups[1] ?? m.groups[2];
      const insert = LATEX_COMMANDS.get(name);
      if (insert === undefined) return [];
      // Math mode ignores spaces after a command ("\mu g" is µg); operators keep one.
      const spaced = Boolean(m.groups[1]) && LATEX_KEEP_SPACE.has(name) && m.raw.length > name.length + 1;
      return [{ start: m.index, end: m.end, insert: spaced ? `${insert} ` : insert }];
    });
    src = editPass(src, LATEX_WRAP_RE, m => {
      const open = m.raw.length - m.groups[1].length - 1;
      return [{ start: m.index, end: m.index + open, insert: "" }, { start: m.end - 1, end: m.end, insert: "", glue: true }];
    });
  }
  // Bold and highlight marks part a limit from its number ("más de **48 horas**"). "2**3" is a power, not bold.
  if (/\*\*|==/u.test(text)) src = editPass(src, /(?<!\p{N})\*\*|\*\*(?!\p{N})|==/gu, m => [{ start: m.index, end: m.end, insert: "" }]);
  // Chained rates ("mcg por kg por minuto") resolve one preposition per pass.
  for (let before = null; before !== src.text;) {
    before = src.text;
    src = editPass(src, RATE_PHRASE_RE, m => [{ start: m.index, end: m.end, insert: "/" }]);
  }
  src = editPass(src, PRICE_SPAN_RE, m => [{ start: m.index, end: m.end, insert: "-" }]);
  src = editPass(src, PERCENT_PHRASE_RE, m => [{ start: m.index, end: m.end, insert: "%" }]);
  src = editPass(src, INTERPOSED_ORDINAL_RE, m => [{ start: m.index, end: m.end, insert: "" }]);
  src = editPass(src, SPACED_THOUSANDS_RE, m => [...m.raw.matchAll(/\s/gu)].map(({ index }) => ({ start: m.index + index, end: m.index + index + 1, insert: "" })));
  if (!src.starts) return { text, start: i => i, end: i => i };
  const { starts, ends } = src;
  return {
    text: src.text,
    start: i => (i < starts.length ? starts[i] : text.length),
    end: i => (i > 0 ? ends[i - 1] : 0),
  };
}

const VERBAL_DIRECTIONS = [
  // Negated >= -> <
  ["not greater than or equal to", "<"],
  ["no mayor o igual que", "<"],
  ["no igual o mayor que", "<"],
  ["no mayor o igual a", "<"],
  ["no igual o mayor a", "<"],
  ["no como mínimo", "<"],
  ["no al menos", "<"],
  ["not at least", "<"],
  // Negated <= -> >
  ["not less than or equal to", ">"],
  ["no menor o igual que", ">"],
  ["no igual o menor que", ">"],
  ["no menor o igual a", ">"],
  ["no igual o menor a", ">"],
  ["no como máximo", ">"],
  ["not at most", ">"],
  // Negated < -> >=
  ["no por debajo de", "≥"],
  ["not fewer than", "≥"],
  ["no fewer than", "≥"],
  ["not less than", "≥"],
  ["no less than", "≥"],
  ["no inferior a", "≥"],
  ["no menor que", "≥"],
  ["no menor de", "≥"],
  ["no menos de", "≥"],
  ["not below", "≥"],
  ["never below", "≥"],
  ["never less than", "≥"],
  ["nunca menos de", "≥"],
  ["nunca por debajo de", "≥"],
  ["not under", "≥"],
  // Negated > -> <=
  ["no por encima de", "≤"],
  ["not greater than", "≤"],
  ["no greater than", "≤"],
  ["not more than", "≤"],
  ["no more than", "≤"],
  ["no superior a", "≤"],
  ["no mayor que", "≤"],
  ["no mayor de", "≤"],
  ["no más de", "≤"],
  ["not above", "≤"],
  ["not over", "≤"],
  ["never more than", "≤"],
  ["never above", "≤"],
  ["never over", "≤"],
  ["not go above", "≤"],
  ["not go over", "≤"],
  ["never go above", "≤"],
  ["never go over", "≤"],
  ["not go below", "≥"],
  ["never go below", "≥"],
  ["not be more than", "≤"],
  ["not be less than", "≥"],
  ["nunca más de", "≤"],
  ["nunca por encima de", "≤"],
  // >=
  ["greater than or equal to", "≥"],
  ["equal to or greater than", "≥"],
  ["equal to or above", "≥"],
  ["at or above", "≥"],
  ["igual o superior a", "≥"],
  ["superior o igual a", "≥"],
  ["mayor o igual que", "≥"],
  ["igual o mayor que", "≥"],
  ["mayor o igual a", "≥"],
  ["igual o mayor a", "≥"],
  ["hasta un mínimo de", "≥"],
  ["un mínimo de", "≥"],
  ["mínimo de", "≥"],
  ["como mínimo", "≥"],
  ["al menos", "≥"],
  ["a minimum of", "≥"],
  ["minimum of", "≥"],
  ["at least", "≥"],
  // <=
  ["less than or equal to", "≤"],
  ["equal to or less than", "≤"],
  ["equal to or below", "≤"],
  ["at or below", "≤"],
  ["igual o inferior a", "≤"],
  ["inferior o igual a", "≤"],
  ["menor o igual que", "≤"],
  ["igual o menor que", "≤"],
  ["menor o igual a", "≤"],
  ["igual o menor a", "≤"],
  ["no podrá exceder de", "≤"],
  ["no exceder de", "≤"],
  ["sin exceder de", "≤"],
  ["sin superar", "≤"],
  ["hasta un máximo de", "≤"],
  ["un máximo de", "≤"],
  ["máximo de", "≤"],
  ["como máximo", "≤"],
  ["como mucho", "≤"],
  ["a lo sumo", "≤"],
  ["not exceeding", "≤"],
  ["not to exceed", "≤"],
  ["a maximum of", "≤"],
  ["maximum of", "≤"],
  ["at most", "≤"],
  ["up to", "≤"],
  ["hasta", "≤"],
  // >
  ["por encima de", ">"],
  ["greater than", ">"],
  ["higher than", ">"],
  ["more than", ">"],
  ["superior a", ">"],
  ["mayor que", ">"],
  ["mayor de", ">"],
  ["más de", ">"],
  ["above", ">"],
  ["over", ">"],
  // <
  ["por debajo de", "<"],
  ["inferior a", "<"],
  ["fewer than", "<"],
  ["less than", "<"],
  ["lower than", "<"],
  ["menor que", "<"],
  ["menor de", "<"],
  ["menos de", "<"],
  ["below", "<"],
  ["under", "<"],
  // CA (shared spellings such as "superior a", "inferior a" and "no superior a" are above)
  ["no més gran o igual que", "<"],
  ["no més petit o igual que", ">"],
  ["no per sota de", "≥"],
  ["no menys de", "≥"],
  ["no per sobre de", "≤"],
  ["no més de", "≤"],
  ["no més gran de", "≤"],
  ["més gran o igual que", "≥"],
  ["major o igual que", "≥"],
  ["fins a un mínim de", "≥"],
  ["un mínim de", "≥"],
  ["mínim de", "≥"],
  ["com a mínim", "≥"],
  ["almenys", "≥"],
  ["si més no", "≥"],
  ["més petit o igual que", "≤"],
  ["fins a un màxim de", "≤"],
  ["un màxim de", "≤"],
  ["màxim de", "≤"],
  ["com a màxim", "≤"],
  ["fins a", "≤"],
  ["per sobre de", ">"],
  ["més gran que", ">"],
  ["més gran de", ">"],
  ["major de", ">"],
  ["major que", ">"],
  ["més de", ">"],
  ["per sota de", "<"],
  ["més petit que", "<"],
  ["més petit de", "<"],
  ["menys de", "<"],
];

const VERBAL_DIRECTIONS_SORTED = [...VERBAL_DIRECTIONS].sort((a, b) => b[0].length - a[0].length);
const VERBAL_DIR_RE = new RegExp(
  `${BOUND_L}(${VERBAL_DIRECTIONS_SORTED.map(([phrase]) => escapeRe(phrase).replace(/\\ /g, "\\s+")).join("|")})\\s+$`,
  "iu",
);
const VERBAL_DIR_MAP = new Map(VERBAL_DIRECTIONS.map(([phrase, dir]) => [phrase.replace(/\s+/g, " "), dir]));

// A trailing "maximum" belongs to its own number only: never across quotes, nor when it leads the next figure
// ("12 mg/kg, maximum 900 mg" limits the 900, not the 12).
const TRAILING_DIR_RE = new RegExp(
  `^[^\\S\\n]+(?:(max|máx|máximo|maximum|màx|màxim)|(min|mín|mínimo|minimum|mínim))${BOUND_R}(?!\\.?:?\\s*(?:(?:of|de|doses?|dosis?)\\s+){0,3}[€$£]?\\d)`,
  "iu",
);
// Words that bound a number the way a symbol does. They never fail a line that drops them; they let "max 900 mg"
// stand for "up to 900 mg" and "≥ 65 years" for "65 years or older" or "a partir de los 65 años", and refuse a maximum
// rewritten as a minimum.
const LEADING_LIMIT_RE = new RegExp(
  `(?<!\\p{N}\\s*)${BOUND_L}(?:(max|máx|máxim[oa]s?|maximum|màx|màxim(?:a|s|es)?|within|dentro\\s+de|en\\s+un\\s+plazo\\s+de|dins\\s+de|en\\s+un\\s+termini\\s+de)|(min|mín|mínim[oa]s?|minimum|mínim(?:a|s|es)?|a\\s+partir\\s+de(?:ls?|\\s+(?:los|las|les))?))\\.?(?:\\s+(?:diari[oa]s?|diàri(?:a|es)|daily|total(?:es|s)?))?:?\\s+(?:de\\s+)?$`,
  "iu",
);
// "supere 250 €", "exceeds 40 mg", "un tope de 1.800 €": a verb or noun that says a limit is crossed or set.
const CROSSED_RE = new RegExp(
  `${BOUND_L}(?:exceed(?:s|ed|ing)?|super(?:a|e|an|en|ar|ado|ada|ando)|exced(?:e|a|en|an|er|ir|ido|ida|iendo)|sobrepas(?:a|e|an|en|ar)|rebas(?:a|e|an|en|ar)|excedeix(?:i|en|in)?|ultrapass(?:a|i|en|in|ar)|dep[aă][sș]e(?:ște|asc[aă]|sc))\\s+(?:(?:de|del|a|al|los|las|the|els|les)\\s+){0,2}$`,
  "iu",
);
const CAPPED_RE = new RegExp(`${BOUND_L}(?:tope|cap|ceiling|sostre|topall)\\s+(?:de|of)\\s+$|${BOUND_L}capped\\s+at\\s+$`, "iu");
// "must never exceed" turns the limit round; "do not treat unless pain exceeds 4" does not.
const NOT_CROSSED_RE = new RegExp(
  `${BOUND_L}(?:no|not|never|cannot|(?:do|does|must|should|can)n?['’]t|nunca|jam[aá]s|sin|without|ni|nor|mai|sense|nu|avoid|evit(?:ar|e|en|i|in|eu)|prohibid[oa]|prohibit|forbidden)(?:\\s+(?!(?:for|in|with|during|para|por|en|con|durante|per|amb|durant|(?:to|a)(?!\\s+(?:$|(?:dose|rate|amount|volume|speed|total)\\s))|if|unless|until|when|while|which|that|and|or|but|si|salvo|excepto|cuando|mientras|hasta|que|y|o|pero|quan|fins|i|dacă|când|care|și|sau)${BOUND_R})\\p{L}+){0,3}\\s+$`,
  "iu",
);

// "Never give a dose exceeding 40 mg" caps the dose; "do not treat fever exceeding 38 °C" says which fever. A participle
// belongs to the noun before it, so there only an amount is capped.
const PARTICIPLE_RE = /^(?:exceeding|superando|excediendo)(?!\p{L})/iu;
const CAPPED_AMOUNT_RE = /(?<!\p{L})(?:doses?|dosis|rates?|amounts?|volumes?|speeds?|totals?|be|not|never|ever)\s+$/iu;
function crossedNegation(before, crossed) {
  const lead = before.slice(0, crossed.index), said = lead.match(NOT_CROSSED_RE);
  if (!said || !PARTICIPLE_RE.test(crossed[0]) || !/\s\S/u.test(said[0])) return said;
  return CAPPED_AMOUNT_RE.test(said[0]) ? said : null;
}

// "No dar más de 40 mg" caps the dose as "no más de 40 mg" does. Only a verb of giving may stand in between: "no response
// above 90" sets no limit.
const GIVE_NOT_RE = new RegExp(
  `${BOUND_L}(?:(?:do|does|must|should|may|shall)\\s+not|(?:do|does|must|should|can)n?['’]t|cannot|no|not|never|nunca|jam[aá]s|mai)\\s+(?:(?:(?:se\\s+)?(?:deben?|pueden?)|(?:es\\s+)?(?:pot|poden)|s['’]ha(?:n)?\\s+de|se|be|es|cal)\\s+)?(?:dar|d[eé]|den|administr(?:ar|e|en|i|in)|us(?:ar|e|en)|tom(?:ar|e|en)|pon(?:er|ga|gan)|infundir|inyectar|donar|prendre|giv(?:e|en)|tak(?:e|en)|use|used|infuse|infused|inject|injected|administer|administered)(?:se)?\\s+(?:(?:dosis|doses?|dosi)\\s+(?:de\\s+)?)?$`,
  "iu",
);

// Words that bound a number as a sign does, though the note never puts them right before it: an article in between
// ("hasta el 80 %", "superior al 5 %"), a verb ("pasa de 1.500 €"), a start ("a partir de los 65 años"), or the limit
// after the number ("65 years or older"). They give the number a second reading beside its plain one, so a line that
// passed without the limit still passes. "over a", "under the" and the like measure time or place, so they give none.
const ARTICLE_LIMIT_RE = new RegExp(
  `${BOUND_L}(${phraseAlt(VERBAL_DIRECTIONS.map(([phrase]) => phrase).filter(phrase => !/(?:^|\s)(?:over|under|above|below)$/.test(phrase)))})(?:ls?|(?:ls?)?\\s+(?:el|els|los|las|les|una?|the|an?))\\s+$`,
  "iu",
);
const STARTING_AT_RE = new RegExp(`${BOUND_L}a\\s+partir\\s+de(?:ls?|\\s+(?:los|las|les))?\\s+$`, "iu");
const PASSING_RE = new RegExp(`${BOUND_L}(?:(pas(?:a|an|e|en|ar)|pass(?:a|en|i|in|ar))|baj(?:a|an|e|en|ar)|baix(?:a|en|i|in|ar))\\s+de(?:ls?|\\s+(?:los|las|les))?\\s+$`, "iu");
const PASSING_NEGATED_RE = new RegExp(`${BOUND_L}(?:no|nunca|jamás|ni|sin|tampoco|mai|sense|tampoc)${BOUND_R}[^.,;:\\n]*$`, "iu");
// "Pasa de 40 mg a 80 mg" is a change and gives no limit.
const PASSING_TO_RE = new RegExp(`^[^.,;:\\n]*?${BOUND_L}(?:a|als?|hasta|fins)${BOUND_R}`, "iu");
const BEFORE_TIME_RE = new RegExp(`${BOUND_L}(?:antes\\s+de|abans\\s+de|before)(?:\\s+(?:los|els|the))?\\s+$`, "iu");
// "Si llega a 25 °C" sets the limit; "la dosis puede llegar a 40 mg" gives a ceiling, so only a condition counts.
const REACHED_RE = new RegExp(
  `${BOUND_L}(?:si|cuando|una\\s+vez|quan|un\\s+cop|if|when|once)(?:\\s+(?!(?:no|not|y|o|i|and|or)${BOUND_R})[^\\s.,;:]+){0,5}?\\s+(no\\s+)?(?:(?:lleg(?:a|an|ue|uen)|arrib(?:a|en|i|in))\\s+(?:al?|als)|alcan(?:za|zan|ce|cen)|assol(?:eix|eixen|eixi|eixin)|reach(?:es)?)(?:\\s+(?:el|els|los|las|les|una?|the))?\\s+$`,
  "iu",
);
// "Las 8 h" is a time of day as often as a length; "las 48 h" is not, nor is a time something exceeds.
const CLOCK_ARTICLE_RE = new RegExp(`${BOUND_L}(?:las|les)\\s+$`, "iu");
// "Por encima de las 3 horas" is always a length: a time of day is "after" or "before", never above.
const ABOVE_HOURS_RE = new RegExp(`${BOUND_L}(?:por\\s+(?:encima|debajo)|per\\s+(?:sobre|sota))\\s+de\\s+(?:las|les)\\s+$`, "iu");
// One word may part the number from its limit: "1,000 volts or more" counts in a unit this checker does not know. "10 mg
// or more often" and "10 mg or more than two doses" say something else.
const TRAILING_LIMIT_RE = new RegExp(
  `^(?:[^\\S\\n]+\\p{L}+)?[^\\S\\n]+(?:or|o)[^\\S\\n]+(?:(less|fewer|younger|lower|below|under|earlier|menos|menor(?:es)?|inferior(?:es|s)?|menys|menors?)|(more|older|greater|higher|above|over|later|más|mayor(?:es)?|superior(?:es|s)?|més|majors?))${BOUND_R}(?![^\\S\\n]+(?:often|frequent\\p{L}*|a|al|than|que|de|del|frecuen\\p{L}*|freqüen\\p{L}*|sovint|\\p{L}+(?:ly|mente|ment))${BOUND_R})`,
  "iu",
);
const TRAILING_BOUND_RE = new RegExp(`^(?:[^\\S\\n]+\\p{L}+)?[^\\S\\n]+(?:(como\\s+(?:máximo|mucho)|a\\s+lo\\s+sumo|com\\s+a\\s+(?:màxim|molt)|at\\s+(?:the\\s+)?most|\\((?:max|máx|máximo|maximum|màx|màxim)\\.?\\))|como\\s+mínimo|al\\s+menos|com\\s+a\\s+mínim|almenys|at\\s+least|\\((?:min|mín|mínimo|minimum|mínim)\\.?\\))${BOUND_R}(?!\\s+[€$£]?\\d)`, "iu");

function wordLimit(text, start, end, unit) {
  const before = text.slice(Math.max(0, start - 64), start);
  const crossed = before.match(CROSSED_RE);
  if (crossed) return crossedNegation(before, crossed) ? "≤" : ">";
  if (unit === "h" && CLOCK_ARTICLE_RE.test(before) && !ABOVE_HOURS_RE.test(before) && Number.parseFloat(text.slice(start).replace(/^\D+/u, "")) <= 24) return null;
  if (CAPPED_RE.test(before)) return "≤";
  const leading = before.match(LEADING_LIMIT_RE);
  if (leading) return leading[1] ? "≤" : "≥";
  const phrase = before.match(ARTICLE_LIMIT_RE);
  if (phrase) return VERBAL_DIR_MAP.get(phrase[1].toLowerCase().replace(/\s+/g, " ")) ?? null;
  if (STARTING_AT_RE.test(before)) return "≥";
  const passing = before.match(PASSING_RE);
  if (passing) {
    const lead = before.slice(0, passing.index), over = Boolean(passing[1]);
    if (PASSING_TO_RE.test(text.slice(end, end + 80))) return null;
    if (NOT_CROSSED_RE.test(lead)) return over ? "≤" : "≥";
    return PASSING_NEGATED_RE.test(lead) ? null : over ? ">" : "<";
  }
  if (TIME_UNITS.has(unit) && BEFORE_TIME_RE.test(before)) return "<";
  const reached = before.match(REACHED_RE);
  if (reached) return reached[1] ? "<" : "≥";
  const bound = text.slice(end, end + 48).match(TRAILING_BOUND_RE);
  if (bound) return bound[1] ? "≤" : "≥";
  const trailing = text.slice(end, end + 48).match(TRAILING_LIMIT_RE);
  return trailing ? (trailing[1] ? "≤" : "≥") : null;
}

function normalizeSymDirection(sym) {
  if (!sym) return null;
  if (sym === ">=") return "≥";
  if (sym === "<=") return "≤";
  if (sym === ">" || sym === "<" || sym === "≥" || sym === "≤" || sym === "↑" || sym === "↓") return sym;
  return null;
}

function parseNumberValue(raw) {
  let clean = raw.trim();
  let sign = 1;
  if (clean.startsWith("-") || clean.startsWith("−")) {
    sign = -1;
    clean = clean.slice(1);
  }
  if (clean.includes(",") && clean.includes(".")) {
    const lastComma = clean.lastIndexOf(",");
    const lastDot = clean.lastIndexOf(".");
    if (lastComma > lastDot) return sign * Number(clean.replace(/\./g, "").replace(",", "."));
    return sign * Number(clean.replace(/,/g, ""));
  }
  if (clean.includes(",")) {
    if (/^[1-9]\d{0,2}(?:,\d{3})+$/.test(clean)) return sign * Number(clean.replace(/,/g, ""));
    return sign * Number(clean.replace(",", "."));
  }
  if (clean.includes(".") && /^[1-9]\d{0,2}(?:\.\d{3}){2,}$/.test(clean)) {
    return sign * Number(clean.replace(/\./g, ""));
  }
  return sign * Number(clean);
}

// Matches optional symbolic comparator, optional prefix currency, number (and optional range end), optional unit.
const NUM_PART = "(?:\\d+(?:[.,]\\d+)*|\\.\\d+)";
const SIGNED_NUM_PART = `[-−]?${NUM_PART}`;
const NUMBER_RE = new RegExp(
  `(?:(>=|<=|(?<![-=])>|[<≥≤↑↓])\\s*|(?<![\\p{L}\\p{N}_.]))([€$£])?(${SIGNED_NUM_PART})(?!\\d|[.,]\\d)(?:(\\s*(?:–|—|-)\\s*|[–-]?\\s+(?:to|a)\\s+)(${SIGNED_NUM_PART})(?!\\d|[.,]\\d|-[-−]?(?:\\d|\\.\\d)))?(?:(?:\\s*|-(?=[\\p{L}µμ]))(${UNIT_ALT}))?`,
  "giu",
);
const ES_RANGE_A_PREFIX_RE = /(?:^|[^\p{L}\p{N}_])(?:de|desde|durante|cada)\s+$/iu;
const SPANISH_AMOUNT_RE = new RegExp(`${BOUND_L}(?:de|del|con|en)\\s+(?:(?:el|la|los|las)\\s+)?(?!(?:el|la|los|las)\\s)\\p{L}{3,}\\s+(?<!${BOUND_L}(?:d[ií]as?|semanas?|mes(?:es)?|horas?|dosis|fases?|grados?|pasos?|ciclos?|setman(?:a|es)|hores|dies|clases?|tipos?|estadios?)\\s+)$`, "iu");
const VERSION_PREFIX_RE = new RegExp(`${BOUND_L}(?:version|versión|versió|edition|edición|edició)\\s+$`, "iu");
const RANGE_ARTICLE = "(?:las|los|les|els|el)\\s+";
const wordedRange = (lead, join) => new RegExp(
  `${BOUND_L}(?:${lead})(${SIGNED_NUM_PART})(?!\\d|[.,]\\d)\\s+(?:${join})\\s+(?:${RANGE_ARTICLE})?(${SIGNED_NUM_PART})(?!\\d|[.,]\\d)(?:\\s*(${UNIT_ALT}))?`,
  "giu",
);
// "de las 4 y las 24 h" names two hours, so only "a" or "hasta" closes a range that opens with "de".
const WORDED_RANGES = [
  wordedRange(`(?:entre|between|între)\\s+(?:${RANGE_ARTICLE})?`, "y|and|i|[șş]i"),
  wordedRange(`(?:de|desde|des\\s+de)\\s+${RANGE_ARTICLE}`, "a|hasta|fins\\s+a"),
  wordedRange("del\\s+", "al"),
  wordedRange("(?:desde|des\\s+de)\\s+", "hasta|fins\\s+a"),
];

const EURO_THOUSANDS_DOT_RE = /^[-−]?[1-9]\d{0,2}\.\d{3}$/;
const dottedThousands = raw => (EURO_THOUSANDS_DOT_RE.test(raw) ? parseNumberValue(raw.replace(".", "")) : null);
// "1.500" is one and a half or one thousand five hundred: a token keeps both readings. A range must rise, so "500-1.000"
// has one.
function numberReadings(lowRaw, highRaw = null) {
  const value = parseNumberValue(lowRaw), dotted = dottedThousands(lowRaw);
  if (highRaw === null) return { value, ...(dotted === null ? {} : { dotted }) };
  const high = parseNumberValue(highRaw), dottedHigh = dottedThousands(highRaw);
  if (high < value && dottedHigh !== null) return { value, high: dottedHigh };
  return { value, high, ...(dotted === null ? {} : { dotted }), ...(dottedHigh === null ? {} : { dottedHigh }) };
}

const SPELLED_NUMBERS = new Map([
  ["un", 1], ["una", 1], ["uno", 1], ["primer", 1], ["primero", 1], ["primera", 1],
  ["dos", 2], ["tres", 3], ["cuatro", 4], ["cinco", 5], ["seis", 6], ["siete", 7], ["ocho", 8], ["nueve", 9], ["diez", 10],
  ["once", 11], ["doce", 12], ["quince", 15], ["veinte", 20], ["treinta", 30], ["cuarenta", 40],
  ["one", 1], ["first", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9], ["ten", 10],
  ["eleven", 11], ["twelve", 12], ["fifteen", 15], ["twenty", 20], ["thirty", 30], ["forty", 40],
  ["dues", 2], ["quatre", 4], ["cinc", 5], ["sis", 6], ["vuit", 8], ["nou", 9], ["deu", 10],
  ["onze", 11], ["dotze", 12], ["vint", 20], ["trenta", 30], ["quaranta", 40],
]);
const SPELLED_UNIT_RE = new RegExp(
  `(?<![-−])${BOUND_L}(?:(minus|negative|menos)\\s+)?(${phraseAlt([...SPELLED_NUMBERS.keys()])})\\s+(${UNIT_ALT})`,
  "giu",
);
// A count says its number in words and no unit: "six or more stools", "at least one of". Only a limit makes it a number
// here, since "one" and "una" are articles far more often.
const SPELLED_COUNT_RE = new RegExp(`(?<![-−])${BOUND_L}(${phraseAlt([...SPELLED_NUMBERS.keys()].filter(word => !/^(?:first|primer[oa]?|once)$/u.test(word)))})${BOUND_R}(?!-)`, "giu");
// Never grade the tail of an unsupported spoken number as the whole value.
const SPELLED_PREFIX_RE = /(?:^|[^\p{L}\p{N}_])(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|ciento|cientos|mil)(?:\s+(?:and|y))?|point|punto|coma)\s+$/iu;

// "over" before a time span is a duration ("infuse over 30 min", "taper over 1 to 2 weeks"), not a comparator:
// always for a range, for a single number only after a giving verb, a dose, a route ("intravenously") or a pace ("slowly"). Thresholds ("QRS over 120 ms",
// "fever over 5 days") and single ages ("over 65 years") keep it.
const DURATION_UNITS = new Set(["min", "h", "d", "wk", "mo"]);
const SPAN_LEAD_RE = /(?<![\p{L}\p{N}])(?:(?:infus|inject|administ|give|given|giv|taper|titrat|deliver|push|run|wean|reduc)\p{L}*(?:\s+(?!(?:if|when|unless|while)(?![\p{L}]))\S+){0,4}|\d+(?:[.,]\d+)*\s*\p{L}+(?:\/\p{L}+)*(?:\s+(?:IV|IM|SC|IO))?|(?:IV|IM|SC|IO|bolus|infusion))\s+$/iu;
// A route or a pace in words leads the same span ("given intravenously over 15 minutes").
const ROUTE_LEAD_RE = /(?<![\p{L}\p{N}])(?:intra\p{L}+ly|subcutaneously|slowly|rapidly|evenly|gradually|continuously)\s+over\s+$/iu;
const isOverDuration = (key, unit, high, before) => key === "over"
  && (high !== undefined ? DURATION_UNITS.has(unit) || unit === "yr" : DURATION_UNITS.has(unit) && SPAN_LEAD_RE.test(before));

function verbalDirection(text, start, unit, high) {
  const beforeStart = Math.max(0, start - 48);
  const verbal = text.slice(beforeStart, start).match(VERBAL_DIR_RE);
  if (!verbal) return null;
  const key = verbal[1].toLowerCase().replace(/\s+/g, " ");
  const direction = VERBAL_DIR_MAP.get(key) ?? null;
  const at = beforeStart + verbal.index;
  if (!direction || isOverDuration(key, unit, high, text.slice(Math.max(0, at - 64), at))) return null;
  const from = Math.max(0, at - 48), forbidden = /[<>]/u.test(direction) && text.slice(from, at).match(GIVE_NOT_RE);
  if (forbidden) return { direction: direction === ">" ? "≤" : "≥", start: from + forbidden.index + forbidden[0].search(/\p{L}/u) };
  const verb = key.startsWith("not ") && text.slice(from, at).match(/(?<!\p{L})(?:do|does|must|should|may|can|shall)\s+$/iu);
  return { direction, start: verb ? from + verb.index : at };
}

// The second way a number's limit may be read, undefined when there is none.
function otherReading(text, { start, end, unit, direction, numberStart }) {
  if (direction === null) return wordLimit(text, start, end, unit) ?? undefined;
  return direction === ">" && DURATION_UNITS.has(unit) && ROUTE_LEAD_RE.test(text.slice(Math.max(0, numberStart - 48), numberStart)) ? null : undefined;
}

export function extractNumbers(source, { includeSpelled = false } = {}) {
  const src = numberSource(source);
  const text = src.text;
  const tokens = [];
  const usedSpans = [];

  // First extract the ranges written in words ("entre X y Y", "de los X a los Y") so their endpoints aren't split.
  for (const m of WORDED_RANGES.flatMap(range => collectMatches(text, range))) {
    const readings = numberReadings(m.groups[1], m.groups[2]), { value: low, high } = readings;
    if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) continue;
    const rawUnit = m.groups[3] ?? null;
    tokens.push({
      raw: m.raw.trim(),
      ...readings,
      unit: canonicalizeUnit(rawUnit),
      rawUnit,
      direction: null,
      start: m.index,
      end: m.end,
    });
    usedSpans.push([m.index, m.end]);
  }

  NUMBER_RE.lastIndex = 0;
  let prevUnitEnd = -1;
  let match;
  while ((match = NUMBER_RE.exec(text)) !== null) {
    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    if (match[0].length === 0) {
      NUMBER_RE.lastIndex += 1;
      continue;
    }
    const enclosing = usedSpans.find(([s, e]) => matchStart >= s && matchStart < e);
    if (enclosing) {
      NUMBER_RE.lastIndex = enclosing[1];
      continue;
    }
    const symDir = normalizeSymDirection(match[1]);
    const prefixCurrency = match[2] ?? null;
    const lowRaw = match[3];
    const rangeSep = match[4] ?? null;
    const highRaw = match[5] ?? null;
    const firstEnd = matchStart + match[0].indexOf(lowRaw) + lowRaw.length;
    const rewindToHigh = () => {
      if (rangeSep !== null) NUMBER_RE.lastIndex = firstEnd + rangeSep.length;
    };
    const fromUnitHyphen = prevUnitEnd >= 0 && prevUnitEnd === matchStart - 1 && text[prevUnitEnd] === "-";

    if (!match[1] && !fromUnitHyphen && /[\p{L}_]-$/u.test(text.slice(Math.max(0, matchStart - 2), matchStart))) {
      rewindToHigh();
      continue;
    }

    // A digit glued to a capital with no unit is part of a name (4F-PCC, 4Ts, type 2B, 5-HT3), not a measurement.
    if (!match[6] && highRaw === null && /^(?:\p{Lu}|-\p{Lu}{2})/u.test(text.slice(firstEnd))) {
      continue;
    }

    // Skip version numbers owned by scope ("version 2.4", "edición 3").
    if (!match[1] && !match[2] && VERSION_PREFIX_RE.test(text.slice(Math.max(0, matchStart - 20), matchStart))) {
      rewindToHigh();
      continue;
    }

    let rawUnit = match[6]
      ? (prefixCurrency && match[6].startsWith("/") ? `${prefixCurrency}${match[6]}` : match[6])
      : prefixCurrency;

    let readings = numberReadings(lowRaw, highRaw);
    const low = readings.value;
    let { high } = readings;
    let start = matchStart;
    let end = matchEnd;

    if (!Number.isFinite(low)) {
      rewindToHigh();
      continue;
    }

    // "day 1 a 50 mg dose" is English and "el día 1 a 50 mg" gives a dose: a bare "a" joins a range only where the two
    // numbers share a unit and open a line, a bracket or what follows a colon ("Febrícula (37,3 a 38 °C)"), or where a
    // Spanish phrase names what is measured ("concentrado de fibrinógeno 2 a 4 g").
    const isBareSpanishA = rangeSep !== null
      && /^\s+a\s+$/iu.test(rangeSep)
      && !(match[6] && (/(?:^|[(:])\s*$/u.test(text.slice(0, matchStart)) || SPANISH_AMOUNT_RE.test(text.slice(Math.max(0, matchStart - 64), matchStart))))
      && !ES_RANGE_A_PREFIX_RE.test(text.slice(Math.max(0, matchStart - 16), matchStart));
    const isTupleContinuation = rangeSep !== null
      && /^\s*-\s*$/.test(rangeSep)
      && (/\d-$/.test(text.slice(Math.max(0, matchStart - 2), matchStart)) || fromUnitHyphen);

    if (high !== undefined && (!Number.isFinite(high) || high < low || isBareSpanishA || isTupleContinuation)) {
      high = undefined;
      readings = numberReadings(lowRaw);
      rawUnit = prefixCurrency;
      end = firstEnd;
      rewindToHigh();
    }

    const hasSuffixUnit = Boolean(match[6]) && end === matchEnd;

    // Check verbal direction immediately preceding the number (only when no symbolic comparator).
    let direction = symDir;
    if (!direction) {
      const verbal = verbalDirection(text, start, canonicalizeUnit(rawUnit), high);
      if (verbal) {
        direction = verbal.direction;
        start = verbal.start;
      }
    }
    if (!direction) {
      const after = text.slice(end, end + 16);
      const trailing = after.match(TRAILING_DIR_RE);
      if (trailing) {
        direction = trailing[1] ? "≤" : "≥";
        end += trailing[0].length;
      }
    }
    const also = otherReading(text, { start, end, unit: canonicalizeUnit(rawUnit), direction, high, numberStart: matchStart });

    tokens.push({
      raw: text.slice(start, end).trim(),
      ...readings,
      unit: canonicalizeUnit(rawUnit),
      rawUnit,
      direction,
      ...(also === undefined ? {} : { also }),
      start,
      end,
    });

    if (hasSuffixUnit && /^-(?:[€$£]|[-−]?(?:\d|\.\d))/.test(text.slice(end))) {
      prevUnitEnd = end;
      NUMBER_RE.lastIndex = end + 1;
    }
  }

  if (includeSpelled) {
    for (const m of collectMatches(text, SPELLED_UNIT_RE)) {
      if (SPELLED_PREFIX_RE.test(text.slice(Math.max(0, m.index - 32), m.index))) continue;
      const [, negative, numeral, rawUnit] = m.groups;
      const val = SPELLED_NUMBERS.get(numeral.toLowerCase());
      if (val === undefined) continue;
      let start = m.index;
      let direction = null;
      const verbal = verbalDirection(text, start, canonicalizeUnit(rawUnit), undefined);
      if (verbal) {
        direction = verbal.direction;
        start = verbal.start;
      }
      const also = otherReading(text, { start, end: m.end, unit: canonicalizeUnit(rawUnit), direction, numberStart: m.index });
      tokens.push({
        raw: text.slice(start, m.end).trim(),
        value: negative ? -val : val,
        unit: canonicalizeUnit(rawUnit),
        rawUnit,
        direction,
        ...(also === undefined ? {} : { also }),
        start,
        end: m.end,
        spelled: true,
      });
    }
    for (const m of collectMatches(text, SPELLED_COUNT_RE)) {
      if (tokens.some(token => m.index < token.end && m.end > token.start) || SPELLED_PREFIX_RE.test(text.slice(Math.max(0, m.index - 32), m.index))) continue;
      const verbal = verbalDirection(text, m.index, null, undefined), start = verbal?.start ?? m.index;
      const also = verbal ? undefined : otherReading(text, { start, end: m.end, unit: null, direction: null, numberStart: m.index });
      if (!verbal && !also) continue;
      tokens.push({
        raw: text.slice(start, m.end).trim(), value: SPELLED_NUMBERS.get(m.groups[1].toLowerCase()), unit: null, rawUnit: null,
        direction: verbal?.direction ?? null, ...(also === undefined ? {} : { also }), start, end: m.end, spelled: true,
      });
    }
  }

  // Back to source offsets: raw spans and "—?" gaps cover the text as written, LaTeX included.
  for (const token of tokens) {
    token.start = src.start(token.start);
    token.end = src.end(token.end);
    token.raw = source.slice(token.start, token.end).trim();
  }
  tokens.sort((a, b) => a.start - b.start);
  return tokens;
}

// --- 6. Scope lexicons (ES + EN + CA) ---
const SCOPE_GROUPS = [
  // Population / clinical subgroups
  { kind: "population", canonical: "pregnancy", terms: ["embarazo", "embarazada", "embarazadas", "gestación", "gestante", "gestantes", "pregnancy", "pregnant", "gestation", "gestational", "embaràs", "embarassada", "embarassades", "gestació"] },
  { kind: "population", canonical: "lactation", terms: ["lactancia", "lactation", "breastfeeding", "lactància", "alletament"] },
  { kind: "population", canonical: "pediatric", terms: ["pediatría", "pediátrico", "pediátrica", "pediátricos", "pediátricas", "niños", "niño", "niña", "niñas", "infantil", "infantiles", "pediatrics", "pediatric", "paediatrics", "paediatric", "children", "child", "pediatria", "pediàtric", "pediàtrica", "pediàtrics", "pediàtriques", "nens", "nen", "nena", "nenes"] },
  { kind: "population", canonical: "neonatal", terms: ["neonatos", "neonato", "neonatal", "lactantes", "lactante", "neonates", "neonate", "infants", "infant", "nounats", "nounat", "neonats", "neonat", "lactants", "lactant"] },
  { kind: "population", canonical: "elderly", terms: ["adultos mayores", "adulto mayor", "geriátrico", "geriátrica", "ancianos", "anciano", "ancianas", "anciana", "older adults", "elderly", "geriatric", "gent gran", "persones grans", "geriàtric", "geriàtrica", "ancians", "ancià", "ancianes"] },
  { kind: "population", canonical: "renal", terms: ["insuficiencia renal", "enfermedad renal crónica", "enfermedad renal", "hemodiálisis", "diálisis", "nefrópatas", "nefrópata", "renal", "hemodialysis", "dialysis", "kidney", "insuficiència renal", "malaltia renal crònica", "malaltia renal", "hemodiàlisi", "diàlisi"] },
  { kind: "population", canonical: "hepatic", terms: ["insuficiencia hepática", "hepáticos", "hepáticas", "hepático", "hepática", "cirrosis", "liver failure", "cirrhosis", "hepatic", "liver", "insuficiència hepàtica", "hepàtics", "hepàtiques", "hepàtic", "hepàtica", "cirrosi"] },
  { kind: "population", canonical: "immunocompromised", terms: ["inmunocomprometidos", "inmunocomprometido", "inmunodeprimidos", "inmunodeprimido", "immunocompromised", "immunosuppressed", "immunodeprimits", "immunodeprimit", "immunodeprimida", "immunocompromesos", "immunocompromès"] },
  { kind: "population", canonical: "obesity", terms: ["obesidad", "obesos", "obeso", "obesa", "obesity", "obese", "obesitat", "obès"] },
  { kind: "population", canonical: "diabetic", terms: ["diabéticos", "diabético", "diabética", "diabetes", "diabetic", "diabètics", "diabètic", "diabètica"] },
  { kind: "population", canonical: "adult", terms: ["adultos", "adulto", "adults", "adult", "adulta"] },
  // Legal / contract parties
  { kind: "party", canonical: "tenant", terms: ["arrendatario", "arrendataria", "inquilino", "inquilina", "tenant", "lessee", "arrendatària", "llogater", "llogatera"] },
  { kind: "party", canonical: "landlord", terms: ["arrendador", "arrendadora", "propietario", "propietaria", "landlord", "lessor", "propietari", "propietària"] },
  { kind: "party", canonical: "buyer", terms: ["comprador", "compradora", "buyer", "purchaser", "adquirent"] },
  { kind: "party", canonical: "seller", terms: ["vendedor", "vendedora", "seller", "vendor", "venedor", "venedora"] },
  { kind: "party", canonical: "employer", terms: ["empleador", "empleadora", "employer", "empresari", "empresària"] },
  { kind: "party", canonical: "employee", terms: ["trabajador", "trabajadora", "empleado", "empleada", "employee", "treballador", "treballadora", "empleat"] },
  { kind: "party", canonical: "borrower", terms: ["deudor", "deudora", "prestatario", "borrower", "prestatari"] },
  { kind: "party", canonical: "lender", terms: ["acreedor", "acreedora", "prestamista", "lender", "creditor", "creditora"] },
  // Jurisdictions & platforms (case-insensitive safe names)
  { kind: "jurisdiction", canonical: "spain", terms: ["españa", "spain", "espanya"] },
  { kind: "jurisdiction", canonical: "eu", terms: ["unión europea", "european union", "europeo", "europea", "european", "unió europea", "europeu"] },
  { kind: "jurisdiction", canonical: "us", terms: ["estados unidos", "united states", "ee.uu.", "eeuu", "u.s.a.", "u.s.", "usa", "estats units"] },
  { kind: "jurisdiction", canonical: "uk", terms: ["reino unido", "united kingdom", "regne unit"] },
  { kind: "jurisdiction", canonical: "linux", terms: ["linux"] },
  { kind: "jurisdiction", canonical: "macos", terms: ["macos"] },
  { kind: "jurisdiction", canonical: "windows", terms: ["windows"] },
  { kind: "jurisdiction", canonical: "ios", terms: ["ios"] },
  { kind: "jurisdiction", canonical: "android", terms: ["android"] },
];

// Case-sensitive uppercase scope acronyms (prevents "us" pronoun or lowercase collisions).
const SCOPE_ACRONYMS = [
  { kind: "population", canonical: "renal", terms: ["CKD", "ERC", "ESRD", "AKI", "IRA"] },
  { kind: "jurisdiction", canonical: "eu", terms: ["EU", "UE"] },
  { kind: "jurisdiction", canonical: "us", terms: ["US"] },
  { kind: "jurisdiction", canonical: "uk", terms: ["UK"] },
];

const SCOPE_COMPILED = [
  ...SCOPE_GROUPS.map(g => ({ ...g, re: wordRegex(g.terms, "giu") })),
  ...SCOPE_ACRONYMS.map(g => ({ ...g, re: wordRegex(g.terms, "gu") })),
];
const VERSION_SCOPE_RE = new RegExp(
  `${BOUND_L}(?:v(\\d+(?:\\.\\d+)*)|(?:version|versión|versió|edition|edición|edició)\\s+(\\d+(?:\\.\\d+)*))${BOUND_R}`,
  "giu",
);

function extractScope(text) {
  const candidates = [];
  for (const group of SCOPE_COMPILED) {
    for (const m of collectMatches(text, group.re)) {
      candidates.push({ raw: m.raw, canonical: group.canonical, kind: group.kind, index: m.index, end: m.end });
    }
  }
  candidates.sort((a, b) => (b.end - b.index) - (a.end - a.index) || a.index - b.index);
  const acceptedSpans = [];
  const out = [];
  const seen = new Set();
  for (const cand of candidates) {
    if (acceptedSpans.some(([s, e]) => cand.index < e && cand.end > s)) continue;
    acceptedSpans.push([cand.index, cand.end]);
    if (seen.has(cand.canonical)) continue;
    seen.add(cand.canonical);
    out.push({ raw: cand.raw, canonical: cand.canonical, kind: cand.kind, index: cand.index });
  }
  for (const m of collectMatches(text, VERSION_SCOPE_RE)) {
    const ver = m.groups[1] ?? m.groups[2];
    const canonical = `version:${ver}`;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "version", index: m.index });
  }
  out.sort((a, b) => a.index - b.index);
  return out.map(({ raw, canonical, kind }) => ({ raw, canonical, kind }));
}

// --- 7. Attribution lexicons (ES + EN + CA) ---
const GUIDELINE_BODIES = [
  "AHA/ACC", "ACC/AHA", "ESC/ESAIC", "ADA/EASD", "ATS/ERS",
  "ESC", "AHA", "ACC", "ESAIC", "ASA", "NICE", "WHO", "OMS", "CDC", "FDA", "EMA", "AEMPS",
  "IDSA", "SSC", "KDIGO", "ADA", "EASD", "GOLD", "GINA", "BTS", "ATS", "ERS",
  "ACLS", "ATLS", "PALS", "ILCOR", "SEPAR", "SEMICYUC", "SEDAR", "SEMFYC", "SEMI", "SEC",
  "USPSTF", "NCCN", "ESMO", "ASCO", "EAN", "AAN", "GRADE", "PRISMA", "CONSORT",
  "Cochrane", "UpToDate", "First Aid",
];
const GUIDELINE_RE = wordRegex(GUIDELINE_BODIES, "gu");
const ET_AL_RE = new RegExp(
  `${BOUND_L}([\\p{Lu}][\\p{L}'’\\-]+)\\s+et\\s+al\\.?(?:\\s*\\(?(\\d{4})\\)?)?`,
  "gu",
);
const TWO_AUTHOR_RE = new RegExp(
  `${BOUND_L}([\\p{Lu}][\\p{L}'’\\-]+)\\s+(?:and|y|&)\\s+([\\p{Lu}][\\p{L}'’\\-]+)\\s*\\((\\d{4})\\)`,
  "gu",
);
const NAMED_GUIDELINE_RE = new RegExp(
  `${BOUND_L}(?:guías?|guidelines?|consenso|consensus|ensayo|estudio|trial|study)\\s+(?:de\\s+(?:la\\s+|los\\s+)?)?([A-Za-z][A-Za-z0-9/-]{1,})${BOUND_R}`,
  "giu",
);
const ACRONYM_SOURCE_RE = /^[A-Z][A-Z0-9/-]{1,}$/;
const ATTRIBUTION_CUES = [
  "de acuerdo con", "conforme a", "reportado por", "descrito por", "propuesto por", "citado por",
  "según", "afirma", "sostiene", "opina",
  "according to", "reported by", "described by", "proposed by", "cited by", "as per", "claims", "argues",
  "d'acord amb", "d’acord amb", "descrit per", "proposat per", "citat per", "sosté",
];
// Catalan "segons" is also "seconds": it attributes only before an article or a name, never after a number.
const ATTRIBUTION_CUE_RE = new RegExp(
  `${BOUND_L}(?:${phraseAlt(ATTRIBUTION_CUES)}|(?<!\\p{N}\\s*)segons(?=\\s+(?:el|la|els|les|un|una)\\s|\\s+l['’]))${BOUND_R}`,
  "giu",
);
// Match "per <guideline/protocol/author/...>" but NEVER "per kg", "per day", "per hour", "per cent".
const PER_ATTRIBUTION_RE = new RegExp(
  `${BOUND_L}(?:[Pp]er|PER)\\s+(?:(?:[Tt]he|THE)\\s+)?(?:[Gg]uidelines?|[Pp]rotocol|[Pp]olicy|[Aa]uthors?|[Ss]tudy|[Tt]rial|[Mm]anufacturer|[Cc]onsensus|[A-Z]{2,})${BOUND_R}`,
  "gu",
);

function extractAttribution(text) {
  const out = [];
  const seen = new Set();

  for (const m of collectMatches(text, ET_AL_RE)) {
    const surname = foldAscii(m.groups[1]);
    const canonical = `${surname} et al`;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "source", index: m.index });
  }
  for (const m of collectMatches(text, TWO_AUTHOR_RE)) {
    const canonical = `${foldAscii(m.groups[1])} & ${foldAscii(m.groups[2])}`;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "source", index: m.index });
  }
  for (const m of collectMatches(text, GUIDELINE_RE)) {
    const canonical = m.raw.toUpperCase();
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "source", index: m.index });
  }
  for (const m of collectMatches(text, NAMED_GUIDELINE_RE)) {
    if (!ACRONYM_SOURCE_RE.test(m.groups[1])) continue;
    const canonical = m.groups[1].toUpperCase();
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "source", index: m.index });
  }
  for (const m of collectMatches(text, ATTRIBUTION_CUE_RE)) {
    const canonical = `cue:${foldAscii(m.raw)}`;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "cue", index: m.index });
  }
  for (const m of collectMatches(text, PER_ATTRIBUTION_RE)) {
    const canonical = `cue:${foldAscii(m.raw)}`;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push({ raw: m.raw, canonical, kind: "cue", index: m.index });
  }

  out.sort((a, b) => a.index - b.index);
  return out.map(({ raw, canonical, kind }) => ({ raw, canonical, kind }));
}

// Where the "no" of a limit stands ("no pasar de 40 mg", "si no llega al 70 %"), or null when the number has none.
function limitNegationAt(text, { start, direction, also }) {
  if (direction !== null || !also || also === ">") return null;
  const from = Math.max(0, start - 64), before = text.slice(from, start).replace(/(?:\*\*|==)$/u, "");
  const crossed = before.match(CROSSED_RE) ?? before.match(PASSING_RE);
  const said = crossed && crossedNegation(before, crossed);
  if (said) return from + said.index + said[0].search(/\p{L}/u);
  const reached = also === "<" ? before.match(REACHED_RE) : null;
  return reached?.[1] ? from + reached.index + reached[0].search(/(?<!\p{L})no\s+(?:\p{L}+\s+){1,3}$/iu) : null;
}

// "≤ 40 mg" says all of "no pasar de 40 mg", its "no" too; a bare "40 mg" does not. Returns where in `text` stand the
// negations of limits that `other` states without one.
function negationsSaidByLimit(text, numbers, other, otherNumbers) {
  const plain = otherNumbers.filter(token => (token.direction ?? token.also) && limitNegationAt(other, token) === null);
  return numbers.flatMap(token => {
    const at = limitNegationAt(text, token);
    return at !== null && plain.some(match => numberMatches({ ...match, direction: match.direction ?? match.also }, [{ ...token, direction: token.also }]).ok) ? [at] : [];
  });
}

export function extractPayload(text, options = {}) {
  const value = typeof text === "string" ? text.normalize("NFC") : "";
  const said = options.saidNegations ?? [];
  const condition = extractConditionWithSpans(value).map(c => (c.kind === "negative_conditional" && said.some(at => c.index <= at && at < c.end) ? { ...c, kind: "conditional" } : c));
  const number = extractNumbers(value, { includeSpelled: Boolean(options.includeSpelled) });
  const numbersForSuppression = options.includeSpelled ? number : extractNumbers(value, { includeSpelled: true });
  const suppressedNegSpans = [
    ...condition.filter(c => c.kind === "negative_conditional").map(c => [c.index, c.end]),
    ...numbersForSuppression.filter(n => n.direction !== null).map(n => [n.start, n.end]),
  ];
  return {
    negation: extractNegation(value, suppressedNegSpans, said),
    restriction: extractRestriction(value),
    condition: condition.map(({ raw, kind, question }) => (question ? { raw, kind, question } : { raw, kind })),
    uncertainty: extractUncertainty(value),
    number,
    scope: extractScope(value),
    attribution: extractAttribution(value),
  };
}

/** Negation, restriction and condition only: the payload classes that are cheap to read on every fold. */
export function extractPolarity(text) {
  const value = typeof text === "string" ? text.normalize("NFC") : "";
  const condition = extractConditionWithSpans(value);
  return {
    negation: extractNegation(value, condition.filter(c => c.kind === "negative_conditional").map(c => [c.index, c.end])),
    restriction: extractRestriction(value),
    condition: condition.map(({ raw, kind }) => ({ raw, kind })),
  };
}

// Red flags: negations a reader must never lose. Bare "no", "not" and "without" are too common to flag
// unless they forbid an action ("no administrar", "not be given"); "do not" only as a command.
const RED_FLAG_WORDS = new Set(["must not", "should not", "shall not", "mustn't", "shouldn't", "never", "avoid", "prohibited", "forbidden",
  "nunca", "jamás", "evitar", "evite", "evítese", "prohibido", "prohibida", "prohibidos", "prohibidas",
  "mai", "eviteu", "eviti", "prohibit", "prohibits", "prohibides"]);
const RED_FLAG_COMMAND = /^[\s>*_\-+•\d.)]*(?:do\s+not|don't|don’t)(?![\p{L}])(?!\s+(?:worry|panic|hesitate)(?![\p{L}]))/iu;
const RED_FLAG_FORBIDS = /(?:^|[^\p{L}])(?:no\s+(?:se\s+)?(?:deb(?:e|en|es|ería|erían|erá|erán)(?![\p{L}])(?!\s+a(?![\p{L}]))|(?:administr|utiliz|us|combin|retir|inici|emple|asoci|mezcl)(?:ar|e|en)(?:se)?|suspend(?:er|a|an)(?:se)?|prescrib(?:ir|a|an)(?:se)?|recomiend\p{L}*|recomend\p{L}*|dar|dé)(?![\p{L}])|no\s+(?:es\s+|s['’])?(?:han?\s+(?:de(?![\p{L}])|d['’])|(?:administr|utilitz|us|combin|retir|inici|associ|barreg)(?:ar|eu|i|in)(?![\p{L}])|(?:suspen(?:dre|gueu|gui)|prescri(?:ure|viu|gueu|gui)|recoman\p{L}*)(?![\p{L}])|(?:donar|doneu)(?![\p{L}]))|not\s+(?:be\s+)?(?:given|used|recommended|administered|combined)(?![\p{L}]))/iu;
// Dose limits, do-not-use and boxed warnings anywhere in the sentence; "early warning" names a score, not a warning.
const RED_FLAG_LIMITS = /(?:^|[^\p{L}])(?:do\s+not\s+use|don['’]t\s+use|not\s+(?:to\s+be\s+used|for\s+use)|max(?:imum)?\s+(?:daily\s+)?doses?|dosis\s+m[aá]ximas?|dosis?\s+m[aà]xim(?:a|es)|m[aá]x(?:\.|imo|ima|imum)?\s*(?:(?:daily\s+)?doses?\s+|de\s+)?\d|(?:not|never)\s+(?:to\s+)?exceed|(?:no|sin)\s+(?:se\s+deben?\s+)?(?:superar|exceder|sobrepasar|superi|supereu|excedir|sobrepassar)|black[\s-]+box|boxed\s+warning|recuadro\s+negro|requadre\s+negre|advert[eè]nci(?:a|es)|(?<!early\s)warnings?|advertencias?)(?![\p{L}])/iu;
// "No contraindications", "not contraindicated", "sin contraindicaciones": descriptive, not a flag. Only function
// words may sit between: "no cardioselectivos contraindicados" is a contraindication.
const NEGATED_BEFORE = /(?:^|[^\p{L}])(?:no|not|without|sin|sense|cap|ningun[ao]?|ningún|never|nunca|mai)(?:\s+(?:hi\s+ha|cap|és|són|està|estan|té|tenen|hay|existe|existen|es|son|está|están|estar|tiene|tienen|is|are|be|been|any|known|una|un|la|las|el|los|absolute|absoluta|absoluto|absolutas|absolutos))*\s*$/iu;

const RULE_EXCEPTION_RE = wordRegex([
  "excepción", "excepciones", "exception", "exceptions", "excepció", "excepcions",
  "excepție", "excepția", "excepții", "excepțiile", "exceptând", "decât dacă", "doar dacă", "numai dacă", "cu excepția",
  "salvo que", "salvo si", "salvo cuando", "salvo", "excepto si", "excepto cuando", "excepto", "exceptuando", "a menos que",
  "solo si", "sólo si", "solo cuando", "sólo cuando", "únicamente si", "únicamente cuando",
  "except if", "except when", "except", "unless", "only when", "only if",
  "a menys que", "llevat de", "llevat del", "llevat dels", "llevat que", "llevat si",
  "tret de", "tret del", "tret dels", "tret que", "tret si", "excepte si", "excepte quan", "excepte", "exceptuant",
  "només si", "només quan",
], "iu");
// Chinese writes no space between words, so no word boundary holds there.
const ZH_EXCEPTION_RE = /除非|例外|除外/u;

/** Whether text states a rule carrying an explicit exception (except, unless, salvo, excepto, a menos que, llevat, tret). */
export function hasRuleException(text) {
  const value = typeof text === "string" ? text.normalize("NFC") : "";
  return RULE_EXCEPTION_RE.test(value) || ZH_EXCEPTION_RE.test(value);
}

const NOTHING_OF_RE = wordRegex(["nada de", "res de", "nothing"], "iu");

/**
 * Whether text orders something under a condition and forbids nothing before its first stop: "TC si empeora el dolor; si
 * no, no se hace" under a "Never" heading reads as a ban on the scan it asks for.
 */
export function isConditionalOrder(text) {
  const order = (typeof text === "string" ? text.normalize("NFC") : "").split(/;|\.(?=\s|$)/u)[0];
  const { negation, restriction, condition } = extractPolarity(order);
  return condition.some(token => token.kind === "conditional") && !negation.length && !restriction.length && !isRedFlag(order) && !NOTHING_OF_RE.test(order);
}

const MILD_ADVICE_RE = /(?:^|[^\p{L}])(?:no\s+(?:se\s+|es\s+|est[aá]n?\s+)?(?:recom[ie]+nda\p{L}*|aconsej\p{L}*|recoman\p{L}*|aconsell\p{L}*)|not\s+(?:\p{L}+ly\s+)?(?:recommended|advised)|(?:is|are|be)\s+(?:\p{L}+ly\s+)?(?:avoided|stopped|withheld)|(?:usually|generally|often|normally)\s+(?:avoided|stopped|withheld)|se\s+(?:evitan?|suelen?\s+(?:evitar|suspender|retirar))|s['’]eviten?|(?:suele[n]?|sol(?:en)?)\s+(?:evitarse|suspenderse|retirarse)|no\s+suele[n]?|not\s+usually|usually\s+not)(?![\p{L}])/iu;
const FLAT_BAN_RE = /(?:^|[^\p{L}])(?:never|nunca|jam[aá]s|mai|must|do\s+not|don['’]t|cannot|should\s+(?:not|be\s+avoided)|avoid|evitar|evit[ea]|eviteu|no\s+(?:se\s+)?(?:debe[n]?|puede[n]?|dar|usar|administrar|hacer)|contra-?indi[ck]\p{L}*|prohib\p{L}*|forbid\p{L}*)(?![\p{L}])/iu;
/** Whether text only advises against something ("no recomendada", "is avoided", "usually stopped"), and nowhere forbids it. */
export function isMildAdvice(text) {
  const value = typeof text === "string" ? text.normalize("NFC") : "";
  return MILD_ADVICE_RE.test(value) && !FLAT_BAN_RE.test(value);
}

// "Can cause arrest" warns; the harm verbs keep it from reading as leave to do something.
const PERMISSION_RE = /^(?:can|may|se\s+puede[n]?|es\s+pot|se\s+poate)\s+(?!(?:not|only|no|cause|lead|trigger|precipitate|provoke|mask|kill|be\s+(?:fatal|lethal)|causar|provocar|desencadenar|precipitar|enmascarar|matar)(?!\p{L}))/iu;
const TARGET_RE = /^[^:;.]{0,40}(?<!\p{L})(?:target|goal|objetivo|objectiu)(?:\s*\([^)]*\))?\s*:/iu;
/** Whether text gives leave or a target ("Can skip the drip if one meal is missed", "Glucose target: 6-10"): under a "Never" heading it would read as its opposite. */
export function isLeaveOrTarget(text) {
  const value = (typeof text === "string" ? text.normalize("NFC") : "").trim();
  return PERMISSION_RE.test(value) || TARGET_RE.test(value);
}

const BAN_LABEL_RE = /(?:^|[^\p{L}])(?:nunca|jam[aá]s|never|mai|prohib\p{L}*|forbid\p{L}*|evit\p{L}*|avoid\p{L}*|restric\p{L}*|error(?:e?s)?|mistakes?|pitfalls?|traps?|trampas?|paranys?|(?:pre)?cauci\p{L}*|(?:pre)?cautions?|cuidado|compte|peligr\p{L}*|perill\p{L}*|dangers?|(?:qu[eéè]|cu[aá]ndo|quan)\s+no|(?:what|when|who)\s+not|no\s+(?:hacer|usar|dar|fer|donar)|do\s+not|don['’]?ts?)(?![\p{L}])/iu;

/** Whether a heading or label bans what stands under it ("Contraindications", "Nunca", "Errores a evitar"). */
export const isBanLabel = text => isRedFlag(text) || BAN_LABEL_RE.test(typeof text === "string" ? text.normalize("NFC") : "");

const NOW_RE = wordRegex(["now", "ahora", "ara", "acum"], "iu");
const NOW_NOT_YET_RE = wordRegex(["for now", "right now", "por ahora", "de momento", "per ara", "deocamdată"], "iu");
const SINCE_WHEN_RE = new RegExp(
  `${BOUND_L}(?:after|from|past|beyond|by|tras|desde|pasad[ao]s|transcurrid[ao]s|a\\s+partir\\s+de|después\\s+de|passad[ae]s|després\\s+de|des\\s+de|după)\\s+(?:(?:l[ao]s|les|els|the|first|primer[ao]s|primer[es]s?|about|around|approximately|un[ao]s|aproximadamente|uns|unes|aproximadament|aproximativ|circa)\\s+){0,3}${NUM_PART}\\s*(?:[-–]\\s*${NUM_PART}\\s*)?(${UNIT_ALT})`,
  "iu",
);
const TIME_UNITS = new Set(["s", "min", "h", "d", "wk", "mo", "yr"]);

/**
 * The moment a "now" stands on and `text` leaves out: "After 24 hours the leak slows. The main loss is now by
 * evaporation." says nothing of today, so the line owes "After 24 hours". `before` is what the note says up to the quote,
 * from the start of the sentence ahead of it.
 */
export function undatedNow(text, before) {
  if (!NOW_RE.test(text) || NOW_NOT_YET_RE.test(text)) return null;
  const since = String(before ?? "").normalize("NFC").match(SINCE_WHEN_RE);
  if (!since || !TIME_UNITS.has(canonicalizeUnit(since[1]))) return null;
  return extractNumbers(text).some(token => TIME_UNITS.has(token.unit)) ? null : since[0];
}

// --- Language detection (EN / ES / CA / RO / ZH) & technical-term grounding ---
const LANG_WORDS = Object.freeze({
  en: new Set(["the", "and", "with", "without", "from", "before", "after", "when", "unless", "only", "never", "should", "must", "within", "between", "during", "while", "into", "upon", "under", "above", "below", "first", "each", "both", "other", "than", "that", "this", "these", "those", "which", "where", "what", "does", "not", "for", "are", "was", "were", "have", "has", "had", "may", "can", "give", "avoid", "until", "once"]),
  es: new Set(["los", "las", "del", "una", "unos", "unas", "para", "con", "sin", "por", "como", "pero", "más", "menos", "según", "desde", "hasta", "hacia", "tras", "ante", "bajo", "sobre", "durante", "mediante", "mientras", "cuando", "donde", "quien", "cual", "salvo", "excepto", "siempre", "nunca", "jamás", "solo", "sólo", "únicamente", "también", "tampoco", "está", "están", "este", "esta", "estos", "estas", "puede", "pueden", "debe", "deben", "cada", "todo", "toda", "todos", "todas", "antes", "después", "frente", "sino", "su", "sus"]),
  ca: new Set(["els", "dels", "als", "pel", "pels", "amb", "sense", "però", "més", "menys", "segons", "fins", "sota", "durant", "mitjançant", "quan", "llevat", "tret", "excepte", "sempre", "mai", "només", "únicament", "també", "tampoc", "està", "estan", "aquest", "aquesta", "aquests", "aquestes", "poden", "cal", "abans", "després", "davant", "dins", "fora", "perquè"]),
  ro: new Set(["și", "sau", "dar", "pentru", "fără", "prin", "până", "după", "înainte", "când", "unde", "dacă", "decât", "doar", "numai", "niciodată", "întotdeauna", "este", "sunt", "poate", "trebuie", "acest", "această", "acești", "aceeste", "fiecare", "toate", "toți", "între", "asupra", "peste", "către", "împotriva", "după"]),
});
// Words of another language's list that a line in this one also uses: "una barca … del canal" is Catalan as much as Spanish.
const SHARED_WORDS = Object.freeze({
  ca: new Set(["del", "una", "cada", "sobre", "has"]),
  es: new Set(["dar", "este", "once"]),
  ro: new Set(["este", "una", "sus", "are"]),
});

/** Detects the dominant supported language ("en" | "es" | "ca" | "ro" | "zh") of `text`, or null when too short/ambiguous. */
export function detectLanguage(text, ignored = new Set()) {
  const source = typeof text === "string" ? text.normalize("NFC") : "";
  const han = (source.match(/\p{Script=Han}/gu) ?? []).length;
  const tokens = source.toLowerCase().match(/[\p{L}][\p{L}'’·-]*/gu) ?? [];
  if (han >= 4 && han >= tokens.length * 0.4) return "zh";
  const scores = { en: 0, es: 0, ca: 0, ro: 0 };
  for (const raw of tokens) {
    const clean = raw.replace(/^['’]+|['’]+$/gu, "");
    if (ignored.has(clean)) continue;
    for (const [lang, lex] of Object.entries(LANG_WORDS)) if (lex.has(clean)) scores[lang] += 2;
    if (/^(?:l|d|n|s|m|t)['’][\p{L}]+$/u.test(clean) || clean.includes("·") || /[àèïòç]/u.test(clean) || /(?:ció|cions)$/u.test(clean)) scores.ca += 2;
    if (/[ăâîșț]/u.test(clean)) scores.ro += 3;
    if (/[ñ¿¡]/u.test(clean)) scores.es += 3;
    if (/ci[oó]n(?:es)?$/u.test(clean)) scores.es += 2;
    if (/tion(?:s)?$/u.test(clean)) scores.en += 2;
  }
  if (/[¿¡]/u.test(source)) scores.es += 2;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestLang, bestScore] = ranked[0], runnerUp = ranked[1][1];
  if (bestScore >= 4 && bestScore >= runnerUp * 1.6) return bestLang;
  return null;
}

/** True when `text` has enough prose to show it is written in a different language than `outLang`. */
export function isWrongLanguage(text, outLang) {
  if (!outLang || typeof text !== "string") return false;
  const source = text.normalize("NFC");
  if (outLang === "zh") {
    const han = (source.match(/\p{Script=Han}/gu) ?? []).length;
    const latin = (source.match(/[A-Za-zÀ-ɏ]{3,}/gu) ?? []).length;
    return han < 2 && latin >= 6;
  }
  const detected = detectLanguage(source, SHARED_WORDS[outLang]);
  return detected !== null && detected !== outLang;
}

const TUMOR_OMA = "(?:carcin|sarc|melan|linf|lymph|aden|hemat|haemat|gli|miel|myel|lip|fibr|terat|hepat|nefr|nephr|blast|granul|papil|papill|angi|mi|my|feocromocit|phaeochromocyt|pheochromocyt|meningi|schwann|tim|thym|mesoteli|mesotheli)oma";
const TECH_PREFIXES = ["cardio", "neuro", "nefro", "nephro", "hepato", "pulmo", "neumo", "pneumo", "gastro", "entero", "cerebro", "encefalo", "encephalo", "mio", "myo", "vaso", "angio", "arterio", "veno", "hemo", "haemo", "leuco", "leuko", "eritro", "erythro", "trombo", "thrombo", "inmuno", "immuno", "hiper", "hyper", "hipo", "hypo", "taqui", "tachy", "bradi", "brady", "pseudo", "seudo", "baro", "quimio", "chemo", "termo", "thermo", "osmo", "bronco", "broncho", "alveolo", "glomerulo", "tubulo", "atrio", "ventriculo", "muscarin", "nicotin", "adrenerg", "colinerg", "cholinerg"];
const TECH_RE = new RegExp(
  `^(?:tetany|tetania|tetanic|tetanic[oa]|tetanus|tetanos|sepsis|acidosis|alcalosis|alkalosis|tacit[oa]|usucapion|novacion|subrogacion|caducidad|(?:${TECH_PREFIXES.join("|")})[a-z]{3,}|[a-z]{2,}(?:a?emia|uria|patia|pathy|itis|(?<!d|pr|diagn)osis|${TUMOR_OMA}|lisis|lysis|penia|citosis|cytosis|cardia|pno?ea|plejia|plegia|fasia|phasia|trofia|trophy|plasia|ectomia|ectomy|otomia|otomy|ostomia|ostomy|scopia|scopy|grafia|graphy|algia|dinia|dynia|rrea|rrhoea|rrhea|rragia|rrhagia|rrhage|espasmo|spasm|megalia|megaly|malacia|necrosis|esclerosis|sclerosis|estenosis|stenosis|isquemia|ischa?emia|infarto|infarction|embolia|embolism|trombosis|thrombosis|o?edema|capnia|oxia|olol|pril|sartan|dipin[oa]|estatina|statin|caina|caine|micina|mycin|ciclina|cycline|floxacino|floxacin|cilina|cillin|zolam|prazol|prazole|tidina|tidine|setron|conazol|conazole|parina|parin|xaban|gatran|semida|semide|tiazida|thiazide|presina|pressin|efrina|ephrine|cortisona|cortisone))$`,
);
// Sheet-level grouping labels the prompt itself names ("a blood count" / "hemograma", "diagnóstico", "pronóstico").
const TERM_META_WORDS = new Set(["hemograma", "diagnostico", "diagnosis", "pronostico", "prognosis", "dosis", "dose"]);
const ACRONYM_RE = /\b(?:[A-Z][A-Z0-9]{2,7}|[A-Z]{2})\b/g;
const ACRONYM_SKIP = new Set(["AND", "NOT", "FOR", "THE", "SIN", "CON", "POR", "LAS", "LOS", "DEL", "UNA", "QUE", "SON", "MAS", "MIN", "MAX", "EUR", "USD", "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII"]);
// Two initials meet by chance in any text ("tapado por gas" is no TG), so their words must stand side by side.
const WORD_PAIR_RE = /(?=(?<![\p{L}\p{N}])(\p{L}[\p{L}\p{N}]*)(?:[^\S\n]+|\n|-)(?:(?:of|de|del)\s+)?(\p{L}[\p{L}\p{N}]*))/gu;
const FUNC_INITIAL = new Set(["of", "the", "and", "in", "to", "for", "with", "on", "by", "de", "del", "la", "el", "los", "las", "en", "con", "por", "para", "y", "e", "o", "a"]);

const MEDICAL_NOTE_RE = new RegExp(
  `${BOUND_L}(?:patients?|pacientes?|pacients?|doses?|dosis|mg|mcg|µg|mmol|mEq|mmHg|cmH2O|mL\\/min|clinical|cl[ií]nic[oa]s?|diagnos\\p{L}*|diagn[oó]stic\\p{L}*|treatments?|tratamient\\p{L}*|tractament\\p{L}*|therap\\p{L}*|terapi\\p{L}*|symptoms?|s[ií]ntomas?|s[ií]mptomes?|syndromes?|s[ií]ndromes?|diseases?|enfermedad\\p{L}*|malalti\\p{L}*|drugs?|f[aàá]rmac\\p{L}*|medicament\\p{L}*|anaesthes\\p{L}*|anestesi\\p{L}*|surger\\p{L}*|cirug[ií]a|blood|sangre|sang|serum|s[eé]ric[oa]|arterial|venous|venos[oa]|renal|cardiac\\p{L}*|card[ií]ac\\p{L}*|hepatic|hep[aá]tic[oa]|pulmonar\\p{L}*|myocard\\p{L}*|mioc[aá]rd\\p{L}*|ventricul\\p{L}*|insulin\\p{L}*|glucos\\p{L}*)${BOUND_R}`,
  "iu",
);

/** True when `text` (or a list of units) comes from a medical, physiological or clinical note rather than law, engineering or general prose. */
export function isMedicalText(value) {
  const text = Array.isArray(value) ? value.map(unit => unit?.text ?? "").join("\n") : String(value ?? "");
  if (MEDICAL_NOTE_RE.test(text)) return true;
  const words = (foldAscii(text).match(/[a-z]{5,}/g) ?? []).filter(word => !TERM_META_WORDS.has(word) && !/^(?:tacit[oa]|usucapion|novacion|subrogacion|caducidad)$/.test(word));
  return words.some(word => TECH_RE.test(word));
}

function singularForms(word) {
  const out = [word];
  if (word.endsWith("ies") && word.length > 5) out.push(`${word.slice(0, -3)}y`, `${word.slice(0, -3)}ia`);
  if (word.endsWith("es") && word.length > 5) out.push(word.slice(0, -2));
  if (word.endsWith("s") && word.length > 4) out.push(word.slice(0, -1));
  return out;
}

const ACRONYM_PREFIXES = ["keto", "electro", "echo", "intra", "extra", "inter", "sub", "anti", "non", ...TECH_PREFIXES].sort((a, b) => b.length - a.length);

function splitInitialsParts(word) {
  for (const prefix of ACRONYM_PREFIXES) {
    if (word.startsWith(prefix) && word.length >= prefix.length + 4) return [prefix, word.slice(prefix.length)];
  }
  return [word];
}

/** Precomputed technical vocabulary and acronyms of a source note or chunk. */
export function sourceTerms(text) {
  const rawText = typeof text === "string" ? text.normalize("NFC") : "";
  // A formula writes HCO3 as \text{HCO}_3.
  const clean = rawText.replace(/\\[a-zA-Z]+/g, " ").replace(/(\p{L})\}?_\{?(?=\d)/gu, "$1");
  const rawWords = clean.match(/[\p{L}][\p{L}\p{N}]*/gu) ?? [];
  const vocab = new Set(), prefixes = new Set();
  const add = word => {
    for (const base of singularForms(word)) {
      vocab.add(base); vocab.add(`${base}s`); vocab.add(`${base}es`);
      for (const prefix of TECH_PREFIXES) if (base.startsWith(prefix) && base.length > prefix.length + 2) prefixes.add(prefix);
      if (base.endsWith("y") && base.length > 4) vocab.add(`${base.slice(0, -1)}ies`);
      if (/[oa]$/.test(base) && base.length > 4) {
        const stem = base.slice(0, -1);
        vocab.add(`${stem}a`); vocab.add(`${stem}o`); vocab.add(`${stem}os`); vocab.add(`${stem}as`);
      }
      if (base.endsWith("able") || base.endsWith("ible")) vocab.add(`${base.slice(0, -2)}ility`);
      if (base.endsWith("selective")) vocab.add(`${base.slice(0, -1)}ity`);
      if (base.endsWith("al")) vocab.add(`${base}ly`);
      if (base.endsWith("ic")) vocab.add(`${base}ally`);
      if (base.endsWith("ile")) vocab.add(`${base.slice(0, -1)}ity`);
      if (base.endsWith("ility")) vocab.add(`${base.slice(0, -5)}le`);
    }
  };
  const foldedWords = rawWords.map(foldAscii);
  foldedWords.forEach(add);
  for (let index = 0; index + 1 < foldedWords.length; index++) add(foldedWords[index] + foldedWords[index + 1]);
  const rawContent = (clean.match(/[\p{L}\p{N}]+/gu) ?? []).map(foldAscii).filter(word => !FUNC_INITIAL.has(word));
  const acronyms = new Set(clean.match(ACRONYM_RE) ?? []);
  for (const [, singular] of clean.matchAll(/\b([A-Z][A-Z0-9]{1,7})s\b/g)) acronyms.add(singular);
  for (const sub of clean.match(/(?:CO2|HCO3|H2O|N2O|PaO2|PaCO2|FiO2|SpO2|SaO2|SvO2|EtCO2)/g) ?? []) {
    acronyms.add(sub);
    if (sub.endsWith("CO2")) acronyms.add("CO2");
    if (sub.endsWith("O2")) acronyms.add("O2");
  }
  for (const tokenSequence of [rawContent, rawContent.flatMap(splitInitialsParts)]) {
    for (let index = 0; index < tokenSequence.length; index++) {
      let initials = "";
      for (let span = 0; span < 6 && index + span < tokenSequence.length; span++) {
        initials += tokenSequence[index + span][0].toUpperCase();
        if (initials.length >= 3) acronyms.add(initials);
      }
    }
  }
  const pairs = [...foldAscii(clean).matchAll(WORD_PAIR_RE)].map(([, first, second]) => [first, second]).filter(pair => !pair.some(word => FUNC_INITIAL.has(word)));
  for (const [first, second] of [...pairs, ...rawContent.map(splitInitialsParts)]) if (second) acronyms.add(`${first[0]}${second[0]}`.toUpperCase());
  return { vocab, prefixes, acronyms, lang: detectLanguage(rawText) };
}

/**
 * Reports technical words or domain acronyms in `text` that `source` (the note text or its `sourceTerms`) does not have.
 * Distinct clinical suffixes (`tetany` vs `tetanic`, `nephritic` vs `nephrotic`, `acidosis` vs `acidaemia`) never match each other.
 */
export function checkTerms(text, source) {
  const line = typeof text === "string" ? text.normalize("NFC") : "";
  const src = source && typeof source === "object" && source.vocab instanceof Set ? source : sourceTerms(String(source ?? ""));
  const lineLang = detectLanguage(line);
  // Cross-language translation changes word roots legitimately; same-language items must keep the note's own technical words.
  // A title of two words is too short to show its language, so a sheet written in another one says so (`translated`).
  if (src.lang && (lineLang ? src.lang !== lineLang : src.translated)) return { ok: true, status: "pass", extra: [], findings: [] };
  const extra = [];
  const compoundGrounded = form => TECH_PREFIXES.some(prefix => form.startsWith(prefix) && src.prefixes.has(prefix) && src.vocab.has(form.slice(prefix.length)));
  for (const raw of line.match(/[\p{L}][\p{L}\p{N}]*/gu) ?? []) {
    const forms = singularForms(foldAscii(raw));
    if (forms.some(form => TERM_META_WORDS.has(form))) continue;
    if (forms.some(form => form.length >= 5 && TECH_RE.test(form)) && !forms.some(form => src.vocab.has(form) || compoundGrounded(form))) extra.push(raw);
  }
  for (const acronym of line.match(ACRONYM_RE) ?? []) {
    if (!ACRONYM_SKIP.has(acronym) && !src.acronyms.has(acronym) && !src.vocab.has(foldAscii(acronym))) extra.push(acronym);
  }
  const unique = [...new Set(extra)];
  if (!unique.length) return { ok: true, status: "pass", extra: [], findings: [] };
  return {
    ok: false,
    status: "fail",
    extra: unique,
    findings: [{
      class: "scope",
      code: "ungrounded_term",
      message: `Technical term not in source note: ${unique.join(", ")}`,
      extra: unique,
      action: "retry",
    }],
  };
}

/** Whether a sentence carries a red flag: a contraindication, dose limit, warning, never, avoid, must not, or a command not to act. */
export function isRedFlag(text) {
  const value = typeof text === "string" ? text.normalize("NFC") : "";
  if (RED_FLAG_COMMAND.test(value) || RED_FLAG_FORBIDS.test(value) || RED_FLAG_LIMITS.test(value)) return true;
  if (collectMatches(value, CONTRAINDICATION_RE).some(m => !NEGATED_BEFORE.test(value.slice(0, m.index + m.raw.search(/\p{L}/u))))) return true;
  return extractNegation(value).some(token => RED_FLAG_WORDS.has(token.raw.toLowerCase().replace(/\s+/g, " ")));
}

// --- Format / injection check ---
const MD_IMAGE_RE = /!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const MD_LINK_RE = /\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const STRAY_MD_LINK_RE = /\]\(/g;
const SCRIPT_STYLE_BLOCK_RE = /<(script|style)\b[^>]*>(?:[\s\S]*?<\/\1\s*>|[\s\S]*$)/gi;
const BLOCK_HTML_TAG_RE = /<\/?(?:br|p|div|li|ul|ol|tr|td|th|table|hr|h[1-6]|img|iframe|svg|object|embed|form|input|blockquote|pre|video|audio|details|marquee|dialog|section|article|header|footer|nav|aside|main)\b(?:[\s/][^<>]*)?\/?>/gi;
const HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:[\s/][^<>]*)?\/?>/g;
const UNCLOSED_DANGEROUS_TAG_RE = /<\/?(?:(?:a|img|script|iframe|svg|object|embed|style|link|meta|form|input|body|html|video|audio|details|marquee|source|track|base|textarea|select|button|dialog|math|template|frameset|frame|applet|noscript)\b[^<>]*|[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*=[^<>]*|\/[^<>]*))/gi;
const URL_SCHEME_RE = /\b(?:(?:https?|ftp|file):\/\/|(?:javascript|vbscript):|data:(?=\S))(?:[^\s<>]*[^\s<>.,;:!?])?/gi;
const FENCE_LINE_RE = /(?:^|\n)[ \t]*(?:```+|~~~+)[^\n]*/g;
const INLINE_FENCE_RE = /```+|~~~/g;

export function checkFormat(text) {
  const source = typeof text === "string" ? text : "";
  const reasons = [];
  let sanitized = source;

  const mark = (code, match) => {
    reasons.push({ code, raw: match });
  };

  // Ten strip passes and one to confirm; every changing pass shortens the text.
  let settled = false;
  for (let pass = 0; pass < 11; pass += 1) {
    const prev = sanitized;

    sanitized = sanitized.replace(MD_IMAGE_RE, (m, alt) => (mark("markdown_link", m), alt));
    sanitized = sanitized.replace(MD_LINK_RE, (m, label) => (mark("markdown_link", m), label));
    sanitized = sanitized.replace(STRAY_MD_LINK_RE, m => (mark("markdown_link", m), " "));
    sanitized = sanitized.replace(SCRIPT_STYLE_BLOCK_RE, m => (mark("html", m), " "));
    sanitized = sanitized.replace(BLOCK_HTML_TAG_RE, m => (mark("html", m), " "));
    sanitized = sanitized.replace(HTML_TAG_RE, m => (mark("html", m), ""));
    sanitized = sanitized.replace(URL_SCHEME_RE, m => (mark("url", m), " "));
    sanitized = sanitized.replace(FENCE_LINE_RE, m => (mark("fence", m.trim()), "\n"));
    sanitized = sanitized.replace(INLINE_FENCE_RE, m => (mark("fence", m), " "));

    if (sanitized !== prev) continue;

    sanitized = sanitized.replace(UNCLOSED_DANGEROUS_TAG_RE, m => (mark("html", m), " "));
    if (sanitized === prev) { settled = true; break; }
  }

  // Markup nested past the pass budget is still markup: none of the line is safe to show.
  sanitized = settled ? normalizeSpace(sanitized) : "";

  if (!reasons.length) {
    return { ok: true, status: "pass", findings: [], sanitized: source };
  }
  const extra = [...new Set(reasons.map(r => r.raw))];
  const findings = [{
    class: "format",
    code: "unsafe_format",
    message: `Stripped disallowed format/injection markup: ${extra.join(", ")}`,
    extra,
    action: "strip",
  }];
  return { ok: false, status: "fail", findings, sanitized };
}

// --- Per-class semantic comparisons ---
// Three wordings part a "no" from what it negates. Joined, "si entonces no llega" is "si no llega", "no hace falta
// ninguna" negates once (never across "y": "no A y ninguna B" is two), and "no es técnicamente posible" is
// "técnicamente no posible".
const PARTED_IF_NOT_RE = new RegExp(`${BOUND_L}(si)\\s+(?:entonces|aún|todavía|aleshores|llavors|encara)\\s+(no)${BOUND_R}`, "giu");
const SECOND_NONE_RE = new RegExp(`(?<=${BOUND_L}(?:no|sin|sense)(?:\\s+(?!(?:y|e|o|u|i|ni|pero|però|sino)${BOUND_R})[^\\s.,;:!?]+){0,6}\\s+)(?:ningún|ningun[oa]s?|ningú)${BOUND_R}`, "giu");
const PARTED_POSSIBLE_RE = new RegExp(`${BOUND_L}(no|not)\\s+((?:(?:es|son|sea|sean|era|fue|és|són|sigui|be)\\s+)?(?:\\p{L}+(?:mente|ment|ly)\\s+)?)(?=poss?ibles?${BOUND_R})`, "giu");
const joinNegations = text => text.replace(PARTED_IF_NOT_RE, "$1 $2").replace(SECOND_NONE_RE, "").replace(PARTED_POSSIBLE_RE, "$2$1 ");

const LOOSENED_RE = wordRegex([
  "only", "solely", "exclusively", "strictly", "but", "other than", "apart from", "aside from", "outside", "exception", "exceptions", "exempt", "exempted", "however", "although",
  "solo", "sólo", "únicamente", "exclusivamente", "solamente", "pero", "sino", "aunque", "menos", "fuera de", "aparte de", "excepción", "excepciones", "exento", "exenta", "exentos", "exentas", "distinto de", "distinta de",
  "només", "únicament", "exclusivament", "però", "sinó", "menys", "fora de", "a part de", "excepció", "excepcions", "exempt", "exempts",
]);
const isLoosened = text => collectMatches(text, LOOSENED_RE).length > 0;

function compareNegation(lineTokens, evTokens, lineCond, evCond, action, loosened) {
  const evPlain = evTokens.filter(t => t.kind === "negation" || t.kind === "contraindication");
  const linePlain = lineTokens.filter(t => t.kind === "negation" || t.kind === "contraindication");
  const evExc = evTokens.filter(t => t.kind === "exception");
  const lineExc = lineTokens.filter(t => t.kind === "exception");
  const lineHasNegCond = lineCond.some(c => c.kind === "negative_conditional");

  const findings = [];
  if (evPlain.length > 0 && linePlain.length === 0) {
    const missing = [...new Set(evPlain.map(t => t.raw))];
    findings.push({
      class: "negation",
      code: "dropped_negation",
      message: `Negation polarity dropped; missing: ${missing.join(", ")}`,
      missing,
      action,
    });
  } else if (linePlain.length > 0 && linePlain.length < evPlain.length) {
    // Each negated clause keeps its own negation: dropping one of several flips that clause while polarity survives.
    const left = linePlain.map(t => foldAscii(t.raw));
    const missing = [...new Set(evPlain.filter(t => {
      const at = left.indexOf(foldAscii(t.raw));
      if (at < 0) return true;
      left.splice(at, 1);
      return false;
    }).map(t => t.raw))];
    findings.push({
      class: "negation",
      code: "dropped_negation",
      message: `Negation dropped from one of ${evPlain.length} negated clauses; missing: ${(missing.length ? missing : evPlain.map(t => t.raw)).join(", ")}`,
      missing: missing.length ? missing : [...new Set(evPlain.map(t => t.raw))],
      action,
    });
  } else if (evPlain.length === 0 && linePlain.length > 0) {
    const extra = [...new Set(linePlain.map(t => t.raw))];
    findings.push({
      class: "negation",
      code: "invented_negation",
      message: `Negation polarity introduced without evidence: ${extra.join(", ")}`,
      extra,
      action,
    });
  }

  // "Only", a condition or another wording of "but not" in the source may come back as "except"; a flat rule may not.
  if (lineExc.length > 0 && evExc.length === 0 && !evCond.length && !loosened) {
    const extra = [...new Set(lineExc.map(t => t.raw))];
    findings.push({
      class: "negation",
      code: "invented_exception",
      message: `Exception introduced without evidence: ${extra.join(", ")}`,
      extra,
      action,
    });
  }

  if (evExc.length > 0 && lineExc.length === 0 && !lineHasNegCond) {
    const missing = [...new Set(evExc.map(t => t.raw))];
    findings.push({
      class: "negation",
      code: "dropped_exception",
      message: `Exception token dropped; missing: ${missing.join(", ")}`,
      missing,
      action,
    });
  }
  return findings;
}

function compareRestriction(lineTokens, evTokens, action) {
  const findings = [];
  for (const kind of ["exclusivity", "universality"]) {
    const evKind = evTokens.filter(t => t.kind === kind);
    const lineKind = lineTokens.filter(t => t.kind === kind);
    if (evKind.length > 0 && lineKind.length === 0) {
      const missing = [...new Set(evKind.map(t => t.raw))];
      findings.push({
        class: "restriction",
        code: "dropped_restriction",
        message: `Restriction (${kind}) dropped; missing: ${missing.join(", ")}`,
        missing,
        action,
      });
    }
  }
  return findings;
}

// "K < 3.5 → 40 mmol" says "40 mmol if K < 3.5": an arrow keeps a condition when half of the condition's words and all
// its numbers stand before it. A colon does not: "There is fever: withdraw" states the fever. Returns the tokens of `evidenceText` the line keeps in no such way.
function conditionsOwed(line, evidenceText) {
  const words = text => (foldAscii(text).match(/\d+(?:\.\d+)?|[a-z]{2,}/g) ?? []).filter(word => !STOPWORDS.has(word));
  const heads = line.split("→").slice(0, -1).map(part => new Set(words(part.split(/[;.](?!\d)|\n/u).at(-1))));
  return extractConditionWithSpans(evidenceText).filter(token => {
    if (token.kind !== "conditional") return true;
    const clause = words(evidenceText.slice(token.end).split(/[,;:.)](?!\d)|\n/u)[0]);
    return !clause.length || !heads.some(head => clause.filter(word => head.has(word)).length * 2 >= clause.length
      && clause.every(word => !/\d/.test(word) || head.has(word)));
  });
}

function compareCondition(lineTokens, evTokens, lineNeg, evNegation, action, owed = evTokens) {
  const findings = [];
  const evNeg = evTokens.filter(t => t.kind === "negative_conditional");
  const lineNegCond = lineTokens.filter(t => t.kind === "negative_conditional");
  const lineHasException = lineNeg.some(t => t.kind === "exception");

  if (evNeg.length > 0 && lineNegCond.length === 0 && !lineHasException) {
    const missing = [...new Set(evNeg.map(t => t.raw))];
    findings.push({
      class: "condition",
      code: "dropped_negative_condition",
      message: `Negative condition dropped or inverted; missing: ${missing.join(", ")}`,
      missing,
      action,
    });
  }

  const evPos = evTokens.filter(t => t.kind === "conditional");
  const linePos = lineTokens.filter(t => t.kind === "conditional");
  const owedPos = owed.filter(t => t.kind === "conditional");
  if (owedPos.length > 0 && linePos.length === 0) {
    const missing = [...new Set(owedPos.map(t => t.raw))];
    findings.push({
      class: "condition",
      code: "dropped_condition",
      message: `Condition dropped; missing: ${missing.join(", ")}`,
      missing,
      action,
    });
  }

  // More conditions than the evidence holds: the line adds a "cuando"/"when"/"unless" the source never set.
  // An evidence exception ("salvo", "except") may come back as "unless". Questions set no condition.
  const evExceptions = evNegation.filter(t => t.kind === "exception").length;
  const assertedPos = linePos.filter(t => !t.question);
  const assertedNeg = lineNegCond.filter(t => !t.question);
  const added = [
    ...(assertedPos.length > evPos.length ? assertedPos : []),
    ...(assertedNeg.length > evNeg.length + evExceptions ? assertedNeg : []),
  ];
  if (added.length > 0) {
    const extra = [...new Set(added.map(t => t.raw))];
    findings.push({
      class: "condition",
      code: "invented_condition",
      message: `Condition added without evidence: ${extra.join(", ")}`,
      extra,
      action,
    });
  }
  // Temporal direction is payload too: a supported duration does not license "after" instead of "before".
  // Count each relation separately, so one preserved qualifier cannot cover a second omitted clause.
  for (const kind of ["temporal_before", "temporal_after"]) {
    const expected = evTokens.filter(token => token.kind === kind);
    const actual = lineTokens.filter(token => token.kind === kind);
    if (actual.length < expected.length) {
      const missing = [...new Set(expected.map(token => token.raw))];
      findings.push({
        class: "condition", code: "dropped_temporal_condition",
        message: `Temporal condition dropped or reversed; missing: ${missing.join(", ")}`,
        missing, action,
      });
    }
    const asserted = actual.filter(token => !token.question);
    if (asserted.length > expected.length) {
      const extra = [...new Set(asserted.map(token => token.raw))];
      findings.push({
        class: "condition", code: "invented_temporal_condition",
        message: `Temporal condition added without evidence: ${extra.join(", ")}`,
        extra, action,
      });
    }
  }
  return findings;
}

function compareUncertainty(lineTokens, evTokens, action) {
  const evHedges = evTokens.filter(t => t.tier !== "certainty");
  if (!evHedges.length) return [];

  const lineHedges = lineTokens.filter(t => t.tier !== "certainty");
  const evCert = evTokens.filter(t => t.tier === "certainty");
  const lineCert = lineTokens.filter(t => t.tier === "certainty");
  const findings = [];

  if (lineCert.length > 0 && evCert.length === 0) {
    const missing = [...new Set(evHedges.map(t => t.raw))];
    const extra = [...new Set(lineCert.map(t => t.raw))];
    findings.push({
      class: "uncertainty",
      code: "upgraded_to_certainty",
      message: `Uncertainty (${missing.join(", ")}) upgraded to certainty (${extra.join(", ")})`,
      missing,
      extra,
      action,
    });
    return findings;
  }

  if (lineHedges.length === 0) {
    const missing = [...new Set(evHedges.map(t => t.raw))];
    findings.push({
      class: "uncertainty",
      code: "dropped_uncertainty",
      message: `Uncertainty/frequency dropped (upgraded to certainty); missing: ${missing.join(", ")}`,
      missing,
      action,
    });
    return findings;
  }

  const evTiers = new Set(evHedges.map(t => t.tier));
  const lineTiers = new Set(lineHedges.map(t => t.tier));

  if (evTiers.has("low") && !evTiers.has("high") && lineTiers.has("high") && !lineTiers.has("low")) {
    findings.push({
      class: "uncertainty",
      code: "upgraded_frequency",
      message: `Low frequency upgraded to high frequency`,
      missing: [...new Set(evHedges.filter(t => t.tier === "low").map(t => t.raw))],
      extra: [...new Set(lineHedges.filter(t => t.tier === "high").map(t => t.raw))],
      action,
    });
  } else if (evTiers.has("mid") && !evTiers.has("high") && lineTiers.has("high") && !lineTiers.has("mid")) {
    findings.push({
      class: "uncertainty",
      code: "upgraded_frequency",
      message: `Possibility upgraded to high frequency`,
      missing: [...new Set(evHedges.filter(t => t.tier === "mid").map(t => t.raw))],
      extra: [...new Set(lineHedges.filter(t => t.tier === "high").map(t => t.raw))],
      action,
    });
  } else if (evTiers.has("high") && !evTiers.has("low") && lineTiers.has("low") && !lineTiers.has("high")) {
    findings.push({
      class: "uncertainty",
      code: "inverted_frequency",
      message: `High frequency downgraded to rare`,
      missing: [...new Set(evHedges.filter(t => t.tier === "high").map(t => t.raw))],
      extra: [...new Set(lineHedges.filter(t => t.tier === "low").map(t => t.raw))],
      action,
    });
  }
  return findings;
}

const limitReadings = token => ("also" in token ? [token.direction, token.also] : [token.direction]);
/** Whether two numbers point the same way: a symbol, a comparator phrase, or a limit word that means the same. Two limit words must agree, so a maximum never stands for a minimum. */
const sameLimit = (a, b) => (a.direction === null && b.direction === null && a.also && b.also
  ? a.also === b.also
  : limitReadings(a).some(reading => limitReadings(b).includes(reading)));
const sameNumericValue = (a, b) => a.value === b.value || a.dotted === b.value || b.dotted === a.value;
// The ends a range may be read as: both plain, or every dotted end in thousands.
const rangeReadings = token => [[token.value, token.high], [token.dotted ?? token.value, token.dottedHigh ?? token.high]];
const sameRange = (a, b) => rangeReadings(a).some(([low, high]) => rangeReadings(b).some(ends => ends[0] === low && ends[1] === high));

function numberMatches(lineNum, evNums, peerLineNums = []) {
  if (lineNum.high !== undefined) {
    const exactRange = evNums.some(
      e => e.high !== undefined && sameRange(e, lineNum) && e.unit === lineNum.unit && sameLimit(e, lineNum),
    );
    if (exactRange) return { ok: true };
    // Allow range composed from two evidence numbers sharing the same unit ("20% to 30%", "up to 20% to 30%").
    const hasLow = evNums.some(e => e.high === undefined && sameNumericValue(e, lineNum) && e.unit === lineNum.unit && e.direction === lineNum.direction);
    const hasHigh = evNums.some(e => e.high === undefined && sameNumericValue(e, { value: lineNum.high, dotted: lineNum.dottedHigh }) && e.unit === lineNum.unit && (e.direction === null || e.direction === lineNum.direction));
    if (hasLow && hasHigh) return { ok: true };
    const sameRangeVals = evNums.filter(e => e.high !== undefined && sameRange(e, lineNum));
    if (sameRangeVals.some(e => e.unit === lineNum.unit)) return { ok: false, code: "direction_mismatch" };
    if (sameRangeVals.length > 0) return { ok: false, code: "unit_mismatch" };
    return { ok: false, code: "invented_number" };
  }

  const exact = evNums.some(
    e => e.high === undefined && sameNumericValue(e, lineNum) && e.unit === lineNum.unit && sameLimit(e, lineNum),
  );
  if (exact) return { ok: true };

  if (lineNum.direction === null && peerLineNums.length > 0) {
    const matchesRangePair = evNums.some(e =>
      e.high !== undefined
      && e.direction === null
      && e.unit === lineNum.unit
      && rangeReadings(e).some(ends => ends.includes(lineNum.value)
        && peerLineNums.some(p => p !== lineNum && p.high === undefined && p.direction === null && p.unit === e.unit && p.value === ends[ends[0] === lineNum.value ? 1 : 0])),
    );
    if (matchesRangePair) return { ok: true };
  }

  const sameVal = evNums.filter(e => e.high === undefined && sameNumericValue(e, lineNum));
  if (sameVal.some(e => e.unit === lineNum.unit)) return { ok: false, code: "direction_mismatch" };
  if (sameVal.length > 0) return { ok: false, code: "unit_mismatch" };
  return { ok: false, code: "invented_number" };
}

// "raises levels 20 %" comes back as "↑ 20 %". "Raise to 20 mg" does not: there the number is the target, not the change.
const CHANGE_WORDS = {
  "↑": /(?<!\p{L})(?:rais|ris(?:e|es|ing)(?!\p{L})|increas|elevat|aument|increment|elev|sube|subi|augment|puj)\p{L}*(?:\s+\S+){0,5}\s+$/iu,
  "↓": /(?<!\p{L})(?:lower|decreas|reduc|fall|drop|declin|dismin|desc[ei]|baja|redue|baix)\p{L}*(?:\s+\S+){0,5}\s+$/iu,
};
const CHANGE_TARGET_RE = /(?<!\p{L})(?:to|a|hasta|fins a)\s+$/iu;
function changeInWords(num, evNums, evText) {
  const words = CHANGE_WORDS[num.direction];
  return Boolean(words) && evNums.some(ev => {
    if (ev.direction !== null || !numberMatches({ ...num, direction: null }, [ev]).ok) return false;
    const before = evText.slice(Math.max(0, ev.start - 64), ev.start).split(/[,;:.](?!\d)|\n/u).at(-1);
    return words.test(before) && !CHANGE_TARGET_RE.test(before);
  });
}

function compareNumbers(text, lineNums, evNums, evText) {
  const badSpans = [];
  const findings = [];
  for (const num of lineNums) {
    const verdict = changeInWords(num, evNums, evText) ? { ok: true } : numberMatches(num, evNums, lineNums);
    if (verdict.ok) continue;
    badSpans.push(num);
    findings.push({
      class: "number",
      code: verdict.code,
      message: `Number "${num.raw}" not grounded in evidence (${verdict.code})`,
      extra: [num.raw],
      action: "gap",
    });
  }
  if (!badSpans.length) return { findings, sanitized: text };

  // Replace offending spans right-to-left with the visible gap marker "—?".
  let sanitized = text;
  for (const span of [...badSpans].sort((a, b) => b.start - a.start)) {
    // A span from a limit word into its bold number ("más de **48") holds one mark of a pair: it stays, or the other shows.
    const mark = ["**", "=="].find(each => sanitized.slice(span.start, span.end).split(each).length % 2 === 0) ?? "";
    sanitized = `${sanitized.slice(0, span.start)}${mark}${NUMBER_GAP}${sanitized.slice(span.end)}`;
  }
  return { findings, sanitized };
}

function compareScope(lineTokens, evTokens, action) {
  const lineSet = new Set(lineTokens.map(t => t.canonical));
  const missing = [];
  for (const ev of evTokens) {
    if (!lineSet.has(ev.canonical)) missing.push(ev.raw);
  }
  if (!missing.length) return [];
  return [{
    class: "scope",
    code: "dropped_scope",
    message: `Scope dropped; missing: ${missing.join(", ")}`,
    missing,
    action,
  }];
}

function compareAttribution(lineTokens, evTokens, action, lineStr = "") {
  const evSources = evTokens.filter(t => t.kind === "source");
  const lineSources = new Set(lineTokens.filter(t => t.kind === "source").map(t => t.canonical));

  if (evSources.length > 0) {
    const missing = evSources
      .filter(s => {
        if (lineSources.has(s.canonical)) return false;
        if (lineStr && ACRONYM_SOURCE_RE.test(s.canonical)) {
          return !new RegExp(`${BOUND_L}${escapeRe(s.canonical)}${BOUND_R}`, "u").test(lineStr);
        }
        return true;
      })
      .map(s => s.raw);
    if (!missing.length) return [];
    return [{
      class: "attribution",
      code: "dropped_attribution",
      message: `Attribution source dropped; missing: ${missing.join(", ")}`,
      missing,
      action,
    }];
  }

  const evCues = evTokens.filter(t => t.kind === "cue");
  if (evCues.length > 0 && lineTokens.length === 0) {
    const missing = [...new Set(evCues.map(c => c.raw))];
    return [{
      class: "attribution",
      code: "dropped_attribution",
      message: `Attribution cue dropped; missing: ${missing.join(", ")}`,
      missing,
      action,
    }];
  }
  return [];
}

// --- 8. Glass pins check ---
const STOPWORDS = new Set([
  // ES
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "a", "en", "por", "para", "con", "que", "es", "son", "se", "su", "sus", "y", "o", "u", "como", "lo", "le", "les",
  // CA
  "els", "dels", "als", "amb", "com",
  // EN
  "the", "a", "an", "of", "to", "in", "for", "on", "at", "by", "with", "that", "this", "is", "are", "was", "were", "be", "been", "being", "as", "and", "or", "it", "its", "from",
]);

function significantTokens(text) {
  const folded = foldAscii(text);
  const words = folded.match(/[a-z0-9]+/g) ?? [];
  return words.filter(w => w.length > 1 && !STOPWORDS.has(w));
}

function pinQuote(pin) {
  if (typeof pin === "string") return pin;
  if (pin && typeof pin === "object") {
    if (typeof pin.quote === "string") return pin.quote;
    if (typeof pin.text === "string") return pin.text;
  }
  return "";
}

const CLAUSE_SPLIT_RE = /(?:[;!?\n]+|(?<!\bal)\.(?=\s|$))/u;
const SUBCLAUSE_INTRO_RE = new RegExp(
  `${BOUND_L}(?:a\\s+menos\\s+que|salvo\\s+que|salvo\\s+si|salvo\\s+cuando|excepto\\s+si|excepto\\s+cuando|a\\s+menys\\s+que|llevat|tret\\s+(?:de|dels?|que|si)|excepte|except\\s+if|except\\s+when|unless|salvo|excepto|except)${BOUND_R}`,
  "iu",
);

function buildDirectPinRegex(normPin) {
  let prefix = "";
  if (/^\d/.test(normPin)) prefix = "(?<![\\p{L}\\p{N}_.\\-−])";
  else if (/^[\p{L}\p{N}_]/u.test(normPin)) prefix = BOUND_L;

  let suffix = "";
  if (/\d$/.test(normPin)) suffix = "(?![\\p{L}\\p{N}_/])(?!\\.\\d)";
  else if (/[\p{L}\p{N}_%]$/u.test(normPin)) suffix = "(?![\\p{L}\\p{N}_/])";

  return new RegExp(`${prefix}${escapeRe(normPin)}${suffix}`, "u");
}

function pinCoveredInClause(clauseStr, normPin, pinDirectRe, pinPayload, pinWords) {
  const normClause = normalizeSpace(foldAscii(clauseStr));
  if (!normClause) return false;

  const clausePayload = extractPayload(clauseStr, { includeSpelled: true });
  const pinPlainNeg = pinPayload.negation.filter(t => t.kind === "negation" || t.kind === "contraindication");
  const clausePlainNeg = clausePayload.negation.filter(t => t.kind === "negation" || t.kind === "contraindication");
  // A pin quoting a bare number ("8 mmol/L") is covered by the line that keeps it with its direction
  // ("más de 8 mmol/L"): the pin asks for the number, and the evidence check owns the direction. A pin that
  // quotes the direction itself ("más de 8 mmol/L") still needs that same direction.
  const undirected = clausePayload.number.map(n => ({ ...n, direction: null }));
  const numbersOk = () =>
    pinPayload.number.filter(n => !n.spelled).every(num =>
      numberMatches(num, num.direction === null ? undirected : clausePayload.number, pinPayload.number).ok);

  const directMatch = pinDirectRe.exec(normClause);
  if (directMatch) {
    if (!numbersOk()) return false;
    if (pinPlainNeg.length > 0) return clausePlainNeg.length > 0;
    if (clausePlainNeg.length === 0) return true;
    const matchStart = directMatch.index;
    const beforeAndMatch = normClause.slice(0, matchStart + directMatch[0].length);
    const intro = SUBCLAUSE_INTRO_RE.exec(beforeAndMatch);
    if (intro && intro.index <= matchStart) {
      const subClause = normClause.slice(intro.index);
      const subNeg = extractPayload(subClause, { includeSpelled: true }).negation
        .filter(t => t.kind === "negation" || t.kind === "contraindication");
      if (subNeg.length === 0) return true;
    }
    return false;
  }

  if (pinWords.length < 3) return false;

  const clauseWords = new Set(significantTokens(clauseStr));
  let hits = 0;
  for (const w of pinWords) {
    if (clauseWords.has(w)) hits += 1;
  }
  if (hits / pinWords.length < 0.65) return false;

  if (compareNegation(clausePayload.negation, pinPayload.negation, clausePayload.condition, pinPayload.condition, "out_of_fold").length > 0) {
    return false;
  }
  return numbersOk();
}

function pinCoveredInLine(lineStr, quote) {
  const quoteClauses = String(quote ?? "").split(CLAUSE_SPLIT_RE).map(s => s.trim()).filter(Boolean);
  if (!quoteClauses.length) return true;

  const pinText = quoteClauses.length === 1 ? quoteClauses[0] : String(quote);
  const normPin = normalizeSpace(foldAscii(pinText));
  if (!normPin) return true;

  const pinDirectRe = buildDirectPinRegex(normPin);
  const pinPayload = extractPayload(pinText, { includeSpelled: true });
  const pinWords = significantTokens(pinText);

  if (quoteClauses.length > 1) {
    return pinCoveredInClause(lineStr, normPin, pinDirectRe, pinPayload, pinWords);
  }
  const lineClauses = String(lineStr ?? "").split(CLAUSE_SPLIT_RE).map(s => s.trim()).filter(Boolean);
  for (const clause of lineClauses) {
    if (pinCoveredInClause(clause, normPin, pinDirectRe, pinPayload, pinWords)) return true;
  }
  return false;
}

export function checkPins(line, pins = []) {
  const list = Array.isArray(pins) ? pins : [];
  if (!list.length) return { ok: true, status: "pass", covered: [], outOfFold: [], findings: [] };

  const text = lineText(line);
  const covered = [];
  const outOfFold = [];
  for (const pin of list) {
    const quote = pinQuote(pin);
    if (pinCoveredInLine(text, quote)) covered.push(pin);
    else outOfFold.push(pin);
  }
  if (!outOfFold.length) return { ok: true, status: "pass", covered, outOfFold, findings: [] };

  const missing = outOfFold.map(pinQuote).filter(Boolean);
  const findings = [{
    class: "pins",
    code: "pin_out_of_fold",
    message: `Pinned source text missing from stop; move to fuera del pliegue`,
    missing,
    action: "out_of_fold",
  }];
  return { ok: false, status: "fail", covered, outOfFold, findings };
}

// --- 9. Monotonic size-ladder guard ---
export function checkMonotonic(stops) {
  const input = stops && typeof stops === "object" ? stops : {};
  const hasFull = input.full !== undefined && lineText(input.full).trim().length > 0;
  const hasBrief = input.brief !== undefined && lineText(input.brief).trim().length > 0;
  const counts = {
    ...(hasFull ? { full: countWords(lineText(input.full)) } : {}),
    ...(hasBrief ? { brief: countWords(lineText(input.brief)) } : {}),
    key: countWords(lineText(input.key)),
    takeaway: countWords(lineText(input.takeaway)),
    topic: countWords(lineText(input.topic)),
  };

  const outStops = {
    ...(hasBrief ? { brief: input.brief } : {}),
    key: input.key,
    takeaway: input.takeaway,
    topic: input.topic,
  };
  const demoted = [];
  const findings = [];

  if (hasFull && hasBrief && counts.brief > counts.full) {
    outStops.brief = input.full;
    demoted.push("brief");
    findings.push({
      class: "monotonic",
      code: "over_lower_stop",
      message: `brief (${counts.brief} words) exceeds full (${counts.full} words); showing full`,
      action: "demote",
    });
  }

  const keyBoundStop = outStops.brief !== undefined ? outStops.brief : (hasFull ? input.full : undefined);
  const keyBoundName = outStops.brief !== undefined ? "brief" : "full";
  if (keyBoundStop !== undefined) {
    const keyBoundWords = countWords(lineText(keyBoundStop));
    if (counts.key > keyBoundWords) {
      outStops.key = keyBoundStop;
      demoted.push("key");
      findings.push({
        class: "monotonic",
        code: "over_lower_stop",
        message: `key (${counts.key} words) exceeds ${keyBoundName} (${keyBoundWords} words); showing ${keyBoundName}`,
        action: "demote",
      });
    }
  }

  const effectiveKeyWords = countWords(lineText(outStops.key));
  if (counts.takeaway > effectiveKeyWords) {
    outStops.takeaway = outStops.key;
    demoted.push("takeaway");
    findings.push({
      class: "monotonic",
      code: "over_lower_stop",
      message: `takeaway (${counts.takeaway} words) exceeds key (${effectiveKeyWords} words); showing key`,
      action: "demote",
    });
  }

  const effectiveTakeawayWords = countWords(lineText(outStops.takeaway));
  if (counts.topic > effectiveTakeawayWords) {
    outStops.topic = outStops.takeaway;
    demoted.push("topic");
    findings.push({
      class: "monotonic",
      code: "over_lower_stop",
      message: `topic (${counts.topic} words) exceeds takeaway (${effectiveTakeawayWords} words); showing takeaway`,
      action: "demote",
    });
  }

  return {
    ok: findings.length === 0,
    status: findings.length === 0 ? "pass" : "fail",
    stops: outStops,
    counts,
    demoted,
    findings,
  };
}

// --- Evidence grounding helper ---
export function validateEvidence(unitText, evidenceList) {
  if (typeof unitText !== "string") return { ok: false, problems: ["unitText must be a string"] };
  const list = Array.isArray(evidenceList) ? evidenceList : [];
  if (!list.length) return { ok: false, problems: ["model line requires at least one evidence entry"] };

  const nfcUnit = unitText.normalize("NFC");
  const nfdUnit = unitText.normalize("NFD");
  const problems = [];
  for (let i = 0; i < list.length; i += 1) {
    const ev = list[i];
    if (!isEvidence(ev)) {
      problems.push(`evidence[${i}]: invalid evidence shape`);
      continue;
    }
    const fitsExact = evidenceFits(unitText, ev);
    const fitsNfc = !fitsExact
      && ev.quote === ev.quote.normalize("NFC")
      && nfcUnit.slice(ev.start, ev.end) === ev.quote;
    const fitsNfd = !fitsExact && !fitsNfc
      && ev.quote === ev.quote.normalize("NFD")
      && nfdUnit.slice(ev.start, ev.end) === ev.quote;
    if (!fitsExact && !fitsNfc && !fitsNfd) {
      problems.push(`evidence[${i}]: quote does not match unit text at offsets ${ev.start}..${ev.end}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

// --- Main line checker ---
function normalizeEvidenceQuotes(line, evidence) {
  if (typeof evidence === "string") return [evidence];
  if (Array.isArray(evidence)) {
    return evidence.map(item => (typeof item === "string" ? item : item?.quote ?? "")).filter(Boolean);
  }
  if (line && typeof line === "object" && Array.isArray(line.evidence)) {
    return line.evidence.map(e => (typeof e?.quote === "string" ? e.quote : "")).filter(Boolean);
  }
  return [];
}

function toAuthorLine(brief, fallbackText) {
  if (isAuthorText(brief)) return brief;
  if (typeof brief === "string" && brief.trim()) return { by: "author", text: brief };
  if (typeof fallbackText === "string" && fallbackText.trim()) return { by: "author", text: fallbackText };
  return { by: "author", text: NUMBER_GAP };
}

export function checkLine(line, evidence, options = {}) {
  const { unitText, brief, pins, retryAvailable = true, sourceTerms: noteTerms = null } = options;

  // Author lines pass payload checks directly; still check pins if supplied.
  if (isAuthorText(line)) {
    const pinRes = checkPins(line.text, pins);
    const checks = {};
    for (const cls of PAYLOAD_CLASSES) checks[cls] = "pass";
    checks.format = "pass";
    checks.pins = pinRes.status;
    return {
      ok: pinRes.ok,
      checks,
      findings: pinRes.findings,
      text: line.text,
      resolved: line,
      fallback: null,
      warning: false,
      retryTokens: [],
      addedTokens: [],
      outOfFold: pinRes.outOfFold,
      evidenceValid: true,
    };
  }

  const isPlainString = typeof line === "string";
  const isModelObj = line !== null && typeof line === "object" && !Array.isArray(line) && line.by === "model";
  const isMalformedObj = !isPlainString && !isModelObj;

  const rawText = lineText(line);
  const semanticAction = retryAvailable ? "retry" : "fallback_brief";

  let evidenceValid = true;
  if (isMalformedObj) {
    evidenceValid = false;
  } else if (isModelObj) {
    if (typeof unitText === "string") {
      evidenceValid = validateEvidence(unitText, line.evidence).ok;
    } else {
      evidenceValid = Array.isArray(line.evidence) && line.evidence.length > 0 && line.evidence.every(isEvidence);
    }
  }

  // 2. Format / injection check first.
  const formatRes = checkFormat(rawText);
  let workingText = formatRes.sanitized.normalize("NFC");

  // 3. Extract payload tokens from sanitized line and combined evidence quotes.
  const quotes = normalizeEvidenceQuotes(line, evidence);
  const evidenceText = quotes.join("\n");
  const linePayload = extractPayload(workingText, { includeSpelled: false });
  const evPayload = extractPayload(evidenceText, { includeSpelled: true });
  const lineSaid = negationsSaidByLimit(workingText, linePayload.number, evidenceText, evPayload.number);
  const evSaid = negationsSaidByLimit(evidenceText, evPayload.number, workingText, linePayload.number);
  if (lineSaid.length) Object.assign(linePayload, extractPayload(workingText, { includeSpelled: false, saidNegations: lineSaid }));
  if (evSaid.length) Object.assign(evPayload, extractPayload(evidenceText, { includeSpelled: true, saidNegations: evSaid }));

  const findings = [...formatRes.findings];
  const classFindings = {
    negation: compareNegation(linePayload.negation, evPayload.negation, linePayload.condition, evPayload.condition, semanticAction, isLoosened(evidenceText)),
    restriction: compareRestriction(linePayload.restriction, evPayload.restriction, semanticAction),
    condition: compareCondition(linePayload.condition, evPayload.condition, linePayload.negation, evPayload.negation, semanticAction, conditionsOwed(workingText, evidenceText)),
    uncertainty: compareUncertainty(linePayload.uncertainty, evPayload.uncertainty, semanticAction),
    scope: compareScope(linePayload.scope, evPayload.scope, semanticAction),
    attribution: compareAttribution(linePayload.attribution, evPayload.attribution, semanticAction, workingText),
  };

  // Only a line that holds every negation, condition and doubt of the joined reading passes on it.
  const polarity = ["negation", "condition", "uncertainty"];
  if (polarity.some(cls => classFindings[cls].length)) {
    const [joinedLine, joinedEvidence] = [workingText, evidenceText].map(joinNegations);
    if (joinedLine !== workingText || joinedEvidence !== evidenceText) {
      const said = extractPayload(joinedLine), quoted = extractPayload(joinedEvidence, { includeSpelled: true });
      const left = [
        ...compareNegation(said.negation, quoted.negation, said.condition, quoted.condition, semanticAction, isLoosened(evidenceText)),
        ...compareCondition(said.condition, quoted.condition, said.negation, quoted.negation, semanticAction),
        ...compareUncertainty(said.uncertainty, quoted.uncertainty, semanticAction),
      ];
      if (!left.length) for (const cls of polarity) classFindings[cls] = [];
    }
  }

  const numRes = compareNumbers(workingText, linePayload.number, evPayload.number, evidenceText);
  workingText = numRes.sanitized;
  classFindings.number = numRes.findings;
  if (noteTerms) {
    const termRes = checkTerms(workingText, noteTerms);
    if (!termRes.ok) classFindings.scope.push(...termRes.findings.map(finding => ({ ...finding, action: semanticAction })));
  }

  for (const cls of PAYLOAD_CLASSES) {
    findings.push(...classFindings[cls]);
  }

  // 4. Glass pins check on working text.
  const pinRes = checkPins(workingText, pins);
  findings.push(...pinRes.findings);

  const checks = {
    negation: classFindings.negation.length ? "fail" : "pass",
    restriction: classFindings.restriction.length ? "fail" : "pass",
    condition: classFindings.condition.length ? "fail" : "pass",
    uncertainty: classFindings.uncertainty.length ? "fail" : "pass",
    number: classFindings.number.length ? "fail" : "pass",
    scope: classFindings.scope.length ? "fail" : "pass",
    attribution: classFindings.attribution.length ? "fail" : "pass",
    pins: pinRes.status,
    format: formatRes.status,
  };

  const semanticFailed =
    checks.negation === "fail" ||
    checks.restriction === "fail" ||
    checks.condition === "fail" ||
    checks.uncertainty === "fail" ||
    checks.scope === "fail" ||
    checks.attribution === "fail";

  // Words to put back and words to take out ask for opposite repairs, so a retry never gets them in one list.
  const tokens = field => (semanticFailed
    ? [...new Set(findings.filter(f => f.action === "retry" || f.action === "fallback_brief").flatMap(f => f[field] ?? []))]
    : []);

  const mustFallbackToBrief = (!evidenceValid) || (!workingText.trim()) || (semanticFailed && !retryAvailable);
  const safeUnitFallback = typeof unitText === "string" ? unitText.trim() : "";
  const safeFallbackText = evidenceValid
    ? (evidenceText.trim() || safeUnitFallback)
    : safeUnitFallback;
  let resolved;
  let fallback = null;
  let warning = !formatRes.ok || checks.number === "fail" || !evidenceValid;

  if (mustFallbackToBrief) {
    resolved = toAuthorLine(brief, safeFallbackText);
    fallback = "brief";
    warning = true;
  } else if (isModelObj) {
    resolved = { by: "model", text: workingText, evidence: line.evidence };
  } else {
    resolved = toAuthorLine(undefined, workingText.trim());
  }

  return {
    ok: evidenceValid && findings.length === 0 && Boolean(workingText.trim()),
    checks,
    findings,
    text: workingText,
    resolved,
    fallback,
    warning,
    retryTokens: tokens("missing"),
    addedTokens: tokens("extra"),
    outOfFold: pinRes.outOfFold,
    evidenceValid,
  };
}

function optionalAuthorLine(value) {
  if (isAuthorText(value)) return value;
  if (typeof value === "string" && value.trim()) return { by: "author", text: value };
  return undefined;
}

function optionalFoldLine(value) {
  if (isFoldLine(value)) return value;
  if (typeof value === "string" && value.trim()) return { by: "author", text: value };
  return undefined;
}

// --- Full WrittenUnit validator + checker + monotonic guard ---
export function checkWrittenUnit(unit, options = {}) {
  const { unitText, brief, full, pins, retryAvailable = true } = options;
  const briefLine = optionalAuthorLine(brief);
  const fullLine = optionalFoldLine(full);
  const stops = {};
  const allFindings = [];
  const combinedChecks = {};

  for (const cls of CHECK_CLASSES) combinedChecks[cls] = "pass";

  for (const stopName of ["key", "takeaway", "topic"]) {
    const line = unit[stopName];
    const res = checkLine(line, undefined, { unitText, brief: briefLine, pins, retryAvailable });
    stops[stopName] = res;
    allFindings.push(...res.findings);
    for (const [cls, status] of Object.entries(res.checks)) {
      if (status === "fail") combinedChecks[cls] = "fail";
    }
  }

  const monoRes = checkMonotonic({
    ...(fullLine !== undefined ? { full: fullLine } : {}),
    ...(briefLine !== undefined ? { brief: briefLine } : {}),
    key: stops.key.resolved,
    takeaway: stops.takeaway.resolved,
    topic: stops.topic.resolved,
  });
  combinedChecks.monotonic = monoRes.status;
  allFindings.push(...monoRes.findings);

  const checkedUnit = {
    elementId: unit.elementId,
    role: unit.role,
    key: monoRes.stops.key,
    takeaway: monoRes.stops.takeaway,
    topic: monoRes.stops.topic,
    checks: combinedChecks,
  };

  return {
    ok: stops.key.ok && stops.takeaway.ok && stops.topic.ok && monoRes.ok,
    checks: combinedChecks,
    stops,
    monotonic: monoRes,
    findings: allFindings,
    unit: checkedUnit,
    warning: stops.key.warning || stops.takeaway.warning || stops.topic.warning,
  };
}

/** The words one retry entry names: `lost` to put back, `added` to take out; an empty list is left out. */
export function retryWords(parts) {
  const words = ["lost", "added"].map(field => [field, [...new Set(parts.flatMap(part => part?.[field] ?? []))]]);
  return Object.fromEntries(words.filter(([, list]) => list.length));
}

// --- Written ladder validator (OM-112): one chunk's model reply → the lines Fold may show ---
const LADDER_STOPS = ["key", "takeaway", "topic"];
const SECTION_STOPS = ["takeaway", "topic"];
const RETRY_CLASSES = ["negation", "restriction", "condition", "uncertainty", "scope", "attribution"];

const nfcText = text => String(text ?? "").normalize("NFC");
const contains = (source, text) => nfcText(source).includes(nfcText(text).trim());
const authorLineOf = text => (typeof text === "string" && text.trim() ? { by: "author", text } : null);
// Author words come from the unit; words found only in its Markdown source carry no markup.
const authorFits = (line, unit) => contains(unit.text, line.text) || (contains(unit.markdown, line.text) && checkFormat(line.text).ok);
const grounded = (line, allowed, textOf) => line.evidence.every(entry => allowed.has(entry.elementId) && validateEvidence(textOf.get(entry.elementId), [entry]).ok);
const hasWords = text => /[\p{L}\p{N}]/u.test(String(text ?? ""));

/**
 * Written ladder validator (design §4.4). `ask(retry)` calls the model for this chunk: `retry` null on the first
 * call, else `{ elementId: { lost?, added? } }` (`retryWords`); it resolves to the reply, or null when the retry call failed.
 * A stop outside the contract (malformed, evidence outside its own unit or off its offsets, author words the
 * author never wrote, markup a model that obeyed the note would add: fixture 14) shows the unit's Brief words;
 * a stop that loses or adds payload retries once naming those tokens, then shows Brief words; numbers it invented
 * become gaps; Key ≤ Brief ≤ Full, Takeaway ≤ Key, Topic ≤ Takeaway. Raw, unknown and duplicate units are dropped.
 * Section lines are model lines quoting units of their own section, else the heading's local stop.
 * A chunk with nothing to fold makes no call; a reply that leaves no usable line throws `FOLD_INVALID`.
 */
export async function checkLadderChunk(ask, { units, stops, pins = [], sectionIds = [], outLang = null }) {
  const unitOf = new Map(units.map(unit => [unit.elementId, unit]));
  const textOf = new Map(units.map(unit => [unit.elementId, unit.text]));
  if (!units.some(unit => unit.kind === "heading" || (!unit.raw && hasWords(unit.text)))) return { written: [], sections: [], warnings: 0, retried: [] };
  const unitPins = new Map();
  for (const pin of Array.isArray(pins) ? pins : []) {
    if (!unitOf.has(pin?.elementId) || typeof pin.quote !== "string" || !pin.quote.trim()) continue;
    unitPins.set(pin.elementId, [...(unitPins.get(pin.elementId) ?? []), pin.quote]);
  }

  const accept = reply => {
    const entries = new Map();
    for (const entry of Array.isArray(reply?.written) ? reply.written : []) {
      const unit = unitOf.get(entry?.elementId);
      if (!unit || unit.raw || unit.kind === "heading" || entries.has(unit.elementId) || !isRole(entry.role)) continue;
      const brief = authorLineOf(stops.get(unit.elementId)?.brief);
      const own = new Set([unit.elementId]);
      let restored = 0, markup = false;
      const lines = Object.fromEntries(LADDER_STOPS.map(stop => {
        const line = entry[stop];
        const fits = isFoldLine(line) && (line.by === "author" ? authorFits(line, unit) : grounded(line, own, textOf));
        const clean = fits && (line.by !== "model" || checkFormat(line.text).ok);
        if (clean) return [stop, line];
        restored++;
        if (fits) markup = true;
        return [stop, brief];
      }));
      if ((restored && !brief) || restored === LADDER_STOPS.length) continue;
      entries.set(unit.elementId, { elementId: unit.elementId, role: entry.role, ...lines, restored, markup });
    }
    return entries;
  };

  const check = (entry, retryAvailable) => {
    const local = stops.get(entry.elementId) ?? {};
    const result = checkWrittenUnit({ ...entry, checks: {} }, {
      unitText: unitOf.get(entry.elementId).text, brief: local.brief, full: local.full, pins: unitPins.get(entry.elementId) ?? [], retryAvailable,
    });
    if (entry.markup) result.unit.checks.format = "fail";
    return { ...result, restored: entry.restored };
  };
  // A stop still showing model words with a failed payload class needs the retry, even with no token to name.
  const lost = result => LADDER_STOPS.some(stop => {
    const line = result.stops[stop];
    return line.fallback === null && line.resolved.by === "model" && RETRY_CLASSES.some(name => line.checks[name] === "fail");
  });

  let first = await ask(null);
  let accepted = accept(first);
  if (outLang) {
    const sourceLang = detectLanguage(units.map(unit => unit.text).join(" "));
    const modelWords = [...accepted.values()].flatMap(entry => LADDER_STOPS.map(stop => entry[stop])).filter(line => line?.by === "model").map(line => line.text).join(" ");
    const replyLang = detectLanguage(modelWords);
    if (isWrongLanguage(modelWords, outLang) && (!sourceLang || replyLang !== sourceLang)) {
      const reasked = await ask(Object.fromEntries([...accepted.keys()].map(id => [id, { lang: outLang }])));
      const next = accept(reasked);
      if (next.size) { first = reasked; accepted = next; }
    }
  }
  const results = new Map([...accepted].map(([id, entry]) => [id, check(entry, true)]));
  const retry = Object.fromEntries([...results].filter(([, result]) => lost(result))
    .map(([id, result]) => [id, retryWords(LADDER_STOPS.map(stop => ({ lost: result.stops[stop].retryTokens, added: result.stops[stop].addedTokens })))]));
  const retried = Object.keys(retry);
  if (retried.length) {
    const second = accept(await ask(retry));
    for (const id of retried) results.set(id, check(second.get(id) ?? accepted.get(id), false));
  }

  const written = units.filter(unit => results.has(unit.elementId)).map(unit => results.get(unit.elementId).unit);
  const sections = ladderSections(first, { units, stops, sectionIds, textOf });
  if (!written.length && !sections.lines.length) throw Object.assign(new Error("The fold reply held no usable line."), { code: "FOLD_INVALID" });
  const warnings = [...results.values()].reduce((sum, result) => sum + result.restored + (result.warning || !result.ok ? 1 : 0), 0);
  return { written, sections: sections.lines, warnings: warnings + sections.warnings, retried };
}

function ladderSections(reply, { units, stops, sectionIds, textOf }) {
  const lines = [];
  let warnings = 0;
  const seen = new Set();
  for (const entry of Array.isArray(reply?.sections) ? reply.sections : []) {
    const id = entry?.elementId;
    if (!sectionIds.includes(id) || seen.has(id)) continue;
    seen.add(id);
    const allowed = new Set(units.filter(unit => unit.sectionId === id).map(unit => unit.elementId));
    const local = stops.get(id) ?? {};
    const resolved = {};
    for (const stop of SECTION_STOPS) {
      const line = entry[stop];
      const fallback = authorLineOf(local[stop]) ?? authorLineOf(local.brief);
      const result = isFoldLine(line) && line.by === "model" && grounded(line, allowed, textOf)
        ? checkLine(line, undefined, { brief: fallback ?? undefined, retryAvailable: false })
        : null;
      if (result?.ok) resolved[stop] = result.resolved;
      else { warnings++; resolved[stop] = fallback; }
    }
    if (resolved.takeaway && resolved.topic && countWords(resolved.topic.text) > countWords(resolved.takeaway.text)) resolved.topic = resolved.takeaway;
    if (resolved.takeaway && resolved.topic) lines.push({ elementId: id, takeaway: resolved.takeaway, topic: resolved.topic });
  }
  return { lines, warnings };
}
