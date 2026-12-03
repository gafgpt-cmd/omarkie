// Tu pliegue (fold-design §9.2): the reader's own weights over the fold, ranked at render from local stores only:
// FSRS reviews, Glass marks, study doubts, exam misses, sections read. ★ is the source's high yield; ⚡ is where this
// reader forgets. Two marks, never mixed: ⚡ reorders, it never removes a ★. Nothing here reaches fold.json, the chunk
// key, the fold pins or an export, and no model runs. Pure ESM, deterministic.
import { quoteSentences, squash, unitAtLine } from "./fold-project.mjs";
import { OPENING } from "./fold-topic.mjs";

export const MISS_STORE = "omarkie-fold-misses:";
export const READ_STORE = "omarkie-fold-read:";
const READ_LIMIT = 4_000, MISS_LIMIT = 500;

/** Sentences of plain text, each a verbatim slice of it: a stop before a space ends one ("5.5 mg" stays whole). */
export function textSentences(text) {
  const source = String(text ?? ""), list = [];
  let from = 0;
  const push = end => { const sentence = source.slice(from, end).trim(); if (sentence) list.push(sentence); from = end; };
  for (const match of source.matchAll(/[.!?]+(?=\s)|[。！？]+/gu)) push(match.index + match[0].length);
  push(source.length);
  return list;
}

// The author's own words a needle sits in: the sentences it covers, sliced verbatim from the source text.
function authorQuote(text, needles) {
  const list = textSentences(text);
  if (!list.length) return "";
  for (const needle of needles) {
    const hit = needle ? quoteSentences(list, needle) : [];
    if (!hit.length) continue;
    let cursor = 0;
    const spans = list.map(sentence => { const from = text.indexOf(sentence, cursor); cursor = from + sentence.length; return from; });
    const from = spans[hit[0]], last = hit[hit.length - 1];
    return text.slice(from, spans[last] + list[last].length);
  }
  return "";
}

function sourceIndex(units) {
  const byId = new Map();
  units.forEach((unit, at) => {
    byId.set(unit.elementId, { unit: at, elementId: unit.elementId, text: unit.text });
    for (const cell of unit.cells ?? []) byId.set(cell.elementId, { unit: at, elementId: cell.elementId, text: cell.text });
  });
  return byId;
}

// Where a card came from: the Estudio evidence it was accepted from (`element`, resolved from its source by the
// renderer), else the Glass mark (a label) it was made on.
function cardSource(card, byId, units, marks) {
  const hit = card.element ? byId.get(card.element) : undefined;
  if (hit) return hit;
  const mark = marks.find(entry => entry.id === card.magnet && typeof entry.line === "number");
  const at = mark ? unitAtLine(units, mark.line) : -1;
  return at < 0 ? null : { unit: at, elementId: units[at].elementId, text: units[at].text };
}

const order = unit => unit < 0 ? Number.MAX_SAFE_INTEGER : unit;
const byWeight = (left, right) => right.weight - left.weight || order(left.unit) - order(right.unit) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

/**
 * ⚡ weak spots, heaviest first, then document order. A card is weak once FSRS counted a lapse or its last answer was
 * Again; its weight is every Again it got. An exam miss weighs the times it was missed since its last pass.
 */
export function weakSpots({ units, cards = [], misses = [], marks = [] }) {
  const byId = sourceIndex(units), spots = [];
  for (const card of cards) {
    if (!(card.lapses > 0 || card.last === "again")) continue;
    const source = cardSource(card, byId, units, marks), quote = source ? authorQuote(source.text, [card.back, card.front]) : "";
    spots.push({ id: `card:${card.id}`, kind: "card", cue: card.front, answer: card.back, unit: source?.unit ?? -1,
      line: source ? units[source.unit].line : null, evidence: source && quote ? [{ elementId: source.elementId, quote }] : [],
      weight: Math.max(1, card.again ?? 0, card.lapses ?? 0), lapses: card.lapses ?? 0, misses: 0 });
  }
  for (const miss of misses) {
    const evidence = miss.evidence.filter(entry => byId.get(entry.elementId)?.text.normalize("NFC").includes(entry.quote.normalize("NFC")));
    const unit = evidence.length ? byId.get(evidence[0].elementId).unit : -1;
    spots.push({ id: `miss:${miss.id}`, kind: "exam", cue: miss.cue, answer: miss.answer, unit, line: unit < 0 ? null : units[unit].line,
      evidence, weight: miss.count, lapses: 0, misses: miss.count });
  }
  return spots.sort(byWeight);
}

/** ⚡ weight per unit index, for the fold line rider. */
export function weakUnits(spots) {
  const weights = new Map();
  for (const spot of spots) if (spot.unit >= 0) weights.set(spot.unit, (weights.get(spot.unit) ?? 0) + spot.weight);
  return weights;
}

const weakWords = quote => quote.normalize("NFC").replace(/\s+/gu, " ").trim();

/** Quotes per element id of the fact each weak spot is about: its first quote, the fact itself (a table cell's row and
 * column headers quoted after it are context, shared with its siblings). NFC, whitespace collapsed. */
export function weakElements(spots) {
  const weak = new Map();
  for (const spot of spots) for (const entry of spot.evidence.slice(0, 1)) {
    const quotes = weak.get(entry.elementId), quote = weakWords(entry.quote);
    if (!quote) continue;
    if (quotes) quotes.push(quote); else weak.set(entry.elementId, [quote]);
  }
  return weak;
}

