// Obsidian Bases (`.base`): a documented subset of views, filters, sorting, groups, totals and property labels
// evaluated over note front matter. Pure: the app supplies note text and stamps. Nothing here writes (base-edit.mjs
// does), so keys and grammar we do not support surface as diagnostics instead of silently changing results.
import { parse } from "yaml";
import { frontmatter } from "./frontmatter.mjs";

export const baseLimits = { bytes: 256 * 1024, expression: 4096, depth: 48, filters: 500, views: 64, rows: 1000 };
const topKeys = new Set(["filters", "formulas", "properties", "summaries", "views"]);
const viewTypes = new Set(["table", "cards"]);
const fileFields = new Set(["name", "basename", "path", "folder", "ext", "size", "ctime", "mtime", "tags", "properties"]);
const globals = new Set(["date", "now", "today", "number", "if", "list"]);
const methods = new Set(["contains", "containsAll", "containsAny", "startsWith", "endsWith", "lower", "upper", "trim", "isEmpty", "isTruthy", "toString", "date"]);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
class Unsupported extends Error {}

// ---- expressions -------------------------------------------------------------------------------------------------
const token = /\s+|(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([\p{L}_][\p{L}\p{N}_]*)|(==|!=|>=|<=|&&|\|\||[<>!+\-*/%().,[\]])/uy;
function tokenize(source) {
  const tokens = [];
  token.lastIndex = 0;
  while (token.lastIndex < source.length) {
    const at = token.lastIndex, match = token.exec(source);
    if (!match) throw new Unsupported(`unexpected "${source[at]}" at ${at + 1}`);
    if (match[1]) tokens.push({ kind: "number", value: Number(match[1]) });
    else if (match[2]) tokens.push({ kind: "string", value: match[2].slice(1, -1).replace(/\\(.)/g, "$1") });
    else if (match[3]) tokens.push({ kind: "name", value: match[3] });
    else if (match[4]) tokens.push({ kind: "op", value: match[4] });
  }
  return tokens;
}
const precedence = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };
export function parseExpression(source) {
  if (typeof source !== "string") throw new Unsupported("not text");
  if (source.length > baseLimits.expression) throw new Unsupported("too long");
  const tokens = tokenize(source);
  let at = 0, depth = 0;
  const peek = value => tokens[at]?.kind === "op" && tokens[at].value === value;
  const expect = value => { if (!peek(value)) throw new Unsupported(`expected "${value}"`); at += 1; };
  const nest = run => { if (++depth > baseLimits.depth) throw new Unsupported("nested too deep"); try { return run(); } finally { depth -= 1; } };
  const list = close => { const items = []; while (!peek(close)) { items.push(binary(0)); if (!peek(close)) expect(","); } expect(close); return items; };
  function primary() {
    const next = tokens[at++];
    if (!next) throw new Unsupported("incomplete expression");
    if (next.kind === "number" || next.kind === "string") return { type: "literal", value: next.value };
    if (next.kind === "name") return ["true", "false", "null"].includes(next.value) ? { type: "literal", value: JSON.parse(next.value) } : { type: "name", name: next.value };
    if (next.value === "(") { const inner = nest(() => binary(0)); expect(")"); return inner; }
    if (next.value === "[") return { type: "list", items: nest(() => list("]")) };
    if (next.value === "!" || next.value === "-") return { type: "unary", op: next.value, argument: nest(() => postfix(primary())) };
    throw new Unsupported(`unexpected "${next.value}"`);
  }
  function postfix(node) {
    for (;;) {
      if (peek(".")) { at += 1; const name = tokens[at++]; if (name?.kind !== "name") throw new Unsupported("expected a name after \".\""); node = { type: "member", object: node, name: name.value }; }
      else if (peek("[")) { at += 1; node = { type: "member", object: node, key: nest(() => binary(0)) }; expect("]"); }
      else if (peek("(")) { at += 1; node = { type: "call", callee: node, args: nest(() => list(")")) }; }
      else return node;
    }
  }
  function binary(minimum) {
    let left = postfix(primary());
    for (;;) {
      const next = tokens[at], level = next?.kind === "op" ? precedence[next.value] : undefined;
      if (!level || level <= minimum) return left;
      at += 1;
      left = { type: "binary", op: next.value, left, right: nest(() => binary(level)) };
    }
  }
  const tree = binary(0);
  if (at < tokens.length) throw new Unsupported(`unexpected "${tokens[at].value}"`);
  return tree;
}

