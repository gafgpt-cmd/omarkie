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

// The real ink layer over a jsdom page, talking to a real Glass service in a temp vault.
const note = "note.md";
let server, createRoot, GlassInk, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-glass-ink-"));
  dom = new JSDOM("<!doctype html><body><div id='scroller'><div id='page' class='rich-document'></div></div><div id='app'></div></body>",
    { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer;
  window.Element.prototype.setPointerCapture = () => {};
  // jsdom has no layout, so nothing lies under the drawing surface here.
  window.document.elementsFromPoint = () => [];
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
  ({ default: GlassInk } = await server.ssrLoadModule("/src/components/GlassInk.tsx"));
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
// jsdom lays nothing out: each block gets a fixed box, 400 px wide and 40 px tall, stacked from y = 40.
const boxOf = index => { const box = { left: 100, top: 40 + index * 60, width: 400, height: 40 }; return { ...box, right: 500, bottom: box.top + 40, x: 100, y: box.top }; };

async function openInk(store, tool, extra = {}) {
  const { window } = dom, context = pageOf(paragraphs), page = window.document.getElementById("page");
  page.replaceChildren(...context.nodes.map((node, index) => {
    const element = window.document.createElement(node.kind === "heading" ? "h1" : "p");
    Object.assign(element.dataset, { cid: node.id, line: String(node.line), kind: node.kind });
    element.textContent = node.source.replace(/^#+\s+/u, "");
    element.getBoundingClientRect = () => ({ ...boxOf(index), toJSON: () => boxOf(index) });
    return element;
  }));
  const editor = () => ({ readingContext: () => context });
  const root = createRoot(window.document.getElementById("app"));
  let writes = Promise.resolve();
  const stored = () => tracked(async () => {
    await writes; // Match GlassLayer: canonical reloads follow its queued writes.
    return (await store.request({ action: "list" })).magnets.filter(magnet => magnet.kind === "ink");
  });
  // As the Glass layer does: a refused write is reported, never thrown.
  const refused = [];
  const send = request => tracked(async () => {
    const write = writes.then(() => store.request(request));
    writes = write.catch(() => {});
    try { return await write; } catch (error) { refused.push(error.message); return undefined; }
  });
  let props = { tool, eraser: "bite", ...extra }, magnets = await stored();
  const render = async more => {
    props = { ...props, ...more };
    await act(async () => root.render(createElement(GlassInk, { editor, root: page, note, color: "#24292f", size: 4, straight: false, saved: "saved", magnets, send,
      reloadInk: async () => { magnets = await stored(); await render({}); }, ...props })));
  };
  await render({});
  await settle();
  // Returns false when the ink surface cancelled the event (no text selection starts under it).
  const pointer = async (type, x, y) => {
    const surface = window.document.querySelector("[data-ink-surface]");
    let delivered;
    await act(async () => { delivered = surface.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0 })); });
    return delivered;
  };
  return {
    stored, refused, settle, pointer, tool: next => render({ tool: next }).then(settle),
    reload: async () => { magnets = await stored(); await render({}); await settle(); },
    drawn: () => window.document.querySelectorAll("[data-ink]").length,
    close: () => act(async () => root.unmount()),
  };
}

