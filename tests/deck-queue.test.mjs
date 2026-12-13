import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { syncDeckQueue } from "../electron/deck-queue.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { deckSnapshot } from "../electron/reading-store.mjs";
import { deckMagnet, deckSource } from "../shared/deck-magnet.mjs";
import { deckQueueRecords } from "../shared/deck-queue.mjs";
import { compareCourseCards, courseFsrsCards, courseReadingCards, mergeCourseCards } from "../shared/fold-course.mjs";
import { cardId, cockpitCards, dueStudyCards, noteRecall, parseStudyText, scheduleOf, studySummary } from "../shared/srs-core.mjs";

// Real-shaped SM-2 deck history, as the reading store keeps it: cards per note, answers 0-5 per rating,
// a card drilled again in the same session, one card never answered, one answered card in a second note.
const anchor = (quote, line) => ({ quote, block: `The answer is ${quote}.`, headings: ["Facts"], line, hash: `hash-${quote}` });
const deck = [
  { type: "card", id: "2b0c8f0e-4f1e-4f3a-9a53-0d6f3c9e1a11", document: "Pharma/Opioids.md", front: "Naloxone onset IV?", back: "1-2 min", anchor: anchor("1-2 min", 4), at: "2026-09-01T08:00:00.000Z" },
  { type: "card", id: "7e9d2a64-1d1b-4b9e-8a8e-4f2c9b7d5e22", document: "Pharma/Opioids.md", front: "Morphine active metabolite?", back: "M6G", anchor: anchor("M6G", 9), at: "2026-09-01T08:00:01.000Z" },
  { type: "card", id: "c3f4a5b6-7c8d-4e9f-a0b1-c2d3e4f5a633", document: "Pharma/Opioids.md", front: "Never answered?", back: "Yes", at: "2026-09-02T08:00:00.000Z" },
  { type: "card", id: "d4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f44", document: "Airway.md", front: "Mallampati IV shows?", back: "Hard palate only", anchor: anchor("Hard palate only", 2), at: "2026-09-03T08:00:00.000Z" },
];
const answer = (card, at, rating) => ({ type: "answer", id: `${card.id.slice(0, 8)}-${at}`, cardId: card.id, document: card.document, rating, at });
const history = [
  answer(deck[0], "2026-09-01T08:05:00.000Z", 0), answer(deck[0], "2026-09-01T08:06:00.000Z", 5),
  answer(deck[0], "2026-09-02T09:00:00.000Z", 4), answer(deck[0], "2026-09-08T09:00:00.000Z", 5),
  answer(deck[1], "2026-09-01T08:07:00.000Z", 2), answer(deck[1], "2026-09-01T08:08:00.000Z", 3),
  answer(deck[3], "2026-09-03T08:10:00.000Z", 1), answer(deck[3], "2026-09-04T08:10:00.000Z", 4),
];
const notes = { "Pharma/Opioids.md": "n-opioids", "Airway.md": "n-airway" };
let clock = 0;
const rev = () => `rev-${++clock}`;
const journal = records => records.map(record => JSON.stringify(record)).join("\n") + "\n";

test("SM-2 grades map onto FSRS: a miss is Again, 3 Hard, 4 Good, 5 Easy", () => {
  const ratings = [0, 1, 2, 3, 4, 5, 6, 2.5].map((rating, index) => answer(deck[2], `2026-09-02T09:0${index}:00.000Z`, rating));
  const { records } = deckQueueRecords([deck[2], ...ratings], parseStudyText(""), () => "n-opioids", rev);
  assert.deepEqual(records.filter(record => record.op === "review").map(record => record.rating), ["again", "again", "again", "hard", "good", "easy"]);
  assert.equal(deckMagnet("abc"), "deck-abc");
  const long = deckMagnet("x".repeat(120));
  assert.match(long, /^deck-[0-9a-f]{16}$/);
  assert.equal(deckMagnet("x".repeat(120)), long, "stable");
});

