// Typing a value into a cell of a Base: the field that fits the value, and the value the field then holds.
import { valueKind, type ValueKind } from "../../shared/bases.mjs";
import { t } from "../i18n.ts";

const scalar = (item: unknown) => typeof item === "number" || typeof item === "boolean" || typeof item === "string" && !/[\r\n]/.test(item);
const wholeDate = /^\d{4}-\d\d-\d\d$/, wholeTime = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?$/;

// How a cell is typed: by its own value, else by the values around it. Null when no field could hold the value whole.
export function inputKind(value: unknown, column: ValueKind): ValueKind | null {
  const own = valueKind(value);
  if (own === "other" || Array.isArray(value) && !value.every(scalar)) return null;
  if (own === "any") return column === "other" ? "text" : column;
  if (own === "date" && !wholeDate.test(String(value)) || own === "datetime" && !wholeTime.test(String(value))) return "text";
  return own;
}

export function readField(typed: string, kind: ValueKind, value: unknown): unknown {
  if (kind === "list") {
    const before = Array.isArray(value) ? value : [], numbers = before.length > 0 && before.every(item => typeof item === "number");
    return typed.split("\n").map(line => line.trim()).filter(Boolean).map(line => before.find(item => String(item).trim() === line) ?? (numbers && String(Number(line)) === line ? Number(line) : line));
  }
  if (typed === "") return null;
  if (kind === "number") return Number(typed);
  if (kind === "datetime") return typeof value === "string" && value.includes(" ") ? typed.replace("T", " ") : typed;
  // Nothing around the cell says what it holds, so a plain figure or true/false is taken for one; 007 stays text.
  if (kind === "any") return typed === "true" ? true : typed === "false" ? false : typed !== "NaN" && !/Infinity/.test(typed) && String(Number(typed)) === typed ? Number(typed) : typed;
  return typed;
}

export type CellResult = { changed: boolean; value?: unknown; step: number; stay: boolean };

// Puts the field into `cell` until it is saved (Enter, Tab, or a click elsewhere) or left (Escape).
export function openField(cell: HTMLElement, value: unknown, kind: ValueKind, label: string, finish: (result: CellResult) => void) {
  const long = kind === "list" || typeof value === "string" && /[\r\n]/.test(value);
  const field = document.createElement(long ? "textarea" : "input");
  const initial = Array.isArray(value) ? value.join("\n") : kind === "datetime" ? String(value ?? "").replace(" ", "T") : String(value ?? "");
  field.className = "base-field"; field.setAttribute("aria-label", label);
  if (field instanceof HTMLInputElement) {
    field.type = kind === "number" || kind === "date" ? kind : kind === "datetime" ? "datetime-local" : "text";
    if (kind === "number") field.step = "any";
    if (kind === "datetime") field.step = "1";
  } else {
    field.rows = Math.min(8, Math.max(2, initial.split("\n").length + 1));
    if (kind === "list") field.placeholder = t("One item per line");
  }
  field.value = initial;
  const shown = field.value;
  let open = true;
  const end = (result: CellResult) => {
    if (!open) return;
    open = false;
    window.removeEventListener("keydown", keyboard, true);
    finish(result);
  };
  const save = (step: number, stay: boolean) => {
    const whole = kind === "number" && /^-?\d+$/.test(field.value) && !Number.isSafeInteger(Number(field.value));
    field.setCustomValidity(whole ? t("This number is too long to keep exactly.") : "");
    if (field.validity.badInput || whole) {
      if (stay) field.reportValidity(); else end({ changed: false, step: 0, stay });
      return;
    }
    end({ changed: field.value !== shown, value: readField(field.value, kind, value), step, stay });
  };
  // Ahead of the dialog, which closes on Escape and moves on Tab.
  const keyboard = (event: KeyboardEvent) => {
    if (event.target !== field || event.isComposing) return;
    const leave = event.key === "Escape", next = event.key === "Tab", enter = event.key === "Enter" && (!long || event.ctrlKey || event.metaKey);
    if (!leave && !next && !enter) return;
    event.preventDefault(); event.stopPropagation();
    if (leave) end({ changed: false, step: 0, stay: true }); else save(next ? event.shiftKey ? -1 : 1 : 0, true);
  };
  window.addEventListener("keydown", keyboard, true);
  // The window losing focus blurs the field too, but leaves it the active element.
  field.addEventListener("blur", () => { if (document.activeElement !== field) save(0, false); });
  // What the cell showed stays in it unseen: a column takes its width from it, so the others do not move.
  const held = document.createElement("div"), frame = document.createElement("div");
  held.className = "base-held"; frame.className = "base-frame";
  held.append(...cell.childNodes); frame.append(field);
  cell.replaceChildren(held, frame);
  field.focus(); field.select();
}
