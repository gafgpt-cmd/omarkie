import test from "node:test";
import assert from "node:assert/strict";
import { scheduleReview } from "../src/flashcard-schedule.ts";
import { dueCards, rateFlashcard, sourceDraft, startFlashcardReview, suggestCards } from "../src/flashcards.ts";

const start = "2026-02-20T10:30:00.000Z";
const anchor = (quote, block = `The answer is ${quote}.`) => ({ quote, block, headings: ["Facts"], line: 3, hash: `hash-${quote}` });
const card = (id, quote = id) => ({ id, type: "card", front: "Question", back: quote, anchor: anchor(quote), document: "facts.md", at: start });
const answer = (cardId, at, rating) => ({ id: `${cardId}-${at}`, type: "answer", cardId, at, rating, document: "facts.md" });

const fallback = () => "What was highlighted?";

test("card prompts mask all answer occurrences and fall back for an isolated quote", () => {
  const target = anchor("helium", "helium is lighter than air. helium is inert.");
  assert.deepEqual(sourceDraft(target, "[…]", fallback()), { anchor: target, front: "[…] is lighter than air. […] is inert.", back: "helium" });
  assert.equal(sourceDraft(anchor("helium", "==helium=="), "[…]", fallback()).front, "What was highlighted?");
});

test("suggestions keep source order, skip duplicate anchors, include notes and stop at ten cards", () => {
  const existing = Array.from({ length: 7 }, (_, i) => card(`existing-${i}`));
  const note = { type: "note", body: "Additional detail", anchor: anchor("other") };
  const highlights = [anchor("existing-0"), anchor("first"), anchor("first"), anchor("second")];
  const suggestions = suggestCards(existing, highlights, [note, { ...note, anchor: anchor("extra") }], "[…]", fallback);
  assert.deepEqual(suggestions.map(({ back }) => back), ["first", "second", "Additional detail"]);
  assert.equal(suggestions[2].front, "other");
});

test("SM-2 schedules 1 and 6 days, rounds mature intervals up and restarts after a miss", () => {
  const first = scheduleReview(undefined, 5, start);
  assert.deepEqual(first, { repetitions: 1, intervalDays: 1, easeFactor: 2.6, dueAt: "2026-02-21T10:30:00.000Z" });
  const second = scheduleReview(first, 5, first.dueAt);
  assert.deepEqual(second, { repetitions: 2, intervalDays: 6, easeFactor: 2.7, dueAt: "2026-02-27T10:30:00.000Z" });
  const mature = scheduleReview(second, 4, second.dueAt);
  assert.equal(mature.intervalDays, 17);
  assert.deepEqual(scheduleReview(mature, 0, mature.dueAt), {
    repetitions: 0, intervalDays: 1, easeFactor: 1.9, dueAt: "2026-03-17T10:30:00.000Z",
  });
  assert.equal(scheduleReview({ ...second, easeFactor: 1.4 }, 0, second.dueAt).easeFactor, 1.3);
});

test("replay restores due cards across files and does not advance same-session recall drills", () => {
  const again = "2026-02-20T10:31:00.000Z";
  const due = "2026-02-21T10:30:00.000Z";
  const entries = [card("new"), { ...answer("new", again, 5), document: "another.md" }, answer("review", again, 5), card("review"), answer("review", start, 3), card("future"), answer("future", again, 4)];
  assert.deepEqual(dueCards(entries, Date.parse(again)).map(item => item.id), ["new"]);
  assert.deepEqual(dueCards(entries, Date.parse(due)).map(item => item.id), ["new", "review"]);
  assert.deepEqual(dueCards(entries, Date.parse("2026-02-22T10:30:00.000Z")).map(item => item.id), ["review", "future", "new"]);
});

test("Test me uses Glass FSRS when available, falls back to readingStore when Glass is absent, and errors when neither exists", async () => {
  const glassCalls = [], storeCalls = [];
  const glass = async request => {
    glassCalls.push(request);
    if (request.action === "srs-due") return { due: [{ id: "s-1", note: "facts.md", front: "Q?", back: "A" }] };
    if (request.action === "srs-review") return { card: { id: request.id, note: "facts.md", front: "Q?", back: "A", due: "2026-02-22T10:30:00.000Z" } };
    throw new Error("unexpected");
  };
  const deckEntries = [card("c-1", "helium"), card("c-2", "neon")];
  const readingStore = async (docId, request) => {
    storeCalls.push([docId, request]);
    if (request.action === "list") return deckEntries;
    if (request.action === "put") return { ...request.item, document: request.owner, at: start };
    throw new Error("unexpected");
  };

  // Desktop host: glass + readingStore present -> uses glass exclusively.
  const desktop = await startFlashcardReview("doc-1", { glass, readingStore });
  assert.equal(desktop.mode, "glass");
  assert.equal(storeCalls.length, 0);
  const desktopRated = await rateFlashcard("doc-1", { ...desktop, revealed: true }, "easy", { glass, readingStore, durationMs: 2500 });
  assert.equal(desktopRated.queue.length, 0);
  assert.equal(desktopRated.rated, 1);
  assert.equal(desktopRated.next, "2026-02-22T10:30:00.000Z");
  assert.equal(storeCalls.length, 0);
  assert.deepEqual(glassCalls.map(item => item.action), ["srs-due", "srs-review"]);

  // Desktop host where glass fails -> propagates error instead of silently falling back to readingStore.
  await assert.rejects(
    startFlashcardReview("doc-1", { glass: async () => { throw new Error("Glass locked"); }, readingStore }),
    /Glass locked/,
  );
  assert.equal(storeCalls.length, 0);

  // Native macOS host: glass absent, readingStore present -> lists, schedules, and records answers via readingStore.
  const now = Date.parse(start);
  let seq = 0;
  const native = await startFlashcardReview("doc-1", { readingStore, now });
  assert.equal(native.mode, "deck");
  assert.deepEqual(native.queue.map(item => item.id), ["c-1", "c-2"]);
  const afterAgain = await rateFlashcard("doc-1", { ...native, revealed: true }, "again", { readingStore, now, answerId: () => `ans-${++seq}` });
  assert.deepEqual(afterAgain.queue.map(item => item.id), ["c-2", "c-1"]);
  assert.equal(afterAgain.rated, 1);
  assert.equal(afterAgain.next, "2026-02-21T10:30:00.000Z");
  const afterHard = await rateFlashcard("doc-1", { ...afterAgain, revealed: true }, "hard", { readingStore, now, answerId: () => `ans-${++seq}` });
  assert.deepEqual(afterHard.queue.map(item => item.id), ["c-1"]);
  const afterGood = await rateFlashcard("doc-1", { ...afterHard, revealed: true }, "good", { readingStore, now, answerId: () => `ans-${++seq}` });
  assert.equal(afterGood.queue.length, 0);
  assert.equal(afterGood.rated, 3);
  assert.deepEqual(
    storeCalls.filter(([, req]) => req.action === "put").map(([, req]) => [req.owner, req.item.cardId, req.item.rating]),
    [["facts.md", "c-1", 0], ["facts.md", "c-2", 3], ["facts.md", "c-1", 4]],
  );

  // Neither glass nor readingStore -> unavailable error.
  await assert.rejects(startFlashcardReview("doc-1", {}), /Study storage is not available here\./);
});
