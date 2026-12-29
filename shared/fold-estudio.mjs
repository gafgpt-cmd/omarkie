// Estudio engine (design §5.1-5.2, OM-114): the per-chunk check of an Estudio reply and the deterministic merge of
// checked chunk sheets into one sheet. No model call merges: dedupe, caps and order are code, so the same chunk
// sheets give the same sheet whatever order they arrive in.

import { NUMBER_GAP, checkFormat, checkLine, checkPins, checkTerms, countWords, extractNumbers, extractPolarity, hasRuleException, isBanLabel, isConditionalOrder, isLeaveOrTarget, isMildAdvice, isRedFlag, isWrongLanguage, retryWords, sourceTerms, undatedNow } from "./fold-check.mjs";
import {
  ESTUDIO_BLOCKS, ESTUDIO_FORMAT, ESTUDIO_LIMITS, ESTUDIO_REPLY_SCHEMA, ESTUDIO_VERSION,
  anchorQuote, estudioEvidence, estudioShapeProblems, evidenceFits, jsonSchemaProblems,
} from "./fold-format.mjs";

const L = ESTUDIO_LIMITS;
const SCHEMA = ESTUDIO_REPLY_SCHEMA.properties;
const DUPLICATE = 0.8;
// Up to this many words a bullet is read in one breath, semicolons and all.
const PACKED_WORDS = 16;

/** Every quotable element of some units: each unit and each cell of a table unit, with its place in reading order. */
export function estudioElements(units) {
  const elements = new Map();
  units.forEach((unit, index) => {
    const cells = unit.cells ?? [];
    const heading = unit.headings?.at(-1);
    elements.set(unit.elementId, { text: unit.text, unitId: unit.elementId, sectionId: unit.sectionId, order: index, table: cells.length > 0, headings: [[], [heading]] });
    const headerRow = Math.min(...cells.map(cell => cell.row));
    const columnHeads = new Map(cells.filter(cell => cell.row === headerRow).map(cell => [cell.column, cell.text]));
    const rowHeads = new Map(cells.filter(cell => cell.column === cells[0].column).map(cell => [cell.row, cell.text]));
    cells.forEach((cell, at) => elements.set(cell.elementId, { text: cell.text, unitId: unit.elementId, sectionId: unit.sectionId, order: index + (at + 1) / (cells.length + 1), row: cell.row, header: cell.row === headerRow, headings: [[rowHeads.get(cell.row), columnHeads.get(cell.column)], [heading]] }));
  });
  return elements;
}

/** Every quote of an item, its rows, steps and letters included. */
export const evidenceOf = value => estudioEvidence(value).flatMap(([, entries]) => entries);
const overlaps = (a, b) => a.elementId === b.elementId && a.start < b.end && b.start < a.end;
const evidenceKey = entry => `${entry.elementId}\u0001${entry.start}\u0001${entry.end}`;
const unionEvidence = (...lists) => [...new Map(lists.flat().map(entry => [evidenceKey(entry), entry])).values()];

/** Whether `quotes` hold (nearly) every quoted character of an item's evidence: what it rests on is quoted already. */
export const quotedBy = quotes => evidence => evidence.length > 0 && evidence.every(entry => {
  let at = entry.start, held = 0;
  for (const other of quotes.filter(quote => overlaps(quote, entry)).sort((a, b) => a.start - b.start)) {
    const from = Math.max(at, other.start), to = Math.min(entry.end, other.end);
    if (to > from) { held += to - from; at = to; }
  }
  return held >= 0.9 * (entry.end - entry.start);
});

// Every passage once: a quote that overlaps another of the same element joins it, so a "not" two quotes share counts once.
function passagesOnce(evidence) {
  let once = [];
  for (const entry of evidence) {
    const met = once.filter(other => overlaps(other, entry));
    const joined = [...met, entry].sort((a, b) => a.start - b.start)
      .reduce((all, next) => (next.end <= all.end ? all : { ...all, quote: all.quote + next.quote.slice(all.end - next.start), end: next.end }));
    once = [...once.filter(other => !met.includes(other)), joined];
  }
  return once;
}

const TEXT_SKIP = new Set(["evidence", "elementId", "quote", "id", "from", "to", "kind"]);
// The words of an item: every text field, ids and quotes left out.
function wordsOf(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach(item => wordsOf(item, out));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) if (!TEXT_SKIP.has(key)) wordsOf(item, out);
  return out;
}
/** The words of an item as one line, without ids and quotes. */
export const textOf = value => wordsOf(value).filter(Boolean).join("; ");

const sameWords = (a, b) => folded(a) === folded(b);
const folded = text => String(text ?? "").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Whole, so "remonta" is not taken from "si no remonta"; without digits, whose signs folding drops (">8" from "<8").
const condition = text => folded(text).replace(/^(?:si|if|when|cuando|quan)\s+/u, "");
const isConditionOf = (label, text) => !/\p{N}/u.test(label) && condition(label) !== ""
  && String(text).split(/[.,:;()\n]/u).some(clause => condition(clause) === condition(label));
function grams(text) {
  const source = ` ${folded(text)} `, counts = new Map();
  for (let index = 0; index + 3 <= source.length; index++) counts.set(source.slice(index, index + 3), (counts.get(source.slice(index, index + 3)) ?? 0) + 1);
  return counts;
}
/** Dice coefficient of character 3-grams, accents and case folded: 1 is the same words. */
export function dice(a, b) {
  const left = grams(a), right = grams(b);
  let shared = 0, total = 0;
  for (const count of left.values()) total += count;
  for (const [gram, count] of right) { total += count; shared += Math.min(count, left.get(gram) ?? 0); }
  return total ? (2 * shared) / total : 1;
}

const numbersOf = value => (textOf(value).match(/\d+(?:[.,]\d+)?/g) ?? []).sort().join("|");
/** Two items say the same thing: same numbers, overlapping quotes of one element, and their words nearly match. */
export const sameItem = (a, b) => numbersOf(a) === numbersOf(b) && evidenceOf(a).some(entry => evidenceOf(b).some(other => overlaps(entry, other))) && dice(textOf(a), textOf(b)) > DUPLICATE;

// --- the chunk check ---

// One grounded line kind: the fields read as one line for payload, the field held to a word cap.
const FLAT = Object.freeze({
  oneLiner: { fields: ["text"], long: ["text", L.oneLinerWords] },
  caso: { fields: ["entity", "text"], long: ["text", L.lineWords] },
  numeros: { fields: ["label", "value", "unit", "consequence"], long: ["consequence", L.lineWords] },
  bullets: { fields: ["text"], long: ["text", L.lineWords] },
  nunca: { fields: ["text", "why"], long: ["text", L.lineWords] },
  buzzwords: { fields: ["term", "concept"], long: ["concept", L.lineWords] },
  cards: { fields: ["q", "a"], long: ["a", L.lineWords] },
  // A gap says what the note does not: it can hold no payload to keep, only numbers and format to check.
  gaps: { fields: ["text"], long: ["text", L.lineWords], plain: true },
  // A table row reads as one line (label plus cells): its payload is checked there, not per cell.
  cell: { fields: ["text"], plain: true },
  node: { fields: ["text"] },
  letter: { fields: ["text"] },
});
const ITEM_SCHEMA = Object.freeze({
  oneLiner: { ...SCHEMA.oneLiner, type: "object" },
  bullets: SCHEMA.bloques.items.properties.bullets.items,
  ...Object.fromEntries(["caso", "numeros", "nunca", "buzzwords", "cards", "gaps"].map(block => [block, SCHEMA[block].items])),
});

/** A long bullet cut after its semicolons, so each rule starts a line. No part becomes a heading over the others: the
 * words before a colon may hold for the first part alone. A semicolon in brackets belongs to its bracket. */
export function lineParts(text) {
  if (countWords(text) <= PACKED_WORDS) return [text];
  const parts = [];
  let depth = 0, from = 0;
  for (let at = 0; at < text.length; at += 1) {
    if ("([".includes(text[at])) depth += 1;
    else if (")]".includes(text[at])) depth = Math.max(0, depth - 1);
    else if (text[at] === ";" && !depth && /\s/u.test(text[at + 1] ?? "")) { parts.push(text.slice(from, at + 1)); from = at + 2; }
  }
  return [...parts, text.slice(from)];
}

const RULE_COL_RE = /^(?:rules?|reglas?|regles?|regul[aăi]|规则)$/iu;
const EXC_COL_RE = /^(?:exceptions?|excepci(?:on|ón|ones|o|ó|ons)|excep[tț]i[ei]|例外)$/iu;
/** True when a `vs` table lays out conditional bans as Action | Rule | Exception. */
export const isRuleExceptionTable = table => Array.isArray(table?.columns)
  && table.columns.length === 2
  && RULE_COL_RE.test(String(table.columns[0] ?? "").trim())
  && EXC_COL_RE.test(String(table.columns[1] ?? "").trim());
