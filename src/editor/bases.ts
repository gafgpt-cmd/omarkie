// Bases: loads a `.base` file and the vault notes it lists, keeps one incremental index, and draws a view.
// Drawing never writes; a changed value is handed to `edits`, which only the Base's own window passes.
// Notes come from the embed source, so drafts, file stamps and cached text are shared with section embeds.
import { baseFields, cellText, createBaseIndex, editableProperty, evaluateBase, parseBase, type BaseDiagnostic, type BaseField, type BaseResult, type BaseSettings, type BaseTotal, type ParsedBase, type ValueKind } from "../../shared/bases.mjs";
import { vaultFiles, vaultNotes } from "./embeds.ts";
import { inputKind, openField } from "./base-cells.ts";
import { t } from "../i18n.ts";

export type BaseState = {
  relative: string;
  error?: "missing" | "too-large" | "yaml" | "shape";
  message?: string;
  views: { name: string; type: string }[];
  result?: BaseResult;
  // The shown view's place in the file, its settings as written, and what its columns could be.
  at?: number;
  settings?: BaseSettings;
  fields?: () => BaseField[];
  diagnostics: BaseDiagnostic[];
  unread: number;
  missingView?: string;
};

const index = createBaseIndex(), parsed = new Map<string, { text: string; base: ParsedBase }>();
const note = /\.(?:md|markdown|mdown)$/i;

export async function loadBase(relative: string, view?: string): Promise<BaseState> {
  const [file] = await vaultNotes([relative]);
  if (!file) return { relative, error: "missing", views: [], diagnostics: [], unread: 0 };
  let entry = parsed.get(relative);
  if (entry?.text !== file.content) parsed.set(relative, entry = { text: file.content, base: parseBase(file.content) });
  const base = entry.base;
  if (base.error) return { relative, error: base.error, message: base.message, views: [], diagnostics: [], unread: 0 };
  const listed = vaultFiles().filter(item => note.test(item.relative)), stamps = new Map(listed.map(item => [item.relative, item]));
  const notes = await vaultNotes(listed.map(item => item.relative));
  index.update(notes.map(item => ({ ...item, modified: stamps.get(item.relative)?.modified, created: stamps.get(item.relative)?.created })));
  const records = index.records(), result = evaluateBase(base, view ?? "", records), at = base.views.findIndex(item => item.name === result.view);
  const shown = (item: BaseDiagnostic) => !item.view && (!item.where || item.where === "global" || item.where === result.view) || item.view === result.view;
  const missingView = view && !base.views.some(item => item.name === view) ? view : undefined;
  return { relative, views: base.views.map(item => ({ name: item.name, type: item.declaredType })), result, at, settings: base.views[at]?.settings, fields: () => baseFields(base, result.view ?? "", records), diagnostics: base.diagnostics.filter(shown), unread: listed.length - notes.length, missingView };
}

const fileLabels: Record<string, string> = { "file.name": "Name", "file.basename": "Name", "file.path": "Path", "file.folder": "Folder", "file.ext": "Extension", "file.size": "Size", "file.ctime": "Created", "file.mtime": "Modified", "file.tags": "Tags" };
export const columnLabel = (column: { id: string; label?: string }) => column.label ?? (fileLabels[column.id] ? t(fileLabels[column.id]) : column.id.replace(/^note\./, ""));

export function diagnosticText(item: BaseDiagnostic) {
  const detail = item.detail ?? "";
  switch (item.code) {
    case "key": return t("Unknown setting \"{{name}}\" is kept in the file but ignored.", { name: detail });
    case "formula": return t("Formula \"{{name}}\" is not calculated.", { name: detail });
    case "summary": return t("Total \"{{name}}\" is not calculated.", { name: detail });
    case "view-type": return t("\"{{type}}\" views are shown as a table.", { type: detail });
    case "group-by": return t("Grouping by \"{{name}}\" is not supported; rows are shown ungrouped.", { name: detail });
    case "column": return t("Column \"{{name}}\" is not supported and is hidden.", { name: detail });
    case "sort": return t("Sort by \"{{name}}\" is not supported and is skipped.", { name: detail });
    case "limit": return t("Limit \"{{value}}\" is not a positive whole number and is ignored.", { value: detail });
    case "filter": return t("Filter not applied: {{filter}} ({{reason}})", { filter: detail, reason: item.reason ?? "" });
    case "filter-limit": return t("Too many filter conditions; the rest are not applied.");
    case "views": return t("\"views\" must be a list; showing one default table.");
    case "view-limit": return t("Only the first 64 views are shown.");
    default: return item.code;
  }
}