// ---- values ------------------------------------------------------------------------------------------------------
const isoDate = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
function toDate(value) {
  if (value instanceof Date) return value;
  const match = typeof value === "string" && isoDate.exec(value.trim());
  if (!match) return null;
  const date = new Date(+match[1], +match[2] - 1, +match[3], +(match[4] ?? 0), +(match[5] ?? 0), +(match[6] ?? 0));
  return Number.isNaN(date.getTime()) ? null : date;
}
const toNumber = value => typeof value === "number" ? value : typeof value === "string" && /^\s*-?\d+(?:\.\d+)?\s*$/.test(value) ? Number(value) : null;
const units = { y: "y", year: "y", years: "y", M: "M", month: "M", months: "M", w: "w", week: "w", weeks: "w", d: "d", day: "d", days: "d", h: "h", hour: "h", hours: "h", m: "m", minute: "m", minutes: "m", s: "s", second: "s", seconds: "s" };
function shift(date, duration, sign) {
  const match = /^\s*(\d+)\s*([A-Za-z]+)\s*$/.exec(duration), unit = match && units[match[2]];
  if (!unit) return null;
  const amount = sign * Number(match[1]), next = new Date(date);
  if (unit === "y") next.setFullYear(next.getFullYear() + amount);
  else if (unit === "M") next.setMonth(next.getMonth() + amount);
  else next.setTime(next.getTime() + amount * { w: 604800000, d: 86400000, h: 3600000, m: 60000, s: 1000 }[unit]);
  return next;
}
const empty = value => value === null || value === undefined || value === "" || Array.isArray(value) && !value.length || plain(value) && !Object.keys(value).length;
const truthy = value => !empty(value) && value !== false && value !== 0;
// How a cell writes a value.
export const cellText = value => value === null || value === undefined ? "" : value instanceof Date ? formatDate(value) : Array.isArray(value) ? value.map(cellText).join(", ") : plain(value) ? JSON.stringify(value) : String(value);
const text = cellText;
function formatDate(date) {
  const pad = number => String(number).padStart(2, "0"), day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getHours() || date.getMinutes() || date.getSeconds() ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
}
// Typed comparison: dates against dates or ISO text, numbers against numbers or numeric text, text against text.
// Anything else is not ordered, so `<`/`>` are false instead of guessing.
function ordered(a, b) {
  if (a instanceof Date || b instanceof Date) { const x = toDate(a), y = toDate(b); return x && y ? [x.getTime(), y.getTime()] : null; }
  if (typeof a === "number" || typeof b === "number") { const x = toNumber(a), y = toNumber(b); return x === null || y === null ? null : [x, y]; }
  if (typeof a === "string" && typeof b === "string") return [a, b];
  if (typeof a === "boolean" && typeof b === "boolean") return [+a, +b];
  return null;
}
function equal(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => equal(item, b[index]));
  const pair = ordered(a, b);
  return pair ? pair[0] === pair[1] : JSON.stringify(a) === JSON.stringify(b);
}
const tagKey = tag => String(tag).replace(/^#/, "").normalize("NFC").toLowerCase();

function fileValue(record, name) {
  switch (name) {
    case "properties": return record.properties;
    case "tags": return record.tags;
    case "folder": return record.folder || "/";
    default: return record[name];
  }
}
// `note.author` and `author` name one property.
export const propertyKey = id => id.startsWith("note.") ? id.slice(5) : id;
// The note property a column shows, or null for facts of the file, which are not front matter and cannot be typed.
export const editableProperty = id => /^(?:file|formula|this)(?:\.|$)/.test(id) ? null : propertyKey(id);
// Column and sort ids: `file.name`, `note.status`, plain `status`; `formula.*` and `this.*` are not evaluated.
export function propertyGetter(id) {
  const [scope, ...rest] = String(id).split("."), field = rest.join(".");
  if (scope === "file" && fileFields.has(field)) return record => fileValue(record, field);
  if (scope === "formula" || scope === "this" || scope === "file") return null;
  const key = scope === "note" && field ? field : String(id);
  return record => record.properties[key];
}

function compile(node) {
  switch (node.type) {
    case "literal": return () => node.value;
    case "list": { const items = node.items.map(compile); return record => items.map(item => item(record)); }
    case "unary": {
      const argument = compile(node.argument);
      return node.op === "!" ? record => !truthy(argument(record)) : record => { const value = toNumber(argument(record)); return value === null ? null : -value; };
    }
    case "binary": {
      const left = compile(node.left), right = compile(node.right);
      switch (node.op) {
        case "&&": return record => truthy(left(record)) && truthy(right(record));
        case "||": return record => truthy(left(record)) || truthy(right(record));
        case "==": return record => equal(left(record), right(record));
        case "!=": return record => !equal(left(record), right(record));
        case "<": case ">": case "<=": case ">=": {
          const test = { "<": (x, y) => x < y, ">": (x, y) => x > y, "<=": (x, y) => x <= y, ">=": (x, y) => x >= y }[node.op];
          return record => { const pair = ordered(left(record), right(record)); return !!pair && test(pair[0], pair[1]); };
        }
        default: return record => arithmetic(node.op, left(record), right(record));
      }
    }
    case "name":
      if (node.name === "file" || node.name === "note") throw new Unsupported(`"${node.name}" needs a property`);
      if (node.name === "formula" || node.name === "this") throw new Unsupported(`${node.name}.* is not supported yet`);
      if (globals.has(node.name)) throw new Unsupported(`${node.name} needs ()`);
      return record => record.properties[node.name];
    case "member": return member(node);
    case "call": return call(node);
  }
  throw new Unsupported("unknown expression");
}
function arithmetic(op, a, b) {
  // Notes carry dates as ISO text; a duration on the right makes the left side a date.
  if ((op === "+" || op === "-") && typeof b === "string" && /^\s*\d+\s*[A-Za-z]+\s*$/.test(b) && toDate(a)) return shift(toDate(a), b, op === "+" ? 1 : -1);
  if (op === "-" && (a instanceof Date || b instanceof Date) && toDate(a) && toDate(b)) return toDate(a).getTime() - toDate(b).getTime();
  if (op === "+" && typeof a === "string" && typeof b === "string") return a + b;
  const x = toNumber(a), y = toNumber(b);
  if (x === null || y === null) return null;
  return op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? (y ? x / y : null) : y ? x % y : null;
}
function member(node) {
  const scope = node.object.type === "name" ? node.object.name : null;
  const key = node.key ? (node.key.type === "literal" && typeof node.key.value === "string" ? node.key.value : null) : node.name;
  if (scope === "file") {
    if (key === null || !fileFields.has(key)) throw new Unsupported(`file.${key ?? "[…]"} is not supported yet`);
    return record => fileValue(record, key);
  }
  if (scope === "note") {
    if (key === null) throw new Unsupported("note[…] needs a quoted name");
    return record => record.properties[key];
  }
  if (scope === "formula" || scope === "this") throw new Unsupported(`${scope}.* is not supported yet`);
  const object = compile(node.object);
  if (node.key) {
    const index = compile(node.key);
    return record => { const value = object(record), at = index(record); return Array.isArray(value) && typeof at === "number" ? value[at < 0 ? value.length + at : at] ?? null : plain(value) && typeof at === "string" ? value[at] ?? null : null; };
  }
  if (node.name === "length") return record => { const value = object(record); return typeof value === "string" || Array.isArray(value) ? value.length : null; };
  if (["year", "month", "day", "hour", "minute", "second"].includes(node.name)) return record => {
    const date = toDate(object(record));
    return date && { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds() }[node.name];
  };
  throw new Unsupported(`.${node.name} is not supported yet`);
}
function call(node) {
  const args = node.args.map(compile), callee = node.callee;
  if (callee.type === "name") {
    if (!globals.has(callee.name)) throw new Unsupported(`${callee.name}() is not supported yet`);
    switch (callee.name) {
      case "now": return () => new Date();
      case "today": return () => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate()); };
      case "date": return record => toDate(args[0]?.(record));
      case "number": return record => { const value = args[0]?.(record); return typeof value === "boolean" ? +value : value instanceof Date ? value.getTime() : toNumber(value); };
      case "list": return record => { const value = args[0]?.(record); return Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]; };
      case "if": return record => truthy(args[0]?.(record)) ? args[1]?.(record) ?? null : args[2]?.(record) ?? null;
    }
  }
  if (callee.type !== "member" || !callee.name) throw new Unsupported("only named functions can be called");
  const scope = callee.object.type === "name" ? callee.object.name : null;
  if (scope === "file") {
    if (callee.name === "hasTag") return record => args.some(arg => { const wanted = tagKey(arg(record)); return record.tagKeys.some(tag => tag === wanted || tag.startsWith(wanted + "/")); });
    if (callee.name === "inFolder") return record => {
      const folder = String(args[0]?.(record) ?? "").replace(/^\/+|\/+$/g, "");
      return !folder || record.path.normalize("NFC").toLowerCase().startsWith(folder.normalize("NFC").toLowerCase() + "/");
    };
    if (callee.name === "hasProperty") return record => Object.hasOwn(record.properties, String(args[0]?.(record) ?? ""));
    throw new Unsupported(`file.${callee.name}() is not supported yet`);
  }
  if (!methods.has(callee.name)) throw new Unsupported(`.${callee.name}() is not supported yet`);
  const object = compile(callee.object), name = callee.name;
  return record => method(name, object(record), args.map(arg => arg(record)));
}
function method(name, value, args) {
  const fold = item => typeof item === "string" ? item.normalize("NFC").toLowerCase() : item;
  const has = needle => Array.isArray(value) ? value.some(item => equal(item, needle)) : typeof value === "string" && typeof needle === "string" && value.includes(needle);
  switch (name) {
    case "contains": return has(args[0]);
    case "containsAll": return args.every(has);
    case "containsAny": return args.some(has);
    case "startsWith": return typeof value === "string" && typeof args[0] === "string" && value.startsWith(args[0]);
    case "endsWith": return typeof value === "string" && typeof args[0] === "string" && value.endsWith(args[0]);
    case "lower": return typeof value === "string" ? fold(value) : value ?? null;
    case "upper": return typeof value === "string" ? value.toUpperCase() : value ?? null;
    case "trim": return typeof value === "string" ? value.trim() : value ?? null;
    case "isEmpty": return empty(value);
    case "isTruthy": return truthy(value);
    case "toString": return text(value);
    case "date": { const date = toDate(value); return date && new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
  }
  return null;
}

// ---- filters -----------------------------------------------------------------------------------------------------
// Each node evaluates to true, false or null (not evaluated). Unsupported parts never hide rows: `and` ignores them,
// `or` keeps the row, `not` only excludes on a known true. The result is flagged incomplete so the view says so.
function compileFilter(filter, where, diagnostics, count = { nodes: 0 }) {
  if (filter === undefined || filter === null) return null;
  if (++count.nodes > baseLimits.filters) { diagnostics.push({ code: "filter-limit", where }); return () => null; }
  if (typeof filter === "string" || typeof filter === "number" || typeof filter === "boolean") {
    try { const run = compile(parseExpression(String(filter))); return record => truthy(run(record)); }
    catch (error) {
      if (!(error instanceof Unsupported)) throw error;
      diagnostics.push({ code: "filter", where, detail: String(filter), reason: error.message });
      return () => null;
    }
  }
  const keys = plain(filter) ? Object.keys(filter) : [];
  if (keys.length !== 1 || !["and", "or", "not"].includes(keys[0]) || !Array.isArray(filter[keys[0]])) {
    diagnostics.push({ code: "filter", where, detail: JSON.stringify(filter).slice(0, 200), reason: "expected and/or/not with a list" });
    return () => null;
  }
  const mode = keys[0], items = filter[mode].map(item => compileFilter(item, where, diagnostics, count)).filter(Boolean);
  if (mode === "and") return record => { let unknown = false; for (const item of items) { const value = item(record); if (value === false) return false; if (value === null) unknown = true; } return unknown ? null : true; };
  if (mode === "or") return record => { let unknown = false; for (const item of items) { const value = item(record); if (value === true) return true; if (value === null) unknown = true; } return unknown ? null : false; };
  return record => { let unknown = false; for (const item of items) { const value = item(record); if (value === true) return false; if (value === null) unknown = true; } return unknown ? null : true; };
}

// ---- base files --------------------------------------------------------------------------------------------------
export function parseBase(source) {
  const diagnostics = [];
  if (typeof source !== "string" || source.length > baseLimits.bytes) return { error: "too-large", views: [], diagnostics };
  let data;
  try { data = source.trim() ? parse(source, { maxAliasCount: 20, uniqueKeys: true, prettyErrors: false }) : {}; }
  catch (error) { return { error: "yaml", message: String(error?.message ?? error).split("\n")[0], views: [], diagnostics }; }
  if (data === null || data === undefined) data = {};
  if (!plain(data)) return { error: "shape", views: [], diagnostics };
  for (const key of Object.keys(data)) if (!topKeys.has(key)) diagnostics.push({ code: "key", detail: key });
  if (plain(data.formulas)) for (const name of Object.keys(data.formulas)) diagnostics.push({ code: "formula", detail: name });
  const labels = new Map();
  if (plain(data.properties)) for (const [id, config] of Object.entries(data.properties)) {
    if (plain(config) && typeof config.displayName === "string") labels.set(propertyKey(id), config.displayName);
  }
  const label = id => labels.get(propertyKey(id));
  const global = compileFilter(data.filters, "global", diagnostics);
  const declared = Array.isArray(data.views) ? data.views.slice(0, baseLimits.views) : [];
  if (Array.isArray(data.views) && data.views.length > baseLimits.views) diagnostics.push({ code: "view-limit" });
  if (data.views !== undefined && !Array.isArray(data.views)) diagnostics.push({ code: "views" });
  const views = (declared.length ? declared : [{ type: "table", name: "" }]).map((view, index) => {
    view = plain(view) ? view : {};
    const name = typeof view.name === "string" && view.name.trim() ? view.name.trim() : `View ${index + 1}`;
    const type = typeof view.type === "string" ? view.type : "table";
    if (!viewTypes.has(type)) diagnostics.push({ code: "view-type", view: name, detail: type });
    const groupId = plain(view.groupBy) ? view.groupBy.property : view.groupBy;
    const groupGet = typeof groupId === "string" ? propertyGetter(groupId) : null;
    if (groupId !== undefined && groupId !== null && !groupGet) diagnostics.push({ code: "group-by", view: name, detail: String(groupId) });
    const group = groupGet && { id: groupId, get: groupGet, descending: String(view.groupBy.direction).toUpperCase() === "DESC", order: Array.isArray(view.groupOrder) ? view.groupOrder.map(groupKey) : null };
    const summaries = new Map();
    for (const [id, summary] of plain(view.summaries) ? Object.entries(view.summaries) : []) {
      if (summary === null) continue;
      // A formula of the file's own wins over a built-in total of the same name, and formulas are not calculated.
      if (summaryNames.includes(summary) && !(plain(data.summaries) && Object.hasOwn(data.summaries, summary))) summaries.set(propertyKey(id), summary);
      else diagnostics.push({ code: "summary", view: name, detail: String(summary) });
    }
    const columns = [];
    for (const id of Array.isArray(view.order) && view.order.length ? view.order : ["file.name"]) {
      const get = typeof id === "string" ? propertyGetter(id) : null;
      if (get) columns.push({ id, label: label(id), get });
      // A declared formula column already has its "not calculated" notice.
      else if (!(typeof id === "string" && id.startsWith("formula.") && plain(data.formulas) && Object.hasOwn(data.formulas, id.slice(8)))) diagnostics.push({ code: "column", view: name, detail: String(id) });
    }
    const sort = [];
    for (const item of Array.isArray(view.sort) ? view.sort : []) {
      const get = plain(item) && typeof item.property === "string" ? propertyGetter(item.property) : null;
      if (get) sort.push({ id: item.property, get, descending: String(item.direction).toUpperCase() === "DESC" });
      else diagnostics.push({ code: "sort", view: name, detail: plain(item) ? String(item.property) : String(item) });
    }
    const limit = Number.isInteger(view.limit) && view.limit > 0 ? view.limit : null;
    if (view.limit !== undefined && limit === null) diagnostics.push({ code: "limit", view: name, detail: String(view.limit) });
    return { name, type: viewTypes.has(type) ? type : "table", declaredType: type, settings: { order: view.order, groupBy: view.groupBy, summaries: view.summaries }, columns, sort, limit, group, summaries, filter: compileFilter(view.filters, name, diagnostics), image: typeof view.image === "string" ? view.image : null };
  });
  return { views, diagnostics, labels: Object.fromEntries(labels), global };
}

// ---- notes -------------------------------------------------------------------------------------------------------
const fence = /^(?: {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm;
function bodyTags(body) {
  const visible = body.replace(fence, "").replace(/`[^`\n]*`/g, "");
  return [...visible.matchAll(/(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(match => match[2]);
}
const encoder = new TextEncoder();
// A row: file facts from the stamp, properties from YAML (missing key = undefined, written `null` = null), tags from
// front matter plus the body outside code. Notes with broken front matter keep file facts and get no properties.
export function noteRecord({ relative, content, modified, created }) {
  const path = String(relative).replaceAll("\\", "/"), name = path.split("/").at(-1) ?? path;
  let properties = {}, body = content, broken = false;
  try {
    const fm = frontmatter(content);
    body = fm.body;
    const values = fm.document.toJS({ maxAliasCount: 50 });
    if (plain(values)) properties = values;
  } catch { broken = true; }
  properties = Object.assign(Object.create(null), properties);
  const declared = [properties.tags, properties.tag].flat().flatMap(tag => typeof tag === "string" ? tag.split(/[\s,]+/) : []).map(tag => tag.replace(/^#/, "")).filter(Boolean);
  const tags = [...new Set([...declared, ...bodyTags(body)])];
  const time = seconds => { const value = Number(seconds); return Number.isFinite(value) && value > 0 ? new Date(value * 1000) : null; };
  return {
    path, name, basename: name.replace(/\.[^.]+$/, ""), folder: path.split("/").slice(0, -1).join("/"), ext: /\.([^./]+)$/.exec(name)?.[1] ?? "",
    size: encoder.encode(content).length, ctime: time(created), mtime: time(modified), properties, tags, tagKeys: tags.map(tagKey), broken,
  };
}

// Keeps one record per note and re-parses only notes whose text or stamp changed; deleted notes drop out.
export function createBaseIndex() {
  const entries = new Map();
  let list = null;
  return {
    update(notes) {
      const seen = new Set(), changed = [];
      for (const note of notes) {
        const relative = note.relative.replaceAll("\\", "/");
        seen.add(relative);
        const previous = entries.get(relative);
        if (previous && previous.content === note.content && previous.modified === note.modified && previous.created === note.created) continue;
        entries.set(relative, { content: note.content, modified: note.modified, created: note.created, record: noteRecord({ ...note, relative }) });
        changed.push(relative);
      }
      for (const relative of entries.keys()) if (!seen.has(relative)) { entries.delete(relative); changed.push(relative); }
      if (changed.length) list = null;
      return changed;
    },
    records() { return list ??= [...entries.values()].map(entry => entry.record); },
  };
}

const typeRank = value => value instanceof Date ? 1 : typeof value === "number" ? 0 : typeof value === "boolean" ? 2 : 3;
function compareValues(a, b) {
  const aEmpty = empty(a), bEmpty = empty(b);
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  const pair = ordered(a, b);
  if (pair && typeof pair[0] === "string") return collator.compare(pair[0], pair[1]);
  if (pair) return pair[0] < pair[1] ? -1 : pair[0] > pair[1] ? 1 : 0;
  return typeRank(a) - typeRank(b) || collator.compare(text(a), text(b));
}
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

// ---- groups and totals -------------------------------------------------------------------------------------------
export const summaryNames = ["Sum", "Average", "Median", "Min", "Max", "Range", "Stddev", "Earliest", "Latest", "Checked", "Unchecked", "Filled", "Empty", "Unique"];
// Values that sort as equal share a key: 4 and '4', or a date and its text. Letter case keeps groups apart.
function groupKey(value) {
  if (empty(value)) return "";
  const date = toDate(value), number = toNumber(value);
  return date ? `d${date.getTime()}` : number !== null ? `n${number}` : typeof value === "string" ? `s${value}` : `j${JSON.stringify(value)}`;
}
// Compensated, so many small decimals add up to the figure a person gets on paper; fifteen digits is what a double keeps.
function sum(numbers) {
  let total = 0, lost = 0;
  for (const number of numbers) { const next = total + number; lost += Math.abs(total) >= Math.abs(number) ? total - next + number : number - next + total; total = next; }
  return total + lost;
}
const tidy = number => Number(number.toPrecision(15));
const day = 86400000;
// One total over a column's values, or null when no value fits it. Range counts days when the column holds dates.
export function summarize(name, values) {
  const filled = values.filter(value => !empty(value)), count = value => ({ value });
  switch (name) {
    case "Filled": return count(filled.length);
    case "Empty": return count(values.length - filled.length);
    case "Unique": return count(new Set(filled.map(groupKey)).size);
    case "Checked": return count(values.filter(value => value === true).length);
    case "Unchecked": return count(values.filter(value => value === false).length);
  }
  const numbers = filled.map(toNumber).filter(value => value !== null).sort((a, b) => a - b);
  const dates = filled.map(toDate).filter(Boolean).sort((a, b) => a - b);
  if (name === "Earliest" || name === "Latest") return dates.length ? { value: name === "Earliest" ? dates[0] : dates.at(-1) } : null;
  if (name === "Range" && !numbers.length && dates.length) return { value: Math.round((dates.at(-1) - dates[0]) / day * 10) / 10, days: true };
  if (!numbers.length) return null;
  const middle = numbers.length >> 1, average = sum(numbers) / numbers.length;
  switch (name) {
    case "Sum": return { value: tidy(sum(numbers)) };
    case "Average": return { value: tidy(average) };
    case "Median": return { value: numbers.length % 2 ? numbers[middle] : tidy((numbers[middle - 1] + numbers[middle]) / 2) };
    case "Min": return { value: numbers[0] };
    case "Max": return { value: numbers.at(-1) };
    case "Range": return { value: tidy(numbers.at(-1) - numbers[0]) };
    // Every note is in the table, so this is the spread of the whole, not an estimate from a sample.
    case "Stddev": return { value: tidy(Math.sqrt(sum(numbers.map(number => (number - average) ** 2)) / numbers.length)) };
  }
  return null;
}
// What a cell holds, which decides how it is typed. A column's kind is the one its filled cells share.
export function valueKind(value) {
  if (empty(value)) return Array.isArray(value) ? "list" : "any";
  if (typeof value === "boolean" || typeof value === "number") return typeof value;
  if (Array.isArray(value)) return "list";
  if (toDate(value)) return /\d:\d/.test(text(value)) ? "datetime" : "date";
  return typeof value === "string" ? "text" : "other";
}
export function columnKind(values) {
  let kind = "any";
  for (const value of values) {
    const own = toNumber(value) !== null ? "number" : valueKind(value);
    if (own === "any" || own === kind) continue;
    if (kind !== "any") return "text";
    kind = own;
  }
  return kind;
}

function matching(base, view, records) {
  let unknown = false;
  const matched = [];
  for (const record of records) {
    const results = [base.global?.(record), view.filter?.(record)];
    if (results.includes(false)) continue;
    if (results.includes(null)) unknown = true;
    matched.push(record);
  }
  return { matched, unknown };
}
const viewOf = (base, name) => base.views.find(item => item.name === name) ?? base.views[0];

// The properties a view could show: those of its notes, the most used first, then the facts of the file.
export function baseFields(base, viewName, records) {
  const { matched } = matching(base, viewOf(base, viewName), records), found = new Map();
  for (const record of matched) for (const [name, value] of Object.entries(record.properties)) { if (!found.has(name)) found.set(name, []); found.get(name).push(value); }
  return [
    ...[...found].sort((a, b) => b[1].length - a[1].length || collator.compare(a[0], b[0])).map(([name, values]) => ({ id: /^(?:note|file|formula|this)(?:\.|$)/.test(name) ? `note.${name}` : name, kind: columnKind(values) })),
    ...["name", "folder", "tags", "size", "ctime", "mtime"].map(name => ({ id: `file.${name}`, kind: name === "size" ? "number" : name === "tags" ? "list" : /time/.test(name) ? "date" : "text" })),
  ].map(field => ({ ...field, label: base.labels[propertyKey(field.id)] }));
}

// Runs one view over the records: global and view filters, stable typed sort with the vault path as the last key,
// then the view's limit, then its groups. Totals cover every note of the view, the ones past the drawing cap too.
// Rows carry raw values for the renderer plus their display text.
export function evaluateBase(base, viewName, records) {
  const view = viewOf(base, viewName);
  if (!view) return { view: null, columns: [], kinds: [], rows: [], total: 0, incomplete: false };
  const { matched, unknown } = matching(base, view, records);
  const keyed = matched.map(record => ({ record, keys: view.sort.map(item => item.get(record)) }));
  keyed.sort((a, b) => {
    for (let index = 0; index < view.sort.length; index++) {
      const order = compareValues(a.keys[index], b.keys[index]);
      if (order) return view.sort[index].descending && !empty(a.keys[index]) && !empty(b.keys[index]) ? -order : order;
    }
    return byPath(a.record, b.record);
  });
  let kept = keyed.slice(0, view.limit ?? Infinity).map(item => item.record), groups;
  if (view.group) {
    const found = new Map();
    for (const record of kept) {
      const value = view.group.get(record), key = groupKey(value);
      if (!found.has(key)) found.set(key, { value: empty(value) ? null : value, key, members: [] });
      found.get(key).members.push(record);
    }
    const order = view.group.order;
    groups = order ? [...new Set(order)].flatMap(key => found.get(key) ?? [])
      : [...found.values()].sort((a, b) => compareValues(a.value, b.value) * (view.group.descending && a.key && b.key ? -1 : 1));
    kept = groups.flatMap(group => group.members);
  }
  const totals = members => view.columns.map(column => {
    const name = view.summaries.get(propertyKey(column.id)), found = name && summarize(name, members.map(column.get));
    return found ? { name, ...found, text: text(found.value) } : null;
  });
  const totalled = view.columns.some(column => view.summaries.has(propertyKey(column.id)));
  const columns = view.columns.map(({ id, label }) => ({ id, label }));
  let room = baseLimits.rows;
  const shown = kept.slice(0, room);
  const rows = shown.map(record => ({ path: record.path, name: record.basename, ...(record.broken ? { broken: true } : {}), values: view.columns.map(column => { const value = column.get(record); return { value: value ?? null, text: text(value) }; }) }));
  return {
    view: view.name, type: view.type, columns, kinds: view.columns.map(column => columnKind(kept.map(column.get))), rows,
    ...(groups ? { groups: groups.map(({ value, members }) => { const drawn = Math.min(room, members.length); room -= drawn; return { value, text: text(value), count: members.length, drawn, ...(totalled ? { totals: totals(members) } : {}) }; }) } : {}),
    ...(totalled ? { totals: totals(kept) } : {}),
    total: matched.length, limited: shown.length < matched.length,
    incomplete: unknown || base.diagnostics.some(item => (item.code === "filter" || item.code === "filter-limit") && (item.where === "global" || item.where === view.name)),
  };
}

export const baseFile = relative => /\.base$/i.test(String(relative ?? ""));
