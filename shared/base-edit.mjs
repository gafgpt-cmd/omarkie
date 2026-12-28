// The writes behind an editable Base: one property of a note, or one setting of a view. Each keeps every other byte
// of its file, and each reads its own result back and refuses rather than leave a file that says something else.
import { parse, parseDocument, stringify, isMap } from "yaml";
import { frontmatter, setProperties } from "./frontmatter.mjs";

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const without = (map, key) => Object.fromEntries(Object.entries(map).filter(([name]) => name !== key));
const values = text => frontmatter(text).document.toJS({ maxAliasCount: 50 }) || {};
export class EditRefused extends Error {}

// `expected` is the value the person saw: a note changed elsewhere since keeps that change.
export function setCell(text, property, expected, value) {
  let before;
  try { before = values(text); } catch { throw new EditRefused("unsafe"); }
  const current = Object.hasOwn(before, property) ? before[property] : null;
  if (!same(current, expected)) throw new EditRefused("changed");
  if (same(current, value)) return text;
  let next, after;
  // A value another property points at, or a shape the writer does not know, stays for the person to edit as text.
  try { next = setProperties(text, { [property]: value }); after = values(next); } catch { throw new EditRefused("unsafe"); }
  if (!same(after[property], value) || !same(without(after, property), without(before, property)) || frontmatter(next).body !== frontmatter(text).body) throw new EditRefused("unsafe");
  return next;
}

// The front matter with its fences, or only the byte order mark when a note has none.
export const noteHead = text => text.slice(0, text.length - frontmatter(text).body.length);
// Puts back one head for another, leaving whatever was written in the body since. Null when the head is not `from`.
export function swapHead(text, from, to) {
  try { return noteHead(text) === from ? to + text.slice(from.length) : null; }
  catch { return null; }
}

const read = source => parse(source, { maxAliasCount: 20, uniqueKeys: true, prettyErrors: false }) ?? {};
const lineEnd = (source, at) => { const next = source.slice(at).search(/[\r\n]/); return next < 0 ? source.length : at + next; };
const trimmed = (source, at) => { while (/\s/.test(source[at - 1] ?? "")) at -= 1; return at; };

function setPair(source, at, key, value) {
  const eol = /\r\n|\r|\n/.exec(source)?.[0] ?? "\n", view = parseDocument(source).getIn(["views", at], true);
  if (!isMap(view) || !view.items.length) throw new EditRefused("unsafe");
  const index = view.items.findIndex(pair => pair.key?.value === key), pair = view.items[index];
  if (!pair && value === undefined) return source;
  // The end of a pair: its value, or the colon of one with no value.
  const end = item => Math.max(trimmed(source, item.value?.range?.[1] ?? 0), source.indexOf(":", item.key.range[1]) + 1);
  const put = (from, to, text) => source.slice(0, from) + text + source.slice(to);
  if (view.flow) {
    const entry = `${JSON.stringify(key)}: ${JSON.stringify(value ?? null)}`;
    return pair ? put(pair.key.range[0], end(pair), entry) : put(end(view.items.at(-1)), end(view.items.at(-1)), `, ${entry}`);
  }
  const first = view.items[0].key.range[0], pad = " ".repeat(first - (Math.max(source.lastIndexOf("\n", first - 1), source.lastIndexOf("\r", first - 1)) + 1));
  const lines = stringify({ [key]: value ?? null }, { lineWidth: 0 }).trimEnd().replaceAll("\n", eol + pad);
  if (!pair) { const last = lineEnd(source, end(view.items.at(-1))); return put(last, last, eol + pad + lines); }
  if (value !== undefined) return put(pair.key.range[0], end(pair), lines);
  if (index) { const stop = lineEnd(source, end(pair)); return put(trimmed(source, pair.key.range[0]), stop, ""); }
  return view.items[1] ? put(pair.key.range[0], view.items[1].key.range[0], "") : put(pair.key.range[0], end(pair), lines);
}

// Changes settings of one view (`order`, `groupBy`, `groupOrder`, `summaries`); undefined takes a setting out.
export function setBaseView(source, at, patch, name = "Table") {
  const before = read(source);
  let next = source, wanted;
  if (Array.isArray(before.views) && before.views.length) {
    for (const [key, value] of Object.entries(patch)) next = setPair(next, at, key, value);
    wanted = { ...before, views: before.views.map((view, index) => index === at ? { ...view, ...patch } : view) };
  } else {
    // An empty file shows one default table; the first choice made in it writes that table down.
    const eol = /\r\n|\r|\n/.exec(source)?.[0] ?? "\n", view = { type: "table", name, ...patch };
    next = source + (source && !/[\r\n]$/.test(source) ? eol : "") + stringify({ views: [view] }, { lineWidth: 0 }).replaceAll("\n", eol);
    wanted = { ...before, views: [view] };
  }
  const plain = base => JSON.stringify(base, (_, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== undefined).sort(([a], [b]) => a < b ? -1 : 1)) : item);
  let after;
  try { after = read(next); } catch { throw new EditRefused("unsafe"); }
  if (plain(after) !== plain(wanted)) throw new EditRefused("unsafe");
  return next;
}

// A new Base: one table of the notes in `folder` ("" for the whole vault), ready for its columns.
export const newBase = (folder, name = "Table") => stringify({
  ...(folder ? { filters: { and: [`file.inFolder(${JSON.stringify(folder)})`] } } : {}),
  views: [{ type: "table", name, order: ["file.name"] }],
}, { lineWidth: 0 });
