import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, LayoutDashboard, ListChecks, NotebookTabs, X } from "lucide-react";
import { MISS_STORE, READ_STORE, readKeys, readMisses, type PersonalQuote } from "../../shared/fold-personal.mjs";
import { noteMasteryMap, selectMasteryNote, type MasteryCardSample, type RetentionSummary } from "../../shared/mastery-map.mjs";
import { studyMemory, type StudySection } from "../../shared/study-sections.mjs";
import type { StudyPlaylistItem } from "../../shared/study-playlist.mjs";
import { layerCounts } from "../../shared/glass-layers.mjs";
import type { GlassMagnet } from "../glass/glass-model";
import { t } from "../i18n";
import { HelpButton } from "./HelpButton";
import { useRightPanel } from "./right-panel";
import { Bolt } from "./fold/Bolt";
import SrsPanel, { glassCall } from "./SrsPanel";
import { HelpTip, StudySteps } from "./StudySteps";
import "./payload.css";
import "./study-cockpit.css";

// Where a cockpit number is made: the Study panel, Learning mode (layers + presets), Fold, Glass, or the note board.
export type StudyPlace = "study-make" | "study-quiz" | "study-review" | "learning" | "fold" | "glass" | "board";
export interface CockpitTarget { note: string; section?: string; source?: string; evidence?: readonly PersonalQuote[]; exact?: boolean }
interface Due { id: string; note: string; front: string; planned?: boolean }
interface Weak extends CockpitTarget { id: string; front: string; weight: number; kind: "card" | "exam" }
interface Unread { note: string; section: StudySection }
interface Inventory { notes: Set<string>; sectionsByNote: Map<string, StudySection[]>; unread: Unread[]; misses: Weak[] }
interface Snapshot extends Inventory { due: Due[]; weak: Weak[]; mastery: MasteryCardSample[]; retention: RetentionSummary; playlist: PlaylistState }
interface PlaylistState { file: string | null; items: StudyPlaylistItem[] }
interface CardRows { due: Due[]; weak: Omit<Weak, "kind">[]; nextDue: number | null; mastery?: MasteryCardSample[]; retention?: RetentionSummary }
interface NoteCounts { layers: number; drafts: number; media: number; board: number }
interface SectionPage { notes: { note: string; sections: StudySection[] }[]; next: string | null }

const pageSize = 10;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

