import { useSyncExternalStore } from "react";
import { rememberHighlight } from "../shared/highlight-colours.mjs";

// Custom picker colours live in preferences; App binds the list and its saver here so any highlight control reads one copy.
let swatches: readonly `#${string}`[] = [];
let save: ((list: `#${string}`[]) => void) | undefined;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

export function bindHighlightSwatches(list: readonly string[], saveList: (list: `#${string}`[]) => void) {
  const next = rememberHighlight(list, null);
  save = saveList;
  if (next.join() === swatches.join()) return;
  swatches = next;
  notify();
}

export function rememberHighlightSwatch(colour: string) {
  const next = rememberHighlight(swatches, colour);
  if (next.join() === swatches.join()) return;
  swatches = next;
  notify();
  save?.(next);
}

export function useHighlightSwatches() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => swatches);
}