test("redo of an undone stroke stores it again, so it survives a reload", async t => {
  const store = await vaultOf("redo", paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen");
  t.after(() => ink.close());

  await ink.pointer("pointerdown", 300, 110);
  await ink.pointer("pointermove", 340, 112);
  await ink.pointer("pointerup", 380, 114);
  await ink.settle();
  const drawn = (await ink.stored()).map(magnet => magnet.id);
  assert.equal(drawn.length, 1, "the stroke is stored");

  await store.request({ action: "undo" });
  await ink.settle();
  assert.deepEqual((await ink.stored()).map(magnet => magnet.id), [], "undo takes it out of the journal");

  await store.request({ action: "redo" });
  await ink.settle();
  assert.deepEqual(ink.refused, [], "the journal accepts the redo");
  assert.deepEqual((await ink.stored()).map(magnet => magnet.id), drawn, "redo puts the same stroke back in the journal");
  assert.deepEqual((await store.request({ action: "list" })).trash.map(magnet => magnet.id), [], "nothing is left in the trash");

  await ink.reload();
  assert.equal(ink.drawn(), 1, "the redone stroke is still drawn after a reload");
});

test("a pen on a locked ink layer draws nothing, says so, and keeps the page from selecting text", async t => {
  const store = await vaultOf("locked", paragraphs);
  t.after(() => store.service.close());
  const notices = [];
  const ink = await openInk(store, "pen", { locked: true, onNotice: text => notices.push(text) });
  t.after(() => ink.close());

  assert.equal(await ink.pointer("pointerdown", 300, 110), false, "the press is cancelled, so no text selection starts");
  await ink.pointer("pointermove", 340, 112);
  await ink.pointer("pointerup", 380, 114);
  await ink.settle();
  assert.deepEqual(notices, ["Ink layer is locked."]);
  assert.deepEqual(await ink.stored(), [], "no stroke is stored");
  assert.equal(ink.drawn(), 0);
});

test("closing the ink layer with a re-measure frame pending cancels that frame", async t => {
  const store = await vaultOf("pending-frame", paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen");
  const { requestAnimationFrame: request, cancelAnimationFrame: cancel } = globalThis, requested = [], cancelled = [];
  globalThis.requestAnimationFrame = run => { const id = request(run); requested.push(id); return id; };
  globalThis.cancelAnimationFrame = id => { cancelled.push(id); return cancel(id); };
  t.after(() => Object.assign(globalThis, { requestAnimationFrame: request, cancelAnimationFrame: cancel }));
  dom.window.dispatchEvent(new dom.window.Event("resize"));
  assert.ok(requested.length, "the resize asked for a frame");
  await ink.close();
  assert.deepEqual(requested.filter(id => !cancelled.includes(id)), [], "the frame the resize asked for is cancelled with the layer");
});

test("one eraser gesture across two marks is one durable undo item", async t => {
  const store = await vaultOf("grouped-eraser", paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen");
  t.after(() => ink.close());
  for (const y of [110, 170]) {
    await ink.pointer("pointerdown", 250, y);
    await ink.pointer("pointermove", 310, y + 2);
    await ink.pointer("pointerup", 380, y + 4);
  }
  await ink.settle();
  const before = (await ink.stored()).map(mark => [mark.id, mark.fields.parts]).sort(([a], [b]) => a.localeCompare(b));
  assert.equal(before.length, 2);
  const depth = (await store.request({ action: "history" })).undoDepth;
  await ink.tool("eraser");
  await ink.pointer("pointerdown", 310, 112);
  await ink.pointer("pointermove", 310, 172);
  await ink.pointer("pointerup", 310, 172);
  await ink.settle();
  assert.deepEqual((await ink.stored()).map(mark => mark.fields.parts.length), [2, 2], "both simplified strokes are visibly bitten into two parts");
  assert.equal(ink.drawn(), 4);
  assert.equal((await store.request({ action: "history" })).undoDepth, depth + 1, "all bites in one pointer gesture share its history group");
  await store.request({ action: "undo" });
  await ink.reload();
  assert.deepEqual((await ink.stored()).map(mark => [mark.id, mark.fields.parts]).sort(([a], [b]) => a.localeCompare(b)), before,
    "one undo restores both original anchored strokes exactly");
  assert.equal(ink.drawn(), 2);
});

for (const mode of ["stroke", "bite"]) test(`${mode} eraser reaches the visible middle of a two-vertex stroke`, async t => {
  const store = await vaultOf(`midpoint-${mode}`, paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen", { eraser: mode });
  t.after(() => ink.close());
  await ink.pointer("pointerdown", 250, 110);
  await ink.pointer("pointerup", 450, 110);
  await ink.settle();
  const before = await ink.stored();
  assert.equal(before.length, 1);
  assert.equal(before[0].fields.parts[0].points.length, 2, "the visible line has only distant endpoint samples");
  assert.equal(ink.drawn(), 1);
  await ink.tool("eraser");
  await ink.pointer("pointerdown", 350, 110);
  await ink.pointer("pointerup", 350, 110);
  await ink.settle();
  const after = await ink.stored();
  if (mode === "stroke") {
    assert.deepEqual(after, [], "the whole-stroke eraser hits between the stored samples");
    assert.equal(ink.drawn(), 0);
  } else {
    assert.equal(after.length, 1);
    assert.equal(after[0].fields.parts.length, 2);
    assert.deepEqual(after[0].fields.parts[0].points.at(-1), [0.59, 0.25, 0.5]);
    assert.deepEqual(after[0].fields.parts[1].points[0], [0.66, 0.25, 0.5]);
    assert.equal(ink.drawn(), 2);
  }
  assert.deepEqual(ink.refused, []);
  await store.request({ action: "undo" });
  await ink.reload();
  assert.deepEqual((await ink.stored())[0].fields.parts, before[0].fields.parts);
  if (mode === "bite") {
    await ink.pointer("pointerdown", 250, 110);
    await ink.pointer("pointerup", 250, 110);
    await ink.settle();
    const trimmed = (await ink.stored())[0].fields.parts;
    assert.equal(trimmed.length, 1);
    assert.equal(trimmed[0].points.length, 2, "trimming an endpoint keeps two samples but changes their geometry");
    assert.deepEqual(trimmed[0].points[0], [0.41, 0.25, 0.5]);
    assert.equal(ink.drawn(), 1);
  }
});
