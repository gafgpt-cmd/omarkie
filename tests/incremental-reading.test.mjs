import assert from "node:assert/strict";
import test from "node:test";
import {
  localReadingDay, readingBookmark, readingCloze, readingPassage, readingRaw, readingResume, readingSelection, readingSpans, readingSpanStep, readingView,
  validReadingProgress,
} from "../shared/incremental-reading.mjs";

test("a passage is one section past the frontmatter, and reads without markup", () => {
  const note = "---\ntags: [block]\n---\n# Plexus\n\n## Interscalene\n\n> [!warning] Phrenic palsy\n> Almost **every** block paralyses the [[Diaphragm|hemidiaphragm]].\n\n- Volume: 10-20 mL, see [the guide](https://example.org).\n\n| Block | Risk |\n|---|---|\n| ISB | `phrenic` |\n\n## Supraclavicular\n\nThe spinal of the arm.\n";
  const first = readingPassage(note, 0);
  assert.equal(note.slice(first.from, first.from + 8), "# Plexus");
  assert.doesNotMatch(first.text, /tags|Supraclavicular/);
  const view = readingView(first.text);
  assert.equal(view.text, "Plexus\n\nInterscalene\n\nPhrenic palsy\nAlmost every block paralyses the hemidiaphragm.\n\n• Volume: 10-20 mL, see the guide.\n\n Block · Risk \n ISB · phrenic ");
  const second = readingPassage(note, first.next);
  assert.equal(readingView(second.text).text, "Supraclavicular\n\nThe spinal of the arm.");
  assert.equal(readingPassage(note, second.next), null);
  // A selection in the view maps back to the source text under it.
  const at = view.text.indexOf("every block"), raw = readingRaw(view, first.text, at, at + "every block".length);
  assert.equal(first.text.slice(raw.from, raw.to), "**every** block");
  const word = view.text.indexOf("hemidiaphragm"), alias = readingRaw(view, first.text, word, word + "hemidiaphragm".length);
  assert.equal(first.text.slice(alias.from, alias.to), "[[Diaphragm|hemidiaphragm]]");
});
import { cardId, cardView, noteRecall, parseStudyText, studySummary } from "../shared/srs-core.mjs";

const parse = (...records) => parseStudyText(records.map(record => JSON.stringify(record)).join("\n"));

test("daily passages leave paragraph breaks intact when possible and never split a surrogate pair", () => {
  const first = "A first paragraph. ".repeat(90).trim();
  const second = "a".repeat(2399) + "🧭" + "界".repeat(3800);
  const source = `${first}\n\n${second}\n\nEnd.`;
  const passages = [];
  for (let at = 0, passage; (passage = readingPassage(source, at)); at = passage.next) {
    assert.ok(passage.next > at && passage.text.length <= 2400);
    assert.equal(passage.text.isWellFormed(), true);
    passages.push(passage.text);
  }
  assert.equal(passages[0], first);
  assert.equal(passages[1], "a".repeat(2399));
  assert.equal(passages.join("").replace(/\s/g, ""), source.replace(/\s/g, ""));
  assert.equal(readingPassage("  \n\t", 0), null);
});

test("a bookmark relocates uniquely, refuses ambiguity, and finds newly appended text", () => {
  const text = "The first chapter ends here.\n\nA second chapter starts with a compass.", offset = text.indexOf("A second");
  const mark = readingBookmark(text, offset);
  assert.equal(readingResume(text, mark), offset);
  const prefix = "An inserted heading\n\n";
  assert.equal(readingResume(prefix + text, mark), offset + prefix.length);
  assert.equal(readingResume(prefix + text + "\n\n" + text, mark), null);
  assert.equal(readingResume(text.replace("compass", "map"), mark), null);
  const end = readingBookmark(text, text.length);
  assert.equal(readingPassage(text + "\n\nAppendix", readingResume(text + "\n\nAppendix", end)).text, "Appendix");
  assert.equal(validReadingProgress({ bookmark: { ...mark, offset: -1 }, day: "2026-11-29" }), false);
});

