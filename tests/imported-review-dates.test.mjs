// Asked for: flashcards imported from Obsidian's Spaced Repetition plugin start with their own due date and interval,
// the note stays unchanged, and a schedule comment that cannot be read starts that card new and says so.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readingStore } from "../electron/reading-store.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { deckQueueRecords } from "../shared/deck-queue.mjs";
import { dueStudyCards, parseStudyText, previewGrade, scheduleOf } from "../shared/srs-core.mjs";
import { cardSchedules, dueCards } from "../src/flashcards.ts";
import { cardDrafts } from "../src/plugins/ports/srs-cards.ts";

const DAY = 86_400_000, now = Date.now();
const midnight = offset => { const date = new Date(now); return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset); };
const dayText = date => [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
const day = offset => dayText(midnight(offset));
const starts = source => cardDrafts(source).map(({ schedule, unreadable }) => unreadable ? "unreadable" : schedule ? [dayText(new Date(schedule.due)), schedule.interval] : "new");
const saved = (drafts, document = "cards.md") => drafts.map((draft, index) => ({ type: "card", id: `card-${index}`, document, at: new Date(now).toISOString(),
  front: draft.front, back: draft.back, anchor: draft.anchor, ...(draft.schedule ? { schedule: draft.schedule } : {}) }));
let revision = 0;
const queued = (entries, study = parseStudyText("")) => deckQueueRecords(entries, study, () => "note", () => `rev-${++revision}`).records;
const parsed = records => parseStudyText(records.map(record => JSON.stringify(record)).join("\n"));

test("every readable due day and interval reaches the review queue as written", () => {
  let checked = 0;
  for (let offset = -60; offset <= 60; offset += 1) {
    const due = day(offset), cases = [];
    for (let interval = 0; interval <= 60; interval += 1) for (const ease of [130, 250, 370]) cases.push({ interval, ease });
    const drafts = cardDrafts(cases.map(({ interval, ease }, index) => `Q${index}::A${index} <!--SR:!${due},${interval},${ease}-->`).join("\n\n"));
    const study = parsed(queued(saved(drafts))), cards = new Map([...study.cards.values()].map(card => [card.front, card]));
    cases.forEach(({ interval }, index) => {
      const schedule = scheduleOf(cards.get(`Q${index}`), study.reviews);
      assert.deepEqual([dayText(schedule.due), schedule.due.getHours(), schedule.scheduled_days], [due, 0, interval], `${due},${interval}`);
      checked += 1;
    });
  }
  assert.equal(checked, 121 * 61 * 3);
});

test("a damaged schedule never gives a day the note does not hold", () => {
  const entry = `!${day(9)},12,270`;
  let unreadable = 0;
  for (let index = 0; index < entry.length; index += 1) for (const change of ["", "0", "3", "9", "x", "-", ",", "!", " "]) {
    const damaged = entry.slice(0, index) + change + entry.slice(index + 1);
    const [start] = starts(`Question::Answer <!--SR:${damaged}-->`);
    if (start === "unreadable") unreadable += 1;
    else assert.ok(Array.isArray(start) && damaged.includes(`${start[0]},`) && Number(damaged.split(",")[1]) === start[1], `${damaged} read as ${start}`);
  }
  assert.ok(unreadable > 0);
  const year = new Date(now).getFullYear() + 1;
  for (const broken of ["", "!", "!someday,4,270", `!${year}-02-31,4,270`, `!${year}-13-01,4,270`, `!${day(9)}`, `!${day(9)},4`, `!${day(9)},4,0`, `!${day(9)},99999,250`,
    `!fsrs,${year}-02-31T09:00:00.000Z,4,4,5,2,3,0,0,-`, "!fsrs,soon,4,4,5,2,3,0,0,-", `!fsrs,${midnight(9).toISOString()},4,0,5,2,3,0,0,-`])
    assert.deepEqual(starts(`Question::Answer <!--SR:${broken}-->`), ["unreadable"], broken);
  const open = cardDrafts(`Question::Answer <!--SR:!${day(9)},12,270`);
  assert.deepEqual([open[0].back, open[0].unreadable, open[0].schedule], ["Answer", true, undefined], "a comment that never closes");
});

test("sibling cards take their own entry; one without an entry or never reviewed starts new", () => {
  assert.deepEqual(starts(`Ribosome:::Protein factory <!--SR:!${day(3)},4,250!${day(-2)},8,270-->`), [[day(3), 4], [day(-2), 8]]);
  assert.deepEqual(starts(`The ==nucleus== holds ==DNA==.\n<!--SR:!${day(5)},6,250-->`), [[day(5), 6], "new"]);
  assert.deepEqual(starts(`Front\n??\nBack\n<!--SR:!2000-01-01,1,250!${day(7)},9,250-->`), ["new", [day(7), 9]]);
  assert.deepEqual(starts(`Ribosome:::Protein factory <!--SR:!soon,4,250!${day(1)},2,250-->`), ["unreadable", [day(1), 2]]);
  assert.deepEqual(starts("Plain::Card"), ["new"]);
});

test("the plugin's FSRS form keeps its instant and memory", () => {
  const due = new Date(now + 9 * DAY).toISOString(), last = new Date(now - 3 * DAY).toISOString();
  const [draft] = cardDrafts(`Question::Answer <!--SR:!fsrs,${due},12,13.5,4.25,2,5,1,0,${last}-->`);
  assert.deepEqual(draft.schedule, { due, interval: 12, stability: 13.5, difficulty: 4.25 });
  assert.deepEqual(starts(`Question::Answer <!--SR:!fsrs,${due},0,0,0,0,0,0,0,- -->`), ["new"]);
});

test("a saved card keeps its start in the store, the queue and the fallback review, and the note is not written", async t => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-review-dates-"))), vault = path.join(home, "vault"), file = path.join(vault, "cards.md");
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(vault);
  const source = `Later::One <!--SR:!${day(9)},12,270-->\nOverdue::Two <!--SR:!${day(-3)},20,250-->\nBroken::Three <!--SR:!someday,4,270-->\n`;
  await writeFile(file, source);
  const store = new DocumentStore(home);
  store.folder = vault;
  const { id } = await store.open(file);
  for (const [index, { front, back, anchor, schedule }] of cardDrafts(source).entries())
    await readingStore(store, id, { action: "put", item: { id: `card-${index}`, type: "card", front, back, anchor, ...(schedule ? { schedule } : {}) } });
  const entries = await readingStore(store, id, { action: "list", scope: "vault", types: ["card"] });
  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(entries.map(entry => entry.schedule && [dayText(new Date(entry.schedule.due)), entry.schedule.interval]), [[day(9), 12], [day(-3), 20], undefined]);
  const later = Date.now() + 1000;
  assert.deepEqual(dueStudyCards(parsed(queued(entries)), later).map(card => card.front).sort(), ["Broken", "Overdue"]);
  assert.deepEqual(dueCards(entries, later).map(card => card.front).sort(), ["Broken", "Overdue"]);
  assert.equal([...cardSchedules(entries).values()][1].intervalDays, 20);
  for (const schedule of [{ due: "someday" }, { interval: 1.5 }, { interval: -1 }, { stability: 0 }, { difficulty: 11 }])
    await assert.rejects(readingStore(store, id, { action: "put", item: { id: "bad", type: "card", front: "Q", back: "A", schedule: { ...entries[0].schedule, ...schedule } } }), JSON.stringify(schedule));
});

test("the first answer grows the imported interval, and later queue lines keep the start", () => {
  const entries = saved(cardDrafts(`Overdue::Two <!--SR:!${day(-3)},20,250-->`)), study = parsed(queued(entries)), [card] = study.cards.values();
  assert.ok(previewGrade(card, [], "good", now).interval > 20);
  assert.deepEqual(queued(entries, study), [], "a second sync writes nothing");
  const { schedule: start, ...plain } = card;
  assert.deepEqual([...parsed([{ op: "card", ...card }, { op: "card", ...plain, front: "Edited" }]).cards.values()].map(({ front, schedule }) => [front, schedule]), [["Edited", start]]);
  assert.deepEqual(queued(entries, parsed([{ op: "card", ...plain }])).map(record => record.schedule), [start], "a queue card without its start gets it");
});
