import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";

const borrowed = ["window", "document", "navigator", "Node", "NodeFilter", "HTMLElement", "Element", "DocumentFragment", "Range", "Text",
  "getComputedStyle", "localStorage", "CSS", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "DOMRect", "SVGElement",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLImageElement", "HTMLDialogElement", "HTMLTableCellElement", "HTMLTableRowElement", "DOMParser", "MutationObserver", "getSelection",
  "requestAnimationFrame", "cancelAnimationFrame", "Worker", "IntersectionObserver", "ResizeObserver", "matchMedia", "requestIdleCallback", "cancelIdleCallback", "scheduler"];
const previous = new Map(), pending = new Set();
let server, dom, FoldView, createFoldMarks, t, service;

// Only browser primitives are supplied by JSDOM. Every desktop.glass call executes the real disk-backed service and FSRS.
function glass(input) {
  const request = service.request(input).then(value => ({ ok: true, value }), error => ({ ok: false, error: error.message }));
  pending.add(request);
  void request.finally(() => pending.delete(request));
  return request;
}
async function drain() { while (pending.size) await Promise.all([...pending]); }
function expose(key, value) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  window.IntersectionObserver = window.ResizeObserver = Observer;
  window.Worker = class { postMessage() {} addEventListener() {} removeEventListener() {} terminate() {} };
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
  window.desktop = { glass };
  for (const key of borrowed) {
    const value = key === "window" ? window : window[key];
    expose(key, typeof value === "function" && /^[a-z]/u.test(key) ? value.bind(window) : value);
  }
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({ configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
  FoldView = (await server.ssrLoadModule("/src/components/fold/FoldView.tsx")).default;
  ({ createFoldMarks } = await server.ssrLoadModule("/src/components/fold/fold-marks.ts"));
  ({ t } = await server.ssrLoadModule("/src/i18n.ts"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

test("Recall Accept persists a real FSRS card whose reviewed lapse returns as a source-local Fold weak spot", async () => {
  const rootDirectory = await mkdtemp(path.join(tmpdir(), "omarkie-recall-lifecycle-"));
  const vault = path.join(rootDirectory, "vault"), appData = path.join(rootDirectory, "app-data");
  await mkdir(vault); await mkdir(appData);
  const paragraph = "Keep the upper gate closed before draining the chamber. Inspect the lower gate and record the water level. Wait 5 min before opening the lower gate.";
  const content = ["# Canal", `## Upper gate\n\n${paragraph}`, ...Array.from({ length: 11 }, (_, index) =>
    `## Chamber ${index + 1}\n\nThe keeper checks chamber ${index + 1} before a crossing. A second inspection records the water level. The final inspection checks the gate before departure.`)].join("\n\n") + "\n";
  const note = "canal.md", noteFile = path.join(vault, note);
  await writeFile(noteFile, content);
  let now = Date.parse("2026-01-01T00:00:00.000Z"), root;
  const openService = () => new GlassService({ root: vault, appData, device: "recall-lifecycle", now: () => now, language: "en" }).open();
  const { createRoot } = await import("react-dom/client"), { flushSync } = await import("react-dom");
  const container = document.getElementById("root");
  const showFold = async () => {
    root = createRoot(container);
    await act(async () => {
      flushSync(() => root.render(createElement(FoldView, { id: "canal", title: "Canal", name: note, memory: note,
        content, savedContent: content, saved: true, stop: "full", setStop() {}, close() {}, leave() {}, reveal() {},
        start: { line: 1 }, marks: createFoldMarks(), note, vault, canWrite: true, preferences: {}, out: () => null,
        reportTooShort() {}, ladderModel: { offline: false, state: null, run: null, error: null } })));
      await drain();
    });
  };
  const leaveFold = async () => { if (root) { await act(async () => { root.unmount(); await drain(); }); root = null; } };
  const press = async button => {
    assert.ok(button, "the real rendered action exists");
    await act(async () => { button.click(); await drain(); });
  };
  try {
    service = await openService();
    await showFold();
    assert.equal(container.querySelectorAll(".fold-weak").length, 0);
    await press(container.querySelector(".fold-actions-toggle"));
    await press(container.querySelector(".fold-recall-toggle"));
    const dialog = document.querySelector(".fold-recall");
    assert.ok(dialog);
    const action = key => [...dialog.querySelectorAll("button")].find(button => button.textContent === t(key));
    assert.ok(dialog.querySelector(".exam-answer").textContent.includes("Wait 5 min before opening the lower gate."));
    await press(action("I don’t know"));
    await press(action("Make card"));
    await press(action("Accept"));
    assert.ok([...dialog.querySelectorAll('[role="status"]')].some(status => status.textContent === t("Accepted")));

    const accepted = await service.request({ action: "srs-note", note });
    assert.equal(accepted.cards.length, 1, "Accept created a persistent card, not merely an accepted badge");
    const card = accepted.cards[0];
    assert.ok(card.back.includes("Wait 5 min before opening the lower gate."));
    assert.match(card.source, /^estudio:/u);
    assert.equal(card.lapses, 0);
    assert.equal(card.last, null);
    assert.equal(container.querySelectorAll(".fold-weak").length, 0, "creating a card alone is not a fabricated lapse");
    await leaveFold();

    // Easy graduates the new card; Again at its actual due date creates a real FSRS review-state lapse.
    const learned = await window.desktop.glass({ action: "srs-review", id: card.id, grade: "easy", durationMs: 1400 });
    assert.equal(learned.ok, true);
    assert.equal(learned.value.card.state, "review");
    assert.equal(learned.value.card.reps, 1);
    now = Date.parse(learned.value.card.due) + 1000;
    const forgotten = await window.desktop.glass({ action: "srs-review", id: card.id, grade: "again", durationMs: 2100 });
    assert.equal(forgotten.ok, true);
    assert.equal(forgotten.value.card.reps, 2);
    assert.equal(forgotten.value.card.lapses, 1);
    const journal = (await readFile(service.studyFile(), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(journal.filter(record => record.op === "review").map(({ id, rating, durationMs }) => ({ id, rating, durationMs })), [
      { id: card.id, rating: "easy", durationMs: 1400 }, { id: card.id, rating: "again", durationMs: 2100 },
    ]);
    await service.close();
    service = await openService();
    const persisted = await service.request({ action: "srs-note", note });
    assert.equal(persisted.cards.length, 1);
    assert.equal(persisted.cards[0].id, card.id);
    assert.equal(persisted.cards[0].lapses, 1);
    assert.equal(persisted.cards[0].again, 1);
    assert.equal(persisted.cards[0].last, "again");

    await showFold();
    const bolts = [...container.querySelectorAll(".fold-weak")];
    assert.equal(bolts.length, 1, "returning to Fold loads the persisted lapse through usePersonal");
    const sourceLine = content.split("\n").findIndex(line => line === paragraph) + 1;
    assert.equal(Number(bolts[0].closest(".fold-unit").dataset.line), sourceLine, "the accepted evidence resolves to its author paragraph, not another section");
    assert.equal(bolts[0].getAttribute("aria-label"), t("Weak spot: you forgot this {{count}} times", { count: 1 }));
    assert.equal(await readFile(noteFile, "utf8"), content, "Recall and FSRS never rewrite the author note");
  } finally {
    await leaveFold();
    await service?.close();
    service = null;
    await rm(rootDirectory, { recursive: true, force: true });
  }
});

test("Fold actions disclose live Corte and Handout without adding slider stops or stealing Escape", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  const desktop = window.desktop, marks = createFoldMarks();
  const content = ["# Canal", ...Array.from({ length: 12 }, (_, index) =>
    `## Gate ${index}\n\nThe keeper checks the gate before crossing. Record the water level after each crossing. Wait for the exit light before opening the gate.`)].join("\n\n");
  let closes = 0, stop = "key";
  const render = () => act(async () => root.render(createElement(FoldView, { id: "canal", title: "Canal", name: "canal.md", memory: "canal.md",
    content, savedContent: content, saved: true, stop, setStop(next) { stop = next; }, close() { closes++; }, leave() {}, reveal() {},
    start: { line: 1 }, marks, note: "canal.md", vault: null, canWrite: true, preferences: {}, out: () => null,
    reportTooShort() {}, ladderModel: { offline: false, state: null, run: null, error: null } })));
  const press = (target, key) => act(async () => target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  const click = target => act(async () => { target.focus(); target.click(); });
  try {
    delete window.desktop;
    await render();
    const track = container.querySelector('[role="slider"]'), trigger = container.querySelector(".fold-actions-toggle");
    const panel = document.getElementById(trigger.getAttribute("aria-controls"));
    const cut = panel.querySelector(".fold-cut-toggle"), handout = panel.querySelector('[aria-keyshortcuts="P"]');
    assert.deepEqual([...track.querySelectorAll("[data-stop]")].map(element => element.dataset.stop), ["full", "brief", "key", "takeaway", "topic", "estudio"]);
    assert.equal(track.querySelector(".fold-gap")?.nextElementSibling.dataset.stop, "estudio");
    assert.equal(panel.hidden, true);
    assert.equal(cut.disabled, false);
    await click(trigger);
    await act(async () => cut.focus());
    await press(cut, "Escape");
    assert.equal(panel.hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.equal(closes, 0, "Escape dismisses actions before leaving Fold");

    await click(trigger);
    await act(async () => track.focus());
    assert.equal(panel.hidden, true, "Tabbing out dismisses without taking focus back");
    assert.equal(document.activeElement, track);

    await click(trigger);
    await click(cut);
    assert.equal(panel.hidden, true);
    const handle = container.querySelector("[data-compare-handle]");
    assert.ok(handle, "Corte actually opens the compare divider");
    await act(async () => new Promise(resolve => window.requestAnimationFrame(resolve)));
    assert.equal(document.activeElement, handle, "Corte moves focus to its divider on the next frame");
    await press(track, "Home");
    await render();
    await click(trigger);
    assert.equal(cut.disabled, true, "Corte cannot compare Full against itself");
    await click(handout);
    const dialog = document.querySelector(".fold-patient");
    assert.ok(dialog?.open);
    assert.equal(panel.hidden, true);
    await act(async () => {
      dialog.dispatchEvent(new window.Event("cancel", { cancelable: true }));
    });
    await act(async () => new Promise(resolve => window.requestAnimationFrame(resolve)));
    assert.equal(document.querySelector(".fold-patient"), null);
    assert.equal(document.activeElement, trigger, "closing the dialog returns to the visible disclosure");
  } finally {
    await act(async () => root.unmount());
    window.desktop = desktop;
  }
});
