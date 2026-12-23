import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { HelpButton } from "./HelpButton";
const visibleControl = (control: HTMLElement) => (!control.closest("details:not([open])") || control.matches("summary")) && [...control.getClientRects()].some(rect => rect.width > 0 && rect.height > 0) && getComputedStyle(control).visibility === "visible";
export function Dialog({ title, close, children, help, opensOnDialog = false }: { title: string; close(): void; children: ReactNode; help?: string; opensOnDialog?: boolean }) {
  const root = useRef<HTMLElement>(null), closing = useRef(close), onDialog = useRef(opensOnDialog);
  useLayoutEffect(() => { closing.current = close; }, [close]);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // Fields first: the heading's close button precedes them in the DOM.
    const usable = (selector: string) => [...root.current!.querySelectorAll<HTMLElement>(selector)].find(control => visibleControl(control) && !control.matches(":disabled"));
    (onDialog.current ? root.current : usable('input:not([type="checkbox"]),textarea,select') ?? usable("button,summary"))?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closing.current(); return; }
      if (event.key !== "Tab") return;
      // Tab order, not just form controls: roving rows and tabs (tabindex 0 or -1) count only when reachable.
      const controls = [...root.current!.querySelectorAll<HTMLElement>('input:not([disabled]),textarea:not([disabled]),select:not([disabled]),button:not([disabled]),summary,a[href],[tabindex]')].filter(control => control.tabIndex >= 0 && visibleControl(control));
      // The dialog itself counts as outside its controls: Shift+Tab from it would otherwise leave the dialog.
      const first = controls[0], last = controls.at(-1), outside = !root.current!.contains(document.activeElement) || document.activeElement === root.current;
      if (event.shiftKey && (outside || document.activeElement === first)) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && (outside || document.activeElement === last)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keyboard, true);
    return () => { document.removeEventListener("keydown", keyboard, true); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closing.current(); }}>
    <section ref={root} className="utility-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={opensOnDialog ? -1 : undefined}>
      <div className="dialog-heading"><h2>{title}{help && <HelpButton topic={help} />}</h2><button type="button" onClick={close} aria-label={t("关闭{{title}}", { title })}>×</button></div>
      {children}
    </section>
  </div>;
}
