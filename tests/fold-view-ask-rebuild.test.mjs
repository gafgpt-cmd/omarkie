import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const borrowed = ["window", "document", "Node", "NodeFilter", "HTMLElement", "Element", "DocumentFragment", "Range", "Text",
  "getComputedStyle", "localStorage", "CSS", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "DOMRect", "SVGElement",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLImageElement", "DOMParser", "MutationObserver", "getSelection",
  "requestAnimationFrame", "cancelAnimationFrame"];
const stubbed = ["IntersectionObserver", "ResizeObserver", "matchMedia", "requestIdleCallback", "cancelIdleCallback", "scheduler", "IS_REACT_ACT_ENVIRONMENT"];
const previous = new Map();
let server, dom, FoldView, createFoldMarks;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  window.IntersectionObserver = window.ResizeObserver = Observer;
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  window.requestIdleCallback = () => 0;
  window.cancelIdleCallback = () => {};
  // A posted task runs before the act() that posted it returns: a fold build sliced across tasks is whole after each render.
  window.scheduler = { postTask: (run, { signal }) => Promise.resolve().then(() => { if (!signal.aborted) run(); }) };
  window.Element.prototype.animate = () => ({ cancel() {}, finished: Promise.resolve(), addEventListener() {} });
  window.Element.prototype.getAnimations = () => [];
  window.Element.prototype.scrollIntoView = () => {};
  window.document.elementFromPoint = () => null;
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

test("Fold stays open when the note shrinks under an open Why-this-line answer", async () => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  let stop = "full";
  const marks = createFoldMarks();
  const render = content => act(async () => root.render(createElement(FoldView, {
    id: "doc-1", title: "Note", name: "Note.md", memory: "Note.md", content, savedContent: content, saved: true,
    stop, setStop(next) { stop = next; }, close() {}, leave() {}, reveal() {}, start: { line: 1 }, marks,
    note: "Note.md", vault: null, canWrite: true, preferences: {}, out: () => null,
    reportTooShort() {}, ladderModel: { offline: false, state: null, run: null, error: null },
  })));
  try {
    await render(note(12));
    const units = [...container.querySelectorAll(".fold-unit")];
    assert.equal(units.length, 25, "a title, twelve headings and twelve paragraphs");
    const last = units.at(-1);
    assert.equal(last.dataset.line, String(note(12).trimEnd().split("\n").length));
    last.focus();
    await act(async () => { last.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); });
    assert.ok(container.querySelector(".fold-peek .fold-ask-card"), "? opens the Tutor answer on the focused line");

    // The note reloads from disk with fewer sections while the answer is open.
    try {
      await render(note(3));
    } catch (error) {
      assert.fail(`shrinking the note under an open answer crashed Fold: ${error instanceof Error ? error.message : String(error)}`);
    }
    assert.ok(container.querySelector("section.fold-view"), "the Fold view is still mounted");
    assert.equal(container.querySelectorAll(".fold-unit").length, 7, "a title, three headings and three paragraphs");
    assert.equal(container.querySelector(".fold-ask-card"), null, "the answer for a line that no longer exists is gone");
  } finally {
    await act(async () => root.unmount());
  }
});
