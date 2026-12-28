// Dataview note body reader, ported from blacksmithgu/obsidian-dataview (MIT)
// src/data-import/{inline-field,markdown-file}.ts and src/data-model/markdown.ts. Provenance: third-party/obsidian-ports/NOTICE.
// Obsidian's metadata cache is replaced by the block rules of shared/markdown.mjs: they tell a list item or a paragraph
// from front matter, code, formulas and HTML, whose text is never a field or a task.
import type { Token } from "markdown-it";
import { createMarkdown } from "../../../shared/markdown.mjs";
import { sourceLines } from "../../../shared/source-lines.mjs";
import { parseInlineValue } from "./dataview-query.ts";
import { Link, type Literal } from "./dataview-values.ts";

type Data = Record<string, Literal>;
/** Every value written for a key, in order; `fieldValues` turns them into what a query sees. */
export type FieldGroups = Map<string, Literal[]>;

/** Marks the data of a list item. A symbol survives the row copies a query makes, and no field name can overwrite it. */
const LIST_ITEM = Symbol("dataview list item");
/** The item as written in its note, whatever a query named over its copy; null for any other value. */
export const listItem = (value: Literal | undefined) => (value && typeof value === "object" && (value as { [LIST_ITEM]?: Data })[LIST_ITEM]) || null;

const md = createMarkdown();
const FIELD_LINE_LIMIT = 32_768, KEY_LIMIT = 256;
const CLOSING: Record<string, string> = { "[": "]", "(": ")" };
const BLOCK_ID = /(?:^|\s)\^([\p{L}\p{N}_-]+)\s*$/u;
const TAG = /(?:^|\s)(#[^\u2000-\u206F\u2E00-\u2E7F'!"#$%&()*+,.:;<=>?@^`{|}~[\]\\\s]+)/g;
const LINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;
const EMOJI_DATES: [string, RegExp][] = [
  ["created", /\u{2795}\s*(\d{4}-\d{2}-\d{2})/u], ["start", /\u{1F6EB}\s*(\d{4}-\d{2}-\d{2})/u], ["scheduled", /[\u{23F3}\u{231B}]\s*(\d{4}-\d{2}-\d{2})/u],
  ["due", /(?:\u{1F4C5}|\u{1F4C6}|\u{1F5D3}\u{FE0F}?)\s*(\d{4}-\d{2}-\d{2})/u], ["completion", /\u{2705}\s*(\d{4}-\d{2}-\d{2})/u],
];
/** Task dates and the older names Dataview still accepts for them. */
const TASK_DATES: Record<string, string[]> = {
  created: ["created", "ctime", "cday"], due: ["due", "duetime", "dueday"], completion: ["completion", "completed", "comptime", "compday"], start: ["start"], scheduled: ["scheduled"],
};

interface InlineField { key: string; value: string; start: number; end: number; open?: string }

function closing(line: string, start: number, open: string): number {
  let nesting = 0;
  for (let index = start; index < line.length; index++) {
    const char = line[index];
    if (char === "\\") index++;
    else if (char === open) nesting++;
    else if (char === CLOSING[open] && --nesting < 0) return index;
  }
  return -1;
}

/** The line with the marks a field is found by blanked inside code spans; same length, so positions fit the original. */
const outsideCode = (line: string) => line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/gs, span => span.replace(/[:[\]()]/g, "\0"));

/** `[key:: value]` and `(key:: value)`, first come first served where they overlap. */
function bracketFields(line: string): InlineField[] {
  const found: InlineField[] = [], marks = outsideCode(line);
  for (let start = 0; start < line.length; start++) {
    const open = marks[start];
    if (!CLOSING[open]) continue;
    const separator = marks.indexOf("::", start + 1);
    if (separator < 0) break;
    const key = line.slice(start + 1, separator);
    if (/[[\]()]/.test(key)) continue;
    const end = closing(marks, separator + 2, open);
    if (end < 0) continue;
    found.push({ key: key.trim(), value: line.slice(separator + 2, end).trim(), start, end: end + 1, open });
    start = end;
  }
  return found;
}

