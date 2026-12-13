import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

process.env.OMARKIE_LANGUAGE = "en";
const { cardDrafts } = await import("../src/plugins/ports/srs-cards.ts");
const fronts = text => cardDrafts(text).map(card => card.front);

test("numbered clozes make one card per number that is used", () => {
  assert.deepEqual(fronts("Capital ==1;;Paris== of ==2;;France==."), ["Capital […] of France.", "Capital Paris of […]."]);
  assert.deepEqual(fronts("Capital ==2;;Paris== of ==1;;France==."), ["Capital Paris of […].", "Capital […] of France."]);
  // Deletions that share a number are hidden together.
  assert.deepEqual(fronts("==1;;Paris== and ==1;;Lyon== are in ==2;;France==."), ["[…] and […] are in France.", "Paris and Lyon are in […]."]);
});

test("a gap in cloze numbers adds no card", () => {
  assert.deepEqual(fronts("Capital ==7;;Paris== of ==1;;France==."), ["Capital Paris of […].", "Capital […] of France."]);
});

// The work must not grow with the number itself: a note that numbers a cloze with a long digit run used to keep the
// renderer busy for ever. A child process bounds the run without a deadline inside this one.
test("a cloze numbered with a very long digit run still finishes", () => {
  // A URL, not a path: on Windows import() reads a bare D:\ path as a "d:" URL scheme.
  const module = new URL("../src/plugins/ports/srs-cards.ts", import.meta.url).href;
  const script = `
    process.env.OMARKIE_LANGUAGE = "en";
    const { cardDrafts } = await import(${JSON.stringify(module)});
    const cards = cardDrafts("Capital ==" + "9".repeat(400) + ";;Paris== of ==1;;France==.");
    process.stdout.write(JSON.stringify(cards.map(card => card.front)));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 120_000 });
  assert.equal(run.signal, null, "building the cards did not finish");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), ["Capital Paris of […].", "Capital […] of France."]);
});
