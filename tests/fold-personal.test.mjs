import test from "node:test";
import assert from "node:assert/strict";
import { planChunks } from "../shared/fold-cache.mjs";
import {
  addRead, dudas, gradeMiss, missKey, readKeys, readMisses, textSentences, unitKeys, unreadSections, viewKeys, weakElements, weakSpots, weakUnits,
} from "../shared/fold-personal.mjs";
import { foldTopic, OPENING } from "../shared/fold-topic.mjs";
import { extractUnits, foldDocumentLadder } from "../shared/fold-units.mjs";

const NOTE = `# Sepsis

Opening line before sections. Read it first.

## Fluids

Give 30 mL/kg crystalloid in the first 3 h. Reassess after every bolus. Never give fluids if the lungs are wet.

## Pressors

Start norepinephrine at 0.05 mcg/kg/min. Target a MAP of 65 mmHg.

## Fluids

Second fluids section repeats the heading.
`;
const units = extractUnits(NOTE);
const at = kind => line => units.findIndex(unit => unit.kind === kind && unit.line === line);
const FLUIDS = at("paragraph")(7), PRESSORS = at("paragraph")(11);
const SETTINGS = Object.freeze({ schemaVersion: 1, promptVersion: 1, slot: "ladder", route: "agent", agent: "opencode", model: "m", outLang: "es" });
// Editor heading list: what readingContext().headings gives for the note.
const HEADINGS = [{ line: 1, text: "Sepsis" }, { line: 5, text: "Fluids" }, { line: 9, text: "Pressors" }, { line: 13, text: "Fluids" }];

const recall = (fields) => ({ magnet: "", source: "", lapses: 0, again: 0, last: null, at: null, ...fields });
const CARDS = [
  recall({ id: "c-dose", front: "Initial crystalloid dose?", back: "30 mL/kg", element: units[FLUIDS].elementId, lapses: 1, again: 2, last: "good" }),
  recall({ id: "c-map", magnet: "m-map", front: "MAP target?", back: "65 mmHg", source: "label", again: 3, last: "again" }),
  recall({ id: "c-easy", front: "Start which pressor?", back: "norepinephrine", element: units[PRESSORS].elementId, last: "good" }),
];
const MARKS = [{ id: "m-map", kind: "magnet", line: 11, type: "label", text: "MAP" }];
const MISSES = [
  { id: missKey("Wet lungs?", "Never give fluids"), cue: "Wet lungs?", answer: "Never give fluids", count: 1,
    evidence: [{ elementId: units[FLUIDS].elementId, quote: "Never give fluids if the lungs are wet." }] },
  { id: missKey("Old cue", "gone"), cue: "Old cue", answer: "gone", count: 4, evidence: [{ elementId: units[FLUIDS].elementId, quote: "Text no longer in the note." }] },
];

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze); }
  return value;
}

test("weak spots: forgotten cards and missed cells, heaviest first, each quoting the author's own sentence", () => {
  const spots = weakSpots({ units, cards: CARDS, misses: MISSES, marks: MARKS });
  assert.deepEqual(spots.map(spot => [spot.id, spot.weight, spot.unit]), [
    ["miss:" + MISSES[1].id, 4, -1],
    ["card:c-map", 3, PRESSORS],
    ["card:c-dose", 2, FLUIDS],
    ["miss:" + MISSES[0].id, 1, FLUIDS],
  ]);
  const byId = Object.fromEntries(spots.map(spot => [spot.id, spot]));
  assert.deepEqual(byId["card:c-dose"].evidence, [{ elementId: units[FLUIDS].elementId, quote: "Give 30 mL/kg crystalloid in the first 3 h." }]);
  assert.deepEqual(byId["card:c-map"].evidence, [{ elementId: units[PRESSORS].elementId, quote: "Target a MAP of 65 mmHg." }]);
  assert.deepEqual(byId["miss:" + MISSES[1].id].evidence, [], "a quote the note no longer holds grounds nothing");
  for (const spot of spots) for (const entry of spot.evidence) assert.ok(units[spot.unit].text.includes(entry.quote), "evidence is a verbatim slice");
  assert.ok(!spots.some(spot => spot.id === "card:c-easy"), "a card never forgotten is not weak");
  assert.deepEqual([...weakUnits(spots)], [[PRESSORS, 3], [FLUIDS, 3]]);
  assert.deepEqual(weakElements(spots), new Map([
    [units[PRESSORS].elementId, ["Target a MAP of 65 mmHg."]],
    [units[FLUIDS].elementId, ["Give 30 mL/kg crystalloid in the first 3 h.", "Never give fluids if the lungs are wet."]],
  ]));
});

test("weighting is deterministic: input order never changes the ranking", () => {
  const forward = weakSpots({ units, cards: CARDS, misses: MISSES, marks: MARKS });
  const backward = weakSpots({ units, cards: [...CARDS].reverse(), misses: [...MISSES].reverse(), marks: MARKS });
  assert.deepEqual(backward, forward);
  const tied = weakSpots({ units, cards: [recall({ id: "b", front: "B?", back: "65 mmHg", magnet: "m-map", last: "again" }), recall({ id: "a", front: "A?", back: "30 mL/kg", element: units[FLUIDS].elementId, last: "again" })], marks: MARKS });
  assert.deepEqual(tied.map(spot => spot.id), ["card:a", "card:b"], "equal weight falls back to document order");
});

