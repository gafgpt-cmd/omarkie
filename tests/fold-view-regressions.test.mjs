import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { createTranslator } from "../shared/i18n.mjs";
import { foldDocumentLadder, extractUnits } from "../shared/fold-units.mjs";
import { mergeEstudio } from "../shared/fold-estudio.mjs";
import { sheetNumberClaims } from "../shared/fold-verify.mjs";

// Fold view audit regressions with a logic oracle: the Why-this-line stop, highlight runs over punctuation, stop names.
const borrowed = ["window", "document", "navigator", "Node", "NodeFilter", "HTMLElement", "Element", "DocumentFragment", "Range", "Text",
  "getComputedStyle", "localStorage", "CSS", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "DOMRect", "SVGElement",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLImageElement", "HTMLDialogElement", "HTMLTableCellElement", "HTMLTableRowElement", "DOMParser", "MutationObserver", "getSelection",
  "requestAnimationFrame", "cancelAnimationFrame"];
const stubbed = ["Worker", "IntersectionObserver", "ResizeObserver", "matchMedia", "requestIdleCallback", "cancelIdleCallback", "scheduler", "IS_REACT_ACT_ENVIRONMENT"];
const previous = new Map();
let server, dom, FoldView, createFoldMarks, FoldEngine, FoldRails, FoldEstudio, projectEstudio, FoldRecall, FoldTeachBack, gradeTeachBack, EditionPicker, RichEditor, MarkdownDocument, t;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  window.IntersectionObserver = window.ResizeObserver = Observer;
  // Execute the real local grading function; the separate meaning-check worker keeps its checking state.
  window.Worker = class {
    postMessage(input) {
      if (Array.isArray(input.reference) && typeof input.answer === "string")
        queueMicrotask(() => this.onmessage?.({ data: gradeTeachBack(input.reference, input.answer) }));
    }
    addEventListener() {} removeEventListener() {} terminate() {}
  };
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  window.requestIdleCallback = () => 0;
  window.cancelIdleCallback = () => {};
  // A posted task runs before the act() that posted it returns: a fold build sliced across tasks is whole after each render.
  window.scheduler = { postTask: (run, { signal }) => Promise.resolve().then(() => { if (!signal.aborted) run(); }) };
  window.Element.prototype.animate = () => ({ cancel() {}, finished: Promise.resolve(), addEventListener() {} });
  window.Element.prototype.getAnimations = () => [];
  window.Element.prototype.scrollIntoView = () => {};
  window.document.elementFromPoint = () => null;
  window.HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute("open", ""); };
  window.HTMLDialogElement.prototype.close ??= function close() { this.removeAttribute("open"); };
  for (const key of [...borrowed, ...stubbed]) {
    const value = key === "window" ? window : key === "IS_REACT_ACT_ENVIRONMENT" ? true : window[key];
    expose(key, typeof value === "function" && /^[a-z]/.test(key) ? value.bind(window) : value);
  }
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  FoldView = (await server.ssrLoadModule("/src/components/fold/FoldView.tsx")).default;
  ({ createFoldMarks } = await server.ssrLoadModule("/src/components/fold/fold-marks.ts"));
  ({ FoldEngine } = await server.ssrLoadModule("/src/components/fold/morph.ts"));
  ({ FoldRails } = await server.ssrLoadModule("/src/components/fold/rails.ts"));
  ({ FoldEstudio, projectEstudio } = await server.ssrLoadModule("/src/components/fold/FoldEstudio.tsx"));
  ({ FoldRecall } = await server.ssrLoadModule("/src/components/fold/FoldRecall.tsx"));
  ({ FoldTeachBack } = await server.ssrLoadModule("/src/components/fold/FoldTeachBack.tsx"));
  ({ gradeTeachBack } = await server.ssrLoadModule("/src/components/fold/recall.ts"));
  ({ EditionPicker } = await server.ssrLoadModule("/src/components/fold/FoldEdition.tsx"));
  ({ RichEditor } = await server.ssrLoadModule("/src/editor/RichEditor.ts"));
  ({ MarkdownDocument } = await server.ssrLoadModule("/src/editor/model.ts"));
  ({ t } = await server.ssrLoadModule("/src/i18n.ts"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

const note = sections => ["# Title", ...Array.from({ length: sections }, (_, at) =>
  `## Section ${at}\n\nParagraph ${at} gives 40 mg every ${at + 1} h. A second sentence adds detail. A third sentence closes it.`)].join("\n\n") + "\n";

test("a level with a few words on it reads <1%, never 0%", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root")), content = `# Title\n\n## Part\n\n${"This sentence adds plain detail here. ".repeat(400)}\n`;
  let percents;
  try {
    await act(async () => root.render(createElement(FoldView, { id: "long-note", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
      stop: "full", setStop() {}, reportTooShort() {}, reportPercents(next) { percents = next ?? percents; }, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks: createFoldMarks(),
      note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
      ladderModel: { offline: false, state: null, run: null, error: null } })));
    assert.equal(percents[4], "<1");
  } finally { await act(async () => root.unmount()); }
});

test("Why this line? answers for the stop the reader just moved to, not the one before", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  let stop = "key";
  const marks = createFoldMarks(), content = note(12);
  const render = () => act(async () => root.render(createElement(FoldView, {
    id: "doc-1", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
    stop, setStop(next) { stop = next; }, reportTooShort() {}, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks,
    note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
    ladderModel: { offline: false, state: null, run: null, error: null },
  })));
  const reason = (key, level) => t(key, { level: t(level) });
  const KEY = "{{level}} keeps the first sentence of each paragraph.", BRIEF = "{{level}} keeps the first two sentences of each paragraph.";
  try {
    await render();
    const line = container.querySelectorAll(".fold-unit")[2];
    assert.match(line.textContent, /^Paragraph 0/);
    await act(async () => line.focus());
    await act(async () => { line.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); });
    const card = () => container.querySelector(".fold-peek .fold-ask-card")?.textContent ?? "";
    assert.ok(card().includes(reason(KEY, "Key")), `at Key the card explains Key: ${card().slice(0, 160)}`);
    for (const [next, key, level] of [["brief", BRIEF, "Brief"], ["key", KEY, "Key"], ["full", "Full shows every word the author wrote.", "Full"], ["brief", BRIEF, "Brief"]]) {
      stop = next;
      await render();
      assert.ok(card().includes(reason(key, level)), `after moving to ${next} the card explains ${next}: ${card().slice(0, 160)}`);
    }
  } finally {
    await act(async () => root.unmount());
  }
});

