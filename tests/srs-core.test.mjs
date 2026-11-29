import assert from "node:assert/strict";
import test from "node:test";
import {
  cardId, cardView, cockpitCards, dueStudyCards, emptySchedule, filterExamItems, normalizeGrade, noteRecall, parseStudyText, previewGrade, studySummary,
} from "../shared/srs-core.mjs";

const at = Date.parse("2026-11-25T09:00:00.000Z");
const card = {
  id: cardId("note1", "l-1"), noteId: "note1", note: "anatomy.md", magnet: "l-1",
  front: "Name the pinned structure", back: "Median nerve", source: "label",
  created: "2026-11-20T09:00:00.000Z",
};

function study(records) {
  return parseStudyText(records.map(record => JSON.stringify(record)).join("\n"));
}

test("grades accept names and 1-4 keys, reject anything else", () => {
  assert.equal(normalizeGrade("again"), "again");
  assert.equal(normalizeGrade(2), "hard");
  assert.equal(normalizeGrade(4), "easy");
  assert.equal(normalizeGrade(0), null);
  assert.equal(normalizeGrade("soon"), null);
});

test("FSRS-6 scheduling: first Good leaves the new state and pushes the due date forward", () => {
  const fresh = emptySchedule(at);
  assert.equal(fresh.state, 0);
  const preview = previewGrade(card, [], "good", at);
  assert.equal(preview.rating, "good");
  assert.equal(preview.reps, 1);
  assert.ok(Date.parse(preview.due) > at);
  assert.ok(preview.stability > 0);
  assert.ok(preview.difficulty >= 1 && preview.difficulty <= 10);
});

test("review history is replayed, so the same grade gets a longer interval on a mature card", () => {
  const first = previewGrade(card, [], "good", at);
  const reviews = [{ id: card.id, rating: "good", at: new Date(at).toISOString(), preview: false }];
  const second = previewGrade(card, reviews, "good", Date.parse(first.due));
  assert.ok(second.interval >= first.interval);
  assert.ok(second.reps > first.reps);
});

test("a preview never appends a review and never moves a due date", () => {
  const reviews = [];
  const before = cardView(card, reviews, at);
  const preview = previewGrade(card, reviews, "easy", at);
  assert.deepEqual(reviews, []);
  assert.equal(cardView(card, reviews, at).due, before.due);
  assert.equal(preview.rating, "easy");
});

test("due queue and summary count only cards whose due time passed", () => {
  const first = study([{ op: "card", ...card }]);
  assert.equal(studySummary(first, at).due, 1);
  const later = at + 10 * 24 * 60 * 60 * 1000;
  assert.equal(dueStudyCards(first, later).length, 1);
});

test("exam state and hidden labels round-trip through the journal", () => {
  const parsed = study([
    { op: "exam", noteId: "note1", on: true },
    { op: "labels", noteId: "note1", hidden: true },
  ]);
  assert.equal(parsed.exams.get("note1"), true);
  assert.equal(parsed.labels.get("note1"), true);
  assert.equal(parsed.invalid, 0);
});

test("exam filter keeps every item or only marked ones, without touching scheduling", () => {
  const items = [
    { id: "l-1", kind: "label", cue: "Name 1", answer: "Median nerve", marked: true },
    { id: "b-1", kind: "bubble", cue: "Brachial plexus", answer: "Cords", marked: false },
  ];
  assert.equal(filterExamItems(items).length, 2);
  assert.deepEqual(filterExamItems(items, { markedOnly: true }).map(item => item.id), ["l-1"]);
  const state = study([{ op: "card", ...card }]);
  const dueBefore = studySummary(state, at).due;
  filterExamItems(items, { markedOnly: true });
  assert.equal(studySummary(state, at).due, dueBefore);
  assert.deepEqual(state.reviews, []);
});