test("⚡ never hides ★: signals leave the units, pins, ladder and chunk keys untouched", () => {
  const pins = [{ line: 7, quote: "Never give fluids if the lungs are wet." }];
  const before = { ladder: JSON.stringify(foldDocumentLadder(NOTE, { pins })), keys: planChunks(units, SETTINGS, pins).map(chunk => chunk.key) };
  const frozen = deepFreeze(structuredClone(units));
  const spots = weakSpots({ units: frozen, cards: deepFreeze(structuredClone(CARDS)), misses: deepFreeze(structuredClone(MISSES)), marks: deepFreeze(structuredClone(MARKS)) });
  dudas({ units: frozen, doubts: deepFreeze([{ id: "d", line: 7, quote: "bolus" }]), marks: deepFreeze(structuredClone(MARKS)) });
  assert.ok(spots.length > 0);
  assert.deepEqual(frozen, units);
  assert.equal(JSON.stringify(foldDocumentLadder(NOTE, { pins })), before.ladder, "the ★ pin keeps its line at every stop");
  assert.deepEqual(planChunks(units, SETTINGS, pins).map(chunk => chunk.key), before.keys);
});

test("dudas: each doubt keeps the exact sentence it sits on, in document order", () => {
  const list = dudas({ units,
    doubts: [{ id: "d-gone", line: null, text: "orphan" }, { id: "d-bolus", line: 7, quote: "reassess after every bolus", text: "How often?" }],
    marks: [...MARKS, { id: "q-1", kind: "magnet", line: 11, type: "question", text: "" }] });
  assert.deepEqual(list.map(entry => [entry.id, entry.kind, entry.line, entry.text]), [
    ["d-bolus", "doubt", 7, "How often?"], ["q-1", "sticker", 11, ""], ["d-gone", "doubt", null, "orphan"],
  ]);
  assert.deepEqual(list[0].evidence, [{ elementId: units[FLUIDS].elementId, quote: "Reassess after every bolus." }]);
  assert.deepEqual(list[1].evidence, [{ elementId: units[PRESSORS].elementId, quote: units[PRESSORS].text }], "no quote keeps the whole unit");
  assert.deepEqual(list[2].evidence, []);
});

test("read keys: the editor's view and the fold's units agree, repeated headings stay apart", () => {
  const keys = unitKeys(units);
  assert.deepEqual([...new Set(keys)], ["sepsis#0", "fluids#0", "pressors#0", "fluids#1"]);
  assert.deepEqual(viewKeys(HEADINGS, 9, 12), ["pressors#0"]);
  assert.deepEqual(viewKeys(HEADINGS, 1, 7), ["sepsis#0", "fluids#0"]);
  assert.deepEqual(viewKeys([], 1, 50), [OPENING]);
  const topic = foldTopic(foldDocumentLadder(NOTE));
  const id = line => units[at("heading")(line)].elementId;
  assert.deepEqual([...unreadSections(topic, units, new Set(viewKeys(HEADINGS, 9, 12)))].sort(), [OPENING, id(5), id(13)].sort());
  assert.deepEqual([...unreadSections(topic, units, new Set(viewKeys(HEADINGS, 1, 12)))], [id(13)], "the second Fluids section is its own");
});

test("read store: only new keys write, garbage reads as nothing", () => {
  const read = readKeys(addRead(new Set(), ["fluids#0", "fluids#0"]));
  assert.deepEqual([...read], ["fluids#0"]);
  assert.equal(addRead(read, ["fluids#0"]), null);
  assert.deepEqual([...readKeys("{oops")], []);
  assert.deepEqual([...readKeys(JSON.stringify(["a", 3, null]))], ["a"]);
});

test("exam misses: Again counts, Hard keeps, Good or Easy clears; the same cue and answer is one miss", () => {
  const item = { cue: "MAP target?", answer: "65 mmHg", evidence: [{ elementId: "p", quote: "Target a MAP of 65 mmHg.", extra: true }] };
  const once = gradeMiss([], item, "again");
  const twice = gradeMiss(once, { ...item, cue: "map TARGET" }, "again");
  assert.equal(twice.length, 1);
  assert.equal(twice[0].count, 2);
  assert.deepEqual(twice[0].evidence, [{ elementId: "p", quote: "Target a MAP of 65 mmHg." }]);
  assert.equal(gradeMiss(twice, item, "hard"), null);
  assert.deepEqual(gradeMiss(twice, item, "easy"), []);
  assert.equal(gradeMiss([], item, "good"), null);
  assert.deepEqual(readMisses(JSON.stringify([...twice, { id: "x", cue: "c", answer: "a", count: 0, evidence: [] }, null])), twice);
  assert.deepEqual(readMisses("not json"), []);
});

test("text sentences are verbatim slices; decimals stay whole", () => {
  assert.deepEqual(textSentences("Give 5.5 mg now. Then wait!  好。再见"), ["Give 5.5 mg now.", "Then wait!", "好。", "再见"]);
  assert.deepEqual(textSentences(""), []);
});