test("a highlight tints every author token inside its quote, punctuation-only ones included, and none outside", () => {
  const para = "Tras controlar la crisis hay recaída – hasta 25 % de los casos – en la primera semana de ingreso.";
  const content = `# Crisis\n\n${para}\n`, ladder = foldDocumentLadder(content, { pins: [], units: extractUnits(content) });
  const scroller = document.createElement("div"), container = document.createElement("article");
  scroller.append(container); document.body.append(scroller);
  const engine = new FoldEngine(scroller, container, ladder, "doc"), rails = new FoldRails(engine, container, ladder, () => {});
  engine.riders = rails;
  const tinted = quote => {
    rails.setMarks([{ id: "h1", kind: "highlight", line: 3, colour: "amber", quote }]);
    engine.jump(0);
    rails.paint();
    return engine.units[1].tokens.filter(token => token.dataset.mark).map(token => token.textContent);
  };
  try {
    assert.deepEqual(tinted("hasta 25 % de los casos"), ["hasta", "25", "%", "de", "los", "casos"]);
    // Punctuation at the edge of the quote belongs to the text outside it.
    assert.deepEqual(tinted("25"), ["25"]);
    assert.deepEqual(tinted("– hasta 25 % de los casos –"), ["hasta", "25", "%", "de", "los", "casos"]);
  } finally {
    rails.dispose(); engine.dispose(); scroller.remove();
  }
});

test("the Fold settings ladder names Takeaway as the bar does", () => {
  const es = createTranslator("es");
  assert.ok(es("Ladder: Key, Takeaway, Topic").includes(es("Takeaway")), es("Ladder: Key, Takeaway, Topic"));
});

test("one mark out of fold is announced in the singular", () => {
  const KEY = "{{n}} marks out of fold at this line: show them";
  assert.equal(createTranslator("en")(KEY, { n: 1, count: 1 }), "1 mark out of fold at this line: show it");
  assert.equal(createTranslator("es")(KEY, { n: 1, count: 1 }), "1 marca fuera del pliegue en esta línea: mostrarla");
  for (const language of ["en", "es", "ca", "ro", "zh"]) {
    const translate = createTranslator(language), one = translate(KEY, { n: 1, count: 1 }), many = translate(KEY, { n: 4, count: 4 });
    assert.match(one, /1/); assert.match(many, /4/);
    if (language !== "zh") assert.notEqual(one.replace("1", "4"), many, `${language} has a singular form`);
  }
});

