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
  window.ResizeObserver = window.IntersectionObserver = Observer;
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
  const notices = [];
  const show = name => act(async () => root.render(createElement(Fragment, null,
    createElement(GlassLayer, { editor, root: page, nodes: context.nodes, groups: [], note: name, vault, saved: true }),
    createElement(GlassLayers, { note: name, vault, glassOn: true, saved: true, studyCounts: {}, onNotice: text => notices.push(text) }))));
  await show(note);
  await settle();
  const body = window.document.body;
  return {
    body, settle, show, notices,
    find: selector => body.querySelector(selector),
    // Counts, never nodes, go into assertions: a failed assertion would print the whole React tree.
    count: selector => body.querySelectorAll(selector).length,
    click: async selector => {
      const element = body.querySelector(selector);
      assert.ok(element, `${selector} is on screen`);
      await act(async () => element.click());
      await settle();
    },
    press: async (selector, key) => {
      const element = body.querySelector(selector);
      assert.ok(element, `${selector} is on screen`);
      await act(async () => element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
      await settle();
    },
    layer: id => Number(body.querySelector(`[data-glass-layer-row="${id}"] small`).textContent),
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

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const placed = { anchor: anchorTo(dose, 3), x: 0, y: 0, w: 320, h: 220 };
const sticky = (text, more = {}) => ({ kind: "sticky", text, color: "yellow", ...placed, ...more });
// Refuses what `refuse` names; with the reads refused too, nothing but the page itself can bring a mark back.
function refusing() {
  const refuse = new Set();
  return { refuse, before: request => { if (refuse.has(request.action)) throw new Error("The disk is full."); } };
}
const onPage = id => `:is([data-magnet="${id}"], [data-voice-memo="${id}"], [data-card="${id}"], [data-tile-id="${id}"])`;

// The bug: the page took the mark off and never looked at the answer, so a mark that was still stored was missing until the note was opened again.
test("a mark whose delete the store refuses comes back on the page, says why, and Layers counts it", async t => {
  const store = await vaultOf("refused", [heading, dose, last]);
  t.after(() => store.service.close());
  const add = (magnet, fields, more = {}) => store.request({ action: "add", magnet, fields, ...more });
  await add("m-under", sticky("Under"));
  await add("m-sticky", sticky("Weigh daily"));
  await add("m-over", sticky("Over"));
  await add("m-card", { kind: "card", card: "ai", question: "Dose?", answer: "5 mg", answerAt: "2026-11-25T10:00:00Z", folded: false, anchor: anchorTo(last, 5), x: 0, y: 0 });
  await add("m-image", { kind: "image", name: "chart.png", wrap: "right", ...placed }, { image: { name: "chart.png", base64: pixel } });
  await add("m-clip", { kind: "clip", title: "Dose", text: dose, folded: false, ...placed });
  await add("m-sheet", { kind: "extra-page", title: "Scratch", text: "", paper: "lined", ...placed });
  await add("m-lecture", { kind: "timeline", src: "https://media.invalid/lecture.mp3", title: "Lecture", media: "audio", duration: 60, ...placed });
  await add("m-pin", { kind: "timestamp", timeline: "m-lecture", t: 12, label: "Loading dose", anchor: anchorTo(dose, 3) });
  await store.request({ action: "voice-memo", magnet: "m-voice", text: "spoken words", durationMs: 1200, lang: "auto",
    audio: { mime: "audio/webm", base64: Buffer.from("synthetic audio").toString("base64") }, ...placed });
  const stored = async () => (await store.request({ action: "list" })).magnets.map(magnet => magnet.id).sort();
  const before = await stored();

  const { refuse, before: gate } = refusing();
  const view = await openNote(store, [heading, dose, last], gate);
  t.after(() => view.close());
  const stack = () => [...view.body.querySelectorAll(".glass-note[data-magnet]")].map(element => element.dataset.magnet);
  assert.deepEqual(stack(), ["m-under", "m-sticky", "m-over"]);

  const marks = [
    ["m-sticky", "notes"], ["m-card", "cards"], ["m-image", "media"], ["m-clip", "notes"], ["m-sheet", "notes"], ["m-lecture", "media"], ["m-voice", "media"],
  ];
  const remove = async id => {
    if (id === "m-voice") return view.click(`${onPage(id)} [data-voice-delete]`);
    if (id === "m-lecture") return view.click(".glass-timeline-close");
    return view.press(onPage(id), "Delete");
  };
  const shown = id => view.count(id === "m-lecture" ? ".glass-timeline-close" : onPage(id));
  for (const [id, layer] of marks) {
    const count = view.layer(layer);
    for (const action of ["delete", "list", "layers"]) refuse.add(action);
    await remove(id);
    assert.deepEqual([shown(id), view.layer(layer)], [1, count], `${id} is back, and Layers counts it`);
    assert.equal(view.find(".glass-notice")?.textContent, "The disk is full.", `${id} says why`);
    refuse.clear();
  }
  assert.deepEqual(await stored(), before, "the store kept every mark");
  assert.deepEqual(stack(), ["m-under", "m-sticky", "m-over"], "each sticky is back between the ones it lay between");
  assert.equal(view.count('[data-glass-passage-pin="m-pin"]'), 1, "a lecture comes back with its time stamps");

  for (const [id, layer] of marks) {
    const count = view.layer(layer);
    await remove(id);
    assert.equal(shown(id), 0, `${id} leaves the page once the store takes the delete`);
    assert.ok(view.layer(layer) < count, `and Layers no longer counts ${id}`);
  }
});

test("rejected drafts the store refuses to delete come back to the page and to the Drafts row", async t => {
  const store = await vaultOf("drafts", [heading, dose, last]);
  t.after(() => store.service.close());
  for (const id of ["m-one", "m-two"]) await store.request({ action: "add", magnet: id, fields: sticky(id, { by: "ai", proposed: true }) });
  const { refuse, before } = refusing();
  const view = await openNote(store, [heading, dose, last], before);
  t.after(() => view.close());
  const seen = () => [view.count(".glass-note[data-magnet]"), Number(view.find("[data-glass-drafts]")?.dataset.glassDrafts ?? 0), view.layer("notes")];
  assert.deepEqual(seen(), [2, 2, 2]);

  for (const action of ["delete", "list", "layers"]) refuse.add(action);
  await view.click("[data-draft-tray-toggle]");
  await view.click('[data-draft-reject-group="layer:notes"]');
  assert.deepEqual(seen(), [2, 2, 2], "both drafts are back, still waiting for an answer");
  assert.equal(view.find(".glass-notice")?.textContent, "The disk is full.");
  refuse.clear();
  await view.click('[data-draft-reject-group="layer:notes"]');
  assert.deepEqual(seen(), [0, 0, 0], "and leave once the store takes the delete");
});

test("Clear layer says why when the store refuses, and the layer keeps its marks", async t => {
  const store = await vaultOf("clear", [heading, dose, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "m-sticky", fields: sticky("Weigh daily") });
  const { refuse, before } = refusing();
  const view = await openNote(store, [heading, dose, last], before);
  t.after(() => view.close());
  refuse.add("delete");
  await view.click('[data-glass-layer-clear="notes"]');
  await view.click('[data-glass-layer-clear="notes"]');
  assert.deepEqual([view.count(onPage("m-sticky")), view.layer("notes"), view.notices], [1, 1, ["The disk is full."]]);
});

test("a block put back in its place stays moved when the store refuses", async t => {
  const store = await vaultOf("tiles", [heading, dose, last]);
  t.after(() => store.service.close());
  const shape = { kind: "tile", dw: 0, dh: 0, rotate: 0, fuse: false };
  await store.request({ action: "add", magnet: "t-one", fields: { ...shape, anchor: anchorTo(dose, 3), dx: 24, dy: 0 } });
  await store.request({ action: "add", magnet: "t-two", fields: { ...shape, anchor: anchorTo(last, 5), dx: 0, dy: 30 } });
  dom.window.localStorage.setItem("omarkie-glass-tiles", "on");
  const { refuse, before } = refusing();
  const view = await openNote(store, [heading, dose, last], before);
  t.after(() => view.close());
  const moved = () => view.count(".glass-tile[data-tile-id]");
  assert.equal(moved(), 2);
  for (const action of ["delete", "list", "layers"]) refuse.add(action);
  const gather = async () => { await view.click("[data-glass-page]"); await view.click("[data-glass-gather]"); };
  await gather();
  assert.equal(moved(), 2, "Gather leaves both blocks where the store still has them");
  refuse.clear();
  await gather();
  assert.equal(moved(), 0);
});

// From the first paragraph to the last, with a head: the pen turns the stroke into an arrow mark.
const drawnArrow = [...Array.from({ length: 12 }, (_, at) => [300, 125 + at * 5]), [290, 168], [300, 180], [310, 168], [300, 180], [290, 168], [300, 180]];

test("a stroke turned into an arrow comes back when the store refuses to delete it", async t => {
  const store = await vaultOf("smart", [heading, dose, last]);
  t.after(() => store.service.close());
  const { refuse, before } = refusing();
  const view = await openNote(store, [heading, dose, last], before);
  t.after(() => view.close());
  await view.click('[data-glass-tool="ink"]');
  await view.drag(...drawnArrow);
  // A stroke across several blocks is drawn in several parts.
  const strokes = () => new Set([...view.body.querySelectorAll("[data-ink]")].map(element => element.dataset.ink)).size;
  assert.deepEqual([strokes(), view.layer("ink")], [1, 1]);
  for (const action of ["delete", "list", "layers"]) refuse.add(action);
  await view.click("[data-gesture-use]");
  const kinds = (await store.request({ action: "list" })).magnets.map(magnet => magnet.kind).sort();
  assert.deepEqual([kinds, strokes(), view.layer("ink")], [["arrow", "ink"], 1, 1]);
  assert.equal(view.find(".glass-notice")?.textContent, "The disk is full.");
});

test("a mark the store never took stays off the page when its delete is refused too", async t => {
  const store = await vaultOf("never-saved", [heading, dose, last]);
  t.after(() => store.service.close());
  const { refuse, before } = refusing();
  const view = await openNote(store, [heading, dose, last], before);
  t.after(() => view.close());
  for (const action of ["add", "delete", "list", "layers"]) refuse.add(action);
  await view.click('[data-glass-tool="sticky"]');
  for (const type of ["pointerdown", "pointerup"]) await act(async () => view.find("[data-glass-surface]").dispatchEvent(
    new dom.window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 200, clientY: 120, button: 0, pointerId: 1 })));
  await view.settle();
  assert.equal(view.count(".glass-note[data-magnet]"), 1, "the page still shows what was just written");
  await view.press(".glass-note[data-magnet]", "Delete");
  assert.deepEqual([view.count(".glass-note[data-magnet]"), view.layer("notes")], [0, 0]);
});

test("a refused delete never lands on the note opened while it waited", async t => {
  const store = await vaultOf("switch", [heading, dose, last]);
  t.after(() => store.service.close());
  await writeFile(path.join(store.vault, "other.md"), pageOf([heading, dose, last]).text);
  await store.request({ action: "add", magnet: "m-sticky", fields: sticky("Weigh daily") });
  const held = Promise.withResolvers();
  const view = await openNote(store, [heading, dose, last], async request => {
    if (request.action !== "delete") return;
    await held.promise;
    throw new Error("The disk is full.");
  });
  t.after(() => view.close());
  await view.press(onPage("m-sticky"), "Delete");
  assert.equal(view.count(onPage("m-sticky")), 0, "off the page while the store has not answered");
  await view.show("other.md");
  await view.settle();
  held.resolve();
  await view.settle();
  assert.deepEqual([view.count(onPage("m-sticky")), view.layer("notes")], [0, 0], "the other note stays as it was");
  await view.show(note);
  await view.settle();
  assert.deepEqual([view.count(onPage("m-sticky")), view.layer("notes")], [1, 1], "and its own note still has it");
});
