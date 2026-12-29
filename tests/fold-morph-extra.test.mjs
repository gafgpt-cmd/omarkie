import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// morph.ts uses parameter properties, which strip-only mode rejects: transpile it with the build's own transformer.
register(`data:text/javascript,${encodeURIComponent(`
import { readFile } from "node:fs/promises";
import { transform } from ${JSON.stringify(import.meta.resolve("rolldown/utils"))};
import { capture } from ${JSON.stringify(import.meta.resolve("./coverage-capture.mjs"))};
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error; return next(specifier + ".ts", context); }
}
export async function load(url, context, next) {
  if (!url.endsWith("/fold/morph.ts")) return next(url, context);
  const { code, map, errors } = await transform(url, await readFile(new URL(url), "utf8"), { lang: "ts", sourcemap: true });
  if (errors.length) throw new Error(errors.map(error => error.message).join("; "));
  return { format: "module", shortCircuit: true, source: capture(url, code, map) };
}`)}`);
const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "Element", "HTMLElement", "HTMLImageElement", "DOMParser", "getComputedStyle", "localStorage"]) globalThis[key] = dom.window[key];
globalThis.CSS = { highlights: undefined };

// Frames run only when a test flushes them, so every deferred step is observed in order.
let frames = [];
globalThis.requestAnimationFrame = run => frames.push(run);
globalThis.cancelAnimationFrame = id => { frames[id - 1] = null; };
const flush = (rounds = 1) => {
  for (let round = 0; round < rounds; round++) {
    const due = frames; frames = [];
    for (const run of due) run?.(performance.now());
  }
};
let reduced = false;
globalThis.matchMedia = () => ({ matches: reduced });
let animations = [];
dom.window.Element.prototype.animate = function animate(keyframes) { animations.push({ element: this, keyframes }); return {}; };
const intersections = [], resizes = [];
globalThis.IntersectionObserver = class { constructor(run) { this.run = run; intersections.push(this); } observe() {} disconnect() { this.off = true; } };
globalThis.ResizeObserver = class { constructor(run) { this.run = run; resizes.push(this); } observe() {} disconnect() { this.off = true; } };

// A fake layout: a 400x300 viewport; units stack; words flow ten per 20 px row, 40 px apart; raw units are 40 px.
const layout = { scroller: null, container: null, shiftX: 0 };
// `stop` bounds the ancestor walk: a caller that already knows `stop` and everything above it is shown passes it.
const hiddenEl = (element, stop = null) => { for (let at = element; at && at !== stop; at = at.parentElement) if (at.hidden || at.classList?.contains("fold-off")) return true; return false; };
// Each unit's shown words and height are measured once per DOM state: any element, class or hidden change drops them all.
const shapes = new Map(), changes = new dom.window.MutationObserver(() => shapes.clear());
changes.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
function shapeOf(root) {
  if (changes.takeRecords().length) shapes.clear();
  let shape = shapes.get(root);
  if (!shape) {
    const tokens = hiddenEl(root) ? [] : [...root.querySelectorAll(".fold-w")].filter(token => !hiddenEl(token, root));
    shape = { tokens, height: hiddenEl(root) ? 0 : root.querySelector(".fold-variant") ? 40 : Math.ceil(tokens.length / 10) * 20 };
    shapes.set(root, shape);
  }
  return shape;
}
const visibleTokens = root => shapeOf(root).tokens;
const unitHeight = root => shapeOf(root).height;
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
function unitTop(root) {
  let top = -layout.scroller.scrollTop;
  for (const child of layout.container.children) { if (child === root) return top; top += unitHeight(child); }
  return top;
}
function rectOf(element) {
  if (element === layout.scroller) return box(0, 0, 400, 300);
  if (element === layout.container) return box(0, -layout.scroller.scrollTop, 400, [...layout.container.children].reduce((sum, child) => sum + unitHeight(child), 0));
  const root = element.closest?.(".fold-unit");
  if (!root || hiddenEl(element)) return box(0, 0, 0, 0);
  const top = unitTop(root);
  if (element === root || !element.classList.contains("fold-w")) return box(0, top, 400, unitHeight(root));
  const at = visibleTokens(root).indexOf(element);
  return box(layout.shiftX + at % 10 * 40, top + Math.floor(at / 10) * 20, 30, 20);
}
dom.window.Element.prototype.getBoundingClientRect = function getBoundingClientRect() { return rectOf(this); };
dom.window.Element.prototype.getClientRects = function getClientRects() { return hiddenEl(this) ? [] : [rectOf(this)]; };

