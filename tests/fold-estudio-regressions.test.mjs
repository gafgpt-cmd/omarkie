import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { mergeEstudio } from "../shared/fold-estudio.mjs";
import { weakSpots } from "../shared/fold-personal.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

// Estudio audit regressions (UiFoldStudy D1 D10 D13 S3 S4) on the rendered pane.
const borrowed = ["window", "document", "Node", "HTMLElement", "Element", "Text", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent",
  "getComputedStyle", "localStorage", "requestAnimationFrame", "cancelAnimationFrame", "SVGElement"];
const previous = new Map();
let server, dom, FoldEstudio, projectEstudio, t;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  // JSDOM lays nothing out, so scrollTop is a plain stored number here.
  const scrolled = new WeakMap();
  Object.defineProperty(window.Element.prototype, "scrollTop", { configurable: true,
    get() { return scrolled.get(this) ?? 0; }, set(value) { scrolled.set(this, value); } });
  for (const key of borrowed) {
    const value = key === "window" ? window : window[key];
    expose(key, typeof value === "function" && /^[a-z]/.test(key) ? value.bind(window) : value);
  }
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  expose("ResizeObserver", class { observe() {} disconnect() {} });
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ FoldEstudio, projectEstudio } = await server.ssrLoadModule("/src/components/fold/FoldEstudio.tsx"));
  ({ t } = await server.ssrLoadModule("/src/i18n.ts"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

const NOTE = "Give 30 mL/kg crystalloid in the first 3 h. Reassess after every bolus.\n";
const units = extractUnits(NOTE), [unit] = units;
const A = "Give 30 mL/kg crystalloid in the first 3 h.", B = "Reassess after every bolus.";
const quote = text => {
  const start = unit.text.indexOf(text);
  assert.notEqual(start, -1);
  return { elementId: unit.elementId, quote: text, sentence: 0, start, end: start + text.length };
};
const SHEET = mergeEstudio([{
  bloques: [{ kind: "tx", bullets: [{ text: "Crystalloid 30 mL/kg in 3 h", stars: 1, evidence: [quote(A)] }, { text: "Reassess after each bolus", stars: 1, evidence: [quote(B)] }] }],
  flujo: [{ title: "Fluids", nodes: [{ id: "a", text: "Not on diuretics", evidence: [quote(A)] }, { id: "b", text: "Reassess", evidence: [quote(B)] }], edges: [{ from: "a", to: "b" }] }],
  cards: [{ q: "Initial crystalloid dose?", a: "30 mL/kg", evidence: [quote(A)] }],
}]);

const personalOf = spots => ({ spots, doubts: [], carded: new Set(), leeches: new Set(), weak: new Map(), unread: new Set(), read() {}, grade() {} });
const studyOf = (sheet, state = {}) => ({
  state: { noteId: "n", running: false, stale: 0, sheetRevision: "r", chunks: [], route: { ready: true, egress: { destination: "PubMed" } },
    verificationUnavailable: sheet && !sheet.checks.lines ? "Off" : undefined, fold: sheet && { estudio: sheet, meta: { agent: "a", model: "m" } }, ...state },
  busy: !!state.running, error: null, supported: true, verification: null,
  async run() {}, async cancel() {}, async verify() {}, cancelVerification() {},
});

async function mount(t2, props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const { personal = personalOf([]), units: shown = units, ...rest } = props;
  const render = (sheet, state) => act(async () => root.render(createElement(FoldEstudio, {
    title: "Note", saved: true, note: "Note.md", vault: "vault", canWrite: true, reason: "", openFull() {}, reveal() {}, seekSource() {}, dragSource() {},
    ...rest, units: shown, personal, study: studyOf(sheet, state),
    projection: projectEstudio(sheet, shown, [], personal.spots.flatMap(spot => spot.evidence)),
  })));
  t2.after(async () => { await act(async () => root.unmount()); container.remove(); });
  return { container, render };
}
const triggerOf = (container, text) => [...container.querySelectorAll(".fold-estudio-trigger")].find(button => button.textContent.startsWith(text));

// The accessible name as a browser computes it for these buttons: aria-label wins, aria-hidden subtrees say nothing.
function accessibleName(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (node.getAttribute("aria-hidden") === "true") return "";
  if (node.hasAttribute("aria-label")) return ` ${node.getAttribute("aria-label")} `;
  return [...node.childNodes].map(accessibleName).join("");
}

test("D1: a quiz miss bolts only the fact it missed, not every fact citing the same paragraph", async t2 => {
  const spots = weakSpots({ units, misses: [{ id: "m", cue: "Initial dose?", answer: "30 mL/kg", count: 1, evidence: [{ elementId: unit.elementId, quote: A }] }] });
  const { container, render } = await mount(t2, { personal: personalOf(spots) });
  await render(SHEET);
  const missed = triggerOf(container, "Crystalloid 30 mL/kg in 3 h"), other = triggerOf(container, "Reassess after each bolus");
  assert.ok(missed.querySelector(".fold-estudio-weak"), "the missed fact shows ⚡");
  // Assertions compare plain values: a failing assert inspects its operands, and inspecting a JSDOM node walks the whole window.
  assert.ok(!other.querySelector(".fold-estudio-weak"), "a fact on other words of the same paragraph shows no ⚡");
  assert.ok(missed.querySelector(".fold-estudio-stars") && other.querySelector(".fold-estudio-stars"), "★ stay on both");
});

// ⚡ on the sheet itself, the Weak spots list left out (it repeats the miss).
const sheetBolts = container => [...container.querySelectorAll(".fold-estudio-grid .fold-estudio-trigger")]
  .filter(button => button.querySelector(".fold-estudio-weak")).map(button => button.textContent.replace(/\s+/gu, " ").trim());

test("D1: a missed table cell bolts that cell (and its row label citing it), not its sibling rows", async t2 => {
  const [table] = extractUnits("| Drug | Dose |\n|---|---|\n| Norepinephrine | 0.05 mcg/kg/min |\n| Vasopressin | 0.03 U/min |\n");
  const cell = text => {
    const { elementId } = table.cells.find(entry => entry.text === text);
    return { elementId, quote: text, sentence: 0, start: 0, end: text.length };
  };
  const sheet = mergeEstudio([{ vs: [{ title: "Pressors", columns: ["Dose"], rows: [
    { label: "Norepinephrine", stars: 1, cells: [{ text: "0.05 mcg/kg/min", evidence: [cell("0.05 mcg/kg/min")] }] },
    { label: "Vasopressin", stars: 1, cells: [{ text: "0.03 U/min", evidence: [cell("0.03 U/min")] }] },
  ] }] }]);
  // A quiz cell miss: the cell, then its row and column headers as context.
  const miss = { id: "m", cue: "Pressors · Norepinephrine · Dose", answer: "0.05 mcg/kg/min", count: 1,
    evidence: [cell("0.05 mcg/kg/min"), cell("Norepinephrine"), cell("Dose")].map(({ elementId, quote }) => ({ elementId, quote })) };
  const { container, render } = await mount(t2, { units: [table], personal: personalOf(weakSpots({ units: [table], misses: [miss] })) });
  await render(sheet);
  assert.equal(container.querySelectorAll("td .fold-estudio-weak").length, 1, "one cell bolted");
  assert.equal(sheetBolts(container).filter(text => text.startsWith("0.05")).length, 1, "the missed cell");
  assert.deepEqual(sheetBolts(container).filter(text => /0\.03|Vasopressin/.test(text)), [], "the sibling row stays unmarked");
  assert.equal(container.querySelectorAll(".fold-estudio-grid .fold-estudio-stars").length, 2, "★ stay on both rows");
});

test("D1: a miss quoting the fact in another Unicode form still bolts exactly that fact", async t2 => {
  const text = "Hipotensión refractaria tras 30 mL/kg. Reevaluar tras cada bolo.\n";
  const [para] = extractUnits(text), A = "Hipotensión refractaria tras 30 mL/kg.", B = "Reevaluar tras cada bolo.";
  const at = q => { const start = para.text.indexOf(q); return { elementId: para.elementId, quote: q, sentence: 0, start, end: start + q.length }; };
  const sheet = mergeEstudio([{ bloques: [{ kind: "tx", bullets: [{ text: "Hipotensión refractaria", stars: 1, evidence: [at(A)] }, { text: "Reevaluar", stars: 1, evidence: [at(B)] }] }] }]);
  const miss = { id: "m", cue: "¿Cuándo?", answer: "Hipotensión", count: 1, evidence: [{ elementId: para.elementId, quote: A.normalize("NFD") }] };
  const { container, render } = await mount(t2, { units: [para], personal: personalOf(weakSpots({ units: [para], misses: [miss] })) });
  await render(sheet);
  assert.deepEqual(sheetBolts(container), ["Hipotensión refractaria★"]);
});

test("D1: weak matching ignores Unicode form and whitespace, and takes one quote holding the other", async () => {
  const { isWeak, weakElements } = await server.ssrLoadModule("/shared/fold-personal.mjs");
  assert.equal(typeof isWeak, "function", "isWeak must be exported");
  const weak = weakElements([{ evidence: [{ elementId: "p", quote: "Hipotensión  refractaria\ntras 30 mL/kg." }] }]);
  const on = quote => isWeak(weak, { elementId: "p", quote });
  assert.equal(on("Hipotensión refractaria tras 30 mL/kg.".normalize("NFD")), true);
  assert.equal(on("refractaria tras 30 mL/kg"), true, "a fact on part of the missed words");
  assert.equal(on("Hipotensión refractaria tras 30 mL/kg. Reevaluar tras cada bolo."), true, "a fact holding the missed words");
  assert.equal(on("Reevaluar tras cada bolo."), false, "other words of the same paragraph");
  assert.equal(isWeak(weak, { elementId: "q", quote: "Hipotensión refractaria tras 30 mL/kg." }), false, "same words, other element");
});

test("D13: no study facts prints no stray 0 after the message", async t2 => {
  const { container, render } = await mount(t2, {});
  await render(mergeEstudio([{}]));
  const state = container.querySelector(".fold-estudio-state");
  assert.ok(state.textContent.includes(t("No study facts yet")));
  const digits = [...state.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && /\d/.test(node.nodeValue));
  assert.deepEqual(digits.map(node => node.nodeValue), []);
});

test("T13: an empty sheet does not display a successful 0/0 check", async t2 => {
  const { container, render } = await mount(t2, {});
  const badge = () => container.querySelector(".fold-estudio-badge").textContent;
  await render(mergeEstudio([{}]));
  assert.doesNotMatch(badge(), /[✓⚠] 0\/0/u);
  await render(mergeEstudio([{ checks: { dropped: [{ block: "numeros", evidence: [quote(A)] }] } }]));
  assert.match(badge(), /⚠ 0\/1/u);
  await render(SHEET);
  assert.ok(badge().includes(`✓ ${SHEET.checks.lines}/${SHEET.checks.lines}`));
});

test("S4: Flow has SVG links between its numbered keyboard-reachable steps", async t2 => {
  const { container, render } = await mount(t2, {});
  await render(SHEET);
  const step = container.querySelector(".fold-estudio-flow > li .fold-estudio-trigger");
  assert.equal(step.querySelector(".fold-estudio-node").textContent, "1", "the number still shows");
  assert.equal(accessibleName(step).trim(), "Not on diuretics");
  const connector = container.querySelector(".fold-estudio-diagram > svg path[data-edge]");
  assert.equal(connector?.getAttribute("data-edge"), "0-1", "the SVG draws the source-to-target link");
  const edge = container.querySelector('[data-fact="flow-0-edge-0-1"]');
  assert.match(accessibleName(edge).trim(), /^Not on diuretics → /);
});

test("A flow says in words where a step is missing, on the step and on its arrow, and opens the passage it stood on", async t2 => {
  const words = t("A step is missing here: read it in the note");
  const { container, render } = await mount(t2, {});
  const [flow] = SHEET.flujo;
  await render({ ...SHEET, flujo: [{ ...flow, nodes: [flow.nodes[0], { ...flow.nodes[1], text: "—?" }] }] });
  assert.equal(accessibleName(container.querySelector('[data-fact="flow-0-node-b"]')).trim(), words);
  assert.equal(accessibleName(container.querySelector('[data-fact="flow-0-edge-0-1"]')).trim(), `Not on diuretics → ${words}`);
  assert.ok(!container.querySelector(".fold-estudio-diagram").textContent.includes("—?"));
  assert.ok(![...container.querySelectorAll("button")].some(button => button.textContent === t("Start case")), "a case cannot be played through a missing step");
});

test("T4: only the first evidence link advertises and matches the keyboard jump", async t2 => {
  const shown = extractUnits(`${A}\n\n${B}\n`);
  const evidence = shown.map(({ elementId, text }) => ({ elementId, quote: text, sentence: 0, start: 0, end: text.length }));
  const sheet = mergeEstudio([{ vs: [{ title: "Fluids", columns: ["Action"], rows: [
    { label: "After the dose", stars: 0, cells: [{ text: B, evidence }] },
    { label: "Initial dose", stars: 0, cells: [{ text: A, evidence: [evidence[0]] }] },
  ] }] }]);
  const jumps = [];
  const { container, render } = await mount(t2, { units: shown, reveal(line) { jumps.push(line); } });
  await render(sheet);
  const cell = container.querySelector("td .fold-estudio-trigger");
  assert.ok(cell, "the two-row comparison renders");
  await act(async () => cell.click());
  const links = [...cell.parentElement.querySelectorAll(".fold-estudio-evidence button")];
  assert.equal(links.length, 2);
  assert.deepEqual(links.map(link => link.textContent.includes("⇧↵")), [true, false]);
  assert.deepEqual(links.map(link => link.parentElement.querySelector("q").textContent), [B, A]);
  await act(async () => cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true })));
  await act(async () => links[0].click());
  assert.deepEqual(jumps, [3, 3]);
});

