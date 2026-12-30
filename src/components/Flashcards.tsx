import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  asCard, cardsPerNote, fallbackQuestion, freshImports, sectionQuestion, plainHighlights, rateFlashcard, sourceDraft, startFlashcardReview, suggestCards,
  type CardDraft, type ImportedDraft, type ReviewSession,
} from "../flashcards";
import { stickyFromMagnet, type GlassMagnet } from "../glass/glass-model";
import type { SrsGrade } from "../glass/srs-model";
import type { ReadingEntry, ReadingStore, ReadingTarget } from "../../shared/reading-store.ts";
import { collectReadingItems } from "../../shared/reading-collector.ts";
import { parseInlineCards } from "../../shared/inline-cards.mjs";
import { generateQuestions, mimicExam } from "../../shared/question-gen.mjs";
import { readingClipId } from "../../shared/incremental-reading.mjs";
import { host } from "../host";
import { language, t } from "../i18n";
import { useOneStep } from "../app-history";
import { submitKept, useKept } from "../kept-drafts";
import { QuestionSpeech } from "./QuestionSpeech";
import { QuickReview } from "./QuickReview";
import SpatialRecall from "./SpatialRecall";
import { glassCall, interval } from "./SrsPanel";
import { HelpTip, StudySteps, type StudyStep } from "./StudySteps";
import "./flashcards.css";
import { HelpButton } from "./HelpButton";

export interface FlashcardPanel {
  target?: ReadingTarget;
  answer?: { front: string; back: string };
  /** Drafts proposed by the Spaced Repetition port; `found` counts every card it parsed. */
  imported?: { drafts: ImportedDraft[]; found: number };
  /** Study highlights still without a card (from Fold view's strip): their drafts wait for review, never saved by themselves. */
  highlights?: ReadingTarget[];
  /** OM-203 Study button: "auto" opens at the first step with work (cards made: Quiz; none: Make); "review" opens at Review. */
  start?: "auto" | "review";
  /** One click from an empty Exam: generate questions from the note, save them, then quiz them. */
  generate?: boolean;
}

type Draft = CardDraft & { selected: boolean; typed?: boolean; unreadable?: boolean };
// A panel request fills the drafts once: remounting on a tab switch must not offer them again.
const seeded = new WeakSet<FlashcardPanel>();
// New drafts never push out ones the reader has typed in.
const offered = (next: Draft[]) => (current: Draft[] | null) => [...next, ...current?.filter(draft => draft.typed) ?? []];
const grades: SrsGrade[] = ["again", "hard", "good", "easy"];
const dueDay = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
const spatialKey = "omarkie:spatial-recall";
const noEdits: Record<string, undefined> = {};

