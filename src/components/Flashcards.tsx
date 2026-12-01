import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cardKey, cardSchedules, cardsPerNote, dueCards, freshImports, plainHighlights, sourceDraft, suggestCards, type CardDraft, type StoredCard } from "../flashcards";
import { scheduleReview, type RecallRating, type ReviewSchedule } from "../flashcard-schedule";
import type { ReadingEntry, ReadingStore, ReadingTarget } from "../../shared/reading-store.ts";
import { collectReadingItems } from "../../shared/reading-collector.ts";
import { host } from "../host";
import { t } from "../i18n";
import { QuestionSpeech } from "./QuestionSpeech";
import { QuickReview } from "./QuickReview";
import { interval } from "./SrsPanel";
import "./flashcards.css";

export interface FlashcardPanel {
  target?: ReadingTarget;
  answer?: { front: string; back: string };
  /** Drafts proposed by the Spaced Repetition port; `found` counts every card it parsed. */
  imported?: { drafts: Omit<CardDraft, "id" | "type">[]; found: number };
  /** Study highlights still without a card (from Fold view's strip): their drafts wait for review, never saved by themselves. */
  highlights?: ReadingTarget[];
}

type Draft = CardDraft & { selected: boolean };
// `next` is when the last graded card comes back, from the same SM-2 replay the queue uses.
type Session = { queue: StoredCard[]; revealed: boolean; rated: number; schedules: Map<string, ReviewSchedule>; next?: string };

function fallback(target: ReadingTarget) {
  const heading = target.headings.at(-1);
  return heading && !heading.includes(target.quote.trim()) ? t("“{{heading}}”这一节的重点是什么？", { heading }) : t("这段选中文字是什么？");
}

