import assert from "node:assert/strict";
import { test } from "node:test";
import { deckQueueRecords } from "../shared/deck-queue.mjs";
import { deckMagnet } from "../shared/deck-magnet.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";

test("OM-151: one-capture mark enters FSRS queue with same id and suspends when deleted (no copy)", () => {
  const noteId = "n1";
  const noteIdOf = doc => doc === "note.md" ? noteId : null;
  let clock = 1;
  const rev = () => clock++;

  const captureMark = {
    id: "cap-1",
    type: "mark",
    document: "note.md",
    sheet: "highlights",
    colour: "amber",
    start: 0,
    end: 10,
    deleted: false,
    front: "Which drug reverses rocuronium?",
    anchor: { block: "Sugammadex reverses rocuronium.", headings: ["Reversal"], line: 3, quote: "Sugammadex", hash: "abc" },
    at: "2026-12-01T10:00:00.000Z",
  };
  const plainMark = {
    id: "plain-1",
    type: "mark",
    document: "note.md",
    sheet: "highlights",
    colour: "blue",
    start: 0,
    end: 5,
    deleted: false,
    anchor: { block: "Other text.", headings: [], line: 5, quote: "Other", hash: "def" },
    at: "2026-12-01T10:01:00.000Z",
  };

  const empty = parseStudyText("");
  const first = deckQueueRecords([captureMark, plainMark], empty, noteIdOf, rev);
  assert.equal(first.records.length, 1, "only capture mark enters FSRS queue");
  assert.equal(first.records[0].op, "card");
  assert.equal(first.records[0].magnet, deckMagnet("cap-1"));
  assert.equal(first.records[0].front, "Which drug reverses rocuronium?");
  assert.equal(first.records[0].back, "Sugammadex");

  // Re-running with same state is idempotent (zero duplicate records).
  const seeded = parseStudyText(first.records.map(r => JSON.stringify(r)).join("\n"));
  const second = deckQueueRecords([captureMark, plainMark], seeded, noteIdOf, rev);
  assert.equal(second.records.length, 0);

  // Deleting the capture mark suspends its FSRS twin automatically.
  const deleted = { ...captureMark, deleted: true };
  const third = deckQueueRecords([deleted, plainMark], seeded, noteIdOf, rev);
  assert.equal(third.records.length, 1);
  assert.equal(third.records[0].op, "card-suspension");
  assert.equal(third.records[0].suspended, true);
});
