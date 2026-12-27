import { useCallback, useId, useRef, useState, useSyncExternalStore } from "react";
import { CircleHelp, Trash2 } from "lucide-react";
import type { GlassCard } from "../glass/card-model";
import type { SrsGrade } from "../glass/srs-model";
import { language, t } from "../i18n";
import { CardAnswer } from "./CardAnswer";

const grades = ["again", "hard", "good", "easy"] as const;
const gradeLabel = (grade: SrsGrade) => grade === "again" ? t("Again") : grade === "hard" ? t("Hard") : grade === "good" ? t("Good") : t("Easy");
const reviewTime = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });

export default function GlassPrompt({ card, due, preview, locked, onGrade, onDelete }: {
  card: GlassCard; due?: number; preview: boolean; locked: boolean;
  onGrade(id: string, grade: SrsGrade): Promise<{ graded: boolean } | undefined>;
  onDelete(id: string): void;
}) {
  const [revealed, setRevealed] = useState(false), [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"saved" | "error">();
  const pending = useRef(false), toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const subscribe = useCallback((notify: () => void) => {
    if (preview || due === undefined) return () => {};
    let timer: number | undefined;
    function wake(at: number) {
      const remaining = at - Date.now();
      if (remaining <= 0) notify();
      else timer = window.setTimeout(() => wake(at), Math.min(remaining, 2_147_483_647));
    }
    if (due > Date.now()) wake(due);
    return () => window.clearTimeout(timer);
  }, [due, preview]);
  const ready = useSyncExternalStore(subscribe, () => !preview && (due === undefined || due <= Date.now()));

  async function grade(value: SrsGrade) {
    if (!ready || !revealed || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await onGrade(card.id, value);
      if (!result) { setFeedback("error"); return; }
      if (result.graded) setFeedback("saved");
      if (toggle.current?.closest("[data-review-prompt]")?.contains(document.activeElement)) toggle.current.focus();
      setRevealed(false);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section className="study-scrap glass-prompt" data-glass-layer="cards" data-review-prompt={card.id}
    data-review-state={preview ? "preview" : ready ? "due" : "scheduled"} aria-labelledby={`${id}-question`}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || !revealed) return;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (!pending.current) { setRevealed(false); toggle.current?.focus(); }
      } else if (ready && /^[1-4]$/.test(event.key)) {
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) void grade(grades[Number(event.key) - 1]);
      }
    }}>
    <header>
      <span className="glass-card-heading"><CircleHelp size={14} aria-hidden="true" />{t("Review prompt")}</span>
      {!preview && !locked && <div className="glass-card-actions">
        <button type="button" aria-label={t("Move card to trash")} title={t("Move to trash")} disabled={busy} onClick={() => onDelete(card.id)}>
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </div>}
    </header>
    <p id={`${id}-question`} className="glass-prompt-question" dir="auto">{card.question}</p>
    <div className="glass-prompt-actions">
      <button className="glass-card-ask" type="button" ref={toggle} aria-disabled={busy || undefined} aria-expanded={revealed} aria-controls={`${id}-answer`}
        onClick={() => { if (!pending.current) { setRevealed(value => !value); setFeedback(undefined); } }}>
        {revealed ? t("Hide answer") : t("显示答案")}
      </button>
      {!preview && <small role="status" className="glass-prompt-status">
        {feedback === "saved" && <span>{t("Review saved")}</span>}
        {ready ? t("Review due") : due !== undefined && <time dateTime={new Date(due).toISOString()}>{t("Next review: {{time}}", { time: reviewTime.format(due) })}</time>}
      </small>}
    </div>
    <div id={`${id}-answer`} hidden={!revealed}>
      {revealed && <><CardAnswer className="glass-prompt-answer" text={card.answer} />
        {ready && <div className="glass-prompt-actions" role="group" aria-label={t("Grade recall")}>
          {grades.map((value, index) => <button key={value} type="button" className="glass-card-ask" aria-disabled={busy || undefined}
            aria-keyshortcuts={String(index + 1)} onClick={() => void grade(value)}>{gradeLabel(value)}</button>)}
        </div>}
      </>}
    </div>
    {feedback === "error" && <p className="glass-card-error" role="alert">{t("Could not save the review.")}</p>}
  </section>;
}