export default function Flashcards({ id, content, panel, close }: {
  id: string; content: string; panel: FlashcardPanel;
  close(): void;
}) {
  const [store] = useState<ReadingStore>(() => host.readingStore!);
  const [entries, setEntries] = useState<ReadingEntry[] | null>(null);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [importNote, setImportNote] = useState("");
  const [session, setSession] = useState<Session | null>(null), [quick, setQuick] = useState(false);
  const locked = useRef(false), action = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const selected = drafts?.filter(draft => draft.selected) || [];
  const cards = entries?.filter(entry => entry.type === "card") ?? [];
  const card = session?.queue[0];

  useEffect(() => {
    let current = true;
    void store(id, { action: "list", types: ["card", "note"], studyNotes: true }).then(items => {
      if (!current) return;
      setEntries(items);
      if (panel.imported) {
        const { fresh, saved, skipped } = freshImports(items.filter(item => item.type === "card"), panel.imported.drafts);
        setDrafts(fresh.map(draft => ({ ...draft, id: crypto.randomUUID(), type: "card", selected: true })));
        setImportNote([
          t("Spaced Repetition: {{found}} cards found, {{fresh}} new.", { found: panel.imported.found, fresh: fresh.length }),
          saved ? t("{{saved}} already saved.", { saved }) : "",
          skipped ? t("{{skipped}} left out: a note holds at most {{limit}} cards.", { skipped, limit: cardsPerNote }) : "",
        ].filter(Boolean).join(" "));
      } else if (panel.highlights) {
        const fresh = suggestCards(items.filter(item => item.type === "card"), panel.highlights, [], t("[…]"), fallback);
        setDrafts(fresh.map(draft => ({ ...draft, id: crypto.randomUUID(), type: "card", selected: true })));
        setImportNote(t("{{count}} card drafts from your highlights: review them, then save.", { count: fresh.length }));
      } else {
        setImportNote("");
        if (panel.target && items.filter(item => item.type === "card").length < cardsPerNote)
          setDrafts([{ ...sourceDraft(panel.target, t("[…]"), fallback(panel.target)), ...panel.answer, id: crypto.randomUUID(), type: "card", selected: true }]);
      }
    }).catch(error => { if (current) setError((error as Error).message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, panel, store]);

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
    setBusy(true); setError("");
    try { await operation(); }
    catch (error) { setError((error as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }

  function generate() {
    const candidates = collectReadingItems(content);
    const notes = entries?.filter(entry => entry.type === "note") ?? [];
    const suggestions = suggestCards(cards, candidates.filter(item => item.kind === "highlight").map(item => item.target), notes, t("[…]"), fallback);
    setDrafts(suggestions.map(draft => ({ ...draft, id: crypto.randomUUID(), type: "card", selected: true })));
  }

  async function saveCards() {
    for (const draft of selected) {
      const { id: cardId, type, anchor } = draft;
      const entry = await store(id, { action: "put", item: { id: cardId, type, anchor, front: draft.front.trim(), back: draft.back.trim() } });
      setEntries(items => [...(items ?? []), entry]);
      setDrafts(items => items?.filter(item => item.id !== draft.id) ?? null);
    }
    setDrafts(null);
  }

  async function review() {
    const items = await store(id, { action: "list", scope: "vault", types: ["card", "answer"] });
    const schedules = cardSchedules(items);
    // The test takes the stage: a Repaso popover must not sit over it.
    window.dispatchEvent(new Event("omarkie:test-me"));
    setSession({ queue: dueCards(items, Date.now(), schedules), revealed: false, rated: 0, schedules });
  }

  async function rate(rating: RecallRating) {
    if (!card || !session?.revealed) return;
    await store(id, { action: "put", owner: card.document, item: { type: "answer", id: crypto.randomUUID(), cardId: card.id, rating } });
    const remaining = session.queue.slice(1);
    if (rating < 4) remaining.push(card);
    const key = cardKey(card.document, card.id), schedule = scheduleReview(session.schedules.get(key), rating, new Date().toISOString());
    const schedules = new Map(session.schedules).set(key, schedule);
    setSession({ queue: remaining, revealed: false, rated: session.rated + 1, schedules, next: schedule.dueAt });
  }

  const grades = [t("完全想不起来"), t("错误，看到答案才想起"), t("错误，但答案熟悉"), t("正确，但很费力"), t("正确，略有迟疑"), t("完全正确")];
  const title = session ? t("考考我") : t("学习卡片");
  return <aside className="layers-cards" aria-label={title} ref={region} tabIndex={-1}
    onKeyDown={event => {
      if (event.key === "Escape" && !locked.current) {
        event.stopPropagation();
        close();
      } else if (card && session?.revealed && !locked.current && /^[0-5]$/.test(event.key)
        && !event.defaultPrevented && !event.repeat && !event.nativeEvent.isComposing
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        void run(() => rate(Number(event.key) as RecallRating));
      }
    }}>
    <header><h2>{title}</h2><button type="button" disabled={busy} aria-label={t("关闭{{title}}", { title })} onClick={close}><X size={16} /></button></header>
    <div className="flashcards" aria-busy={loading || busy}>
      {loading && <p role="status">{t("正在读取卡片…")}</p>}
      {error && <p role="alert">{error}</p>}
      {session ? <>
        <p className="dialog-note" role="status">{t("已作答：{{rated}} · 待复习：{{remaining}}", { rated: session.rated, remaining: session.queue.length })}
          {session.next && <> · {t("Next: {{interval}}", { interval: interval(session.next) })}</>}</p>
        {card ? <>
          <article className="recall-card" aria-live="polite">
            <small>{[card.document, ...(card.anchor?.headings ?? [])].join(" › ")}</small>
            <p>{plainHighlights(card.front)}</p>
            {session.revealed && <div className="recall-back"><small>{t("答案")}</small><p>{plainHighlights(card.back)}</p></div>}
          </article>
          {session.revealed ? <div className="dialog-actions recall-grades" role="group" aria-label={t("给回忆打分")}>
            {grades.map((grade, index) => <button type="button" key={grade} ref={index === 0 ? action : undefined} disabled={busy} aria-keyshortcuts={String(index)}
              onClick={() => void run(() => rate(index as RecallRating))}>{index} · {grade}</button>)}
          </div> : <div className="dialog-actions"><button ref={action} className="primary-button" type="button" onClick={() => setSession({ ...session, revealed: true })}>{t("显示答案")}</button></div>}
        </> : <p role="status">{session.rated ? t("复习完成。") : t("资料库没有到期的新卡或复习卡。")}</p>}
        <div className="dialog-actions">
          {card && <QuestionSpeech turn={card.id} question={session.revealed ? undefined : card.front} />}
          <button type="button" disabled={busy} onClick={() => setSession(null)}>{t("返回卡片")}</button>
        </div>
      </> : drafts ? <form onSubmit={event => { event.preventDefault(); void run(saveCards); }}>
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
              setDrafts(current => current!.map(item => item.id === draft.id ? { ...item, front } : item));
            }} /></label>
            <label>{t("答案")}<textarea value={draft.back} maxLength={65536} required onChange={event => {
              const back = event.target.value;
              setDrafts(current => current!.map(item => item.id === draft.id ? { ...item, back } : item));
            }} /></label>
          </>}
        </fieldset>)}
        <div className="dialog-actions"><button type="button" disabled={busy} onClick={() => setDrafts(null)}>{t("取消")}</button>
          <button type="submit" className="primary-button" disabled={busy || !selected.length || selected.some(draft => !draft.front.trim() || !draft.back.trim())}>{t("保存选中卡片")}</button></div>
      </form> : !loading && entries && <>
        <p className="dialog-note">{t("本笔记卡片：{{total}} / {{limit}}", { total: cards.length, limit: cardsPerNote })}</p>
        {cards.length > 0 && (quick ? <QuickReview label={t("Quick review")} note={t("Answers shown · nothing graded · ↑↓ move")}
          items={cards.map(item => ({ id: item.id, question: plainHighlights(item.front), answer: plainHighlights(item.back) }))} />
          : <ul className="flashcard-list">{cards.map(item => <li key={item.id}><details><summary>{plainHighlights(item.front)}</summary><p>{plainHighlights(item.back)}</p></details></li>)}</ul>)}
        {cards.length >= cardsPerNote && <p>{t("此笔记已达到卡片上限。")}</p>}
        <div className="dialog-actions">
          <button type="button" className="quick-review-toggle" aria-pressed={quick} disabled={busy || !cards.length} onClick={() => setQuick(!quick)}>{t("Quick review")}</button>
          <button type="button" disabled={busy || cards.length >= cardsPerNote} onClick={() => void run(generate)}>{t("从高亮和笔记生成卡片")}</button>
          <button type="button" className="primary-button" disabled={busy} onClick={() => void run(review)}>{t("考考我")}</button>
        </div>
      </>}
    </div>
  </aside>;
}
