import { createMarkdown } from "./markdown.mjs";
import { viewKeys } from "./fold-personal.mjs";
import { OPENING } from "./fold-topic.mjs";

let parser;

/** Same heading text, source lines and repeated-heading keys as the reader. */
export function studySections(markdown) {
  parser ??= createMarkdown();
  const env = {};
  const tokens = parser.parse(markdown, env), headings = env.headings;
  const keys = viewKeys(headings, 1, Infinity);
  const sections = headings.map(({ text, line }, index) => ({ key: keys[index + (keys[0] === OPENING ? 1 : 0)], text, line }));
  const before = headings[0]?.line ?? Infinity;
  const opening = tokens.find(token => token.map && token.map[0] + 1 < before && token.type !== "frontmatter" && token.type !== "footnote_definition");
  if (opening) sections.unshift({ key: OPENING, text: null, line: opening.map[0] + 1 });
  return sections;
}

export function studyMemory(vault, note) {
  return JSON.stringify([vault, note]);
}
