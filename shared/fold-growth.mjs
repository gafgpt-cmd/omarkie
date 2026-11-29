// Cómo creció: how the reader's fold grew. Marks, cards and ⚡ weak spots each carry the spans they stood,
// read from stores that already keep time (Glass journal clocks, study.jsonl, highlight stamps).
// Scrubbing is a read: the fold shows what stood at a moment; nothing is written. Pure ESM.
import { lapseTimes } from "./srs-core.mjs";

const time = value => { const at = Date.parse(value); return Number.isFinite(at) ? at : null; };

/** The note's study cards: when each was made and when it first lapsed (⚡), oldest first. */
export function cardGrowth(study, noteId) {
  const cards = [...study.cards.values()].filter(card => card.noteId === noteId), ids = new Set(cards.map(card => card.id));
  const reviews = study.reviews.filter(review => ids.has(review.id));
  const result = [];
  for (const card of cards) {
    const born = time(card.created);
    if (born === null) continue;
    const lapse = lapseTimes(card, reviews)[0];
    result.push({ id: card.id, magnet: card.magnet, front: card.front, born, weak: lapse === undefined ? null : time(lapse) });
  }
  return result.sort((left, right) => left.born - right.born || left.id.localeCompare(right.id));
}

/** Every moment the fold changes: a mark is born or leaves, a card turns ⚡. Sorted, distinct. */
export function growthPoints(items) {
  const points = new Set();
  for (const item of items) {
    for (const [from, to] of item.lives) { points.add(from); if (to !== null) points.add(to); }
    if (item.weak != null && item.lives.some(([from, to]) => item.weak >= from && (to === null || item.weak < to))) points.add(item.weak);
  }
  return [...points].sort((left, right) => left - right);
}

const standsAt = (lives, at) => lives.some(([from, to]) => from <= at && (to === null || at < to));

/** The marks standing at `at`; a card already lapsed by then carries `weak: true`. Unchanged marks keep their object. */
export function growthAt(items, at) {
  const marks = [];
  for (const item of items) {
    if (!standsAt(item.lives, at)) continue;
    marks.push(item.weak != null && item.weak <= at ? { ...item.mark, weak: true } : item.mark);
  }
  return marks;
}

/** Counts the scrubber states: marks (not cards), cards, and cards that are ⚡. */
export function growthCounts(marks) {
  let cards = 0, weak = 0;
  for (const mark of marks) if (mark.kind === "card") { cards += 1; if (mark.weak) weak += 1; }
  return { marks: marks.length - cards, cards, weak };
}
