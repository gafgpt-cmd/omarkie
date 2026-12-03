import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const borrowed = ["window", "document", "Node", "Element", "HTMLElement", "HTMLImageElement", "DocumentFragment", "localStorage"];
const previous = new Map();
let server, dom, diffHtml;

before(async () => {
  dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
  for (const key of borrowed) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  }
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ diffHtml } = await server.ssrLoadModule("/src/components/fold/edition.ts"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

function parse(html) {
  const box = document.createElement("div");
  box.innerHTML = html;
  const texts = name => [...box.querySelectorAll(name)].map(node => node.textContent);
  return { text: box.textContent.replace(/\s+/g, " ").trim(), ins: texts("ins"), del: texts("del") };
}

test("Nueva edición marks a run of new words as one insertion", () => {
  const view = parse(diffHtml("alpha brand new words omega", "alpha omega", "doc"));
  assert.deepEqual(view.ins, ["brand new words"]);
  assert.deepEqual(view.del, []);
  assert.equal(view.text, "alpha brand new words omega");
});

test("Nueva edición keeps separate runs of new words as separate insertions", () => {
  const view = parse(diffHtml("alpha one two beta three four omega", "alpha beta omega", "doc"));
  assert.deepEqual(view.ins, ["one two", "three four"]);
  assert.equal(view.text, "alpha one two beta three four omega");
});

test("Nueva edición shows a changed number as the old one struck beside the new one", () => {
  const view = parse(diffHtml("Give 80 mg now", "Give 40 mg now", "doc"));
  assert.deepEqual(view.ins, ["80"]);
  assert.deepEqual(view.del, ["40"]);
});

test("Nueva edición does not join new words across paragraphs", () => {
  const view = parse(diffHtml("alpha fresh\n\nwords omega", "alpha\n\nomega", "doc"));
  assert.deepEqual(view.ins, ["fresh", "words"]);
});