test("What a sheet leaves out is one row per part of the note, and each quote is one press from its source", async t2 => {
  const shown = extractUnits(`## Fluids\n\n${A}\n\n${B}\n\n## Doses\n\n${A}\n`), lines = shown.filter(unit => unit.kind !== "heading");
  const dropped = lines.map(({ elementId, text }) => ({ block: "bloques", evidence: [{ elementId, quote: text, sentence: 0, start: 0, end: text.length }] }));
  const { container, render } = await mount(t2, { units: shown });
  await render({ ...SHEET, checks: { ...SHEET.checks, dropped } });
  const rows = [...container.querySelectorAll("[data-fact^='left-']")];
  assert.deepEqual(rows.map(row => row.textContent), ["Fluids (2)", "Doses (1)"]);
  const row = rows[0].matches("button") ? rows[0] : rows[0].querySelector("button");
  await act(async () => row.click());
  assert.deepEqual([...container.querySelectorAll(".fold-estudio-evidence q")].map(quote => quote.textContent), [A, B]);
});

test("A long note's sheet says when a model is choosing, and offers to ask again when none has", async t2 => {
  const { container, render } = await mount(t2, {});
  const texts = () => container.querySelector(".fold-estudio-state").textContent;
  const buttons = () => [...container.querySelectorAll(".fold-estudio-state button")].map(button => button.textContent);
  await render(SHEET, { running: true, choosing: true });
  assert.ok(texts().includes(t("Choosing what stays on the sheet…")));
  assert.deepEqual(buttons(), [t("Cancel")]);
  await render(SHEET, { unchosen: true });
  assert.ok(texts().includes(t("Picked by stars. A model has not chosen yet.")));
  assert.deepEqual(buttons(), [t("Update study sheet")]);
  await render(SHEET, {});
  assert.ok(!texts().includes(t("Picked by stars. A model has not chosen yet.")));
  assert.deepEqual(buttons(), []);
});

