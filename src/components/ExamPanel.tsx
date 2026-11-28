import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SrsGrade } from "../glass/srs-model";
import { t } from "../i18n";

const grades = ["again", "hard", "good", "easy"] as const;
const gradeLabels = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" } as const;

export interface ExamItem {
  id: string;
  kind: "label" | "card" | "bubble" | "cell";
  cue: string;
  answer: string;
  marked: boolean;
}

// Exam grades are previews; only the review queue schedules a card.
export default function ExamPanel({ items, revealed, index, markedOnly, onIndex, onReveal, onMarkedOnly, onGrade, onClose, cellGrades }: {
  items: readonly ExamItem[]; revealed: ReadonlySet<string>; index: number; markedOnly: boolean;
  onIndex(index: number): void; onReveal(id: string): void; onMarkedOnly(value: boolean): void;
  onGrade(grade: SrsGrade, item: ExamItem): void; onClose(): void;
  cellGrades?: ReadonlyMap<string, SrsGrade>;
}) {
  const shown = useMemo(() => items.filter(item => !markedOnly || item.marked), [items, markedOnly]);
  const modal = !!cellGrades;
  const dialog = useRef<HTMLDialogElement>(null);
  const position = Math.max(0, Math.min(index, shown.length - 1));
  const item = shown[position];
  const isRevealed = !!item && revealed.has(item.id);
  const state = useRef({ shown, index, item, isRevealed, onIndex, onReveal, onGrade, onClose });
  state.current = { shown, index: position, item, isRevealed, onIndex, onReveal, onGrade, onClose };

  useLayoutEffect(() => {
    const element = dialog.current;
    if (modal && element && !element.open) {
      element.showModal();
      element.focus();
    }
  }, [modal]);

  function onKey(event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const current = state.current;
    if (event.key === "Escape") { event.preventDefault(); current.onClose(); return; }
    if (!current.item) return;
    if (event.key === " " || event.key === "Enter") {
      if (modal && event.target instanceof Element && event.target.closest("button, input")) return;
      event.preventDefault();
      if (!current.isRevealed) current.onReveal(current.item.id);
      else if (current.index < current.shown.length - 1) current.onIndex(current.index + 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = current.index + (event.key === "ArrowRight" ? 1 : -1);
      if (next >= 0 && next < current.shown.length) current.onIndex(next);
    } else if (/^[1-4]$/.test(event.key)) {
      event.preventDefault();
      if (!current.isRevealed) current.onReveal(current.item.id);
      else current.onGrade(grades[Number(event.key) - 1], current.item);
    }
  }

  useEffect(() => {
    if (modal) return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal]);

  const name = modal ? t("Estudio exam") : "Exam mode";
  const copy = (text: string) => modal ? t(text) : text;
  const body = !item ? <>
    <p>{modal ? t("No marked cells.") : markedOnly ? "Nothing is marked yet. Mark a bubble, card or label with ★." : "This note has no bubbles, cards or labels yet."}</p>
    {modal && <button type="button" onClick={() => onMarkedOnly(false)}>{t("Show all cells")}</button>}
    <div className="exam-actions"><button type="button" data-exam-close onClick={onClose}>{copy("Close")}</button></div>
  </> : <>
    <header className="exam-head">
      <strong>{position + 1} / {shown.length}</strong>
      <span className="exam-cue" data-exam-cue>{item.kind === "label" ? "Name the pinned structure" : item.kind === "bubble" ? item.cue || "Comment" : item.cue}</span>
      <button type="button" className="exam-close" data-exam-close aria-label={copy("Leave exam mode")} onClick={onClose}>×</button>
    </header>
    {isRevealed
      ? <p className="exam-answer" data-exam-answer>{item.answer || "No answer stored."}</p>
      : <p className="exam-wait" data-exam-wait>{copy("Press Space to reveal")}</p>}
    <div className="exam-actions">
      <button type="button" data-exam-reveal disabled={isRevealed} onClick={() => { onReveal(item.id); dialog.current?.focus(); }}>{copy("Reveal")}</button>
      <button type="button" data-exam-previous disabled={position === 0} onClick={() => onIndex(position - 1)}>{copy("Previous")}</button>
      <button type="button" data-exam-next disabled={position >= shown.length - 1} onClick={() => onIndex(position + 1)}>{copy("Next")}</button>
      <label className="exam-filter"><input type="checkbox" data-exam-marked checked={markedOnly} onChange={event => onMarkedOnly(event.target.checked)} />
        {copy("Quiz only what I marked")}</label>
    </div>
    <div className="exam-grades" role="group" aria-label={copy("Preview grades; due dates do not move")}>
      {grades.map((grade, order) => <button type="button" key={grade} data-exam-grade={grade}
        aria-pressed={cellGrades && cellGrades.get(item.id) === grade} disabled={!isRevealed}
        onClick={() => onGrade(grade, item)}>{order + 1} {modal ? t(gradeLabels[grade]) : grade}</button>)}
    </div>
    {modal && <small className="exam-wait">{t("Practice only · no due dates change")}</small>}
  </>;
  return createPortal(modal
    ? <dialog ref={dialog} className="exam-panel estudio-exam" data-exam-panel={item?.kind ?? "empty"} aria-label={name} tabIndex={-1}
        onCancel={event => { event.preventDefault(); onClose(); }}
        onKeyDown={event => { event.stopPropagation(); onKey(event); }}>{body}</dialog>
    : <aside className="exam-panel" data-exam-panel={item?.kind ?? "empty"} role="dialog" aria-label={name}>{body}</aside>, document.body);
}