test("note recall counts Again answers and lapses per card of that note only, skipping previews", () => {
  const other = { ...card, id: cardId("note2", "l-9"), noteId: "note2", magnet: "l-9" };
  const day = days => new Date(at + days * 86_400_000).toISOString();
  const state = study([{ op: "card", ...card }, { op: "card", ...other },
    { op: "review", id: card.id, rating: "easy", at: day(0) }, { op: "review", id: card.id, rating: "again", at: day(10) },
    { op: "review", id: card.id, rating: "again", at: day(11), preview: true }, { op: "review", id: other.id, rating: "again", at: day(1) }]);
  const [recall, ...rest] = noteRecall(state, "note1");
  assert.deepEqual(rest, []);
  assert.deepEqual({ ...recall }, { id: card.id, magnet: "l-1", front: card.front, back: card.back, source: "label", lapses: 1, again: 1, last: "again", at: day(10) });
  assert.deepEqual(noteRecall(state, "missing"), []);
});

test("answer estimates replay recent per-card timings and remain compatible with old journals", () => {
  const records = [{ op: "card", ...card }];
  assert.equal(cardView(card, study(records).reviews, at).answerMs, 30_000);
  records.push({ op: "review", id: card.id, rating: "good", at: new Date(at).toISOString() });
  for (let index = 0; index < 12; index++)
    records.push({ op: "review", id: card.id, rating: "good", at: new Date(at + (index + 1) * 86_400_000).toISOString(), durationMs: index < 2 ? 500_000 : 20_000 });
  records.push({ op: "review", id: card.id, rating: "again", at: new Date(at + 13 * 86_400_000).toISOString(), durationMs: 600_000, preview: true });
  const state = study(records);
  assert.equal(state.invalid, 0);
  assert.equal(state.reviews[0].durationMs, undefined);
  assert.equal(state.reviews[1].durationMs, 500_000);
  assert.equal(cardView(card, state.reviews, at + 14 * 86_400_000).answerMs, 20_000);
});

test("malformed answer times never corrupt scheduling or become cost estimates", () => {
  for (const durationMs of [-1, 0, 999, 600_001, "20000", null]) {
    const state = study([{ op: "card", ...card }, { op: "review", id: card.id, rating: "good", at: new Date(at).toISOString(), durationMs }]);
    assert.equal(state.invalid, 0);
    assert.equal(state.reviews[0].durationMs, undefined);
    assert.equal(cardView(card, state.reviews, at).answerMs, 30_000);
    assert.equal(cardView(card, state.reviews, at).reps, 1);
  }
});

test("cockpit queues the exact FSRS due boundary and ignores practice misses", () => {
  const newCard = { ...card, id: "fresh", magnet: "menu", noteId: "note2", note: "atlas.md" };
  const records = [{ op: "card", ...card }, { op: "card", ...newCard },
    { op: "review", id: card.id, rating: "again", at: new Date(at).toISOString() },
    { op: "review", id: newCard.id, rating: "again", at: new Date(at).toISOString(), preview: true }];
  const parsed = study(records), first = cockpitCards(parsed, at);
  const boundary = Date.parse(cardView(card, parsed.reviews, at).due);
  assert.equal(first.nextDue, boundary);
  assert.deepEqual(first.weak.map(row => [row.note, row.weight]), [[card.note, 1]]);
  assert.deepEqual(first.due, [{ id: newCard.id, noteId: newCard.noteId, note: newCard.note, front: newCard.front, at: Date.parse(newCard.created) }]);
  assert.deepEqual(cockpitCards(parsed, boundary).due.map(row => row.id), dueStudyCards(parsed, boundary).map(row => row.id));
  assert.equal(cockpitCards(parsed, boundary).nextDue, null);
});

test("cockpit skips suspended and inline-prompt cards", () => {
  const sus = { ...card, id: "sus", front: "s" }, inline = { ...card, id: "inl", front: "i", source: "inline-prompt" };
  const records = [{ op: "card", ...card }, { op: "card", ...sus }, { op: "card", ...inline },
    { op: "card-suspension", id: sus.id, suspended: true },
    { op: "review", id: sus.id, rating: "again", at: new Date(at).toISOString() },
    { op: "review", id: inline.id, rating: "again", at: new Date(at).toISOString() }];
  const result = cockpitCards(study(records), at + 1e10);
  assert.deepEqual(result.due.map(row => row.id), [card.id]);
  assert.deepEqual(result.weak.map(row => row.id), []);
});
