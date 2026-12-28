// Study scheduling: FSRS-6 through ts-fsrs, one review queue per vault.
// Pure functions over journal lines; electron/glass-service.mjs owns the disk.
import { FSRS, Rating, State, createEmptyCard, generatorParameters } from "ts-fsrs";
import cardLimits from "./srs-card-limits.json" with { type: "json" };
import { validReadingProgress } from "./incremental-reading.mjs";
import { leechThreshold } from "./leech-rescue.mjs";
import { retentionStats } from "./mastery-map.mjs";

export const srsGrades = ["again", "hard", "good", "easy"];
export const srsGradeLabels = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };
export const srsDefaults = {
  ...cardLimits, idLimit: 96, sourceLimit: 64, noteLimit: 2_048,
  retention: 0.9, maximumInterval: 36_500, minimumInterval: 1, maxCards: 200_000, maxReviews: 2_000_000,
};
const ratings = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
const stateNames = { 0: "new", 1: "learning", 2: "review", 3: "relearning" };

export function normalizeGrade(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4) return srsGrades[value - 1];
  const key = String(value ?? "").trim().toLowerCase();
  return srsGrades.includes(key) ? key : null;
}

export function srsParameters(overrides = {}) {
  return generatorParameters({
    request_retention: srsDefaults.retention,
    maximum_interval: srsDefaults.maximumInterval,
    enable_fuzz: false,
    ...overrides,
  });
}

let shared;
const scheduler = () => shared ??= new FSRS(srsParameters());

export function emptySchedule(at) {
  return createEmptyCard(new Date(at));
}

/** A card's own starting schedule, as the reading store keeps it (CardSchedule in reading-store.ts). */
export function validSchedule(value) {
  const between = (number, min, max) => finite(number) && number >= min && number <= max;
  return !!value && typeof value.due === "string" && Number.isFinite(Date.parse(value.due)) && Number.isInteger(value.interval)
    && between(value.interval, 0, 36_525) && between(value.stability, 0.001, 36_500) && between(value.difficulty, 1, 10);
}

// Where replay starts: an imported card at its own due date and interval, any other card new.
function startSchedule(card) {
  if (!card.schedule) return emptySchedule(card.created);
  const { due, interval, stability, difficulty } = card.schedule, at = new Date(due);
  // The last review never falls after the import, or an early answer would count a negative wait.
  const reviewed = Math.min(at.getTime() - interval * 86_400_000, Date.parse(card.created));
  return { ...emptySchedule(card.created), due: at, scheduled_days: interval, stability, difficulty,
    reps: Math.max(1, Math.round(Math.log2(interval + 1))), state: State.Review, last_review: new Date(reviewed) };
}

// One card is one label, menu card or marked bubble; the id is stable per source.
export function cardId(noteId, magnet) {
  return `s-${noteId}-${magnet}`.slice(0, srsDefaults.idLimit);
}

const text = (value, limit) => typeof value === "string" ? value.slice(0, limit) : "";
const finite = value => typeof value === "number" && Number.isFinite(value);

export function validStudyCard(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return false;
  if (record.op !== "card") return false;
  if (typeof record.id !== "string" || !record.id || record.id.length > srsDefaults.idLimit) return false;
  if (typeof record.noteId !== "string" || !record.noteId || record.noteId.length > srsDefaults.sourceLimit) return false;
  if (typeof record.magnet !== "string" || !record.magnet || record.magnet.length > srsDefaults.sourceLimit) return false;
  if (typeof record.front !== "string" || !record.front.trim() || record.front.length > srsDefaults.frontLimit) return false;
  if (typeof record.back !== "string" || record.back.length > srsDefaults.backLimit) return false;
  return typeof record.created === "string" && Number.isFinite(Date.parse(record.created));
}

const startOf = card => card?.schedule ? { schedule: card.schedule } : {};

