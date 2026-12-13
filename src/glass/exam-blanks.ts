// Exam blanks: Exam mode hides the facts a sentence turns on (a definition, a key term, a number, a list
// item), not whole blocks. Pure and deterministic: the same page always hides the same spans.

export interface ExamSpan { start: number; end: number; mark?: boolean }

/** One readable unit of the page: a paragraph, a quote or a single list item, as rendered text. */
export interface ExamUnit {
  key: string;
  text: string;
  /** Bold and highlighted spans, as offsets into `text`. */
  emphasis: readonly ExamSpan[];
  /** List items: this item's place among its siblings, and the line the list hangs from. */
  list?: { index: number; items: readonly string[]; lead?: string };
}

export type ExamBlankKind = "definition" | "term" | "number" | "list";

export interface ExamBlank {
  id: string;
  key: string;
  start: number;
  end: number;
  kind: ExamBlankKind;
  answer: string;
  cue: string;
}

export const examBlankDefaults = { limit: 60, perUnit: 3, minSentence: 12, maxAnswer: 90, blank: "_____" } as const;

const UNIT = String.raw`%|°C|°F|mg\/kg\/h|mg\/kg\/min|mcg\/kg\/min|µg\/kg\/min|mg\/kg|mcg\/kg|µg\/kg|mL\/kg\/h|mL\/kg|ml\/kg|mg\/dL|mmol\/L|mEq\/L|g\/dL|mmHg|cmH2O|L\/min|lpm|bpm|rpm|mg|mcg|µg|mL|ml|mmol|mEq|kg|g|UI|IU|U|L|min|h|s|días|dias|days|day|años|years|year|semanas|weeks|meses|months|horas|hours|cm|mm|m`;
const NUMBER = new RegExp(String.raw`(?<![\p{L}\p{N}.,])([<>≤≥~±]\s*)?\d+(?:[.,]\d+)?(\s*(?:[-–—]|to|a|y|and)\s*\d+(?:[.,]\d+)?)?(\s*(?:${UNIT}))?(?![\p{L}\p{N}])`, "gu");
const DEFINITION = /^(\s*)([^:—–\n]{2,60}?)\s*(?::|\s[—–-])\s+(\S.*)$/su;
const LABEL_WORDS = new Set(["note", "nota", "tip", "truco", "ojo", "important", "importante", "warning", "atención", "atencion", "aviso", "caution", "q", "a", "p", "r", "ej", "eg", "e.g", "ex", "example", "ejemplo"]);

const trimSpan = (text: string, start: number, end: number) => {
  while (start < end && /\s/u.test(text[start])) start++;
  while (end > start && /[\s.,;:]/u.test(text[end - 1])) end--;
  return { start, end };
};
const words = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
const isLabel = (text: string) => LABEL_WORDS.has(text.trim().replace(/[.:]+$/u, "").toLowerCase());

/** Sentences as [start, end) ranges; a list item or a short unit is one sentence. */
function sentences(text: string): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  const stop = /[.!?;](?=\s+[\p{Lu}\p{N}¿¡(])/gu;
  for (let match = stop.exec(text); match; match = stop.exec(text)) {
    out.push([start, match.index + 1]);
    start = match.index + 1;
  }
  out.push([start, text.length]);
  return out.filter(([from, to]) => text.slice(from, to).trim().length > 0);
}

/** The first number with a unit, a comparator or a range inside [from, to); a bare number needs two digits. */
function numberIn(text: string, from: number, to: number) {
  NUMBER.lastIndex = from;
  for (let match = NUMBER.exec(text); match && match.index < to; match = NUMBER.exec(text)) {
    if (match.index + match[0].length > to) break;
    const digits = match[0].replace(/\D/gu, "").length;
    if (match[1] || match[2] || match[3] || digits >= 2) return { start: match.index, end: match.index + match[0].length };
  }
  return undefined;
}

type Pick = { start: number; end: number; kind: ExamBlankKind };