test("D10: Enter on a card's Accept keeps focus on that card's Accepted, not the page body", async t2 => {
  window.desktop = { glass: async () => ({ ok: true }) };
  t2.after(() => { delete window.desktop; });
  const { container, render } = await mount(t2, {});
  await render(SHEET);
  const card = container.querySelector(".fold-estudio-card");
  const accept = card.querySelector(":scope > button");
  accept.focus();
  await act(async () => accept.click());
  const focused = document.activeElement;
  assert.ok(focused !== document.body, "focus left for the page body");
  assert.ok(focused?.parentElement === card, "focus stays in the accepted card");
  assert.equal(focused.textContent, t("Accepted"));
});

// JSDOM lays nothing out: here every block of the sheet is 300 px tall and the pane as tall as the test says, so the
// sheet splits into screens. Observers fire when the test resizes the pane, and once for each new one, as in a browser.
// Call it after mount(): cleanups run in the order they were added, and the pane unmounts with this layout still in place.
function layout(t2, height) {
  const observers = new Set(), { prototype } = window.Element;
  const saved = [[globalThis, "ResizeObserver"], [prototype, "clientHeight"], [prototype, "getBoundingClientRect"], [document, "fonts"]]
    .map(([owner, key]) => [owner, key, Object.getOwnPropertyDescriptor(owner, key)]);
  t2.after(() => { for (const [owner, key, descriptor] of saved) { if (descriptor) Object.defineProperty(owner, key, descriptor); else delete owner[key]; } });
  const define = (owner, key, descriptor) => Object.defineProperty(owner, key, { configurable: true, ...descriptor });
  define(globalThis, "ResizeObserver", { writable: true, value: class {
    constructor(callback) { this.callback = callback; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  } });
  define(prototype, "clientHeight", { get() { return this.classList.contains("fold-estudio-pane") ? height : 0; } });
  define(prototype, "getBoundingClientRect", { value() { return { top: 0, left: 0, width: 0, height: this.classList.contains("fold-estudio-block") ? 300 : 0 }; } });
  define(document, "fonts", { value: { status: "loaded", addEventListener() {}, removeEventListener() {} } });
  async function settle(fired = new Set()) {
    for (let next; (next = [...observers].filter(observer => !fired.has(observer))).length;) {
      await act(async () => { for (const observer of next) { fired.add(observer); observer.callback(); } });
    }
  }
  return { settle, resize(value) { height = value; return settle(); } };
}
const screenOf = element => element?.closest("[data-estudio-screen]")?.dataset.estudioScreen;

test("a pane resize that splits the sheet again keeps focus on the same control of a later screen", async t2 => {
  const spots = weakSpots({ units, misses: [{ id: "m", cue: "Initial dose?", answer: "30 mL/kg", count: 1, evidence: [{ elementId: unit.elementId, quote: A }] }] });
  window.desktop = { glass: async () => ({ ok: true, value: { created: true } }) };
  t2.after(() => { delete window.desktop; });
  const { container, render } = await mount(t2, { personal: personalOf(spots) });
  const { settle, resize } = layout(t2, 500);
  await render(SHEET);
  await settle();
  const controls = {
    "a fact": () => triggerOf(container, "Reassess after each bolus"),
    "a card's Accept": () => container.querySelector("[data-estudio-screen] .fold-estudio-card > button"),
    "Accept all": () => container.querySelector(".fold-estudio-cards .fold-estudio-card-actions button"),
    "the Study cards heading": () => container.querySelector(".fold-estudio-cards h3"),
  };
  let height = 500;
  for (const [name, find] of Object.entries(controls)) {
    const before = find();
    assert.ok(Number(screenOf(before)) > 1, `${name} starts on a later screen`);
    before.focus();
    assert.ok(document.activeElement === before, `${name} takes focus`);
    await resize(height -= 10);
    assert.ok(find() !== before && screenOf(find()), `${name} was built again by the new split`);
    assert.ok(document.activeElement === find(), `${name} keeps focus`);
  }
  // Focus outside the sheet's screens is never pulled into them.
  const wide = [...container.querySelectorAll("button")].find(button => button.textContent === t("Wide"));
  wide.focus();
  await resize(height - 10);
  assert.ok(document.activeElement === wide, "a control outside the split keeps focus");
  document.activeElement.blur();
  await resize(height - 20);
  assert.ok(document.activeElement === document.body, "a split takes no focus when nothing had it");
});

for (const moment of ["while the card is saved", "after the card is accepted"]) {
  test(`Enter on Accept keeps focus on that card's Accepted when the sheet splits again ${moment}`, async t2 => {
    let save;
    window.desktop = { glass: () => new Promise(resolve => { save = () => resolve({ ok: true, value: { created: true } }); }) };
    t2.after(() => { delete window.desktop; });
    const { container, render } = await mount(t2, {});
    const { settle, resize } = layout(t2, 500);
    await render(SHEET);
    await settle();
    const card = () => container.querySelector(".fold-estudio-card");
    const before = card(), accept = before.querySelector(":scope > button");
    assert.ok(Number(screenOf(before)) > 1, "the card starts on a later screen");
    accept.focus();
    await act(async () => accept.click());
    if (moment === "while the card is saved") {
      // Chromium drops focus from a control that turns disabled; JSDOM keeps it there.
      assert.ok(accept.disabled, "Accept waits for the save");
      accept.blur();
      await resize(480);
      await act(async () => save());
    } else {
      await act(async () => save());
      assert.equal(document.activeElement?.textContent, t("Accepted"));
      await resize(480);
    }
    assert.ok(card() !== before && screenOf(card()), "the card was built again by the new split");
    assert.equal(document.activeElement?.textContent, t("Accepted"));
    assert.ok(document.activeElement.parentElement === card(), "focus stays in the accepted card");
  });
}

test("D14: accepting the last existing card clears the count and keeps focus in Study cards", async t2 => {
  window.desktop = { glass: async () => ({ ok: true, value: { created: false, resumed: false } }) };
  t2.after(() => { delete window.desktop; });
  const { container, render } = await mount(t2, {});
  await render(SHEET);
  const section = container.querySelector(".fold-estudio-cards");
  const acceptAll = section.querySelector(".fold-estudio-card-actions button");
  acceptAll.focus();
  await act(async () => acceptAll.click());
  assert.equal(section.querySelector(".fold-estudio-card-actions button"), null);
  assert.equal(section.querySelector("h3").textContent, `${t("Study cards")} (1)`);
  assert.equal(document.activeElement?.tagName, "H3", "focus returns to the Study cards heading, not the page");
  assert.equal(document.activeElement.textContent, `${t("Study cards")} (1)`);
});

test("Undo acceptance suspends only the cards this action added and permits accepting them again", async t2 => {
  const calls = [];
  let suspended = false, created = false;
  window.desktop = { glass: async request => {
    calls.push(request);
    if (request.suspended === true) { suspended = true; return { ok: true, value: { created: false } }; }
    const value = { created: !created, resumed: suspended };
    created = true; suspended = false;
    return { ok: true, value };
  } };
  t2.after(() => { delete window.desktop; });
  const { container, render } = await mount(t2, {});
  await render(SHEET);
  const undo = () => [...container.querySelectorAll("button")].find(button => button.textContent === t("Undo"));
  const accept = () => container.querySelector(".fold-estudio-card > button");
  await act(async () => accept().click());
  assert.ok(undo(), "new acceptance exposes Undo");
  await act(async () => undo().click());
  assert.equal(suspended, true);
  assert.ok(accept(), "the proposal can be accepted again");
  await act(async () => accept().click());
  assert.ok(undo(), "resuming the card is reversible too");
  assert.equal(calls[0].magnet, calls[1].magnet);
  assert.equal(calls[1].magnet, calls[2].magnet);
  assert.equal(calls[1].suspended, true);
  assert.equal(calls[2].suspended, false);
});

test("accepting an existing review card never offers to undo someone else's history", async t2 => {
  window.desktop = { glass: async () => ({ ok: true, value: { created: false, resumed: false } }) };
  t2.after(() => { delete window.desktop; });
  const { container, render } = await mount(t2, {});
  await render(SHEET);
  await act(async () => container.querySelector(".fold-estudio-card > button").click());
  assert.equal([...container.querySelectorAll(".fold-estudio-card-actions button")].some(button => button.textContent === t("Undo")), false);
});

test("a weak-spot review card still says Accepted after its saved card index is reloaded", async t2 => {
  const calls = [];
  window.desktop = { glass: async request => { calls.push(request); return { ok: true, value: { created: true } }; } };
  t2.after(() => { delete window.desktop; });
  const spots = weakSpots({ units, misses: [{ id: "m", cue: "Initial dose?", answer: "30 mL/kg", count: 1,
    evidence: [{ elementId: unit.elementId, quote: A }] }] });
  const first = await mount(t2, { personal: personalOf(spots) });
  await first.render(SHEET);
  await act(async () => first.container.querySelector(".fold-estudio-weak-list .fold-estudio-card > button").click());
  const personal = { ...personalOf(spots), carded: new Set(calls.map(request => request.magnet)) };
  const reopened = await mount(t2, { personal });
  await reopened.render(SHEET);
  const row = reopened.container.querySelector(".fold-estudio-weak-list .fold-estudio-card");
  assert.equal(row.querySelector(":scope > small:last-child")?.textContent, t("Accepted"));
  assert.equal(row.querySelectorAll(":scope > button").length, 0, "a saved card is not offered for acceptance again");
});

test("S3: Shift+Enter to the editor and back restores the pane's scroll and the focused cell", async t2 => {
  let resume;
  const first = await mount(t2, { reveal(line, y, back) { resume = back; } });
  await first.render(SHEET);
  const pane = first.container.querySelector(".fold-estudio-pane"), cell = triggerOf(first.container, "Reassess after each bolus");
  pane.scrollTop = 507.5;
  cell.focus();
  await act(async () => cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true })));
  assert.ok(resume, "the jump hands the fold a resume point");

  // The fold reopens: the sheet arrives after the pane mounts.
  const back = await mount(t2, { resumeCase: resume });
  await back.render(null);
  await back.render(SHEET);
  assert.equal(back.container.querySelector(".fold-estudio-pane").scrollTop, 507.5);
  assert.ok(document.activeElement === triggerOf(back.container, "Reassess after each bolus"), "the cell that jumped is focused again");
});