/** Where the columns stand that say something in some row: a table of bans none of which has an exception shows no empty column. */
export const filledColumns = table => {
  const filled = table.columns.flatMap((_, at) => (table.rows.some(row => /[\p{L}\p{N}]/u.test(row.cells[at]?.text ?? "")) ? [at] : []));
  return filled.length ? filled : table.columns.map((_, at) => at);
};

// The payload words that refuse some items: `lost` to put back, `added` to take out; null when there are none.
function lossOf(parts) {
  const words = retryWords(parts);
  return Object.keys(words).length ? words : null;
}

// A passage two quotes share needs its "not" said once, yet two cells quoting one "when" may each say it: words are
// lost against every passage once, added against every quote. `owed` narrows the passages a line must keep.
const semanticLoss = (text, evidence, termsOf = null, lostText = text, owed = evidence) => lossOf([{
  lost: checkLine(lostText, passagesOnce(owed)).retryTokens,
  added: checkLine(text, evidence, { sourceTerms: termsOf?.(evidence) ?? null }).addedTokens,
}]);

// A row named by its condition ("Glucose after insulin") says it again in a cell: the condition is added only when the
// label or the cells alone say it more often than the quotes do.
const withoutEcho = (loss, sides, evidence) => {
  if (!loss?.added) return loss;
  const alone = new Set(sides.flatMap(side => checkLine(side, evidence).addedTokens));
  return lossOf([{ lost: loss.lost, added: loss.added.filter(word => alone.has(word) || !extractPolarity(word).condition.length) }]);
};

// A card's question may set the case the note opens with "If" ("On an SGLT2 inhibitor, unwell: what do you check?"), so
// the word itself is not owed where the card names something of that case; one that leaves the case out still owes it.
// And it asks "when" where the note only gives the time, so only the answer can add one.
const CASE_FIRST_RE = /^[^?¿:;,]*\p{L}[^?¿:;,]*[:;,].*\?\s*$/su;
const CASE_RE = /(?<!\p{L})(?:if|when|si|cuando|quan|dacă|când)(?!\p{L})([^,;:]*)/giu;
const stems = text => (text.toLowerCase().match(/\p{N}+(?:[.,]\p{N}+)*|\p{L}{4,}/gu) ?? []).map(word => word.slice(0, 5));
const asCard = (loss, { q, a }, evidence) => {
  const kept = withoutEcho(loss, [a], evidence);
  if (!kept?.lost || !CASE_FIRST_RE.test(q)) return kept;
  const named = new Set(stems(q));
  const cases = evidence.flatMap(entry => [...entry.quote.matchAll(CASE_RE)].map(match => stems(match[1])));
  if (!cases.every(words => words.some(word => named.has(word)))) return kept;
  return lossOf([{ lost: kept.lost.filter(word => !/^(?:if|when|si|cuando|quan|dacă|când)$/iu.test(word)), added: kept.added ?? [] }]);
};

// The heading over a filled "Exception" cell says the cell's own "except"; one that only the rule quotes is still owed.
const EXCEPT_WORD_RE = /^(?:except(?:\s+(?:if|when))?|excluding|unless|excepto(?:\s+(?:si|cuando))?|exceptuando|excluyendo|salvo(?:\s+(?:que|si|cuando))?|a\s+menos\s+que|excepte(?:\s+(?:si|quan))?|exceptuant|(?:llevat|tret)(?:\s+(?:dels?|de|que|si))?|a\s+menys\s+que)$/iu;
const underException = (loss, table, { cells: [, exception] }) => {
  if (!loss?.lost || !isRuleExceptionTable(table) || !/\p{L}/u.test(exception.text)) return loss;
  const said = word => exception.evidence.some(entry => new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, "iu").test(entry.quote));
  return lossOf([{ lost: loss.lost.filter(word => !EXCEPT_WORD_RE.test(word) || !said(word)), added: loss.added ?? [] }]);
};

// Words a title of conditional bans has whatever they are about; any other word names their subject ("NIV", "in HIT").
const BAN_TITLE_WORD_RE = /^(?:rules?|bans?|restrictions?|prohibitions?|exceptions?|conditional|conditions?|limits?|never|do|not|safety|own|and|or|with|their|the|an?|of|reglas?|normas?|restricci[oó]n(?:es)?|prohibici[oó]n(?:es)?|excepci[oó]n(?:es)?|condici[oó]n(?:es)?|condicionad[oa]s?|condicionales|l[ií]mites?|seguridad|nunca|y|e|o|u|con|sus?|una?|de|la|las|los|el|regles|normes|restriccions?|prohibicions?|excepcions?|condicions?|condicionad(?:a|es)|l[ií]mits?|seguretat|mai|i|amb|els|les)$/iu;
const banSubject = title => (String(title ?? "").match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !BAN_TITLE_WORD_RE.test(word)).map(folded).sort().join(" ");

const unitWords = unit => [unit.text, ...(unit.cells ?? []).map(cell => cell.text)].join("\n");

/**
 * The technical words an item may use, by its quotes: those of the sections it quotes and of the headings above them. A
 * germ or a diagnosis from another section of the note is a true word of the note and still one this passage never says.
 * A sheet in another language than the note is held to the whole note: a translated word matches no section's spelling.
 */
function termsBySection(units, noteTerms, outLang) {
  if (outLang && noteTerms.lang && outLang !== noteTerms.lang) return () => noteTerms;
  const sectionOf = new Map(units.flatMap(unit => [unit, ...(unit.cells ?? [])].map(element => [element.elementId, unit.sectionId])));
  const known = new Map();
  return evidence => {
    const quoted = new Set(evidence.map(entry => sectionOf.get(entry.elementId))), key = [...quoted].sort().join("\u0001");
    if (!known.has(key)) known.set(key, { ...sourceTerms(units.filter(unit => quoted.has(unit.sectionId)).map(unit => [...(unit.headings ?? []), unitWords(unit)].join("\n")).join("\n")), lang: noteTerms.lang });
    return known.get(key);
  };
}

const LIST_MARK_RE = /(?:^|\s)(?:[-*+•]|\d+[.)])\s+/u;
/**
 * Whether the words before or over a quote ban what it says: the start of its sentence, a heading, the line that opens
 * the list, the nearest label, a table's header or row. "Beta blockers if in shock" under "Contraindications" is a ban
 * with no "not". A ban inside the quote is the payload check's to keep.
 */
function bansByPlace(units) {
  const placed = new Map(units.flatMap((unit, index) => {
    const opener = units[index - 1]?.sectionId === unit.sectionId && /[:：]\W*$/u.test(units[index - 1].text) ? [units[index - 1].text] : [];
    const over = [...(unit.headings ?? []), ...opener], cells = unit.cells ?? [], headerRow = Math.min(...cells.map(cell => cell.row));
    return [[unit.elementId, { text: unit.text, over }],
      ...cells.map(cell => [cell.elementId, { text: cell.text, over: [...over, ...cells.filter(other => other.row === cell.row || (other.row === headerRow && (other.column === cell.column || other.column === 0))).map(other => other.text)] }])];
  }));
  const forbids = text => isBanLabel(text) || extractPolarity(text).negation.length > 0;
  return ({ elementId, start }) => {
    const { text, over } = placed.get(elementId), before = text.slice(0, start);
    const first = before.split(/(?<=[.!?…])\s+/u)[0], label = before.match(/[^.:;!?\n]+(?=:)/gu)?.at(-1) ?? "";
    const sentence = before.split(/(?<=[.!?…])\s+/u).at(-1).split(LIST_MARK_RE).at(-1);
    return over.some(isBanLabel) || [label, sentence, countWords(first) <= 2 ? first : ""].some(forbids);
  };
}

// What the note says just before a quote: the start of its sentence and the sentence ahead of it.
const leadIn = (text, start) => text.slice(0, start).split(/(?<=[.!?…。！？])\s+/u).slice(-2).join(" ");

const rowWithColumnsText = (row, columns = []) =>
  [row.label, ...(row.cells ?? []).map((cell, at) => [columns[at], cell.text].filter(Boolean).join(": "))].filter(Boolean).join("; ");

// Strips letter accents while keeping negated math signs ("≠" decomposes to "=" + U+0338 in NFD).
const stripAccents = text => String(text ?? "").normalize("NFD").replace(/(?<=\p{L})\p{M}+/gu, "").normalize("NFC").toLowerCase();

// "Up to 12 kt" and "≤ 12 kt" name one limit; "eGFR ≥30" and "eGFR <30" (or "Rh+" and "Rh-") do not.
const signed = text => extractNumbers(String(text ?? "")).reduceRight((line, { start, end, raw, direction }) => (direction
  ? `${line.slice(0, start)}${direction} ${raw.match(/[-−]?\d.*$/su)?.[0] ?? raw}${line.slice(end)}` : line), String(text ?? ""));
