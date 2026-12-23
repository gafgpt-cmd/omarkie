// Where Preferences shows the agent controls. Not App state: opening or closing Preferences would then redraw the whole
// window, an open Fold included, a second time.
let element: HTMLElement | null = null;
const listeners = new Set<() => void>();
export const agentSlot = {
  current: () => element,
  set(next: HTMLElement | null) { element = next; for (const listener of listeners) listener(); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};
