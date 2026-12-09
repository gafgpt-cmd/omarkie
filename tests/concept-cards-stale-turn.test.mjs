import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

process.env.OMARKIE_LANGUAGE = "en";

const previous = new Map(), requests = [];
let server, dom, ConceptCards, release, subscribed;
const catalog = new Promise(resolve => { release = resolve; });
const listening = new Promise(resolve => { subscribed = resolve; });

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div class='rich-document'><p>Insulin dosing basics</p></div><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  // The preload bridge: the concept catalog answers only when the test releases it; a term answers at once.
  window.desktop = {
    async glass(request) {
      requests.push(request);
      if (!request.term) { await catalog; return { ok: true, value: { terms: ["insulin"] } }; }
      return { ok: true, value: { definitions: [{ path: "Glossary.md", line: 1, element: "e1", definition: "A hormone." }], backlinks: [] } };
    },
    // The card subscribes to storage events in the same effect that binds its keydown listener.
    onGlassStorage() { subscribed(); return () => {}; },
  };
  window.Range.prototype.getBoundingClientRect = () => ({ left: 10, bottom: 20 });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage", "MutationObserver", "innerWidth", "innerHeight"]) expose(key, window[key]);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ ConceptCards } = await server.ssrLoadModule("/src/components/ConceptCards.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

test("a concept lookup overtaken by a newer one while the catalog loads shows nothing; the newer one opens the card", async t => {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => { root.unmount(); await wait(20); });
  root.render(createElement(ConceptCards, { vault: "/vault", note: "Note.md", async open() {}, error(message) { assert.fail(message); } }));
  await listening;
  document.getSelection().collapse(document.querySelector(".rich-document p").firstChild, 2);
  const ask = () => window.dispatchEvent(new window.KeyboardEvent("keydown", { altKey: true, code: "KeyD", key: "∂" }));
  ask();
  ask();
  release();
  for (let round = 0; round < 3000 && !document.querySelector(".concept-card"); round++) await wait(10);
  assert.equal(document.querySelector(".concept-card strong")?.textContent, "Insulin");
  assert.deepEqual(requests.filter(request => request.term).map(request => request.term), ["Insulin"], "only the newest lookup asks for the term");
});