const foldedLabel = text => stripAccents(signed(text))
  .replace(/([<>!])=/gu, (_, sign) => ({ "<": "≤", ">": "≥", "!": "≠" }[sign]))
  .replace(/[⁺⁻]/gu, sign => (sign === "⁺" ? "+" : "−"))
  .replace(/(?<![\p{L}\p{N}])-|-(?![\p{L}\p{N}])/gu, "−")
  .replace(/(\p{Sm})/gu, " $1 ")
  .replace(/[^\p{L}\p{N}\p{Sm}]+/gu, " ").trim();
const sameLabel = (a, b) => foldedLabel(a) === foldedLabel(b);

// A second row under the label of `kept` is no second fact when `kept` shows all of it: each of its numbers, the same quoted
// words, and every "never" or "only if" those quotes hold. A short quote ("Yes") may be anchored at an earlier "Yes" of
// its paragraph, so words one quote holds of the other count too, as does a quote of nothing but that label.
const numbersIn = value => [...new Set(numbersOf(value).split("|"))].join("|");
const shows = (kept, row) => { const held = new Set(numbersIn(kept).split("|")); return numbersIn(row).split("|").every(number => !number || held.has(number)); };
const repeats = (row, kept, columns = []) => shows(kept, row)
  && evidenceOf(row).every(entry => sameLabel(entry.quote, kept.label) || evidenceOf(kept).some(other => entry.elementId === other.elementId
    && (overlaps(entry, other) || entry.quote.includes(other.quote) || other.quote.includes(entry.quote))))
  && (sameLabel(textOf(row), textOf(kept)) || !semanticLoss(textOf(kept), evidenceOf(row), null, rowWithColumnsText(kept, columns))?.lost);

// A word and what it may be without its plural ("Poros", "temblores"); a sign or a short name ("AS") has no other form.
const numberless = word => [word, ...(/^\p{L}{4,}s$/u.test(word) ? [word.slice(0, -1), word.replace(/es$/u, "")] : [])];

// A retry may send a passed row back under a new name ("Plasma para el INR" for "Corregir INR con plasma"). A label with a
// word, letter or sign the kept row lacks ("Clase B" beside "Clase A", "<30") names something else, though both quote one passage.
const LABEL_LINK_RE = /^(?:el|la|los|las|els|les|de|del|dels|para|per|con|amb|the|of|for|with|y|e|i|and|\/)$/u;
const labelWords = text => stripAccents(text).replace(/(\p{Sm})\s+(?=[−-]?\d)/gu, "$1").split(/[\s,;:.()]+/u).filter(Boolean);
const relabels = (row, kept, columns) => {
  const words = labelWords(row.label).filter(word => !LABEL_LINK_RE.test(word)), shown = new Set(labelWords(textOf(kept)).flatMap(numberless));
  return words.length > 0 && words.every(word => numberless(word).some(form => shown.has(form))) && repeats(row, kept, columns);
};

// One reply may also tell a fact in two rows, the shorter one first ("Mix by weight" above "Mix ratio / catalyst"). It goes
// only when the later row holds every word of its cells too; five letters are enough of a word ("Estable", "Estabilidad").
const stem = word => word.replace(/[^\p{L}\p{N}<>≤≥%]/gu, "").slice(0, 5);
const within = (row, kept, columns) => {
  const shown = new Set(labelWords(textOf(kept)).map(stem));
  return relabels(row, kept, columns) && (row.cells ?? []).every(cell => labelWords(cell.text).filter(word => !LABEL_LINK_RE.test(word)).map(stem).every(word => !word || shown.has(word)));
};

// Two parts of a note may each open the table of one topic ("Special cases", "Special cases in sepsis"). A title within
// the other is not enough, or a dose for children would stand under "Doses": they must share a row that says the same.
function sameTopic(a, b) {
  const [short, long] = [a, b].map(table => new Set(folded(table.title).split(" "))).sort((x, y) => x.size - y.size);
  return [...short].every(word => long.has(word))
    && b.rows.some(row => a.rows.some(kept => sameLabel(kept.label, row.label) && (repeats(row, kept, a.columns) || repeats(kept, row, a.columns))));
}

// A retry may also send a passed table back under a new title ("Failed or high block" for "Failed, inadequate or high
// spinal"): two rows or more, all of them on the other table already, are no second table.
const retitles = (table, kept) => table.rows.length > 1 && kept.columns.length === table.columns.length
  && table.rows.every(row => kept.rows.some(other => sameLabel(other.label, row.label) && repeats(row, other, kept.columns)));

// An arrow label names a branch; its nodes carry the payload, so a label may add none of its own.
const addedPayload = (text, evidence) => lossOf([{ added: checkLine(text, evidence).addedTokens }]);

// The units a heading gives in brackets or at its end: "Cut-offs (mg/dL)", "Límites en mg/dL", "LDL, mg/dL". One letter
// may be a name ("Vitamin (D)").
const headingUnits = heading => [...String(heading ?? "").matchAll(/\(([^()]*)\)|(?:,|\s(?:in|en))\s+(\S+)\s*$/giu)]
  .flatMap(([, bracket, last]) => (bracket ?? last).split(/\s*[,;]\s*|\s+(?:o|or|y|and|i)\s+/u))
  .filter(part => (part.length > 1 || /[%€$£]/u.test(part)) && extractNumbers(`1 ${part}`).some(token => token.unit && token.raw === `1 ${part}`));

// An element's text runs its list items together on one line.
const ITEM_RE = /\s[-*+]\s/u;
/**
 * Numbers of the quotes with the unit the quote alone leaves out: the one unit its own list item, row or column, the
 * other quotes of the line, or else the heading above, gives for a bare limit, range or whole cell ("LDL ≥ 190" under "Cut-offs (mg/dL)"; never "≥ 2 risk factors"). They
 * hold no words, so they ground numbers only.
 */
function numbersBeside(evidence, elements) {
  const beside = [];
  for (const entry of evidence) {
    const element = elements.get(entry.elementId);
    if (!element || !Number.isSafeInteger(entry.start)) continue;
    const end = entry.start + entry.quote.length, following = element.text.slice(end);
    const item = `${element.text.slice(0, entry.start).split(ITEM_RE).at(-1)}${entry.quote}${following.split(ITEM_RE)[0]}`;
    const [nearest, ...above] = element.headings;
    const others = evidence.filter(other => other !== entry && typeof other.quote === "string").map(other => other.quote);
    const units = [[item, ...nearest], others, ...above].map(group => [...new Set(group.flatMap(headingUnits))]).find(list => list.length) ?? [];
    for (const token of extractNumbers(entry.quote)) {
      const after = entry.quote.slice(token.end) + following;
      const bounded = token.direction || token.also || token.high !== undefined || element.text.trim() === token.raw;
      if (units.length === 1 && !token.unit && bounded && /^(?:\s*(?:$|[.,;:)\]])|\s[-*+]\s)/u.test(after)) beside.push(`${token.also ?? ""}${token.raw} ${units[0]}`);
    }
  }
  return beside.map(quote => ({ quote }));
}

// The sentence or list item each quote stands in. The note often gives a way's condition in the same breath as the step
// it leads to ("No response 5-7 days after rescue → colectomy") while the step quotes only its own half.
const sentencesOf = (evidence, elements) => evidence.flatMap(entry => {
  const element = elements.get(entry.elementId);
  if (!element || !Number.isSafeInteger(entry.start)) return [];
  const end = entry.start + entry.quote.length, stop = /(?<=[.!?…])\s+|\s[-*+]\s/u;
  return [{ elementId: entry.elementId, quote: `${element.text.slice(0, entry.start).split(stop).at(-1)}${entry.quote}${element.text.slice(end).split(stop)[0]}` }];
});

// The headings over the quoted passages: "Treatment (ECG changes or K+ ≥ 6.5)" says when its steps are taken.
const headingsOver = (evidence, elements) => [...new Set(evidence.flatMap(entry => elements.get(entry.elementId)?.headings.flat() ?? []))].filter(Boolean).map(quote => ({ quote }));

// Numbers no quote holds become the visible gap "—?"; the field keeps every other word.
const numberCheck = (text, evidence, elements) => checkLine(text, [...evidence, ...numbersBeside(evidence, elements)]);
const grounded = (text, evidence, elements) => (text ? numberCheck(text, evidence, elements).text : text);
const refusedNumbers = (text, evidence, elements) => numberCheck(text, evidence, elements).findings.filter(finding => finding.class === "number").flatMap(finding => finding.extra);
const markup = (...texts) => texts.some(text => typeof text === "string" && text && !checkFormat(text).ok);