export function parseStudyText(value) {
  const cards = new Map(), reviews = [], suspensions = [], exams = new Map(), labels = new Map(), reading = new Map(), unknown = [];
  let invalid = 0;
  const seen = new Set();
  for (const raw of String(value ?? "").split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim()) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    let record;
    try { record = JSON.parse(line); } catch { invalid += 1; continue; }
    if (!record || typeof record !== "object" || Array.isArray(record)) { invalid += 1; continue; }
    if (record.op === "card") {
      if (!validStudyCard(record)) { invalid += 1; continue; }
      cards.set(record.id, {
        id: record.id, noteId: record.noteId, note: text(record.note, srsDefaults.noteLimit),
        magnet: record.magnet, front: record.front, back: record.back,
        source: text(record.source, srsDefaults.sourceLimit), created: record.created,
        // A later line may come from a writer that does not know the start; the card keeps it.
        ...startOf(validSchedule(record.schedule) ? record : cards.get(record.id)),
        ...(cards.get(record.id)?.suspended ? { suspended: true } : {}),
        ...(cards.get(record.id)?.suspendedBy ? { suspendedBy: cards.get(record.id).suspendedBy } : {}),
        ...(cards.get(record.id)?.rescueLapses !== undefined ? { rescueLapses: cards.get(record.id).rescueLapses } : {}),
        ...(cards.get(record.id)?.preRescue ? { preRescue: cards.get(record.id).preRescue } : {}),
      });
    } else if (record.op === "card-suspension") {
      if (typeof record.id !== "string" || typeof record.suspended !== "boolean") { invalid += 1; continue; }
      suspensions.push(record);
    } else if (record.op === "rescue") {
      const original = cards.get(record.id), replacements = record.cards;
      if (!original || !record.before || record.before.front !== original.front || record.before.back !== original.back
        || record.before.rescueLapses !== (original.rescueLapses ?? 0)
        || !Number.isInteger(record.lapses) || record.lapses < (original.rescueLapses ?? 0) + leechThreshold
        || !Array.isArray(replacements) || replacements.length < 1 || replacements.length > 8
        || replacements[0]?.id !== original.id || new Set(replacements.map(card => card?.id)).size !== replacements.length
        || replacements.some((card, index) => !validStudyCard(card) || card.noteId !== original.noteId
          || card.source !== original.source || (index > 0 && cards.has(card.id)))) { invalid += 1; continue; }
      // Only the original keeps its start: a card split from it is new.
      for (const { schedule: _start, ...card } of replacements) cards.set(card.id, { ...card, ...(card.id === original.id ? startOf(original) : {}), rescueLapses: card.id === original.id ? record.lapses : 0,
        ...(card.id === original.id && original.suspended ? { suspended: true } : {}),
        ...(card.id === original.id && original.suspendedBy ? { suspendedBy: original.suspendedBy } : {}),
        ...(card.id === original.id ? { preRescue: [...(original.preRescue ?? []), { front: original.front, back: original.back }] } : {}) });
    } else if (record.op === "review") {
      const rating = normalizeGrade(record.rating);
      if (typeof record.id !== "string" || !rating) { invalid += 1; continue; }
      if (typeof record.at !== "string" || !Number.isFinite(Date.parse(record.at))) { invalid += 1; continue; }
      reviews.push({ id: record.id, rating, at: record.at, preview: record.preview === true });
      if (finite(record.durationMs) && record.durationMs >= 1000 && record.durationMs <= 600_000)
        reviews[reviews.length - 1].durationMs = record.durationMs;
      if (reviews.length > srsDefaults.maxReviews) { invalid += 1; break; }
    } else if (record.op === "exam") {
      if (typeof record.noteId !== "string" || typeof record.on !== "boolean") { invalid += 1; continue; }
      exams.set(record.noteId, record.on);
    } else if (record.op === "labels") {
      if (typeof record.noteId !== "string" || typeof record.hidden !== "boolean") { invalid += 1; continue; }
      labels.set(record.noteId, record.hidden);
    } else if (record.op === "reading") {
      const progress = result => result === null || validReadingProgress(result);
      if (typeof record.noteId !== "string" || !progress(record.current)
        || (record.previous !== undefined && !progress(record.previous))) { invalid += 1; continue; }
      reading.set(record.noteId, { current: record.current, previous: record.previous });
    } else unknown.push(record);
  }
  for (const record of suspensions) {
    const card = cards.get(record.id);
    if (!card) { invalid += 1; continue; }
    card.suspended = record.suspended;
    if (record.suspended && record.by === "deck") card.suspendedBy = "deck"; else delete card.suspendedBy;
  }
  return { cards, reviews, exams, labels, reading, unknown, invalid };
}

