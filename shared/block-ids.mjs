// Block ids (`text ^id`), the `#^id` part of a link or an embed: which block of a note carries the id, and its text.
import { createMarkdown } from "./markdown.mjs";
import { sourceLines } from "./source-lines.mjs";

const md = createMarkdown();
const marker = /(?:^|\s)\^([\p{L}\p{N}_-]+)\s*$/u;
const key = id => id.normalize("NFC").toLowerCase();
export const blockFragment = fragment => /^\s*\^/.test(fragment ?? "");

// Every id in the note with the block it names, in order. Only the block rules run: they are what tells a paragraph from
// a fence, a formula or front matter, where `^id` is plain text.
export function blockIds(source) {
  if (!source.includes("^")) return [];
  const lines = sourceLines(source).lines, tokens = [], found = [];
  md.block.parse(lines.join("\n"), md, {}, tokens);
  const root = { type: "root", quotes: 0, last: null }, open = [root];
  const add = (id, block, line) => found.push({ id: key(id), block, line });
  tokens.forEach(token => {
    const parent = open.at(-1);
    if (token.nesting < 0) { open.pop(); return; }
    if (token.type === "inline") {
      const holder = open.at(-2), match = /^(?:paragraph|heading)$/.test(parent.type) && marker.exec(token.content);
      if (match) {
        // An id alone in its paragraph names the block above it.
        const alone = !token.content.slice(0, match.index).trim(), block = alone ? parent.before : parent;
        let line = token.map[1] - 1;
        while (line > token.map[0] && !lines[line].includes(`^${match[1]}`)) line -= 1;
        // A list item is its first paragraph and all that hangs from it.
        add(match[1], block && holder.type === "list_item" && holder.first === block ? holder : block, line);
      }
      return;
    }
    const block = { type: token.type.replace(/_open$/, ""), map: token.map, quotes: parent.quotes + (token.type === "blockquote_open"), outer: parent.quotes, before: parent.last, last: null, first: null };
    if (token.type !== "frontmatter") { parent.first ??= block; parent.last = block; }
    if (token.nesting > 0) open.push(block);
    // Right under a table, an id alone on its line reads as one more row.
    if (token.type === "table_open") {
      const end = token.map[1] - 1, match = end > token.map[0] + 1 && /^[>\s]*\^([\p{L}\p{N}_-]+)\s*$/u.exec(lines[end]);
      if (match) add(match[1], block, end);
    }
  });
  return found.map(({ id, block, line }) => ({ id, line, block: block && { start: block.map[0], end: block.map[1], quotes: block.outer }, lines }));
}

// `matches` counts the blocks with this id: only 1 may be shown or opened. `line` and `end`, its first and last lines, count from 1.
export function pickBlock(ids, fragment) {
  const id = key(String(fragment).trim().slice(1)), hits = ids.filter(item => item.id === id);
  if (hits.length !== 1 || !hits[0].block) return { matches: hits.length > 1 ? hits.length : 0 };
  const { block, line, lines } = hits[0];
  return { matches: 1, line: block.start + 1, end: block.end, markdown: blockText(lines, block, line) };
}
export const findBlock = (source, fragment) => pickBlock(blockIds(source), fragment);

// The block as a note of its own: without its id, and moved left to where its first line starts, or a nested item would read as code.
function blockText(lines, { start, end, quotes }, at) {
  const shown = lines.slice(start, end);
  if (at >= start && at < end) {
    const kept = shown[at - start].replace(/(?:^|\s)\^[\p{L}\p{N}_-]+(?:\s+#+)?\s*$/u, "");
    shown.splice(at - start, 1, ...(/^[>\s]*$/.test(kept) ? [] : [kept]));
  }
  const prefix = new RegExp(`^(?:[ \\t]*>[ \\t]?){${quotes}}`), quoted = quotes && prefix.test(shown[0]);
  const bare = quoted ? shown.map(line => line.replace(prefix, "")) : shown;
  const indent = /^[ \t]*/.exec(bare[0] ?? "")[0].length;
  const moved = bare.map(line => line.slice(Math.min(indent, /^[ \t]*/.exec(line)[0].length)));
  while (moved.length && !moved.at(-1).trim()) moved.pop();
  return moved.map(line => quoted ? "> ".repeat(quotes) + line : line).join("\n");
}
