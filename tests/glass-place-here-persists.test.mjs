import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

async function openNote({ vault, service }, paragraphs, { offscreenLines = [], layersRail = false, ...props } = {}) {
  const { window } = dom, context = pageOf(paragraphs), page = window.document.getElementById("page");
  page.replaceChildren(...context.nodes.filter(node => !offscreenLines.includes(node.line)).map(node => {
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
  const editor = () => ({ readingContext: () => context, topOfLine: line => line * 40, jump() {}, view: () => null, focus() {}, trackChanges: () => () => {} });
  const root = createRoot(window.document.getElementById("app"));
  await act(async () => root.render(createElement(Fragment, null,
    createElement(GlassLayer, { editor, root: page, nodes: context.nodes, groups: [], note, vault, saved: true, ...props }),
    layersRail && createElement("section", { className: "layers-rail" }, createElement("h2", null, "Layers"),
      createElement(GlassLayers, { note, vault, glassOn: true, saved: true, compact: false, studyCounts: {}, onNotice() {} })))));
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
    key: async (selector, key, modifiers = {}) => {
      const element = body.querySelector(selector);
      assert.ok(element, `${selector} is on screen`);
      await act(async () => {
        element.focus();
        element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
      });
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

test("virtualized paragraphs keep their memo, card, clip and extra sheet out of the orphan tray", async t => {
  const store = await vaultOf("virtual", [heading, before_, last]);
  t.after(() => store.service.close());
  const anchor = anchorTo(before_);
  await store.request({ action: "voice-memo", magnet: "v-voice", text: "spoken words", durationMs: 1200, lang: "auto",
    audio: { mime: "audio/webm", base64: Buffer.from("synthetic audio").toString("base64") }, anchor, x: 4, y: 6, w: 320, h: 64 });
  const fields = [
    ["v-card", { kind: "card", card: "static", title: "Review", link: "[[Other]]", folded: true }],
    ["v-clip", { kind: "clip", title: "Dose", text: before_, folded: false }],
    ["v-sheet", { kind: "extra-page", title: "Scratch", text: "Keep these notes", paper: "lined" }],
  ];
  for (const [magnet, value] of fields)
    await store.request({ action: "add", magnet, fields: { ...value, anchor, x: 0, y: 0, w: 320, ...(value.kind === "card" ? {} : { h: 220 }) } });
  const view = await openNote(store, [heading, before_, last], { offscreenLines: [3] });
  t.after(() => view.close());
  assert.equal(view.count('[data-voice-memo="v-voice"]'), 1, "the memo remains on its paragraph");
  assert.equal(view.count('[data-card="v-card"]'), 1, "the card remains on its paragraph");
  assert.equal(view.count('[data-magnet="v-clip"]'), 1, "the clipped page remains on its paragraph");
  assert.equal(view.count('[data-magnet="v-sheet"]'), 1, "the extra sheet remains on its paragraph");
  assert.equal(view.count("[data-glass-orphan], [data-glass-check]"), 0, "virtualization is not a lost anchor");
  assert.equal(view.find('[data-magnet="v-sheet"]').style.top, "120px", "the sheet uses the editor's content-space position");
});

test("an extra sheet asks for placement when its paragraph is rewritten", async t => {
  const store = await vaultOf("sheet", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "s-sheet", fields: { kind: "extra-page", title: "Scratch", text: "Keep these notes", paper: "lined",
    anchor: anchorTo(before_), x: 0, y: 0, w: 320, h: 220 } });
  const view = await openNote(store, [heading, after_, last]);
  t.after(() => view.close());
  assert.equal(view.count('[data-glass-check="s-sheet"]'), 1, "the sheet exposes its uncertain anchor");
  await view.click('[data-glass-check="s-sheet"] [data-glass-place]');
  const sheet = (await store.request({ action: "list" })).magnets.find(mark => mark.id === "s-sheet");
  assert.equal(sheet.fields.anchor.landmarks.find(mark => mark.kind === "quote")?.value.exact, after_, "the reader's placement is stored");
  assert.equal(view.count('[data-glass-check="s-sheet"]'), 0);
});

test("Keep remembers an unchanged candidate across reopen, keeps the old anchor and asks again after another rewrite", async t => {
  const store = await vaultOf("keep", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "keep-note", fields: { kind: "sticky", text: "Keep this placement", color: "yellow",
    anchor: anchorTo(before_), x: 0, y: 0, w: 180, h: 120, folded: false } });
  const edited = await openNote(store, [heading, after_, last]);
  assert.equal(edited.count('[data-glass-check="keep-note"]'), 1);
  await edited.click('[data-glass-check="keep-note"] [data-glass-keep]');
  assert.equal(edited.count('[data-glass-check="keep-note"]'), 0);
  await edited.close();
  const saved = (await store.request({ action: "list" })).magnets.find(mark => mark.id === "keep-note");
  assert.deepEqual(saved.fields.anchor.landmarks, anchorTo(before_).landmarks, "Keep does not move the old anchor");
  const reopened = await openNote(store, [heading, after_, last]);
  assert.equal(reopened.count('[data-glass-check="keep-note"]'), 0, "unchanged placement stays accepted after reopen");
  await reopened.close();
  const changed = await openNote(store, [heading, after_.replace("eight", "six"), last]);
  t.after(() => changed.close());
  assert.equal(changed.count('[data-glass-check="keep-note"]'), 1, "a changed candidate needs a fresh decision");
});

test("Keep preserves an orphan and its exam mark through a journal service restart", async t => {
  const store = await vaultOf("keep-orphan", [heading, before_, last]);
  let service = store.service;
  t.after(() => service.close());
  const anchor = { landmarks: [{ kind: "block", block: "Zyxwvu 9876543210 completely vanished material.", headings: ["Vanished"], line: 99 }] };
  await store.request({ action: "add", magnet: "orphan-card", fields: { kind: "card", card: "ai", title: "Retain my mark",
    question: "Do not lose this", answer: "Still here", anchor, marked: true, folded: true } });
  const view = await openNote(store, [heading, before_, last]);
  assert.equal(view.count('[data-glass-orphan="orphan-card"]'), 1);
  assert.equal(view.count('[data-glass-check="orphan-card"]'), 0, "a lost mark is listed only in the orphan tray");
  assert.equal(view.count(".glass-check"), 0, "only actual candidates contribute to the placement count");
  await view.click('[data-glass-orphan="orphan-card"] [data-glass-keep]');
  assert.equal(view.count('[data-glass-orphan="orphan-card"]'), 1, "Keep must not hide an anchorless mark");
  assert.equal(view.find('[data-glass-orphan="orphan-card"] [data-glass-keep]').getAttribute("aria-pressed"), "true");
  await view.close();
  await service.close();
  service = await new GlassService({ root: store.vault, appData: path.join(path.dirname(store.vault), "data"), device: "test-device" }).open({ passive: false });
  const saved = (await service.request({ note, action: "list" })).magnets.find(mark => mark.id === "orphan-card");
  assert.deepEqual(saved.fields.anchor.landmarks, anchor.landmarks);
  assert.equal(saved.fields.marked, true, "Keep preserves the exam mark");
  assert.match(saved.fields.anchor.acceptedFor, /^[a-f0-9]{16}$/u, "the acceptance is journalled");
  const reopened = await openNote({ vault: store.vault, service }, [heading, before_, last]);
  t.after(() => reopened.close());
  assert.equal(reopened.count('[data-glass-orphan="orphan-card"]'), 1);
  assert.equal(reopened.find('[data-glass-orphan="orphan-card"] [data-glass-keep]').getAttribute("aria-pressed"), "true");
});

test("Placement tray collapses without discarding decisions or its pending marks", async t => {
  const store = await vaultOf("collapse-checks", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "pending-note", fields: { kind: "sticky", text: "Still pending", color: "yellow",
    anchor: anchorTo(before_), x: 0, y: 0, w: 180, h: 120 } });
  const view = await openNote(store, [heading, after_, last]);
  t.after(() => view.close());
  assert.equal(view.find("[data-glass-check-toggle]").getAttribute("aria-expanded"), "true");
  await view.click("[data-glass-check-toggle]");
  assert.equal(view.find(".glass-check ul").hidden, true);
  assert.equal(view.find("[data-glass-check-toggle]").getAttribute("aria-expanded"), "false");
  assert.equal(view.count('[data-glass-check="pending-note"]'), 1, "collapse retains the pending mark");
  await view.click("[data-glass-check-toggle]");
  assert.equal(view.find(".glass-check ul").hidden, false);
  await view.click('[data-glass-check="pending-note"] [data-glass-place]');
  assert.equal(view.count('[data-glass-check="pending-note"]'), 0, "the reopened tray still resolves marks");
});

test("Narrow card placement uses the reserved icon gutter while a wide margin keeps its title pill", async () => {
  const { pillPlacement } = await server.ssrLoadModule("/src/glass/card-model.ts");
  assert.deepEqual(pillPlacement({ right: 680, top: 120 }, { width: 720, left: 0, top: 20 }), { x: 688, y: 100, width: 24 });
  assert.deepEqual(pillPlacement({ right: 500, top: 120 }, { width: 1000, left: 0, top: 20 }), { x: 510, y: 100, width: 420 });
});

test("The pencil case has one Tab stop, roves with arrows and Home/End, and never traps Tab", async t => {
  const store = await vaultOf("roving-toolbar", [heading, before_, last]);
  t.after(() => store.service.close());
  const view = await openNote(store, [heading, before_, last]);
  t.after(() => view.close());
  const selector = ".glass-tray button[tabindex='0']";
  assert.equal([...view.body.querySelectorAll(".glass-tray button")].filter(button => !button.disabled && button.tabIndex === 0).length, 1,
    "the toolbar exposes one Tab stop");
  const first = view.find(selector);
  await view.key(selector, "ArrowRight");
  assert.notEqual(document.activeElement, first);
  assert.equal(view.find(selector), document.activeElement);
  await view.key(selector, "End");
  const enabled = [...view.body.querySelectorAll(".glass-tray button:not(:disabled)")];
  assert.equal(document.activeElement, enabled.at(-1));
  await view.key(selector, "Home");
  assert.equal(document.activeElement, enabled[0]);
  const tab = new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  await act(async () => view.find(selector).dispatchEvent(tab));
  assert.equal(tab.defaultPrevented, false, "Tab leaves the toolbar normally");
  assert.equal(view.count(selector), 1);
});

test("Sticky arrow nudges persist, and one Glass stack undoes colours, movement and deletion in hand order", async t => {
  const store = await vaultOf("unified-history", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "history-note", fields: { kind: "sticky", text: "Keep my text", color: "yellow",
    anchor: anchorTo(before_), x: 0, y: 0, w: 232, h: 168, folded: false } });
  const view = await openNote(store, [heading, before_, last]);
  t.after(() => view.close());
  const noteSelector = '[data-magnet="history-note"]';
  await view.click(`${noteSelector} .glass-note-colour[data-colour="blue"]`);
  await view.key(noteSelector, "ArrowRight");
  const fields = async () => (await store.request({ action: "list" })).magnets.find(mark => mark.id === "history-note")?.fields;
  assert.equal((await fields()).x, 8, "a sticky nudges by the same eight pixels as a sticker");
  assert.equal((await fields()).color, "blue");
  await view.key(`${noteSelector} textarea`, "ArrowRight");
  assert.equal((await fields()).x, 8, "arrow keys inside the text retain native caret navigation");
  await view.click("[data-glass-undo]");
  assert.equal((await fields()).x, 0);
  assert.equal((await fields()).color, "blue", "movement is undone before the older colour change");
  await view.click("[data-glass-undo]");
  assert.equal((await fields()).color, "yellow");
  await view.click("[data-glass-redo]");
  assert.equal((await fields()).color, "blue");
  await view.key(noteSelector, "Delete");
  assert.equal(await fields(), undefined);
  await view.click("[data-glass-undo]");
  assert.equal((await fields()).text, "Keep my text", "undo restores the same mark with its contents");
  await view.key(noteSelector, "z", { ctrlKey: true });
  assert.equal((await fields()).color, "yellow", "Ctrl+Z uses the shared stack");
  await view.key(noteSelector, "z", { ctrlKey: true, shiftKey: true });
  assert.equal((await fields()).color, "blue", "Ctrl+Shift+Z redoes the shared change");
});

test("New keyboard stickies cascade by sixteen pixels and palette labels start empty with a placeholder", async t => {
  const store = await vaultOf("cascade-and-palette", [heading, before_, last]);
  t.after(() => store.service.close());
  const view = await openNote(store, [heading, before_, last]);
  t.after(() => view.close());
  await view.key('[data-glass-tool="sticky"]', "n");
  const first = (await store.request({ action: "list" })).magnets.find(mark => mark.kind === "sticky");
  await view.key('[data-glass-tool="sticky"]', "n");
  const stickies = (await store.request({ action: "list" })).magnets.filter(mark => mark.kind === "sticky");
  assert.equal(stickies.length, 2);
  const second = stickies.find(mark => mark.id !== first.id);
  assert.equal(second.fields.x - first.fields.x, 16);
  assert.equal(second.fields.y - first.fields.y, 16);
  await view.click('[data-glass-tool="trace"]');
  const input = view.find("[data-trace-label-text]");
  assert.equal(input.value, "");
  assert.ok(input.placeholder.length > 0, "Label is a placeholder, not persisted draft text");
  await view.click('[data-glass-tool="ink"]');
  for (const button of view.body.querySelectorAll("[data-ink-palette] button[data-ink-colour]")) {
    assert.ok(button.title.length > 0, "each swatch has a human colour name");
    assert.ok(button.getAttribute("aria-label").includes(button.title));
    assert.doesNotMatch(button.getAttribute("aria-label"), /#[0-9a-f]{6}/iu);
  }
});

test("The Glass rail keeps its accessible region without a duplicate Layers heading", async t => {
  const store = await vaultOf("rail-heading", [heading, before_, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "rail-note", fields: { kind: "sticky", text: "A layer", color: "yellow", anchor: anchorTo(before_), x: 0, y: 0, w: 232, h: 168 } });
  const view = await openNote(store, [heading, before_, last], { layersRail: true });
  t.after(() => view.close());
  assert.equal(view.count(".layers-rail h2"), 1);
  assert.equal(view.count(".glass-layers h3"), 0, "there is only the parent rail heading");
  assert.ok(view.find(".glass-layers").getAttribute("aria-label"));
  await view.click('[data-glass-layer-row="notes"] .glass-layer-lock');
  await view.click("[data-glass-undo]");
  assert.equal(view.find('[data-glass-layer-row="notes"] .glass-layer-lock').getAttribute("aria-pressed"), "false", "layer controls join the same stack");
});

test("Shared Undo warns without writing after an external edit, then explicitly restores on its second press", async t => {
  const paragraphs = [heading, before_, last], store = await vaultOf("shared-history-conflict", paragraphs);
  t.after(() => store.service.close());
  const file = path.join(store.vault, note), original = await readFile(file);
  await store.request({ action: "add", magnet: "conflict-note", fields: { kind: "sticky", text: "A merged note", color: "yellow",
    anchor: anchorTo(before_), x: 0, y: 0, w: 232, h: 168, folded: false } });
  const preview = (await store.request({ action: "merge-preview", magnet: "conflict-note" })).merge;
  assert.ok(preview);
  assert.equal((await store.request({ action: "merge-accept", magnet: "conflict-note", expectedHash: preview.baseHash, approved: true })).merged, true);
  const merged = await readFile(file), external = Buffer.concat([merged, Buffer.from("Edited elsewhere.\n")]);
  await writeFile(file, external);
  const view = await openNote(store, paragraphs);
  t.after(() => view.close());
  await view.click("[data-glass-undo]");
  assert.deepEqual(await readFile(file), external, "the first press never overwrites the external edit");
  assert.equal(view.find(".glass-notice")?.getAttribute("role"), "status", "the external-edit warning is announced before undo can overwrite it");
  assert.equal(view.count('[data-magnet="conflict-note"]'), 0);
  await view.click("[data-glass-undo]");
  assert.deepEqual(await readFile(file), original, "only the explicit second press forces the recorded original bytes");
  assert.equal(view.count('[data-magnet="conflict-note"]'), 1);
  await view.click("[data-glass-redo]");
  assert.deepEqual(await readFile(file), merged, "the same shared Redo reapplies the recorded merge");
});