const { FoldEngine, buildUnits, buildInSlices, applyStop, scan } = await import("../src/components/fold/morph.ts");
const STOPS = ["full", "brief", "key", "takeaway", "topic"];
const stopsOf = list => Object.fromEntries(STOPS.map((stop, at) => [stop, list[Math.min(at, list.length - 1)]]));
const entry = (line, list, unit = {}) => ({ unit: { elementId: `u${line}`, line, endLine: line, kind: "paragraph", ...unit }, pinned: [], stops: stopsOf(list) });
const words = n => Array.from({ length: 12 }, (_, at) => `p${n}w${at}`).join(" ");
// A title, then thirty 12-word paragraphs: Brief keeps words 0, 1 and 10, Key and Takeaway keep word 0, Topic drops them.
const paragraph = n => entry(2 * n + 1, [words(n), `p${n}w0 p${n}w1 p${n}w10 …`, `p${n}w0 …`, `p${n}w0 …`, ""]);
const page = (count = 30) => ({ byUnit: [entry(1, ["# Title"], { kind: "heading" }), ...Array.from({ length: count }, (_, at) => paragraph(at + 1))] });

function engineOf(ladder) {
  frames = []; animations = []; layout.shiftX = 0;
  // One page in the document at a time: jsdom rescans the whole tree for named properties after every insertion.
  layout.scroller?.remove();
  const scroller = document.createElement("div"), container = document.createElement("article");
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => scrollTop, set: value => { scrollTop = value; }, configurable: true });
  Object.defineProperty(scroller, "clientHeight", { value: 300 });
  Object.defineProperty(scroller, "scrollHeight", { get: () => rectOf(container).height });
  scroller.append(container); document.body.append(scroller);
  Object.assign(layout, { scroller, container });
  const engine = new FoldEngine(scroller, container, ladder, "doc");
  return { engine, scroller, container, leaving: intersections.at(-2), observer: intersections.at(-1), settle: resizes.at(-1) };
}
// The observer reports every unit inside the one-screen band either side of the viewport.
const near = ({ engine, observer }, units = engine.units) => observer.run(units.map(unit => ({
  target: unit.root, isIntersecting: true, rootBounds: box(0, -300, 400, 900), boundingClientRect: unit.root.getBoundingClientRect(),
})));
const token = (unit, text) => unit.tokens.find(item => item.textContent === text);
const has = (element, name) => element.classList.contains(name);
const named = (unit, name) => unit.tokens.filter(item => has(item, name)).map(item => item.textContent);

test("a raw block keeps one variant per distinct text and shows only the stop's own", () => {
  const container = document.createElement("div");
  const [unit] = buildUnits(container, { byUnit: [entry(3, ["```\nA\n```", "```\nA\n```", "```\nB\n```", ""], { raw: "code", kind: "code" })] }, "doc", new Map());
  assert.equal(unit.kind, "raw");
  assert.equal(unit.root.querySelectorAll(".fold-variant").length, 3);
  assert.equal(unit.present, 0b00111);
  assert.deepEqual(unit.variants.map(variant => variant.hidden), [false, false, true, true, true]);
  applyStop(unit, 1);
  assert.equal(unit.variants[0].hidden, false);
  applyStop(unit, 2);
  assert.deepEqual([unit.variants[0].hidden, unit.variants[2].hidden], [true, false]);
  assert.match(unit.variants[2].textContent, /B/);
  applyStop(unit, 3);
  assert.equal(has(unit.root, "fold-off"), true);
  assert.equal(unit.variants[3].hidden, false);
});

test("an atom a stop adds is a clone of the stop's own element, placed after the word it follows", () => {
  const container = document.createElement("div");
  const [unit] = buildUnits(container, { byUnit: [entry(1, ["Use `x` now", "Use `y`"])] }, "doc", new Map());
  assert.deepEqual(unit.tokens.map(item => item.textContent), ["Use", "x", "now", "y"]);
  const added = unit.tokens[3];
  assert.equal(added.localName, "code");
  assert.ok(has(added, "fold-added") && has(added, "fold-off") && has(unit.tokens[1], "fold-atom"));
  assert.equal(unit.tokens[0].nextElementSibling, added);
  applyStop(unit, 1);
  assert.deepEqual(unit.tokens.map(item => has(item, "fold-off")), [false, true, true, false]);
});

