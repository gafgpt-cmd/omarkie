import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SrsCard, SrsDue, SrsGrade } from "../glass/srs-model";
import { t } from "../i18n";
import { isEstudioSource } from "./fold/estudio-study";
import "./study-review.css";

const grades: SrsGrade[] = ["again", "hard", "good", "easy"];
const gradeLabels = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" } as const;

function interval(due: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((Date.parse(due) - now) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} d`;
}

async function glassCall(request: Record<string, unknown>) {
  const api = window.desktop?.glass;
  if (!api) throw new Error("Study storage is not available here.");
  const reply = await api(request);
  if (!reply?.ok) throw new Error(reply?.error ?? "Study storage refused the change.");
  return reply.value ?? {};
}

// Review flow: Space reveals, 1-4 grades. Each answer is written before the next card shows.
export default function SrsPanel({ close, openSource, notes, start }: {
  close(): void; openSource(card: SrsCard): Promise<void>; notes?: ReadonlySet<string>; start?: string;
}) {
  const inline = notes !== undefined, panel = useRef<HTMLElement>(null), first = useRef(start);
  const [due, setDue] = useState<SrsDue>({ due: [], count: 0, total: 0, learning: 0 });
  const [loading, setLoading] = useState(inline);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const card: SrsCard | undefined = due.due[index];
  const latest = useRef({ card, revealed, busy, close, notes });
  latest.current = { card, revealed, busy, close, notes };

  const refresh = useCallback(async () => {
    try {
      const value = await glassCall({ action: "srs-due" }) as SrsDue;
      if (latest.current.notes) value.due = value.due.filter(card => latest.current.notes?.has(card.note));
      setDue(value);
      const startAt = first.current ? value.due.findIndex(card => card.id === first.current) : -1;
      first.current = undefined;
      setIndex(current => startAt < 0 ? Math.min(current, Math.max(0, value.due.length - 1)) : startAt);
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useLayoutEffect(() => { if (inline) panel.current?.focus(); }, [inline]);

  const grade = useCallback(async (value: SrsGrade) => {
    const current = latest.current.card;
    if (!current || latest.current.busy) return;
    setBusy(true); setError("");
    try {
      await glassCall({ action: "srs-review", id: current.id, grade: value });
      setRevealed(false);
      setIndex(0);
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }, [refresh]);

  async function jumpToSource(card: SrsCard) {
    if (latest.current.busy) return;
    setBusy(true); setError("");
    try { await openSource(card); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (inline && (!target || !panel.current?.contains(target))) return;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      const current = latest.current;
      if (!inline && event.key === "Escape") { event.preventDefault(); current.close(); return; }
      if (!current.card) return;
      if (event.key === " " || event.key === "Enter") {
        if (target?.closest(inline ? "button" : "[data-srs-source]")) return;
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

  const remaining = due.due.length - index - 1;
  const body = <aside className="srs-panel" ref={panel} tabIndex={inline ? -1 : undefined} data-srs-panel role={inline ? undefined : "dialog"} aria-label={t("Review due cards")}>
    <header className="srs-head">
      <strong data-srs-count>{loading ? t("正在读取卡片…") : due.due.length ? `${index + 1} / ${due.due.length}` : t("No cards due")}</strong>
      <span className="srs-source">{card ? card.note : t("Study queue")}</span>
      <button type="button" className="srs-close" data-srs-close aria-label={t("Close review")} onClick={close}>×</button>
    </header>
    {card ? <>
      <p className="srs-front" data-srs-front>{card.front}</p>
      {revealed
        ? <p className="srs-back" data-srs-back>{card.back || t("No answer stored.")}</p>
        : <p className="srs-wait" data-srs-wait>{t("Space to reveal")}</p>}
      <div className="srs-grades" role="group" aria-label={t("Grade this card")}>
        {grades.map((value, order) => <button type="button" key={value} data-srs-grade={value} disabled={busy}
          title={card.next?.[value] ? `${t(gradeLabels[value])} · ${interval(card.next[value].due)}` : t(gradeLabels[value])}
          onClick={() => { if (!revealed) setRevealed(true); else void grade(value); }}>
          <span>{order + 1} {t(gradeLabels[value])}</span>
          <small>{card.next?.[value] ? interval(card.next[value].due) : ""}</small>
        </button>)}
      </div>
      <div className="srs-actions">
        {isEstudioSource(card.source) && <button type="button" data-srs-source disabled={busy}
          onClick={() => void jumpToSource(card)}>{t("Jump to source")}</button>}
        <button type="button" data-srs-next disabled={remaining <= 0} onClick={() => { setIndex(index + 1); setRevealed(false); }}>{t("Skip")}</button>
        <span className="srs-hint">{t("Space reveals · 1-4 grades · Esc closes")}</span>
      </div>
    </> : !loading && <div className="srs-empty">
      <p>{due.total ? t("Nothing is due. The next review comes back on its own.") : t("No study cards yet. Miss a hidden label to make one.")}</p>
      <div className="srs-actions"><button type="button" data-srs-close onClick={close}>{t(inline ? "Back" : "Close")}</button></div>
    </div>}
    {error && <p className="srs-error" role="alert">{error}</p>}
  </aside>;
  return inline ? body : createPortal(body, document.body);
}
