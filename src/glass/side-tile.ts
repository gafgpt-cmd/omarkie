import { useSyncExternalStore } from "react";

// The side tile's timeline dock: the page's first lecture timeline moves into it while it is shown.
let dock: HTMLElement | null = null;
const listeners = new Set<() => void>();
export function setTimelineDock(element: HTMLElement | null) {
  if (dock === element) return;
  dock = element;
  for (const listener of listeners) listener();
}
export function useTimelineDock() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => dock);
}