test("a marker a stop puts before every word sits ahead of the first word", () => {
  const [unit] = buildUnits(document.createElement("div"), { byUnit: [entry(1, ["alpha beta", "⋯ beta"])] }, "doc", new Map());
  const marker = unit.tokens[2];
  assert.equal(marker.textContent, "⋯");
  assert.equal(marker.nextElementSibling, unit.tokens[0]);
});

test("a unit with no Full words carries a later stop's words and shows only at that stop", () => {
  const [unit] = buildUnits(document.createElement("div"), { byUnit: [entry(1, ["", "Note"])] }, "doc", new Map());
  assert.deepEqual(unit.tokens.map(item => item.textContent), ["Note"]);
  assert.equal(unit.present, 0b11110);
  applyStop(unit, 1);
  assert.equal(has(unit.root, "fold-off"), false);
  applyStop(unit, 0);
  assert.equal(has(unit.root, "fold-off"), true);
});

test("a list item whose words a stop drops hides as a whole block", () => {
  const [unit] = buildUnits(document.createElement("div"), { byUnit: [entry(1, ["- a b\n- c d", "- a b"], { kind: "list" })] }, "doc", new Map());
  const items = [...unit.root.querySelectorAll("li")];
  applyStop(unit, 1);
  assert.deepEqual(items.map(item => has(item, "fold-off")), [false, true]);
  applyStop(unit, 0);
  assert.deepEqual(items.map(item => has(item, "fold-off")), [false, false]);
});

test("a scan without wrapping keys images by source and formulas by TeX, at their word positions", () => {
  const root = document.createElement("div");
  root.innerHTML = "Dose <img src='a/b.png'> per <span class='mathjax-node' data-tex='x^2'>x2</span> kg";
  const { keys, nodes, atoms } = scan(root, false);
  assert.deepEqual(keys, ["Dose", "img:a/b.png", "per", "math:x^2", "kg"]);
  assert.deepEqual(nodes, []);
  assert.deepEqual([...atoms.keys()], [1, 3]);
  assert.equal(root.querySelector(".fold-w"), null);
});

test("a whole-page stop change holds the first unit starting on screen at the same viewport y", () => {
  const view = engineOf(page()), { engine, scroller } = view;
  scroller.scrollTop = 70;
  const anchor = engine.units[3], top = anchor.root.getBoundingClientRect().top;
  assert.equal(top, 30);
  engine.switchTo(1);
  assert.equal(engine.stop, 1);
  assert.equal(anchor.root.getBoundingClientRect().top, top);
  assert.equal(scroller.scrollTop, 30);
  assert.equal(has(token(anchor, "p3w2"), "fold-off"), true);
});

test("after a stop change the next frame glides each survivor from where it was and fades the new marker in", () => {
  const { engine, scroller } = engineOf(page());
  scroller.scrollTop = 70;
  engine.switchTo(1);
  assert.equal(animations.length, 0);
  flush();
  const unit = engine.units[3];
  const moved = animations.find(item => item.element === token(unit, "p3w10"));
  assert.deepEqual(moved.keyframes, [{ transform: "translate(-80px, 20px)" }, { transform: "none" }]);
  assert.equal(animations.some(item => item.element === token(unit, "p3w0")), false);
  const marker = unit.tokens.find(item => has(item, "fold-added") && !has(item, "fold-off"));
  assert.deepEqual(animations.find(item => item.element === marker).keyframes, [{ opacity: 0 }, { opacity: 1 }]);
});

test("switching to the stop already shown does nothing", () => {
  const { engine } = engineOf(page());
  engine.switchTo(0);
  flush();
  assert.equal(animations.length, 0);
  assert.equal(engine.units[1].tokens.some(item => has(item, "fold-off") && !has(item, "fold-added")), false);
});

test("one unit can hold its own stop while the page stays put, until a page change clears it", () => {
  const { engine } = engineOf(page());
  const one = engine.units[2], other = engine.units[3];
  engine.switchTo(2, one);
  assert.equal(engine.stopOf(one), 2);
  assert.equal(engine.stopOf(other), 0);
  assert.equal(named(one, "fold-off").length, 12);
  assert.equal(named(other, "fold-off").length, 2);
  engine.switchTo(2, one);
  assert.equal(engine.stopOf(one), 2);
  engine.switchTo(0);
  assert.equal(engine.stopOf(one), 0);
  assert.equal(named(one, "fold-off").length, 2);
});

