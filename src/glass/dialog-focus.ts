import { useLayoutEffect, useRef, type RefObject } from "react";

const tabbable = 'input:not([disabled]),textarea:not([disabled]),select:not([disabled]),button:not([disabled]),summary,a[href],[tabindex]';
const reachable = (control: HTMLElement) => control.tabIndex >= 0 && !control.closest("details:not([open]) > :not(summary)")
  && control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible";

// Glass dialogs keep their own look and hooks; this lends them the keyboard of the shared Dialog:
// focus moves in on open, a modal keeps Tab inside, Esc closes a modal, or a panel while focus is inside it or dropped to the body, and focus goes back
// to the trigger, or to the fallback when the trigger is gone.
export function useDialogFocus(root: RefObject<HTMLElement | null>, open: boolean, close: () => void,
  { modal = false, fallback }: { modal?: boolean; fallback?(): HTMLElement | null | undefined } = {}) {
  const closing = useRef(close), back = useRef(fallback);
  useLayoutEffect(() => { closing.current = close; back.current = fallback; }, [close, fallback]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!open || !element) return;
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && active !== document.body && !element.contains(active) ? active : null;
    const controls = () => [...element.querySelectorAll<HTMLElement>(tabbable)].filter(reachable);
    (controls()[0] ?? element).focus({ preventScroll: true });
    const keyboard = (event: KeyboardEvent) => {
      const owner = document.activeElement;
      if (event.key === "Escape" && (modal || !owner || owner === document.body || element.contains(owner))) { event.preventDefault(); event.stopImmediatePropagation(); closing.current(); return; }
      if (!modal || event.key !== "Tab") return;
      const list = controls(), first = list[0] ?? element, last = list.at(-1) ?? element, outside = !element.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (outside || document.activeElement === last)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keyboard, true);
    return () => {
      document.removeEventListener("keydown", keyboard, true);
      // A click that moved focus elsewhere keeps it; only focus left inside (or dropped to the body) comes back.
      const now = document.activeElement;
      if (now && now !== document.body && !element.contains(now)) return;
      (trigger?.isConnected ? trigger : back.current?.())?.focus({ preventScroll: true });
    };
  }, [open, modal, root]);
}