test("migration keeps every card and every answer, and running it again writes nothing", () => {
  const empty = parseStudyText("");
  const { records, missing } = deckQueueRecords([...deck, ...history], empty, document => notes[document] ?? null, rev);
  assert.deepEqual(missing, []);
  const cards = records.filter(record => record.op === "card"), reviews = records.filter(record => record.op === "review");
  assert.equal(cards.length, deck.length);
  assert.equal(reviews.length, history.length);
  assert.ok(cards.every(card => card.source === deckSource));
  const first = cards.find(card => card.front === deck[0].front);
  assert.equal(first.id, cardId("n-opioids", deckMagnet(deck[0].id)));
  assert.equal(first.created, deck[0].at);
  assert.deepEqual(reviews.filter(review => review.id === first.id).map(review => [review.rating, review.at]),
    [["again", "2026-09-01T08:05:00.000Z"], ["easy", "2026-09-01T08:06:00.000Z"], ["good", "2026-09-02T09:00:00.000Z"], ["easy", "2026-09-08T09:00:00.000Z"]]);

  const study = parseStudyText(journal(records));
  assert.equal(study.cards.size, deck.length);
  assert.equal(study.reviews.length, history.length);
  const schedule = scheduleOf(study.cards.get(first.id), study.reviews);
  assert.equal(schedule.reps, 4);
  assert.equal(schedule.lapses, 0, "a miss while still learning is no lapse");
  assert.ok(schedule.due > new Date("2026-09-08T09:00:00.000Z"), "the last answer pushes the card out");
  assert.deepEqual(deckQueueRecords([...deck, ...history], study, document => notes[document] ?? null, rev).records, []);
});

test("a later answer, a renamed note, a trashed and restored note, and a rescue all stay one card", () => {
  let text = journal(deckQueueRecords([...deck, ...history], parseStudyText(""), document => notes[document] ?? null, rev).records);
  const run = (entries, noteIdOf = document => notes[document] ?? null) => {
    const { records } = deckQueueRecords(entries, parseStudyText(text), noteIdOf, rev);
    text += journal(records);
    return records;
  };
  // An answer written by an older app after the first migration still joins the queue, once.
  const late = answer(deck[2], "2026-09-10T08:00:00.000Z", 5);
  assert.deepEqual(run([...deck, ...history, late]).map(record => [record.op, record.rating]), [["review", "easy"]]);
  assert.deepEqual(run([...deck, ...history, late]), []);

  const moved = deck.map(card => card.document === "Airway.md" ? { ...card, document: "Anaesthesia/Airway.md" } : card);
  const movedHistory = [...history, late].map(entry => entry.document === "Airway.md" ? { ...entry, document: "Anaesthesia/Airway.md" } : entry);
  const movedNotes = { ...notes, "Anaesthesia/Airway.md": "n-airway-2" };
  const movedId = cardId("n-airway", deckMagnet(deck[3].id));
  const renamed = run([...moved, ...movedHistory], document => movedNotes[document] ?? null);
  assert.deepEqual(renamed.map(record => [record.op, record.id, record.noteId, record.note]), [["card", movedId, "n-airway-2", "Anaesthesia/Airway.md"]]);
  assert.deepEqual(run([...moved, ...movedHistory], document => movedNotes[document] ?? null), []);
  const afterMove = parseStudyText(text);
  assert.equal(afterMove.cards.size, deck.length);
  assert.equal(noteRecall(afterMove, "n-airway-2").length, 1);
  assert.equal(courseFsrsCards(afterMove, new Set(["Anaesthesia/Airway.md"]), id => id === "n-airway-2" ? "Anaesthesia/Airway.md" : undefined).length, 1);

  // Trashed: the card leaves the queue; restored: it comes back with its history.
  const trashed = run([...moved.slice(0, 3), ...movedHistory], document => movedNotes[document] ?? null);
  assert.deepEqual(trashed.map(record => [record.op, record.suspended, record.by]), [["card-suspension", true, "deck"]]);
  assert.equal(dueStudyCards(parseStudyText(text), Date.parse("2030-01-01")).length, 3);
  assert.deepEqual(run([...moved, ...movedHistory], document => movedNotes[document] ?? null).map(record => [record.op, record.suspended]), [["card-suspension", false]]);
  assert.equal(dueStudyCards(parseStudyText(text), Date.parse("2030-01-01")).length, 4);

  // An edited deck card updates its twin; a rescued twin keeps the rescued text even across a rename.
  const edited = moved.map(card => card.id === deck[1].id ? { ...card, back: "Morphine-6-glucuronide" } : card);
  assert.deepEqual(run([...edited, ...movedHistory], document => movedNotes[document] ?? null).map(record => [record.op, record.back]), [["card", "Morphine-6-glucuronide"]]);
  const twin = parseStudyText(text).cards.get(cardId("n-opioids", deckMagnet(deck[1].id)));
  assert.equal(twin.back, "Morphine-6-glucuronide");
  assert.equal(parseStudyText(text).reviews.filter(review => review.id === twin.id).length, 2, "history kept through the edit");

  const splitTwin = parseStudyText(text).cards.get(movedId);
  text += journal([{
    op: "rescue", id: splitTwin.id, before: { front: splitTwin.front, back: splitTwin.back, rescueLapses: 0 }, lapses: 3,
    cards: [{ ...splitTwin, op: "card", front: "Rescued front", back: "Rescued back" }],
  }]);
  const renamedAgain = edited.map(card => card.id === deck[3].id ? { ...card, document: "ICU/Airway.md", back: "Ignored deck edit" } : card);
  const movedAgainNotes = { ...movedNotes, "ICU/Airway.md": "n-airway-3" };
  assert.deepEqual(run([...renamedAgain, ...movedHistory], document => movedAgainNotes[document] ?? null)
    .map(record => [record.op, record.noteId, record.note, record.front, record.back]),
    [["card", "n-airway-3", "ICU/Airway.md", "Rescued front", "Rescued back"]]);
  assert.deepEqual(run([...renamedAgain, ...movedHistory], document => movedAgainNotes[document] ?? null), []);
});

