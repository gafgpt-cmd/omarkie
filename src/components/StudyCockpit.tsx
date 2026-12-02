import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, NotebookTabs } from "lucide-react";
import { MISS_STORE, READ_STORE, readKeys, readMisses, type PersonalQuote } from "../../shared/fold-personal.mjs";
import { noteMasteryMap, selectMasteryNote, type MasteryCardSample, type RetentionSummary } from "../../shared/mastery-map.mjs";
import { studyMemory, type StudySection } from "../../shared/study-sections.mjs";
import { t } from "../i18n";
import { Dialog } from "./Dialog";
import { Bolt } from "./fold/Bolt";
import SrsPanel from "./SrsPanel";
import "./study-cockpit.css";

export interface CockpitTarget { note: string; section?: string; source?: string; evidence?: readonly PersonalQuote[]; exact?: boolean }
interface Due { id: string; note: string; front: string }
interface Weak extends CockpitTarget { id: string; front: string; weight: number; kind: "card" | "exam" }
interface Unread { note: string; section: StudySection }
interface Inventory { notes: Set<string>; sectionsByNote: Map<string, StudySection[]>; unread: Unread[]; misses: Weak[] }
interface Snapshot extends Inventory { due: Due[]; weak: Weak[]; mastery: MasteryCardSample[]; retention: RetentionSummary }
interface CardRows { due: Due[]; weak: Omit<Weak, "kind">[]; nextDue: number | null; mastery?: MasteryCardSample[]; retention?: RetentionSummary }
interface SectionPage { notes: { note: string; sections: StudySection[] }[]; next: string | null }

const pageSize = 10;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

async function query<T>(action: string, options?: { after: string }) {
  const reply = await window.desktop?.glass?.({ action, ...options });
  if (!reply?.ok) throw new Error(reply?.error ?? t("Could not load the study cockpit."));
  return reply.value as T;
}

async function inventory(vault: string, signal: AbortSignal): Promise<Inventory> {
  const notes = new Set<string>(), sectionsByNote = new Map<string, StudySection[]>(), unread: Unread[] = [], misses: Weak[] = [];
  let after = "";
  do {
    const batch = await query<SectionPage>("study-sections", { after });
    if (signal.aborted) break;
    for (const { note, sections } of batch.notes) {
      notes.add(note);
      sectionsByNote.set(note, sections);
      const memory = studyMemory(vault, note), read = readKeys(localStorage.getItem(READ_STORE + memory));
      for (const section of sections) if (!read.has(section.key)) unread.push({ note, section });
      for (const miss of readMisses(localStorage.getItem(MISS_STORE + memory))) {
        misses.push({ kind: "exam", id: miss.id, note, front: miss.cue, evidence: miss.evidence, weight: miss.count });
      }
    }
    after = batch.next ?? "";
  } while (after);
  return { notes, sectionsByNote, unread, misses };
}

function Lane<T>({ id, icon, title, empty, rows, action, row }: {
  id: string; icon: ReactNode; title: string; empty: string; rows: readonly T[];
  action?: ReactNode; row(item: T): ReactNode;
}) {
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1), at = Math.min(page, last);
  return <section className="cockpit-lane" aria-labelledby={`cockpit-${id}`} data-lane={id}>
    <header><h3 id={`cockpit-${id}`}>{icon}{title}</h3><output>{rows.length}</output></header>
    {action}
    {rows.length ? <ul>{rows.slice(at * pageSize, (at + 1) * pageSize).map(row)}</ul> : <p>{empty}</p>}
    {last > 0 && <nav className="cockpit-pages" aria-label={title}>
      <button type="button" disabled={!at} onClick={() => setPage(at - 1)}>{t("上一个")}</button>
      <span aria-live="polite">{at + 1} / {last + 1}</span>
      <button type="button" disabled={at === last} onClick={() => setPage(at + 1)}>{t("下一个")}</button>
    </nav>}
  </section>;
}

