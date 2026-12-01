import limits from "./srs-card-limits.json" with { type: "json" };

const size = 2400, context = 64;
const blank = /\s*/uy;
const afterSpace = (text, at) => {
  blank.lastIndex = at;
  return blank.exec(text) ? blank.lastIndex : at;
};

const frontmatter = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u;
const heading = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/gmu, prose = /^(?![ \t]{0,3}#{1,6}(?:[ \t]|$))[ \t]*\S/mu;

// A passage is one section: it starts past the frontmatter and stops at the next heading once it has text of its own.
function sectionEnd(window) {
  heading.lastIndex = 0;
  for (let match; (match = heading.exec(window));) if (match.index > 0 && prose.test(window.slice(0, match.index))) return match.index;
  return -1;
}

export function readingPassage(text, at) {
  const front = frontmatter.exec(text)?.[0].length ?? 0;
  const from = afterSpace(text, Math.max(at, front));
  if (from >= text.length) return null;
  let to = Math.min(text.length, from + size);
  const section = sectionEnd(text.slice(from, to));
  if (section > 0) to = from + section;
  else if (to < text.length) {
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

const inline = [
  // Wikilink: the alias, else the target without its heading.
  [/!?\[\[([^\]|#\n]*)(#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/gu, match => {
    const at = match.index, end = at + match[0].length;
    if (match[3] !== undefined) return [[at, end - 2 - match[3].length], [end - 2, end]];
    const open = match[0].startsWith("!") ? 3 : 2;
    return [[at, at + open], [at + open + match[1].length, end]];
  }],
  [/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, match => {
    const at = match.index, open = match[0].startsWith("!") ? 2 : 1;
    return [[at, at + open], [at + open + match[1].length, at + match[0].length]];
  }],
  [/\[\^[^\]\n]+\]|<!--[\s\S]*?-->|<\/?[A-Za-z][^>\n]*>|\*\*|__|~~|==|`+/gu, match => [[match.index, match.index + match[0].length]]],
  [/(?<![\p{L}\p{N}*\\])([*_])(?![\s*_])[^\n]*?(?<![\s*_\\])\1(?![\p{L}\p{N}*])/gu, match => [[match.index, match.index + 1], [match.index + match[0].length - 1, match.index + match[0].length]]],
];

/** The passage as it reads: no heading, quote, callout, list or table marks, no inline markup; `map[i]` is the raw offset of `text[i]`. */
export function readingView(raw) {
  const keep = new Uint8Array(raw.length).fill(1), code = new Uint8Array(raw.length), swap = new Map();
  const cut = (from, to) => keep.fill(0, from, to);
  let fence = false;
  for (let start = 0; start < raw.length;) {
    const end = raw.indexOf("\n", start), stop = end === -1 ? raw.length : end, next = end === -1 ? raw.length : end + 1;
    const line = raw.slice(start, stop);
    if (/^[ \t]*(?:```|~~~)/u.test(line)) { fence = !fence; cut(start, next); }
    else if (fence) code.fill(1, start, next);
    else if (/^[ \t]*(?:[-*_][ \t]*){3,}$/u.test(line) || /^[ \t]*\|?(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*(?::?-+:?[ \t]*)?$/u.test(line)) cut(start, next);
    else {
      let at = start, m;
      if ((m = /^(?:[ \t]*>[ \t]?)+/u.exec(line))) { cut(at, at + m[0].length); at += m[0].length; }
      const rest = raw.slice(at, stop);
      if ((m = /^\[![\w-]+\][-+]?[ \t]*/u.exec(rest))) cut(at, at + m[0].length);
      else if ((m = /^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/u.exec(rest))) {
        cut(at, at + m[0].length);
        const tail = /[ \t]+#+[ \t]*$/u.exec(rest);
        if (tail && tail.index >= m[0].length) cut(at + tail.index, stop);
      }
      else if ((m = /^([ \t]*)([-*+])[ \t]+(\[[ xX]\][ \t]+)?/u.exec(rest))) {
        swap.set(at + m[1].length, "•");
        if (m[3]) cut(at + m[0].length - m[3].length, at + m[0].length);
      }
      if (/^[ \t]*\|.*\|[ \t]*$/u.test(rest)) {
        const first = rest.indexOf("|"), last = rest.lastIndexOf("|");
        cut(at + first, at + first + 1); cut(at + last, at + last + 1);
        for (let i = first + 1; i < last; i++) if (rest[i] === "|" && rest[i - 1] !== "\\") swap.set(at + i, "·");
      }
    }
    start = next;
  }
  for (const [pattern, parts] of inline) {
    for (const match of raw.matchAll(pattern)) {
      if (code[match.index] || !keep[match.index]) continue;
      for (const [from, to] of parts(match)) cut(from, to);
    }
  }
  let text = "";
  const map = [];
  for (let i = 0; i < raw.length; i++) if (keep[i]) { text += swap.get(i) ?? raw[i]; map.push(i); }
  map.push(raw.length);
  return { text, map };
}

/** The raw range under a range of the reading view, with the markup that wraps its ends on the same line. */
export function readingRaw(view, raw, from, to) {
  if (to <= from) return { from: view.map[from], to: view.map[from] };
  let start = view.map[from], end = view.map[to - 1] + 1;
  const before = from > 0 ? view.map[from - 1] + 1 : 0, after = view.map[to];
  while (start > before && raw[start - 1] !== "\n") start--;
  while (end < after && raw[end] !== "\n") end++;
  return { from: start, to: end };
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
