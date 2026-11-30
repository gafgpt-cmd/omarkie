// Study scheduling: FSRS-6 through ts-fsrs, one review queue per vault.
// Pure functions over journal lines; electron/glass-service.mjs owns the disk.
import { FSRS, Rating, createEmptyCard, generatorParameters } from "ts-fsrs";
import cardLimits from "./srs-card-limits.json" with { type: "json" };
import { validReadingProgress } from "./incremental-reading.mjs";
import { leechThreshold } from "./leech-rescue.mjs";

export const srsGrades = ["again", "hard", "good", "easy"];
export const srsGradeLabels = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };
export const srsDefaults = {
  ...cardLimits, idLimit: 96, sourceLimit: 64, noteLimit: 2_048,
  retention: 0.9, maximumInterval: 36_500, minimumInterval: 1, maxCards: 200_000, maxReviews: 2_000_000,
};
const ratings = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
const states = ["new", "learning", "review", "relearning"];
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

const scheduler = () => new FSRS(srsParameters());

export function emptySchedule(at) {
  return createEmptyCard(new Date(at));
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

export function parseStudyText(value) {
  const cards = new Map(), reviews = [], exams = new Map(), labels = new Map(), reading = new Map(), unknown = [];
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
        ...(cards.get(record.id)?.suspended ? { suspended: true } : {}),
        ...(cards.get(record.id)?.rescueLapses !== undefined ? { rescueLapses: cards.get(record.id).rescueLapses } : {}),
        ...(cards.get(record.id)?.preRescue ? { preRescue: cards.get(record.id).preRescue } : {}),
      });
    } else if (record.op === "card-suspension") {
      const card = cards.get(record.id);
      if (!card || typeof record.suspended !== "boolean") { invalid += 1; continue; }
      card.suspended = record.suspended;
    } else if (record.op === "rescue") {
      const original = cards.get(record.id), replacements = record.cards;
      if (!original || !record.before || record.before.front !== original.front || record.before.back !== original.back
        || record.before.rescueLapses !== (original.rescueLapses ?? 0)
        || !Number.isInteger(record.lapses) || record.lapses < (original.rescueLapses ?? 0) + leechThreshold
        || !Array.isArray(replacements) || replacements.length < 1 || replacements.length > 8
        || replacements[0]?.id !== original.id || new Set(replacements.map(card => card?.id)).size !== replacements.length
        || replacements.some((card, index) => !validStudyCard(card) || card.noteId !== original.noteId
          || card.source !== original.source || (index > 0 && cards.has(card.id)))) { invalid += 1; continue; }
      for (const card of replacements) cards.set(card.id, { ...card, rescueLapses: card.id === original.id ? record.lapses : 0,
        ...(card.id === original.id && original.suspended ? { suspended: true } : {}),
        ...(card.id === original.id ? { preRescue: [...(original.preRescue ?? []), { front: original.front, back: original.back }] } : {}) });
    } else if (record.op === "review") {
      const rating = normalizeGrade(record.rating);
      if (!cards.size || typeof record.id !== "string" || !rating) { invalid += 1; continue; }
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
  return { cards, reviews, exams, labels, reading, unknown, invalid };
}

function reviewsFor(reviews, id) {
  return reviews.filter(review => review.id === id && !review.preview).sort((left, right) => left.at.localeCompare(right.at));
}

export function scheduleOf(card, reviews) {
  return replaySchedule(card, reviewsFor(reviews, card.id));
}

function replaySchedule(card, ordered) {
  let state = emptySchedule(card.created);
  if (!ordered.length) return state;
  const fsrs = scheduler();
  for (const review of ordered) {
    const log = fsrs.repeat(state, new Date(review.at));
    const next = log[ratings[review.rating]]?.card;
    if (next) state = next;
  }
  return state;
}

// When the card lapsed: each answer that took its FSRS lapse count up, oldest first.
export function lapseTimes(card, reviews) {
  let state = emptySchedule(card.created);
  const fsrs = scheduler(), times = [];
  for (const review of reviewsFor(reviews, card.id)) {
    const next = fsrs.repeat(state, new Date(review.at))[ratings[review.rating]]?.card;
    if (!next) continue;
    if (next.lapses > state.lapses) times.push(review.at);
    state = next;
  }
  return times;
}