function pickInSentence(unit: ExamUnit, from: number, to: number, first: boolean): Pick | undefined {
  const { text } = unit;
  if (first) {
    const definition = DEFINITION.exec(text.slice(from, to));
    if (definition && words(definition[2]) <= 6 && !isLabel(definition[2]) && /\p{L}/u.test(definition[2])) {
      const termStart = from + definition[1].length, termEnd = termStart + definition[2].length;
      const bodyStart = to - definition[3].length;
      const number = numberIn(text, bodyStart, to);
      if (number) return { ...number, kind: "number" };
      const body = trimSpan(text, bodyStart, to);
      if (body.end - body.start <= examBlankDefaults.maxAnswer && words(text.slice(body.start, body.end)) >= 2) return { ...body, kind: "definition" };
      return { ...trimSpan(text, termStart, termEnd), kind: "term" };
    }
  }
  const emphasis = [...unit.emphasis].filter(span => span.start >= from && span.end <= to)
    .sort((left, right) => Number(!!right.mark) - Number(!!left.mark) || left.start - right.start);
  for (const span of emphasis) {
    const trimmed = trimSpan(text, span.start, span.end), said = text.slice(span.start, span.end).trim();
    if (said.endsWith(":") || isLabel(said)) continue;
    const length = trimmed.end - trimmed.start;
    if (length >= 2 && length <= examBlankDefaults.maxAnswer) return { ...trimmed, kind: "term" };
  }
  const number = numberIn(text, from, to);
  if (number) return { ...number, kind: "number" };
  return undefined;
}

function cueOf(unit: ExamUnit, pick: Pick, sentence: [number, number], blank: string) {
  const { text } = unit;
  if (pick.kind === "list" && unit.list) {
    const items = unit.list.items.map((item, index) => index === unit.list!.index ? blank : item.trim());
    const lead = unit.list.lead?.trim().replace(/[:.]$/u, "");
    return `${lead ? `${lead}: ` : ""}${items.join("; ")}`;
  }
  return `${text.slice(sentence[0], pick.start)}${blank}${text.slice(pick.end, sentence[1])}`.replace(/\s+/gu, " ").trim();
}

/** Pick what Exam mode hides on a page, in page order. Same units in, same blanks out. */
export function examBlanks(units: readonly ExamUnit[], options: { limit?: number; blank?: string } = {}): ExamBlank[] {
  const limit = options.limit ?? examBlankDefaults.limit, blank = options.blank ?? examBlankDefaults.blank;
  const out: ExamBlank[] = [];
  for (const unit of units) {
    if (out.length >= limit) break;
    const picked: ExamBlank[] = [];
    for (const [order, sentence] of sentences(unit.text).entries()) {
      if (picked.length >= examBlankDefaults.perUnit || out.length + picked.length >= limit) break;
      const short = unit.text.slice(...sentence).trim().length < examBlankDefaults.minSentence;
      let pick = short && !unit.list ? undefined : pickInSentence(unit, sentence[0], sentence[1], order === 0);
      // A plain list item with nothing to aim at: every second item is the blank, its siblings the clue.
      if (!pick && unit.list && order === 0 && unit.list.items.length >= 2 && unit.list.index % 2 === 1) {
        const whole = trimSpan(unit.text, 0, unit.text.length);
        if (whole.end - whole.start >= 2 && whole.end - whole.start <= examBlankDefaults.maxAnswer) pick = { ...whole, kind: "list" };
      }
      if (!pick) continue;
      const rest = `${unit.text.slice(sentence[0], pick.start)}${unit.text.slice(pick.end, sentence[1])}`.trim();
      if (pick.kind !== "list" && rest.replace(/[\p{P}\s]/gu, "").length < 6) continue;
      picked.push({ id: `blank:${unit.key}:${pick.start}`, key: unit.key, start: pick.start, end: pick.end, kind: pick.kind,
        answer: unit.text.slice(pick.start, pick.end).trim(), cue: cueOf(unit, pick, sentence, blank) });
    }
    out.push(...picked);
  }
  return out;
}