test("a rider that appears at commit glides out of the point the riders report", () => {
  const { engine, scroller } = engineOf(page());
  scroller.scrollTop = 70;
  const unit = engine.units[3];
  let rider;
  engine.riders = { capture() {}, paint() {
    rider ??= Object.assign(document.createElement("span"), { className: "fold-rider" });
    unit.root.append(rider);
    return new Map([[rider, [100, 100]]]);
  } };
  engine.switchTo(1);
  flush();
  assert.deepEqual(animations.find(item => item.element === rider).keyframes,
    [{ transform: "translate(100px, 70px)", opacity: 0 }, { transform: "none", opacity: 1 }]);
});

test("with reduced motion a stop change only fades the page", () => {
  const { engine, container } = engineOf(page());
  reduced = true;
  try {
    engine.switchTo(1);
    flush();
  } finally { reduced = false; }
  assert.deepEqual(animations.map(item => item.element), [container]);
  assert.deepEqual(animations[0].keyframes, [{ opacity: 0.35 }, { opacity: 1 }]);
});

test("past 300 words near the viewport the words do not morph: whole units glide", () => {
  const long = Array.from({ length: 310 }, (_, at) => `w${at}`).join(" ");
  const { engine } = engineOf({ byUnit: [entry(1, ["# Title"], { kind: "heading" }), paragraph(1), entry(5, [long, "w0 w1 …"])] });
  assert.equal(engine.wordMorph, true);
  engine.switchTo(1);
  flush();
  assert.deepEqual(animations.map(item => item.element), [engine.units[2].root]);
  assert.deepEqual(animations[0].keyframes, [{ transform: "translate(0px, 20px)" }, { transform: "none" }]);
});

test("a scrub moves survivors part way to the next stop and fades the words that stop drops", () => {
  const { engine, scroller, container } = engineOf(page());
  scroller.scrollTop = 70;
  engine.scrub(0.5);
  assert.equal(engine.value, 0.5);
  assert.ok(Number.isFinite(Number(container.dataset.scrubMs)));
  flush(2);
  const unit = engine.units[3], moved = token(unit, "p3w10"), dropped = token(unit, "p3w2");
  assert.equal(moved.style.transform, "translate(40px, -10px)");
  assert.equal(dropped.style.opacity, "0.5");
  assert.equal(has(dropped, "fold-off"), false);
  engine.scrub(0.75);
  assert.equal(moved.style.transform, "translate(60px, -15px)");
  assert.equal(dropped.style.opacity, "0.25");
});

test("releasing a scrub settles on the nearest stop and clears the part-way styles", () => {
  const { engine, scroller } = engineOf(page());
  scroller.scrollTop = 70;
  engine.scrub(0.75);
  flush(2);
  const unit = engine.units[3], moved = token(unit, "p3w10"), dropped = token(unit, "p3w2");
  assert.equal(engine.release(), 1);
  assert.equal(engine.stop, 1);
  assert.equal(engine.value, 1);
  assert.equal(moved.style.transform, "");
  assert.equal(dropped.style.opacity, "");
  assert.equal(has(dropped, "fold-off"), true);
  assert.equal(unit.root.getBoundingClientRect().top, 30);
});

test("releasing before any scrub frame ran switches straight to the nearest stop", () => {
  const { engine } = engineOf(page());
  engine.scrub(1.6);
  assert.equal(engine.release(), 2);
  assert.equal(engine.stop, 2);
  flush(3);
  assert.equal(engine.stop, 2);
});

test("a scrub that starts away from the committed stop first commits the segment's lower stop", () => {
  const { engine } = engineOf(page());
  engine.jump(2);
  engine.scrub(0.3);
  assert.equal(engine.stop, 2);
  flush();
  assert.equal(engine.stop, 0);
  assert.equal(named(engine.units[1], "fold-off").length, 2);
});

test("with reduced motion a scrub jumps to the nearest stop instead of interpolating", () => {
  const { engine } = engineOf(page());
  reduced = true;
  try { engine.scrub(1.6); } finally { reduced = false; }
  assert.equal(engine.stop, 2);
  assert.equal(frames.filter(Boolean).length, 1);
});

test("the top line is the first shown unit crossing the viewport top; the line lookup skips hidden units", () => {
  const { engine, scroller } = engineOf(page());
  scroller.scrollTop = 70;
  assert.equal(engine.topLine(), 5);
  assert.equal(engine.unitAtLine(6), engine.units[2]);
  assert.equal(engine.unitAtLine(0), undefined);
  engine.jump(4);
  assert.equal(engine.unitAtLine(6), engine.units[0]);
  assert.equal(engine.topLine(), 1);
});

