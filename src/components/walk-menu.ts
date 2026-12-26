import type { KeyboardEvent } from "react";

/** Arrow keys walk a menu's buttons, around the ends. A field inside the menu keeps its own arrows. */
export function walkMenu(event: KeyboardEvent<HTMLElement>, back: string[], forward: string[]) {
  const step = forward.includes(event.key) ? 1 : back.includes(event.key) ? -1 : 0;
  if (!step || !(event.target instanceof HTMLElement) || !event.target.closest("button")) return;
  event.preventDefault();
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")], at = items.indexOf(document.activeElement as HTMLButtonElement);
  items[(at + step + items.length) % items.length]?.focus();
}
