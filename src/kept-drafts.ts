import { useSyncExternalStore, type SetStateAction } from "react";

// Unsaved typed text outlives its panel, a quit and a crash: it sits in the app's own session state (never the user's
// folder) until submitted or cleared. Keys start with the note's own: its path, or its id while it has none.
const storageKey = "omarkie:kept", listeners = new Set<() => void>(), submitted = new Set<string>();
let kept: Map<string, unknown> | undefined;
function entries() {
  if (kept) return kept;
  try {
    const stored = window.desktop ? window.desktop.loadKept?.() : localStorage.getItem(storageKey);
    kept = new Map(Object.entries(JSON.parse(stored || "{}")));
  } catch { kept = new Map(); }
  return kept;
}
function write() {
  const value = JSON.stringify(Object.fromEntries([...entries()].filter(([key]) => !submitted.has(key))));
  if (window.desktop) window.desktop.saveKept?.(value);
  else try { localStorage.setItem(storageKey, value); } catch { /* full or blocked: the text still lasts until the page closes */ }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The text stays on screen but was handed in: it is not brought back after a restart. */
export function submitKept(key: string) {
  submitted.add(key);
  write();
}

/** Closing a graded answer: handed in and not edited since, it is not offered again. */
export function forgetSubmitted(key: string) {
  if (!submitted.delete(key)) return;
  entries().delete(key);
  listeners.forEach(listener => listener());
}

/** A note's first save or rename: its text follows it, and never replaces what the destination already holds. */
export function moveKept(from: string, to: string) {
  let moved = false;
  for (const [key, value] of [...entries()]) {
    const note = key.slice(0, key.indexOf("\n"));
    if (note !== from && !note.startsWith(`${from}/`) && !note.startsWith(`${from}\\`)) continue;
    const next = to + key.slice(from.length);
    if (next === key || entries().has(next)) continue;
    entries().set(next, value);
    entries().delete(key);
    if (submitted.delete(key)) submitted.add(next);
    moved = true;
  }
  if (moved) write();
}

/** `useState` that survives unmounting. `initial` must be a constant. */
export function useKept<T>(key: string, initial: T) {
  const read = () => entries().has(key) ? entries().get(key) as T : initial;
  const value = useSyncExternalStore(subscribe, read);
  const set = (next: SetStateAction<T>) => {
    const value = typeof next === "function" ? (next as (previous: T) => T)(read()) : next;
    // Cleared text leaves nothing behind.
    if (JSON.stringify(value) === JSON.stringify(initial)) entries().delete(key);
    else entries().set(key, value);
    submitted.delete(key);
    write();
    listeners.forEach(listener => listener());
  };
  return [value, set] as const;
}
