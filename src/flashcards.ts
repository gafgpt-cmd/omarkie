import type { CardSchedule, ReadingEntry, ReadingItem, ReadingStore, ReadingTarget } from "../shared/reading-store.ts";
import { difficultyToEase, scheduleReview, type RecallRating, type ReviewSchedule } from "./flashcard-schedule.ts";
import { t } from "./i18n.ts";

export type StoredCard = Extract<ReadingEntry, { type: "card" }>;
export type CardDraft = Extract<ReadingItem, { type: "card" }>;
/** A card read from a note. `unreadable`: its schedule comment could not be read, so it starts as a new card. */
export type ImportedDraft = Omit<CardDraft, "id" | "type"> & { unreadable?: boolean };
type StoredNote = Extract<ReadingEntry, { type: "note" }>;
export const cardsPerNote = 10;
export type ReviewGrade = "again" | "hard" | "good" | "easy";
export interface ReviewCard { id: string; note: string; front: string; back: string; magnet?: string }
export type GlassRequest = (request: Record<string, unknown>) => Promise<unknown>;
export type ReviewSession =
  | { mode: "glass"; queue: ReviewCard[]; revealed: boolean; rated: number; next?: string }
  | { mode: "deck"; queue: StoredCard[]; revealed: boolean; rated: number; schedules: Map<string, ReviewSchedule>; next?: string };

export const deckRatings: Record<ReviewGrade, RecallRating> = { again: 0, hard: 3, good: 4, easy: 5 };

const normalize = (text: string) => text.trim().replace(/\s+/g, " ");
const anchorKey = (anchor: ReadingTarget) => JSON.stringify([anchor.headings, normalize(anchor.quote)]);
/** Card text as shown: `==highlight==` marks read as plain text. The stored card keeps them. */
export const plainHighlights = (text: string) => text.replace(/==(?!\s)([^=\n]+?)(?<!\s)==/g, "$1");

export function sourceDraft(target: ReadingTarget, placeholder: string, fallback: string): Pick<CardDraft, "front" | "back" | "anchor"> {
  const back = target.quote.trim();
  const answer = normalize(back);
  const block = normalize(target.block);
  const context = answer && block.replaceAll(answer, placeholder).replaceAll(`==${placeholder}==`, placeholder);
  const front = context && context !== block && /[\p{L}\p{N}]/u.test(context.replaceAll(placeholder, "")) ? context : fallback;
  return { front, back, anchor: target };
}

export const sectionQuestion = (heading: string) => t("“{{heading}}”这一节的重点是什么？", { heading });

export function fallbackQuestion(target: ReadingTarget) {
  const heading = target.headings.at(-1);
  return heading && !heading.includes(target.quote.trim()) ? sectionQuestion(heading) : t("这段选中文字是什么？");
}

export const isCapture = (entry: ReadingEntry): entry is Extract<ReadingEntry, { type: "mark" }> & { front: string } =>
  entry.type === "mark" && !entry.deleted && !!entry.front?.trim();

export function asCard(entry: ReadingEntry): StoredCard | null {
  if (entry.type === "card") return entry.deleted ? null : entry;
  return isCapture(entry) ? { id: entry.id, type: "card", front: entry.front, back: entry.anchor.quote, anchor: entry.anchor, document: entry.document, at: entry.at } : null;
}

export function suggestCards(cards: readonly StoredCard[], highlights: readonly ReadingTarget[], notes: readonly StoredNote[],
  placeholder: string, fallback: (target: ReadingTarget) => string, manual = cards.length): Omit<CardDraft, "id" | "type">[] {
  const seen = new Set(cards.flatMap(card => card.anchor ? [anchorKey(card.anchor)] : []));
  const drafts: Omit<CardDraft, "id" | "type">[] = [];
  const limit = cardsPerNote - manual;
  for (const target of highlights) {
    if (drafts.length >= limit) break;
    if (target.block.length > 262144 || target.quote.length > 65536 || target.headings.some(heading => heading.length > 262144)) continue;
    const key = anchorKey(target);
    if (seen.has(key)) continue;
    const draft = sourceDraft(target, placeholder, fallback(target));
    if (!draft.back) continue;
    drafts.push(draft);
    seen.add(key);
  }
  for (const note of notes) {
    if (drafts.length >= limit) break;
    const key = anchorKey(note.anchor);
    if (seen.has(key)) continue;
    const front = normalize(note.anchor.quote);
    drafts.push({ front: front.includes(normalize(note.body)) ? fallback(note.anchor) : front, back: note.body, anchor: note.anchor });
    seen.add(key);
  }
  return drafts;
}