test("scrolling to a line puts its unit the given offset below the viewport top", () => {
  const { engine, scroller } = engineOf(page());
  const target = engine.scrollToLine(12, 10);
  assert.equal(target, engine.units[5]);
  assert.equal(target.root.getBoundingClientRect().top, 10);
  assert.equal(scroller.scrollTop, 170);
  // Everything above the target and every line the landing shows (to a quarter screen past the bottom) lays out; nothing farther.
  assert.ok(engine.units.slice(0, 15).every(unit => has(unit.root, "fold-near")));
  assert.ok(engine.units.slice(15).every(unit => !has(unit.root, "fold-near")));
  assert.equal(engine.scrollToLine(0), undefined);
});

test("reveal opens a stop with the named unit, or the next shown one, at the given viewport y", () => {
  const { engine, container } = engineOf({ byUnit: [...page(4).byUnit, entry(20, ["Kept everywhere"])] });
  const root = engine.reveal(1, "u5", 40);
  assert.equal(engine.stop, 1);
  assert.equal(root, engine.units[2].root);
  assert.equal(root.getBoundingClientRect().top, 40);
  assert.equal(animations.at(-1).element, container);
  assert.equal(engine.reveal(4, "u3", 0), engine.units[5].root);
  assert.equal(engine.reveal(1, "missing", 0), null);
});

test("a reflow applies its change at once and glides what it moved in the next frame", () => {
  const { engine } = engineOf(page());
  const first = token(engine.units[2], "p2w0");
  let changed = false;
  engine.reflow(() => { changed = true; engine.units[0].root.hidden = true; });
  assert.equal(changed, true);
  assert.equal(animations.length, 0);
  flush();
  assert.deepEqual(animations.find(item => item.element === first).keyframes, [{ transform: "translate(0px, 20px)" }, { transform: "none" }]);
});

test("a kept line stays under the eye when content above it resizes late, until the reader scrolls", () => {
  const { engine, scroller, settle } = engineOf(page());
  scroller.scrollTop = 70;
  const unit = engine.units[3];
  engine.keep(unit);
  engine.units[0].root.hidden = true;
  settle.run();
  assert.equal(unit.root.getBoundingClientRect().top, 30);
  assert.equal(scroller.scrollTop, 50);
  engine.keep(unit);
  scroller.dispatchEvent(new dom.window.Event("wheel"));
  engine.units[0].root.hidden = false;
  settle.run();
  assert.equal(scroller.scrollTop, 50);
});

// A clock a test moves by hand; every deadline in the engine reads it.
function clock(t) {
  const real = performance.now;
  let at = real.call(performance);
  performance.now = () => at;
  t.after(() => { performance.now = real; });
  return ms => { at += ms; };
}

test("a held line that a late height pushed off the screen goes back; one the reader scrolled away from is let go", () => {
  const { engine, scroller, observer } = engineOf(page());
  const unit = engine.units[25], above = engine.units.slice(1, 25);
  for (const { root } of above) root.hidden = true;
  engine.keep(unit);
  assert.equal(unit.root.getBoundingClientRect().top, 20);
  for (const { root } of above) root.hidden = false;
  assert.ok(unit.root.getBoundingClientRect().top > 300, "the late heights pushed the line past the screen");
  observer.run([]);
  assert.equal(unit.root.getBoundingClientRect().top, 20);
  scroller.scrollTop -= 400;
  const scrolled = scroller.scrollTop;
  observer.run([]);
  assert.equal(scroller.scrollTop, scrolled);
});

test("a line stays held while the page keeps laying out late, however long that takes, but not past a scroll", t => {
  const pass = clock(t), { engine, scroller, observer, settle } = engineOf(page());
  const unit = engine.units[12];
  scroller.scrollTop = 200;
  engine.keep(unit);
  const top = unit.root.getBoundingClientRect().top;
  const late = at => { engine.units[at].root.hidden = true; settle.run(); };
  for (let at = 1; at <= 5; at++) {
    pass(400);
    late(at);
    assert.equal(unit.root.getBoundingClientRect().top, top, `late height ${at}`);
  }
  // The reader scrolls: the next late heights end the hold on time instead of carrying it along.
  scroller.dispatchEvent(new dom.window.Event("wheel"));
  observer.run([]);
  pass(400);
  late(6);
  pass(400);
  const before = scroller.scrollTop;
  late(7);
  assert.equal(scroller.scrollTop, before);
});

