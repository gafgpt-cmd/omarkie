import { useSyncExternalStore, type SetStateAction } from "react";

// Unsaved typed text outlives its panel: held in memory for the session, under a key that starts with the note's own.
const kept = new Map<string, unknown>(), listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** `useState` that survives unmounting. `initial` must be a constant. */
export function useKept<T>(key: string, initial: T) {
  const read = () => kept.has(key) ? kept.get(key) as T : initial;
  const value = useSyncExternalStore(subscribe, read);
  const set = (next: SetStateAction<T>) => {
    kept.set(key, typeof next === "function" ? (next as (previous: T) => T)(read()) : next);
    listeners.forEach(listener => listener());
  };
  return [value, set] as const;
}