/** Imported drafts not saved yet, within the per-note limit. A card is the same when source, answer and question match. */
export function freshImports(cards: readonly StoredCard[], drafts: readonly ImportedDraft[], manual = cards.length) {
  const key = (card: Pick<CardDraft, "front" | "anchor">) => card.anchor ? JSON.stringify([anchorKey(card.anchor), normalize(card.front)]) : "";
  const seen = new Set(cards.map(key));
  const fresh: ImportedDraft[] = [];
  let saved = 0, skipped = 0;
  for (const draft of drafts) {
    const id = key(draft);
    if (seen.has(id)) { saved++; continue; }
    seen.add(id);
    if (fresh.length >= cardsPerNote - manual) { skipped++; continue; }
    fresh.push(draft);
  }
  return { fresh, saved, skipped };
}

export const cardKey = (document: string, id: string) => JSON.stringify([document, id]);

// The SM-2 twin of an imported start: two repetitions, so the next pass grows the interval by its ease.
const importedSchedule = ({ due, interval, difficulty }: CardSchedule): ReviewSchedule =>
  ({ repetitions: 2, intervalDays: Math.max(1, interval), easeFactor: difficultyToEase(difficulty) / 100, dueAt: due });

export function cardSchedules(entries: readonly ReadingEntry[]) {
  const answers = entries.filter(entry => entry.type === "answer").sort((a, b) => a.at.localeCompare(b.at));
  const schedules = new Map(entries.flatMap(entry => entry.type === "card" && entry.schedule
    ? [[cardKey(entry.document, entry.id), importedSchedule(entry.schedule)] as const] : []));
  for (const answer of answers) {
    const card = cardKey(answer.document, answer.cardId);
    schedules.set(card, scheduleReview(schedules.get(card), answer.rating as RecallRating, answer.at));
  }
  return schedules;
}

export function dueCards(entries: readonly ReadingEntry[], now: number, schedules = cardSchedules(entries)): StoredCard[] {
  const due: { card: StoredCard; at: number }[] = [];
  for (const entry of entries) {
    if (entry.type !== "card") continue;
    const schedule = schedules.get(cardKey(entry.document, entry.id));
    const at = schedule ? Date.parse(schedule.dueAt) : now;
    if (at <= now) due.push({ card: entry, at });
  }
  return due.sort((a, b) => a.at - b.at).map(({ card }) => card);
}

export async function startFlashcardReview(id: string, options: {
  glass?: GlassRequest;
  readingStore?: ReadingStore;
  now?: number;
  unavailable?: string;
}): Promise<ReviewSession> {
  if (options.glass) {
    const due = await options.glass({ action: "srs-due" }) as { due: ReviewCard[] };
    return { mode: "glass", queue: due.due, revealed: false, rated: 0 };
  }
  if (options.readingStore) {
    const items = await options.readingStore(id, { action: "list", scope: "vault", types: ["card", "answer"] });
    const schedules = cardSchedules(items);
    return { mode: "deck", queue: dueCards(items, options.now ?? Date.now(), schedules), revealed: false, rated: 0, schedules };
  }
  throw new Error(options.unavailable ?? "Study storage is not available here.");
}

export async function rateFlashcard(id: string, session: ReviewSession, grade: ReviewGrade, options: {
  glass?: GlassRequest;
  readingStore?: ReadingStore;
  durationMs?: number;
  now?: number;
  answerId?: () => string;
  unavailable?: string;
}): Promise<ReviewSession> {
  const card = session.queue[0];
  if (!card || !session.revealed) return session;
  if (session.mode === "glass") {
    if (!options.glass) throw new Error(options.unavailable ?? "Study storage is not available here.");
    const durationMs = options.durationMs;
    const reply = await options.glass({
      action: "srs-review", id: card.id, grade,
      ...(durationMs !== undefined && durationMs <= 600_000 ? { durationMs } : {}),
    }) as { card: ReviewCard & { due?: string } };
    const remaining = session.queue.slice(1);
    if (grade === "again") remaining.push(reply.card);
    return { mode: "glass", queue: remaining, revealed: false, rated: session.rated + 1, next: reply.card.due };
  }
  if (!options.readingStore) throw new Error(options.unavailable ?? "Study storage is not available here.");
  const deckCard = session.queue[0];
  const rating = deckRatings[grade];
  await options.readingStore(id, {
    action: "put", owner: deckCard.document,
    item: { type: "answer", id: (options.answerId ?? (() => crypto.randomUUID()))(), cardId: deckCard.id, rating },
  });
  const remaining = session.queue.slice(1);
  if (grade === "again") remaining.push(deckCard);
  const key = cardKey(deckCard.document, deckCard.id);
  const schedule = scheduleReview(session.schedules.get(key), rating, new Date(options.now ?? Date.now()).toISOString());
  const schedules = new Map(session.schedules).set(key, schedule);
  return { mode: "deck", queue: remaining, revealed: false, rated: session.rated + 1, schedules, next: schedule.dueAt };
}
