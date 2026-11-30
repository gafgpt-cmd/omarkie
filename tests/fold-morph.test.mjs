import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { commonPairs, morphPlan, nearestStop, scrubSegment, WORD_MORPH_LIMIT } from "../shared/fold-morph.mjs";
import { foldDocumentLadder } from "../shared/fold-units.mjs";

const split = text => text.split(/\s+/).filter(Boolean);

test("a sentence-prefix stop keeps the author's leading words and adds only the more marker", () => {
  const full = split("Assess perfusion within the first hour. Cold and wet means low output.");
  const { kept, added } = morphPlan(full, split("Assess perfusion within the first hour. …"));
  assert.deepEqual([...kept], [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(added, [{ after: 5, token: "…" }]);
});

test("an empty stop drops every word and a marker at the start anchors before the first word", () => {
  assert.deepEqual([...morphPlan(split("a b c"), []).kept], [0, 0, 0]);
  assert.deepEqual(morphPlan(split("a b"), split("⋯ a")).added, [{ after: -1, token: "⋯" }]);
});

test("common pairs are a longest common subsequence in order", () => {
  const pairs = commonPairs(split("x a b y c d"), split("a c z d"));
  assert.deepEqual(pairs, [[1, 0], [4, 1], [5, 3]]);
});

test("large token lists fall back to an in-order greedy match", () => {
  const source = Array.from({ length: 6000 }, (_, i) => `w${i % 700}`);
  const target = source.filter((_, i) => i % 3 === 0).concat("…");
  const { kept, added } = morphPlan(source.concat("tail"), target);
  assert.equal(kept.reduce((sum, value) => sum + value, 0), 2000);
  assert.deepEqual(added.map(item => item.token), ["…"]);
});

test("slider positions map to a segment, a nearest stop and clamped steps", () => {
  assert.deepEqual(scrubSegment(2.25, 5), { from: 2, to: 3, fraction: 0.25 });
  assert.deepEqual(scrubSegment(4, 5), { from: 3, to: 4, fraction: 1 });
  assert.deepEqual(scrubSegment(-1, 5), { from: 0, to: 1, fraction: 0 });
  assert.equal(nearestStop(1.6, 5), 2);
  assert.equal(nearestStop(Number.NaN, 5), 0);
  assert.equal(WORD_MORPH_LIMIT, 300);
});

test("every author word in each fixture-12 stop maps onto its Full words", async () => {
  const markdown = await readFile(new URL("fixtures/fold/12-physiology-chapter-10k/input.md", import.meta.url), "utf8");
  const ladder = foldDocumentLadder(markdown);
  for (const { stops } of ladder.byUnit) {
    const full = split(stops.full);
    for (const level of ["brief", "key", "takeaway", "topic"]) {
      const { added } = morphPlan(full, split(stops[level]));
      assert.ok(added.every(item => /^(?:…|`?⋯|\d+|lines?|of|code`?|\|.*)$/.test(item.token)), `${level}: ${added.map(item => item.token).join(" ")}`);
    }
  }
});

const { register } = await import("node:module");
// morph.ts uses parameter properties, which strip-only mode rejects: transpile it with the build's own transformer.
register(`data:text/javascript,${encodeURIComponent(`
import { readFile } from "node:fs/promises";
import { transform } from ${JSON.stringify(import.meta.resolve("rolldown/utils"))};
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error; return next(specifier + ".ts", context); }
}
export async function load(url, context, next) {
  if (!url.endsWith("/fold/morph.ts")) return next(url, context);
  const { code: source, errors } = await transform(url, await readFile(new URL(url), "utf8"), { lang: "ts" });
  if (errors.length) throw new Error(errors.map(error => error.message).join("; "));
  return { format: "module", shortCircuit: true, source };
}`)}`);
const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "Element", "HTMLElement", "DOMParser", "getComputedStyle", "localStorage"]) globalThis[key] = dom.window[key];
dom.window.Element.prototype.animate = () => ({});
globalThis.IntersectionObserver = globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.matchMedia = () => ({ matches: false });
globalThis.CSS = { highlights: undefined };
const { FoldEngine, sameLadder } = await import("../src/components/fold/morph.ts");
const { FoldRails } = await import("../src/components/fold/rails.ts");
const { quoteOccurrence } = await import("../src/components/fold/fold-marks.ts");
const { extractUnits } = await import("../shared/fold-units.mjs");
const ladderOf = content => foldDocumentLadder(content, { pins: [], units: extractUnits(content) });
const engineOf = ladder => {
  const scroller = document.createElement("div"), container = document.createElement("article");
  scroller.append(container); document.body.append(scroller);
  return { engine: new FoldEngine(scroller, container, ladder, "doc"), container };
};

test("a content change that only shifts lines rebuilds the ladder", () => {
  const body = "# Dosing\n\nGive 5 mg once daily with food.\n\nNever exceed 20 mg per day in renal failure.\n\nMonitor potassium weekly.\n";
  const before = ladderOf(`---\ntags: [renal]\n---\n${body}`);
  assert.equal(sameLadder(before, ladderOf(`---\ntags: [renal]\n---\n${body}`)), true);
  assert.equal(sameLadder(before, ladderOf(`---\ntags: [renal]\nupdated: 2026-11-28\n---\n${body}`)), false);
});

test("opening a stop while Corte is on keeps every word on the Full side", () => {
  const content = "# Renal dosing\n\nGive the drug once daily with food, and in elderly patients with reduced renal function the starting dose should be halved before titrating upward over two weeks. Monitor potassium weekly during the first month because hyperkalaemia is the commonest early harm. Patients should also avoid NSAIDs.\n\nNever exceed 20 mg per day in renal failure.\n";
  const { engine } = engineOf(ladderOf(content));
  const words = engine.units[1], count = name => words.tokens.filter(token => token.classList.contains(name) && !token.classList.contains("fold-added")).length;
  engine.jump(4);
  assert.ok(count("fold-off") > 0);
  engine.setCut(true);
  engine.jump(2);
  assert.equal(engine.cutting, true);
  assert.equal(engine.stop, 2);
  assert.equal(count("fold-off"), 0);
  assert.ok(count("fold-cut") > 0);
});

test("a highlight on a repeated phrase binds the occurrence the reader marked", () => {
  const para = "Start with 5 mg once daily with food and review the response after two weeks of steady treatment in clinic. In renal failure the dose must stay low, so give 5 mg only on alternate days and check potassium often.";
  const ladder = ladderOf(`# Dosing\n\n${para}\n`);
  const { engine, container } = engineOf(ladder);
  const rails = new FoldRails(engine, container, ladder, () => {});
  engine.riders = rails;
  const second = para.indexOf("5 mg", para.indexOf("5 mg") + 1);
  assert.equal(quoteOccurrence(para, "5 mg", para.indexOf("5 mg")), 0);
  assert.equal(quoteOccurrence(para, "5 mg", second), 1);
  rails.setMarks([{ id: "h1", kind: "highlight", line: 3, colour: "amber", quote: "5 mg", occurrence: quoteOccurrence(para, "5 mg", second) }]);
  engine.jump(2);
  rails.paint();
  const unit = engine.units[1], run = rails.runs.get("h1");
  assert.equal(unit.tokens[run[0] - 1].textContent, "give");
  assert.ok(unit.tokens[run[0]].classList.contains("fold-off"));
  assert.equal(unit.tokens.some(token => token.dataset.mark), false);
  assert.equal(rails.visible(rails.marks[0], 1, 2), false);
  assert.deepEqual([...(rails.projection.out.get(1) ?? [])].map(mark => mark.id), ["h1"]);
});