test("Topic accounts for every mark and opens the re-anchor tray for orphan marks", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container), marks = createFoldMarks(), content = note(12);
  const entries = [
    { id: "located", kind: "magnet", type: "clip", line: 5, text: "Located clip" },
    { id: "located-sticky", kind: "sticky", line: 9, text: "Located sticky" },
    { id: "located-highlight", kind: "highlight", line: 9, quote: "Paragraph 1 gives" },
    { id: "orphan", kind: "sticky", line: null, text: "Keep these words" },
    { id: "missing-quote", kind: "highlight", line: 5, quote: "Words removed from the source" },
  ];
  marks.set({ ...marks.get(), marks: entries });
  const render = stop => act(async () => root.render(createElement(FoldView, {
    id: "topic-marks", title: "Note", name: "Note.md", memory: "topic-marks", content, savedContent: content, saved: true,
    stop, setStop() {}, reportTooShort() {}, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks,
    note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
    ladderModel: { offline: false, state: null, run: null, error: null },
  })));
  // Topic mounts its cards a slice per frame: wait for all 12 so every run leaves Topic in the same state.
  const sliced = async () => {
    for (let frame = 0; frame < 12 && container.querySelectorAll(".fold-card").length < 12; frame++) await act(async () => new Promise(resolve => window.requestAnimationFrame(resolve)));
    assert.equal(container.querySelectorAll(".fold-card").length, 12, "Topic mounts every card");
  };
  try {
    await render("topic");
    await sliced();
    const chip = container.querySelector(".fold-topic .fold-out");
    assert.ok(chip, "Topic renders an out-of-fold chip");
    assert.deepEqual(new Set(chip.dataset.marks.split(" ")), new Set(entries.map(mark => mark.id)), "Topic accounts for all marks, including unlocated and stale highlights");
    assert.equal(chip.textContent, t("Out of fold · {{n}}", { n: 5 }));
    await act(async () => chip.click());
    assert.ok(container.querySelector(".fold-tray-pop").textContent.includes("Keep these words"), "the jump exposes orphan words instead of silently dropping them");
    assert.ok(container.querySelector(".fold-tray-pop").textContent.includes("Words removed from the source"));
    await act(async () => container.querySelector(".fold-tray-chip").click());
    assert.equal(container.querySelector(".fold-tray-chip").getAttribute("aria-expanded"), "false");
    await render("key");
    await act(async () => marks.set({ ...marks.get(), marks: entries.filter(mark => mark.id === "orphan" || mark.id === "missing-quote") }));
    await render("topic");
    await sliced();
    await act(async () => container.querySelector(".fold-topic .fold-out").click());
    assert.equal(container.querySelector(".fold-tray-chip").getAttribute("aria-expanded"), "true", "an orphan-only Topic jump opens its tray");
  } finally {
    await act(async () => root.unmount());
  }
});

