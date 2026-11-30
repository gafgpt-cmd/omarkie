import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, createRoot, dom, ArrowOverlay;
before(async () => {
  dom = new JSDOM("<!doctype html><body><div id='app'></div></body>", { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  window.Element.prototype.setPointerCapture = () => {};
  for (const key of Object.getOwnPropertyNames(window)) if (!(key in globalThis)) globalThis[key] = window[key];
  for (const key of ["window", "document", "navigator", "localStorage", "Event", "CustomEvent", "requestAnimationFrame", "cancelAnimationFrame"])
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // React DOM probes the page when it loads, so it is imported once the page exists.
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  ({ default: ArrowOverlay } = await server.ssrLoadModule("/src/components/ArrowOverlay.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
});

async function mount(element) {
  const host = dom.window.document.getElementById("app"), root = createRoot(host);
  await act(async () => root.render(element));
  return { root, render: next => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}
const settle = async () => { for (let turn = 0; turn < 4; turn += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); };

const arrow = { id: "a-1", from: { kind: "element", element: "e1" }, to: { kind: "element", element: "e2" }, style: "curved", color: "ink", head: "solid", label: "causes" };
const route = { id: "a-1", d: "M0 0 L10 10", from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, label: { x: 5, y: 5 }, head: "", filled: true };

async function editLabel(typed, key) {
  const updates = [];
  const { document, Event, KeyboardEvent, HTMLInputElement } = dom.window;
  const view = await mount(createElement(ArrowOverlay, { routes: [route], arrows: [arrow], selected: "a-1", view: { top: 0, height: 600, width: 800, page: 600 }, names: {},
    tool: false, style: "curved", color: "ink", scroller: document.body, hitTest: () => undefined, onCreate() {}, onSelect() {}, onDelete() {},
    onUpdate: (id, patch) => updates.push([id, patch]), onMissing() {} }));
  const input = document.querySelector("[data-arrow-label]");
  input.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, typed);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (key) await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  else await act(async () => input.blur());
  const shown = input.value, focused = document.activeElement === input;
  await view.unmount();
  return { updates, shown, focused };
}

test("Escape in the arrow label discards the edit instead of saving it", async () => {
  const { updates, shown, focused } = await editLabel("cuases", "Escape");
  assert.deepEqual(updates, []);
  assert.equal(shown, "causes");
  assert.equal(focused, false);
});

test("Enter and leaving the field each save the arrow label once", async () => {
  assert.deepEqual((await editLabel("leads to", "Enter")).updates, [["a-1", { label: "leads to" }]]);
  assert.deepEqual((await editLabel("leads to")).updates, [["a-1", { label: "leads to" }]]);
  assert.deepEqual((await editLabel("causes", "Enter")).updates, []);
});