test("keyboard spans can extend then shrink across sentence boundaries in either direction", () => {
  const text = "# Bearings\n\nA compass points north. Facing north, east is to the right.";
  const spans = readingSpans(text, "en", "sentence");
  const selected = (start, end, backward, step, extend) => readingSpanStep(spans, start, end, backward, step, extend);
  const quote = span => text.slice(span.from, span.to);
  const first = selected(0, 0, false, "first", false);
  const pair = selected(first.from, first.to, first.backward, 1, true);
  assert.equal(quote(pair), "# Bearings\n\nA compass points north.");
  const shrink = selected(pair.from, pair.to, pair.backward, -1, true);
  assert.equal(quote(shrink), "# Bearings");
  const second = selected(first.from, first.to, first.backward, 1, false);
  const reverse = selected(second.from, second.to, second.backward, -1, true);
  assert.equal(reverse.backward, true);
  assert.equal(quote(reverse), quote(pair));
  const chinese = "指南针指北。按地图找路。";
  assert.equal(readingSpans(chinese, "zh", "sentence").map(span => chinese.slice(span.from, span.to)).join("|"), "指南针指北。|按地图找路。");
  const words = readingSpans("Le cap est au nord.", "fr", "word");
  assert.equal("Le cap est au nord.".slice(words.at(-1).from, words.at(-1).to), "nord");
});

test("cloze masks exactly the selected occurrence and rejects an answer without a cue", () => {
  const text = "North points up; north is not the same as true north.";
  const start = text.indexOf(" north");
  assert.deepEqual(readingCloze(text, start, start + 6), { front: "North points up; […] is not the same as true north.", back: "north" });
  assert.equal(readingCloze(text, 0, text.length), null);
  assert.equal(readingCloze(text, start, start + 1), null);
  assert.deepEqual(readingSelection(" \n\t中 文  ", 0, 9), { from: 3, to: 6, text: "中 文" });
});

test("the reading journal keeps per-note calendar progress and supports undo", () => {
  const almostMidnight = new Date(2026, 2, 7, 23, 59), nextDay = new Date(2026, 2, 8, 0, 1);
  const first = { bookmark: readingBookmark("Read this. Then this.", 10), day: localReadingDay(almostMidnight.getTime()) };
  const second = { ...first, day: localReadingDay(nextDay.getTime()) };
  assert.equal(first.day, "2026-03-07");
  assert.equal(second.day, "2026-03-08");
  const old = { op: "reading", noteId: "a", current: first, previous: null };
  const next = { ...old, current: second, previous: first };
  const another = { ...old, noteId: "b", current: second };
  const undo = { ...old, previous: undefined };
  const invalid = { ...old, current: { bookmark: first.bookmark, day: "tomorrow" } };
  const parsed = parse(old, next, another, undo, invalid);
  assert.deepEqual(parsed.reading.get("a"), { current: first, previous: undefined });
  assert.equal(parsed.reading.get("b").current.day, second.day);
  assert.equal(parsed.invalid, 1);
});

test("unscheduling removes a cloze from Review without discarding its FSRS grade", () => {
  const start = "2026-11-27T10:00:00.000Z", now = Date.parse("2026-11-29T10:00:00.000Z");
  const id = cardId("book", "card1");
  const card = { op: "card", id, noteId: "book", note: "book.md", magnet: "card1", front: "A compass points […].", back: "north", created: start, source: `reading:reading-${"a".repeat(32)}` };
  const review = { op: "review", id, rating: "good", at: start };
  const suspend = { op: "card-suspension", id, suspended: true };
  const active = parse(card, review);
  const paused = parse(card, review, suspend);
  assert.equal(studySummary(active, now).total, 1);
  assert.deepEqual(studySummary(paused, now), { due: 0, total: 0, learning: 0 });
  assert.deepEqual(noteRecall(paused, "book"), []);
  const resumed = parse(card, review, suspend, { ...suspend, suspended: false });
  const result = cardView(resumed.cards.get(id), resumed.reviews, now);
  assert.equal(result.reps, 1);
  assert.equal(result.due, cardView(active.cards.get(id), active.reviews, now).due);
});
