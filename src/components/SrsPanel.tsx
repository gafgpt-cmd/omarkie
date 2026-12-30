import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SrsCard, SrsDue, SrsGrade } from "../glass/srs-model";
import type { DesktopReply } from "../types";
import { reviewPlan } from "../glass/review-plan";
import { t } from "../i18n";
import { isEstudioSource } from "./fold/estudio-study";
import { QuestionSpeech } from "./QuestionSpeech";
import { readingClipId } from "../../shared/incremental-reading.mjs";
import { needsRescue } from "../../shared/leech-rescue.mjs";
import LeechRescue from "./LeechRescue";
import { QuickReview } from "./QuickReview";
import { StudySteps } from "./StudySteps";
import "./study-review.css";
import { HelpButton } from "./HelpButton";

const grades: SrsGrade[] = ["again", "hard", "good", "easy"];

export function interval(due: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((Date.parse(due) - now) / 60_000));
  if (minutes < 60) return t("{{value}} min", { value: minutes });
  if (minutes < 48 * 60) return t("{{value}} h", { value: Math.round(minutes / 60) });
  return t("{{value}} d", { value: Math.round(minutes / 1440) });
}

export async function glassCall(request: Record<string, unknown>) {
  const api = window.desktop?.glass;
  if (!api) throw new Error(t("Study storage is not available here."));
  const reply = await api(request);
  if (!reply?.ok) throw new Error(reply?.error ? t(reply.error) : t("Study storage refused the change."));
  return reply.value ?? {};
}

function CardPicture({ note, target, vault }: { note: string; target: string; vault?: string | null }) {
  const [picture, setPicture] = useState<{ note: string; target: string; source: string }>();
  const source = picture?.note === note && picture.target === target ? picture.source : undefined;
  useEffect(() => {
    let live = true;
    void window.desktop?.anki?.<{ ok?: boolean; value?: string } | null>("picture", { note, target, ...(vault ? { vault } : {}) }).then(reply => {
      if (live && reply?.ok && reply.value) setPicture({ note, target, source: reply.value });
    }).catch(() => {});
    return () => { live = false; };
  }, [note, target, vault]);
  return source ? <img className="srs-picture" data-srs-picture src={source} alt="" /> : null;
}

// An imported Anki card keeps its line breaks, and a picture on a line of its own comes from the vault.
function CardText({ card, text, vault }: { card: SrsCard; text: string; vault?: string | null }) {
  if (card.source !== "anki") return <>{text}</>;
  return <>{text.split("\n").map((line, index) => {
    const picture = /^!\[[^\]]*\]\(([^)\s]+)\)$/.exec(line);
    return picture ? <CardPicture key={index} note={card.note} target={picture[1]} vault={vault} /> : <span key={index} className="srs-line">{line}</span>;
  })}</>;
}

// The card the reader picked leads the session whatever the budget; the rest of the budget plans the others.
function sessionPlan(due: readonly SrsCard[], minutes: number, start?: string) {
  const budget = minutes * 60_000, lead = due.find(card => card.id === start && card.dueIn <= 0);
  if (!lead) return reviewPlan(due, budget);
  const rest = reviewPlan(due.filter(card => card !== lead), budget - lead.answerMs);
  return { cards: [lead, ...rest.cards], estimatedMs: lead.answerMs + rest.estimatedMs };
}

