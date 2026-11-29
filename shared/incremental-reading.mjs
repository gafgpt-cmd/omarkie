import limits from "./srs-card-limits.json" with { type: "json" };

const size = 2400, context = 64;
const blank = /\s*/uy;
const afterSpace = (text, at) => {
  blank.lastIndex = at;
  return blank.exec(text) ? blank.lastIndex : at;
};

export function readingPassage(text, at) {
  const from = afterSpace(text, at);
  if (from >= text.length) return null;
  let to = Math.min(text.length, from + size);
  if (to < text.length) {
    const window = text.slice(from, to);
    let paragraph = 0;
    const breaks = /\n[\t ]*\n/gu;
    for (let match; (match = breaks.exec(window));) paragraph = match.index;
    const word = window.search(/\s\S*$/u);
    if (paragraph >= size / 2 && paragraph > (word > 0 ? word - 400 : 0)) to = from + paragraph;
    else if (word >= size / 2) to = from + word;
    else if (/[\uD800-\uDBFF]/u.test(text[to - 1]) && /[\uDC00-\uDFFF]/u.test(text[to])) to--;
  }
  return { from, text: text.slice(from, to).trimEnd(), next: afterSpace(text, to) };
}

export function readingBookmark(text, offset) {
  return { offset, before: text.slice(Math.max(0, offset - context), offset), after: text.slice(offset, offset + context) };
}

export function readingSourcePosition(text, exact, at) {
  if (!exact) return null;
  if (at >= 0 && text.startsWith(exact, at)) return at;
  const first = text.indexOf(exact);
  return first !== -1 && text.indexOf(exact, first + 1) === -1 ? first : null;
}

export function readingResume(text, bookmark) {
  if (!bookmark) return 0;
  const { before, after, offset } = bookmark;
  const at = readingSourcePosition(text, before + after, offset - before.length);
  return at === null ? null : at + before.length;
}

export function localReadingDay(at = Date.now()) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-");
}

export function validReadingProgress(value) {
  const mark = value?.bookmark;
  return mark && Number.isSafeInteger(mark.offset) && mark.offset >= 0
    && typeof mark.before === "string" && mark.before.length <= context && mark.before.length <= mark.offset
    && typeof mark.after === "string" && mark.after.length <= context && !!(mark.before || mark.after)
    && typeof value.day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.day);
}

export function readingSelection(text, start, end) {
  const raw = text.slice(start, end), selected = raw.trim();
  if (!selected) return null;
  const from = start + raw.length - raw.trimStart().length;
  return { from, to: from + selected.length, text: selected };
}

export function readingSpans(text, locale, granularity) {
  const spans = [];
  for (const part of new Intl.Segmenter(locale, { granularity }).segment(text)) {
    if (granularity === "word" && !part.isWordLike) continue;
    const value = part.segment.trim();
    if (value) {
      const from = part.index + part.segment.length - part.segment.trimStart().length;
      spans.push({ from, to: from + value.length });
    }
  }
  return spans;
}

export function readingSpanStep(spans, start, end, backward, step, extend) {
  const limit = spans.length - 1;
  if (limit < 0) return null;
  const at = spans.findIndex(span => span.to > start);
  const first = at === -1 ? limit : at;
  let last = first;
  while (last < limit && spans[last + 1].from < end) last++;
  const active = backward ? first : last, anchor = backward ? last : first;
  const next = step === "first" ? 0 : step === "last" ? limit
    : Math.max(0, Math.min(limit, active + (start === end ? 0 : step)));
  const fixed = extend ? anchor : next;
  return { from: spans[Math.min(fixed, next)].from, to: spans[Math.max(fixed, next)].to, backward: next < fixed };
}

export function readingCloze(text, start, end) {
  const selected = readingSelection(text, start, end);
  if (!selected || selected.text.length > limits.backLimit) return null;
  const before = text.slice(0, selected.from), after = text.slice(selected.to);
  if (!(before.trim() || after.trim())) return null;
  const front = `${before}[…]${after}`;
  return front.length <= limits.frontLimit ? { front, back: selected.text } : null;
}

export function readingClipId(source) {
  return /^reading:(reading-[a-f0-9]{32})$/u.exec(source)?.[1];
}
