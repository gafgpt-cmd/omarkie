import { checkFormat, extractPayload } from "../../../shared/fold-check.mjs";
import { firstSentence } from "../../../shared/fold-text.mjs";
import { headingMarkdown } from "../../../shared/fold-topic.mjs";
import { unitSentences, type FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import cardLimits from "../../../shared/srs-card-limits.json" with { type: "json" };
import { foldStudyCard, type FoldStudyCard } from "./estudio-study.ts";

const stops = ["topic", "takeaway", "key"] as const;
const words = /[\p{L}\p{N}]+/gu;
const fillers = new Set("a an the of to in at is are was were be been being it its this that el la los las un una unos unas de del al en es son se su sus lo le".split(" "));
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const clean = (text: string) => checkFormat(text).sanitized.normalize("NFC").replaceAll("’", "'").trim();
const terms = (text: string) => normalize(text).match(words) ?? [];
const cueParts = /[\p{L}\p{N}]+|[-+−–—<>=≤≥↑↓%‰/°$€£]|(?<=\p{N})[.,](?=\p{N})/gu;
const cueKey = (text: string) => ` ${(normalize(text).match(cueParts) ?? []).join(" ")} `;
const unsure = ["i don t know", "i do not know", "don t know", "no se", "no lo se", "no ho se", "nu stiu", "我不知道", "不知道"];

export interface RecallQuestion {
  unit: FoldDocumentLadder["units"][number];
  cue: string;
  hidden: string[];
}

export function recallRounds(ladder: FoldDocumentLadder) {
  const rounds = stops.map(stop => ({ stop, questions: [] as RecallQuestion[] }));
  for (const { unit, stops: lines } of ladder.byUnit) {
    const source = unitSentences(unit).map(clean).filter(text => terms(text).length);
    if (!source.length) continue;
    const keys = source.map(cueKey);
    for (const round of rounds) {
      const cue = clean(lines[round.stop]), visible = cueKey(cue);
      if (!terms(cue).length) continue;
      const hidden = source.filter((_, at) => !visible.includes(keys[at]));
      // The grader drops filler words: hidden lines made only of them could never be passed.
      if (hidden.some(text => terms(text).some(word => !fillers.has(word)))) round.questions.push({ unit, cue, hidden });
    }
  }
  return rounds.filter(round => round.questions.length);
}

export function teachBackSections(ladder: FoldDocumentLadder, title: string) {
  const sections = [];
  // units[i] is the source of facts[i].
  let section = { title, facts: [] as string[], units: [] as RecallQuestion["unit"][] };
  sections.push(section);
  for (const { unit, stops } of ladder.byUnit) {
    if (unit.kind === "heading") {
      section = { title: headingMarkdown(unit.markdown) || title, facts: [], units: [] };
      sections.push(section);
    } else if (stops.key && unit.raw === null) {
      const markdown = stops.key.replace(/ …(?: |$)/gmu, " ");
      for (const part of unitSentences({ ...unit, markdown })) {
        const text = clean(part);
        if (terms(text).some(word => !fillers.has(word))) { section.facts.push(text); section.units.push(unit); }
      }
    }
  }
  return sections.filter(section => section.facts.length);
}

export type TeachBackSection = ReturnType<typeof teachBackSections>[number];
export interface TeachBackMiss { fact: number; verdict: "missed" | "wrong"; note: string; question: string }

/** The Key lines as Tutor sees them: numbered from 1, one per line, so its answer can only point at a line that exists. */
export const teachBackKey = ({ facts }: TeachBackSection) => facts.map((fact, at) => `${at + 1}. ${fact.replace(/\s+/gu, " ")}`).join("\n");

/** Null when any point is malformed or names no Key line: dropping one could turn a found mistake into "nothing missed". */
export function teachBackMisses({ facts }: TeachBackSection, points: readonly unknown[]): TeachBackMiss[] | null {
  const misses: TeachBackMiss[] = [];
  for (const point of points) {
    if (!point || typeof point !== "object") return null;
    const { line, verdict, note, question } = point as Record<string, unknown>;
    if (typeof line !== "number" || !Number.isInteger(line) || line < 1 || line > facts.length) return null;
    if (verdict !== "missed" && verdict !== "wrong" || typeof note !== "string" || !note.trim()) return null;
    if (typeof question !== "string" || !question.trim() || question.trim().length > cardLimits.frontLimit) return null;
    misses.push({ fact: line - 1, verdict, note: note.trim(), question: question.trim() });
  }
  return misses;
}

export function teachBackCard({ facts, units }: TeachBackSection, { fact, question }: TeachBackMiss): FoldStudyCard | null {
  return foldStudyCard("recall", units[fact].elementId, units[fact], question, facts[fact]);
}

export function recallCard({ unit, cue, hidden }: RecallQuestion): FoldStudyCard | null {
  const back = hidden.join("\n");
  if (!cue || !back) return null;
  return foldStudyCard("recall", unit.elementId, unit, cue, back);
}

interface DateFeedback { raw: string; parts: number }
interface Token { key: string; raw: string; payload?: boolean; date?: DateFeedback }
interface Span extends Token { start: number; end: number }
function tokens(text: string): Token[] {
  const payload = extractPayload(text, { includeSpelled: true });
  const spans: Span[] = payload.number.map(n => ({ key: `number:${n.direction}:${n.value}:${n.high ?? ""}:${n.unit}`, raw: n.raw, start: n.start, end: n.end, payload: true }));
  for (const group of ["negation", "condition", "restriction", "scope", "uncertainty", "attribution"] as const) {
    let offset = 0;
    for (const item of payload[group]) {
      if ("question" in item && item.question) continue;
      const raw = item.raw, escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu");
      re.lastIndex = offset;
      const match = re.exec(text);
      if (!match) continue;
      const start = match.index, end = offset = re.lastIndex;
      let kind = "canonical" in item ? item.canonical : "tier" in item ? item.tier : item.kind;
      const literal = normalize(raw);
      if (group === "negation" && kind === "negation") {
        kind = /^(?:do not|don't|no|not)$/.test(literal) ? "not"
          : /^(?:never|nunca|jamas)$/.test(literal) ? "never" : /^(?:without|sin)$/.test(literal) ? "without" : literal;
      }
      if (group === "condition" && /^(?:only|even) if$/.test(literal)) kind = literal;
      spans.push({ key: `${group}:${kind}`, raw, start, end, payload: true });
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const result: Span[] = [];
  const addWords = (value: string, start: number) => {
    for (const match of value.matchAll(words)) {
      const raw = match[0], key = normalize(raw);
      if (!fillers.has(key)) result.push({ key, raw, start: start + match.index, end: start + match.index + raw.length });
    }
  };
  let offset = 0;
  for (const span of spans) {
    if (span.start < offset) continue;
    addWords(text.slice(offset, span.start), offset);
    result.push(span);
    offset = span.end;
  }
  addWords(text.slice(offset), offset);
  // Preserve comparison tokens and order; only feedback reunites all omitted date components.
  for (const match of text.matchAll(/(?<![\p{L}\p{N}])(?:\d{4}([/.-])\d{1,2}\1\d{1,2}|\d{1,2}([/.-])\d{1,2}\2\d{4})(?![\p{L}\p{N}])/gu)) {
    const parts = result.filter(token => token.start >= match.index && token.end <= match.index + match[0].length);
    if (parts.length < 2) continue;
    const date = { raw: match[0], parts: parts.length };
    for (const part of parts) part.date = date;
  }
  return result;
}

function feedback(tokens: readonly Token[]): string[] {
  const counts = new Map<DateFeedback, number>();
  for (const { date } of tokens) if (date) counts.set(date, (counts.get(date) ?? 0) + 1);
  const shown = new Set<DateFeedback>();
  const result: string[] = [];
  for (const token of tokens) {
    if (!token.date || counts.get(token.date) !== token.date.parts) result.push(token.raw);
    else if (!shown.has(token.date)) { result.push(token.date.raw); shown.add(token.date); }
  }
  return result;
}

// Keep the order of protected tokens and their clauses, not just a bag of numbers or negators.
function compare(expected: Token[], actual: Token[]) {
  const counts = new Map<string, number>();
  for (const token of actual) counts.set(token.key, (counts.get(token.key) ?? 0) + 1);
  const missing = expected.filter(token => {
    const count = counts.get(token.key) ?? 0;
    if (count) counts.set(token.key, count - 1);
    return !count;
  });
  const extra = actual.filter(token => {
    const count = counts.get(token.key) ?? 0;
    if (count) counts.set(token.key, count - 1);
    return count && token.payload;
  });
  let cursor = 0;
  for (const token of actual) if (token.key === expected[cursor]?.key) cursor++;
  const hits = expected.length - missing.length;
  return { hits, missing, extra, ordered: cursor === expected.length, pass: cursor === expected.length && !extra.length };
}

export interface RecallGrade { grade: "miss" | "partial" | "pass"; missing: string[]; extra: string[] }
interface TeachBackFact {
  phrase: string;
  grade: RecallGrade["grade"];
  missing: readonly string[];
}

export interface TeachBackGrade { facts: TeachBackFact[]; extra: string[] }

function clauses(text: string) {
  const result: { phrase: string; parsed: Token[] }[] = [];
  for (const part of text.split(/[;\n]+/u)) {
    for (let rest = part.trim(); rest;) {
      const { head: phrase, rest: tail } = firstSentence(rest);
      const parsed = tokens(phrase);
      if (parsed.length) result.push({ phrase, parsed });
      rest = tail;
    }
  }
  return result;
}

export function gradeRecall(hidden: readonly string[], response: string, cue = ""): RecallGrade {
  return compareRecall(hidden, response, cue);
}

export function gradeTeachBack(reference: readonly string[], response: string): TeachBackGrade {
  const facts: TeachBackFact[] = [];
  const { extra } = compareRecall(reference, response, "", (phrase, grade, missing) => facts.push({ phrase, grade, missing }));
  return { facts, extra };
}

function compareRecall(hidden: readonly string[], response: string, cue: string,
  collect?: (phrase: string, grade: RecallGrade["grade"], missing: readonly string[]) => void): RecallGrade {
  const answer = clean(response);
  const actual = unsure.includes(terms(answer).join(" ")) ? [] : clauses(answer);
  const expected = hidden.flatMap(text => clauses(clean(text)));
  const context = cue ? new Set(tokens(clean(cue)).filter(token => !token.payload).map(token => token.key)) : null;
  const pairs = expected.flatMap(({ parsed }, i) => {
    const key = context ? parsed.filter(token => token.payload || !context.has(token.key)) : parsed;
    const allowed = key.length && key.length < parsed.length ? new Set(parsed.map(token => token.key)) : null;
    return actual.flatMap((given, j) => {
      let result = compare(parsed, given.parsed);
      if (!result.pass && allowed && given.parsed.length < parsed.length && given.parsed.every(token => allowed.has(token.key))) {
        const concise = compare(key, given.parsed);
        if (concise.pass) result = { ...concise, hits: parsed.length };
      }
      return result.hits ? [{ ...result, i, j, coverage: result.hits / parsed.length }] : [];
    });
  }).sort((a, b) => Number(b.pass) - Number(a.pass) || b.coverage - a.coverage || b.hits - a.hits || a.extra.length - b.extra.length);
  type Pair = typeof pairs[number];
  const matched = new Map<number, Pair>(), used = new Map<number, number>();
  const full = new Map<number, Pair[]>();
  function assign(pair: Pair) {
    matched.set(pair.i, pair);
    used.set(pair.j, pair.i);
  }
  for (const pair of pairs) {
    if (!pair.pass) break;
    const options = full.get(pair.i);
    if (options) options.push(pair); else full.set(pair.i, [pair]);
    if (!matched.has(pair.i) && !used.has(pair.j)) assign(pair);
  }
  // Reassign ambiguous full matches before using any answer for partial credit.
  function reassign(i: number, seen: Set<number>): boolean {
    for (const pair of full.get(i)!) {
      if (seen.has(pair.j)) continue;
      seen.add(pair.j);
      const owner = used.get(pair.j);
      if (owner !== undefined && !reassign(owner, seen)) continue;
      assign(pair);
      return true;
    }
    return false;
  }
  for (const i of full.keys()) if (!matched.has(i)) reassign(i, new Set());
  for (const pair of pairs) if (!matched.has(pair.i) && !used.has(pair.j)) assign(pair);
  const missing = new Set<string>(), extra = new Set<string>();
  for (const [i, { phrase, parsed }] of expected.entries()) {
    const match = matched.get(i);
    const lost = match ? match.missing : parsed;
    const payload = lost.filter(token => token.payload);
    const details = payload.length ? payload : lost;
    for (const detail of feedback(details)) missing.add(detail);
    if (match && !match.ordered && !lost.length) missing.add(phrase);
    if (collect) collect(phrase, match?.pass ? "pass" : match && match.coverage >= 0.5 ? "partial" : "miss",
      match ? [...new Set(feedback(details))] : []);
    for (const detail of feedback(match?.extra ?? [])) extra.add(detail);
  }
  if (used.size < actual.length) {
    const disclosed = new Set([...tokens(clean(cue)), ...expected.flatMap(item => item.parsed)].map(token => token.key));
    actual.forEach(({ parsed: sentence }, j) => {
      if (!used.has(j)) for (const detail of feedback(sentence.filter(token => token.payload && !disclosed.has(token.key)))) extra.add(detail);
    });
  }
  const grade = !matched.size ? "miss" : missing.size || extra.size ? "partial" : "pass";
  return { grade, missing: [...missing], extra: [...extra] };
}
