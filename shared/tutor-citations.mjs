// Tutor citations: lexical only (the vault's FTS5 index, bm25). No embeddings, nothing stored, nothing sent out.
import { createMarkdown } from "./markdown.mjs";
import { markdownBlocks } from "./markdown-blocks.mjs";

// Question words carry no topic; English and Spanish, the languages notes are written in.
const stop = new Set(("a an and are as at be but by can could do does for from had has have how i if in into is it its me my no not of on or " +
  "should so than that the their then there these they this to was we were what when where which who why will with would you your " +
  "al algo como con cual cuales cuando de del el ella en entre es esa ese eso esta este esto hay la las le lo los mas me mi muy no " +
  "o para pero por porque que se si sin son su sus tan te un una uno unos y ya").split(" "));
const skipped = new Set(["frontmatter", "heading_open", "hr"]);
const blockLimit = 8000;
let parser;

/** FTS5 MATCH for a question: any meaningful term, longer terms as prefixes. Empty when nothing is searchable. */
export function citationMatch(text) {
  const words = String(text ?? "").slice(0, 4000).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...new Set(words.filter(word => word.length > 1 && !stop.has(word)))].slice(0, 24);
  return terms.map(term => term.length > 3 ? `"${term}"*` : `"${term}"`).join(" OR ");
}

/** Citable top-level blocks of a note: exact LF source, first line and heading path. */
export function citationBlocks(markdown) {
  parser ??= createMarkdown();
  const env = {}, blocks = markdownBlocks(parser, markdown.replace(/\r\n?/g, "\n"), env), trail = [], out = [];
  let cursor = 0;
  for (const { fromLine: line, source: text, kind } of blocks) {
    while (env.headings?.[cursor]?.line <= line) {
      const next = env.headings[cursor++];
      while (trail.at(-1)?.level >= next.level) trail.pop();
      trail.push(next);
    }
    if (skipped.has(kind) || !text.trim() || text.length > blockLimit) continue;
    out.push({ line, headings: trail.map(heading => heading.text), text });
  }
  return out;
}

/** Where a cited block sits now: the exact block nearest its cited line, or null when the note changed. */
export function citationRange(content, { line, text }) {
  const source = content.replace(/\r\n?/g, "\n");
  let best = null;
  for (let at = source.indexOf(text); at !== -1 && text; at = source.indexOf(text, at + 1)) {
    if (at > 0 && source[at - 1] !== "\n") continue;
    const found = 1 + (source.slice(0, at).match(/\n/g)?.length ?? 0);
    if (!best || Math.abs(found - line) < Math.abs(best.line - line)) best = { from: at, to: at + text.length, line: found };
  }
  return best;
}

/** A source preview in the Tutor list: whole words up to `limit` characters, and "…" when the block goes on. */
export function citationPreview(text, limit = 160) {
  const flat = String(text ?? "").replace(/\s+/gu, " ").trim();
  if (flat.length <= limit) return flat;
  let cut = flat.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  cut = space > limit / 2 ? cut.slice(0, space) : cut.replace(/[\uD800-\uDBFF]$/u, "");
  return `${cut.replace(/[\s.,;:·—–-]+$/u, "")}…`;
}