/** `Key:: value` filling the whole line; Markdown marks around the key are dropped. */
function lineField(line: string): InlineField | null {
  const separator = outsideCode(line).indexOf("::");
  if (separator < 0 || separator > KEY_LIMIT) return null;
  const key = line.slice(0, separator).replace(/^[^0-9\p{L}]+/u, "").replace(/[_*~`\s]+$/, "");
  return /^(?:[0-9\p{L}\w\s/-]|\p{Extended_Pictographic}|\u{FE0F})*$/u.test(key) ? { key, value: line.slice(separator + 2).trim(), start: 0, end: line.length } : null;
}

function readFields(line: string, item?: { task: boolean }): InlineField[] {
  if (line.length > FIELD_LINE_LIMIT) return [];
  const fields = line.includes("::") ? bracketFields(line) : [];
  if (item) for (const [key, pattern] of EMOJI_DATES) {
    const match = pattern.exec(line);
    if (match && !fields.some(field => field.start <= match.index && match.index < field.end)) fields.push({ key, value: match[1], start: match.index, end: match.index + match[0].length });
  }
  if (fields.length || item?.task) return fields;
  const whole = lineField(line);
  return whole ? [whole] : [];
}

export function addField(fields: FieldGroups, key: string, value: Literal) {
  const values = fields.get(key);
  if (values) values.push(value); else fields.set(key, [value]);
}
function addFields(fields: FieldGroups, found: InlineField[]) { for (const field of found) if (field.key) addField(fields, field.key, parseInlineValue(field.value)); }

/** Canonical variable name, as Dataview's canonicalizeVarName: lower case, spaces to dashes, symbols dropped. */
function canonicalName(name: string) {
  return name.replace(/\p{Extended_Pictographic}|[0-9\p{L}_-]+|\s|./gsu, part => /^\p{Extended_Pictographic}$/u.test(part) ? part : /^[0-9\p{L}_-]+$/u.test(part) ? part.toLocaleLowerCase() : /^\s$/.test(part) ? "-" : "");
}

/** A key written once is its value, a repeated one the list of its values; each is also readable by its canonical name. */
export function fieldValues(groups: FieldGroups): Data {
  const canonical: FieldGroups = new Map();
  for (const [key, values] of groups) {
    const name = canonicalName(key);
    if (name && !groups.has(name)) canonical.set(name, [...canonical.get(name) ?? [], ...values]);
  }
  return Object.fromEntries([...groups, ...canonical].map(([key, values]) => [key, values.length === 1 ? values[0] : values]));
}

/** The note's block tokens, with the blocks a `:::` div keeps as raw text in the div's place, on their lines of the note. */
function blockTokens(source: string): Token[] {
  const parse = (text: string, offset: number) => {
    const found: Token[] = [];
    md.block.parse(text, md, {}, found);
    for (const token of found) if (token.map) token.map = [token.map[0] + offset, token.map[1] + offset];
    return found.values();
  };
  // A stack instead of recursion: a note may nest divs deeper than calls can go.
  const tokens: Token[] = [], pending = [parse(source, 0)];
  while (pending.length) {
    const { value: token, done } = pending.at(-1)!.next();
    if (done) pending.pop();
    else if (token.type === "pandoc_div") pending.push(parse(token.content, token.map![0] + 1));
    else tokens.push(token);
  }
  return tokens;
}

/** Body fields are added to `fields`; the result holds every list item of the note in order. `headings` count lines from 1. */
export function readNote(relative: string, content: string, headings: { title: string; line: number }[], fields: FieldGroups): Data[] {
  const items: Data[] = [];
  if (!content.includes("::") && !/^[ \t>]*(?:[-+*]|\d+[.)])(?:\s|$)/m.test(content)) return items;
  const tokens = blockTokens(sourceLines(content).lines.join("\n"));
  const open: Data[] = [], lists: number[] = [];
  tokens.forEach((token, position) => {
    if (/^(?:bullet|ordered)_list_open$/.test(token.type)) lists.push(token.map![0]);
    else if (/^(?:bullet|ordered)_list_close$/.test(token.type)) lists.pop();
    else if (token.type === "list_item_close") open.pop();
    else if (token.type === "list_item_open") {
      // An item is its first paragraph: what hangs below it is its own item, or belongs to none.
      const inline = /^(?:paragraph|heading)_open$/.test(tokens[position + 1].type) ? tokens[position + 2] : null;
      const lines = (inline?.content ?? "").split("\n").map(line => line.trim());
      const status = inline && /^\[(.)\](?:\s+|$)/u.exec(lines[0]);
      if (status) lines[0] = lines[0].slice(status[0].length);
      const item = itemData(relative, lines, status ? status[1] : null, headings.findLast(heading => heading.line <= token.map![0] + 1)?.title, fields);
      item.symbol = token.info + token.markup; item.line = token.map![0]; item.list = lists[0];
      item.lineCount = inline ? inline.map![1] - token.map![0] : 1;
      const parent = open.at(-1);
      if (parent) { item.parent = parent.line; (parent.children as Literal[]).push(item); }
      open.push(item); items.push(item);
    } else if (token.type === "inline" && !open.length && token.content.includes("::")) for (const line of token.content.split("\n")) addFields(fields, readFields(line.trim()));
  });
  // Children come after their parent, so going backwards settles every subtree before the item above it.
  for (const item of items.toReversed()) if (item.task) item.fullyCompleted = !!item.completed && allCompleted(item.children as Data[]);
  return items;
}

const allCompleted = (children: Data[]): boolean => children.every(child => child.task ? child.fullyCompleted : allCompleted(child.children as Data[]));

function itemData(path: string, lines: string[], status: string | null, heading: string | undefined, page: FieldGroups): Data {
  const text = lines.join("\n"), flat = lines.join(" "), task = status !== null, own: FieldGroups = new Map();
  addFields(own, readFields(flat, { task }));
  if (!task) for (const [key, values] of own) for (const value of values) addField(page, key, value);
  const section = heading === undefined ? new Link(path) : new Link(path, false, undefined, heading, "header");
  const blockId = BLOCK_ID.exec(flat)?.[1] ?? null, children: Data[] = [], fields = fieldValues(own);
  const item: Data = {
    ...fields, path, section, text, task, children, blockId, parent: null, annotated: own.size > 0,
    link: blockId ? new Link(path, false, undefined, blockId, "block") : section, tags: [...new Set([...flat.matchAll(TAG)].map(match => match[1]))],
    outlinks: [...flat.matchAll(LINK)].map(match => parseInlineValue(match[0])),
  };
  if (task) {
    for (const [name, keys] of Object.entries(TASK_DATES)) { const key = keys.find(key => key in fields); if (key) item[name] = fields[key]; }
    Object.assign(item, { status, checked: status !== " ", completed: status === "x" || status === "X" });
  }
  return Object.assign(item, { [LIST_ITEM]: item });
}

/** What a reader sees of an item: `[due:: friday]` as `due: friday`, `(due:: friday)` as `friday`, no Markdown marks. */
export function itemText(item: Data): string {
  let text = String(item.text).replaceAll("\n", " ").replace(BLOCK_ID, "");
  for (const field of bracketFields(text).reverse()) text = text.slice(0, field.start) + (field.open === "[" ? `${field.key}: ${field.value}` : field.value) + text.slice(field.end);
  return (md.parseInline(text, {})[0].children ?? []).map(token => token.type === "vault_tag" ? "#" + token.content : token.type.endsWith("break") ? " " : token.type === "html_inline" ? "" : token.content).join("").trim();
}