test("an oversized deck card keeps its place and history in the queue with clamped text", () => {
  const long = { ...deck[2], front: "Q".repeat(5000), back: "A".repeat(25_000) };
  const answers = [answer(long, "2026-09-05T08:00:00.000Z", 4), answer(long, "2026-09-06T08:00:00.000Z", 1)];
  const first = deckQueueRecords([long, ...answers], parseStudyText(""), () => "n-opioids", rev).records;
  const twin = first.find(record => record.op === "card");
  assert.equal(twin.front.length, 4000);
  assert.equal(twin.back.length, 20_000);
  assert.ok(twin.front.endsWith("…") && twin.back.endsWith("…"));
  assert.deepEqual(first.filter(record => record.op === "review").map(record => record.rating), ["good", "again"]);
  const study = parseStudyText(journal(first));
  assert.equal(study.cards.size, 1);
  assert.deepEqual(deckQueueRecords([long, ...answers], study, () => "n-opioids", rev).records, []);
  assert.equal(long.back.length, 25_000);
});

test("a deck twin the reader suspended stays suspended through sync, trash and restore", () => {
  let text = journal(deckQueueRecords([...deck, ...history], parseStudyText(""), document => notes[document] ?? null, rev).records);
  const run = entries => {
    const { records } = deckQueueRecords(entries, parseStudyText(text), document => notes[document] ?? null, rev);
    text += journal(records);
    return records;
  };
  const id = cardId("n-airway", deckMagnet(deck[3].id));
  text += journal([{ op: "card-suspension", id, suspended: true, rev: rev() }]);
  assert.deepEqual(run([...deck, ...history]), []);
  assert.deepEqual(run(deck.slice(0, 3)), []);
  assert.deepEqual(run([...deck, ...history]), []);
  assert.equal(parseStudyText(text).cards.get(id).suspended, true);
});

