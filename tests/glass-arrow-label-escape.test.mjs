import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, createRoot, dom, ArrowRow;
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
  ({ ArrowRow } = await server.ssrLoadModule("/src/components/ArrowOverlay.tsx"));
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

const arrow = { id: "a-1", from: { kind: "element", element: "e1" }, to: { kind: "element", element: "e2" }, style: "curved", color: "ink", head: "solid", label: "causes" };

async function editLabel(typed, key) {
  const updates = [];
  const { document, Event, KeyboardEvent, HTMLInputElement } = dom.window;
  // The page applies a label as soon as it is sent, so leaving the row afterwards has nothing left to save.
  function Page() {
    const [picked, setPicked] = useState(arrow);
    return createElement(ArrowRow, { arrow: picked, next: { style: "curved", color: "ink", head: "solid" }, box: null, onNext() {}, onDelete() {}, onClose() {}, onXray() {},
      onUpdate: (id, patch) => { updates.push([id, patch]); setPicked(current => ({ ...current, ...patch })); } });
  }
  const view = await mount(createElement(Page));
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