export function previewGrade(card, reviews, grade, at) {
  const rating = normalizeGrade(grade);
  if (!rating) return null;
  const before = scheduleOf(card, reviews);
  const log = scheduler().repeat(before, new Date(at));
  const next = log[ratings[rating]]?.card;
  if (!next) return null;
  return {
    rating, due: next.due.toISOString(), interval: next.scheduled_days,
    state: stateNames[next.state] ?? "new", reps: next.reps, lapses: next.lapses,
    stability: next.stability, difficulty: next.difficulty,
  };
}

export function cardView(card, reviews, now = Date.now()) {
  const schedule = scheduleOf(card, reviews);
  const due = schedule.due.toISOString();
  const timed = reviewsFor(reviews, card.id).filter(review => finite(review.durationMs)).slice(-10);
  const answerMs = timed.length ? Math.round(timed.reduce((sum, review) => sum + review.durationMs, 0) / timed.length) : 30_000;
  return {
    id: card.id, noteId: card.noteId, note: card.note, magnet: card.magnet,
    front: card.front, back: card.back, source: card.source, created: card.created,
    ...(card.rescueLapses !== undefined ? { rescueLapses: card.rescueLapses } : {}),
    due, dueIn: Date.parse(due) - now, interval: schedule.scheduled_days,
    state: stateNames[schedule.state] ?? "new", reps: schedule.reps, lapses: schedule.lapses,
    stability: schedule.stability, difficulty: schedule.difficulty,
    answerMs,
    next: Object.fromEntries(srsGrades.map(grade => [grade, previewGrade(card, reviews, grade, now)])),
  };
}

export function dueStudyCards(study, now = Date.now()) {
  const due = [];
  for (const card of study.cards.values()) {
    if (card.suspended) continue;
    const view = cardView(card, study.reviews, now);
    if (Date.parse(view.due) <= now) due.push(view);
  }
  return due.sort((left, right) => Date.parse(left.due) - Date.parse(right.due) || left.id.localeCompare(right.id));
}

export function studySummary(study, now = Date.now()) {
  const due = dueStudyCards(study, now);
  const cards = [...study.cards.values()].filter(card => !card.suspended);
  return { due: due.length, total: cards.length,
    learning: cards.filter(card => { const view = cardView(card, study.reviews, now); return view.state === "new" || view.state === "learning" || view.state === "relearning"; }).length };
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

/** Compact queue and weak spots: replay each card once; never calculate answer previews here. */
export function cockpitCards(study, now = Date.now()) {
  const byCard = new Map();
  for (const review of study.reviews) {
    if (review.preview || !study.cards.has(review.id)) continue;
    const reviews = byCard.get(review.id);
    if (reviews) reviews.push(review);
    else byCard.set(review.id, [review]);
  }
  const due = [], weak = [];
  let nextDue = null;
  for (const card of study.cards.values()) {
    if (card.suspended || card.source === "inline-prompt") continue;
    const { id, noteId, note, front, source } = card;
    const reviews = byCard.get(id) ?? [];
    if (reviews.length > 1) reviews.sort((left, right) => left.at.localeCompare(right.at));
    const schedule = replaySchedule(card, reviews), at = schedule.due.getTime();
    if (at <= now) due.push({ id, noteId, note, front, at });
    else if (nextDue === null || at < nextDue) nextDue = at;
    if (schedule.lapses || reviews.at(-1)?.rating === "again") {
      const again = reviews.reduce((count, review) => count + Number(review.rating === "again"), 0);
      weak.push({ id, noteId, note, front, source, weight: Math.max(1, again, schedule.lapses) });
    }
  }
  due.sort((left, right) => left.at - right.at || left.id.localeCompare(right.id));
  return { due, weak, nextDue };
}

// Exam previews fold the same items to a cue and never schedule; the filter is pure on purpose.
export function filterExamItems(items, { markedOnly = false } = {}) {
  const list = Array.isArray(items) ? items.filter(item => item && typeof item.id === "string") : [];
  return markedOnly ? list.filter(item => item.marked === true) : list;
}

export function examStatus(study, noteId) {
  return { exam: study.exams.get(noteId) === true, labelsHidden: study.labels.get(noteId) === true };
}