test("late virtual layouts preserve the committed reading line across fractional batches", () => {
  const Original = globalThis.IntersectionObserver;
  const observers = [], notify = entries => { for (const observer of observers) observer(entries); };
  globalThis.IntersectionObserver = class { constructor(callback) { observers.push(callback); } observe() {} disconnect() {} };
  const content = note(3), ladder = foldDocumentLadder(content, { pins: [], units: extractUnits(content) });
  const scroller = document.createElement("div"), container = document.createElement("article");
  scroller.append(container); document.body.append(scroller);
  let scroll = 0, layout = 0;
  Object.defineProperties(scroller, {
    scrollTop: { get: () => scroll, set: value => { scroll = Math.round(value); }, configurable: true },
    scrollHeight: { value: 10000, configurable: true }, clientHeight: { value: 500, configurable: true },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
  const engine = new FoldEngine(scroller, container, ladder, "fractional");
  const anchor = engine.units[1].root;
  engine.units.forEach((unit, at) => {
    unit.root.getBoundingClientRect = () => new DOMRect(0, (at === 1 ? 100 : at === 0 ? -1000 : 2000 + at * 100) + layout - scroll, 600, 20);
    unit.root.classList.add("fold-near");
  });
  try {
    engine.switchTo(1, undefined, false);
    const expected = anchor.getBoundingClientRect().top;
    // Native scroll anchoring rounds outside the observer's callback; the callback then removes a placeholder.
    layout += 0.4;
    // Realizing an earlier placeholder adds a new candidate; it must not replace the committed reading line.
    engine.units[0].root.getBoundingClientRect = () => new DOMRect(0, 50 + layout - scroll, 600, 20);
    for (const unit of engine.units.slice(2, 5)) {
      const remove = unit.root.classList.remove.bind(unit.root.classList);
      unit.root.classList.remove = (...names) => { remove(...names); layout += 0.3; };
      notify([{ target: unit.root, isIntersecting: false }]);
      assert.equal(unit.root.classList.contains("fold-near"), false, "the unit left, so its late height reached the page");
      assert.ok(Math.abs(anchor.getBoundingClientRect().top - expected) <= 0.5, "the committed reading line stays within scroll quantization after every arrival batch");
    }
    scroller.dispatchEvent(new window.Event("wheel"));
    scroll += 10;
    notify([]);
    assert.ok(Math.abs(anchor.getBoundingClientRect().top - (expected - 10)) <= 0.5, "user scrolling starts a new reading position instead of being pulled back");
  } finally {
    engine.dispose(); scroller.remove(); globalThis.IntersectionObserver = Original;
  }
});

test("a stop switch schedules survivor animations before the next paint instead of extending the commit task", () => {
  const originalFrame = globalThis.requestAnimationFrame, originalCancel = globalThis.cancelAnimationFrame;
  const frames = new Map(); let next = 0, animations = 0;
  globalThis.requestAnimationFrame = run => { frames.set(++next, run); return next; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const content = note(1), ladder = foldDocumentLadder(content, { pins: [], units: extractUnits(content) });
  const scroller = document.createElement("div"), container = document.createElement("article");
  scroller.append(container); document.body.append(scroller);
  const animate = window.Element.prototype.animate;
  window.Element.prototype.animate = () => { animations++; return { cancel() {}, finished: Promise.resolve() }; };
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
  const engine = new FoldEngine(scroller, container, ladder, "animation-task");
  engine.units.forEach((unit, at) => { unit.root.getBoundingClientRect = () => new DOMRect(0, 50 + at * 80, 600, 60); });
  try {
    engine.switchTo(1);
    assert.equal(engine.stop, 1, "the new stop commits immediately");
    assert.equal(animations, 0, "animation setup is outside the stop commit task");
    assert.equal(frames.size, 1, "one pre-paint task handles the survivor glide");
    const [id, frame] = frames.entries().next().value;
    frames.delete(id); frame(0);
    assert.ok(animations > 0, "survivors still animate before the next paint");
  } finally {
    engine.dispose(); scroller.remove(); window.Element.prototype.animate = animate;
    globalThis.requestAnimationFrame = originalFrame; globalThis.cancelAnimationFrame = originalCancel;
  }
});

test("long paragraphs bound actual FLIP targets instead of creating per-word animations below the unit cutoff", () => {
  const originalFrame = globalThis.requestAnimationFrame, originalCancel = globalThis.cancelAnimationFrame;
  const frames = new Map(), animated = []; let next = 0;
  globalThis.requestAnimationFrame = run => { frames.set(++next, run); return next; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const content = `# Title\n\nSentence one. Sentence two. ${"More reading ".repeat(400)}.\n`;
  const ladder = foldDocumentLadder(content, { pins: [], units: extractUnits(content) });
  const scroller = document.createElement("div"), container = document.createElement("article");
  scroller.append(container); document.body.append(scroller);
  const animate = window.Element.prototype.animate;
  window.Element.prototype.animate = function () { animated.push(this); return { cancel() {}, finished: Promise.resolve() }; };
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
  const engine = new FoldEngine(scroller, container, ladder, "long-paragraph");
  for (const [at, unit] of engine.units.entries()) {
    const rect = () => new DOMRect(0, (engine.stop ? 20 : 50) + at * 80, 600, 60);
    unit.root.getBoundingClientRect = rect;
    if (unit.kind === "words") for (const token of unit.tokens) token.getBoundingClientRect = rect;
  }
  try {
    assert.ok(engine.units.length < 300, "the fixture exercises the misleading small unit count");
    engine.switchTo(1);
    const nextFrameEntry = frames.entries().next().value;
    assert.ok(nextFrameEntry, "switchTo schedules an animation frame");
    const [id, frame] = nextFrameEntry;
    frames.delete(id); frame(0);
    assert.ok(animated.length > 0, "whole units still glide");
    assert.ok(animated.every(element => element.classList.contains("fold-unit")), "a long paragraph does not create hundreds of individual word animations");
  } finally {
    engine.dispose(); scroller.remove(); window.Element.prototype.animate = animate;
    globalThis.requestAnimationFrame = originalFrame; globalThis.cancelAnimationFrame = originalCancel;
  }
});

test("read-only Tab remains native even when an emoji menu was open before the mode changed", () => {
  const container = document.createElement("div"), element = document.createElement("div");
  container.append(element); document.body.append(container);
  const model = new MarkdownDocument(":smi\n", "\n"), options = { spellcheck: false, tabSize: 2, typewriter: false, emoji: true };
  const editor = new RichEditor(element, model, "readonly-tab", { change() {}, cursor() {}, images() {}, link() {}, compositionFinished() {} }, options);
  try {
    editor.select({ anchor: 4, head: 4 });
    assert.equal(container.querySelector(".emoji-completion").hidden, false, "a real cursor opens the existing emoji menu");
    editor.setOptions({ ...options, readOnly: true });
    for (const shiftKey of [false, true]) {
      const event = new window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      assert.equal(event.defaultPrevented, false, "Tab and Shift+Tab can leave a read-only editor");
      assert.equal(model.text, ":smi\n", "navigation cannot choose an emoji or indent the source");
    }
    editor.setOptions(options);
    const editable = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    element.dispatchEvent(editable);
    assert.equal(editable.defaultPrevented, true, "the editable emoji shortcut remains available");
    assert.notEqual(model.text, ":smi\n");
  } finally { editor.destroy(); container.remove(); }
});

test("Recall Cancel restores Make card focus before paint and date feedback keeps one intact token", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const content = "# Dates\n\n## Follow-up\n\nPatient remains stable. Continue the plan. Follow up on 12/03/2026.\n";
  try {
    await act(async () => root.render(createElement(FoldRecall, { ladder: foldDocumentLadder(content), title: "Dates", note: "Dates.md", canAccept: true, close() {} })));
    const dialog = document.querySelector(".fold-recall");
    const press = label => act(async () => [...dialog.querySelectorAll("button")].find(button => button.textContent === t(label)).click());
    await press("I don’t know");
    assert.ok(dialog.querySelector(".fold-recall-grade-symbol"), "Recall renders a grade symbol");
    assert.equal(dialog.querySelector(".fold-recall-grade-symbol").textContent, "✗");
    assert.ok([...dialog.querySelectorAll(".fold-recall-token")].some(token => token.textContent === "12/03/2026"), "the omitted date is one readable token, not three numbers");
    await press("Make card");
    assert.equal(document.activeElement.textContent, t("Accept"));
    await press("Cancel");
    assert.equal(document.activeElement.textContent, t("Make card"), "focus is restored synchronously with the replacement control");
  } finally { await act(async () => root.unmount()); }
});

test("Edition picker shows vault-relative paths without changing the selected source identity", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const source = { key: "open:earlier", name: "Earlier", detail: "/private/vault/course/Earlier.md" };
  let chosen;
  try {
    await act(async () => root.render(createElement(EditionPicker, { sources: { list: () => [source], async read() { return ""; } },
      current: "Current", vault: "/private/vault/", pick(value) { chosen = value; }, close() {} })));
    const item = document.querySelector('.fold-edition-pick [role="option"]');
    assert.equal(item.querySelector("small").textContent, "course/Earlier.md");
    const search = document.querySelector('.fold-edition-pick input[type="search"]');
    const value = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    const filter = text => act(async () => { value.call(search, text); search.dispatchEvent(new Event("input", { bubbles: true })); });
    await filter("private");
    assert.equal(document.querySelectorAll(".fold-edition-pick [role=option]").length, 0, "the hidden vault root does not match");
    await filter("course/earlier");
    const filtered = document.querySelector('.fold-edition-pick [role="option"]');
    assert.equal(filtered?.querySelector("small").textContent, "course/Earlier.md", "the shown relative path matches");
    await act(async () => filtered.click());
    assert.equal(chosen, source);
  } finally { await act(async () => root.unmount()); }
});

test("Estudio folds verification details and linked sources below every balanced-flow block", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const content = "Give 40 mg every 12 h. Recheck tomorrow.\n", units = extractUnits(content), unit = units[0];
  const quote = text => { const start = unit.text.indexOf(text); assert.ok(start >= 0); return { elementId: unit.elementId, quote: text, sentence: 0, start, end: start + text.length }; };
  const first = quote("Give 40 mg every 12 h."), second = quote("Recheck tomorrow.");
  const sheet = mergeEstudio([{ bloques: [{ kind: "tx", bullets: [{ text: "Give 40 mg every 12 h", stars: 1, evidence: [first, second] }] }],
    buzzwords: [{ term: "Dose", concept: "40 mg every 12 h", evidence: [first] }],
    cards: [{ q: "What dose?", a: "40 mg every 12 h", evidence: [first] }] }]);
  // Validated producer counts are inputs to this view, not recomputed by its renderer.
  sheet.checks = { lines: 3, gapped: 0, long: 0, dropped: [] };
  const publication = { pmid: "12345678", doi: "10.1000/example", title: "Synthetic study", quote: "Verbatim supporting source", retrieved: "2026-11-30" };
  const cells = [...sheetNumberClaims(sheet).keys()].map((id, index) => ({ id, supported: index === 0, sources: index === 0 ? [publication] : [] }));
  const personal = { spots: [], doubts: [], carded: new Set(), leeches: new Set(), weak: new Map(), unread: new Set(), read() {}, grade() {} };
  const study = { state: { noteId: "n", running: false, stale: 0, sheetRevision: "r", chunks: [], route: { ready: true, egress: { destination: "PubMed" } }, fold: { estudio: sheet, meta: { agent: "Payload", model: "fixture" } } },
    busy: false, error: null, supported: true, verification: { busy: false, cells }, async run() {}, async cancel() {}, async verify() {}, cancelVerification() {} };
  try {
    await act(async () => root.render(createElement(FoldEstudio, { title: "Note", saved: true, note: "Note.md", vault: "vault", canWrite: true, reason: "",
      openFull() {}, reveal() {}, seekSource() {}, dragSource() {}, personal, study, projection: projectEstudio(sheet, units, [], []) })));
    const pane = document.querySelector(".fold-estudio-pane"), verify = pane.querySelector("details.fold-estudio-verify"), sources = pane.querySelector("details.fold-estudio-sources");
    assert.ok(verify && sources);
    assert.equal(verify.open, false); assert.equal(sources.open, false);
    assert.equal(verify.querySelectorAll("li").length, cells.length, "all verification findings remain available");
    assert.deepEqual([...sources.querySelectorAll("a")].map(link => link.href), ["https://pubmed.ncbi.nlm.nih.gov/12345678/", "https://doi.org/10.1000/example"]);
    assert.equal(sources.querySelector("q").textContent, publication.quote);
    assert.equal(pane.querySelectorAll(".fold-estudio-check,.fold-estudio-heading-check").length, 0, "no verification chip wall remains in the facts");
    const descriptions = [...pane.querySelectorAll("[data-fact][aria-description]")].map(button => [button.dataset.fact, button.getAttribute("aria-description")]);
    assert.deepEqual(descriptions, [[cells[0].id, t("AI reports support")]], "only the supported claim is annotated on the sheet");
    assert.equal(pane.querySelectorAll(".fold-estudio-supported").length, 1, "the sheet only marks the supported claim");
    assert.ok(pane.querySelector(".fold-estudio-grid").compareDocumentPosition(verify) & Node.DOCUMENT_POSITION_FOLLOWING);
    const sections = [...pane.querySelectorAll(".fold-estudio-grid > section")].map(section => section.querySelector("h2, h3").textContent);
    assert.ok(sections.includes(t("Buzzwords")) && sections.includes(`${t("Study cards")} (1)`), "all existing sections participate in the balanced flow");
    assert.ok(pane.querySelector(".fold-estudio-badge").textContent.includes("3/3"), "the badge names the checked count and its denominator");
    await act(async () => pane.querySelector('[data-fact="block-0-0"]').click());
    const buttons = [...pane.querySelectorAll(".fold-estudio-evidence button")];
    assert.equal(buttons.length, 2);
    assert.ok(buttons[0].textContent.includes("⇧↵"));
    assert.equal(buttons[1].textContent.includes("⇧↵"), false, "only the first evidence source advertises Shift+Enter");
    assert.ok(buttons.every(button => button.title.includes("Enter")));
    await act(async () => { verify.querySelector("summary").click(); sources.querySelector("summary").click(); });
    assert.equal(verify.open, true); assert.equal(sources.open, true);
    assert.equal(verify.querySelectorAll("li").length, cells.length);
  } finally { await act(async () => root.unmount()); }
});

test("Estudio retains the recorded Q → A and source actions in the original full-width cards footer", async () => {
  const { readFile, mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const { GlassService } = await import("../electron/glass-service.mjs");
  const { DocumentStore } = await import("../electron/store.mjs");
  const directory = new URL("./fixtures/fold/01-adhf-ward-guide/", import.meta.url);
  const content = await readFile(new URL("input.md", directory), "utf8"), units = extractUnits(content);
  const recorded = JSON.parse(await readFile(new URL("estudio-reply-v1.json", directory), "utf8"));
  const card = recorded.cards.find(card => card.q === "Low blood pressure with congestion: give fluids?");
  assert.ok(card);
  const evidence = card.evidence.map(({ quote }) => {
    const unit = units.find(unit => unit.text.includes(quote));
    assert.ok(unit, "the full answer remains author-grounded");
    const start = unit.text.indexOf(quote);
    return { elementId: unit.elementId, quote, sentence: 0, start, end: start + quote.length };
  });
  const sheet = mergeEstudio([{ cards: [{ ...card, evidence }] }]);
  const personal = { spots: [], doubts: [], carded: new Set(), leeches: new Set(), weak: new Map(), unread: new Set(), read() {}, grade() {} };
  const study = { state: { noteId: "n", running: false, stale: 0, sheetRevision: "r", chunks: [], route: { ready: true, egress: { destination: "PubMed" } },
    fold: { estudio: sheet, meta: { agent: "Payload", model: "fixture" } } },
    busy: false, error: null, supported: true, verification: null, async run() {}, async cancel() {}, async verify() {}, cancelVerification() {} };
  const { createRoot } = await import("react-dom/client"), root = createRoot(document.getElementById("root"));
  const scratch = await mkdtemp(join(tmpdir(), "omarkie-cards-footer-")), folder = join(scratch, "vault"), appData = join(scratch, "app-data");
  const desktop = window.desktop;
  let service, request;
  try {
    await mkdir(folder); await mkdir(appData); await writeFile(join(folder, "Guide.md"), content);
    const { folder: vault } = await new DocumentStore(appData).scan(folder);
    service = await new GlassService({ root: vault, appData, device: "cards-footer", language: "en" }).open();
    window.desktop = { glass: input => {
      request = service.request(input).then(value => ({ ok: true, value }), error => ({ ok: false, error: error.message }));
      return request;
    } };
    await act(async () => root.render(createElement(FoldEstudio, { title: "Guide", saved: true, note: "Guide.md", vault, canWrite: true, reason: "",
      openFull() {}, reveal() {}, seekSource() {}, dragSource() {}, personal, study, projection: projectEstudio(sheet, units, [], []) })));
    const footer = document.querySelector(".fold-estudio-grid > .fold-estudio-cards");
    assert.ok(footer, "the original sketch's full-width footer stays in document order after the balanced facts");
    const trigger = footer.querySelector(".fold-estudio-trigger"), accept = footer.querySelector("li.fold-estudio-card > button");
    assert.equal(trigger.textContent, `${card.q} → ${card.a}`, "no question, negation or answer words are truncated to meet density");
    assert.equal(accept.disabled, false);
    assert.equal(accept.getAttribute("aria-label"), t("Accept card: {{question}}", { question: card.q }));
    await act(async () => trigger.click());
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.deepEqual([...footer.querySelectorAll(".fold-estudio-evidence q")].map(quote => quote.textContent), card.evidence.map(entry => entry.quote));
    assert.ok(footer.querySelector(".fold-estudio-evidence button"), "the footer retains its working source disclosure");
    await act(async () => {
      accept.focus();
      accept.click();
      const response = await request;
      assert.equal(response?.ok, true, response?.error);
    });
    assert.equal(document.activeElement.textContent, t("Accepted"), "the full-width card retains its live Accept action and focus");
    const saved = await service.request({ action: "srs-note", note: "Guide.md" });
    assert.equal(saved.cards.length, 1);
    assert.equal(saved.cards[0].front, card.q);
    assert.equal(saved.cards[0].back, card.a);
  } finally {
    await act(async () => root.unmount());
    if (desktop === undefined) delete window.desktop; else window.desktop = desktop;
    await service?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});


test("unavailable key6 explains why and a magnet deck closes when focus leaves its trigger or contents", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root")), marks = createFoldMarks(), content = note(12);
  marks.set({ ...marks.get(), marks: [{ id: "m1", kind: "magnet", type: "clip", line: 5, text: "First magnet" }, { id: "m2", kind: "magnet", type: "clip", line: 5, text: "Second magnet" }] });
  try {
    await act(async () => root.render(createElement(FoldView, { id: "deck-note", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
      stop: "full", setStop() {}, reportTooShort() {}, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks,
      note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
      ladderModel: { offline: false, state: null, run: null, error: null } })));
    const view = document.querySelector(".fold-view"), reason = t("Save the note to write a study sheet");
    assert.equal(view.querySelector(".fold-recall-toggle").textContent, t("Recall"));
    assert.equal([...view.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === t("Patient handout")).textContent, t("Handout"));
    assert.equal(view.querySelector(".fold-growth-toggle span").textContent, t("Growth"));
    assert.equal(view.querySelector(".fold-recall-toggle").title, t("Memory fold · Q"));
    assert.equal(view.textContent.includes(reason), false);
    await act(async () => view.dispatchEvent(new window.KeyboardEvent("keydown", { key: "6", bubbles: true, cancelable: true })));
    assert.ok(view.textContent.includes(reason));
    const trigger = view.querySelector(".fold-deck"), slider = view.querySelector('[role="slider"]');
    assert.ok(trigger && slider);
    await act(async () => { trigger.focus(); trigger.click(); });
    assert.ok(view.querySelector(".fold-deck-pop"));
    await act(async () => slider.focus());
    assert.equal(view.querySelector(".fold-deck-pop"), null, "leaving the trigger closes a deck even before focus entered its contents");
    await act(async () => { trigger.focus(); trigger.click(); });
    const choices = [...view.querySelectorAll(".fold-deck-pop button")];
    await act(async () => choices[0].focus());
    await act(async () => choices[1].focus());
    assert.ok(view.querySelector(".fold-deck-pop"), "moving between deck entries does not dismiss it");
    await act(async () => slider.focus());
    assert.equal(view.querySelector(".fold-deck-pop"), null);
  } finally { await act(async () => root.unmount()); }
});

test("Teach-back reports its actual local checker instead of claiming a Tutor answered", async () => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => root.render(createElement(FoldTeachBack, { ladder: foldDocumentLadder("# Gate\n\n## State\n\ngate closed\n"), title: "Gate" })));
    const pane = document.querySelector(".fold-teach-back"), input = pane.querySelector("textarea");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    await act(async () => { setter.call(input, "closed"); input.dispatchEvent(new window.Event("input", { bubbles: true })); });
    assert.equal(pane.querySelector('button[type="submit"]').disabled, false, "a one-word local answer is accepted for checking");
    await act(async () => pane.querySelector('button[type="submit"]').click());
    const heading = pane.querySelector("#fold-teach-report");
    assert.ok(heading);
    assert.equal(heading.textContent, `${t("Local check")} · ${t("Key")}`);
    assert.equal(document.activeElement, heading);
  } finally { await act(async () => root.unmount()); }
});

