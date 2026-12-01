import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SrsGrade } from "../glass/srs-model";
import { t } from "../i18n";
import { QuickReview } from "./QuickReview";
import "./study-review.css";

const grades = ["again", "hard", "good", "easy"] as const;

export type ExamItem = {
  id: string;
  cue: string;
  answer: string;
  marked: boolean;
} & ({ kind: "label" | "card" | "bubble" | "cell" } | {
  kind: "case"; clue: string; choices: readonly string[]; evidence: readonly { quote: string }[];
});

// Exam grades are previews; only the review queue schedules a card.
export default function ExamPanel({ items, revealed, index, markedOnly, onIndex, onReveal, onMarkedOnly, onGrade, onClose, cellGrades, caseMode = false }: {
  items: readonly ExamItem[]; revealed: ReadonlySet<string>; index: number; markedOnly: boolean;
  onIndex(index: number): void; onReveal(id: string): void; onMarkedOnly(value: boolean): void;
  onGrade(grade: SrsGrade, item: ExamItem): void; onClose(): void;
  cellGrades?: ReadonlyMap<string, SrsGrade>;
  caseMode?: boolean;
}) {
  const shown = useMemo(() => items.filter(item => !markedOnly || item.marked), [items, markedOnly]);
  const modal = !!cellGrades;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selections, setSelections] = useState<ReadonlyMap<string, string>>(() => new Map());
  const position = Math.max(0, Math.min(index, shown.length - 1));
  const item = shown[position];
  const vignette = item?.kind === "case" ? item : undefined;
  const choice = item && selections.get(item.id);
  const isRevealed = !!item && (vignette ? choice !== undefined : revealed.has(item.id));
  const [quick, setQuick] = useState(false);
  const sheet = useMemo(() => quick ? shown.map(entry => ({
    id: entry.id,
    meta: entry.kind === "label" ? entry.cue : undefined,
    question: entry.kind === "label" ? "Name the pinned structure" : entry.kind === "case" ? `${entry.cue}\n${t("Comparison clue: {{clue}}", { clue: entry.clue })}` : entry.kind === "bubble" ? entry.cue || "Comment" : entry.cue,
    answer: entry.answer || (modal ? t("No answer stored.") : "No answer stored."),
  })) : [], [quick, shown, modal]);
  const state = useRef({ shown, index, item, isRevealed, quick, onIndex, onReveal, onGrade, onClose });
  state.current = { shown, index: position, item, isRevealed, quick, onIndex, onReveal, onGrade, onClose };

  useLayoutEffect(() => {
    const element = dialog.current;
    if (modal && element && !element.open) {
      element.showModal();
      element.focus();
    }
  }, [modal]);

  useLayoutEffect(() => {
    if (caseMode && dialog.current) dialog.current.scrollTop = 0;
  }, [caseMode, item?.id]);

  function choose(item: Extract<ExamItem, { kind: "case" }>, at: number) {
    const answer = item.choices[at];
    if (answer === undefined || selections.has(item.id)) return;
    setSelections(current => new Map(current).set(item.id, answer));
    onGrade(answer === item.answer ? "good" : "again", item);
    dialog.current?.focus();
  }

  function onKey(event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const current = state.current;
    if (event.key === "Escape") { event.preventDefault(); current.onClose(); return; }
    if (!current.item || current.quick) return;
    if (event.key === " " || event.key === "Enter") {
      if (modal && event.target instanceof Element && event.target.closest("button, input")) return;
      event.preventDefault();
      if (!current.isRevealed) {
        if (current.item.kind !== "case") current.onReveal(current.item.id);
      } else if (current.index < current.shown.length - 1) current.onIndex(current.index + 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = current.index + (event.key === "ArrowRight" ? 1 : -1);
      if (next >= 0 && next < current.shown.length) current.onIndex(next);
    } else if (current.item.kind === "case" && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      choose(current.item, Number(event.key) - 1);
    } else if (current.item.kind !== "case" && /^[1-4]$/.test(event.key)) {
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

  const name = caseMode ? t("Practice cases") : modal ? t("Estudio exam") : "Exam mode";
  const gradeLabels = modal && item && !vignette ? { again: t("Again"), hard: t("Hard"), good: t("Good"), easy: t("Easy") } : null;
  const quickLabel = modal ? t("Quick review") : "Quick review";
  const quickToggle = <button type="button" className="quick-review-toggle" data-exam-quick aria-pressed={quick}
    onClick={() => { setQuick(!quick); dialog.current?.focus(); }}>{quickLabel}</button>;
  const filter = <label className="exam-filter"><input type="checkbox" data-exam-marked checked={markedOnly} onChange={event => { onMarkedOnly(event.target.checked); if (vignette) dialog.current?.focus(); }} />
    {caseMode ? t("Only marked cases") : modal ? t("Quiz only what I marked") : "Quiz only what I marked"}</label>;
  const closeButton = <button type="button" className="exam-close" data-exam-close aria-label={modal ? t("Leave exam mode") : "Leave exam mode"} onClick={onClose}>×</button>;
  const body = !item ? <>
    <p>{caseMode ? t(markedOnly ? "No marked cases." : "No case questions available.") : modal ? t("No marked cells.") : markedOnly ? "Nothing is marked yet. Mark a bubble, card or label with ★." : "This note has no bubbles, cards or labels yet."}</p>
    {modal && markedOnly && <button type="button" onClick={() => { onMarkedOnly(false); dialog.current?.focus(); }}>{t(caseMode ? "Show all cases" : "Show all cells")}</button>}
    <div className="exam-actions"><button type="button" data-exam-close onClick={onClose}>{modal ? t("Close") : "Close"}</button></div>
  </> : quick ? <>
    <header className="exam-head">
      <strong>{shown.length}</strong>
      <span className="exam-cue">{quickLabel}</span>
      {closeButton}
    </header>
    <QuickReview label={quickLabel} items={sheet}
      note={modal ? t("Answers shown · nothing graded · ↑↓ move") : "Answers shown · nothing graded · ↑↓ move"} />
    <div className="exam-actions">{quickToggle}{filter}</div>
  </> : <>
    <header className="exam-head">
      <strong>{position + 1} / {shown.length}</strong>
      <span className="exam-cue" data-exam-cue={!vignette || undefined}>{vignette ? t("Which option best fits?") : item.kind === "label" ? "Name the pinned structure" : item.kind === "bubble" ? item.cue || "Comment" : item.cue}</span>
      {closeButton}
    </header>
    {vignette ? <>
      <small className="exam-wait">{t("From the study sheet")}</small>
      <p data-exam-cue>{vignette.cue}</p>
      <p>{t("Comparison clue: {{clue}}", { clue: vignette.clue })}</p>
      <div className="exam-actions exam-choices" role="group" aria-label={t("Answer choices")}>
        {vignette.choices.map((text, at) => <button type="button" key={text} disabled={isRevealed}
          aria-pressed={isRevealed ? choice === text : undefined} data-correct={isRevealed && text === item.answer || undefined}
          onClick={() => choose(vignette, at)}>{at + 1}. {text}</button>)}
      </div>
      <div role="status" className={isRevealed ? "exam-answer" : undefined} data-exam-answer={isRevealed || undefined}>
        {isRevealed && <>
          <strong>{choice === item.answer ? t("✓ Correct") : t("You chose {{choice}}.", { choice })} {t("Correct answer: {{answer}}", { answer: item.answer })}</strong>
          <div className="exam-source">
            <strong>{t("Evidence")}</strong>
            {[...new Set(vignette.evidence.map(entry => entry.quote))].map(quote => <q key={quote}>{quote}</q>)}
          </div>
        </>}
      </div>
    </> : isRevealed
      ? <p className="exam-answer" data-exam-answer>{item.answer || "No answer stored."}</p>
      : <p className="exam-wait" data-exam-wait>{modal ? t("Press Space to reveal") : "Press Space to reveal"}</p>}
    <div className="exam-actions">
      {!vignette && <button type="button" data-exam-reveal disabled={isRevealed} onClick={() => { onReveal(item.id); dialog.current?.focus(); }}>{modal ? t("Reveal") : "Reveal"}</button>}
      <button type="button" data-exam-previous disabled={position === 0} onClick={() => { onIndex(position - 1); if (vignette) dialog.current?.focus(); }}>{modal ? t("Previous") : "Previous"}</button>
      <button type="button" data-exam-next disabled={position >= shown.length - 1} onClick={() => { onIndex(position + 1); if (vignette) dialog.current?.focus(); }}>{modal ? t("Next") : "Next"}</button>
      {quickToggle}
      {filter}
    </div>
    {!vignette && <div className="exam-grades" role="group" aria-label={modal ? t("Preview grades; due dates do not move") : "Preview grades; due dates do not move"}>
      {grades.map((grade, order) => <button type="button" key={grade} data-exam-grade={grade}
        aria-pressed={cellGrades && cellGrades.get(item.id) === grade} disabled={!isRevealed}
        onClick={() => onGrade(grade, item)}>{order + 1} {gradeLabels?.[grade] ?? grade}</button>)}
    </div>}
    {modal && <small className="exam-wait">{t("Practice only · no due dates change")}</small>}
  </>;
  return createPortal(modal
    ? <dialog ref={dialog} className="exam-panel estudio-exam" data-exam-panel={item?.kind ?? "empty"} aria-label={name} tabIndex={-1}
        onCancel={event => { event.preventDefault(); onClose(); }}
        onKeyDown={event => { event.stopPropagation(); onKey(event); }}>{body}</dialog>
    : <aside className="exam-panel" data-exam-panel={item?.kind ?? "empty"} role="dialog" aria-label={name}>{body}</aside>, document.body);
}
