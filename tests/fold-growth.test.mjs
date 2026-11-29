import assert from "node:assert/strict";
import { test } from "node:test";
import { cardGrowth, growthAt, growthCounts, growthPoints } from "../shared/fold-growth.mjs";
import { magnetLives } from "../shared/glass-scrub.mjs";
import { lapseTimes, parseStudyText } from "../shared/srs-core.mjs";

const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 5, 9);
const clock = (t, counter = 0) => `${t.toString(16)}-${counter}`;
const op = (fields, t, counter = 0, device = "device-a") => JSON.stringify({ ...fields, hlc: clock(t, counter), device });
const set = (magnetId, field, value, t, counter) => op({ op: "set", magnetId, field, value }, t, counter);
const iso = t => new Date(t).toISOString();

test("magnet lives open on the first write, close on delete and reopen on restore", () => {
  const journal = [
    set("m-a", "kind", "sticky", T0), set("m-a", "text", "first", T0, 1),
    set("m-b", "kind", "ink", T0 + DAY),
    set("m-a", "text", "second", T0 + 2 * DAY),
    op({ op: "delete", magnetId: "m-a" }, T0 + 3 * DAY),
    op({ op: "restore", magnetId: "m-a" }, T0 + 5 * DAY),
    op({ op: "delete", magnetId: "m-b" }, T0 + 6 * DAY),
    "{torn",
  ];
  const lives = new Map(magnetLives(journal).map(magnet => [magnet.id, magnet]));
  assert.deepEqual(lives.get("m-a").lives, [[T0, T0 + 3 * DAY], [T0 + 5 * DAY, null]]);
  assert.equal(lives.get("m-a").fields.text, "second", "fields are the magnet as it stands now");
  assert.deepEqual(lives.get("m-b").lives, [[T0 + DAY, T0 + 6 * DAY]]);
  assert.equal(lives.get("m-b").deleted, true);
});

test("magnet lives follow clock order, not file order, and drop zero-length spans", () => {
  const journal = [
    op({ op: "delete", magnetId: "m-a" }, T0 + DAY),
    set("m-a", "kind", "sticky", T0),
    set("m-c", "kind", "sticky", T0 + 2 * DAY),
    op({ op: "delete", magnetId: "m-c" }, T0 + 2 * DAY, 1),
    op({ op: "delete", magnetId: "m-d" }, T0),
    set("m-d", "kind", "sticky", T0 + DAY),
  ];
  const lives = new Map(magnetLives(journal).map(magnet => [magnet.id, magnet.lives]));
  assert.deepEqual(lives.get("m-a"), [[T0, T0 + DAY]]);
  assert.equal(lives.has("m-c"), false, "born and deleted in the same millisecond never stood");
  assert.equal(lives.has("m-d"), false, "a tombstone before the first write keeps it off the glass, as replay does");
});

const card = (magnet, t, front = magnet) => JSON.stringify({ op: "card", id: `s-note-1-${magnet}`, noteId: "note-1", magnet, front, back: "", created: iso(t) });
const review = (magnet, rating, t) => JSON.stringify({ op: "review", id: `s-note-1-${magnet}`, rating, at: iso(t) });

test("lapse times are the answers that took the FSRS lapse count up", () => {
  const study = parseStudyText([
    card("m-a", T0),
    review("m-a", "good", T0 + DAY), review("m-a", "good", T0 + 2 * DAY), review("m-a", "good", T0 + 6 * DAY),
    review("m-a", "again", T0 + 15 * DAY), review("m-a", "good", T0 + 16 * DAY),
    card("m-b", T0), review("m-b", "again", T0 + DAY), review("m-b", "good", T0 + DAY + 60_000),
  ].join("\n"));
  assert.deepEqual(lapseTimes(study.cards.get("s-note-1-m-a"), study.reviews), [iso(T0 + 15 * DAY)]);
  assert.deepEqual(lapseTimes(study.cards.get("s-note-1-m-b"), study.reviews), [], "forgetting a new card is not a lapse");
});

test("card growth keeps the note's cards with birth and first lapse, oldest first", () => {
  const study = parseStudyText([
    card("m-late", T0 + 4 * DAY, "Late card"),
    card("m-weak", T0 + DAY, "Weak card"),
    review("m-weak", "good", T0 + 2 * DAY), review("m-weak", "good", T0 + 3 * DAY), review("m-weak", "good", T0 + 7 * DAY),
    review("m-weak", "again", T0 + 20 * DAY),
    JSON.stringify({ op: "review", id: "s-note-1-m-weak", rating: "again", at: iso(T0 + 9 * DAY), preview: true }),
    JSON.stringify({ op: "card", id: "s-other", noteId: "note-2", magnet: "m-x", front: "Other note", back: "", created: iso(T0) }),
  ].join("\n"));
  assert.deepEqual(cardGrowth(study, "note-1"), [
    { id: "s-note-1-m-weak", magnet: "m-weak", front: "Weak card", born: T0 + DAY, weak: T0 + 20 * DAY },
    { id: "s-note-1-m-late", magnet: "m-late", front: "Late card", born: T0 + 4 * DAY, weak: null },
  ]);
});

const highlight = { id: "h1", kind: "highlight", line: 3, quote: "words" };
const sticky = { id: "m-a", kind: "sticky", line: 5, text: "note" };
const weakCard = { id: "c1", kind: "card", line: 5, text: "front" };
const items = [
  { mark: highlight, lives: [[T0, null]] },
  { mark: sticky, lives: [[T0 + DAY, T0 + 3 * DAY], [T0 + 5 * DAY, null]] },
  { mark: weakCard, lives: [[T0 + 2 * DAY, null]], weak: T0 + 4 * DAY },
  { mark: { id: "c2", kind: "card", line: 5 }, lives: [[T0 + 2 * DAY, null]], weak: null },
];

test("growth points are every birth, end and first lapse, sorted and distinct", () => {
  assert.deepEqual(growthPoints(items), [T0, T0 + DAY, T0 + 2 * DAY, T0 + 3 * DAY, T0 + 4 * DAY, T0 + 5 * DAY]);
  assert.deepEqual(growthPoints([{ mark: weakCard, lives: [[T0, T0 + DAY]], weak: T0 + 2 * DAY }]), [T0, T0 + DAY], "a lapse after the card left is no moment");
  assert.deepEqual(growthPoints([]), []);
});

test("growth at a moment shows what stood then; a lapsed card turns weak, other marks keep their object", () => {
  assert.deepEqual(growthAt(items, T0 - 1), []);
  assert.deepEqual(growthAt(items, T0 + DAY).map(mark => mark.id), ["h1", "m-a"]);
  assert.deepEqual(growthAt(items, T0 + 3 * DAY).map(mark => mark.id), ["h1", "c1", "c2"], "deleted sticky leaves at its delete");
  const before = growthAt(items, T0 + 4 * DAY - 1), after = growthAt(items, T0 + 4 * DAY);
  assert.equal(before.find(mark => mark.id === "c1").weak, undefined);
  assert.equal(after.find(mark => mark.id === "c1").weak, true);
  assert.equal(after[0], highlight, "unchanged marks are the same object, so the rails keep them");
  assert.equal(weakCard.weak, undefined, "the source mark is never written");
  assert.deepEqual(growthAt(items, T0 + 5 * DAY).map(mark => mark.id), ["h1", "m-a", "c1", "c2"], "restored sticky stands again");
  assert.deepEqual(growthCounts(after), { marks: 1, cards: 2, weak: 1 });
});