// UiFoldView:F27: the evidence peek names the role the model ladder wrote for the line, not only a local red flag.
test("the evidence peek names a written line's role, not only a red flag", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  const content = note(12), units = extractUnits(content);
  const paragraph = units.find(unit => unit.text.startsWith("Paragraph 0"));
  const author = text => ({ by: "author", text });
  const state = {
    noteId: "Note.md", sourceHash: "hash", stale: 0, running: false, route: { route: "local", code: "FOLD_ROUTE_LOCAL" },
    chunks: [{ index: 0, key: "chunk", sectionIds: [], unitIds: [paragraph.elementId], state: "written" }],
    fold: { format: "omarkie/fold", version: 1, meta: { slot: "ladder", route: "agent", agent: "codex", model: "test", promptVersion: 1, schemaVersion: 1, outLang: "en", created: "2026-01-01T00:00:00.000Z" },
      units: units.map(unit => ({ elementId: unit.elementId, kind: unit.kind, line: unit.line, endLine: unit.endLine, hash: unit.hash, raw: unit.raw })),
      written: [{ elementId: paragraph.elementId, role: "dose", key: author(paragraph.text), takeaway: author(paragraph.text), topic: author(paragraph.text), checks: {} }],
      sections: [], estudio: null },
  };
  try {
    await act(async () => root.render(createElement(FoldView, {
      id: "doc-1", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
      stop: "full", setStop() {}, reportTooShort() {}, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks: createFoldMarks(),
      note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
      ladderModel: { supported: false, offline: false, state, run: null, error: null },
    })));
    const line = container.querySelector(`.fold-unit[data-line="${paragraph.line}"]`), other = container.querySelector(`.fold-unit[data-line="${units.find(unit => unit.text.startsWith("Paragraph 1")).line}"]`);
    const peek = async unit => {
      await act(async () => unit.focus());
      await act(async () => { unit.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      return container.querySelector(".fold-peek-card .fold-peek-role")?.textContent ?? null;
    };
    assert.equal(await peek(line), t("Dose"), "the written role shows on the line's evidence");
    await act(async () => { line.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.equal(await peek(other), null, "a line the model did not write has no role to name");
  } finally { await act(async () => root.unmount()); }
});

// UiFoldView:T11: the Memory fold button names a letter key like the C, T, E and P buttons beside it, and that key opens it.
test("the Memory fold tooltip names its own letter key, which opens it", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container), content = note(12);
  try {
    await act(async () => root.render(createElement(FoldView, {
      id: "doc-1", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
      stop: "key", setStop() {}, reportTooShort() {}, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks: createFoldMarks(),
      note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
      ladderModel: { offline: false, state: null, run: null, error: null },
    })));
    const recall = container.querySelector(".fold-recall-open");
    assert.ok(recall, "the Memory fold button is shown");
    assert.equal(recall.getAttribute("title"), t("Memory fold · Q"));
    assert.equal(recall.getAttribute("aria-keyshortcuts"), "Q");
    assert.equal(document.querySelector(".fold-recall"), null);
    await act(async () => container.querySelector(".fold-view").dispatchEvent(new window.KeyboardEvent("keydown", { key: "q", bubbles: true, cancelable: true })));
    assert.ok(document.querySelector(".fold-recall"), "Q opens the Memory fold");
  } finally { await act(async () => root.unmount()); }
});

// NEW-1: the share each stop keeps reaches the Layers panel as the slider shows it, so its hint never invents one.
test("Fold reports the slider's per-stop share and clears it when it closes", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container), content = note(12);
  const reports = [];
  try {
    await act(async () => root.render(createElement(FoldView, {
      id: "doc-1", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
      stop: "key", setStop() {}, reportTooShort() {}, reportPercents(percents) { reports.push(percents); }, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks: createFoldMarks(),
      note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
      ladderModel: { offline: false, state: null, run: null, error: null },
    })));
    const shown = [...container.querySelectorAll(".fold-stop[data-stop]:not([data-stop=estudio]) > small:not(.fold-ticks)")].map(small => Number.parseInt(small.textContent, 10));
    assert.equal(shown.length, 5);
    assert.deepEqual(reports.at(-1), shown);
  } finally { await act(async () => root.unmount()); }
  assert.equal(reports.at(-1), null);
});