// `note` is the note on screen: its unread sections lead the list.
export default function StudyCockpit({ vault, note: current, close, openSource }: {
  vault: string; note?: string | null; close(): void; openSource(target: CockpitTarget): Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  const [review, setReview] = useState<{ id?: string } | null>(null);
  const [jumping, setJumping] = useState(false), [jumpError, setJumpError] = useState("");
  const sheet = useRef<HTMLDivElement>(null), reviewTrigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (review || !reviewTrigger.current) return;
    const trigger = reviewTrigger.current;
    reviewTrigger.current = null;
    (trigger.isConnected ? trigger : sheet.current?.closest(".utility-dialog")?.querySelector<HTMLButtonElement>(".dialog-heading button"))?.focus();
  }, [review]);

  useEffect(() => {
    const life = new AbortController();
    let cached: Inventory | undefined, revision: number | undefined;
    let refreshTimer = 0, dueTimer = 0, running = false, pending = false, dirty = true;
    const enqueue = () => {
      clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refresh(), 80);
    };
    const refreshInventory = () => { dirty = true; enqueue(); };
    async function refresh() {
      if (running) { pending = true; return; }
      running = true;
      clearTimeout(dueTimer);
      const load = dirty || !cached ? inventory(vault, life.signal) : Promise.resolve(cached);
      dirty = false;
      try {
        const [current, cards] = await Promise.all([load, query<CardRows>("study-cards")]);
        if (life.signal.aborted) return;
        cached = current;
        const due = cards.due.filter(card => current.notes.has(card.note));
        const weak = [...current.misses];
        for (const card of cards.weak) if (current.notes.has(card.note)) weak.push({ ...card, kind: "card" });
        weak.sort((a, b) => b.weight - a.weight || byText(a.note, b.note) || byText(a.id, b.id));
        const mastery = (cards.mastery ?? []).filter(card => current.notes.has(card.note));
        const retention = cards.retention ?? { windows: [7, 30, 90].map(days => ({ days, total: 0, passed: 0, rate: null })), streakDays: 0 };
        setSnapshot({ ...current, due, weak, mastery, retention });
        setFailed(false);
        const delay = cards.nextDue === null ? 60_000 : Math.min(60_000, Math.max(50, cards.nextDue - Date.now()));
        dueTimer = window.setTimeout(() => { if (!document.hidden) enqueue(); }, delay);
      } catch {
        if (!life.signal.aborted) { dirty = true; setFailed(true); }
      } finally {
        running = false;
        if (pending && !life.signal.aborted) { pending = false; enqueue(); }
      }
    }
    void refresh();
    const stopStorage = window.desktop?.onGlassStorage?.((status: { index?: { studyRevision?: number } } | null) => {
      const next = status?.index?.studyRevision;
      if (next !== undefined && next !== revision) { revision = next; refreshInventory(); }
    });
    const stopCards = window.desktop?.onGlassChanged?.((event: { action?: string } | undefined) => {
      if (event?.action?.startsWith("srs-")) enqueue();
    });
    const stored = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(READ_STORE) || event.key.startsWith(MISS_STORE)) refreshInventory();
    };
    window.addEventListener("focus", enqueue);
    window.addEventListener("omarkie:study-changed", enqueue);
    window.addEventListener("omarkie:study-progress", refreshInventory);
    window.addEventListener("storage", stored);
    return () => {
      life.abort(); clearTimeout(refreshTimer); clearTimeout(dueTimer); stopStorage?.(); stopCards?.();
      window.removeEventListener("focus", enqueue);
      window.removeEventListener("omarkie:study-changed", enqueue);
      window.removeEventListener("omarkie:study-progress", refreshInventory);
      window.removeEventListener("storage", stored);
    };
  }, [vault, retry]);

  async function jump(target: CockpitTarget) {
    setJumping(true); setJumpError("");
    try { await openSource(target); close(); }
    catch (failure) { setJumpError((failure as Error).message); }
    finally { setJumping(false); }
  }
  function start(trigger: HTMLButtonElement, id?: string) {
    reviewTrigger.current = trigger;
    setReview({ id });
  }

  return <Dialog title={t("Study cockpit")} close={close}><div ref={sheet} className="study-cockpit">
    <div hidden={!!review}>
      {!snapshot && !failed && <p role="status">{t("Loading notes…")}</p>}
      {failed && <p className="cockpit-error" role="alert">{t("Could not load the study cockpit.")} <button type="button" onClick={() => { setFailed(false); setRetry(retry + 1); }}>{t("Retry study query")}</button></p>}
      {jumpError && <p className="cockpit-error" role="alert">{jumpError}</p>}
      {snapshot && (() => {
        const mapNote = selectMasteryNote(snapshot.sectionsByNote, current);
        const mapSections = mapNote ? snapshot.sectionsByNote.get(mapNote) ?? [] : [];
        const mapCards = mapNote ? snapshot.mastery.filter(c => c.note === mapNote) : [];
        const masteryMap = mapNote && mapSections.length ? noteMasteryMap(mapSections, mapCards) : null;
        return <>
          <section className="cockpit-retention" aria-label={t("Retention stats")} data-retention-stats>
            <div className="cockpit-retention-windows">
              {snapshot.retention.windows.map(win => <div key={win.days} className="cockpit-retention-pill" data-retention-days={win.days}>
                <small>{t("{{days}}d retention", { days: win.days })}</small>
                <strong>{win.rate === null ? "—" : `${win.rate}%`}</strong>
                <span>{t("{{passed}}/{{total}}", { passed: win.passed, total: win.total })}</span>
              </div>)}
              <div className="cockpit-retention-pill" data-retention-streak>
                <small>{t("Streak")}</small>
                <strong>{t("{{days}}d", { days: snapshot.retention.streakDays })}</strong>
              </div>
            </div>
          </section>
          {masteryMap && <section className="cockpit-mastery" aria-label={t("Mastery map")} data-mastery-map={mapNote}>
            <header>
              <h3>{t("Mastery map")} <small>{mapNote}</small></h3>
              <span className="cockpit-mastery-legend">
                <span data-mastery-state="solid">{t("Solid")}: {masteryMap.summary.solid}</span>
                <span data-mastery-state="shaky">{t("Shaky")}: {masteryMap.summary.shaky}</span>
                <span data-mastery-state="weak">{t("Weak")}: {masteryMap.summary.weak}</span>
              </span>
            </header>
            <ul className="cockpit-mastery-list">
              {masteryMap.sections.map(sec => <li key={sec.key}>
                <button type="button" data-mastery-section={sec.key} data-mastery-state={sec.state} disabled={jumping}
                  onClick={() => void jump({ note: mapNote!, section: sec.key })}>
                  <span className="cockpit-mastery-dot" aria-hidden="true" />
                  <strong>{sec.text || t("Before the first heading")}</strong>
                  <small>{sec.cards ? t("{{cards}} cards · {{days}}d", { cards: sec.cards, days: sec.stability }) : t("Unseen")}</small>
                </button>
              </li>)}
            </ul>
          </section>}
          <div className="cockpit-grid">
            <Lane id="due" icon={<NotebookTabs size={16} aria-hidden="true" />} title={t("Due cards")} empty={t("No cards due")} rows={snapshot.due}
              action={snapshot.due.length > 0 && <div className="dialog-actions cockpit-review">
                <button className="primary-button" type="button" onClick={event => start(event.currentTarget)}>{t("Review due cards")}</button>
              </div>}
              row={card => <li key={card.id}><button type="button" onClick={event => start(event.currentTarget, card.id)}><strong>{card.front}</strong><small>{card.note}</small></button></li>} />
            <Lane id="weak" icon={<Bolt />} title={t("Weak spots")} empty={t("No weak spots yet.")} rows={snapshot.weak}
              row={spot => <li key={JSON.stringify([spot.kind, spot.note, spot.id])}><button type="button" disabled={jumping} onClick={() => void jump(spot)}>
                <strong>{spot.front}</strong><small>{spot.note}</small><small className="cockpit-weight">{spot.kind === "card" ? t("Forgot {{count}} times in review", { count: spot.weight }) : t("Missed {{count}} times in the quiz", { count: spot.weight })}</small>
              </button></li>} />
            <Lane id="unread" icon={<BookOpen size={16} aria-hidden="true" />} title={t("Unread sections")} empty={t("No unread sections.")} rows={[...snapshot.unread.filter(row => row.note === current), ...snapshot.unread.filter(row => row.note !== current)]}
              row={({ note, section }) => <li key={JSON.stringify([note, section.key])}><button type="button" disabled={jumping} onClick={() => void jump({ note, section: section.key })}>
                <strong>{section.text || t("Before the first heading")}</strong><small>{note}</small>
              </button></li>} />
          </div>
        </>;
      })()}
    </div>
    {review && snapshot && <SrsPanel close={() => setReview(null)} notes={snapshot.notes} start={review.id}
      openSource={async card => { await openSource({ ...card, exact: true }); close(); }} />}
  </div></Dialog>;
}
