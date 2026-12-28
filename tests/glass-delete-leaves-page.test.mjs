import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, Fragment } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";

// The real Glass layer over a jsdom page, talking to a real Glass service in a temp vault.
const note = "note.md";
let server, createRoot, GlassLayer, GlassLayers, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-glass-delete-"));
  dom = new JSDOM("<!doctype html><body><div id='scroller'><div id='page' class='rich-document'></div></div><div id='app'></div></body>",
    { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer;
  window.Element.prototype.scrollIntoView = () => {};
  window.Element.prototype.setPointerCapture = () => {};
  // jsdom has no layout: nothing lies under the drawing surface, and words have no boxes.
  window.document.elementsFromPoint = () => [];
  window.Range.prototype.getClientRects = () => [];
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
  ({ default: GlassLayer } = await server.ssrLoadModule("/src/components/GlassLayer.tsx"));
  ({ default: GlassLayers } = await server.ssrLoadModule("/src/components/GlassLayers.tsx"));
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

// jsdom lays nothing out: each block gets a fixed box, 400 px wide and 40 px tall, stacked from y = 40.
const boxOf = index => { const box = { left: 100, top: 40 + index * 60, width: 400, height: 40 }; return { ...box, right: 500, bottom: box.top + 40, x: 100, y: box.top }; };

// `before` runs ahead of each request: it can hold one back, or refuse it by throwing.
async function openNote({ vault, service }, paragraphs, before = () => undefined) {
  const { window } = dom, page = window.document.getElementById("page");
  let context = pageOf(paragraphs);
  page.replaceChildren(...context.nodes.map((node, index) => {
    const element = window.document.createElement(node.kind === "heading" ? "h1" : "p");
    Object.assign(element.dataset, { cid: node.id, line: String(node.line), kind: node.kind });
    element.textContent = node.source.replace(/^#+\s+/u, "");
    element.getBoundingClientRect = () => ({ ...boxOf(index), toJSON: () => boxOf(index) });
    return element;
  }));
  window.desktop = {
    glass: async request => {
      try {
        await before(request);
        return { ok: true, value: await tracked(() => service.request(request)) };
      } catch (error) { return { ok: false, error: error.message }; }
    },
    onGlassChanged: () => () => {},
  };
  const editor = () => ({ readingContext: () => context, topOfLine: () => 0, jump() {}, view: () => null, focus() {}, trackChanges: () => () => {} });
  const root = createRoot(window.document.getElementById("app"));
  await act(async () => root.render(createElement(Fragment, null,
    createElement(GlassLayer, { editor, root: page, nodes: context.nodes, groups: [], note, vault, saved: true }),
    createElement(GlassLayers, { note, vault, glassOn: true, saved: true, studyCounts: {}, onNotice() {} }))));
  await settle();
  const body = window.document.body;
  return {
    body, settle,
    find: selector => body.querySelector(selector),
    // Counts, never nodes, go into assertions: a failed assertion would print the whole React tree.
    count: selector => body.querySelectorAll(selector).length,
    click: async selector => {
      const element = body.querySelector(selector);
      assert.ok(element, `${selector} is on screen`);
      await act(async () => element.click());
      await settle();
    },
    drag: async (...points) => {
      for (const [at, [clientX, clientY]] of points.entries()) {
        const type = at === 0 ? "pointerdown" : at === points.length - 1 ? "pointerup" : "pointermove";
        await act(async () => body.querySelector("[data-ink-surface]").dispatchEvent(
          new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, pointerId: 1, pointerType: "mouse", button: 0 })));
      }
      await settle();
    },
    ink: () => ({ page: body.querySelectorAll("[data-ink]").length, layers: Number(body.querySelector('[data-glass-layer-row="ink"] small').textContent) }),
    close: async () => { await act(async () => root.unmount()); },
  };
}

const heading = "# Dose", dose = "Give 5 mg of the drug every eight hours until review.", last = "Stop when the rash appears.";
const anchorTo = (block, line) => ({ landmarks: [{ kind: "block", block, headings: ["Dose"], line }] });

test("a deleted voice memo, clipped page or extra sheet leaves the page at once", async t => {
  const store = await vaultOf("delete", [heading, dose, last]);
  t.after(() => store.service.close());
  await store.request({ action: "voice-memo", magnet: "m-voice", text: "spoken words", durationMs: 1200, lang: "auto",
    audio: { mime: "audio/webm", base64: Buffer.from("synthetic audio").toString("base64") }, anchor: anchorTo(last, 5), x: 4, y: 6, w: 320, h: 64 });
  await store.request({ action: "add", magnet: "m-clip", fields: { kind: "clip", title: "Dose", text: dose, anchor: anchorTo(dose, 3), x: 0, y: 0, w: 320, h: 220, folded: false } });
  await store.request({ action: "add", magnet: "m-sheet", fields: { kind: "extra-page", title: "Scratch", text: "", paper: "lined", anchor: anchorTo(dose, 3), x: 0, y: 0, w: 320, h: 220 } });

  const view = await openNote(store, [heading, dose, last]);
  t.after(() => view.close());
  const marks = [["m-voice", "[data-voice-delete]"], ["m-clip", "[data-clip-delete]"], ["m-sheet", "[data-extra-delete]"]];
  for (const [id] of marks) assert.equal(view.count(`[data-magnet="${id}"], [data-voice-memo="${id}"]`), 1, `${id} is on the page`);
  for (const [id, remove] of marks) {
    await view.click(`:is([data-magnet="${id}"], [data-voice-memo="${id}"]) ${remove}`);
    assert.equal(view.count(`[data-magnet="${id}"], [data-voice-memo="${id}"]`), 0, `${id} is gone from the page`);
  }
  const list = await store.request({ action: "list" });
  assert.deepEqual(list.magnets.map(magnet => magnet.id), []);
  assert.deepEqual(list.trash.map(magnet => magnet.id).sort(), ["m-clip", "m-sheet", "m-voice"]);
});

// The bug: a stroke was on the page while its layer's count in Layers stayed one short, for as long as the save or the count read took.
test("Layers counts a pen stroke as the page shows it: while its save waits, when it is refused and when the count reads after it fail", async t => {
  const store = await vaultOf("ink-count", [heading, dose, last]);
  t.after(() => store.service.close());
  const stored = async () => (await store.request({ action: "list" })).magnets.length;
  const refuse = new Set();
  let held;
  const view = await openNote(store, [heading, dose, last], async request => {
    if (refuse.has(request.action)) throw new Error("The disk is full.");
    if (held && ["add", "delete"].includes(request.action)) await held.promise;
  });
  t.after(() => view.close());
  const release = async () => { const { resolve } = held; held = undefined; resolve(); await view.settle(); };

  await view.click('[data-glass-tool="ink"]');
  await view.drag([250, 110], [310, 112], [380, 114]);
  assert.deepEqual([view.ink(), await stored()], [{ page: 1, layers: 1 }, 1], "a saved stroke");

  held = Promise.withResolvers();
  await view.drag([250, 170], [310, 172], [380, 174]);
  assert.deepEqual([view.ink(), await stored()], [{ page: 2, layers: 2 }, 1], "a stroke whose save waits");
  for (const read of ["layers", "list"]) refuse.add(read);
  await release();
  assert.deepEqual([view.ink(), await stored()], [{ page: 2, layers: 2 }, 2], "a saved stroke whose count reads failed");

  // The reads still fail here, so none of them can put the count right.
  refuse.add("add");
  await view.drag([250, 50], [310, 52], [380, 54]);
  assert.deepEqual([view.ink(), await stored()], [{ page: 2, layers: 2 }, 2], "a stroke the store refused");
  assert.equal(view.find(".glass-notice")?.textContent, "The disk is full.", "and it says so");
  refuse.clear();

  await view.click('[data-glass-tool="eraser"]');
  await view.click('[data-ink-eraser="stroke"]');
  held = Promise.withResolvers();
  await view.drag([310, 172], [311, 172]);
  assert.deepEqual([view.ink(), await stored()], [{ page: 1, layers: 1 }, 2], "an erased stroke whose save waits");
  await release();
  assert.deepEqual([view.ink(), await stored()], [{ page: 1, layers: 1 }, 1], "an erased stroke");
});