test("units the observer reports far away lay out a frame later, nearest first; only leaving the wider band drops them", () => {
  const view = engineOf(page(40)), { engine, scroller, observer, leaving } = view;
  const unit = engine.units[30];
  observer.run([{ target: unit.root, isIntersecting: true, rootBounds: box(0, -300, 400, 900), boundingClientRect: box(0, 500, 400, 40) }]);
  assert.equal(has(unit.root, "fold-near"), false);
  flush();
  assert.equal(has(unit.root, "fold-near"), true);
  // Out of the band it came in by, its own margins would bring it straight back: it stays until it is well clear.
  observer.run([{ target: unit.root, isIntersecting: false }, { target: document.body, isIntersecting: true }]);
  assert.equal(has(unit.root, "fold-near"), true);
  leaving.run([{ target: unit.root, isIntersecting: true }, { target: document.body, isIntersecting: false }]);
  assert.equal(has(unit.root, "fold-near"), true);
  // The record says it left, but the page has since brought it back within two screens: it keeps its layout.
  scroller.scrollTop = 400;
  leaving.run([{ target: unit.root, isIntersecting: false }]);
  assert.equal(has(unit.root, "fold-near"), true);
  scroller.scrollTop = 0;
  leaving.run([{ target: unit.root, isIntersecting: false }]);
  assert.equal(has(unit.root, "fold-near"), false);
});

test("a whole-page stop change flips far units' words in short tasks after it; a unit arriving shows its words first", async () => {
  const tick = () => new Promise(resolve => setTimeout(resolve));
  const view = engineOf(page(40)), { engine } = view;
  near(view, engine.units.slice(0, 10));
  const close = engine.units[5], middle = engine.units[30], far = engine.units[40];
  engine.switchTo(1);
  assert.equal(has(token(close, "p5w2"), "fold-off"), true);
  assert.equal(has(far.root, "fold-off"), false);
  assert.equal(has(token(far, "p40w2"), "fold-off"), false);
  near(view, [middle]);
  flush();
  assert.equal(has(token(middle, "p30w2"), "fold-off"), true);
  // Each clock read costs 5 ms, so every task spends its 8 ms budget after two units on any host.
  const now = performance.now, start = now.call(performance);
  let reads = 0, rounds = 0;
  performance.now = () => start + 5 * ++reads;
  try {
    for (; rounds < 50 && !has(token(far, "p40w2"), "fold-off"); rounds++) await tick();
  } finally { performance.now = now; }
  assert.ok(rounds > 2, `far words flipped over ${rounds} tasks`);
  assert.deepEqual(named(far, "fold-off").length, named(close, "fold-off").length);
  // Disposed before its catch-up ran, the engine flips nothing more.
  engine.switchTo(0);
  engine.dispose();
  await tick();
  assert.equal(has(token(far, "p40w2"), "fold-off"), true);
});

test("Corte marks the words the current stop drops while the page lays out at Full", () => {
  const view = engineOf(page()), { engine, container } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  const unit = engine.units[3];
  assert.equal(has(container, "fold-cutting"), true);
  assert.equal(named(unit, "fold-off").filter(text => text !== "…").length, 0);
  assert.deepEqual(named(unit, "fold-cut"), ["p3w2", "p3w3", "p3w4", "p3w5", "p3w6", "p3w7", "p3w8", "p3w9", "p3w11"]);
  assert.deepEqual(named(unit, "fold-cut-gone"), named(unit, "fold-cut"));
  engine.setCut(true);
  assert.equal(engine.cutting, true);
});

test("the Corte divider hides cut words whose centre lies right of it", () => {
  const view = engineOf(page()), { engine } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  const unit = engine.units[3];
  engine.cutAt(0.5);
  assert.deepEqual(named(unit, "fold-cut-gone"), ["p3w5", "p3w6", "p3w7", "p3w8", "p3w9"]);
  engine.cutAt(1);
  assert.deepEqual(named(unit, "fold-cut-gone"), []);
});

test("a width change re-measures Corte geometry; until then the divider uses the old positions", () => {
  const view = engineOf(page()), { engine } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  const unit = engine.units[3];
  engine.cutAt(0.5);
  layout.shiftX = 300;
  engine.cutAt(0.5);
  assert.deepEqual(named(unit, "fold-cut-gone"), ["p3w5", "p3w6", "p3w7", "p3w8", "p3w9"]);
  engine.remeasureCut();
  assert.deepEqual(named(unit, "fold-cut-gone"), named(unit, "fold-cut"));
});

