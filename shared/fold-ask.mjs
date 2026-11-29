// OM-125 "Pregunta al pliegue": why a folded line is there and what the fold dropped, from the fold rules alone.
// Every quote is an exact span of the note: markdown.slice(start, end) === quote. A model answer is grounded the
// same way: its quotes must be found in the note, its prose passes the OM-109 format and number checks.

import { checkLine, extractPayload, PAYLOAD_CLASSES } from "./fold-check.mjs";
import { commonPairs } from "./fold-morph.mjs";
import { firstSentence, words } from "./fold-text.mjs";
import { isHiddenUnit } from "./fold-units.mjs";

export const ASK_REASONS = Object.freeze(["full", "whole", "heading", "raw", "code", "table", "brief", "list", "key", "list-top", "section", "document", "guard", "hidden"]);
const LIST_LIMIT = 12;
const LOST_TEXT = 16_000;
const LOST_TOKENS = 6;
const QUOTE_LIMIT = 12;
const REPLY_TEXT = 1200;

// Markup-only tokens (list bullets, quote and heading marks, table pipes) belong to no sentence.
const MARKUP = /^(?:[-+]|[>#*_~|:]+)$/u;
const keyOf = token => MARKUP.test(token) ? "" : token.replace(/^[*_~>]+/u, "").replace(/[*_~]+$/u, "").normalize("NFC");

function tokens(text) {
  const out = [];
  for (const match of text.matchAll(/\S+/gu)) out.push({ start: match.index, end: match.index + match[0].length, key: keyOf(match[0]) });
  return out.filter(token => token.key);
}

// Source tokens the shown text kept, by longest common subsequence; the fold only ever drops whole words.
function kept(markdown, shown) {
  const source = tokens(markdown), target = tokens(shown).filter(token => token.key !== "…");
  const flags = new Uint8Array(source.length);
  for (const [i] of commonPairs(source.map(token => token.key), target.map(token => token.key))) flags[i] = 1;
  return { source, flags };
}

// Maximal runs of source tokens with the same flag, as [start, end] offsets into markdown.
function runs(source, flags, want) {
  const out = [];
  for (let i = 0; i < source.length; i++) {
    if (flags[i] !== want) continue;
    let j = i;
    while (j + 1 < source.length && flags[j + 1] === want) j++;
    out.push([source[i].start, source[j].end]);
    i = j;
  }
  return out;
}

// Sentences of markdown[start, end), split by the fold's own sentence rule, each an exact span.
function sentenceSpans(markdown, start, end) {
  const out = [];
  let at = start;
  while (at < end) {
    while (at < end && /\s/u.test(markdown[at])) at++;
    if (at >= end) break;
    const rest = markdown.slice(at, end);
    let { head } = firstSentence(rest);
    if (!rest.startsWith(head) && head.endsWith("**")) head = head.slice(0, -2);
    const length = head && rest.startsWith(head) ? head.length : rest.trimEnd().length;
    out.push([at, at + length]);
    at += length;
  }
  return out;
}

function lineSpans(markdown, start, end) {
  const out = [];
  for (const match of markdown.slice(start, end).matchAll(/[^\n]*\S[^\n]*/gu)) {
    const from = start + match.index + match[0].search(/\S/u);
    out.push([from, start + match.index + match[0].trimEnd().length]);
  }
  return out;
}

const lineAt = (unit, offset) => {
  let line = unit.line;
  for (let i = unit.markdown.indexOf("\n"); i >= 0 && i < offset; i = unit.markdown.indexOf("\n", i + 1)) line++;
  return line;
};
const span = (unit, [start, end]) => ({ quote: unit.markdown.slice(start, end), start: unit.from + start, end: unit.from + end, line: lineAt(unit, start) });

// A hidden unit's opening words: its first sentence, or its first line when it is not a paragraph.
function opening(unit) {
  const first = tokens(unit.markdown)[0];
  if (!first) return null;
  const [from, to] = unit.kind === "paragraph" ? sentenceSpans(unit.markdown, first.start, unit.markdown.length)[0]
    : lineSpans(unit.markdown, first.start, unit.markdown.length)[0];
  return { ...span(unit, [from, to]), more: unit.markdown.slice(to).trim().length > 0 };
}

function reasonOf(ladder, index, stop, nothingLost) {
  const { unit, stops, violations } = ladder.byUnit[index];
  if (stop === "full") return { reason: "full" };
  const guard = violations.find(entry => entry.stop === stop);
  if (guard) return { reason: "guard", previous: guard.previous };
  if (!stops[stop]) return { reason: "hidden" };
  if (unit.kind === "heading") return { reason: "heading" };
  if (unit.raw !== null) return { reason: nothingLost ? "raw" : unit.raw === "code" ? "code" : unit.raw === "table" ? "table" : "raw" };
  if (nothingLost) return { reason: "whole" };
  const list = unit.kind === "list";
  if (stop === "topic") return { reason: "document" };
  if (stop === "takeaway" && ladder.units.some(item => item.kind === "heading")) return { reason: "section" };
  if (stop === "brief") return { reason: list ? "list" : "brief" };
  return { reason: list ? "list-top" : "key" };
}

/** The OM-109 payload the dropped text carries that the shown text lacks. Cold, the checker's regexes cost ~100 ms, so the renderer runs this in a worker. */
export function lostPayload(shown, dropped) {
  if (!dropped) return [];
  const have = extractPayload(shown), lose = extractPayload(dropped), out = [];
  for (const cls of PAYLOAD_CLASSES) {
    const known = new Set(have[cls].map(token => token.raw.toLowerCase())), found = [];
    for (const token of lose[cls]) {
      const raw = token.raw.trim(), key = raw.toLowerCase();
      if (!raw || known.has(key)) continue;
      known.add(key);
      found.push(raw);
      if (found.length === LOST_TOKENS) break;
    }
    if (found.length) out.push({ class: cls, tokens: found });
  }
  return out;
}

/**
 * The deterministic answer for one unit at one stop: the rule that put the line there, the source words it kept,
 * the sentences it dropped, and the hidden units it stands for. `lostText` is what lostPayload checks.
 */
export function foldLineAnswer(ladder, index, stop) {
  const item = ladder.byUnit[index];
  if (!item) throw new RangeError("No such fold unit.");
  const { unit } = item, shown = item.stops[stop] ?? "";
  const { source, flags } = kept(unit.markdown, shown);
  const keptSpans = runs(source, flags, 1).map(range => span(unit, range));
  const split = unit.raw === "code" ? (_, start, end) => [[start, end]] : unit.raw !== null ? lineSpans : sentenceSpans;
  const droppedAll = runs(source, flags, 0).flatMap(([start, end]) => split(unit.markdown, start, end));
  const absorbedAll = [];
  if (stop !== "full" && shown) {
    const entries = ladder.stops[stop].entries;
    for (let j = index + 1; j < entries.length && !entries[j].visible; j++) {
      const hidden = ladder.units[j];
      if (!isHiddenUnit(hidden) && hidden.markdown.trim()) absorbedAll.push(hidden);
    }
  }
  const absorbed = absorbedAll.slice(0, LIST_LIMIT).map(hidden => ({ elementId: hidden.elementId, kind: hidden.kind, line: hidden.line, endLine: hidden.endLine,
    words: words(hidden.markdown), ...opening(hidden) }));
  let lostText = droppedAll.map(([start, end]) => unit.markdown.slice(start, end)).join("\n");
  for (const hidden of absorbedAll) { if (lostText.length >= LOST_TEXT) break; lostText += `\n${hidden.markdown}`; }
  return {
    elementId: unit.elementId, kind: unit.kind, line: unit.line, endLine: unit.endLine, hash: unit.hash, stop,
    ...reasonOf(ladder, index, stop, !droppedAll.length && !absorbedAll.length),
    kept: keptSpans,
    dropped: droppedAll.slice(0, LIST_LIMIT).map(range => span(unit, range)), droppedMore: Math.max(0, droppedAll.length - LIST_LIMIT),
    absorbed, absorbedMore: Math.max(0, absorbedAll.length - LIST_LIMIT),
    lostText: lostText.slice(0, LOST_TEXT),
    words: { shown: item.words[stop] ?? 0, full: item.words.full },
  };
}

/** The units a model answer may quote: the asked unit and the hidden units it stands for. */
export function answerSources(ladder, answer) {
  const ids = new Set([answer.elementId, ...answer.absorbed.map(entry => entry.elementId)]);
  return ladder.units.filter(unit => ids.has(unit.elementId));
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

// A model quote found in a source unit, whitespace-tolerant (models rejoin soft-wrapped lines); the span returned
// is the note's own text at its own offsets.
function locate(quote, sources) {
  const words = quote.normalize("NFC").split(/\s+/u).filter(Boolean);
  if (!words.length) return null;
  const pattern = new RegExp(words.map(escape).join("\\s+"), "u");
  for (const unit of sources) {
    const text = unit.markdown.normalize("NFC");
    if (text !== unit.markdown) continue;
    const match = pattern.exec(text);
    if (match) return { elementId: unit.elementId, ...span(unit, [match.index, match.index + match[0].length]) };
  }
  return null;
}

/**
 * A model's `{why, dropped, quotes}` made safe to show: quotes kept only where they are exact note spans, prose
 * sanitized (no links, HTML, fences) and every number it adds checked against the source (OM-109 gaps it).
 */
export function groundAskReply(reply, sources) {
  const fail = message => Object.assign(new Error(message), { code: "FOLD_ASK_UNQUOTED" });
  const quotes = [], seen = new Set();
  let rejected = 0;
  for (const value of Array.isArray(reply?.quotes) ? reply.quotes.slice(0, QUOTE_LIMIT) : []) {
    const found = typeof value === "string" && value.trim() && value.length <= 4000 ? locate(value, sources) : null;
    if (!found) { rejected++; continue; }
    const key = `${found.start}:${found.end}`;
    if (!seen.has(key)) { seen.add(key); quotes.push(found); }
  }
  if (!quotes.length) throw fail("The model did not quote the note.");
  const evidence = sources.map(unit => unit.markdown);
  const prose = value => typeof value === "string" && value.trim() ? checkLine(value.slice(0, REPLY_TEXT), evidence).text.trim() : "";
  const why = prose(reply.why), dropped = prose(reply.dropped);
  if (!why && !dropped) throw fail("The model answer is empty.");
  return { why, dropped, quotes, rejected };
}