// A value that already gives its unit ("38 °C", "1 mg/kg every 6 hours") would show it twice. A value that ends in a
// bare number still needs the unit after it.
function unitOnce(item) {
  const { value, unit } = item;
  if (!unit) return item;
  if (value.endsWith(` ${unit}`)) return { ...item, value: value.slice(0, -unit.length - 1).trimEnd() };
  return !/\d$/u.test(value) && ` ${value} `.includes(` ${unit} `) ? { ...item, unit: "" } : item;
}

// A label that says maximum or minimum ("Prórroga máxima", "Dosis máxima acumulada") gives the bare value beside it its direction.
const labelDirection = label => (/\b(?:max(?:imum)?|m[aáà]x(?:im(?:[oa]s?|es|s)?)?|cap|tope|hasta|fins\s+a|up\s+to)\b/iu.test(label ?? "") ? "≤"
  : /\b(?:min(?:imum)?|m[ií]n(?:im(?:[oa]s?|es|s)?)?|at\s+least|al\s+menos|almenys)\b/iu.test(label ?? "") ? "≥" : "");

const headingUnit = heading => (heading ?? "").match(/[(,]\s*([^\d(),]+)\)?\s*$/u)?.[1].trim() ?? "";
// A cell reads with its column's heading: under "Maximum dose (mg)" the bare "50" says "up to 50 mg".
function withHeading(text, heading) {
  const unit = headingUnit(heading), direction = /[<>≤≥]/u.test(text) ? "" : labelDirection(heading);
  const bare = unit ? extractNumbers(text).filter(token => !token.unit) : [];
  const measured = bare.reduceRight((line, token) => `${line.slice(0, token.end)} ${unit}${line.slice(token.end)}`, text);
  return direction ? measured.replace(/(?=\d)/u, direction) : measured;
}

/**
 * Checks one line item: `{ item }` passes, with `refused` when numbers no quote holds became gaps, `{ loss, item }` lost
 * or added payload words, `{ long, item }` runs over its word cap, `{ drop }` cannot stand (bad shape, quote, markup).
 */
function checkItem(kind, item, fits, elements, schema = ITEM_SCHEMA[kind], { termsOf = null, outLang = null, heading = "" } = {}) {
  if (schema && jsonSchemaProblems(schema, item, kind).length) return { drop: "schema" };
  if (!item.evidence.every(fits)) return { drop: "evidence" };
  const spec = FLAT[kind];
  if (markup(...spec.fields.map(field => item[field]))) return { drop: "format" };
  if (kind === "numeros") item = unitOnce(item);
  const fixed = { ...item };
  for (const field of spec.fields) if (field !== "value" && field !== "unit") fixed[field] = grounded(item[field], item.evidence, elements);
  if (kind === "cell" && fixed.text !== item.text) {
    const read = withHeading(item.text, heading);
    if (read !== item.text && grounded(read, item.evidence, elements) === read) fixed.text = item.text;
  }
  if (kind === "numeros") {
    // An aside after the number ("10 (one every 6 seconds)") would part it from its unit, so the unit is read before it.
    const [, amount, aside] = item.value.match(/^([^()]*)(\([^()]*\))?$/u) ?? [null, item.value];
    const direct = [amount.trim(), item.unit, aside].filter(Boolean).join(" ");
    const labelDir = labelDirection(item.label);
    if (numberCheck(direct, item.evidence, elements).checks.number === "fail"
      && (!labelDir || /^[<>≤≥]/.test(amount.trim()) || numberCheck(`${labelDir}${direct}`, item.evidence, elements).checks.number === "fail")) {
      fixed.value = NUMBER_GAP;
    }
  }
  const refused = spec.fields.filter(field => fixed[field] !== item[field])
    .flatMap(field => (field === "value" ? [[item.value, item.unit].filter(Boolean).join(" ")] : refusedNumbers(item[field], item.evidence, elements)));
  const numbers = refused.length ? { refused } : {};
  const joined = spec.fields.map(field => item[field]).filter(Boolean).join("; ");
  if (!spec.plain) {
    const undated = elements ? item.evidence.map(entry => undatedNow(joined, leadIn(elements.get(entry.elementId).text, entry.start))).filter(Boolean) : [];
    const words = semanticLoss(joined, item.evidence, termsOf);
    const loss = lossOf([kind === "cards" ? asCard(words, item, item.evidence) : words, { lost: undated }]);
    const wrongLang = outLang && countWords(joined) >= 5 && isWrongLanguage(joined, outLang);
    if (loss || wrongLang) return { loss: { ...loss, ...(wrongLang ? { lang: outLang } : {}) }, item: fixed, ...numbers };
  }
  if (spec.long && countWords(fixed[spec.long[0]]) > spec.long[1]) return { long: spec.long[1], item: fixed, ...numbers };
  return { item: fixed, ...numbers };
}

// A word a step leaves out of its quote stands on the arrow into it when every such arrow says that part of the quote:
// "Direct LP" after "With none of these" quotes "With none of these, direct LP". A bare "No" on an arrow answers a question.
const saidOnTheWay = (checked, node, edges) => {
  const labels = edges.filter(edge => edge.to === node.id).map(edge => ` ${folded(edge.label)} `);
  const quotes = node.evidence.map(entry => ` ${folded(entry.quote)} `);
  if (!checked.loss?.lost || !labels.length || !labels.every(label => countWords(label) > 2 && quotes.some(quote => quote.startsWith(label)))) return checked;
  const { loss, ...rest } = checked, { lost, ...other } = loss;
  const owed = lost.filter(word => !labels.every(label => label.includes(` ${folded(word)} `)));
  return owed.length || Object.keys(other).length ? { ...rest, loss: { ...other, ...(owed.length ? { lost: owed } : {}) } } : rest;
};

// The steps of a fork that say no condition beside one that does: a label on the way, or a limit, a condition or a
// leading "name:" in the step itself. The reader cannot tell when that way is taken. A fork where no step says one may
// be two tasks at once, or two states each step names.
const STATES_WHEN_RE = /[<>≤≥]|^[^:]*\d[^:]*:/u;
const openBranches = ({ nodes, edges }) => {
  const step = new Map(nodes.map(node => [node.id, node.text]));
  const says = edge => Boolean(edge.label) || STATES_WHEN_RE.test(step.get(edge.to)) || extractPolarity(step.get(edge.to)).condition.length > 0;
  return edges.filter(edge => !says(edge) && edges.some(other => other.from === edge.from && says(other))).map(edge => step.get(edge.to));
};

// "then" on an arrow says what the arrow says already, and would pass for the condition of a branch.
const ORDER_WORD_RE = /^(?:and |y |i |și )?(?:then|next|after(?:wards)?|luego|despu[eé]s|a continuaci[oó]n|entonces|apoi|dup[aă] aceea|despr[eé]s|tot seguit|然后|接着|之后)[.:]?$/iu;
const waysOf = flow => flow.edges.map(({ label, ...edge }) => (label && !ORDER_WORD_RE.test(label.trim()) ? { ...edge, label } : edge));

const goodSteps = flow => flow.nodes.filter(node => node.text !== NUMBER_GAP);

// Reads `parts` (results of checkItem) of one nested item: any drop drops it, any loss or refused number retries it.
const nested = parts => ({
  drop: parts.some(part => part.drop),
  loss: lossOf(parts.map(part => part.loss)),
  refused: parts.flatMap(part => part.refused ?? []),
});

/**
 * Checks one reply against the chunk's elements: the passing items as a sheet, the items to retry (each with its
 * sheet fragment, its lost and added words or word cap), and the items dropped with the evidence they quoted. A table
 * row `onSheet` knows is skipped.
 */