export function errorText(state: BaseState) {
  switch (state.error) {
    case "missing": return t("This base could not be read.");
    case "too-large": return t("This base is too large to open (256 KB limit).");
    case "yaml": return t("This base has invalid YAML: {{message}}", { message: state.message ?? "" });
    case "shape": return t("This base must be a YAML mapping.");
    default: return "";
  }
}

const missingViewText = (state: BaseState) => t("View \"{{name}}\" not found; showing \"{{shown}}\".", { name: state.missingView!, shown: state.result!.view ?? "" });
const countText = (result: BaseResult) => result.limited ? t("Showing {{shown}} of {{total}} notes", { shown: result.rows.length, total: result.total }) : t("Notes: {{total}}", { total: result.total });
// What the drawn view leaves out, said beside it.
function remarks(state: BaseState) {
  return [
    ...(state.result!.incomplete ? [{ text: t("Some filters are not supported, so this view may list extra notes."), role: "alert" as const }] : []),
    ...state.diagnostics.map(item => ({ text: diagnosticText(item), role: "note" as const })),
    ...(state.unread ? [{ text: t("Notes that could not be read: {{unread}}", { unread: state.unread }), role: "note" as const }] : []),
  ];
}

const yesNo = (value: boolean) => value ? t("Yes") : t("No");
const groupText = (group: { value: unknown; text: string }) => typeof group.value === "boolean" ? yesNo(group.value) : group.text || t("No value");
const totalLabels: Record<string, () => string> = {
  Sum: () => t("Sum"), Average: () => t("Average"), Median: () => t("Median"), Min: () => t("Lowest"), Max: () => t("Highest"), Range: () => t("Range"), Stddev: () => t("Standard deviation"),
  Earliest: () => t("Earliest"), Latest: () => t("Latest"), Checked: () => t("Ticked"), Unchecked: () => t("Not ticked"), Filled: () => t("Filled"), Empty: () => t("Empty"), Unique: () => t("Different values"),
};
export const totalLabel = (name: string) => totalLabels[name]?.() ?? name;
// A computed figure is rounded to read; a sum or an extreme is exact, since it is checked against the notes.
function totalText(total: BaseTotal) {
  if (total.days) return t("{{count}} days", { count: total.value as number });
  if (typeof total.value !== "number" || !["Average", "Stddev"].includes(total.name)) return total.text;
  return String(Number(Math.abs(total.value) >= 1 ? total.value.toFixed(2) : total.value.toPrecision(3)));
}
// The view's notes under their group; one unnamed group when it has none. Groups past the drawing cap are left out.
function sections(result: BaseResult) {
  if (!result.groups) return [{ group: undefined, rows: result.rows }];
  let from = 0;
  return result.groups.filter(group => group.drawn).map(group => ({ group, rows: result.rows.slice(from, from += group.drawn) }));
}

