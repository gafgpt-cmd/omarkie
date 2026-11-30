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

// The real Glass layer over a jsdom page, talking to a real Glass service in a temp vault.
const note = "note.md";
let server, createRoot, GlassLayer, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-glass-place-"));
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
  ({ default: GlassLayer } = await server.ssrLoadModule("/src/components/GlassLayer.tsx"));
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

async function openNote({ vault, service }, paragraphs, props = {}) {
  const { window } = dom, context = pageOf(paragraphs), page = window.document.getElementById("page");
  page.replaceChildren(...context.nodes.map(node => {
    const element = window.document.createElement(node.kind === "heading" ? "h1" : "p");
    Object.assign(element.dataset, { cid: node.id, line: String(node.line), kind: node.kind });
    element.textContent = node.source.replace(/^#+\s+/u, "");
    return element;
  }));
  window.desktop = {
    glass: request => tracked(async () => {
      try { return { ok: true, value: await service.request(request) }; }
      catch (error) { return { ok: false, error: error.message }; }
    }),
    onGlassChanged: () => () => {},
  };
  const editor = () => ({ readingContext: () => context, topOfLine: () => 0, jump() {}, view: () => null, focus() {}, trackChanges: () => () => {} });
  const root = createRoot(window.document.getElementById("app"));
  await act(async () => root.render(createElement(GlassLayer, { editor, root: page, nodes: context.nodes, groups: [], note, vault, saved: true, ...props })));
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
    close: async () => { await act(async () => root.unmount()); },
  };
}

const heading = "# Dose";
const before_ = "Give 5 mg of the drug every eight hours until review.";
const after_ = "Give 5 mg of the medicine every eight hours, then review the patient again.";
const last = "Stop when the rash appears.";
const anchorTo = block => ({ landmarks: [{ kind: "block", block, headings: ["Dose"], line: 3 }] });

test("Place here keeps a sticky note, a sticker and a voice memo on the paragraph the reader chose", async t => {
  const store = await vaultOf("place", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "m-note", fields: { kind: "sticky", text: "check the dose", color: "yellow", anchor: anchorTo(before_), x: 0, y: 0, w: 180, h: 120, folded: false } });
  await store.request({ action: "add", magnet: "m-star", fields: { kind: "sticker", sticker: "star", anchor: anchorTo(before_), x: 0, y: 0, w: 72, h: 72, rotate: 0 } });
  await store.request({ action: "voice-memo", magnet: "m-voice", text: "spoken words", durationMs: 1200, lang: "auto",
    audio: { mime: "audio/webm", base64: Buffer.from("synthetic audio").toString("base64") }, anchor: anchorTo(before_), x: 4, y: 6, w: 320, h: 64 });
  const marks = ["m-note", "m-star", "m-voice"];

  // The paragraph was reworded since: every mark asks where it belongs.
  const edited = await openNote(store, [heading, after_, last]);
  for (const id of marks) assert.equal(edited.count(`[data-glass-check="${id}"]`), 1, `${id} asks for its placement`);
  for (const id of marks) await edited.click(`[data-glass-check="${id}"] [data-glass-place]`);
  await edited.close();

  const stored = (await store.request({ action: "list" })).magnets;
  for (const id of marks) {
    const anchor = stored.find(magnet => magnet.id === id).fields.anchor;
    assert.equal(anchor.landmarks[0].block, after_, `${id} is stored on the reworded paragraph`);
  }

  // Reopening the note must not ask again.
  const reopened = await openNote(store, [heading, after_, last]);
  t.after(() => reopened.close());
  for (const id of marks) assert.equal(reopened.count(`[data-glass-check="${id}"]`), 0, `${id} no longer asks for its placement`);
});
