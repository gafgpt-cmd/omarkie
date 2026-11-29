import { properties } from "./frontmatter.mjs";
import { markdownElements } from "./element-model.mjs";

export const conceptKey = value => String(value).normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");

export function conceptDefinitions(text, path) {
  if (!/\bconcept\b/iu.test(text) && !/^\*\*[^*\n]+\*\*\s*:/mu.test(text)) return [];
  let metadata = {};
  try { if (/^(?:\uFEFF)?---[ \t]*[\r\n]/u.test(text)) metadata = properties(text); } catch { return []; }
  const note = typeof metadata.type === "string" && metadata.type.toLowerCase() === "concept";
  if (!note && !/^\*\*[^*\n]+\*\*\s*:/mu.test(text)) return [];
  const elements = markdownElements(text, { landmarks: false });
  const definitions = [];
  const add = (term, element, definition) => {
    if (typeof term !== "string" || !term.trim() || term.length > 120 || !definition.trim()) return;
    const key = conceptKey(term);
    if (definitions.some(row => row.key === key && row.element === element.id)) return;
    definitions.push({ key, term: term.trim(), path, element: element.id, line: element.line, definition: definition.trim().slice(0, 8000) });
  };
  if (note) {
    const element = elements.find(item => item.kind === "paragraph");
    if (element) {
      const heading = elements.find(item => item.kind === "heading")?.markdown.split(/\r\n|\r|\n/u)[0].replace(/^#{1,6}\s+|\s+#+$/gu, "");
      add(metadata.term ?? metadata.title ?? heading ?? path.split("/").at(-1).replace(/\.(?:md|markdown|mdown)$/iu, ""), element, element.markdown);
      for (const alias of Array.isArray(metadata.aliases) ? metadata.aliases : []) add(alias, element, element.markdown);
    }
  }
  for (const element of elements) {
    if (element.kind !== "paragraph") continue;
    const match = /^\*\*([^*\n]+)\*\*\s*:\s*([\s\S]+)$/u.exec(element.markdown);
    if (match) add(match[1], element, match[2]);
  }
  return definitions;
}

export const unspacedTerm = term => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term);

export function conceptMatcher(terms) {
  const alternatives = [...new Set(terms.filter(term => typeof term === "string" && term.trim() && term.length <= 120))]
    .sort((a, b) => b.length - a.length).map(term => {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      return unspacedTerm(term) ? escaped : `(?<![\\p{L}\\p{N}\\p{M}_])${escaped}(?![\\p{L}\\p{N}\\p{M}_])`;
    });
  const pattern = alternatives.length ? new RegExp(alternatives.join("|"), "giu") : null;
  return (text, at) => {
    if (!pattern) return null;
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index > at) break;
      if (at === undefined || at >= match.index && at <= match.index + match[0].length) return match[0];
    }
    return null;
  };
}

export function conceptMentions(text, terms) {
  const match = conceptMatcher(terms), lines = new Map();
  for (const element of markdownElements(text, { landmarks: false })) {
    if (!["paragraph", "heading", "list-item", "table-cell", "quote", "callout"].includes(element.kind)) continue;
    element.markdown.split(/\r\n|\r|\n/u).forEach((line, index) => {
      if (match(line)) lines.set(element.line + index, { line: element.line + index, text: line.trim().slice(0, 300) });
    });
  }
  return [...lines.values()].sort((a, b) => a.line - b.line);
}