// One pass per parsed review list, however many cards ask: a large imported deck must not rescan it per card.
const byCard = new WeakMap();
function reviewsFor(reviews, id) {
  let index = byCard.get(reviews);
  if (index?.length !== reviews.length) {
    index = { length: reviews.length, cards: new Map() };
    for (const review of reviews) {
      if (review.preview) continue;
      const list = index.cards.get(review.id);
      if (list) list.push(review);
      else index.cards.set(review.id, [review]);
    }
    for (const list of index.cards.values()) if (list.length > 1) list.sort((left, right) => left.at.localeCompare(right.at));
    byCard.set(reviews, index);
  }
  return index.cards.get(id) ?? [];
}

// A card's replayed schedule stays with its ordered answers: one request asks for it more than once.
const replayed = new WeakMap();
export function scheduleOf(card, reviews) {
  const ordered = reviewsFor(reviews, card.id);
  if (!ordered.length) return startSchedule(card);
  const kept = replayed.get(ordered);
  if (kept?.created === card.created) return kept.schedule;
  const schedule = replaySchedule(card, ordered);
  replayed.set(ordered, { created: card.created, schedule });
  return schedule;
}

function replaySchedule(card, ordered) {
  let state = startSchedule(card);
  if (!ordered.length) return state;
  const fsrs = scheduler();
  // The answered grade alone: `repeat` would schedule all four at every step.
  for (const review of ordered) {
    const rating = ratings[review.rating];
    if (rating) state = fsrs.next(state, new Date(review.at), rating).card;
  }
  return state;
}

// When the card lapsed: each answer that took its FSRS lapse count up, oldest first.
export function lapseTimes(card, reviews) {
  let state = startSchedule(card);
  const fsrs = scheduler(), times = [];
  for (const review of reviewsFor(reviews, card.id)) {
    const next = fsrs.repeat(state, new Date(review.at))[ratings[review.rating]]?.card;
    if (!next) continue;
    if (next.lapses > state.lapses) times.push(review.at);
    state = next;
  }
  return times;
}

// Each answer with the schedule before and after it, oldest first: what an exported review log needs.
export function scheduleSteps(card, reviews) {
  let schedule = startSchedule(card);
  const fsrs = scheduler(), steps = [];
  for (const review of reviewsFor(reviews, card.id)) {
    const next = fsrs.repeat(schedule, new Date(review.at))[ratings[review.rating]]?.card;
    if (!next) continue;
    steps.push({ review, before: schedule, after: next });
    schedule = next;
  }
  return { steps, schedule };
}

function gradePreview(log, rating) {
  const next = log[ratings[rating]]?.card;
  if (!next) return null;
  return {
    rating, due: next.due.toISOString(), interval: next.scheduled_days,
    state: stateNames[next.state] ?? "new", reps: next.reps, lapses: next.lapses,
    stability: next.stability, difficulty: next.difficulty,
  };
}

export function previewGrade(card, reviews, grade, at) {
  const rating = normalizeGrade(grade);
  return rating ? gradePreview(scheduler().repeat(scheduleOf(card, reviews), new Date(at)), rating) : null;
}

export function cardView(card, reviews, now = Date.now()) {
  const schedule = scheduleOf(card, reviews);
  const due = schedule.due.toISOString();
  const timed = reviewsFor(reviews, card.id).filter(review => finite(review.durationMs)).slice(-10);
  const answerMs = timed.length ? Math.round(timed.reduce((sum, review) => sum + review.durationMs, 0) / timed.length) : 30_000;
  const log = scheduler().repeat(schedule, new Date(now));
  return {
    id: card.id, noteId: card.noteId, note: card.note, magnet: card.magnet,
    front: card.front, back: card.back, source: card.source, created: card.created,
    ...(card.rescueLapses !== undefined ? { rescueLapses: card.rescueLapses } : {}),
    due, dueIn: Date.parse(due) - now, interval: schedule.scheduled_days,
    state: stateNames[schedule.state] ?? "new", reps: schedule.reps, lapses: schedule.lapses,
    stability: schedule.stability, difficulty: schedule.difficulty,
    answerMs,
    next: Object.fromEntries(srsGrades.map(grade => [grade, gradePreview(log, grade)])),
  };
}