test("a deck card stays one weak spot in the course: the queue counts it, the deck row lends its line", () => {
  const study = parseStudyText(journal(deckQueueRecords([...deck, ...history], parseStudyText(""), document => notes[document] ?? null, rev).records));
  const names = new Set(Object.keys(notes)), paths = Object.fromEntries(Object.entries(notes).map(([note, id]) => [id, note]));
  const merged = mergeCourseCards(courseFsrsCards(study, names, id => paths[id]), courseReadingCards([...deck, ...history], names)).sort(compareCourseCards);
  assert.deepEqual(merged.map(({ id, front, misses, line }) => [id.split(":")[0], front, misses, line]), [
    ["fsrs", "Mallampati IV shows?", 1, 2], ["fsrs", "Naloxone onset IV?", 1, 4], ["fsrs", "Morphine active metabolite?", 1, 9],
  ]);
  // The queue could not be read: the deck rows still count.
  assert.equal(mergeCourseCards([], courseReadingCards([...deck, ...history], names)).length, 3);
});

test("a vault's real deck journal migrates into its study queue; Repaso and the cockpit count the same cards", async t => {
  // The app opens a vault at its real path (electron/main.mjs realpaths it); a symlinked TMPDIR must not leak in.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-deck-queue-"))), folder = path.join(root, "vault");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(folder, "Pharma"), { recursive: true });
  await writeFile(path.join(folder, "Pharma/Opioids.md"), "# Opioids\n\nNaloxone onset IV: 1-2 min.\n");
  await writeFile(path.join(folder, "Airway.md"), "# Airway\n\nMallampati IV: hard palate only.\n");
  await mkdir(path.join(folder, ".omarkie"));
  await writeFile(path.join(folder, ".omarkie/store.jsonl"), [...deck, ...history].map(entry => JSON.stringify({ v: 1, entry }) + "\n").join(""));
  const now = Date.parse("2026-12-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", now: () => now }).open({ passive: true });
  t.after(() => service.close());

  const entries = await deckSnapshot(folder);
  assert.equal(entries.length, deck.length + history.length);
  assert.deepEqual(await syncDeckQueue(service, entries), { cards: 4, reviews: 8 });
  const before = await readFile(service.studyFile(), "utf8");
  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 0, reviews: 0 });
  assert.equal(await readFile(service.studyFile(), "utf8"), before, "a second run writes nothing");

  const due = await service.request({ action: "srs-due" }), study = parseStudyText(before);
  assert.equal(due.total, 4);
  assert.equal(due.count, studySummary(study, now).due);
  assert.equal(cockpitCards(study, now).due.length, due.count, "the cockpit and Repaso count the same due cards");
  assert.deepEqual(due.due.map(card => card.note).sort(), ["Airway.md", "Pharma/Opioids.md", "Pharma/Opioids.md", "Pharma/Opioids.md"]);

  // A deck card graded in the one queue is an FSRS review in the study journal; the reading store gets no answer.
  const graded = await service.request({ action: "srs-review", id: due.due[0].id, grade: "good" });
  assert.ok(Date.parse(graded.card.due) > now);
  assert.equal((await deckSnapshot(folder)).length, deck.length + history.length);
  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 0, reviews: 0 });
});

test("a vault without deck cards gets no study store", async t => {
  // The app opens a vault at its real path (electron/main.mjs realpaths it); a symlinked TMPDIR must not leak in.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-deck-queue-"))), folder = path.join(root, "vault");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(folder);
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture" }).open({ passive: true });
  t.after(() => service.close());
  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 0, reviews: 0 });
  assert.equal(service.initialized, false);
});

