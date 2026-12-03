import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, createRef } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";
import { ChangeSet } from "@codemirror/state";

// The real Glass layer over a jsdom page, talking to a real Glass service in a temp vault.
const note = "note.md";
let server, createRoot, GlassLayer, MarkdownEditor, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-glass-checks-"));
  dom = new JSDOM("<!doctype html><body><div id='scroller'><div id='page' class='rich-document'></div></div><div id='app'></div></body>",
    { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer;
  window.Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  window.Range.prototype.getClientRects = () => [];
  window.Element.prototype.scrollIntoView = () => {};
  for (const key of Object.getOwnPropertyNames(window)) if (!(key in globalThis)) globalThis[key] = window[key];
  for (const key of ["window", "document", "navigator", "localStorage", "Event", "CustomEvent", "requestAnimationFrame", "cancelAnimationFrame"])
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  globalThis.CSS ??= {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // React DOM probes the page when it loads, so it is imported once the page exists.
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  ({ default: GlassLayer } = await server.ssrLoadModule("/src/components/GlassLayer.tsx"));
  ({ MarkdownEditor } = await server.ssrLoadModule("/src/editor/MarkdownEditor.tsx"));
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
  const { window } = dom, mount = window.document.getElementById("page");
  mount.className = "";
  const editorRoot = createRoot(mount), root = createRoot(window.document.getElementById("app"));
  const handle = createRef(), editor = () => handle.current, errors = [];
  let rendered = true, page, closed = false;
  let record = { id: "tracking-note", name: note, path: path.join(vault, note), content: pageOf(paragraphs).text,
    savedContent: pageOf(paragraphs).text, lineEnding: "\n" };
  window.desktop = {
    glass: request => tracked(async () => {
      try { return { ok: true, value: await service.request(request) }; }
      catch (error) { return { ok: false, error: error.message }; }
    }),
    onGlassChanged: () => () => {},
  };
  async function renderEditor() {
    await act(async () => editorRoot.render(createElement(MarkdownEditor, {
      ref: handle, document: record, rendered, onChange: content => { record = { ...record, content }; },
      onError: error => errors.push(error), onCursor() {},
    })));
    await settle();
    page = mount.querySelector(".rich-document");
    assert.ok(page, "the actual MarkdownEditor mounts its RichEditor document");
  }
  async function renderGlass() {
    const context = editor().readingContext();
    assert.ok(context, "the real editor supplies its parsed reading context");
    for (const [index, element] of [...page.children].entries()) {
      element.getBoundingClientRect = () => ({ x: 100, y: 40 + index * 60, left: 100, top: 40 + index * 60,
        right: 500, bottom: 80 + index * 60, width: 400, height: 40 });
    }
    await act(async () => root.render(createElement(GlassLayer, { editor, root: page, nodes: context.nodes,
      groups: [], note, vault, saved: record.content === record.savedContent, ...props })));
    await settle();
    assert.deepEqual(errors, [], "the actual editor reports no input or mode errors");
  }
  async function replace(mode, from, to, insert) {
    if (mode === "source") {
      rendered = false;
      await renderEditor();
      const view = editor().view();
      assert.ok(view?.state.doc && typeof view.dispatch === "function", "the real CodeMirror EditorView is available");
      assert.equal(view.state.doc.toString(), record.content);
      await act(async () => view.dispatch({ changes: { from, to, insert } }));
      rendered = true;
      await renderEditor();
    } else {
      const expected = editor().markdown().slice(from, to);
      await act(async () => assert.equal(editor().replaceRange(from, to, insert, expected), true));
      await renderEditor();
    }
    await renderGlass();
  }
  await renderEditor();
  await renderGlass();
  const body = window.document.body;
  return {
    body, settle,
    find: selector => body.querySelector(selector),
    count: selector => body.querySelectorAll(selector).length,
    context: () => editor().readingContext(),
    text: () => editor().markdown(),
    replace,
    trackChanges: listener => editor().trackChanges(listener),
    assertBadgeOn(id, text, tier) {
      const badge = body.querySelector(`[data-glass-object="${id}"]`);
      assert.ok(badge, "the tracked landmark remains visible");
      const node = editor().readingContext().nodes.find(node => node.source === text);
      assert.ok(node, "the intended edited paragraph is present in the real model");
      const target = [...page.children].find(element => element.dataset.cid === node.id);
      assert.ok(target, "the intended paragraph is rendered by RichEditor");
      const slot = badge.closest(".study-placement");
      assert.equal(slot.hidden, false);
      assert.equal(slot.style.top, `${target.getBoundingClientRect().top}px`, "the visible badge follows the intended paragraph, not its old line");
      assert.equal(badge.dataset.glassTier, tier);
      assert.equal(badge.dataset.glassConfidence, "placed");
      return badge;
    },
    click: async selector => {
      const element = body.querySelector(selector);
      assert.ok(element, `${selector} is on screen`);
      await act(async () => element.click());
      await settle();
    },
    reword: async next => { await replace("source", 0, editor().markdown().length, pageOf(next).text); },
    save: async () => {
      const content = editor().markdown();
      await writeFile(path.join(vault, note), content);
      record = { ...record, content, savedContent: content };
      await renderEditor();
      await renderGlass();
      assert.equal(await readFile(path.join(vault, note), "utf8"), content);
    },
    close: async () => {
      if (closed) return;
      closed = true;
      await act(async () => root.unmount());
      await act(async () => editorRoot.unmount());
    },
  };
}

const heading = "# Dose", last = "Stop when the rash appears.";
const written = "Give 5 mg of the drug every eight hours until review.";
const reworded = "Give 5 mg of the medicine every eight hours, then review the patient again.";

const trackedText = "Amber minerals crystallize slowly near the river while careful students compare the samples.";
const rewrittenText = "A violet comet crosses the frozen horizon; distant lanterns flicker beside a silent observatory!";
const insertedText = "New opening paragraph about coral reefs and tidal currents.";
const trackingParagraphs = ["A headerless warm-up about polar geometry.", trackedText, "Finish with a quiet bibliography."];

for (const mode of ["rich", "source"]) test(`${mode} edits track a landmark through a boundary insertion, then save and recapture it durably`, async t => {
  const store = await vaultOf(`tracked-${mode}`, trackingParagraphs);
  t.after(() => store.service.close());
  const originalAnchor = { version: 2, landmarks: [{ kind: "block", block: trackedText, headings: [], line: 3 }] };
  await store.request({ action: "add", magnet: "m-tracked", fields: { kind: "debug", text: "Tracked idea", anchor: originalAnchor } });
  const view = await openNote(store, trackingParagraphs);
  t.after(() => view.close());
  view.assertBadgeOn("m-tracked", trackedText, "fingerprint");
  const start = view.context().nodes.find(node => node.source === trackedText).from;
  const maps = [], stopTracking = view.trackChanges(map => maps.push(map));
  t.after(stopTracking);
  const beforeInsert = view.text(), prefix = `${insertedText}\n\n`;
  await view.replace(mode, start, start, prefix);
  assert.equal(maps.length, 1, "the real editor publishes its actual insertion mapping once");
  const insertion = ChangeSet.of({ from: start, insert: prefix }, beforeInsert.length);
  assert.deepEqual(Array.from({ length: beforeInsert.length + 1 }, (_, offset) => maps[0](offset)),
    Array.from({ length: beforeInsert.length + 1 }, (_, offset) => insertion.mapPos(offset, 1)),
    "the public tracking bridge has CodeMirror right affinity, including at the insertion boundary");
  const target = view.context().nodes.find(node => node.source === trackedText);
  assert.ok(target.from > start, "the actual parser moved the intended paragraph past the insertion");
  const beforeRewrite = view.text();
  // Document nodes are updated in place by a real edit; freeze the old range for the independent oracle.
  const change = { from: target.from + 1, to: target.to, insert: rewrittenText.slice(1) };
  const rewrite = ChangeSet.of(change, beforeRewrite.length);
  await view.replace(mode, change.from, change.to, change.insert);
  assert.equal(maps.length, 2, "the actual paragraph rewrite publishes one further mapping");
  assert.deepEqual(Array.from({ length: beforeRewrite.length + 1 }, (_, offset) => maps[1](offset)),
    Array.from({ length: beforeRewrite.length + 1 }, (_, offset) => rewrite.mapPos(offset, 1)),
    "replacement boundaries and removed characters map exactly as a real CodeMirror change");
  const badge = view.assertBadgeOn("m-tracked", rewrittenText, "live");
  assert.match(badge.title, /\(0\.95\)$/, "the live character anchor has exact-block confidence, not a fuzzy placement");
  const beforeSave = (await store.request({ action: "list" })).magnets.find(item => item.id === "m-tracked");
  assert.deepEqual(beforeSave.fields.anchor, originalAnchor, "unsaved tracking does not silently rewrite the journal anchor");
  await view.save();
  const persisted = (await store.request({ action: "list" })).magnets.find(item => item.id === "m-tracked");
  assert.equal(persisted.fields.anchor.version, 2);
  assert.equal(persisted.fields.anchor.landmarks.find(item => item.kind === "quote").value.exact, rewrittenText,
    "the actual saved transition recaptures the edited paragraph, not the inserted neighbour");
  assert.equal(persisted.fields.anchor.landmarks.find(item => item.kind === "position").value.char,
    view.context().nodes.find(node => node.source === rewrittenText).from);
  await view.close();
  await store.service.close();
  const reopened = await new GlassService({ root: store.vault, appData: store.service.appData, device: "test-device" }).open({ passive: true });
  t.after(() => reopened.close());
  assert.deepEqual((await reopened.request({ action: "list", note })).magnets.find(item => item.id === "m-tracked").fields.anchor, persisted.fields.anchor);
});

test("rewording the paragraph under a sticky note asks where the note belongs without reopening", async t => {
  const store = await vaultOf("checks", [heading, written, last]);
  t.after(() => store.service.close());
  await store.request({ action: "add", magnet: "m-note", fields: { kind: "sticky", text: "check the dose", color: "yellow",
    anchor: { landmarks: [{ kind: "block", block: written, headings: ["Dose"], line: 3 }] }, x: 0, y: 0, w: 180, h: 120, folded: false } });

  const view = await openNote(store, [heading, written, last]);
  t.after(() => view.close());
  assert.equal(view.count('[data-glass-check="m-note"]'), 0, "an untouched paragraph raises no question");

  await view.reword([heading, reworded, last]);
  const row = view.find('[data-glass-check="m-note"]');
  assert.ok(row, "the reworded paragraph is listed under Check placement");
  assert.match(row.querySelector(".glass-check-old q").textContent, /of the drug every eight hours/u);
  assert.match(row.querySelector(".glass-check-new q").textContent, /of the medicine every eight hours/u);

  await view.reword([heading, written, last]);
  assert.equal(view.count('[data-glass-check="m-note"]'), 0, "restoring the words withdraws the question");
});