function checkReply(reply, elements, onSheet = () => false, options = {}) {
  const { noteTerms = null, termsOf = null, outLang = null, bans } = options;
  const anchor = value => (Array.isArray(value) ? value.map(anchor)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      key === "evidence" && Array.isArray(item) ? item.map(entry => anchorQuote(entry, elements.get(entry?.elementId)?.text)) : anchor(item)]))
      : value);
  const fits = entry => evidenceFits(elements.get(entry?.elementId)?.text, entry);
  const sheet = { oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) };
  const pending = [], dropped = [];
  const drop = (block, value) => {
    const evidence = unionEvidence(evidenceOf(value).filter(fits));
    if (evidence.length) dropped.push({ block, evidence });
  };
  const hold = (block, fragment, result) => pending.push({
    block, fragment, ...(result.rest ? { rest: result.rest } : {}), reason: result.loss ? "loss" : "kept",
    retry: { block, text: textOf(fragment), ...(result.loss ?? (result.long ? { words: result.long } : {})), ...(result.refused?.length ? { numbers: [...new Set(result.refused)] } : {}), ...(result.branches?.length ? { branches: result.branches } : {}) },
  });
  // `block` names the sheet block the reader and the stored sheet know; `kind` the line shape inside it.
  const flat = (block, item, place, fragment, kind = block) => {
    const result = checkItem(kind, item, fits, elements, ITEM_SCHEMA[kind], options);
    if (result.drop) return drop(block, item);
    if (result.loss || result.long || result.refused) return hold(block, fragment(result.item), result);
    place(result.item);
  };
  const value = anchor(reply ?? {});
  const list = block => (Array.isArray(value[block]) ? value[block] : []);
  if (value.oneLiner) flat("oneLiner", value.oneLiner, item => { sheet.oneLiner = item; }, item => ({ oneLiner: item }));
  const orders = list("nunca").filter(item => Array.isArray(item?.evidence) && item.evidence.every(fits) && !item.evidence.some(bans)
    && (isConditionalOrder(item.text) || isLeaveOrTarget(item.text) || isMildAdvice(item.evidence.map(entry => entry.quote).join("; "))));
  for (const block of ["caso", "numeros", "nunca", "buzzwords", "cards", "gaps"]) {
    for (const item of list(block)) if (!orders.includes(item)) flat(block, item, kept => sheet[block].push(kept), kept => ({ [block]: [kept] }));
  }
  // "CT if the pain gets worse" under Never reads as a ban on the scan it asks for, and "not recommended" there as a ban
  // the note does not make: each stays, as a plain line.
  const asked = orders.map(({ text, why, ...item }) => ({ text: [text, why].filter(Boolean).join("; "), ...item }));
  for (const bloque of [...list("bloques"), ...(asked.length ? [{ kind: "points", bullets: asked }] : [])]) {
    if (jsonSchemaProblems({ ...SCHEMA.bloques.items, properties: { ...SCHEMA.bloques.items.properties, bullets: { type: "array" } } }, bloque, "bloque").length) {
      drop("bloques", bloque);
      continue;
    }
    const kept = { kind: bloque.kind, bullets: [] };
    for (const bullet of bloque.bullets) flat("bloques", bullet, item => kept.bullets.push(item), item => ({ bloques: [{ kind: bloque.kind, bullets: [item] }] }), "bullets");
    if (kept.bullets.length) sheet.bloques.push(kept);
  }
  const whole = (block, item, check) => {
    if (jsonSchemaProblems(SCHEMA[block].items, item, block).length || estudioShapeProblems({ [block]: [item] }).length) return drop(block, item);
    const result = check(item);
    if (result.drop || (result.item && estudioShapeProblems({ [block]: [result.item] }).length)) return drop(block, item);
    if (result.loss || result.refused?.length || result.branches?.length) return hold(block, { [block]: [result.item] }, result);
    if (result.item) sheet[block].push(result.item);
  };
  for (const table of list("vs")) {
    whole("vs", table, () => {
      if (markup(table.title, ...table.columns)) return { drop: true };
      const evidence = evidenceOf(table);
      // A header or row label copies the source table's header row or its row's first cell, which no value quotes:
      // the whole cells of those source rows ground them too.
      const sourceCells = test => [...elements].filter(([, element]) => element.row !== undefined && test(element))
        .map(([elementId, element]) => ({ elementId, quote: element.text, start: 0, end: element.text.length }));
      const sourceRows = entries => new Set(entries.map(entry => elements.get(entry.elementId)).filter(element => element?.row !== undefined)
        .map(element => `${element.unitId}\u0001${element.row}`));
      // "At 48 hours" stands once in a paragraph whose later values fill the column: the paragraphs a column's cells
      // quote ground its heading, a row's its label. The title says what all rows belong to ("Day 3"), which the note may
      // give once in a line above them: the whole section grounds it.
      const passages = entries => [...new Set(entries.map(entry => entry.elementId))].map(elementId => ({ elementId, quote: elements.get(elementId)?.text ?? "" }));
      const sections = new Set(evidence.map(entry => elements.get(entry.elementId)?.sectionId));
      const around = [...elements].filter(([, element]) => sections.has(element.sectionId)).map(([elementId, element]) => ({ elementId, quote: element.text }));
      const rows = [];
      for (const row of table.rows) {
        if (onSheet(table.title, row)) continue;
        const cells = row.cells.map((cell, at) => checkItem("cell", cell, fits, elements, null, { ...options, heading: table.columns[at] }));
        const verdict = nested(cells);
        if (verdict.drop || markup(row.label)) { drop("vs", row); continue; }
        const quoted = evidenceOf(row), own = sourceRows(quoted);
        const rowEvidence = [...quoted, ...sourceCells(element => own.has(`${element.unitId}\u0001${element.row}`))];
        // A sheet may turn a source table on its side: a "does not" in a cell another row quotes is that row's to keep.
        const mine = new Set(quoted.map(entry => entry.elementId));
        const others = new Set(table.rows.filter(other => other !== row).flatMap(evidenceOf).map(entry => entry.elementId));
        const owed = rowEvidence.filter(entry => mine.has(entry.elementId) || !others.has(entry.elementId));
        // A whole table holds the other rows' numbers too, so it grounds no label.
        const label = grounded(row.label, [...rowEvidence, ...passages(quoted.filter(entry => !elements.get(entry.elementId).table))], elements);
        const fixed = { ...row, label, cells: cells.map(cell => cell.item) };
        const refused = [...(label === row.label ? [] : refusedNumbers(row.label, rowEvidence, elements)), ...verdict.refused];
        const rowText = [row.label, ...row.cells.map(cell => cell.text)].filter(Boolean).join("; ");
        const rowWithColumns = [row.label, ...row.cells.map((cell, at) => [table.columns[at], cell.text].filter(Boolean).join(": "))].filter(Boolean).join("; ");
        const cellsText = row.cells.map(cell => cell.text).filter(Boolean).join("; ");
        // The source row's cells the row does not quote are held on their own: the "never" of such a cell is often the
        // one the row quotes from a paragraph, and it is owed once.
        const beside = owed.filter(entry => !mine.has(entry.elementId));
        const words = lossOf([semanticLoss(rowText, rowEvidence, termsOf, rowWithColumns, quoted), { lost: beside.length ? checkLine(rowWithColumns, beside).retryTokens : [] }]);
        const loss = underException(withoutEcho(words, [row.label, cellsText], rowEvidence), table, row);
        const wrongLang = outLang && countWords(rowText) >= 5 && isWrongLanguage(rowText, outLang);
        if (loss || wrongLang || refused.length) hold("vs", { vs: [{ ...table, rows: [fixed] }] }, { loss: loss || wrongLang ? { ...loss, ...(wrongLang ? { lang: outLang } : {}) } : null, refused });
        else rows.push(fixed);
      }
      const tablesOf = new Set(evidence.map(entry => elements.get(entry.elementId)?.unitId));
      const headers = sourceCells(element => element.header && tablesOf.has(element.unitId));
      const columns = table.columns.map((column, at) => grounded(column, [...evidence, ...headers, ...passages(table.rows.flatMap(row => row.cells[at]?.evidence ?? []))], elements));
      const titleTerms = noteTerms ? checkTerms(table.title, noteTerms) : { ok: true, extra: [] };
      const titleLoss = titleTerms.ok ? null : { added: titleTerms.extra };
      return { loss: rows.length ? titleLoss : null, item: rows.length ? { title: grounded(table.title, [...evidence, ...around], elements), columns, rows } : null };
    });
  }
  for (const flow of list("flujo")) {
    whole("flujo", flow, () => {
      if (markup(flow.title, ...flow.edges.map(edge => edge.label))) return { drop: true };
      const nodes = flow.nodes.map(node => saidOnTheWay(checkItem("node", node, fits, elements, null, options), node, flow.edges));
      // A step that cannot stand leaves a visible gap in its place: joining the steps around it would say one leads to the other.
      const missing = node => {
        const beside = flow.edges.filter(edge => edge.from === node.id || edge.to === node.id).map(edge => byId.get(edge.from === node.id ? edge.to : edge.from));
        const quoted = [node, beside, flow].map(value => evidenceOf(value).filter(fits)).find(quotes => quotes.length) ?? [];
        return { ...node, text: NUMBER_GAP, evidence: unionEvidence(quoted) };
      };
      const byId = new Map(flow.nodes.map(node => [node.id, node]));
      const edges = waysOf(flow).map(edge => {
        if (!edge.label) return { edge };
        const quoted = [...byId.get(edge.from).evidence, ...byId.get(edge.to).evidence].filter(fits);
        const evidence = [...quoted, ...sentencesOf(quoted, elements), ...headingsOver(quoted, elements)];
        // A retried step may quote less of its sentence than before, so a whole condition of the note's own stands on the passage.
        if (quoted.some(entry => isConditionOf(edge.label, elements.get(entry.elementId).text))) return { edge };
        return { edge: { ...edge, label: grounded(edge.label, evidence, elements) }, loss: addedPayload(edge.label, evidence), refused: refusedNumbers(edge.label, evidence, elements) };
      });
      const flowTitleTerms = noteTerms ? checkTerms(flow.title, noteTerms) : { ok: true, extra: [] };
      const flowTitleLoss = flowTitleTerms.ok ? null : { added: flowTitleTerms.extra };
      const title = grounded(flow.title, evidenceOf(flow).filter(fits), elements);
      const steps = refused => nodes.map((node, at) => (refused(node) ? missing(flow.nodes[at]) : node.item));
      const item = { title, nodes: steps(node => node.drop), edges: edges.map(edge => edge.edge) };
      if (goodSteps(item).length < 2) return { drop: true };
      const rest = {
        title: flowTitleLoss ? NUMBER_GAP : title, nodes: steps(node => node.drop || node.loss),
        edges: edges.map(({ edge, loss }) => (loss ? { ...edge, label: NUMBER_GAP } : edge)),
      };
      const { loss, refused } = nested(nodes);
      return { loss: lossOf([loss, flowTitleLoss, ...edges.map(edge => edge.loss)]), refused: [...refused, ...edges.flatMap(edge => edge.refused ?? [])], branches: openBranches({ ...flow, edges: waysOf(flow) }), item, ...(goodSteps(rest).length < 2 ? {} : { rest: { flujo: [rest] } }) };
    });
  }
  for (const mnemonic of list("mnemonics")) {
    whole("mnemonics", mnemonic, () => {
      if (markup(mnemonic.label, mnemonic.word, ...mnemonic.items.map(item => item.letter))) return { drop: true };
      const items = mnemonic.items.map(item => checkItem("letter", item, fits, elements, null, options));
      const verdict = nested(items);
      return verdict.drop ? { drop: true } : { loss: verdict.loss, refused: verdict.refused, item: { ...mnemonic, items: items.map(item => item.item) } };
    });
  }
  return { sheet, pending, dropped };
}