/** An Estudio fact on the same words as a weak spot (same element, one quote holding the other) shows ⚡ next to its ★;
 * other facts citing the same paragraph or table do not. */
export function isWeak(weak, entry) {
  const quote = weakWords(entry.quote);
  return !!quote && !!weak.get(entry.elementId)?.some(own => own.includes(quote) || quote.includes(own));
}

/**
 * Dudas: every doubt the reader left (Doubt scraps, the Doubts sheet, ? stickers) with the exact author sentences it
 * sits on; a doubt with no quote keeps the whole unit. Document order; a doubt whose line is gone keeps no evidence.
 */
export function dudas({ units, doubts = [], marks = [] }) {
  const entries = [
    ...doubts.map(doubt => ({ id: doubt.id, kind: "doubt", line: doubt.line, quote: doubt.quote ?? "", text: doubt.text ?? "" })),
    ...marks.filter(mark => mark.kind === "magnet" && mark.type === "question")
      .map(mark => ({ id: mark.id, kind: "sticker", line: mark.line, quote: "", text: mark.text ?? "" })),
  ];
  return entries.map(entry => {
    const at = unitAtLine(units, entry.line), unit = units[at];
    let evidence = [];
    if (unit) {
      const cell = entry.quote && unit.cells?.find(item => squash(item.text).includes(squash(entry.quote)));
      const quote = cell ? cell.text : authorQuote(unit.text, [entry.quote]) || unit.text;
      if (quote) evidence = [{ elementId: cell ? cell.elementId : unit.elementId, quote }];
    }
    return { id: entry.id, kind: entry.kind, line: unit ? entry.line : null, unit: at, text: entry.text, evidence };
  }).sort((left, right) => order(left.line ?? -1) - order(right.line ?? -1) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

// A section's read key: its heading words, compared letters and digits only, with the count of the same words before
// it. The editor's heading list and the fold's units give the same key, and it survives edits elsewhere in the note.
function keyer() {
  const seen = new Map();
  return text => {
    const base = squash(text), count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return `${base}#${count}`;
  };
}

/** Read key of every unit: its section's heading, or `OPENING` before the first heading. */
export function unitKeys(units) {
  const key = keyer();
  let current = OPENING;
  return units.map(unit => unit.kind === "heading" ? (current = key(unit.text)) : current);
}

/** Read keys of the sections a view of source lines `top`..`bottom` shows; `headings` in document order. */
export function viewKeys(headings, top, bottom) {
  const key = keyer(), keys = [];
  if (!headings.length || top < headings[0].line) keys.push(OPENING);
  headings.forEach((heading, at) => {
    const own = key(heading.text), end = at + 1 < headings.length ? headings[at + 1].line - 1 : Number.MAX_SAFE_INTEGER;
    if (heading.line <= bottom && end >= top) keys.push(own);
  });
  return keys;
}

/** Topic sections never opened: no key of theirs is in `read`. The opening also counts as read under a title. */
export function unreadSections(topic, units, read) {
  const keys = unitKeys(units), byUnit = new Map(units.map((unit, at) => [unit.elementId, keys[at]]));
  const unread = new Set();
  for (const section of topic.sections) {
    const own = section.id === OPENING ? [OPENING, ...(topic.title ? [byUnit.get(topic.title.unitId)] : [])] : [byUnit.get(section.id)];
    if (!own.some(key => key && read.has(key))) unread.add(section.id);
  }
  return unread;
}

/** The read keys a store holds; anything unreadable counts as nothing read. */
export function readKeys(raw) {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : null;
    return new Set(Array.isArray(value) ? value.filter(key => typeof key === "string") : []);
  } catch { return new Set(); }
}

/** The store after reading `keys`, or null when nothing is new. Oldest keys fall off past the limit. */
export function addRead(read, keys) {
  const fresh = keys.filter(key => !read.has(key));
  if (!fresh.length) return null;
  return JSON.stringify([...read, ...new Set(fresh)].slice(-READ_LIMIT));
}

/** An exam miss is the same cue and answer, whatever sheet position it had. */
export function missKey(cue, answer) {
  return `${squash(cue)}|${squash(answer)}`;
}

/** The misses a store holds; malformed entries are dropped. */
export function readMisses(raw) {
  let value;
  try { value = typeof raw === "string" ? JSON.parse(raw) : null; } catch { value = null; }
  if (!Array.isArray(value)) return [];
  return value.filter(miss => miss && typeof miss.id === "string" && typeof miss.cue === "string" && typeof miss.answer === "string"
    && Number.isInteger(miss.count) && miss.count > 0 && Array.isArray(miss.evidence)
    && miss.evidence.every(entry => entry && typeof entry.elementId === "string" && typeof entry.quote === "string"));
}

/** Misses after one exam grade: Again counts a miss, Good or Easy clears it, Hard leaves it. Null when unchanged. */
export function gradeMiss(misses, item, grade) {
  // A stored miss is matched by its words: its id was keyed by the squash of the time it was missed.
  const id = missKey(item.cue, item.answer), at = misses.findIndex(miss => missKey(miss.cue, miss.answer) === id);
  if (grade === "again") {
    const next = misses.filter((_, index) => index !== at);
    const count = at < 0 ? 1 : misses[at].count + 1;
    return [...next, { id, cue: item.cue, answer: item.answer, evidence: item.evidence.map(({ elementId, quote }) => ({ elementId, quote })), count }].slice(-MISS_LIMIT);
  }
  if ((grade === "good" || grade === "easy") && at >= 0) return misses.filter((_, index) => index !== at);
  return null;
}