export default function Flashcards({ id, memory, note, vault, content, panel, close }: {
  id: string; memory: string; note?: string; vault?: string | null; content: string; panel: FlashcardPanel;
  close(): void;
}) {
  const callGlass = useCallback((request: Record<string, unknown>) => glassCall(vault ? { ...request, vault } : request), [vault]);
  const [store] = useState<ReadingStore | undefined>(() => window.desktop?.readingStore ? host.readingStore : undefined);
  const [entries, setEntries] = useState<ReadingEntry[] | null>(() => store ? null : []);
  const [loading, setLoading] = useState(!!store), [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useKept<Draft[] | null>(`${memory}\ncards:drafts`, null);
  const [importNote, setImportNote] = useKept(`${memory}\ncards:note`, "");
  const [session, setSession] = useState<ReviewSession | null>(null), [quick, setQuick] = useState(panel.start === "review");
  const [mimicOpen, setMimicOpen] = useKept(`${memory}\ncards:mimic`, false), [pastExam, setPastExam] = useKept(`${memory}\ncards:exam`, "");
  const [edits, setEdits] = useKept<Record<string, { front: string; back: string } | undefined>>(`${memory}\ncards:edits`, noEdits);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  // OM-170: on by default; the review remembers an off switch.
  const [spatial, setSpatial] = useState(() => localStorage.getItem(spatialKey) !== "off");
  // Study flow: cards graded in this panel (Review shows them with their next date) and the last one-click batch (Undo removes it).
  const [graded, setGraded] = useState<{ id: string; front: string; due?: string }[]>([]);
  const [made, setMade] = useState<string[] | null>(null);
  const [removed, setRemoved] = useState<ReadingEntry[] | null>(null);
  const [pending, setPending] = useState<FlashcardPanel | null>(panel.start === "auto" || panel.generate ? panel : null);
  const [loadedFor, setLoadedFor] = useState<FlashcardPanel | null>(null);
  const locked = useRef(false), focusWasHere = useRef(false), action = useRef<HTMLButtonElement>(null), shown = useRef(0);
  const region = useRef<HTMLElement>(null);
  const activePanel = useRef(panel);
  useLayoutEffect(() => { activePanel.current = panel; }, [panel]);
  const selected = drafts?.filter(draft => draft.selected) || [];
  // OM-151: active one-capture marks (highlight + card + FSRS review item, same object) join the cards list with no copy.
  const cards = (entries ?? []).flatMap(entry => {
    const stored = asCard(entry);
    return stored ? [{ ...stored, capture: entry.type === "mark" }] : [];
  });
  const manualCards = cards.filter(item => !item.capture).length;
  const capturedCards = cards.length - manualCards;
  const overLimit = t("A note holds at most {{limit}} cards; this one has {{total}}. Untick or delete some first.", { limit: cardsPerNote, total: manualCards });
  const card = session?.queue[0];
  const cardSource = !session ? "" : session.mode === "glass"
    ? (session.queue[0]?.note ?? "")
    : session.queue[0] ? [session.queue[0].document, ...(session.queue[0].anchor?.headings ?? [])].join(" › ") : "";

  const [prevPanel, setPrevPanel] = useState(panel);
  if (prevPanel !== panel) {
    setPrevPanel(panel);
    setSession(null);
    setQuick(panel.start === "review");
    setConfirmClearAll(false);
    setError("");
    setGraded([]);
    setMade(null);
    setRemoved(null);
    setPending(panel.start === "auto" || panel.generate ? panel : null);
  }

  useEffect(() => {
    let current = true;
    if (!store) return;
    void store(id, { action: "list", types: ["card", "note", "mark"], studyNotes: true }).then(items => {
      if (!current) return;
      setEntries(items);
      setLoadedFor(panel);
      if (seeded.has(panel)) return;
      seeded.add(panel);
      const existing = items.flatMap(item => asCard(item) ?? []), manual = items.filter(item => item.type === "card").length;
      const seed = (next: ImportedDraft[]) => {
        setDrafts(offered(next.map(draft => ({ ...draft, id: crypto.randomUUID(), type: "card", selected: true }))));
        setQuick(false);
      };
      if (panel.imported) {
        const { fresh, saved, skipped } = freshImports(existing, panel.imported.drafts, manual);
        seed(fresh);
        const dated = fresh.filter(draft => draft.schedule).length, unreadable = fresh.filter(draft => draft.unreadable).length;
        setImportNote([
          t("Spaced Repetition: {{found}} cards found, {{fresh}} new.", { found: panel.imported.found, fresh: fresh.length }),
          saved ? t("{{saved}} already saved.", { saved }) : "",
          skipped ? t("{{skipped}} left out: a note holds at most {{limit}} cards.", { skipped, limit: cardsPerNote }) : "",
          dated ? t("{{count}} keep their review date.", { count: dated }) : "",
          unreadable ? t("{{count}} have a review date that cannot be read and start as new.", { count: unreadable }) : "",
        ].filter(Boolean).join(" "));
      } else if (panel.highlights) {
        const fresh = suggestCards(existing, panel.highlights, [], t("[…]"), fallbackQuestion, manual);
        seed(fresh);
        setImportNote(t("{{count}} card drafts from your highlights: review them, then save.", { count: fresh.length }));
      } else {
        setImportNote("");
        if (panel.target && manual < cardsPerNote)
          seed([{ ...sourceDraft(panel.target, t("[…]"), fallbackQuestion(panel.target)), ...panel.answer }]);
      }
    }).catch(error => { if (current) setError((error as Error).message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, panel, store]); // eslint-disable-line react-hooks/exhaustive-deps -- the kept setters write to one note's key

  // Study opens at the first step with work: cards made go straight to Quiz; none and asked to generate, make them first.
  const autoStart = useEffectEvent(() => {
    if (!pending || loadedFor !== pending) return;
    setPending(null);
    if (cards.length) { if (pending.start === "auto") void run(review); }
    else if (pending.generate) void run(quickStart);
  });
  useEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) autoStart(); });
    return () => { live = false; };
  }, [loadedFor, pending]);

  // Cards made by Incremental reading or Recall live in the Review schedule, not in this note's list.
  const [scheduled, setScheduled] = useState(0);
  useEffect(() => {
    if (!note || !window.desktop?.glass) return;
    let live = true;
    const count = () => void callGlass({ note, action: "srs-note" }).then((value: { cards?: { magnet: string; source: string }[] }) => {
      if (live) setScheduled(value.cards?.filter(item => item.magnet.startsWith("recall-") || readingClipId(item.source)).length ?? 0);
    }, () => { /* the line stays as it was */ });
    count();
    window.addEventListener("omarkie:study-changed", count);
    return () => { live = false; window.removeEventListener("omarkie:study-changed", count); };
  }, [note, callGlass]);

  // The panel takes focus on open and gives it back to its opener on close.
  useLayoutEffect(() => {
    const element = region.current, opener = document.activeElement;
    element?.focus();
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && !element?.contains(now)) return;
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => { if (!busy) action.current?.focus(); }, [busy, card?.id, session?.revealed]);
  // A save disables or removes the control that started it, and the browser then drops focus on the page body, where
  // Escape closes the Study bar behind this panel. A frame later, so a step that ends at once leaves focus where it was.
  useEffect(() => {
    if (!focusWasHere.current) return;
    const frame = requestAnimationFrame(() => {
      const now = document.activeElement;
      if (!now || now === document.body || now.matches(":disabled")) region.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [busy]);
  useEffect(() => { shown.current = performance.now(); }, [card?.id, session?.rated]);

  // Until the answer shows, the page under the card could give it away: drop the selection and veil the page.
  const asking = !!card && !session?.revealed;
  useEffect(() => {
    if (!asking) return;
    window.getSelection()?.removeAllRanges();
    document.documentElement.dataset.recall = "";
    return () => { delete document.documentElement.dataset.recall; };
  }, [asking]);

  async function run(operation: () => void | Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    focusWasHere.current = !!region.current?.contains(document.activeElement);
    setBusy(true); setError("");
    try { await operation(); }
    catch (error) { setError((error as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }

  async function generate() {
    const highlights = collectReadingItems(content).flatMap(item => item.kind === "highlight" ? [item.target] : []);
    const notes = [];
    for (const entry of entries ?? []) {
      if (entry.type === "mark" && !entry.deleted) highlights.push(entry.anchor);
      if (entry.type === "note") notes.push(entry);
    }
    const inline = parseInlineCards(content).map(item => ({ front: item.front, back: item.back, anchor: item.anchor }));
    const { fresh: freshInline } = freshImports(cards, inline, manualCards);
    const suggestions = suggestCards(cards, highlights, notes, t("[…]"), fallbackQuestion, manualCards);
    const limit = cardsPerNote - manualCards;
    const merged = [...freshInline, ...suggestions].slice(0, limit);
    if (note && window.desktop?.glass && merged.length < limit) {
      const magnets: GlassMagnet[] = await callGlass({ note, action: "show" })
        .then((value: { magnets?: GlassMagnet[] }) => value.magnets ?? [], () => []);
      if (activePanel.current !== panel) return;
      const answerKey = (text: string) => plainHighlights(text).trim().replace(/\s+/g, " ");
      const seen = new Set(highlights.map(target => answerKey(target.quote)));
      for (const card of cards) seen.add(answerKey(card.back));
      for (const draft of merged) seen.add(answerKey(draft.back));
      for (const magnet of magnets ?? []) {
        if (merged.length >= limit) break;
        if (magnet.deleted) continue;
        const sticky = stickyFromMagnet(magnet);
        const back = sticky?.text.trim();
        if (!sticky || !back) continue;
        const answer = answerKey(back);
        if (seen.has(answer)) continue;
        const block = sticky.anchor.landmarks.find(item => item.kind === "block");
        const quote = sticky.anchor.landmarks.find(item => item.kind === "quote")?.value.exact;
        const cue = plainHighlights((quote ?? block?.block ?? "").trim()).slice(0, 65536);
        const anchor = block && block.line != null
          ? { block: block.block, headings: block.headings, line: block.line, quote: (quote ?? block.block).slice(0, 65536) }
          : undefined;
        merged.push({ front: cue && !answerKey(cue).includes(answer) ? cue : t("Sticky note"), back, anchor });
        seen.add(answer);
      }
    }
    const inlineCount = Math.min(freshInline.length, merged.length);
    setImportNote(inlineCount ? t("{{total}} inline cards found (Q:/A:, ::).", { total: inlineCount }) : "");
    offer(merged);
  }

  function offer(next: Omit<CardDraft, "id" | "type">[]) {
    setDrafts(offered(next.map(draft => ({ ...draft, id: crypto.randomUUID(), type: "card", selected: true }))));
    setQuick(false);
  }

  function generateOfflineQuestions() {
    const produced = generateQuestions(content, { limit: cardsPerNote + cards.length, placeholder: t("[…]"), ask: sectionQuestion });
    const { fresh } = freshImports(cards, produced.map(q => ({ front: q.front, back: q.back, anchor: q.anchor })), manualCards);
    if (!fresh.length) throw new Error(cards.length ? t("No new questions: this note's questions are already cards.") : t("No questions found in this note. Add some text, a highlight or a Q:/A: line first."));
    setImportNote(t("Offline generator: {{total}} questions ready to review.", { total: fresh.length }));
    offer(fresh);
  }

  // One click from an empty note: offline questions are saved as cards and the Quiz opens on them. Undo removes the batch.
  async function quickStart() {
    if (!store) throw new Error(t("Study storage is not available here."));
    const inline = parseInlineCards(content);
    // A written Q:/A: pair is asked as written, not blanked a second time.
    const written = new Set(inline.flatMap(item => item.anchor.block.split("\n").map((_, at) => item.anchor.line + at)));
    const produced = [...inline, ...generateQuestions(content, { limit: cardsPerNote + cards.length, placeholder: t("[…]"), ask: sectionQuestion })
      .filter(question => !written.has(question.anchor.line))];
    const { fresh } = freshImports(cards, produced.map(q => ({ front: q.front, back: q.back, anchor: q.anchor })), manualCards);
    const picked = fresh.filter(draft => draft.front.trim() && draft.back.trim()).slice(0, Math.max(0, cardsPerNote - manualCards));
    if (!picked.length) throw new Error(t("No questions found in this note. Add some text, a highlight or a Q:/A: line first."));
    const ids: string[] = [];
    try {
      for (const draft of picked) {
        const entry = await store(id, { action: "put", item: { id: crypto.randomUUID(), type: "card", anchor: draft.anchor, front: draft.front.trim(), back: draft.back.trim() } });
        ids.push(entry.id);
        setEntries(items => [...(items ?? []), entry]);
      }
    } finally {
      if (ids.length) { setMade(ids); window.dispatchEvent(new CustomEvent("omarkie:study-changed")); }
    }
    await review();
  }

  async function undoMade() {
    if (!store || !made) return;
    const ids = new Set(made);
    for (const existing of entries ?? []) {
      if (ids.has(existing.id) && existing.type === "card") await store(id, { action: "put", item: { ...existing, deleted: true } });
    }
    setEntries(items => items?.filter(item => !ids.has(item.id)) ?? null);
    setMade(null); setSession(null); setGraded([]); setQuick(false); setImportNote("");
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }
  useOneStep("cards-made", made, () => run(undoMade));

  function buildMimicExam() {
    const remaining = Math.max(0, cardsPerNote - manualCards);
    const { profile, questions } = mimicExam(content, pastExam, { limit: cardsPerNote + cards.length, placeholder: t("[…]"), ask: sectionQuestion });
    const target = profile.count > 0 ? Math.min(profile.count, remaining) : remaining;
    const { fresh } = freshImports(cards, questions.map(q => ({ front: q.front, back: q.back, anchor: q.anchor })), manualCards);
    const drafted = fresh.slice(0, target);
    setMimicOpen(false);
    if (drafted.length) submitKept(`${memory}\ncards:exam`);
    setImportNote(t("Mimic exam: {{total}} questions matched ({{mcq}}% MCQ).", { total: drafted.length, mcq: Math.round(profile.mcqRatio * 100) }));
    offer(drafted);
  }

  async function saveCards() {
    if (!store) throw new Error(t("Study storage is not available here."));
    // Undo may take a note past the limit; nothing new goes in until there is room.
    if (manualCards + selected.length > cardsPerNote) throw new Error(overLimit);
    let saved = false;
    try {
      for (const draft of selected) {
        const { id: cardId, type, anchor, schedule } = draft;
        const entry = await store(id, { action: "put", item: { id: cardId, type, anchor, front: draft.front.trim(), back: draft.back.trim(), ...(schedule ? { schedule } : {}) } });
        saved = true;
        setEntries(items => [...(items ?? []), entry]);
        setDrafts(items => items?.filter(item => item.id !== draft.id) ?? null);
      }
      setDrafts(null);
    } finally {
      if (saved) window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    }
  }

  function startNewCard() {
    setImportNote("");
    offer([{ front: "", back: "" }]);
  }

  function setEdit(cardId: string, edit?: { front: string; back: string }) {
    setEdits(current => ({ ...current, [cardId]: edit }));
  }

  async function saveCardEdit(cardId: string, capture: boolean) {
    const edit = edits[cardId];
    if (!store || !edit) return;
    const front = edit.front.trim(), back = edit.back.trim();
    if (!front || (!capture && !back)) return;
    const existing = entries?.find(item => item.id === cardId);
    if (!existing) return;
    const nextItem = existing.type === "mark"
      ? { ...existing, front }
      : existing.type === "card"
        ? { ...existing, front, back }
        : null;
    if (!nextItem) return;
    const updated = await store(id, { action: "put", item: nextItem });
    setEntries(items => items?.map(item => item.id === updated.id ? updated : item) ?? null);
    setEdit(cardId);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }

  async function deleteCard(cardId: string) {
    if (!store) return;
    const existing = entries?.find(item => item.id === cardId);
    if (!existing || (existing.type !== "card" && existing.type !== "mark")) return;
    await store(id, { action: "put", item: { ...existing, deleted: true } });
    setEntries(items => items?.filter(item => item.id !== cardId) ?? null);
    setRemoved(list => [...list ?? [], existing]);
    setConfirmClearAll(false);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }

  async function deleteAllCards() {
    if (!store || !cards.length) return;
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    const ids = new Set(cards.map(c => c.id));
    for (const existing of entries ?? []) {
      if (!ids.has(existing.id) || (existing.type !== "card" && existing.type !== "mark")) continue;
      await store(id, { action: "put", item: { ...existing, deleted: true } });
      setRemoved(list => [...list ?? [], existing]);
    }
    setEntries(items => items?.filter(item => !ids.has(item.id)) ?? null);
    setConfirmClearAll(false);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }

  // The stored entry goes back as it was: same id, so its schedule and history return with it.
  async function undoRemoved() {
    if (!store || !removed) return;
    for (const entry of removed) await store(id, { action: "put", item: entry });
    setEntries(await store(id, { action: "list", types: ["card", "note", "mark"], studyNotes: true }));
    setRemoved(null);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }
  useOneStep("cards-removed", removed, () => run(undoRemoved));

  async function review() {
    const next = await startFlashcardReview(id, {
      glass: window.desktop?.glass ? callGlass : undefined,
      readingStore: store,
      unavailable: t("Study storage is not available here."),
    });
    // The test takes the stage: a Repaso popover must not sit over it.
    window.dispatchEvent(new Event("omarkie:test-me"));
    setSession(next);
  }

  async function rate(grade: SrsGrade, when: number) {
    if (!card || !session?.revealed) return;
    const durationMs = Math.max(1000, Math.round(when - shown.current));
    const rated = card;
    const next = await rateFlashcard(id, session, grade, {
      glass: window.desktop?.glass ? callGlass : undefined,
      readingStore: store,
      durationMs,
      unavailable: t("Study storage is not available here."),
    });
    setSession(next);
    setGraded(list => [...list.filter(item => item.id !== rated.id), { id: rated.id, front: rated.front, due: next.next }]);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }

  const labels = { again: t("Again"), hard: t("Hard"), good: t("Good"), easy: t("Easy") };
  const title = session ? t("考考我") : t("学习卡片");
  const step: StudyStep = session ? card ? session.revealed ? "grade" : "quiz" : "review" : quick ? "review" : "make";
  const gradedList = graded.length > 0 && <ul className="study-graded" aria-label={t("Graded just now")} data-study-graded>
    {graded.map(item => <li key={item.id}><span>{plainHighlights(item.front)}</span>
      <small>{item.due ? t("Next: {{interval}}", { interval: interval(item.due) }) : ""}</small></li>)}
  </ul>;
  return <aside className="layers-cards" aria-label={title} ref={region} tabIndex={-1}
    onKeyDown={event => {
      if (event.key === "Escape") {
        // During a save the panel stays, as its x does, and the key still ends here: passed on, it closes the Study bar.
        event.stopPropagation();
        if (!locked.current) close();
      } else if (card && session?.revealed && !locked.current && /^[1-4]$/.test(event.key)
        && !event.defaultPrevented && !event.repeat && !event.nativeEvent.isComposing
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        const when = event.timeStamp;
        void run(() => rate(grades[Number(event.key) - 1], when));
      }
    }}>
    <header><h2>{title}</h2>
      <HelpTip feature={t("Study")} who={t("You study · the app makes questions offline")}
        does={t("Study runs Make → Quiz → Grade → Review over one question list.")}
        needs={t("Needs questions or cards on this note.")}
        jump={!session && manualCards < cardsPerNote ? { label: t("Generate questions"), run: () => void run(generateOfflineQuestions) } : undefined} />
      <button type="button" disabled={busy} aria-label={t("关闭{{title}}", { title })} title={t("关闭{{title}}", { title })} onClick={close}><X size={16} /></button></header>
    <div className="flashcards" aria-busy={loading || busy}>
      <StudySteps current={step} go={{
        make: () => { setSession(null); setQuick(false); },
        quiz: busy ? undefined : () => void run(review),
        review: busy ? undefined : () => { setSession(null); setQuick(true); },
      }} />
      {made && <p className="study-made" role="status" data-study-made={made.length}>
        {t("{{count}} questions made from this note.", { count: made.length })}
        <button type="button" data-study-undo disabled={busy} title={t("Undo: remove the questions just made")} onClick={() => void run(undoMade)}>{t("Undo")}</button>
      </p>}
      {removed && <p className="study-made" role="status" data-study-removed={removed.length}>
        {t("{{count}} cards deleted.", { count: removed.length })}
        <button type="button" data-study-restore disabled={busy} onClick={() => void run(undoRemoved)}>{t("Undo")}</button>
      </p>}
      {loading && <p role="status">{t("正在读取卡片…")}</p>}
      {error && <p role="alert">{error}</p>}
      {session ? <>
        <p className="dialog-note" role="status">{t("已作答：{{rated}} · 待复习：{{remaining}}", { rated: session.rated, remaining: session.queue.length })}
          {session.next && <> · {t("Next: {{interval}}", { interval: interval(session.next) })}</>}</p>
        {card ? <>
          <article className="recall-card" aria-live="polite">
            <small>{cardSource}</small>
            <p>{plainHighlights(card.front)}</p>
            {session.revealed && <div className="recall-back"><small>{t("答案")}</small><p>{plainHighlights(card.back)}</p></div>}
            {spatial && session.mode === "glass" && <SpatialRecall note={session.queue[0]?.note} magnet={session.queue[0]?.magnet} revealed={session.revealed} />}
          </article>
          {session.revealed ? <div className="dialog-actions recall-grades" role="group" aria-label={t("给回忆打分")}>
            {grades.map((grade, index) => <button type="button" key={grade} ref={grade === "good" ? action : undefined} disabled={busy} aria-keyshortcuts={String(index + 1)}
              onClick={event => {
                const when = event.timeStamp;
                void run(() => rate(grade, when));
              }}>{index + 1} · {labels[grade]}</button>)}
          </div> : <div className="dialog-actions"><button ref={action} className="primary-button" type="button" onClick={() => setSession({ ...session, revealed: true })}>{t("显示答案")}</button></div>}
        </> : <><p role="status">{session.rated ? t("复习完成。") : t("资料库没有到期的新卡或复习卡。")}</p>{gradedList}</>}
        <div className="dialog-actions">
          {card && <QuestionSpeech turn={card.id} question={session.revealed ? undefined : card.front} />}
          {session.mode === "glass" && card && <label className="spatial-recall-switch" title={t("Spatial recall: before the answer, ask where the card sits on the note board; the answer flies it there. Grades are unchanged.")}>
            <input type="checkbox" data-spatial-recall-switch checked={spatial} onChange={event => {
              setSpatial(event.target.checked);
              localStorage.setItem(spatialKey, event.target.checked ? "on" : "off");
            }} />{t("Spatial recall")}</label>}
          <button type="button" disabled={busy} onClick={() => setSession(null)}>{t("返回卡片")}</button>
        </div>
      </> : drafts && !quick ? <form onSubmit={event => { event.preventDefault(); void run(saveCards); }}>
        {importNote && <p className="dialog-note" role="status">{importNote}</p>}
        {drafts.length === 0 && <p role="status">{panel.imported ? t("No new cards to import from this note.") : t("没有可用的新高亮或页边笔记。")}</p>}
        {drafts.length > 0 && <p className="dialog-note">{t("检查并编辑卡片，然后保存选中的卡片。")}</p>}
        {drafts.map((draft, index) => <fieldset key={draft.id} disabled={busy}>
          {/* One draft needs no pick: Save or Cancel already decide it. */}
          {drafts.length > 1 && <legend><label className="checkbox-option"><input type="checkbox" checked={draft.selected} disabled={busy} onChange={event => {
            const checked = event.target.checked;
            setDrafts(current => current!.map(item => item.id === draft.id ? { ...item, selected: checked } : item));
          }} />{t("卡片 {{number}}", { number: index + 1 })}</label></legend>}
          {draft.selected && <>
            <label>{t("问题")}<textarea value={draft.front} maxLength={65536} required onChange={event => {
              const front = event.target.value;
              setDrafts(current => current!.map(item => item.id === draft.id ? { ...item, front, typed: true } : item));
            }} /></label>
            <label>{t("答案")}<textarea value={draft.back} maxLength={65536} required onChange={event => {
              const back = event.target.value;
              setDrafts(current => current!.map(item => item.id === draft.id ? { ...item, back, typed: true } : item));
            }} /></label>
            {draft.schedule && <p className="dialog-note">{t("Due {{date}} · every {{days}} d", { date: dueDay.format(new Date(draft.schedule.due)), days: draft.schedule.interval })}</p>}
            {draft.unreadable && <p className="dialog-note">{t("Review date not readable: starts as new")}</p>}
          </>}
        </fieldset>)}
        <div className="dialog-actions flashcard-draft-actions"><button type="button" disabled={busy} onClick={() => setDrafts(null)}>{t("取消")}</button>
          {drafts.length > 0 && <button type="submit" className="primary-button" disabled={busy || !selected.length || selected.some(draft => !draft.front.trim() || !draft.back.trim())}>{t("保存选中卡片")}</button>}</div>
      </form> : !loading && entries && <>
        <p className="dialog-note">
          {t("本笔记卡片：{{total}} / {{limit}}", { total: manualCards, limit: cardsPerNote })}
          {capturedCards > 0 && <> · {t("{{count}} captured", { count: capturedCards })}</>}
        </p>
        {scheduled > 0 && <p className="dialog-note" data-study-scheduled={scheduled}>
          {t("Plus {{count}} scheduled cards from Incremental reading or Recall.", { count: scheduled })}{" "}
          <button type="button" onClick={() => document.querySelector<HTMLButtonElement>("[data-srs-open]")?.click()}>{t("Open Review")}</button>
        </p>}
        {!cards.length && !mimicOpen && <div className="study-empty" data-study-empty>
          <p><strong>{t("Nothing to quiz yet.")}</strong></p>
          <p>{t("Study quizzes only what is made on this note. Make questions first.")}</p>
          <button type="button" className="primary-button" data-study-generate disabled={busy || !store}
            title={t("Generate questions from this note: offline, saved as cards, then the Quiz starts. Undo removes them.")}
            onClick={() => void run(quickStart)}>{t("Generate questions from this note")}</button>
        </div>}
        {quick && gradedList}
        {cards.length > 0 && (quick ? <QuickReview label={t("Quick review")} note={t("Answers shown · nothing graded · ↑↓ move")}
          items={cards.map(item => ({ id: item.id, question: plainHighlights(item.front), answer: plainHighlights(item.back) }))} />
          : <ul className="flashcard-list">{cards.map(item => <li key={item.id} data-one-capture={item.capture || undefined}>
            {edits[item.id] ? <form className="flashcard-edit-form" onSubmit={event => { event.preventDefault(); void run(() => saveCardEdit(item.id, item.capture)); }}>
              <label>{t("问题")}<textarea value={edits[item.id]!.front} maxLength={65536} required onChange={event => setEdit(item.id, { ...edits[item.id]!, front: event.target.value })} /></label>
              {!item.capture && <label>{t("答案")}<textarea value={edits[item.id]!.back} maxLength={65536} required onChange={event => setEdit(item.id, { ...edits[item.id]!, back: event.target.value })} /></label>}
              <div className="dialog-actions">
                <button type="button" disabled={busy} onClick={() => setEdit(item.id)}>{t("取消")}</button>
                <button type="submit" className="primary-button" disabled={busy || !edits[item.id]!.front.trim() || (!item.capture && !edits[item.id]!.back.trim())}>{t("保存")}</button>
              </div>
            </form> : <details>
              <summary>{plainHighlights(item.front)}</summary>
              <p>{plainHighlights(item.back)}</p>
              <div className="flashcard-item-actions">
                <button type="button" data-card-edit={item.id} disabled={busy} onClick={() => setEdit(item.id, { front: item.front, back: item.back })}>{t("Edit")}</button>
                <button type="button" data-card-remove={item.id} disabled={busy} onClick={() => void run(() => deleteCard(item.id))}>{t("Delete")}</button>
              </div>
            </details>}
          </li>)}</ul>)}
        {manualCards >= cardsPerNote && <p>{manualCards > cardsPerNote ? overLimit : t("此笔记已达到卡片上限。")}</p>}
        {mimicOpen && <form className="mimic-exam-form" onSubmit={event => { event.preventDefault(); buildMimicExam(); }}>
          <label>{t("Paste past exam questions")}
            <textarea value={pastExam} rows={4} placeholder={t("1. Question...\nA) Option 1\nB) Option 2")} onChange={event => setPastExam(event.target.value)} />
          </label>
          <div className="dialog-actions">
            <button type="button" onClick={() => { setMimicOpen(false); setPastExam(""); }}>{t("取消")}</button>
            <button type="submit" className="primary-button" disabled={!pastExam.trim() || manualCards >= cardsPerNote}>{t("Build mimic exam")}</button>
          </div>
        </form>}
        <div className="dialog-actions flashcard-actions">
          <button type="button" data-new-card disabled={busy || manualCards >= cardsPerNote} onClick={startNewCard}>{t("New card")}</button>
          {cards.length > 1 && <button type="button" data-delete-all-cards data-confirm={confirmClearAll || undefined} disabled={busy}
            onBlur={() => setConfirmClearAll(false)}
            onClick={() => void run(deleteAllCards)}>{confirmClearAll ? t("Confirm delete all ({{total}})", { total: cards.length }) : t("Delete all")}</button>}
          <button type="button" className="quick-review-toggle" aria-pressed={quick} disabled={busy || !cards.length} onClick={() => setQuick(!quick)}>{t("Quick review")}</button>
          <button type="button" disabled={busy || manualCards >= cardsPerNote} onClick={() => void run(generate)}>{t("从高亮和笔记生成卡片")}</button>
          <span><button type="button" data-generate-questions disabled={busy || manualCards >= cardsPerNote} onClick={() => void run(generateOfflineQuestions)}>{t("Generate questions")}</button><HelpButton topic="generate" /></span>
          <span><button type="button" data-mimic-exam aria-pressed={mimicOpen} disabled={busy || manualCards >= cardsPerNote} onClick={() => setMimicOpen(open => !open)}>{t("Mimic exam")}</button><HelpButton topic="mimic" /></span>
          <button type="button" className="primary-button" disabled={busy} onClick={() => void run(review)}>{t("考考我")}</button>
        </div>
      </>}
    </div>
  </aside>;
}