/**
 * Checks one Estudio chunk (design §4.6 classes on every item): `ask(retry)` returns a reply object, `retry` null
 * first, then the list of refused items. Every item must quote its own unit or table cell word for word. An item that
 * lost or added payload, holds a number no quote gives, or runs over its word cap, is asked for once more by name. Payload
 * still wrong then drops it (never a fake), such a number becomes the gap "—?", a long line stays and counts as long.
 * Markup or a bad quote drops the item. A flow loses only the step at fault: "—?" holds its place. A dropped item keeps its evidence in `checks.dropped`, so the reader can open the source.
 */
export async function checkEstudioChunk(ask, { units, pins = [], outLang = null, noteTerms: fullTerms = null }) {
  // A part of the note that only holds hidden comments gives the model nothing to read.
  if (!units.length) return { estudio: mergeEstudio([]), retried: 0, outOfFold: [] };
  const elements = estudioElements(units);
  const ownTerms = fullTerms ?? sourceTerms(units.map(unitWords).join("\n"));
  const noteTerms = outLang && ownTerms.lang && ownTerms.lang !== outLang ? { ...ownTerms, translated: true } : ownTerms;
  const hasItems = value => Boolean(value && typeof value === "object" && (value.oneLiner || ESTUDIO_BLOCKS.some(block => Array.isArray(value[block]) && value[block].length > 0)));
  let rawFirst = await ask(null);
  let langRetries = 0;
  if (outLang && hasItems(rawFirst) && isWrongLanguage(textOf(rawFirst), outLang)) {
    langRetries = 1;
    const reasked = await ask([{ block: "sheet", text: textOf(rawFirst).slice(0, 160), lang: outLang }]);
    if (hasItems(reasked)) rawFirst = reasked;
  }
  // If the only remaining model reply is still in another language (e.g. a stub incapable of translating), check its
  // payload without dropping every item on a second language check.
  const itemOutLang = outLang && hasItems(rawFirst) && isWrongLanguage(textOf(rawFirst), outLang) ? null : outLang;
  const checkOptions = { noteTerms, bans: bansByPlace(units), termsOf: termsBySection(units, noteTerms, outLang), outLang: itemOutLang, elements };
  const first = checkReply(rawFirst, elements, () => false, checkOptions);
  const parts = [first.sheet], dropped = [...first.dropped];
  if (first.pending.length) {
    // A table needs two rows, so a retry of one refused row brings a passed row back with it, at times reworded: that
    // row is no second fact, whatever the check would say of it.
    const passed = first.sheet.vs.flatMap(table => table.rows.map(row => ({ title: table.title, columns: table.columns, row })));
    const onSheet = (title, row) => passed.some(entry => sameWords(entry.title, title)
      && (sameLabel(entry.row.label, row.label) ? repeats(row, entry.row, entry.columns) : relabels(row, entry.row, entry.columns)));
    const second = checkReply(await ask(first.pending.map(entry => entry.retry)), elements, onSheet, checkOptions);
    parts.push(second.sheet);
    dropped.push(...second.dropped);
    const quotesOf = entries => entries.flatMap(entry => evidenceOf(entry.fragment));
    const shares = (entry, quotes) => evidenceOf(entry.fragment).some(quote => quotes.some(other => overlaps(quote, other)));
    const standing = [...evidenceOf(second.sheet), ...quotesOf(second.pending.filter(entry => entry.reason === "kept"))];
    const answered = [...standing, ...quotesOf(second.pending)];
    const drop = entry => dropped.push({ block: entry.block, evidence: unionEvidence(evidenceOf(entry.fragment)) });
    // A refused item the retry answered (same quoted words) gives way to the answer. A long line or one with a gap stays
    // as it was unless its answer can stand: a worse answer must not take a fact off the sheet.
    // An answer elsewhere on the sheet that quotes a part of the line does not say the rest of it.
    const covers = quotes => quote => quotes.some(other => other.elementId === quote.elementId && other.start <= quote.start && other.end >= quote.end);
    const answers = entry => [...evidenceOf(second.sheet[entry.block]), ...quotesOf(second.pending.filter(other => other.reason === "kept" && other.block === entry.block))];
    const stays = first.pending.filter(entry => entry.reason === "kept" && !shares(entry, answers(entry)) && !evidenceOf(entry.fragment).every(covers(standing)));
    for (const entry of first.pending) if (entry.reason === "loss" && !entry.rest && !shares(entry, answered)) drop(entry);
    for (const entry of second.pending) {
      if (entry.reason === "kept") parts.push(entry.fragment);
      else if (!entry.rest && !shares(entry, quotesOf(stays))) drop(entry);
    }
    parts.push(...stays.map(entry => entry.fragment));
    // A flow refused twice stays with the steps that passed, unless the sheet has it: a flow that quotes most of those
    // steps, or a line for each. Of its two versions the one that misses fewer steps stays, the later on a tie.
    const shown = [...first.sheet.flujo, ...parts.slice(1).flatMap(part => part.flujo ?? [])];
    const gaps = flow => flow.nodes.length - goodSteps(flow).length;
    const rests = [...second.pending, ...first.pending].filter(entry => entry.reason === "loss" && entry.rest).flatMap(entry => entry.rest.flujo);
    for (const flow of rests.sort((a, b) => gaps(a) - gaps(b))) {
      const steps = goodSteps(flow), quoted = quotes => steps.filter(step => step.evidence.some(entry => quotes.some(other => overlaps(entry, other)))).length;
      if (shown.some(other => quoted(evidenceOf(other)) * 2 > steps.length) || quoted(standing) === steps.length) continue;
      shown.push(flow);
      parts.push({ flujo: [flow] });
    }
  }
  parts.push({ checks: { dropped } });
  const estudio = mergeEstudio(parts, { elements });
  return { estudio, retried: first.pending.length + langRetries, outOfFold: estudioOutOfFold(estudio, pins) };
}

// --- the merge ---

const starsOf = value => Math.max(value.stars ?? 0, ...(value.rows ?? value.bullets ?? []).map(starsOf), 0);

// Folds later items into the first that says the same thing: higher stars win, evidence joins; `merged` sees each folded item and the one it folds into.
function dedupe(list, same, merged = () => {}) {
  const kept = [];
  for (const item of list) {
    const at = kept.findIndex(other => same(other, item));
    if (at >= 0) merged(item, kept[at]);
    if (at < 0) kept.push(item);
    else if ("evidence" in item) kept[at] = { ...kept[at], ...("stars" in item ? { stars: Math.max(kept[at].stars, item.stars) } : {}), evidence: unionEvidence(kept[at].evidence, item.evidence) };
    else if ("stars" in item) kept[at] = { ...kept[at], stars: Math.max(kept[at].stars, item.stars) };
  }
  return kept;
}

// Keeps the `limit` most-starred items, ties in reading order, and those `bound` holds over the limit, and shows them in
// reading order; `cut` sees each item left out.
function capped(list, limit, cut = () => {}, bound = () => false) {
  if (list.length <= limit) return list;
  const keep = new Set(list.map((item, index) => [starsOf(item), index]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, limit).map(([, index]) => index));
  list.forEach((item, index) => { if (bound(item)) keep.add(index); });
  list.forEach((item, index) => { if (!keep.has(index)) cut(item); });
  return list.filter((_, index) => keep.has(index));
}

