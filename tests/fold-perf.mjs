import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FoldService } from "../electron/fold-service.mjs";
import { firstSentence, words } from "../shared/fold-text.mjs";
import { foldDocumentLadder } from "../shared/fold-units.mjs";

const fixture = name => readFile(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const chapter = await fixture("12-physiology-chapter-10k");
const ward = await fixture("01-adhf-ward-guide");
const blocks = chapter.split("\n\n");
function prefix(size, measure) {
  let markdown = "", end = 0;
  while (measure(markdown) < size) markdown += blocks[end++ % blocks.length] + "\n\n";
  return markdown;
}

async function budget(t, limit, run, check, synchronous = false) {
  for (let i = 0; i < 5; i++) await run();
  const wall = [], measured = [];
  for (let i = 0; i < 7; i++) {
    const before = performance.now();
    const cpu = synchronous ? process.threadCpuUsage() : null;
    const result = synchronous ? run() : await run();
    const elapsed = performance.now() - before;
    wall.push(elapsed);
    if (cpu) {
      // The local ladder runs on one thread; don't debit time that CI scheduled elsewhere.
      const { user, system } = process.threadCpuUsage(cpu);
      measured.push((user + system) / 1_000);
    } else measured.push(elapsed);
    check(result);
  }
  const median = samples => samples.sort((a, b) => a - b)[3];
  const actual = median(measured), unit = synchronous ? "thread CPU" : "wall";
  const report = `${actual.toFixed(1)} ms median ${unit} (budget ${limit} ms)`;
  t.diagnostic(synchronous ? `${report}; ${median(wall).toFixed(1)} ms median wall` : report);
  assert.ok(actual <= limit, report);
}

const checkStops = ladder => {
  assert.ok(ladder.units.length > 0);
  assert.equal(ladder.byUnit.length, ladder.units.length);
  for (const stop of ["full", "brief", "key", "takeaway", "topic"]) assert.ok(ladder.stops[stop].shown > 0, stop);
};

for (const [name, limit, markdown] of [
  ["1,000 words", 75, prefix(1000, words)],
  ["100 KB", 250, prefix(100_000, Buffer.byteLength)],
]) {
  test(`all local stops in ${name}`, t => budget(t, limit, () => foldDocumentLadder(markdown), checkStops, true));
}

test("open persisted Fold JSON without calling a model", async t => {
  const storeDir = await mkdtemp(join(tmpdir(), "omarkie-fold-perf-"));
  t.after(() => rm(storeDir, { recursive: true, force: true }));
  const errors = [];
  let calls = 0;
  const writer = new FoldService({ storeDir, runner: {
    versions: () => ({ promptVersion: 1, schemaVersion: 1 }),
    run: ({ chunk }) => {
      calls++;
      const lineOf = unit => {
        const quote = firstSentence(unit.text).head.trim(), start = unit.text.indexOf(quote);
        return { by: "model", text: quote, evidence: [{ elementId: unit.elementId, quote, start, end: start + quote.length, sentence: 0 }] };
      };
      const entryOf = (unit, heading) => {
        const line = lineOf(unit);
        return { elementId: unit.elementId, ...(heading ? {} : { role: "context", key: line }), takeaway: line, topic: line };
      };
      return {
        written: chunk.units.filter(unit => !unit.raw && unit.kind !== "heading" && unit.text.trim()).map(unit => entryOf(unit, false)),
        sections: chunk.units.filter(unit => unit.kind === "heading").map(unit => entryOf(unit, true)),
      };
    },
  } });
  writer.on("progress", event => { if (event.error) errors.push(event.error.message); });
  const note = { noteId: "foldperfnote", title: "Ward", markdown: ward };
  const result = await writer.run({ ...note, route: "payload", model: "fixture", outLang: "en" }).done;
  assert.equal(result.errors, 0, errors.join("\n"));
  const saved = await writer.get(note);
  assert.ok(saved.fold.written.length > 0);
  assert.ok(calls > 0);
  const reader = new FoldService({ storeDir, runner: {
    versions: () => ({ promptVersion: 1, schemaVersion: 1 }),
    run: () => assert.fail("opening the cache called the model"),
  } });
  await budget(t, 30, () => reader.get(note), opened => {
    assert.deepEqual(opened, saved);
    assert.ok(opened.chunks.every(chunk => chunk.state === "written"));
  });
});
