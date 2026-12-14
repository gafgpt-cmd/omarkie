import { useId, useState } from "react";
import { t } from "../i18n";
import "./study-steps.css";

// OM-203: one Study flow. Every study face (Study panel, Exam on the page, the review queue, the cockpit) shows these
// four steps in this order, so the reader always sees where they are and what comes next.
export type StudyStep = "make" | "quiz" | "grade" | "review";
const studySteps: readonly StudyStep[] = ["make", "quiz", "grade", "review"];
const names: Record<StudyStep, string> = { make: "Make", quiz: "Quiz", grade: "Grade", review: "Review" };
const tips: Record<StudyStep, string> = {
  make: "Make: questions and cards from this note. Needs text, highlights or notes.",
  quiz: "Quiz: the question shows, the answer stays covered. Needs questions or cards. Space reveals.",
  grade: "Grade: say how well you knew it; the review queue plans the next date. Needs a revealed answer. Keys 1-4.",
  review: "Review: what is due and when graded cards come back. Quick review shows the answers. Needs graded cards.",
};
const studyStepName = (step: StudyStep) => t(names[step]);
const studyStepTip = (step: StudyStep) => t(tips[step]);

export function StudySteps({ current, go, counts, says }: {
  current?: StudyStep; go?: Partial<Record<StudyStep, () => void>>; counts?: Partial<Record<StudyStep, number>>; says?: Partial<Record<StudyStep, string>>;
}) {
  return <ol className="study-steps" aria-label={t("Study flow")} data-study-steps={current ?? ""}>
    {studySteps.map((step, at) => {
      const action = go?.[step], count = counts?.[step], name = studyStepName(step);
      return <li key={step}>
        <button type="button" data-study-step={step} aria-current={current === step ? "step" : undefined} aria-disabled={!action || undefined}
          aria-label={count === undefined ? name : t("{{step}}: {{total}}", { step: name, total: count })} title={says?.[step] ? `${says[step]}\n${studyStepTip(step)}` : studyStepTip(step)}
          onClick={() => action?.()}>
          <span className="study-step-number" aria-hidden="true">{at + 1}</span>{name}
          {count !== undefined && <output aria-hidden="true">{count}</output>}
        </button>
      </li>;
    })}
  </ol>;
}

// The small "?": line 1 what it does, line 2 what it needs first, line 3 a jump to where that input is made.
export function HelpTip({ feature, does, needs, who, jump }: {
  feature: string; does: string; needs: string; who: string; jump?: { label: string; run(): void };
}) {
  const [open, setOpen] = useState(false), id = useId();
  const label = t("How {{feature}} works", { feature });
  return <span className="help-tip" data-help-tip={feature}>
    <button type="button" className="help-tip-button" aria-expanded={open} aria-controls={id} aria-label={label} title={label}
      onClick={() => setOpen(!open)}
      onKeyDown={event => { if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); } }}>?</button>
    {open && <span id={id} role="note" className="help-tip-body">
      <span className="help-tip-who" data-help-who>{who}</span>
      <span>{does}</span>
      <span>{needs}</span>
      {jump && <button type="button" data-help-jump title={jump.label} onClick={() => { setOpen(false); jump.run(); }}>{jump.label} →</button>}
    </span>}
  </span>;
}
