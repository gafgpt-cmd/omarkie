// Pandoc has no `![[Note#Heading]]`: an export copy carries the section's own Markdown in its place, or a file's name. Pure apart from
// the embed source it is given, so the unit tests run it as the app does.
import { baseEmbed, fileEmbed, noteEmbed } from "./embeds.mjs";
import { createMarkdown } from "./markdown.mjs";
import { parserContext } from "./parser-context.mjs";
import { references } from "./references.mjs";
import { sourceLines } from "./source-lines.mjs";

const md = createMarkdown();
const label = /\[\^([^\]\s]+)\]/g;
const plainLines = text => text.replace(/\r\n?/g, "\n");
const apply = (text, edits) => {
  for (const edit of edits.sort((a, b) => b.from - a.from)) text = text.slice(0, edit.from) + edit.text + text.slice(edit.to);
  return text;
};
// Every other line keeps its number, so a problem found later still names the right one.
const blankLines = (text, maps) => {
  const { offsets } = sourceLines(text);
  return maps.map(([from, to]) => ({ from: offsets[from], to: offsets[to] ?? text.length, text: "\n".repeat(to - from) }));
};

// A section leaves its note behind, and its labels meet those of the exporting note and of other sections. Links written
// as [text][label] get their address in place; footnotes get a name of their own and bring their text along.
function standalone(section, content, suffix) {
  if (!section.includes("[")) return section;
  const { environment, tokens } = parserContext(md, content);
  const notes = new Map(tokens.filter(token => token.type === "footnote_definition").map(token => [token.meta.id, token.content]));
  const present = new Set(md.parse(section, {}).filter(token => token.type === "footnote_definition").map(token => token.meta.id));
  let text = section;
  const used = value => [...value.matchAll(label)].map(match => match[1]), queue = used(section);
  for (const id of queue) if (notes.has(id) && !present.has(id)) {
    present.add(id); text += `\n\n[^${id}]: ${notes.get(id).replaceAll("\n", "\n    ")}`; queue.push(...used(notes.get(id)));
  }
  const context = parserContext(md, text, { references: environment.references }), edits = blankLines(text, context.environment.sourceDefinitions ?? []);
  const table = context.tableCursor();
  for (const use of [...context.linkUses].sort((a, b) => a.from - b.from)) {
    if (!use.referenceStyle || !use.url) continue;
    const title = use.title ? ` "${use.title.replace(/["\\]/g, "\\$&")}"` : "", address = `(<${use.url}>${title})`;
    const [from, to] = use.destinationRange.map(at => context.sourceOffset(use.from + at));
    edits.push({ from, to, text: table(use.from) ? address.replaceAll("|", "\\|") : address });
  }
  const blocked = context.blockCursor();
  for (const match of context.text.matchAll(label)) if (notes.has(match[1]) && !blocked(match.index))
    edits.push({ from: context.sourceOffset(match.index), to: context.sourceOffset(match.index + match[0].length), text: `[^${match[1]}-${suffix}]` });
  return apply(text, edits);
}