// The view as a Markdown table, cards too, for exports that carry text. Another view than the one asked for is no answer.
export function baseMarkdown(state: BaseState): { markdown: string } | { reason: string } {
  if (state.error) return { reason: errorText(state) };
  if (state.missingView) return { reason: missingViewText(state) };
  const result = state.result!, escape = (text: string) => text.replace(/\s*\n\s*/g, " ").replace(/[\\`*_{}[\]<>()#!|$~^=@:&"'+.-]/g, "\\$&");
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const text = (id: string, name: string, item: { value: unknown; text: string }) => typeof item.value === "boolean" ? yesNo(item.value) : isName(id) ? name : item.text;
  const totals = (list?: (BaseTotal | null)[], name = "") => list?.some(Boolean) ? [line(list.map((total, at) => total ? `*${escape(`${totalLabel(total.name)}: ${totalText(total)}`)}*` : at ? "" : name && `**${escape(name)}**`))] : [];
  const table = [
    line(result.columns.map(column => escape(columnLabel(column)))), line(result.columns.map(() => "---")),
    ...sections(result).flatMap(({ group, rows }) => [
      ...(group ? [line(result.columns.map((_, at) => at ? "" : `**${escape(groupText(group))}** \\(${group.count}\\)`))] : []),
      ...rows.map(row => line(row.values.map((item, at) => escape(text(result.columns[at].id, row.name, item))))),
      ...totals(group?.totals),
    ]),
    ...totals(result.totals, result.groups ? t("Totals") : ""),
  ].join("\n");
  return { markdown: [...remarks(state).map(item => escape(item.text)), result.rows.length ? table : escape(t("No notes match this view.")), escape(countText(result))].join("\n\n") };
}

const isName = (id: string) => id === "file.name" || id === "file.basename";
const isEmpty = (value: unknown) => value === null || value === undefined || value === "" || Array.isArray(value) && !value.length;

export type BaseEdits = {
  commit(path: string, property: string, before: unknown, value: unknown): void;
  // A field is open: a redraw now would take it away.
  editing(open: boolean): void;
};

// A value's content. In a yes/no column an empty cell that can be typed shows the box a click would tick.
function fill(host: HTMLElement, value: unknown, text: string, kind: ValueKind | null) {
  host.classList.toggle("base-number", typeof value === "number");
  if (typeof value !== "boolean" && kind !== "boolean") { host.textContent = text; return; }
  const box = document.createElement("input");
  box.type = "checkbox"; box.checked = value === true; box.indeterminate = typeof value !== "boolean"; box.disabled = !kind; box.tabIndex = -1;
  box.setAttribute("aria-label", typeof value === "boolean" ? yesNo(value) : t("No value"));
  host.replaceChildren(box);
}

function totalCells(totals: (BaseTotal | null)[], kinds: ValueKind[], tag: string) {
  return totals.map((total, at) => {
    const cell = document.createElement(tag);
    if (!total) return cell;
    const name = document.createElement("span");
    name.className = "base-total-name"; name.textContent = totalLabel(total.name);
    cell.append(name, ` ${totalText(total)}`);
    if (kinds[at] === "number") cell.className = "base-number";
    return cell;
  });
}
function totalRow(totals: (BaseTotal | null)[], kinds: ValueKind[], label: string) {
  const row = document.createElement("tr");
  row.className = "base-total"; row.setAttribute("aria-label", label); row.append(...totalCells(totals, kinds, "td"));
  return row;
}
function groupHeading(group: { value: unknown; text: string; count: number }) {
  const name = document.createElement("span"), count = document.createElement("span");
  name.className = "base-group-name"; name.textContent = groupText(group);
  count.className = "base-group-count"; count.textContent = t("Notes: {{total}}", { total: group.count });
  return [name, count];
}
type Draw = (host: HTMLElement, row: BaseResult["rows"][number], at: number) => void;

function table(result: BaseResult, draw: Draw) {
  const element = document.createElement("table"), head = document.createElement("tr"), thead = document.createElement("thead");
  element.className = "base-table";
  element.setAttribute("aria-label", result.view ?? "");
  result.columns.forEach((column, at) => {
    const th = document.createElement("th"); th.scope = "col"; th.textContent = columnLabel(column);
    const values = result.rows.map(row => row.values[at].value).filter(value => value !== null && value !== undefined && value !== "");
    if (values.length && values.every(value => typeof value === "number")) th.className = "base-number";
    head.append(th);
  });
  thead.append(head); element.append(thead);
  for (const { group, rows } of sections(result)) {
    const body = document.createElement("tbody");
    if (group) {
      const row = document.createElement("tr"), th = document.createElement("th");
      row.className = "base-group"; th.scope = "rowgroup"; th.colSpan = result.columns.length; th.append(...groupHeading(group));
      row.append(th); body.append(row);
    }
    for (const row of rows) {
      const tr = document.createElement("tr");
      tr.dataset.path = row.path; tr.className = "base-row";
      row.values.forEach((_, at) => { const td = document.createElement("td"); draw(td, row, at); tr.append(td); });
      body.append(tr);
    }
    if (group?.totals?.some(Boolean)) body.append(totalRow(group.totals, result.kinds, t("Totals for {{group}}", { group: groupText(group) })));
    element.append(body);
  }
  if (result.totals?.some(Boolean)) {
    const foot = document.createElement("tfoot"), row = totalRow(result.totals, result.kinds, t("Totals"));
    if (result.groups && !result.totals[0]) row.cells[0].textContent = t("Totals");
    foot.append(row); element.append(foot);
  }
  return element;
}

// Cards: the note name as title, every other column as a label/value pair. Empty values are left out.
function cards(result: BaseResult, draw: Draw) {
  const totals = (list: (BaseTotal | null)[] | undefined, label: string) => {
    if (!list?.some(Boolean)) return [];
    const facts = document.createElement("dl");
    facts.className = "base-card-totals"; facts.setAttribute("aria-label", label);
    totalCells(list, result.kinds, "dd").forEach((value, at) => {
      if (!list[at]) return;
      const term = document.createElement("dt"), pair = document.createElement("div");
      term.textContent = columnLabel(result.columns[at]); pair.append(term, value); facts.append(pair);
    });
    return [facts];
  };
  const parts = sections(result).flatMap(({ group, rows }) => {
    const items = document.createElement("ul");
    items.className = "base-cards"; items.setAttribute("aria-label", group ? groupText(group) : result.view ?? "");
    for (const row of rows) {
      const card = document.createElement("li"), title = document.createElement("span"), facts = document.createElement("dl");
      card.className = "base-card base-row"; card.dataset.path = row.path;
      title.className = "base-card-title"; title.textContent = row.name;
      row.values.forEach((item, at) => {
        if (isName(result.columns[at].id) || isEmpty(item.value)) return;
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = columnLabel(result.columns[at]);
        draw(value, row, at); facts.append(term, value);
      });
      card.append(title);
      if (facts.childElementCount) card.append(facts);
      items.append(card);
    }
    if (!group) return [items];
    const heading = document.createElement("div");
    heading.className = "base-group"; heading.setAttribute("role", "heading"); heading.setAttribute("aria-level", "3"); heading.append(...groupHeading(group));
    return [heading, items, ...totals(group.totals, t("Totals for {{group}}", { group: groupText(group) }))];
  });
  const element = document.createElement("div");
  const whole = totals(result.totals, t("Totals"));
  if (result.groups && whole.length) {
    const heading = document.createElement("div"), name = document.createElement("span");
    heading.className = "base-group"; heading.setAttribute("role", "heading"); heading.setAttribute("aria-level", "3");
    name.className = "base-group-name"; name.textContent = t("Totals"); heading.append(name); parts.push(heading);
  }
  element.append(...parts, ...whole);
  return element;
}

// Draws notices, the table or cards and the row count into `container`. Rows open their note on click; in the
// dialog Enter/Space open too and arrows, Home and End move, one tab stop for the whole view. Embeds in a note keep
// rows out of the tab order: Ctrl/Cmd+Enter on the line opens the full view instead.
// With `edits`, a click on a property's value types into it. By keyboard, Right (F2 in cards) goes from the row to its
// values, where Enter types, Tab saves and goes on, and Left leads back to the row.
export function renderBase(container: HTMLElement, state: BaseState, open: (relative: string) => void, embedded = false, edits?: BaseEdits) {
  const parts: HTMLElement[] = [];
  const notice = (text: string, role: "alert" | "note") => { const line = document.createElement("p"); line.className = `base-notice base-notice-${role}`; line.setAttribute("role", role); line.textContent = text; parts.push(line); };
  if (state.error) { notice(errorText(state), "alert"); container.replaceChildren(...parts); return; }
  const result = state.result!, typed = new Map<HTMLElement, { kind: ValueKind; change(value: unknown): void; value(): unknown; label: string }>();
  if (state.missingView) notice(missingViewText(state), "alert");
  for (const item of remarks(state)) notice(item.text, item.role);
  const view = (result.type === "cards" ? cards : table)(result, (host, row, at) => {
    const { id } = result.columns[at], property = edits && !row.broken ? editableProperty(id) : null;
    if (isName(id)) { host.textContent = row.name; host.className = "base-name"; return; }
    const kindNow = () => property === null ? null : inputKind(row.values[at].value, result.kinds[at]), kind = kindNow();
    fill(host, row.values[at].value, row.values[at].text, kind);
    if (!kind || property === null) return;
    const label = columnLabel(result.columns[at]);
    host.dataset.column = id; host.tabIndex = -1; host.title = t("Edit {{property}}", { property: label });
    typed.set(host, {
      get kind() { return kindNow() ?? kind; }, label, value: () => row.values[at].value,
      change: value => {
        const before = row.values[at].value;
        // Shown at once; the notes are read again when the write lands, which also moves the row and its totals.
        row.values[at] = { value, text: cellText(value) };
        edits!.commit(row.path, property, before, value);
      },
    });
  });
  const rows = [...view.querySelectorAll<HTMLElement>(".base-row")], cells = [...typed.keys()];
  const rowOf = (target: EventTarget | null) => (target as Element).closest<HTMLElement>("[data-path]"), cellOf = (target: EventTarget | null) => (target as Element).closest<HTMLElement>("[data-column]");
  rows.forEach((row, at) => {
    row.title = t("Open {{note}}", { note: row.dataset.path! });
    row.setAttribute("aria-label", t("Open {{note}}", { note: row.dataset.path! }));
    if (!embedded) row.tabIndex = at ? -1 : 0;
  });
  const focusRow = (to?: HTMLElement) => { if (!to) return; rows.forEach(row => { row.tabIndex = -1; }); to.tabIndex = 0; to.focus(); };
  const focusCell = (to: HTMLElement) => { const row = rowOf(to)!; rows.forEach(item => { item.tabIndex = item === row ? 0 : -1; }); to.focus(); };
  function type(host: HTMLElement) {
    const cell = typed.get(host)!, kind = cell.kind, value = cell.value(), redraw = () => fill(host, cell.value(), cellText(cell.value()), cell.kind);
    focusCell(host);
    if (kind === "boolean") { cell.change(value !== true); redraw(); return; }
    edits!.editing(true);
    openField(host, value, kind, cell.label, ({ changed, value: next, step, stay }) => {
      if (changed) cell.change(next);
      redraw();
      const to = step ? cells[cells.indexOf(host) + step] : undefined;
      if (stay) focusCell(to ?? host);
      if (to && typed.get(to)!.kind !== "boolean") type(to); else edits!.editing(false);
    });
  }
  view.addEventListener("click", event => {
    if ((event.target as Element).closest(".base-field")) return;
    const cell = cellOf(event.target), row = rowOf(event.target);
    if (cell && typed.has(cell)) { if (event.target !== cell) event.preventDefault(); type(cell); }
    else if (row) open(row.dataset.path!);
  });
  if (!embedded) view.addEventListener("keydown", event => {
    const row = rowOf(event.target), cell = cellOf(event.target), key = event.key;
    if (!row || (event.target as Element).closest(".base-field") || event.altKey || event.ctrlKey || event.metaKey) return;
    const own = cells.filter(item => row.contains(item)), at = rows.indexOf(row), spread = result.type === "cards";
    if (cell) {
      const beside = own.indexOf(cell) + (key === "ArrowRight" || spread && key === "ArrowDown" ? 1 : key === "ArrowLeft" || spread && key === "ArrowUp" ? -1 : 0), next = own[beside];
      if (key === "Enter" || key === " " || key === "F2") type(cell);
      else if (next && next !== cell) focusCell(next);
      else if (beside < 0) focusRow(row);
      else if (!spread && (key === "ArrowDown" || key === "ArrowUp")) {
        const below = cells.find(item => item.dataset.column === cell.dataset.column && rowOf(item) === rows[at + (key === "ArrowDown" ? 1 : -1)]);
        if (below) focusCell(below);
      } else if (!["ArrowRight", "Home", "End"].includes(key)) return;
    } else if (key === "Enter" || key === " ") open(row.dataset.path!);
    else if (own.length && (key === "F2" || key === "ArrowRight" && !spread)) focusCell(own[0]);
    else if (key === "ArrowDown" || key === "ArrowRight") focusRow(rows[at + 1]);
    else if (key === "ArrowUp" || key === "ArrowLeft") focusRow(rows[at - 1]);
    else if (key === "Home") focusRow(rows[0]);
    else if (key === "End") focusRow(rows.at(-1));
    else return;
    event.preventDefault();
  });
  if (rows.length) parts.push(view);
  else notice(t("No notes match this view."), "note");
  const count = document.createElement("p");
  count.className = "base-count"; count.setAttribute("role", "status");
  count.textContent = countText(result);
  parts.push(count);
  const active = container.contains(document.activeElement) ? document.activeElement : null, focused = active && rowOf(active)?.dataset.path, column = active && cellOf(active)?.dataset.column;
  container.replaceChildren(...parts);
  const again = focused && !embedded ? rows.find(row => row.dataset.path === focused) : undefined;
  if (again) { const cell = cells.find(item => rowOf(item) === again && item.dataset.column === column); if (cell) focusCell(cell); else focusRow(again); }
}
