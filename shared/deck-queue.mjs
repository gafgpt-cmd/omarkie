// One review queue: each study-deck card (reading store) gets a twin in the FSRS study journal, and its
// old SM-2 answers (0-5) become FSRS reviews there. Pure: electron/deck-queue.mjs reads and writes.
// Idempotent: a twin or answer already in the journal is never written again.
import { deckMagnet, deckSource } from "./deck-magnet.mjs";
import { cardId, srsDefaults, validSchedule } from "./srs-core.mjs";

// SM-2 below 3 is a miss; 3 recalled with effort, 4 after hesitation, 5 perfect.
function deckGrade(rating) {
  return !Number.isInteger(rating) || rating < 0 || rating > 5 ? null
    : rating < 3 ? "again" : rating === 3 ? "hard" : rating === 4 ? "good" : "easy";
}

const clamp = (value, limit) => value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;

/** Deck cards and answers from the reading store (vault scope), the parsed study journal, and the
 *  note id of each document (`noteIdOf(document)`, null when the document has no note id yet).
 *  `rev()` stamps a changed card or suspension: the journal drops a line equal to an earlier one.
 *  Answers { records, missing }: journal records to append, and documents that still need a note id. */
export function deckQueueRecords(entries, study, noteIdOf, rev) {
  const cards = entries.flatMap(entry => {
    if (entry.type === "card" && typeof entry.id === "string" && typeof entry.document === "string"
      && typeof entry.front === "string" && typeof entry.back === "string" && entry.front.trim()) {
      return [{ ...entry, front: clamp(entry.front, srsDefaults.frontLimit), back: clamp(entry.back, srsDefaults.backLimit) }];
    }
    // OM-151: a one-capture highlight carries `front` and enters the one FSRS queue as the same object (no copy).
    if (entry.type === "mark" && !entry.deleted && typeof entry.id === "string" && typeof entry.document === "string"
      && typeof entry.front === "string" && entry.front.trim() && typeof entry.anchor?.quote === "string" && entry.anchor.quote.trim()) {
      return [{ id: entry.id, document: entry.document, at: entry.at, front: clamp(entry.front, srsDefaults.frontLimit), back: clamp(entry.anchor.quote, srsDefaults.backLimit) }];
    }
    return [];
  });
  const answers = new Map();
  for (const entry of entries) {
    if (entry.type !== "answer" || !deckGrade(entry.rating) || !Number.isFinite(Date.parse(entry.at))) continue;
    const key = JSON.stringify([entry.document, entry.cardId]), list = answers.get(key);
    if (list) list.push(entry); else answers.set(key, [entry]);
  }
  // A twin is found by its magnet too, so a renamed note keeps its one twin.
  const twins = new Map();
  for (const card of study.cards.values()) if (card.source === deckSource && card.magnet.startsWith("deck-")) {
    const list = twins.get(card.magnet);
    if (list) list.push(card); else twins.set(card.magnet, [card]);
  }
  const reviewed = new Set(study.reviews.filter(review => !review.preview).map(review => JSON.stringify([review.id, review.at])));
  const records = [], missing = new Set(), kept = new Set();
  for (const entry of cards) {
    const magnet = deckMagnet(entry.id), noteId = noteIdOf(entry.document);
    const id = noteId && cardId(noteId, magnet), same = twins.get(magnet) ?? [];
    const twin = (id && study.cards.get(id)) || (same.length === 1 ? same[0] : undefined);
    if (!twin && !noteId) { missing.add(entry.document); continue; }
    const history = (answers.get(JSON.stringify([entry.document, entry.id])) ?? []).sort((left, right) => left.at.localeCompare(right.at));
    const target = twin?.id ?? id;
    kept.add(target);
    const note = entry.document.slice(0, srsDefaults.noteLimit);
    const start = validSchedule(entry.schedule) ? { schedule: entry.schedule } : {};
    if (!twin) {
      const created = [entry.at, history[0]?.at].filter(Boolean).sort()[0];
      records.push({ op: "card", id: target, noteId, note, magnet, front: entry.front, back: entry.back, source: deckSource, created, ...start });
    } else {
      // A rescued twin keeps the text the reader chose in review.
      const nextNoteId = noteId || twin.noteId;
      const front = twin.preRescue ? twin.front : entry.front, back = twin.preRescue ? twin.back : entry.back;
      if (twin.noteId !== nextNoteId || twin.note !== note || twin.front !== front || twin.back !== back || start.schedule && !twin.schedule)
        records.push({ op: "card", id: twin.id, noteId: nextNoteId, note, magnet: twin.magnet, front, back, source: deckSource, created: twin.created, ...start, rev: rev() });
      if (twin.suspended && twin.suspendedBy === "deck") records.push({ op: "card-suspension", id: twin.id, suspended: false, rev: rev() });
    }
    for (const answer of history) {
      const key = JSON.stringify([target, answer.at]);
      if (reviewed.has(key)) continue;
      reviewed.add(key);
      records.push({ op: "review", id: target, rating: deckGrade(answer.rating), at: answer.at });
    }
  }
  // A deck card that left the reading store (its note in the trash) leaves the queue; it comes back on restore.
  const present = new Set(cards.map(entry => deckMagnet(entry.id)));
  for (const list of twins.values()) for (const card of list)
    if (!kept.has(card.id) && !present.has(card.magnet) && !card.suspended) records.push({ op: "card-suspension", id: card.id, suspended: true, by: "deck", rev: rev() });
  return { records, missing: [...missing] };
}