// The text a table cell, a heading or a bold run can hold: the section's blocks one after another.
function inlineText(text, separator, table) {
  const parts = md.parse(text, {}).flatMap(token => {
    // Pandoc drops a block element written inside a cell together with its text.
    if (token.type === "html_block") return [token.content.replace(/<!-{2}[\s\S]*?-{2}>|<(?!img\b)\/?[a-z][^>]*>/gi, " ").replace(/\s+/g, " ")];
    if (token.type === "inline") return [token.content.replace(/\s*\n\s*/g, " ")];
    if (token.type === "math_block") return [`$${token.content.trim().replace(/\s*\n\s*/g, " ")}$`];
    if (token.type !== "fence" && token.type !== "code_block") return [];
    return token.content.split("\n").filter(line => line.trim()).map(line => {
      const ticks = "`".repeat(Math.max(0, ...[...line.matchAll(/`+/g)].map(run => run[0].length)) + 1);
      return `${ticks} ${line} ${ticks}`;
    });
  }).map(part => part.trim()).filter(Boolean).join(separator);
  return table ? parts.replace(/(?<!\\)\|/g, "\\|") : parts;
}

// A name and no link: the exported file is often saved away from the vault, where a relative link leads nowhere and a full
// path would show the reader private folders. Every mark is escaped, since a file name is not Markdown.
const fileName = ref => ((!ref.dimensionAlias && ref.alias) || ref.target.replace(/^[^#]*[/\\]/, "")).replace(/[!-/:-@[-`{-~]/g, "\\$&");

// A fence its note leaves open ends with that note, not with the next fence of the exporting one.
function closed(text) {
  const last = md.parse(text, {}).at(-1);
  if (last?.type !== "fence" || last.level) return text;
  const end = text.split("\n").slice(last.map[0] + 1).at(-1)?.trim() ?? "";
  return end.length >= last.markup.length && !end.replaceAll(last.markup[0], "") ? text : `${text}\n${last.markup}`;
}

const columns = line => line.replace(/\t/g, (_tab, at, whole) => " ".repeat(4 - whole.slice(0, at).replace(/\t/g, "    ").length % 4));
// What a further line needs in front of it to stay in the quotes and list items around `line`, and the text `lead` of
// that line without its own quote and list marks.
function container(lines, around, line, lead) {
  const inside = [];
  const strip = (text, at) => {
    for (const block of inside) text = block.quote ? text.replace(/^ {0,3}> ?/, "") : block.line === at ? text.slice(block.width) : text.replace(new RegExp(`^ {0,${block.width}}`), "");
    return text;
  };
  for (const token of around) {
    const at = token.map[0];
    if (token.type === "blockquote_open") { inside.push({ quote: true, line: at }); continue; }
    const mark = /^( *(?:[-+*]|\d{1,9}[.)]))( {1,4}(?=\S)| ?)/.exec(strip(columns(lines[at]), at));
    inside.push({ line: at, width: mark ? mark[1].length + Math.max(1, mark[2].length) : 2 });
  }
  return { prefix: inside.map(block => block.quote ? "> " : " ".repeat(block.width)).join(""), before: strip(columns(lead), line).trim(), list: inside.some(block => !block.quote) };
}

function places(text) {
  const { tokens } = parserContext(md, text), open = [], found = [];
  tokens.forEach((token, index) => {
    if (token.type === "blockquote_open" || token.type === "list_item_open") open.push(token);
    else if (token.type === "blockquote_close" || token.type === "list_item_close") open.pop();
    if (token.map && (token.type === "inline" || token.type === "footnote_definition"))
      found.push({ map: token.map, around: [...open], heading: tokens[index - 1]?.type === "heading_open", block: token.type === "inline" && tokens[index - 1]?.type === "paragraph_open", embeds: (token.children ?? []).filter(child => child.type === "wiki_embed") });
  });
  return found;
}

// Returns `note.content` with every note and base embed replaced by its text, every audio, video,
// PDF and canvas embed by its name, and every embed that has none in `problems`
// as `{ relative, line, target, result }`. `base(note, target)` answers `{ markdown }` or a result of its own.
// `note.line` is the line of the note its content starts on.
export async function expandEmbeds(note, { section, base }) {
  const problems = [], footnotes = [];
  let count = 0;
  async function expand(text, from, chain, budget, firstLine) {
    text = plainLines(text);
    const all = references(text).references.filter(ref => ref.wiki && ref.image), wanted = all.filter(ref => noteEmbed(ref.target) || baseEmbed(ref.target) || fileEmbed(ref.target));
    const edits = [];
    if (wanted.length) {
      const lines = text.split("\n"), { offsets } = sourceLines(text), found = places(text);
      for (const ref of wanted) {
        if (fileEmbed(ref.target)) { edits.push({ from: ref.from, to: ref.to, text: fileName(ref) }); continue; }
        const spent = budget ?? { bytes: 0 };
        let result, markdown;
        if (baseEmbed(ref.target)) { result = await base(from, ref.target); markdown = result.markdown; }
        else {
          const suffix = `embed-${++count}`;
          result = await section(from, ref.target, chain, spent, (part, content) => standalone(part, plainLines(content), suffix));
          if (result.state === "ok") markdown = await expand(result.markdown, { relative: result.relative, content: result.content, base: from.base ?? from.relative }, result.chain, spent, result.first);
        }
        if (markdown === undefined) { problems.push({ relative: from.relative, line: firstLine + ref.line - 1, target: ref.target, result }); continue; }
        edits.push(place(ref, closed(markdown.replace(/^(?:[ \t]*\n)+/, "").trimEnd())));
      }
      function place(ref, markdown) {
        const at = ref.line - 1, spot = found.find(item => item.map[0] <= at && at < item.map[1]);
        const siblings = spot ? all.filter(item => item.line > spot.map[0] && item.line <= spot.map[1]) : [];
        // Bold or a link around the embed would be cut in two by a block.
        const nested = spot?.embeds.length === siblings.length && spot.embeds[siblings.indexOf(ref)]?.level > 0;
        if (ref.table || !spot?.block || nested) return { from: ref.from, to: ref.to, text: inlineText(markdown, spot?.heading ? " " : "<br>", ref.table) };
        const start = offsets[at], lineEnd = start + lines[at].length;
        const { prefix, before, list } = container(lines, spot.around, at, text.slice(start, ref.from)), blank = prefix.trimEnd();
        const after = text.slice(ref.to, lineEnd).trim(), continues = at + 1 < spot.map[1], body = markdown.split("\n");
        const head = before ? `\n${blank}\n${prefix}` : at > spot.map[0] ? `${blank}\n${prefix}` : "";
        // A blank line after a one-line item would only loosen its list.
        const tail = after ? `\n${blank}\n${prefix}` : continues || !list || body.length > 1 ? `\n${blank}` : "";
        return { from: before || at === spot.map[0] ? ref.from : start, to: after ? ref.to + /^[ \t]*/.exec(text.slice(ref.to))[0].length : lineEnd, text: head + body.map((line, index) => index ? (prefix + line).trimEnd() : line).join("\n") + tail };
      }
    }
    text = apply(text, edits);
    if (from === note) return text;
    const own = md.parse(text, {}).filter(token => token.type === "footnote_definition");
    for (const token of own) footnotes.push(`[^${token.meta.id}]: ${token.content.replaceAll("\n", "\n    ")}`);
    return apply(text, blankLines(text, own.map(token => token.map)));
  }
  const text = await expand(note.content, note, [`${note.relative}#`], null, note.line ?? 1);
  // Untouched text keeps its own line endings.
  if (!count && text === plainLines(note.content)) return { markdown: note.content, problems };
  return { markdown: footnotes.length ? `${text.trimEnd()}\n\n${footnotes.join("\n\n")}\n` : text, problems };
}