// Replay first, build the view (answer previews included) only for a card that is due.
export function dueStudyCards(study, now = Date.now()) {
  const due = [];
  for (const card of study.cards.values()) {
    if (card.suspended || scheduleOf(card, study.reviews).due.getTime() > now) continue;
    due.push(cardView(card, study.reviews, now));
  }
  return due.sort((left, right) => Date.parse(left.due) - Date.parse(right.due) || left.id.localeCompare(right.id));
}

export function studySummary(study, now = Date.now()) {
  let due = 0, total = 0, learning = 0;
  for (const card of study.cards.values()) {
    if (card.suspended) continue;
    const schedule = scheduleOf(card, study.reviews);
    total += 1;
    if (schedule.due.getTime() <= now) due += 1;
    if (stateNames[schedule.state] !== "review") learning += 1;
  }
  return { due, total, learning };
}

// One note's cards with what the reader forgot: FSRS lapses, every Again, and the last grade. Read-only, no previews.
export function noteRecall(study, noteId) {
  const cards = [];
  for (const card of study.cards.values()) {
    if (card.noteId !== noteId || card.suspended) continue;
    const reviews = reviewsFor(study.reviews, card.id), last = reviews.at(-1);
    cards.push({ id: card.id, magnet: card.magnet, front: card.front, back: card.back, source: card.source,
      ...(card.rescueLapses !== undefined ? { rescueLapses: card.rescueLapses } : {}),
      lapses: scheduleOf(card, study.reviews).lapses, again: reviews.filter(review => review.rating === "again").length,
      last: last?.rating ?? null, at: last?.at ?? null });
  }
  return cards.sort((left, right) => left.id.localeCompare(right.id));
}

/** Compact queue, weak spots, mastery samples and retention stats: replay each card once; never calculate answer previews here. */
export function cockpitCards(study, now = Date.now()) {
  const byCard = new Map();
  for (const review of study.reviews) {
    if (review.preview || !study.cards.has(review.id)) continue;
    const reviews = byCard.get(review.id);
    if (reviews) reviews.push(review);
    else byCard.set(review.id, [review]);
  }
  const due = [], weak = [], mastery = [];
  let nextDue = null;
  for (const card of study.cards.values()) {
    if (card.suspended || card.source === "inline-prompt") continue;
    const { id, noteId, note, front, back, source } = card;
    const reviews = byCard.get(id) ?? [];
    if (reviews.length > 1) reviews.sort((left, right) => left.at.localeCompare(right.at));
    const schedule = replaySchedule(card, reviews), at = schedule.due.getTime();
    mastery.push({ id, noteId, note, front, back, due: at, reps: schedule.reps, lapses: schedule.lapses, stability: schedule.stability, lastRating: reviews.at(-1)?.rating ?? null });
    if (at <= now) due.push({ id, noteId, note, front, at, ...(!schedule.reps && card.magnet?.startsWith("plan-") ? { planned: true } : {}) });
    else if (nextDue === null || at < nextDue) nextDue = at;
    if (schedule.lapses || reviews.at(-1)?.rating === "again") {
      const again = reviews.reduce((count, review) => count + Number(review.rating === "again"), 0);
      weak.push({ id, noteId, note, front, source, weight: Math.max(1, again, schedule.lapses) });
    }
  }
  due.sort((left, right) => left.at - right.at || left.id.localeCompare(right.id));
  return { due, weak, nextDue, mastery, retention: retentionStats(study.reviews, now) };
}

// Exam previews fold the same items to a cue and never schedule; the filter is pure on purpose.
export function filterExamItems(items, { markedOnly = false } = {}) {
  const list = Array.isArray(items) ? items.filter(item => item && typeof item.id === "string") : [];
  return markedOnly ? list.filter(item => item.marked === true) : list;
}

export function examStatus(study, noteId) {
  return { exam: study.exams.get(noteId) === true, labelsHidden: study.labels.get(noteId) === true };
}
