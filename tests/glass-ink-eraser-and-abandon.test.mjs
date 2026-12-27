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

async function openInk(store, tool) {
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
  let props = { tool, eraser: "bite" }, magnets = await stored();
  const render = async more => {
    props = { ...props, ...more };
    await act(async () => root.render(createElement(GlassInk, { editor, root: page, note, color: "#24292f", size: 4, straight: false, saved: "saved", magnets, send,
      reloadInk: async () => { magnets = await stored(); await render({}); }, ...props })));
  };
  await render({});
  await settle();
  const pointer = async (type, x, y) => {
    const surface = window.document.querySelector("[data-ink-surface]");
    await act(async () => surface.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0 })));
  };
  return {
    stored, refused, settle, pointer, tool: next => render({ tool: next }).then(settle),
    reload: async () => { magnets = await stored(); await render({}); await settle(); },
    drawn: () => window.document.querySelectorAll("[data-ink]").length,
    close: () => act(async () => root.unmount()),
  };
}

test("rubbing out a whole stroke with the bite eraser removes it for good", async t => {
  const store = await vaultOf("erase", paragraphs);
  t.after(() => store.service.close());
  // Three samples 4 px apart in the middle of the second block: one press of the 14 px eraser covers them all.
  await store.request({ action: "add", magnet: "m-ink", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#24292f", size: 4,
    parts: [{ box: { kind: "block" }, anchor: { landmarks: [{ kind: "block", block: paragraphs[1], headings: ["Dose"], line: 3 }] },
      points: [[0.10, 0.5, 0.5], [0.11, 0.5, 0.5], [0.12, 0.5, 0.5]] }] } });
  const ink = await openInk(store, "eraser");
  t.after(() => ink.close());
  assert.equal(ink.drawn(), 1);

  await ink.pointer("pointerdown", 144, 120);
  await ink.pointer("pointerup", 144, 120);
  await ink.settle();
  assert.equal(ink.drawn(), 0, "the stroke leaves the page");
  assert.deepEqual(ink.refused, [], "the journal accepts the erasure");
  assert.deepEqual((await ink.stored()).map(magnet => magnet.id), [], "the stroke is no longer stored");
  assert.deepEqual((await store.request({ action: "list" })).trash.map(magnet => magnet.id), ["m-ink"], "it can still be restored from the trash");

  await ink.reload();
  assert.equal(ink.drawn(), 0, "it does not come back when the page reloads");
});

test("a press that has not moved yet still shows its dot on the next frame", async t => {
  const store = await vaultOf("dot", paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen");
  t.after(() => ink.close());

  await ink.pointer("pointerdown", 300, 170);
  await act(async () => { await new Promise(resolve => dom.window.requestAnimationFrame(resolve)); });
  assert.match(dom.window.document.querySelector("[data-ink-live]").getAttribute("d") ?? "", /\S/, "the pen's dot is on the page before any move");
  await ink.pointer("pointerup", 300, 170);
  await ink.settle();
  assert.equal((await ink.stored()).length, 1, "the dot is kept as a stroke");
});

// Source: the request that no ink tool changes another. Putting a tool down mid-stroke keeps what was drawn,
// as it was drawn, and the next stroke starts clean.
// tests/regression-manifest.json runs this test by name in an older copy of this file too, so the name stays as it was there.
test("a stroke abandoned by leaving the pen tool does not bleed into the next stroke", async t => {
  const store = await vaultOf("abandon", paragraphs);
  t.after(() => store.service.close());
  const ink = await openInk(store, "pen");
  t.after(() => ink.close());

  // Press on the second block, then drop the pen tool (Escape) before lifting.
  await ink.pointer("pointerdown", 120, 110);
  await ink.tool(null);
  await ink.tool("pen");
  // A new stroke entirely inside the third block: x from 300 to 380 of a box spanning 100..500.
  await ink.pointer("pointerdown", 300, 170);
  await ink.pointer("pointermove", 340, 172);
  await ink.pointer("pointerup", 380, 174);
  await ink.settle();

  const strokes = await ink.stored();
  assert.equal(strokes.length, 2);
  const blocksOf = stroke => stroke.fields.parts.map(part => part.anchor.landmarks.find(landmark => landmark.kind === "quote")?.value.exact);
  const next = strokes.find(stroke => blocksOf(stroke).includes(paragraphs[2]));
  const cut = strokes.find(stroke => stroke !== next);
  assert.deepEqual(blocksOf(cut), [paragraphs[1]], "the stroke cut short stays on the second block");
  assert.equal(cut.fields.parts[0].points.length, 1, "it holds only the press");
  const parts = next.fields.parts;
  assert.deepEqual(blocksOf(next), [paragraphs[2]],
    "the stroke lies on the third block only");
  const xs = parts[0].points.map(point => point[0]);
  assert.equal(xs.length, 3);
  assert.ok(Math.min(...xs) >= 0.49 && Math.max(...xs) <= 0.71, `the stroke spans the 300..380 px it was drawn over, got ${xs.join(", ")}`);
});