test("changing stop under Corte re-marks the cut for the new stop without hiding words", () => {
  const view = engineOf(page()), { engine } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  engine.cutAt(1);
  const unit = engine.units[3];
  engine.switchTo(2);
  assert.equal(engine.stop, 2);
  assert.equal(engine.value, 2);
  assert.equal(named(unit, "fold-cut").length, 11);
  assert.ok(has(token(unit, "p3w1"), "fold-cut"));
  assert.equal(named(unit, "fold-off").filter(text => text !== "…").length, 0);
  engine.switchTo(3, unit);
  assert.equal(engine.stopOf(unit), 2);
  engine.scrub(3);
  assert.equal(engine.value, 3);
  assert.equal(engine.stop, 2);
});

test("leaving Corte clears every cut mark and lays the page out at the stop again", () => {
  const view = engineOf(page()), { engine, container } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  engine.setCut(false);
  const unit = engine.units[3];
  assert.equal(has(container, "fold-cutting"), false);
  assert.deepEqual(named(unit, "fold-cut"), []);
  assert.deepEqual(named(unit, "fold-cut-gone"), []);
  assert.equal(has(token(unit, "p3w2"), "fold-off"), true);
  assert.equal(engine.release(), 1);
});

test("Corte cuts a raw table row by row and any other changed raw block whole", () => {
  const table = "| a | b |\n| --- | --- |\n| r1 | x |\n| r2 | y |";
  const brief = "| a | b |\n| --- | --- |\n| r1 | x |";
  const view = engineOf({ byUnit: [
    entry(1, [table, brief], { raw: "table", kind: "table" }),
    entry(7, ["```\nA\n```", "```\nB\n```"], { raw: "code", kind: "code" }),
    entry(11, [table], { raw: "table", kind: "table" }),
    entry(13, [table, ""], { raw: "table", kind: "table" }),
  ] });
  const { engine } = view;
  engine.jump(1);
  near(view);
  engine.setCut(true);
  engine.cutAt(0.25);
  const [rows, code, same, gone] = engine.units;
  const cut = [...rows.root.querySelectorAll(".fold-cut-block")];
  assert.deepEqual(cut.map(cell => cell.textContent.trim()), ["r2", "y"]);
  assert.equal(cut[0].style.getPropertyValue("--cut-local"), "100px");
  assert.equal(has(code.variants[0], "fold-cut-block"), true);
  assert.equal(same.root.querySelector(".fold-cut-block"), null);
  assert.equal(has(gone.variants[0], "fold-cut-block"), true);
  engine.setCut(false);
  assert.equal(rows.root.querySelector(".fold-cut-block"), null);
  assert.equal(cut[0].style.getPropertyValue("--cut-local"), "");
  assert.equal(rows.variants[0].hidden, true);
});

test("a unit arriving while Corte is on is cut as it lays out", () => {
  const view = engineOf(page()), { engine, observer } = view;
  engine.jump(1);
  engine.setCut(true);
  engine.cutAt(0.5);
  const unit = engine.units[3];
  assert.deepEqual(named(unit, "fold-cut-gone"), []);
  observer.run([{ target: unit.root, isIntersecting: true, rootBounds: box(0, -300, 400, 900), boundingClientRect: unit.root.getBoundingClientRect() }]);
  assert.deepEqual(named(unit, "fold-cut-gone"), ["p3w5", "p3w6", "p3w7", "p3w8", "p3w9"]);
});

test("a unit's source is its Full Markdown rendered once, and empty when it has no Full text", () => {
  const { engine } = engineOf({ byUnit: [entry(1, ["Some **bold** words"]), entry(3, ["", "Later"])] });
  const html = engine.source(engine.units[0]);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.equal(engine.source(engine.units[0]), html);
  assert.equal(engine.source(engine.units[1]), "");
});

test("dispose stops observing and no longer lets a scroll reset the held line", () => {
  const { engine, scroller, observer, leaving, settle } = engineOf(page());
  engine.dispose();
  assert.equal(observer.off, true);
  assert.equal(leaving.off, true);
  assert.equal(settle.off, true);
  scroller.scrollTop = 70;
  engine.keep(engine.units[3]);
  scroller.dispatchEvent(new dom.window.Event("wheel"));
  engine.units[0].root.hidden = true;
  settle.run();
  assert.equal(scroller.scrollTop, 50);
});

