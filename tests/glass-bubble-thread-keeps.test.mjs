import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";
import { markdownElements } from "../shared/element-model.mjs";

// The real comment bubbles over a jsdom page, talking to a real Glass service in a temp vault.
const note = "note.md";
let server, createRoot, BubbleLayer, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-glass-bubble-"));
  dom = new JSDOM("<!doctype html><body><div id='scroller'><div id='page' class='rich-document'></div></div><div id='app'></div></body>",
    { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer;
  window.Element.prototype.scrollIntoView = () => {};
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
  ({ default: BubbleLayer } = await server.ssrLoadModule("/src/components/BubbleLayer.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  if (top) await rm(top, { recursive: true, force: true });
});

// Quiet means no Glass request in flight for several timer turns in a row, however slow the disk is.
let inFlight = 0;
async function tracked(work) {
  inFlight += 1;
  try { return await work(); } finally { inFlight -= 1; }
}
async function settle() {
  for (let quiet = 0, turns = 0; quiet < 6 && turns < 2000; turns += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    quiet = inFlight ? 0 : quiet + 1;
  }
}

function pageOf(paragraphs) {
  let text = "", line = 1;
  const nodes = [], headings = [];
  for (const [index, source] of paragraphs.entries()) {
    const heading = /^(#+)\s+(.*)$/u.exec(source);
    nodes.push({ id: `block-${index + 1}`, from: text.length, to: text.length + source.length, source, kind: heading ? "heading" : "paragraph", line });
    if (heading) headings.push({ line, level: heading[1].length, text: heading[2], id: `h-${line}` });
    text += `${source}\n\n`;
    line += 2;
  }
  return { text, nodes, headings, from: 0, to: 0, index: 0 };
}

async function vaultOf(name, paragraphs) {
  const vault = path.join(top, name, "vault"), data = path.join(top, name, "data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(vault, note), pageOf(paragraphs).text);
  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open({ passive: false });
  return { vault, service, request: input => service.request({ note, ...input }) };
}


const paragraphs = ["# Dose", "Give 5 mg of the drug every eight hours until review.", "Stop when the rash appears."];

async function openBubbles(store, live) {
  const { window } = dom, context = pageOf(paragraphs), page = window.document.getElementById("page");
  page.replaceChildren(...context.nodes.map(node => {
    const element = window.document.createElement(node.kind === "heading" ? "h1" : "p");
    Object.assign(element.dataset, { cid: node.id, line: String(node.line), kind: node.kind });
    element.textContent = node.source.replace(/^#+\s+/u, "");
    return element;
  }));
  window.desktop = { glass: request => tracked(async () => {
    try { return { ok: true, value: await store.service.request(request) }; }
    catch (error) { return { ok: false, error: error.message }; }
  }) };
  const editor = () => ({ readingContext: () => context });
  const root = createRoot(window.document.getElementById("app"));
  const listed = () => tracked(async () => (await store.request({ action: "list" })).magnets);
  let magnets = await listed();
  const render = () => act(async () => root.render(createElement(BubbleLayer, { root: page, editor, note, live, pin: async () => true, magnets,
    reload: async () => { magnets = await listed(); await render(); } })));
  await render();
  await settle();
  const body = window.document.body;
  const click = async selector => { await act(async () => body.querySelector(selector).click()); await settle(); };
  return {
    settle, click, listed,
    count: selector => body.querySelectorAll(selector).length,
    text: selector => body.querySelector(selector)?.textContent,
    attribute: (selector, name) => body.querySelector(selector)?.getAttribute(name),
    type: async words => {
      const area = body.querySelector(".bubble-question textarea");
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(area, words);
        area.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    close: () => act(async () => root.unmount()),
  };
}

async function bubbleWith(store, thread) {
  const element = markdownElements(pageOf(paragraphs).text).find(item => item.line === 3);
  await store.request({ action: "add", magnet: "b-1", anchor: { landmarks: [{ kind: "block", block: paragraphs[1], headings: ["Dose"], line: 3 }] },
    fields: { kind: "comment", text: thread.at(-1)?.text ?? "", element: element.id, elementKind: element.kind, line: 3, headings: ["Dose"], thread, marked: false } });
}
const entry = (role, text, minute) => ({ role, text, at: `2026-11-25T10:${String(minute % 60).padStart(2, "0")}:00.000Z` });

test("a full comment thread stays on the page when one more comment is added", async t => {
  const store = await vaultOf("cap", paragraphs);
  t.after(() => store.service.close());
  // The bubble shows at most 100 entries; this one is full.
  await bubbleWith(store, Array.from({ length: 100 }, (_, index) => entry("you", `comment ${index + 1}`, index)));
  const page = await openBubbles(store);
  t.after(() => page.close());
  assert.equal(page.text('[data-bubble="b-1"] small'), "100");

  await page.click('[data-bubble="b-1"]');
  await page.type("one more comment");
  await page.click("[data-bubble-comment]");

  assert.equal(page.count('[data-bubble="b-1"]'), 1, "the bubble is still on the page");
  const thread = (await page.listed()).find(magnet => magnet.id === "b-1").fields.thread;
  assert.equal(thread.length, 100, "the oldest entry makes room");
  assert.equal(thread.at(-1).text, "one more comment");
  assert.equal(thread[0].text, "comment 2");
});

test("a star given while the agent is answering is kept when the answer arrives", async t => {
  const store = await vaultOf("star", paragraphs);
  t.after(() => store.service.close());
  await bubbleWith(store, [entry("you", "first comment", 0)]);
  let answer;
  const live = { problem: "", send: () => new Promise(resolve => { answer = resolve; }) };
  const page = await openBubbles(store, live);
  t.after(() => page.close());

  await page.click('[data-bubble="b-1"]');
  await page.type("Why every eight hours?");
  await page.click("[data-bubble-send]");
  assert.equal(typeof answer, "function", "the question went to the agent");
  await page.click("[data-bubble-mark]");
  assert.equal(page.attribute("[data-bubble-mark]", "aria-pressed"), "true");
  await act(async () => answer({ body: "Because of its half-life." }));
  await page.settle();

  const stored = (await page.listed()).find(magnet => magnet.id === "b-1").fields;
  assert.deepEqual(stored.thread.map(item => [item.role, item.text]),
    [["you", "first comment"], ["you", "Why every eight hours?"], ["agent", "Because of its half-life."]]);
  assert.equal(stored.marked, true, "the star survives the answer");
});
