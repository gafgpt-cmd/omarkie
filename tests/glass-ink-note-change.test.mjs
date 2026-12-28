import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, Fragment, useLayoutEffect } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";

// The bug: a stroke was stored only when the pen lifted. A note that changed or closed under the pen took the stroke with it, without a word.
const paragraphs = {
  "first.md": ["# Dose", "Give 5 mg of the drug every eight hours until review.", "Stop when the rash appears."],
  "second.md": ["# Follow up", "Call the clinic after two weeks.", "Bring the diary along."],
};
const desktop = { answers: {} };
let server, createRoot, modules, top, dom;
before(async () => {
  top = await mkdtemp(path.join(tmpdir(), "omarkie-ink-note-change-"));
  dom = new JSDOM("<!doctype html><body><div id='scroller'><div id='page' class='rich-document'></div></div></body>",
    { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer;
  window.Element.prototype.scrollIntoView = () => {};
  window.Element.prototype.setPointerCapture = () => {};
  window.Range.prototype.getClientRects = () => [];
  // Only what a test answers exists, as in an app without the optional services.
  window.desktop = new Proxy({}, {
    get: (_, name) => {
      if (typeof name !== "string" || !Object.hasOwn(desktop.answers, name)) return undefined;
      if (name.startsWith("on")) return desktop.answers[name];
      return async (...args) => {
        try { return { ok: true, value: await desktop.answers[name](...args) }; } catch (error) { return { ok: false, error: error.message }; }
      };
    },
  });
  for (const key of Object.getOwnPropertyNames(window)) if (!(key in globalThis)) globalThis[key] = window[key];
  for (const key of ["window", "document", "navigator", "localStorage", "Event", "CustomEvent", "requestAnimationFrame", "cancelAnimationFrame"])
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // React DOM probes the page when it loads, so it is imported once the page exists.
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  const load = file => server.ssrLoadModule(file);
  modules = {
    GlassLayer: (await load("/src/components/GlassLayer.tsx")).default,
    ...await load("/src/components/fold/BeforeCommit.ts"),
    ...await load("/src/glass/ink-in-hand.ts"),
    ...await load("/src/useDocuments.ts"),
  };
});
after(async () => {
  await server?.close();
  dom?.window.close();
  if (top) await rm(top, { recursive: true, force: true });
});

// Quiet means no Glass request in flight for several timer turns in a row, however slow the disk is.
let inFlight = 0;
async function settle() {
  for (let quiet = 0, turns = 0; quiet < 6 && turns < 2000; turns += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    quiet = inFlight ? 0 : quiet + 1;
  }
}

function contextOf(note) {
  let text = "", line = 1;
  const nodes = paragraphs[note].map((source, index) => {
    const node = { id: `${note}-${index}`, from: text.length, to: text.length + source.length, source, kind: index ? "paragraph" : "heading", line };
    text += `${source}\n\n`;
    line += 2;
    return node;
  });
  return { text, nodes, headings: [{ line: 1, level: 1, text: paragraphs[note][0].slice(2), id: "h-1" }], from: 0, to: 0, index: 0 };
}

// jsdom lays nothing out: each block is 400 px wide and 40 px tall, stacked from y = 40, the same on both notes.
const boxed = (element, left, top, width, height) => {
  const box = { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  element.getBoundingClientRect = () => ({ ...box, toJSON: () => box });
};

// A window with two notes: the page's words go with their note, as the app's do, so a stroke finished too late finds no words to hold on to.
async function openWindow(t) {
  const { window } = dom, { document } = window;
  const vault = await mkdtemp(path.join(top, "vault-")), data = await mkdtemp(path.join(top, "data-"));
  for (const note of Object.keys(paragraphs)) await writeFile(path.join(vault, note), contextOf(note).text);
  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open({ passive: false });
  const page = document.getElementById("page"), told = [], refused = new Set();
  desktop.answers = {
    glass: async request => {
      inFlight += 1;
      try {
        if (refused.has(request.action)) throw new Error("The disk is full.");
        return await service.request(request);
      } finally { inFlight -= 1; }
    },
    onGlassChanged: () => () => {},
  };
  // Nothing lies under the drawing surface until a test puts a sheet there.
  let under = [];
  document.elementsFromPoint = () => under;

  function Page({ note }) {
    useLayoutEffect(() => {
      page.replaceChildren(...contextOf(note).nodes.map((node, index) => {
        const element = document.createElement(index ? "p" : "h1");
        Object.assign(element.dataset, { cid: node.id, line: String(node.line), kind: node.kind });
        element.textContent = node.source.replace(/^#+\s+/u, "");
        boxed(element, 100, 40 + index * 60, 400, 40);
        return element;
      }));
      return () => page.replaceChildren();
    }, [note]);
    return null;
  }
  const errors = t.mock.method(console, "error", () => {});
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const show = async (note, draw = true) => {
    const context = contextOf(note);
    const editor = () => ({ readingContext: () => context, topOfLine: () => 0, jump() {}, view: () => null, focus() {}, trackChanges: () => () => {} });
    await act(async () => root.render(createElement(Fragment, null,
      createElement(modules.BeforeCommit, { on: `${note}:${draw}`, run: () => void modules.finishInkInHand() }),
      createElement(Page, { key: `page:${note}`, note }),
      draw && createElement(modules.GlassLayer, { key: note, editor, root: page, nodes: context.nodes, groups: [], note, vault, saved: true, notKept: reason => told.push([note, reason]) }))));
    await settle();
  };
  t.after(async () => {
    await act(async () => root.unmount());
    await service.close();
  });
  const body = document.body;
  const pen = (type, x, y, selector = "[data-ink-surface]") => act(async () => body.querySelector(selector).dispatchEvent(
    new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "pen", button: 0 })));
  await show("first.md");
  return {
    show, told, refused, page,
    errors: () => errors.mock.calls.map(call => String(call.arguments[0])),
    under: (...elements) => { under = elements; },
    find: selector => body.querySelector(selector),
    click: async selector => { await act(async () => body.querySelector(selector).click()); await settle(); },
    add: (magnet, fields) => service.request({ note: "first.md", action: "add", magnet, fields }),
    // A hand halfway through a stroke: the pen is down and has moved, and has not lifted.
    draw: async (points, selector) => {
      for (const [at, [x, y]] of points.entries()) await pen(at ? "pointermove" : "pointerdown", x, y, selector);
    },
    pen,
    marks: async note => (await service.request({ note, action: "list" })).magnets.map(magnet => magnet.fields),
  };
}
const across = [[250, 110], [310, 112], [380, 114]];
const wordsUnder = stroke => stroke.parts.map(part => part.anchor.landmarks.find(landmark => landmark.kind === "quote")?.value.exact);

test("a pen stroke still in hand when another note opens is kept on the note it was drawn on", async t => {
  const view = await openWindow(t);
  await view.click('[data-glass-tool="ink"]');
  await view.draw(across);
  assert.deepEqual(await view.marks("first.md"), [], "nothing is stored while the pen is down");

  await view.show("second.md");
  const [stroke, ...others] = await view.marks("first.md");
  assert.equal(stroke?.kind, "ink");
  assert.equal(others.length, 0, "one stroke, once");
  assert.deepEqual(wordsUnder(stroke), [paragraphs["first.md"][1]], "beside the words it was drawn over");

  // The same pen moves on and lifts over the new note.
  await view.click('[data-glass-tool="ink"]');
  await view.pen("pointermove", 400, 170);
  await view.pen("pointerup", 420, 170);
  await settle();
  assert.deepEqual(await view.marks("second.md"), [], "and nothing lands on the note that took its place");
  assert.equal((await view.marks("first.md")).length, 1);

  await view.show("first.md");
  assert.equal(view.find("[data-ink]") !== null, true, "the stroke is on its page again");
  assert.deepEqual(view.told, []);
  assert.deepEqual(view.errors(), []);
});

test("a pen stroke still in hand when Draw closes is kept", async t => {
  const view = await openWindow(t);
  await view.click('[data-glass-tool="ink"]');
  await view.draw(across);
  await view.show("first.md", false);
  assert.deepEqual((await view.marks("first.md")).map(wordsUnder), [[paragraphs["first.md"][1]]]);
});

test("a stroke cut off by a note change says why when it cannot be kept", async t => {
  const view = await openWindow(t);
  await view.click('[data-glass-tool="ink"]');
  await view.draw(across);
  view.refused.add("add");
  await view.show("second.md");
  assert.deepEqual(view.told, [["first.md", "The disk is full."]]);
  assert.deepEqual([await view.marks("first.md"), await view.marks("second.md")], [[], []]);
  assert.equal(view.find(".glass-notice"), null, "the note now open is not blamed");
});

const sheet = strokes => ({
  kind: "extra-page", title: "Scratch", text: "", paper: "lined", x: 0, y: 0, w: 320, h: 220, strokes,
  anchor: { landmarks: [{ kind: "block", block: paragraphs["first.md"][1], headings: ["Dose"], line: 3 }] },
});
const line = { color: "#1f5fd0", size: 2, points: [[100, 100], [200, 100]] };

for (const [name, pick, surface] of [
  ["the pen", '[data-glass-tool="ink"]', "[data-ink-surface]"],
  ["the page's own pen", '[data-sheet-ink-toggle="m-sheet"]', '[data-magnet="m-sheet"] .glass-sheet-ink'],
]) test(`a stroke ${name} is still drawing on an extra page is kept on that page, or the person hears it has no room`, async t => {
  const view = await openWindow(t);
  const drawOnSheet = async () => {
    await view.show("first.md");
    const element = view.find('[data-magnet="m-sheet"]');
    boxed(element.querySelector(".glass-sheet-ink"), 200, 200, 200, 200);
    view.under(element);
    await view.click(pick);
    await view.draw([[220, 220], [260, 240], [300, 260]], surface);
    await view.show("second.md");
    view.under();
  };
  await view.add("m-sheet", sheet([line]));
  await view.show("second.md");
  await drawOnSheet();
  const [page, ...others] = await view.marks("first.md");
  assert.equal(others.length, 0, "the ink belongs to the page, not to the note under it");
  assert.equal(page.strokes.length, 2);
  assert.deepEqual(page.strokes[1].points.map(point => point.map(Math.round)), [[100, 100], [300, 200], [500, 300]]);

  await view.add("m-sheet", sheet(Array.from({ length: 600 }, () => line)));
  await drawOnSheet();
  assert.equal((await view.marks("first.md"))[0].strokes.length, 600);
  assert.deepEqual(view.told, [["first.md", "This page has no room for more ink. That stroke was not kept."]]);
});

test("one stroke that cannot end does not take the others with it", async t => {
  const ended = [];
  const release = [() => { throw new Error("no page"); }, async () => { ended.push("second"); }, () => { ended.push("third"); }].map(modules.holdInk);
  t.after(() => release.forEach(stop => stop()));
  const all = modules.finishInkInHand();
  assert.deepEqual(ended, ["second", "third"], "every stroke ends before the page can change");
  await all;
});

test("closing or renaming a note waits for the ink in hand before its name goes", async t => {
  const order = [];
  let rename, session;
  const document = name => ({ id: `/vault/${name}`, path: `/vault/${name}`, name, lineEnding: "\n", content: "text", savedContent: "text", diskHash: "hash" });
  desktop.answers = {
    restore: async () => ({ documents: [document("first.md"), document("second.md")], activeId: "/vault/first.md", folder: "/vault" }),
    scan: async () => ({ folder: "/vault", files: [] }),
    recent: async () => [],
    persist: async state => { if (state.closedId) order.push(`closed ${state.closedId}`); },
    check: async () => null,
    setDirty: async () => undefined,
    onFileOperation: callback => { rename = callback; return () => {}; },
  };
  const root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement("div")));
  await act(async () => root.render(createElement(function Window() { session = modules.useDocuments(() => true); return null; })));
  const hold = () => modules.holdInk(async () => { await new Promise(resolve => setTimeout(resolve, 20)); order.push("ink kept"); });
  let release = hold();
  t.after(async () => { release(); await act(async () => root.unmount()); });

  await act(async () => { await rename("prepare", { fromPath: "/vault/second.md", toPath: "/vault/third.md" }); order.push("renamed"); });
  assert.deepEqual(order.splice(0), ["ink kept", "renamed"]);
  await act(async () => { await rename("release", {}); });

  release(); release = hold();
  await act(async () => { await session.close("/vault/first.md"); });
  assert.deepEqual(order, ["ink kept", "closed /vault/first.md"]);
});