const FORMULA_RE = /=.*(?:[×*÷+−]|\s[-/x]\s)/u;
const decides = text => extractNumbers(text).length > 0 || Object.values(extractPolarity(text)).some(tokens => tokens.length > 0);
const statesLimit = text => hasRuleException(text) || extractNumbers(text).some(token => token.direction || token.limit);
const termsIn = text => [...topicOf(text), ...(text.match(/\d+(?:[.,]\d+)?/g) ?? [])];
/**
 * Whether an item limits a formula of `items`: it states a limit, quotes the paragraph the formula quotes and names one
 * of its terms or numbers. A formula without the weight it stops at gives a wrong dose to the patient under it.
 */
export function limitsFormula(items) {
  const formulas = items.flatMap(item => {
    const text = wordsOf(item).filter(field => FORMULA_RE.test(field)).join("; ");
    return text ? [{ terms: new Set(termsIn(text)), sources: new Set(evidenceOf(item).map(entry => entry.elementId)) }] : [];
  });
  return item => formulas.length > 0 && statesLimit(textOf(item))
    && formulas.some(({ terms, sources }) => evidenceOf(item).some(entry => sources.has(entry.elementId)) && termsIn(textOf(item)).some(term => terms.has(term)));
}

// A value now, before and two days later come from different sections, so reading order parts them: a row joins the
// first earlier row that measures the same thing, and the trend reads down the table.
function besideSame(rows) {
  const measure = row => `${folded(row.label).split(" ")[0]}\u0001${row.unit}`;
  const groups = new Map();
  for (const row of rows) groups.set(measure(row), [...(groups.get(measure(row)) ?? []), row]);
  return [...groups.values()].flat();
}

