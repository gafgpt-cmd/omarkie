import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

process.env.OMARKIE_LANGUAGE = "en";

const previous = new Map();
let server, dom, CalcCardBody;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage", "MutationObserver"]) expose(key, dom.window[key]);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ CalcCardBody } = await server.ssrLoadModule("/src/components/GlassLiveCard.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

const card = { id: "dose", card: "calc", title: "Weight", formula: "weight * 2", unit: "kg", precision: 0, citation: "Synthetic §1", inputs: [{ key: "weight", label: "Weight", unit: "kg", min: 0, max: 200 }] };
const state = () => document.querySelector("[data-card-result]")?.getAttribute("data-card-result-state");
// The card evaluates on its own timer after each change; wait until it shows the expected state.
async function until(expected) {
  for (let round = 0; round < 1000 && state() !== expected; round++) await wait(10);
  assert.equal(state(), expected);
}

test("a calculator card evaluates once every input is filled and clears when one is emptied again", async t => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => { root.unmount(); await wait(20); });
  const show = values => root.render(createElement(CalcCardBody, { card, values, onChange() {} }));
  show({ weight: "70" });
  await until("ok");
  assert.equal(document.querySelector("[data-card-value]").textContent, "140");
  // An input missing from the values counts as empty, like one holding only spaces.
  show({});
  await until("empty");
  show({ weight: "35" });
  await until("ok");
  show({ weight: "  " });
  await until("empty");
});
