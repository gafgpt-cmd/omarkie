import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import "./quick-review.css";

export interface QuickReviewItem { id: string; meta?: string; question: ReactNode; answer: ReactNode }

const steps: Readonly<Record<string, number>> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1, Home: -Infinity, End: Infinity };

// Fast read: every question with its answer shown. Nothing here grades or schedules.
export function QuickReview({ label, note, empty, items }: { label: string; note: string; empty?: string; items: readonly QuickReviewItem[] }) {
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => { list.current?.querySelector<HTMLElement>("li")?.focus({ preventScroll: true }); }, []);
  function move(event: KeyboardEvent<HTMLOListElement>) {
    const step = steps[event.key];
    if (step === undefined || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    const rows = [...event.currentTarget.children] as HTMLElement[];
    const at = rows.findIndex(row => row.contains(document.activeElement));
    const next = rows[Math.max(0, Math.min(rows.length - 1, Number.isFinite(step) ? at + step : step < 0 ? 0 : rows.length - 1))];
    event.preventDefault(); event.stopPropagation();
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
  }
  return <section className="quick-review" aria-label={label} data-quick-review>
    <p className="quick-review-note">{note}</p>
    {items.length ? <ol ref={list} onKeyDown={move}>
      {items.map(item => <li key={item.id} tabIndex={0} data-quick-review-item>
        {item.meta && <small>{item.meta}</small>}
        <p className="quick-review-question" dir="auto">{item.question}</p>
        <p className="quick-review-answer" dir="auto">{item.answer}</p>
      </li>)}
    </ol> : <p role="status">{empty}</p>}
  </section>;
}