test("leech-rescue split cards from a deck twin stay active across deck sync", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-deck-queue-"))), folder = path.join(root, "vault");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(folder, ".omarkie"), { recursive: true });
  await writeFile(path.join(folder, "Airway.md"), "# Airway\n\nTwo signs.\n");
  const splitDeckCard = { type: "card", id: "split-card-1", document: "Airway.md", front: "Two signs?", back: "Alpha; Beta", at: "2026-09-01T08:00:00.000Z" };
  await writeFile(path.join(folder, ".omarkie/store.jsonl"), JSON.stringify({ v: 1, entry: splitDeckCard }) + "\n");
  let now = Date.parse("2026-09-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", now: () => now }).open({ passive: true });
  t.after(() => service.close());

  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 1, reviews: 0 });
  const originalId = (await service.request({ action: "srs-due" })).due[0].id;
  for (let lapse = 0; lapse < 3; lapse++) for (const grade of ["easy", "again"]) {
    now += 30 * 86_400_000;
    await service.request({ action: "srs-review", id: originalId, grade });
  }
  const proposal = await service.request({ action: "srs-rescue", id: originalId });
  assert.ok(proposal.proposals.some(item => item.kind === "split"));
  const rescued = await service.request({ action: "srs-rescue", id: originalId, kind: "split", confirmed: true, version: proposal.version, expectedVault: folder });
  assert.equal(rescued.cards.length, 2);
  const splitChild = rescued.cards.find(card => card.id !== originalId);
  assert.ok(splitChild.magnet.startsWith("rescue-"));

  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 0, reviews: 0 });
  const study = await service.readStudy();
  assert.equal(study.cards.get(splitChild.id).suspended ?? false, false);
  now += 86_400_000;
  const due = await service.request({ action: "srs-due" });
  assert.equal(due.total, 2);
  assert.equal(due.count, 2);
  assert.ok(due.due.some(card => card.id === splitChild.id));
  assert.equal(cockpitCards(study, now).due.length, due.count);
});

test("NFD document paths in the reading store migrate cleanly against NFC vault files", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-deck-queue-"))), folder = path.join(root, "vault");
  t.after(() => rm(root, { recursive: true, force: true }));
  const nfc = "Caf\u00e9.md", nfd = nfc.normalize("NFD");
  assert.notEqual(nfc, nfd);
  await mkdir(path.join(folder, ".omarkie"), { recursive: true });
  await writeFile(path.join(folder, nfc), "# Café\n\nEspresso dose.\n");
  const nfdCard = { type: "card", id: "nfd-card-1", document: nfd, front: "Dose?", back: "18 g", at: "2026-09-01T08:00:00.000Z" };
  const nfdAnswer = { type: "answer", id: "nfd-ans-1", cardId: nfdCard.id, document: nfd, rating: 4, at: "2026-09-02T08:00:00.000Z" };
  await writeFile(path.join(folder, ".omarkie/store.jsonl"), [nfdCard, nfdAnswer].map(entry => JSON.stringify({ v: 1, entry }) + "\n").join(""));
  const now = Date.parse("2026-12-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", now: () => now }).open({ passive: true });
  t.after(() => service.close());

  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 1, reviews: 1 });
  assert.deepEqual(await syncDeckQueue(service, await deckSnapshot(folder)), { cards: 0, reviews: 0 });
  const due = await service.request({ action: "srs-due" });
  assert.equal(due.total, 1);
  assert.equal(due.count, 1);
  assert.equal(due.due[0].note.normalize("NFC"), nfc);
  assert.equal((await service.request({ action: "srs-note", note: nfc })).cards.length, 1);
});

test("an NFD path that realpaths to its stored NFC name resolves to that name, other realpath changes stay refused", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-deck-queue-"))), folder = path.join(root, "vault");
  t.after(() => rm(root, { recursive: true, force: true }));
  const nfc = "Café.md", nfd = nfc.normalize("NFD");
  await mkdir(path.join(folder, "Linked"), { recursive: true });
  await writeFile(path.join(folder, nfc), "# Café\n");
  await writeFile(path.join(folder, nfd), "# Café\n");
  await writeFile(path.join(folder, "Linked", "Note.md"), "# Note\n");
  // APFS: lstat finds the NFD path, realpath reports the stored NFC name. Anything else is a real redirect.
  const faults = { realpath: async file => file.endsWith(nfd) ? path.join(folder, nfc) : file.includes("Linked") ? path.join(folder, "Elsewhere", "Note.md") : file };
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", faults }).open({ passive: true });
  t.after(() => service.close());

  assert.deepEqual(await service.validateNote(nfd), { note: nfc, file: path.join(folder, nfc) });
  assert.equal((await service.identify(nfd)).path, nfc);
  await assert.rejects(service.validateNote("Linked/Note.md"), /Markdown symlinks are not allowed/);
});
