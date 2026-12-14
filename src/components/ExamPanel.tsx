import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SrsGrade } from "../glass/srs-model";
import { t } from "../i18n";
import { QuickReview } from "./QuickReview";
import { HelpButton } from "./HelpButton";
import { StudySteps } from "./StudySteps";
import "./study-review.css";

const grades = ["again", "hard", "good", "easy"] as const;

export type ExamItem = {
  id: string;
  cue: string;
  answer: string;
  marked: boolean;
} & ({ kind: "label" | "card" | "bubble" | "cell" | "blank" } | {
  kind: "case"; clue: string; choices: readonly string[]; evidence: readonly { quote: string }[];
});

export function examShown(items: readonly ExamItem[], markedOnly: boolean) {
  return items.filter(item => !markedOnly || item.marked);
}

export function examPosition(shown: readonly ExamItem[], index: number) {
  return Math.max(0, Math.min(index, shown.length - 1));
}

// Exam grades are previews; only the review queue schedules a card.
export default function ExamPanel({ items, revealed, index, markedOnly, onIndex, onReveal, onMarkedOnly, onGrade, onClose, cellGrades, caseMode = false }: {
  items: readonly ExamItem[]; revealed: ReadonlySet<string>; index: number; markedOnly: boolean;
  onIndex(index: number): void; onReveal(id: string): void; onMarkedOnly(value: boolean): void;
  onGrade(grade: SrsGrade, item: ExamItem): void; onClose(): void;
  cellGrades?: ReadonlyMap<string, SrsGrade>;
  caseMode?: boolean;
}) {
  const shown = useMemo(() => examShown(items, markedOnly), [items, markedOnly]);
  const modal = !!cellGrades;
  const dialog = useRef<HTMLDialogElement>(null), aside = useRef<HTMLDivElement>(null);
  const [selections, setSelections] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [previews, setPreviews] = useState<ReadonlyMap<string, SrsGrade>>(() => new Map());
  const position = examPosition(shown, index);
  const item = shown[position];
  const vignette = item?.kind === "case" ? item : undefined;
  const choice = item && selections.get(item.id);
  const isRevealed = !!item && (vignette ? choice !== undefined : revealed.has(item.id));
  const selectedGrade = item && (cellGrades ?? previews).get(item.id);
  const [quick, setQuick] = useState(false);
  const sheet = useMemo(() => quick ? shown.map(entry => ({
    id: entry.id,
    meta: entry.kind === "label" ? entry.cue : undefined,
    question: entry.kind === "label" ? t("Name the pinned structure") : entry.kind === "case" ? `${entry.cue}\n${t("Comparison clue: {{clue}}", { clue: entry.clue })}` : entry.kind === "bubble" ? entry.cue || t("Comment") : entry.cue,
    answer: entry.answer || t("No answer stored."),
  })) : [], [quick, shown]);

  // The floating panel takes focus on open and gives it back to its opener (the exam toggle) on close.
  useLayoutEffect(() => {
    const element = aside.current;
    if (modal || !element) return;
    const opener = document.activeElement;
    element.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && !element.contains(now)) return;
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [modal]);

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

  function gradeItem(grade: SrsGrade, item: ExamItem) {
    if (!modal) setPreviews(current => new Map(current).set(item.id, grade));
    onGrade(grade, item);
  }

  function onKey(event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (!item || quick) return;
    if (event.key === " " || event.key === "Enter") {
      if (event.target instanceof Element && event.target.closest("button, input")) return;
      event.preventDefault();
      if (!isRevealed) {
        if (item.kind !== "case") onReveal(item.id);
      } else if (position < shown.length - 1) onIndex(position + 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = position + (event.key === "ArrowRight" ? 1 : -1);
      if (next >= 0 && next < shown.length) onIndex(next);
    } else if (item.kind === "case" && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      choose(item, Number(event.key) - 1);
    } else if (item.kind !== "case" && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      if (!isRevealed) onReveal(item.id);
      else gradeItem(grades[Number(event.key) - 1], item);
    }
  }
  const onWindowKey = useEffectEvent(onKey);

  useEffect(() => {
    if (modal) return;
    const handle = (event: KeyboardEvent) => onWindowKey(event);
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [modal]);

  const name = caseMode ? t("Practice cases") : modal ? t("Estudio exam") : t("Exam mode");
  const gradeLabels = { again: t("Again"), hard: t("Hard"), good: t("Good"), easy: t("Easy") };
  const quickLabel = t("Quick review");
  const quickToggle = <button type="button" className="quick-review-toggle" data-exam-quick aria-pressed={quick}
    onClick={() => { setQuick(!quick); dialog.current?.focus(); }}>{quickLabel}</button>;
  const filter = <label className="exam-filter"><input type="checkbox" data-exam-marked checked={markedOnly} onChange={event => { onMarkedOnly(event.target.checked); if (vignette) dialog.current?.focus(); }} />
    {t(caseMode ? "Only marked cases" : "Quiz only what I marked")}</label>;
  const closeButton = <button type="button" className="exam-close" data-exam-close aria-label={t("Leave exam mode")} onClick={onClose}>×</button>;
  // Exam on the page is the Quiz + Grade face of the one Study flow; Make and the graded list live in the Study panel.
  const study = (detail: { start?: "auto" | "review"; generate?: boolean }) => window.dispatchEvent(new CustomEvent("omarkie:study-open", { detail }));
  const steps = !modal && !caseMode && <StudySteps current={!item ? "make" : quick ? "review" : isRevealed ? "grade" : "quiz"} go={{
    make: () => study({}),
    quiz: item ? () => { setQuick(false); aside.current?.focus(); } : undefined,
    review: item ? () => { setQuick(true); aside.current?.focus(); } : () => study({ start: "review" }),
  }} />;
  const body = !item ? <>
    {steps}
    <p>{caseMode ? t(markedOnly ? "No marked cases." : "No case questions available.") : modal ? t("No marked cells.") : t(markedOnly ? "Nothing is marked yet. Mark a bubble, card or label with ★." : "This note has no bubbles, cards or labels yet.")}</p>
    {!modal && !caseMode && !items.length && <button type="button" className="primary-button" data-exam-generate
      title={t("Generate questions from this note: offline, saved as cards, then the Quiz starts. Undo removes them.")}
      onClick={() => { study({ generate: true }); onClose(); }}>{t("Generate questions from this note")}</button>}
    {markedOnly && items.length > 0 && <button type="button" data-exam-show-all onClick={() => { onMarkedOnly(false); dialog.current?.focus(); }}>{t(caseMode ? "Show all cases" : modal ? "Show all cells" : "Show all items")}</button>}
    <div className="exam-actions"><button type="button" data-exam-close onClick={onClose}>{t("Close")}</button></div>
  </> : quick ? <>
    {steps}
    <div className="exam-head">
      <strong>{shown.length}</strong>
      <span className="exam-cue">{quickLabel}</span>
      <HelpButton topic="exam" />{closeButton}
    </div>
    <QuickReview label={quickLabel} items={sheet}
      note={t("Answers shown · nothing graded · ↑↓ move")} />
    <div className="exam-actions">{quickToggle}{filter}</div>
  </> : <>
    {steps}
    <div className="exam-head">
      <strong>{position + 1} / {shown.length}</strong>
      <span className="exam-cue" data-exam-cue={!vignette || undefined}>{vignette ? t("Which option best fits?") : item.kind === "label" ? t("Name the pinned structure") : item.kind === "blank" ? t("Fill the blank") : item.kind === "bubble" ? item.cue || t("Comment") : item.cue}</span>
      <HelpButton topic="exam" />{closeButton}
    </div>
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
    </> : <>{item.kind === "blank" && <p className="exam-blank-cue" data-exam-blank-cue>{item.cue}</p>}{isRevealed
      ? <p className="exam-answer" data-exam-answer>{item.answer || t("No answer stored.")}</p>
      : <p className="exam-wait" data-exam-wait>{t("Press Space to reveal")}</p>}</>}
    <div className="exam-actions">
      {!vignette && <button type="button" data-exam-reveal disabled={isRevealed} onClick={() => { onReveal(item.id); dialog.current?.focus(); }}>{t("Reveal")}</button>}
      <button type="button" data-exam-previous disabled={position === 0} onClick={() => { onIndex(position - 1); if (vignette) dialog.current?.focus(); }}>{t("Previous")}</button>
      <button type="button" data-exam-next disabled={position >= shown.length - 1} onClick={() => { onIndex(position + 1); if (vignette) dialog.current?.focus(); }}>{t("Next")}</button>
      {quickToggle}
      {filter}
    </div>
    {!vignette && <div className="exam-grades" role="group" aria-label={t("Preview grades; due dates do not move")}>
      {grades.map((grade, order) => <button type="button" key={grade} data-exam-grade={grade}
        aria-pressed={selectedGrade === grade} disabled={!isRevealed}
        onClick={() => gradeItem(grade, item)}>{order + 1} {gradeLabels[grade]}</button>)}
    </div>}
    {modal && <small className="exam-wait">{t("Practice only · no due dates change")}</small>}
  </>;
  return createPortal(modal
    ? <dialog ref={dialog} className="exam-panel estudio-exam" data-exam-panel={item?.kind ?? "empty"} aria-label={name} tabIndex={-1}
        onCancel={event => { event.preventDefault(); onClose(); }}
        onKeyDown={event => { event.stopPropagation(); onKey(event); }}>{body}</dialog>
    : <div ref={aside} className="exam-panel" data-exam-panel={item?.kind ?? "empty"} role="dialog" aria-label={name} tabIndex={-1}>{body}</div>, document.body);
}
