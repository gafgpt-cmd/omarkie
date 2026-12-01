import test from "node:test";
import assert from "node:assert/strict";
import { between, collapse, hiddenRuns, hiddenUnits, hitUnits, openNeighbours, openSqueeze, searchHits, seamSummary, setMode, unfold } from "../src/components/fold/squeeze.ts";

const sorted = set => [...set].sort((a, b) => a - b);

test("a range collapse folds only what lies between the two picked passages, either order", () => {
  assert.deepEqual(between(2, 6), [3, 5]);
  assert.deepEqual(between(6, 2), [3, 5]);
  assert.equal(between(3, 4), null);
  assert.equal(between(3, 3), null);
  const folded = collapse(openSqueeze, 6, 2);
  assert.deepEqual(sorted(hiddenUnits(10, folded, null)), [3, 4, 5]);
  assert.equal(collapse(openSqueeze, 3, 4), openSqueeze);
});

test("each hidden run is one seam; a seam unfolds its whole run", () => {
  const folded = collapse(collapse(openSqueeze, 0, 3), 5, 8);
  const hidden = hiddenUnits(10, folded, null);
  assert.deepEqual(hiddenRuns(hidden, 10), [[1, 2], [6, 7]]);
  const opened = unfold(folded, [6, 7]);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, opened, null), 10), [[1, 2]]);
  // Two collapses that touch make one run; its seam opens both.
  const joined = collapse(collapse(openSqueeze, 0, 3), 2, 6);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, joined, null), 10), [[1, 5]]);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, unfold(joined, [1, 5]), null), 10), []);
});

test("Marks and Hits keep only their passages; nothing to keep hides nothing", () => {
  const marks = setMode(openSqueeze, "marks"), keep = new Set([2, 7]);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, marks, keep), 10), [[0, 1], [3, 6], [8, 9]]);
  assert.deepEqual(sorted(hiddenUnits(10, marks, null)), []);
  // Back to all passages: only range collapses stay.
  const back = setMode(collapse(marks, 0, 3), "all");
  assert.deepEqual(sorted(hiddenUnits(10, back, keep)), [1, 2]);
});

test("pinching apart one hit brings back only its neighbours", () => {
  const hits = setMode(openSqueeze, "hits"), keep = new Set([4]);
  const hidden = hiddenUnits(10, hits, keep);
  const spread = openNeighbours(hits, 4, hidden);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, spread, keep), 10), [[0, 2], [6, 9]]);
  // Nothing hidden beside it: unchanged.
  const all = hiddenUnits(10, spread, keep);
  assert.equal(openNeighbours(spread, 4, all), spread);
  // A seam in a mode opens its run and the passages stay shown.
  const opened = unfold(spread, [6, 9]);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, opened, keep), 10), [[0, 2]]);
});

test("opening neighbours or a seam trims collapsed ranges across mode switches", () => {
  const folded = collapse(openSqueeze, 1, 5);
  const spread = openNeighbours(folded, 1, hiddenUnits(10, folded, null));
  assert.equal(spread.opened.size, 0);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, spread, null), 10), [[3, 4]]);
  const roundTrip = setMode(setMode(spread, "marks"), "all");
  assert.deepEqual(hiddenRuns(hiddenUnits(10, roundTrip, null), 10), [[3, 4]]);
  const stale = { ...folded, opened: new Set([2]) };
  const unfolded = unfold(stale, [2, 4]);
  assert.equal(unfolded.opened.size, 0);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, unfolded, null), 10), []);
  const split = unfold(setMode(collapse(openSqueeze, 0, 6), "hits"), [1, 2]);
  assert.deepEqual(hiddenRuns(hiddenUnits(10, setMode(split, "all"), null), 10), [[3, 5]]);
});

test("hits ignore case and accents and map back to the source text", () => {
  const text = "Bloqueo ANESTÉSICO del plexo; anestesico local.";
  assert.deepEqual(searchHits(text, "anestesico").map(([from, to]) => text.slice(from, to)), ["ANESTÉSICO", "anestesico"]);
  assert.deepEqual(searchHits(text, "  "), []);
  assert.deepEqual(sorted(hitUnits(["Plexo braquial", "Dosis", "plexo cervical"], "PLEXO")), [0, 2]);
  assert.equal(hitUnits(["a"], " "), null);
});

test("a seam tells its Takeaway lines, else its Key lines, cut short", () => {
  const texts = [{ takeaway: "", key: "Key one." }, { takeaway: "Watch the dose.", key: "Key two." }, { takeaway: "", key: "Key three." }];
  const text = (at, level) => texts[at][level];
  assert.deepEqual(seamSummary([0, 2], text), { level: "takeaway", text: "Watch the dose." });
  assert.deepEqual(seamSummary([2, 2], text), { level: "key", text: "Key three." });
  assert.deepEqual(seamSummary([0, 0], () => ""), { level: "key", text: "" });
  const long = seamSummary([0, 99], () => "word ".repeat(40));
  assert.ok(long.text.length <= 240 && long.text.endsWith("…"));
});