// Words that say an item forbids or excepts, not what it is about.
const BAN_WORDS = new Set(["never", "avoid", "avoided", "should", "must", "cannot", "contraindicated", "given", "used", "except", "exception", "exceptions", "accepted", "unless", "only", "when", "with", "without", "before", "after", "nunca", "jamas", "evitar", "debe", "deben", "contraindicado", "contraindicada", "administrar", "utilizar", "usar", "salvo", "excepto", "excepcion", "excepciones", "menos", "solo", "cuando", "antes", "despues", "para", "sense", "llevat", "tret", "excepte", "excepcio", "nomes", "quan", "abans", "despres", "niciodata", "evitati", "exceptia", "decat", "daca"]);
// What an item is about: word stems, and pairs of characters in Chinese, which writes no spaces.
const topicOf = text => {
  const words = folded(text).split(" ");
  return new Set(words.flatMap(word => (/\p{Script=Han}/u.test(word)
    ? [...word].slice(1).map((char, at) => [...word][at] + char)
    : [...word].length >= 4 && !/^\d/u.test(word) && !BAN_WORDS.has(word) ? [[...word].slice(0, 6).join("")] : [])));
};
const SETTING = "in|on|at|to|for|with|during|while|when|if|unless|after|before|en|para|con|durante|cuando|si|salvo|excepto|tras|antes|amb|per|quan|pentru|cu|în|când|dacă|după";
const SETTING_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${SETTING})(?![\\p{L}\\p{N}])`, "iu");
const LEADING_SETTING_RE = new RegExp(`^(?:${SETTING})(?![\\p{L}\\p{N}])[^:]*:`, "iu");
// What a ban bans, without where or in whom: two drugs banned in pregnancy share the pregnancy and are two bans.
const bannedOf = text => topicOf(text.replace(LEADING_SETTING_RE, "").split(SETTING_RE)[0]);
const shareOf = (topic, other) => (topic.size ? [...topic].filter(word => other.has(word)).length / topic.size : 0);
const SAME_BAN = 0.5;

/**
 * Puts a ban and the exception another part of the note gives it on one line: a reader who meets "No prophylactic
 * antibiotics" alone obeys it before surgery too. The exception may stand in another ban, in a bullet or in a rule table;
 * a ban or a bullet moves onto the line, a table row stays and lends its words. Every word of both is kept, so a pair that
 * only looks alike still says nothing the note does not.
 */
function joinExceptions(bans, bullets, ruleRows) {
  const said = item => [item.text, item.why].filter(Boolean).join("; ");
  const carries = item => hasRuleException(textOf(item));
  const sources = [
    ...bans.filter(carries).map(item => ({ item, text: said(item), moves: true })),
    ...bullets.filter(item => carries(item) && isRedFlag(item.text)).map(item => ({ item, text: item.text, moves: true })),
    ...ruleRows.filter(row => /[\p{L}\p{N}]/u.test(row.cells[1]?.text ?? "")).map(row => ({ item: row, text: `${row.label}: ${row.cells[1].text}`, topic: textOf(row), bans: row.label, moves: false })),
  ].map(({ topic, bans: banned, ...source }) => ({ ...source, topic: topicOf(topic ?? source.text), banned: bannedOf(banned ?? source.text), joined: [] }));
  for (const ban of bans.filter(item => !carries(item))) {
    const topic = topicOf(ban.text), banned = bannedOf(ban.text);
    const best = sources.filter(source => shareOf(banned, source.banned) > 0).reduce((top, source) => {
      const share = shareOf(topic, source.topic);
      return share >= SAME_BAN && share > (top?.share ?? 0) ? { source, share } : top;
    }, null);
    best?.source.joined.push(ban);
  }
  const gone = new Set(), lines = new Map();
  for (const { item, text, moves, joined } of sources) {
    if (!joined.length) continue;
    // A ban whose every word the exception's line repeats is said there already.
    const shown = new Set(labelWords(text)), own = joined.filter(ban => !labelWords(said(ban)).every(word => shown.has(word)));
    const [first] = joined;
    joined.slice(own.length || moves ? 1 : 0).forEach(ban => gone.add(ban));
    if (moves) gone.add(item);
    lines.set(first, {
      ...first,
      text: own.length ? own.map(ban => ban.text).join("; ") : item.text,
      why: own.length ? [...own.map(ban => ban.why), own.some(ban => said(ban).includes(text)) ? "" : text].filter(Boolean).join("; ") : item.why ?? "",
      stars: Math.max(starsOf(item), ...joined.map(starsOf)),
      evidence: unionEvidence(...joined.map(ban => ban.evidence), evidenceOf(item)),
    });
  }
  return { nunca: bans.filter(ban => !gone.has(ban)).map(ban => lines.get(ban) ?? ban), moved: gone };
}

/** The lines an item counts as: a table's rows, a flow's steps, a block's bullets, a mnemonic's letters, or itself. */
export const linesOf = item => item.rows ?? item.nodes ?? item.bullets ?? item.items ?? [item];

// One line per checked fact: what the badge counts and the length cap reads.
function sheetLines(sheet) {
  const lines = [];
  const flat = (kind, item) => lines.push({ item, long: FLAT[kind].long });
  if (sheet.oneLiner) flat("oneLiner", sheet.oneLiner);
  for (const block of ["caso", "numeros", "nunca", "buzzwords", "cards", "gaps"]) for (const item of sheet[block]) flat(block, item);
  for (const bloque of sheet.bloques) for (const item of bloque.bullets) flat("bullets", item);
  for (const table of sheet.vs) for (const row of table.rows) lines.push({ item: row });
  for (const flow of sheet.flujo) for (const node of flow.nodes) lines.push({ item: node });
  for (const mnemonic of sheet.mnemonics) for (const item of mnemonic.items) lines.push({ item });
  return lines;
}

/**
 * Merges checked sheets (chunk sheets, carried items, retry answers; any block may be missing) into one sheet.
 * With `elements` items sort into reading order by their first quote first, so the arrival order of chunks does not
 * matter. Duplicates (overlapping quotes of one element and 3-gram Dice > 0.8) fold into the first; caps keep the
 * most-starred items and list the rest in `checks.dropped`, so a fact never leaves without a trace. Prohibitions have
 * no cap: a missing "never" can do harm. The one-liner is the most-starred, the first on a tie.
 */
export function mergeEstudio(sheets, { elements, limits: L = ESTUDIO_LIMITS } = {}) {
  const parts = sheets.filter(Boolean);
  const place = value => {
    let best = [Infinity, Infinity];
    for (const entry of evidenceOf(value)) {
      const at = [elements.get(entry.elementId)?.order ?? Infinity, entry.start];
      if (at[0] < best[0] || (at[0] === best[0] && at[1] < best[1])) best = at;
    }
    return best;
  };
  const ordered = list => (elements
    ? list.map((item, index) => ({ item, index, at: place(item) })).sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.index - b.index).map(entry => entry.item)
    : list);
  const all = block => ordered(parts.flatMap(part => part[block] ?? []));
  const dropped = [...parts.flatMap(part => part.checks?.dropped ?? [])];
  const merged = block => item => dropped.push({ block, evidence: unionEvidence(evidenceOf(item)) });

  // Titles match word for word: "Nephritic" and "Nephrotic prototypes" are near in letters, and a merge would file one
  // disease's rows under the other.
  const tables = [];
  for (const table of all("vs")) {
    // Bans that carry their own exception share one Action | Rule | Exception table, whichever chunk wrote them. A title that
    // names their subject keeps its own: "Respiratory arrest | Do not use" says what not to use only under "NIV".
    const match = tables.find(other => (isRuleExceptionTable(other) && isRuleExceptionTable(table) && banSubject(other.title) === banSubject(table.title))
      || (sameWords(other.columns.join("\u0001"), table.columns.join("\u0001")) && (sameWords(other.title, table.title) || sameTopic(other, table) || retitles(table, other) || retitles(other, table))));
    if (match && countWords(table.title) < countWords(match.title)) match.title = table.title;
    // A retry's rows arrive after the ones that passed: the note's order puts a dose band back between its neighbours.
    if (match) match.rows = ordered([...match.rows, ...table.rows]);
    else tables.push({ ...table, rows: [...table.rows] });
  }
  const limits = limitsFormula(parts.flatMap(part => ["caso", "vs", "numeros", "flujo", "bloques", "nunca", "buzzwords"].flatMap(block => (part[block] ?? []).flatMap(linesOf))));
  const vs = [];
  for (const table of tables) {
    const folds = (row, kept) => { if (!repeats(row, kept, table.columns)) merged("vs")(row); };
    const fuller = row => table.rows.slice(table.rows.indexOf(row) + 1).find(other => !sameLabel(row.label, other.label) && within(row, other, table.columns) && !relabels(other, row, table.columns));
    const told = new Map();
    for (const row of table.rows) { const other = fuller(row); if (other) told.set(other, Math.max(told.get(other) ?? 0, starsOf(row), told.get(row) ?? 0)); }
    const own = table.rows.filter(row => !fuller(row)).map(row => (told.has(row) ? { ...row, stars: Math.max(row.stars, told.get(row)) } : row));
    const deduped = dedupe(own, (kept, row) => sameLabel(kept.label, row.label) || relabels(row, kept, table.columns), folds);
    const rowLimit = isRuleExceptionTable(table) || deduped.every(row => isRedFlag(textOf(row))) ? Infinity : L.vsRows;
    const rows = capped(deduped, rowLimit, merged("vs"), limits);
    if (rows.length >= 2) vs.push({ ...table, rows });
    else dropped.push({ block: "vs", evidence: unionEvidence(evidenceOf(rows)) });
  }
  const kinds = new Map();
  for (const bloque of all("bloques")) kinds.set(bloque.kind, [...(kinds.get(bloque.kind) ?? []), ...bloque.bullets]);

  const oneLiners = ordered(parts.map(part => part.oneLiner).filter(Boolean));
  const oneLiner = oneLiners.reduce((best, item) => (!best || item.stars > best.stars ? item : best), null);
  // A bullet with the one-liner's very words is already on the sheet, so it is left out and not listed as dropped.
  const saysMore = bullet => !oneLiner || !sameLabel(bullet.text, oneLiner.text);
  // Each chunk writes its own one-liner and one heads the sheet. A ban, a condition or a number in another is often
  // said nowhere else, so it moves to its block, unless an item quotes it already; what only introduces its part does not.
  const others = oneLiners.filter(item => item !== oneLiner && saysMore(item));
  const otherBans = others.filter(item => isRedFlag(item.text)).map(item => ({ text: item.text, why: "", stars: item.stars, evidence: item.evidence }));
  const told = quotedBy(["vs", "numeros", "flujo", "caso", "bloques", "nunca"].flatMap(block => parts.flatMap(part => evidenceOf(part[block] ?? []))));
  const otherFacts = others.filter(item => !isRedFlag(item.text) && (hasRuleException(item.text) || (!told(item.evidence) && decides(item.text))));
  others.filter(item => !isRedFlag(item.text) && !otherFacts.includes(item) && !told(item.evidence)).forEach(merged("oneLiner"));
  if (otherFacts.length) kinds.set("points", [...(kinds.get("points") ?? []), ...otherFacts]);
  const { nunca, moved } = joinExceptions(dedupe(ordered([...all("nunca"), ...otherBans]), sameItem, merged("nunca")), [...kinds.values()].flat(), vs.filter(isRuleExceptionTable).flatMap(table => table.rows));
  for (const [kind, bullets] of kinds) kinds.set(kind, bullets.filter(bullet => !moved.has(bullet)));
  const rawBloques = [...kinds].map(([kind, bullets]) => ({
    kind,
    bullets: capped(dedupe(ordered(bullets.filter(saysMore)), sameItem, merged("bloques")), L.bullets, merged("bloques"), limits),
  })).filter(bloque => bloque.bullets.length);
  const singles = rawBloques.filter(bloque => bloque.bullets.length === 1 && bloque.kind !== "points");
  const mergeSingles = singles.length >= 2 || (singles.length === 1 && rawBloques.some(bloque => bloque.kind === "points"));
  const bloques = mergeSingles ? (() => {
    const joined = capped(dedupe(ordered(rawBloques.filter(bloque => bloque.kind === "points" || bloque.bullets.length === 1).flatMap(bloque => bloque.bullets)), sameItem, merged("bloques")), L.bullets, merged("bloques"), limits);
    return ordered([...rawBloques.filter(bloque => bloque.kind !== "points" && bloque.bullets.length > 1), ...(joined.length ? [{ kind: "points", bullets: joined }] : [])]);
  })() : rawBloques;

  const sheet = {
    format: ESTUDIO_FORMAT,
    version: ESTUDIO_VERSION,
    oneLiner,
    caso: capped(dedupe(all("caso"), (a, b) => sameWords(a.entity, b.entity) || sameItem(a, b), merged("caso")), L.caso, merged("caso")),
    vs: capped(vs, L.vs, merged("vs")),
    numeros: besideSame(capped(dedupe(all("numeros"), sameItem, merged("numeros")), L.numeros, merged("numeros"), limits)),
    flujo: capped(dedupe(all("flujo"), sameItem, merged("flujo")), L.flujo, merged("flujo")),
    bloques,
    nunca,
    buzzwords: capped(dedupe(all("buzzwords"), (a, b) => sameWords(a.term, b.term) || sameItem(a, b), merged("buzzwords")), L.buzzwords, merged("buzzwords")),
    mnemonics: capped(dedupe(all("mnemonics"), (a, b) => sameWords(a.word, b.word), merged("mnemonics")), L.mnemonics, merged("mnemonics")),
    cards: capped(dedupe(all("cards"), sameItem, merged("cards")), L.cards, merged("cards")),
    gaps: capped(dedupe(all("gaps"), sameItem, merged("gaps")), L.gaps, merged("gaps")),
  };
  const lines = sheetLines(sheet);
  sheet.checks = {
    lines: lines.length,
    gapped: lines.filter(line => wordsOf(line.item).some(text => text.includes(NUMBER_GAP))).length,
    long: lines.filter(line => line.long && countWords(line.item[line.long[0]]) > line.long[1]).length,
    dropped: [...new Map(dropped.filter(entry => entry.evidence.length).map(entry => [`${entry.block}\u0002${entry.evidence.map(evidenceKey).join("\u0002")}`, entry])).values()],
  };
  return sheet;
}

/**
 * The items of `sheet` whose every quote passes `keep` (a stale carry: quotes that still fit the note), and with `touches` at least one passes it. A table keeps
 * its rows that pass; a flow or a mnemonic stays whole or goes. Merge the result to get a sheet.
 */
export function filterEstudio(sheet, keep, touches = null) {
  const all = value => { const quotes = evidenceOf(value); return quotes.every(keep) && (!touches || quotes.some(touches)); };
  return {
    oneLiner: sheet.oneLiner && all(sheet.oneLiner) ? sheet.oneLiner : null,
    ...Object.fromEntries(["caso", "numeros", "nunca", "buzzwords", "cards", "gaps", "flujo", "mnemonics"].map(block => [block, sheet[block].filter(all)])),
    vs: sheet.vs.map(table => ({ ...table, rows: table.rows.filter(all) })).filter(table => table.rows.length >= 2),
    bloques: sheet.bloques.map(bloque => ({ ...bloque, bullets: bloque.bullets.filter(all) })).filter(bloque => bloque.bullets.length),
    checks: { dropped: sheet.checks.dropped.filter(all) },
  };
}

/** Pins no sheet line holds: the reader sees them as out of fold, never silently lost. */
export const estudioOutOfFold = (sheet, pins = []) => (pins.length ? checkPins(textOf({ ...sheet, numeros: sheet.numeros.map(({ unit, ...item }) => ({ ...item, value: [item.value, unit].filter(Boolean).join(" ") })) }), pins).outOfFold : []);