// Review flow: Space reveals, 1-4 grades. Each answer is written before the next card shows.
// With `notes` the panel sits inside its caller and reviews only those notes; `start` is the card to show first.
export default function SrsPanel({ close, openSource, notes, start, vault }: {
  close(): void; openSource(card: SrsCard): Promise<void>; notes?: ReadonlySet<string>; start?: string; vault?: string | null;
}) {
  const inline = notes !== undefined, panel = useRef<HTMLDivElement>(null);
  const [due, setDue] = useState<SrsDue>({ due: [], count: 0, total: 0, learning: 0 });
  const [minutes, setMinutes] = useState(20);
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rescuing, setRescuing] = useState(false);
  const [ankiNote, setAnkiNote] = useState("");
  const [feedback, setFeedback] = useState<"good" | "again" | null>(null);
  const feedbackTimer = useRef<number | null>(null);
  useEffect(() => () => { if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current); }, []);
  const plan = useMemo(() => sessionPlan(due.due, minutes, start), [due.due, minutes, start]);
  const expired = elapsed >= minutes * 60_000;
  const card = expired ? undefined : plan.cards[index];
  const sessionStart = useRef(0);
  // A popover gives way when Test me starts, so it never sits over the test.
  useEffect(() => {
    if (inline) return;
    window.addEventListener("omarkie:test-me", close);
    return () => window.removeEventListener("omarkie:test-me", close);
  }, [inline, close]);
  const cardStart = useRef(0);
  const locked = useRef(false), rescued = useRef(false);
  const [quick, setQuick] = useState(false), quickAt = useRef(0);
  const sheet = useMemo(() => quick ? due.due.filter(entry => entry.dueIn <= 0).map(entry => ({
    id: entry.id, meta: entry.note, question: <CardText card={entry} text={entry.front} vault={vault} />,
    answer: entry.back ? <CardText card={entry} text={entry.back} vault={vault} /> : t("No answer stored."),
  })) : [], [quick, due.due, vault]);
  const latest = useRef({ card, revealed, index, busy, close, notes, rescuing, quick });
  useLayoutEffect(() => {
    latest.current = { card, revealed, index, busy, close, notes, rescuing, quick };
  }, [card, revealed, index, busy, close, notes, rescuing, quick]);
  // Fast reading pauses the session clock and the card's answer time.
  function toggleQuick() {
    if (!quick) quickAt.current = performance.now();
    else {
      const paused = performance.now() - quickAt.current;
      sessionStart.current += paused; cardStart.current += paused;
    }
    setQuick(!quick);
  }

  useEffect(() => {
    let live = true;
    void glassCall({ action: "srs-due", ...(vault ? { vault } : {}) }).then(value => {
      if (!live) return;
      const next = value as SrsDue, only = latest.current.notes;
      if (only) { next.due = next.due.filter(card => only.has(card.note)); next.prompts = next.prompts?.filter(note => only.has(note)); next.count = next.due.length + (next.prompts?.length ?? 0); }
      setDue(next);
      sessionStart.current = performance.now();
      setLoading(false);
    }).catch(failure => {
      if (live) { setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
    });
    return () => { live = false; };
  }, [vault]);

  const refresh = useCallback(async () => {
    try {
      const next = await glassCall({ action: "srs-due", ...(vault ? { vault } : {}) }) as SrsDue, only = latest.current.notes;
      if (only) { next.due = next.due.filter(card => only.has(card.note)); next.prompts = next.prompts?.filter(note => only.has(note)); next.count = next.due.length + (next.prompts?.length ?? 0); }
      setDue(next);
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      return next;
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  }, [vault]);

  useEffect(() => { cardStart.current = performance.now(); }, [card?.id, minutes]);
  useEffect(() => {
    if (loading || !card || quick || rescuing) return;
    const timer = setInterval(() => setElapsed(performance.now() - sessionStart.current), 1000);
    return () => clearInterval(timer);
  }, [loading, card, quick, rescuing]);
  useLayoutEffect(() => { if (inline) panel.current?.focus(); }, [inline]);
  // The sheet takes focus on open and gives it back to its opener on close.
  useLayoutEffect(() => {
    if (inline) return;
    const opener = document.activeElement;
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && !now.closest("[data-srs-panel], [data-leech-rescue]")) return;
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [inline]);
  // Back from a rescue, focus goes to the Rescue card button that opened it.
  useLayoutEffect(() => {
    if (inline || rescuing) return;
    (rescued.current && panel.current?.querySelector<HTMLElement>("[data-srs-rescue]") || panel.current)?.focus({ preventScroll: true });
  }, [inline, rescuing]);

  const grade = useCallback(async (value: SrsGrade) => {
    const current = latest.current.card;
    if (!current || locked.current) return;
    locked.current = true;
    const durationMs = Math.max(1000, Math.round(performance.now() - cardStart.current));
    setBusy(true); setError("");
    try {
      await glassCall({ action: "srs-review", id: current.id, grade: value, ...(vault ? { vault } : {}),
        ...(durationMs <= 600_000 ? { durationMs } : {}) });
      if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
      setFeedback(value === "again" ? "again" : value === "good" || value === "easy" ? "good" : null);
      feedbackTimer.current = window.setTimeout(() => { setFeedback(null); feedbackTimer.current = null; }, 220);
      setRevealed(false);
      setIndex(current => current + 1);
      setElapsed(performance.now() - sessionStart.current);
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }, [vault]);

  async function jumpToSource(card: SrsCard) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError("");
    try { await openSource(card); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }

  async function anki(action: "import" | "export") {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError(""); setAnkiNote("");
    try {
      const reply = await window.desktop?.anki?.<DesktopReply<{ exported?: number; imported?: number; existing?: number; skipped?: number } | null>>(action, vault ? { vault } : undefined);
      if (!reply?.ok) throw new Error(reply?.error || t("Study storage is not available here."));
      const value = reply.value;
      // No value: the file dialog was cancelled.
      if (!value) return;
      if (action === "export") { setAnkiNote(t("{{count}} cards exported", { count: value.exported })); return; }
      setAnkiNote([
        value.imported || !value.existing ? t("{{count}} cards imported", { count: value.imported }) : "",
        value.existing ? t("{{count}} cards were already here", { count: value.existing }) : "",
        value.skipped ? t("{{count}} cards left out: nothing to ask as text", { count: value.skipped }) : "",
      ].filter(Boolean).join(" · "));
      if (value.imported) { sessionStart.current = performance.now(); setElapsed(0); setIndex(0); setRevealed(false); await refresh(); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { locked.current = false; setBusy(false); }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (inline && (!target || !panel.current?.contains(target))) return;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      const current = latest.current;
      if (current.rescuing) return;
      if (!inline && event.key === "Escape") { event.preventDefault(); current.close(); return; }
      if (!current.card || current.busy || current.quick) return;
      if (event.key === " " || event.key === "Enter") {
        // A focused button answers its own key: a grade button grades its grade, any other control acts.
        if (target?.closest("button, [role='button'], a[href], summary")) return;
        event.preventDefault();
        if (!current.revealed) setRevealed(true);
        else void grade("good");
        return;
      }
      if (/^[1-4]$/.test(event.key)) {
        event.preventDefault();
        if (!current.revealed) setRevealed(true);
        else void grade(grades[Number(event.key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [grade, inline]);

  const labels = { again: t("Again"), hard: t("Hard"), good: t("Good"), easy: t("Easy") };
  if (rescuing && card) return <LeechRescue id={card.id} vault={vault} close={() => {
    setRescuing(false); setRevealed(false);
    // Answered cards have left the list that is read again: go on at the first card this session has not passed.
    const passed = new Set(plan.cards.slice(0, index).map(item => item.id));
    void refresh().then(next => {
      if (!next) return;
      const cards = sessionPlan(next.due, minutes, start).cards, at = cards.findIndex(item => !passed.has(item.id));
      setIndex(at < 0 ? Math.max(index, cards.length) : at);
    });
  }} />;
  const body = <div className="srs-panel" ref={panel} tabIndex={-1} data-srs-panel data-feedback={feedback ?? undefined} role={inline ? "region" : "dialog"} aria-label={t("Review due cards")}>
    <header className="srs-head" role="none">
      <strong data-srs-count>{loading ? t("正在读取卡片…") : quick ? sheet.length : card ? `${index + 1} / ${plan.cards.length}` : index > 0 || expired ? t("Session finished") : t("No cards due")}</strong>
      <span className="srs-source">{quick ? t("Quick review") : card ? card.note : t("Study queue")}</span>
      <button type="button" className="srs-quick quick-review-toggle" data-srs-quick aria-pressed={quick} disabled={loading || busy} onClick={toggleQuick}>{t("Quick review")}</button><HelpButton topic={quick ? "quick-review" : "test-me"} />
      <button type="button" className="srs-close" data-srs-close aria-label={t("Close review")} onClick={close}>×</button>
    </header>
    <StudySteps current={quick || !card ? "review" : revealed ? "grade" : "quiz"} go={loading || busy ? undefined : {
      quiz: quick ? toggleQuick : undefined, review: !quick && card ? toggleQuick : undefined,
    }} />
    {quick ? <QuickReview label={t("Quick review")} items={sheet} note={t("Answers shown · nothing graded · ↑↓ move")} empty={t("No cards due")} /> : <>
    <label className="srs-budget">{t("Minutes today")}
      <input data-srs-budget type="number" min="1" max="240" step="1" value={minutes} disabled={index > 0 || busy}
        onChange={event => {
          const value = event.currentTarget.valueAsNumber;
          if (!Number.isInteger(value) || value < 1 || value > 240) return;
          setMinutes(value); setRevealed(false); setElapsed(0); sessionStart.current = performance.now();
        }} />
    </label>
    <p className="srs-hint" data-srs-plan title={t("Estimated from past answers; new cards use 30 seconds.")}>
      {t("{{selected}} / {{due}} due · about {{minutes}} min", { selected: plan.cards.length, due: due.due.length, minutes: Math.ceil(plan.estimatedMs / 60_000) })}
    </p>
    {card ? <>
      <p className="srs-front" data-srs-front><CardText card={card} text={card.front} vault={vault} /></p>
      {revealed
        ? <p className="srs-back" data-srs-back>{card.back ? <CardText card={card} text={card.back} vault={vault} /> : t("No answer stored.")}</p>
        : <p className="srs-wait" data-srs-wait>{t("Space to reveal")}</p>}
      <div className="srs-grades" role="group" aria-label={t("Grade this card")}>
        {grades.map((value, order) => <button type="button" key={value} data-srs-grade={value} disabled={busy}
          title={card.next?.[value] ? t("Next: {{interval}}", { interval: interval(card.next[value].due) }) : labels[value]}
          onClick={() => { if (!revealed) setRevealed(true); else void grade(value); }}>
          <span>{order + 1} {labels[value]}</span>
          <small>{card.next?.[value] ? interval(card.next[value].due) : ""}</small>
        </button>)}
      </div>
      <div className="srs-actions">
        <QuestionSpeech turn={card.id} question={revealed || busy ? undefined : card.front} />
        {needsRescue(card) && <button type="button" disabled={busy} data-srs-rescue onClick={() => { rescued.current = true; setRescuing(true); }}>{t("Rescue card")}</button>}
        {(isEstudioSource(card.source) || readingClipId(card.source)) && <button type="button" data-srs-source disabled={busy}
          onClick={() => void jumpToSource(card)}>{t("Jump to source")}</button>}
        <button type="button" data-srs-next disabled={busy} onClick={() => { setIndex(index + 1); setRevealed(false); }}>{t("Skip card")}</button>
        <span className="srs-hint">{t("Space reveals · 1-4 grades · Esc closes")}</span>
      </div>
    </> : <div className="srs-empty">
      <p>{loading ? t("Loading review…") : expired ? t("Time is up. Unanswered cards stay due.")
        : index > 0 ? t("Session finished. Unanswered cards stay due.")
        : due.due.length ? t("No due card fits this budget. Choose more minutes.")
        : due.prompts?.length ? t("Review prompts due in their notes: {{prompts}}", { prompts: due.prompts.length })
        : due.total ? t("Nothing is due. The next review comes back on its own.") : t("No study cards yet. Miss a hidden label to make one.")}</p>
      <div className="srs-actions"><button type="button" data-srs-close onClick={close}>{t(inline ? "Back" : "Close")}</button></div>
    </div>}
    </>}
    {!inline && <div className="srs-actions srs-anki">
      <button type="button" data-anki="import" disabled={busy} onClick={() => void anki("import")}>{t("Import from Anki…")}</button>
      <button type="button" data-anki="export" disabled={busy} onClick={() => void anki("export")}>{t("Export to Anki…")}</button>
      {ankiNote && <span className="srs-hint" role="status" data-anki-note>{ankiNote}</span>}
    </div>}
    {error && <p className="srs-error" role="alert">{error}</p>}
  </div>;
  return inline ? body : createPortal(body, document.body);
}