async function query<T>(action: string, options?: Record<string, unknown>) {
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
// The plan docks beside the page: an item moves the page to its place and the plan stays open; Esc or × closes it.
export default function StudyCockpit({ vault, note: current, close, openSource, openBoard, go }: {
  vault: string; note?: string | null; close(): void; openSource(target: CockpitTarget): Promise<void>; openBoard?(target: CockpitTarget): Promise<void>; go?(place: StudyPlace): void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [onNote, setOnNote] = useState<NoteCounts>();
  const [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  const [review, setReview] = useState<{ id?: string } | null>(null), [returnTo, setReturnTo] = useState<HTMLButtonElement | null>(null);
  const [jumping, setJumping] = useState(false), [jumpError, setJumpError] = useState("");
  const [shown, setShown] = useState<{ key: string; place: string; note: string }>();
  const side = useRightPanel("study-plan");
  const body = useRef<HTMLDivElement>(null), closer = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { body.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (review || !returnTo) return;
    const trigger = returnTo;
    (trigger.isConnected ? trigger : closer.current)?.focus();
  }, [review, returnTo]);

  useEffect(() => {
    const life = new AbortController();
    let cached: Inventory | undefined, revision: number | undefined;
    let refreshTimer = 0, dueTimer = 0, running = false, pending = false, dirty = true;
    const enqueue = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refresh(), 80);
    };
    const refreshInventory = () => { dirty = true; enqueue(); };
    async function refresh() {
      if (running) { pending = true; return; }
      running = true;
      window.clearTimeout(dueTimer);
      const load = dirty || !cached ? inventory(vault, life.signal) : Promise.resolve(cached);
      dirty = false;
      try {
        const [current, cards, playlist] = await Promise.all([
          load,
          query<CardRows>("study-cards"),
          query<PlaylistState>("study-playlist").catch(() => ({ file: null, items: [] })),
        ]);
        if (life.signal.aborted) return;
        cached = current;
        const due = cards.due.filter(card => current.notes.has(card.note));
        const weak = [...current.misses];
        for (const card of cards.weak) if (current.notes.has(card.note)) weak.push({ ...card, kind: "card" });
        weak.sort((a, b) => b.weight - a.weight || byText(a.note, b.note) || byText(a.id, b.id));
        const mastery = (cards.mastery ?? []).filter(card => current.notes.has(card.note));
        const retention = cards.retention ?? { windows: [7, 30, 90].map(days => ({ days, total: 0, passed: 0, rate: null })), streakDays: 0 };
        setSnapshot({ ...current, due, weak, mastery, retention, playlist });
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
    const stopStorage = window.desktop?.onGlassStorage?.(status => {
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
      life.abort(); window.clearTimeout(refreshTimer); window.clearTimeout(dueTimer); stopStorage?.(); stopCards?.();
      window.removeEventListener("focus", enqueue);
      window.removeEventListener("omarkie:study-changed", enqueue);
      window.removeEventListener("omarkie:study-progress", refreshInventory);
      window.removeEventListener("storage", stored);
    };
  }, [vault, retry]);

  // This note's Glass: which layers hold something, AI drafts waiting for a yes, media/timeline marks, board clips.
  useEffect(() => {
    if (!current || !window.desktop?.glass) return;
    let live = true;
    const load = () => void glassCall({ note: current, action: "show" })
      .then((value: { magnets?: GlassMagnet[] }) => {
        if (!live) return;
        const magnets = (value.magnets ?? []).filter(magnet => !magnet.deleted);
        const counts = layerCounts(magnets);
        const kind = (magnet: GlassMagnet) => magnet.kind ?? magnet.fields.kind;
        setOnNote({
          layers: Object.values(counts).filter(count => count > 0).length,
          drafts: magnets.filter(magnet => kind(magnet) === "card" && magnet.fields.proposed === true).length,
          media: counts.media ?? 0,
          board: magnets.filter(magnet => kind(magnet) === "board").length,
        });
      }, () => { if (live) setOnNote(undefined); });
    load();
    window.addEventListener("omarkie:study-changed", load);
    return () => { live = false; window.removeEventListener("omarkie:study-changed", load); };
  }, [current]);

  function place(to: StudyPlace) { go?.(to); }
  // A step or pill with cards due starts the inline review; focus comes back to the button that started it.
  function startHere() { const at = document.activeElement; if (at instanceof HTMLButtonElement) start(at); }

  async function jump(target: CockpitTarget, key: string, place: string, open = openSource) {
    setJumping(true); setJumpError("");
    try { await open(target); setShown({ key, place, note: target.note }); }
    catch (failure) { setJumpError((failure as Error).message); }
    finally { setJumping(false); }
  }
  async function togglePlaylistItem(item: StudyPlaylistItem, done: boolean) {
    setJumpError("");
    try {
      const playlist = await query<PlaylistState>("study-playlist-toggle", { line: item.line, done });
      setSnapshot(prev => prev ? { ...prev, playlist } : prev);
      return playlist;
    } catch (failure) {
      setJumpError((failure as Error).message);
      return null;
    }
  }

  async function openNextUnread(items: readonly StudyPlaylistItem[], afterLine = 0) {
    const next = items.find(item => !item.done && item.note && item.line > afterLine)
      ?? items.find(item => !item.done && item.note);
    if (next?.note) await jump({ note: next.note }, `playlist:${next.id}`, next.title);
  }

  const here = (key: string) => shown?.key === key ? "location" as const : undefined;
  function start(trigger: HTMLButtonElement, id?: string) {
    setReturnTo(trigger);
    setReview({ id });
  }

  return <aside className="payload-panel study-plan" data-side-tile="plan" data-focus-region="side" aria-label={t("Study cockpit")} {...side.attributes}
    onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    {side.edge}
    <header>
      <h2>{t("Study cockpit")}</h2>
      <HelpButton topic="cockpit" />
      <span className="right-panel-actions">{side.toggle}
        <button ref={closer} type="button" className="icon-button" aria-label={t("Close study plan")} title={t("Close study plan")} onClick={close}><X size={15} aria-hidden="true" /></button></span>
    </header>
    <div ref={body} className="study-cockpit side-tile-body" tabIndex={0} data-side-tile-body>
    <div hidden={!!review}>
      {snapshot && <p className="cockpit-status" role="status">{shown ? t("Showing {{place}} in {{note}}. The plan stays open.", { place: shown.place, note: shown.note })
        : t("Press an item to go to it in the note. The plan stays open.")}</p>}
      {!snapshot && !failed && <p role="status">{t("Loading notes…")}</p>}
      {failed && <p className="cockpit-error" role="alert">{t("Could not load the study cockpit.")} <button type="button" onClick={() => { body.current?.focus({ preventScroll: true }); setFailed(false); setRetry(retry + 1); }}>{t("Retry study query")}</button></p>}
      {jumpError && <p className="cockpit-error" role="alert">{jumpError}</p>}
      {snapshot && (() => {
        const mapNote = selectMasteryNote(snapshot.sectionsByNote, current);
        const mapSections = mapNote ? snapshot.sectionsByNote.get(mapNote) ?? [] : [];
        const mapCards = mapNote ? snapshot.mastery.filter(c => c.note === mapNote) : [];
        const masteryMap = mapNote && mapSections.length ? noteMasteryMap(mapSections, mapCards) : null;
        const quizGo = snapshot.due.length ? startHere : current && go ? () => place("study-quiz") : undefined;
        const noteCount = (key: keyof NoteCounts | "fold", count: number, label: string, tip: string, to: StudyPlace) =>
          <li key={key}><button type="button" data-cockpit-count={key} title={tip} aria-label={t("{{step}}: {{total}}", { step: label, total: count })}
            disabled={!go} onClick={() => place(to)}><strong>{count}</strong><small>{label}</small></button></li>;
        const playlistItems = snapshot.playlist.items;
        const playlistDone = playlistItems.filter(item => item.done).length;
        const activePlaylistItem = current ? playlistItems.find(item => item.note === current) : undefined;
        const hasUnreadNote = playlistItems.some(item => !item.done && item.note);
        return <>
          {playlistItems.length > 0 && <section className="cockpit-lane cockpit-playlist" aria-labelledby="cockpit-playlist" data-lane="playlist">
            <header>
              <h3 id="cockpit-playlist"><ListChecks size={16} aria-hidden="true" />{t("Study playlist")}</h3>
              <output>{playlistDone} / {playlistItems.length}</output>
            </header>
            <div className="cockpit-playlist-actions">
              <button type="button" disabled={jumping || !hasUnreadNote} onClick={() => void openNextUnread(playlistItems)}>{t("Next unread")}</button>
              {activePlaylistItem && !activePlaylistItem.done && <button type="button" className="primary-button" disabled={jumping} onClick={async () => {
                const updated = await togglePlaylistItem(activePlaylistItem, true);
                if (updated) await openNextUnread(updated.items, activePlaylistItem.line);
              }}>{t("Mark done & next")}</button>}
            </div>
            <ul className="cockpit-playlist-list">
              {playlistItems.map(item => <li key={item.id} className={item.done ? "is-done" : undefined}>
                <input type="checkbox" checked={item.done} aria-label={t("Mark {{title}} as read", { title: item.title })}
                  onChange={event => void togglePlaylistItem(item, event.target.checked)} />
                <button type="button" disabled={jumping || !item.note} aria-current={item.note && item.note === current ? "location" : here(`playlist:${item.id}`)}
                  onClick={() => item.note && void jump({ note: item.note }, `playlist:${item.id}`, item.title)}>
                  <strong>{item.title}</strong>
                  {item.section && <small>{item.section}</small>}
                </button>
              </li>)}
            </ul>
            {playlistDone === playlistItems.length && <p>{t("All playlist items done.")}</p>}
          </section>}
          <section className="cockpit-flow" aria-label={t("Study flow")} data-cockpit-flow>
            <header>
              <h3>{t("One review queue")}</h3>
              <HelpTip feature={t("Study cockpit")} who={t("You study · the app counts and plans")}
                does={t("Every card, quiz and exam answer lands in one review queue. Each number opens where it is made.")}
                needs={t("Needs cards or questions: open a note, then Make.")}
                jump={current && go ? { label: t("Make questions"), run: () => place("study-make") } : undefined} />
            </header>
            <StudySteps counts={{ make: snapshot.mastery.length, quiz: snapshot.due.length, grade: snapshot.retention.windows[0]?.total ?? 0, review: snapshot.weak.length }}
              says={{ make: t("{{count}} cards in the review queue.", { count: snapshot.mastery.length }), quiz: t("{{count}} due now.", { count: snapshot.due.length }),
                grade: t("{{count}} graded in the last 7 days.", { count: snapshot.retention.windows[0]?.total ?? 0 }), review: t("{{count}} weak spots to look at again.", { count: snapshot.weak.length }) }}
              go={{
                make: current && go ? () => place("study-make") : undefined,
                quiz: quizGo,
                grade: quizGo,
                review: current && go ? () => place("study-review") : undefined,
              }} />
          </section>
          {current && <section className="cockpit-note" aria-label={t("This note")} data-cockpit-note={current}>
            <h3>{t("This note")} <small>{current}</small></h3>
            <ul>
              {noteCount("layers", onNote?.layers ?? 0, t("Layers"), t("Layers holding something. Opens the Layers list."), "learning")}
              {noteCount("fold", snapshot.unread.filter(row => row.note === current).length, t("Unread in Fold"), t("Sections not read yet. Opens Fold."), "fold")}
              {noteCount("drafts", onNote?.drafts ?? 0, t("AI drafts"), t("Study-up cards drafted by AI, waiting for your yes. Opens Glass."), "glass")}
              {noteCount("media", onNote?.media ?? 0, t("Media and timeline"), t("Voice, images, timestamps and timeline marks. Opens Glass."), "glass")}
              {noteCount("board", onNote?.board ?? 0, t("Board"), t("Clips sent to this note's board. Opens the board."), "board")}
            </ul>
          </section>}
          <section className="cockpit-retention" aria-label={t("Retention stats")} data-retention-stats>
            <div className="cockpit-retention-windows">
              {snapshot.retention.windows.map(win => <button type="button" key={win.days} className="cockpit-retention-pill" data-retention-days={win.days}
                title={t("Grades from the review queue. Opens the quiz.")} aria-disabled={!quizGo || undefined} onClick={() => quizGo?.()}>
                <small>{t("{{days}}d retention", { days: win.days })}</small>
                <strong>{win.rate === null ? "—" : `${win.rate}%`}</strong>
                <span>{t("{{passed}}/{{total}}", { passed: win.passed, total: win.total })}</span>
              </button>)}
              <button type="button" className="cockpit-retention-pill" data-retention-streak
                title={t("Days in a row with a graded card. Opens the quiz.")} aria-disabled={!quizGo || undefined} onClick={() => quizGo?.()}>
                <small>{t("Streak")}</small>
                <strong>{t("{{days}}d", { days: snapshot.retention.streakDays })}</strong>
              </button>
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
                <button type="button" data-mastery-section={sec.key} data-mastery-state={sec.state} disabled={jumping} title={t("Go to this section in the note")}
                  aria-current={here(JSON.stringify([mapNote, sec.key]))} onClick={() => void jump({ note: mapNote!, section: sec.key }, JSON.stringify([mapNote, sec.key]), sec.text || t("Before the first heading"))}>
                  <span className="cockpit-mastery-dot" aria-hidden="true" />
                  <strong>{sec.text || t("Before the first heading")}</strong>
                  <small>{sec.cards ? t("{{count}} cards · {{days}}d", { count: sec.cards, days: sec.stability }) : t("Unseen")}</small>
                </button>
              </li>)}
            </ul>
          </section>}
          <div className="cockpit-grid">
            <Lane id="due" icon={<NotebookTabs size={16} aria-hidden="true" />} title={t("Due cards")} empty={t("No cards due")} rows={snapshot.due}
              action={snapshot.due.length > 0 && <div className="dialog-actions cockpit-review">
                <button className="primary-button" type="button" onClick={event => start(event.currentTarget)}>{t("Review due cards")}</button>
              </div>}
              row={card => <li key={card.id}><button type="button" onClick={event => start(event.currentTarget, card.id)}><strong>{card.front}</strong><small>{card.planned ? t("{{note}}, new from the AI study plan", { note: card.note }) : card.note}</small></button></li>} />
            <Lane id="weak" icon={<Bolt />} title={t("Weak spots")} empty={t("No weak spots yet.")} rows={snapshot.weak}
              row={spot => <li key={JSON.stringify([spot.kind, spot.note, spot.id])}><button type="button" disabled={jumping} title={t(openBoard ? "Open this on the note's board" : "Go to where this comes from in the note")}
                aria-current={here(JSON.stringify([spot.kind, spot.note, spot.id]))} onClick={() => void jump(spot, JSON.stringify([spot.kind, spot.note, spot.id]), spot.front, openBoard)}>
                {openBoard && <LayoutDashboard className="cockpit-board-icon" size={14} aria-hidden="true" />}<strong>{spot.front}</strong><small>{spot.note}</small><small className="cockpit-weight">{spot.kind === "card" ? t("Forgot {{count}} times in review", { count: spot.weight }) : t("Missed {{count}} times in the quiz", { count: spot.weight })}</small>
              </button></li>} />
            <Lane id="unread" icon={<BookOpen size={16} aria-hidden="true" />} title={t("Unread sections")} empty={t("No unread sections.")} rows={[...snapshot.unread.filter(row => row.note === current), ...snapshot.unread.filter(row => row.note !== current)]}
              row={({ note, section }) => <li key={JSON.stringify([note, section.key])}><button type="button" disabled={jumping} title={t("Go to this section in the note")}
                aria-current={here(JSON.stringify([note, section.key]))} onClick={() => void jump({ note, section: section.key }, JSON.stringify([note, section.key]), section.text || t("Before the first heading"))}>
                <strong>{section.text || t("Before the first heading")}</strong><small>{note}</small>
              </button></li>} />
          </div>
        </>;
      })()}
    </div>
    {review && snapshot && <SrsPanel close={() => setReview(null)} notes={snapshot.notes} start={review.id}
      openSource={card => openSource({ ...card, exact: true })} />}
    </div>
  </aside>;
}