test("a long note builds in slices across tasks to the same units, a short one at once, and a cancel stops it", () => {
  const clock = performance.now, pending = new Map();
  let now = 0, handles = 0;
  // Every unit costs 5 ms: a 12 ms slice holds three.
  performance.now = () => now += 5;
  globalThis.scheduler = { postTask(run, { signal }) {
    const handle = ++handles;
    pending.set(handle, run); signal.addEventListener("abort", () => pending.delete(handle));
    return new Promise(() => {});
  } };
  const nextSlice = () => { const [[handle, run]] = pending; pending.delete(handle); run(); };
  try {
    const rendered = new Map(), whole = buildUnits(document.createElement("div"), page(), "doc", rendered);
    let built = null, slices = 1;
    buildInSlices(page(), "doc", undefined, done => { built = done; });
    assert.equal(built, null, "a long note leaves the rest of its build to later tasks");
    while (!built) { nextSlice(); slices++; }
    assert.ok(slices > 2);
    assert.equal(pending.size, 0);
    assert.deepEqual(built.units.map(unit => unit.root.outerHTML), whole.map(unit => unit.root.outerHTML));
    assert.deepEqual(built.units.map(unit => unit.present), whole.map(unit => unit.present));
    assert.deepEqual([...built.rendered], [...rendered]);
    assert.ok(built.units.every(unit => !unit.root.isConnected), "units are built off the page");

    let short = null;
    buildInSlices({ byUnit: [entry(1, ["Note"])] }, "doc", undefined, done => { short = done; });
    assert.equal(short?.units.length, 1, "a note that fits one slice builds at once");

    let cancelled = null;
    const cancel = buildInSlices(page(), "doc", undefined, done => { cancelled = done; });
    assert.equal(pending.size, 1);
    cancel();
    assert.equal(pending.size, 0);
    assert.equal(cancelled, null);
  } finally {
    performance.now = clock;
    delete globalThis.scheduler;
  }
});

test("slow hidden-window frames past SETTLE_MS do not ratchet the held reading line across native scroll-anchoring waves", t => {
  const pass = clock(t), { engine, scroller, observer, settle } = engineOf(page(150));
  let scroll = 800, aboveDelta = 0;
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scroll,
    set: value => { scroll = Math.round(value); },
    configurable: true,
  });
  const anchor = engine.units[20];
  engine.units.forEach((unit, at) => {
    const base = at * 40 + 60;
    unit.root.getBoundingClientRect = () => box(0, base + (at >= 19 ? aboveDelta : 0) - scroll, 400, 36);
  });
  engine.switchTo(1, undefined, false);
  const committedTop = anchor.root.getBoundingClientRect().top;
  // Three 1 Hz hidden-window frames (> 500 ms SETTLE_MS each): native scroll anchoring on a crossing unit
  // leaves a -0.53125 px subpixel residual per wave that must not accumulate across waves.
  for (let wave = 0; wave < 3; wave++) {
    pass(1_015);
    aboveDelta -= 220.53125;
    scroll -= 220;
    observer.run([]);
    settle.run();
    assert.ok(Math.abs(anchor.root.getBoundingClientRect().top - committedTop) <= 0.5,
      `wave ${wave + 1}: anchor top ${anchor.root.getBoundingClientRect().top} stayed within 0.5 px of ${committedTop}`);
  }
  // A crossing unit shrinking on screen moves scrollTop less than the layout shift above the anchor; the hold still survives.
  pass(1_015);
  aboveDelta -= 60;
  scroll -= 40;
  settle.run();
  assert.ok(Math.abs(anchor.root.getBoundingClientRect().top - committedTop) <= 0.5);
  // Without a layout shift above the anchor, even a programmatic scroll with no input event releases the hold.
  scroll += 120;
  const jumped = scroller.scrollTop;
  observer.run([]);
  assert.equal(scroller.scrollTop, jumped);
});

test("units laid out by scrollToLine stay in nearUnits so the next stop switch updates their words synchronously", () => {
  const { engine } = engineOf(page(30));
  engine.scrollToLine(21, 40);
  const above = engine.units[4];
  assert.equal(has(above.root, "fold-near"), true);
  engine.switchTo(2, undefined, false);
  assert.equal(has(token(above, "p4w1"), "fold-off"), true, "laid-out unit above target updates its words at commit");
});
