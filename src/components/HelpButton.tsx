import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { commandEvent, helpOpenEvent, helpTopic, whoLabel, type HelpGoto } from "../help/help-topics";
import { modifierRow } from "../help/modifier-map";
import "./help-button.css";


const shown = (element: Element | null): element is HTMLElement => element instanceof HTMLElement && element.getClientRects().length > 0;
const find = (selector: string) => [...document.querySelectorAll(selector)].find(shown);

// Walk to the place the input is made: run the command, then open each step that is on screen until the
// last selector shows, and put focus on it with a short flash. Steps already open are not clicked again.
export async function goTo(target: HelpGoto) {
  if (target.command) window.dispatchEvent(new CustomEvent(commandEvent, { detail: target.command }));
  const clicked = new Set<number>();
  // Each step gets its own time: a panel opened for the first time loads its files first.
  let until = performance.now() + 4000;
  while (performance.now() < until) {
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 25)));
    const last = find(target.path[target.path.length - 1]);
    // A panel that is still loading cannot take focus on its button yet.
    if (last?.matches(":disabled") && performance.now() < until - 100) continue;
    if (last) {
      last.scrollIntoView({ block: "nearest" });
      last.focus({ preventScroll: true });
      last.classList.add("help-flash");
      setTimeout(() => last.classList.remove("help-flash"), 1600);
      return true;
    }
    for (let step = target.path.length - 2; step >= 0; step--) {
      const element = find(target.path[step]);
      if (!element || clicked.has(step)) continue;
      clicked.add(step);
      until = performance.now() + 4000;
      if (element.getAttribute("aria-expanded") !== "true" && element.getAttribute("aria-pressed") !== "true") element.click();
      break;
    }
  }
  return false;
}

export function HelpButton({ topic }: { topic: string }) {
  const entry = helpTopic(topic);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  const button = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    const show = (event: Event) => { if ((event as CustomEvent<string>).detail === topic && shown(button.current)) setOpen(true); };
    window.addEventListener(helpOpenEvent, show);
    return () => window.removeEventListener(helpOpenEvent, show);
  }, [topic]);
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect(), width = pop.current?.offsetWidth ?? 300, height = pop.current?.offsetHeight ?? 160;
    const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
    const below = box.bottom + 6, top = below + height > window.innerHeight - 8 ? Math.max(8, box.top - height - 6) : below;
    setPlace({ left, top });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    pop.current?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => { const node = event.target as Node; if (!pop.current?.contains(node) && !button.current?.contains(node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key, true); };
  }, [open]);
  if (!entry) return null;
  const label = `${t("How this works")}: ${entry.feature}`;
  return <>
    <button type="button" ref={button} className="help-button" data-help={topic} aria-label={label} data-tip={label}
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={event => { event.stopPropagation(); setOpen(value => !value); }}>?</button>
    {open && createPortal(<div ref={pop} id={id} className="help-pop" role="dialog" aria-label={entry.feature} tabIndex={-1} data-help-pop={topic}
      style={place ? { left: place.left, top: place.top } : { visibility: "hidden" }}>
      <header><strong>{entry.feature}</strong><span className="help-who" data-who={entry.who}>{whoLabel(entry.who)}</span></header>
      <p>{entry.detail}</p>
      {entry.needs && <p className="help-needs">{entry.needs}</p>}
      <p className="help-open">{entry.open}</p>
      {entry.keys && <dl className="help-keys">{entry.keys.map(key => { const row = modifierRow(key); return <div key={key}><dt><kbd>{row.key}</kbd></dt><dd>{row.meaning}</dd></div>; })}</dl>}
      {entry.goto && <button type="button" className="help-goto" data-help-goto={topic}
        onClick={() => { const target = entry.goto!; setOpen(false); void goTo(target); }}>{entry.goto.label} →</button>}
    </div>, document.body)}
  </>;
}
