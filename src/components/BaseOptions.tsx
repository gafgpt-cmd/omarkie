import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { setBaseView } from "../../shared/base-edit.mjs";
import { propertyKey, type BaseSettings, type ValueKind } from "../../shared/bases.mjs";
import { columnLabel, totalLabel, type BaseState } from "../editor/bases";
import { t } from "../i18n";

const numbers = ["Sum", "Average", "Median", "Min", "Max", "Range", "Stddev"], dates = ["Earliest", "Latest", "Range"], general = ["Filled", "Empty", "Unique"];
const totalsFor = (kind: ValueKind) => [...kind === "number" || kind === "any" ? numbers : kind === "date" || kind === "datetime" ? dates : kind === "boolean" ? ["Checked", "Unchecked"] : [], ...general];
const reserved = /^(?:note|file|formula|this)(?:\.|$)/, map = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
const order = (settings: BaseSettings) => Array.isArray(settings.order) && settings.order.length ? settings.order as unknown[] : ["file.name"];
const sameColumn = (a: unknown, b: string) => typeof a === "string" && propertyKey(a) === propertyKey(b);

// What the shown view lists: its columns, a total for each, and the property its notes are grouped by.
export function BaseOptions({ state, fresh, change }: { state: BaseState; fresh: boolean; change(patch: (settings: BaseSettings) => Parameters<typeof setBaseView>[2]): void }) {
  const [typed, setTyped] = useState(""), [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null), id = useId();
  useEffect(() => { if (fresh) field.current?.focus(); }, [fresh]);
  const { columns, kinds } = state.result!, settings = state.settings ?? {}, fields = useMemo(() => state.fields?.() ?? [], [state]);
  const summaries = map(settings.summaries), group = typeof settings.groupBy === "string" ? { property: settings.groupBy } : map(settings.groupBy);
  const grouped = typeof group.property === "string" ? group.property : "", descending = String(group.direction).toUpperCase() === "DESC";
  const free = fields.filter(item => !columns.some(column => sameColumn(column.id, item.id)));
  const total = (column: string) => { const key = Object.keys(summaries).find(key => sameColumn(key, column)), name = key && summaries[key]; return typeof name === "string" ? name : ""; };
  const setTotal = (column: string, name: string) => change(settings => {
    const next = Object.fromEntries(Object.entries(map(settings.summaries)).filter(([key]) => !sameColumn(key, column)));
    if (name) next[column] = name;
    return { summaries: Object.keys(next).length ? next : undefined };
  });
  const remove = (column: string) => change(settings => ({ order: order(settings).filter(item => !sameColumn(item, column)) }));
  const setGroup = (property: string, direction: string) => change(() => ({ groupBy: property ? { property, direction } : undefined, groupOrder: undefined }));
  function add() {
    const name = typed.trim(), like = name.toLowerCase();
    if (!name) return;
    const match = (test: (label: string) => boolean) => [...free, ...columns].find(item => test(columnLabel(item)) || test(propertyKey(item.id)));
    const column = (match(label => label === name) ?? match(label => label.toLowerCase() === like))?.id ?? (reserved.test(name) ? `note.${name}` : name);
    if (columns.some(item => sameColumn(item.id, column))) { setError(t("This column is already shown.")); return; }
    if (["__proto__", "constructor", "prototype"].includes(propertyKey(column))) { setError(t("A property cannot have this name.")); return; }
    change(settings => ({ order: [...order(settings).filter(item => !sameColumn(item, column)), column] }));
    setTyped(""); setError("");
  }
  return <section className="base-options" aria-label={t("Columns and groups")}>
    <div className="base-options-columns">
      <div className="base-options-head" aria-hidden="true"><span>{t("Column")}</span><span>{t("Total")}</span></div>
      {columns.map((column, at) => {
        const label = columnLabel(column), chosen = total(column.id), choices = totalsFor(kinds[at]);
        return <div className="base-option" key={`${column.id} ${at}`}>
          <span className="base-option-name">{label}</span>
          <select aria-label={t("Total of {{column}}", { column: label })} value={chosen} onChange={event => setTotal(column.id, event.target.value)}>
            <option value="">{t("None")}</option>
            {[...choices, ...chosen && !choices.includes(chosen) ? [chosen] : []].map(name => <option key={name} value={name}>{totalLabel(name)}</option>)}
          </select>
          {columns.length > 1 && <button type="button" className="icon-button" aria-label={t("Remove column {{column}}", { column: label })} title={t("Remove column {{column}}", { column: label })} onClick={() => remove(column.id)}><X size={14} /></button>}
        </div>;
      })}
      <form className="base-add" onSubmit={event => { event.preventDefault(); add(); }}>
        <input ref={field} aria-label={t("Add a column")} placeholder={t("Add a column")} list={`${id}-fields`} maxLength={200} value={typed} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} onChange={event => { setTyped(event.target.value); setError(""); }} />
        <datalist id={`${id}-fields`}>{free.map(item => <option key={item.id} value={columnLabel(item)} />)}</datalist>
        <button type="submit" className="base-button" disabled={!typed.trim()}>{t("Add")}</button>
      </form>
      {error && <p id={`${id}-error`} className="form-error" role="alert">{error}</p>}
    </div>
    <div className="base-options-group">
      <label><span>{t("Group by")}</span><select value={grouped} onChange={event => setGroup(event.target.value, descending ? "DESC" : "ASC")}>
        <option value="">{t("None")}</option>
        {[...fields, ...grouped && !fields.some(item => item.id === grouped) ? [{ id: grouped }] : []].map(item => <option key={item.id} value={item.id}>{columnLabel(item)}</option>)}
      </select></label>
      {grouped && <label><span>{t("Group order")}</span><select value={descending ? "DESC" : "ASC"} onChange={event => setGroup(grouped, event.target.value)}><option value="ASC">{t("Ascending")}</option><option value="DESC">{t("降序")}</option></select></label>}
    </div>
  </section>;
}
