import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

process.env.OMARKIE_LANGUAGE = "en";

// The Layers panel end to end in a DOM: its rows, its writes through the bridge and its keys.
const previous = new Map();
let server, dom, GlassLayers, store, layerRows, bridge, changed;
const vault = "/vault", note = "Anatomy.md";

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const turn = () => new Promise(resolve => setImmediate(resolve));
async function turns(count = 12) { for (let at = 0; at < count; at++) await turn(); }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const auto = ["ink", "notes", "media", "cards", "comments"];
function freshBridge() {
  return {
    requests: [], fail: false,
    layers: Object.fromEntries(auto.map(id => [id, { visible: true, locked: false, opacity: 100 }])),
    counts: { ink: 3, notes: 1, media: 0, cards: 0, comments: 0 },
    stack: auto.map((id, at) => ({ id, manual: false, name: id, order: auto.length - 1 - at, removed: false })),
    magnets: [{ id: "m1", kind: "ink" }, { id: "m2", kind: "ink" }, { id: "m3", kind: "sticky" }],
  };
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  window.desktop = {
    async glass(request) {
      bridge.requests.push(request);
      await turn();
      if (request.action === bridge.slow?.action) await bridge.slow.until;
      if (request.action === "layers") return { ok: true, value: { layers: bridge.layers, counts: bridge.counts, stack: bridge.stack, members: {} } };
      if (request.action === "list") return { ok: true, value: { magnets: bridge.magnets } };
      if (request.action === "delete") { bridge.magnets = bridge.magnets.filter(m => m.id !== request.magnet); return { ok: true, value: { undoState: { delete: request.magnet } } }; }
      if (request.action !== "layer") return { ok: false, error: "unknown" };
      if (bridge.fail) return { ok: false, error: "The layer is busy." };
      const { layer: id, name, order, removed, visible, locked, opacity } = request;
      let entry = bridge.stack.find(item => item.id === id);
      if (!entry && name) { entry = { id, manual: true, name, order: order ?? 0, removed: false }; bridge.stack.push(entry); bridge.layers[id] = { visible: true, locked: false, opacity: 100 }; }
      if (entry && name) entry.name = name;
      if (entry && order !== undefined) entry.order = order;
      if (removed) bridge.stack = bridge.stack.filter(item => item.id !== id);
      bridge.stack.sort((a, b) => b.order - a.order);
      bridge.layers[id] = { ...bridge.layers[id], ...Object.fromEntries(Object.entries({ visible, locked, opacity }).filter(([, value]) => value !== undefined)) };
      return { ok: true, value: { undoState: { layer: id } } };
    },
    onGlassChanged(listener) { changed = listener; return () => { if (changed === listener) changed = undefined; }; },
  };
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage", "MutationObserver", "CustomEvent"]) expose(key, window[key]);
  expose("getComputedStyle", window.getComputedStyle.bind(window));
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  GlassLayers = (await server.ssrLoadModule("/src/components/GlassLayers.tsx")).default;
  store = await server.ssrLoadModule("/src/glass/layers.ts");
  layerRows = await server.ssrLoadModule("/src/glass/layer-rows.ts");
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

async function mount(t, props = {}) {
  const { createRoot } = await import("react-dom/client");
  bridge = freshBridge();
  const notices = [], history = [], boards = [];
  const onHistory = event => history.push(event.detail);
  window.addEventListener("omarkie:glass-history", onHistory);
  const root = createRoot(document.getElementById("root"));
  const all = { note, vault, glassOn: true, saved: true, studyCounts: { cards: 2 }, onNotice: message => notices.push(message), openBoard: () => boards.push(1), ...props };
  const render = next => root.render(createElement(GlassLayers, { ...all, ...next }));
  t.after(async () => { window.removeEventListener("omarkie:glass-history", onHistory); root.unmount(); store.forgetGlassLayers(); await turns(4); });
  render();
  await turns();
  const pick = selector => document.querySelector(selector);
  const row = id => pick(`[data-glass-layer-row="${id}"]`);
  const layerWrites = () => bridge.requests.filter(request => request.action === "layer");
  return { notices, history, boards, render, pick, row, layerWrites, snapshot: () => store.readGlassLayers() };
}

const click = (node, init = {}) => node.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
const key = (node, init) => node.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
function type(input, value) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("no note renders nothing; glass off leaves the rail's Glass row on its own", async t => {
  const empty = await mount(t, { note: undefined });
  assert.equal(document.querySelector(".glass-layers"), null);
  empty.render({ note, glassOn: false });
  await turns();
  assert.equal(document.querySelector(".glass-layers"), null);
});

test("rows load from the bridge with counts, and the eye, lock and opacity write the layer", async t => {
  const panel = await mount(t);
  assert.deepEqual([...document.querySelectorAll(".glass-layer-row")].map(node => node.dataset.glassLayerRow), auto);
  assert.equal(panel.row("ink").querySelector("small").textContent, "3");
  assert.equal(panel.row("cards").querySelector("small").textContent, "2", "study cards add to the count");
  assert.equal(panel.row("media").dataset.empty, "true");
  assert.equal(panel.row("ink").querySelector(".glass-layer-eye").getAttribute("aria-keyshortcuts"), "Alt+1");

  click(panel.row("ink").querySelector(".glass-layer-eye"));
  await turns();
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: "ink", visible: false });
  assert.equal(panel.row("ink").querySelector(".glass-layer-eye").getAttribute("aria-pressed"), "false");
  assert.equal(panel.history.at(-1).history.layer, "ink");

  click(panel.row("notes").querySelector(".glass-layer-lock"));
  await turns();
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: "notes", locked: true });
  assert.equal(panel.row("notes").querySelector(".glass-layer-lock").getAttribute("aria-pressed"), "true");
  assert.equal(panel.row("notes").querySelector(".glass-layer-clear"), null, "a locked layer cannot be cleared");

  const opacity = panel.row("media").querySelector("input[type=range]");
  type(opacity, "40");
  await turns(2);
  assert.equal(opacity.value, "40");
  opacity.dispatchEvent(new window.Event("pointerup", { bubbles: true }));
  await turns();
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: "media", opacity: 40 });
  const writes = panel.layerWrites().length;
  opacity.dispatchEvent(new window.KeyboardEvent("keyup", { bubbles: true }));
  type(opacity, "40");
  opacity.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  await turns();
  assert.equal(panel.layerWrites().length, writes, "the same opacity writes nothing");
});

test("Alt-click shows only one layer, and Alt+digit keys reach the same eye", async t => {
  const panel = await mount(t);
  click(panel.row("notes").querySelector(".glass-layer-eye"), { altKey: true });
  await turns();
  assert.equal(panel.snapshot().solo, "notes");
  assert.equal(panel.row("notes").querySelector(".glass-layer-eye").dataset.solo, "true");
  assert.equal(panel.layerWrites().length, 0, "solo is for this session only");
  click(panel.row("notes").querySelector(".glass-layer-eye"), { altKey: true });
  await turns();
  assert.equal(panel.snapshot().solo, undefined);

  key(document.body, { code: "Digit3", key: "3", altKey: true, shiftKey: true });
  await turns();
  assert.equal(panel.snapshot().solo, "media");
  key(document.body, { code: "Digit1", key: "1", altKey: true });
  await turns();
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: "ink", visible: false });
  const writes = panel.layerWrites().length;
  key(document.body, { code: "Digit1", key: "1", altKey: true, ctrlKey: true });
  key(document.body, { code: "Digit8", key: "8", altKey: true });
  key(document.body, { code: "KeyA", key: "a", altKey: true });
  const field = document.createElement("input");
  document.body.append(field);
  key(field, { code: "Digit1", key: "1", altKey: true });
  field.remove();
  await turns();
  assert.equal(panel.layerWrites().length, writes, "other chords, missing rows and text fields keep their keys");
});

test("clear asks twice, deletes the layer's marks and reloads", async t => {
  const panel = await mount(t);
  const clear = () => panel.row("ink").querySelector(".glass-layer-clear");
  click(clear());
  await turns(2);
  assert.equal(clear().dataset.confirm, "true");
  assert.equal(bridge.requests.filter(request => request.action === "delete").length, 0);
  click(clear());
  await turns(20);
  assert.deepEqual(bridge.requests.filter(request => request.action === "delete").map(request => request.magnet), ["m1", "m2"]);
  assert.deepEqual(panel.history, [
    { note, vault, history: { delete: "m1" }, name: "Clear layer" },
    { note, vault, history: { delete: "m2" }, name: "Clear layer" },
    { note, vault, reload: true },
  ], "each delete is reported on its own, and the page reloads once");
  assert.equal(panel.row("ink").dataset.pulse, undefined);
});

// The app history counts steps from each reply's undo depth, so replies must be reported in the order they were stored.
for (const [name, action, act] of [
  ["a layer switch", "layer", panel => click(panel.row("notes").querySelector(".glass-layer-eye"))],
  ["Clear layer", "delete", async panel => {
    const clear = () => panel.row("notes").querySelector(".glass-layer-clear");
    click(clear());
    await turns(2);
    click(clear());
  }],
]) test(`${name} reaches the app history before a mark made while it was still being stored`, async t => {
  const panel = await mount(t);
  const order = [];
  let release;
  bridge.slow = { action, until: new Promise(resolve => { release = resolve; }) };
  const reported = event => { if (event.detail.history) order.push(name); };
  window.addEventListener("omarkie:glass-history", reported);
  t.after(() => window.removeEventListener("omarkie:glass-history", reported));
  await act(panel);
  await turns();
  assert.equal(bridge.requests.at(-1).action, action, "the write is on its way");
  const mark = store.queueGlassWrite(store.glassScope(vault, note), async () => { await turn(); order.push("mark"); });
  release();
  await mark;
  await turns(20);
  assert.deepEqual(order, [name, "mark"]);
});

test("a mark made between two deletes of one Clear layer keeps its place in the app history", async t => {
  const panel = await mount(t);
  const clear = () => panel.row("ink").querySelector(".glass-layer-clear");
  let release;
  bridge.slow = { action: "delete", until: new Promise(resolve => { release = resolve; }) };
  click(clear());
  await turns(2);
  click(clear());
  await turns();
  assert.equal(bridge.requests.at(-1).magnet, "m1", "the first delete is on its way");
  const mark = store.queueGlassWrite(store.glassScope(vault, note), async () => { await turn(); panel.history.push({ history: "mark" }); });
  release();
  await mark;
  await turns(20);
  assert.deepEqual(panel.history.filter(detail => detail.history).map(detail => detail.history), [{ delete: "m1" }, "mark", { delete: "m2" }]);
  assert.equal(panel.history.filter(detail => detail.reload).length, 1);
});

test("a new layer is named, drawn on, renamed and deleted", async t => {
  const panel = await mount(t);
  click(panel.pick("[data-layer-new]"));
  await turns(2);
  key(panel.pick(".glass-layer-new input"), { key: "Escape" });
  await turns(2);
  assert.ok(panel.pick("[data-layer-new]"), "Escape drops the name");
  click(panel.pick("[data-layer-new]"));
  await turns(2);
  type(panel.pick(".glass-layer-new input"), "   ");
  panel.pick(".glass-layer-new input").dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  await turns();
  assert.equal(panel.layerWrites().length, 0, "a blank name makes no layer");

  click(panel.pick("[data-layer-new]"));
  await turns(2);
  type(panel.pick(".glass-layer-new input"), "  Exam  ");
  key(panel.pick(".glass-layer-new input"), { key: "Enter" });
  await turns(20);
  const made = panel.layerWrites().at(-1);
  assert.equal(made.name, "Exam");
  assert.equal(made.order, 5, "a new layer sits on top");
  const id = made.layer;
  assert.match(id, /^user-/);
  assert.equal(panel.row(id).dataset.manual, "true");
  assert.equal(panel.snapshot().active, id, "the new layer gets the pencil");
  assert.equal(panel.row(id).querySelector(".glass-layer-pencil").getAttribute("aria-pressed"), "true");
  click(panel.row(id).querySelector(".glass-layer-pencil"));
  await turns(2);
  assert.equal(panel.snapshot().active, undefined);
  click(panel.row(id).querySelector(".glass-layer-pencil"));
  await turns(2);

  const rename = () => panel.row(id).querySelector(".glass-layer-name").dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  panel.row("ink").querySelector(".glass-layer-name").dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  await turns(2);
  assert.equal(panel.row("ink").querySelector("input.glass-layer-rename"), null, "automatic layers keep their names");
  rename();
  await turns(2);
  const input = panel.row(id).querySelector("input.glass-layer-rename");
  assert.equal(input.value, "Exam");
  key(input, { key: "Enter" });
  await turns();
  assert.equal(panel.layerWrites().at(-1).name, "Exam", "the same name writes nothing");
  rename();
  await turns(2);
  type(panel.row(id).querySelector("input.glass-layer-rename"), "Finals");
  key(panel.row(id).querySelector("input.glass-layer-rename"), { key: "Enter" });
  await turns(20);
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: id, name: "Finals" });
  assert.equal(panel.row(id).querySelector(".glass-layer-name").textContent, "Finals");

  click(panel.row(id).querySelector(".glass-layer-eye"), { altKey: true });
  await turns(2);
  const remove = () => panel.row(id).querySelector(".glass-layer-delete");
  click(remove());
  await turns(2);
  assert.equal(remove().dataset.confirm, "true");
  click(remove());
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).removed, true);
  assert.equal(panel.row(id), null);
  assert.equal(panel.snapshot().active, undefined);
  assert.equal(panel.snapshot().solo, undefined);
});

test("rows move with Alt+Up, Alt+Down and drag and drop", async t => {
  const panel = await mount(t);
  key(panel.row("notes"), { key: "ArrowUp" });
  key(panel.row("ink"), { key: "ArrowUp", altKey: true });
  key(panel.row("comments"), { key: "ArrowDown", altKey: true });
  await turns();
  assert.equal(panel.layerWrites().length, 0, "the ends stay put and plain arrows do nothing");

  key(panel.row("notes"), { key: "ArrowUp", altKey: true });
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).layer, "notes");
  assert.equal(panel.layerWrites().at(-1).order, 5);
  assert.equal(document.querySelector(".glass-layer-row").dataset.glassLayerRow, "notes");

  key(panel.row("media"), { key: "ArrowDown", altKey: true });
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).layer, "media");
  assert.equal(panel.layerWrites().at(-1).order, 0.5);
  key(panel.row("media"), { key: "ArrowDown", altKey: true });
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).order, -1, "the bottom row moves below the last");

  const drag = (type, node, init = {}) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    event.dataTransfer = { effectAllowed: "", setData() {} };
    node.dispatchEvent(event);
    return event;
  };
  drag("drop", panel.row("ink"));
  await turns(2);
  const writes = panel.layerWrites().length;
  drag("dragstart", panel.row("comments"));
  await turns(2);
  assert.equal(panel.row("comments").dataset.dragging, "true");
  assert.equal(drag("dragover", panel.row("ink")).defaultPrevented, true);
  assert.equal(drag("dragover", panel.pick(".glass-layer-list")).defaultPrevented, true);
  drag("drop", panel.row("ink"), { clientY: 0 });
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).layer, "comments");
  assert.equal(panel.layerWrites().length, writes + 1);
  drag("dragstart", panel.row("comments"));
  drag("drop", panel.row("cards"), { clientY: 5 });
  await turns(20);
  assert.equal(panel.layerWrites().at(-1).layer, "comments", "dropping on the lower half goes below the target");
  drag("dragstart", panel.row("ink"));
  drag("drop", panel.row("ink"));
  drag("dragend", panel.row("ink"));
  await turns(4);
  assert.equal(panel.row("ink").dataset.dragging, undefined);
});

test("a refused change shows the bridge's error, and outside changes reload the layers", async t => {
  const panel = await mount(t);
  bridge.fail = true;
  click(panel.row("notes").querySelector(".glass-layer-lock"));
  await turns(20);
  assert.deepEqual(panel.notices, ["The layer is busy."]);
  assert.equal(panel.row("notes").querySelector(".glass-layer-lock").getAttribute("aria-pressed"), "false", "the reload puts the saved state back");

  const reads = () => bridge.requests.filter(request => request.action === "layers").length;
  const before = reads();
  changed?.({ note: "Other.md", action: "layer" });
  changed?.({ note, action: "move" });
  changed?.(undefined);
  bridge.counts = { ...bridge.counts, media: 4 };
  changed?.({ note, action: "add" });
  await wait(200);
  await turns();
  assert.equal(reads(), before + 1);
  assert.equal(panel.row("media").querySelector("small").textContent, "4");
});

test("unsaved notes and Glass rows from other features", async t => {
  const stop = [
    layerRows.registerLayerRow("board", ({ shortcut }) => createElement("span", { className: "board-row" }, `board ${shortcut}`)),
    layerRows.registerLayerRow("exam", ({ shortcut }) => createElement("span", { className: "exam-row" }, `exam ${shortcut}`)),
    layerRows.registerLayerRow("landmarks", () => createElement("span", { className: "landmarks-row" }, "landmarks")),
  ];
  t.after(() => { for (const unregister of stop) unregister(); });
  const panel = await mount(t, { saved: false });
  assert.equal(panel.pick(".board-row").textContent, "board 0");
  assert.equal(panel.pick(".exam-row").textContent, "exam 6");
  assert.ok(panel.pick(".landmarks-row"));
  const eye = panel.row("ink").querySelector(".glass-layer-eye");
  assert.equal(eye.disabled, true);
  assert.match(eye.title, /Save the note/);
  assert.equal(panel.row("ink").getAttribute("draggable"), "false");
  key(panel.row("notes"), { key: "ArrowUp", altKey: true });
  await turns();
  assert.equal(panel.layerWrites().length, 0);
});

test("the board button opens the board, and an empty note explains where layers come from", async t => {
  const panel = await mount(t, { studyCounts: {} });
  click(panel.pick(".glass-layer-board-open"));
  assert.equal(panel.boards.length, 1);
  bridge.counts = Object.fromEntries(auto.map(id => [id, 0]));
  changed?.({ note, action: "delete" });
  await wait(200);
  await turns();
  assert.ok(panel.pick(".glass-layers-empty"));
  panel.render({ openBoard: undefined });
  await turns();
  assert.equal(panel.pick(".glass-layer-board-open").disabled, true);
});

test("a row shows its eye, name and count, and More opens its lock and opacity", async t => {
  const panel = await mount(t);
  assert.deepEqual([...document.querySelectorAll(".glass-layer-list > li")].map(node => node.dataset.glassLayerRow), auto);
  const settings = () => panel.row("ink").querySelector(".glass-layer-settings");
  assert.equal(panel.row("ink").querySelector("small").textContent, "3");
  assert.equal(settings().hidden, true);
  click(panel.pick('[data-layer-more="ink"]'));
  await turns();
  assert.equal(settings().hidden, false);
  assert.ok(settings().querySelector(".glass-layer-opacity input"));
  assert.equal(document.querySelectorAll(".glass-layer-settings:not([hidden])").length, 1, "one row is open at a time");
  click(panel.row("ink").querySelector(".glass-layer-lock"));
  await turns();
  assert.deepEqual(panel.layerWrites().at(-1), { note, vault, action: "layer", layer: "ink", locked: true });
});

test("a layer name over the limit is never cut: it stays with the reason, comes back after a reload and saves once shortened", async t => {
  const long = "Upper limb ".repeat(8).trim();
  const { createRoot } = await import("react-dom/client");
  const first = await mount(t);
  click(first.pick("[data-layer-new]"));
  await turns(2);
  type(first.pick(".glass-layer-new input"), long);
  key(first.pick(".glass-layer-new input"), { key: "Enter" });
  await turns(20);
  assert.equal(first.layerWrites().length, 0, "nothing is written cut");
  assert.equal(first.pick(".glass-layer-new input").value, long);
  assert.match(first.pick(".glass-layer-new [role=alert]").textContent, /Too long to save/);

  const reloaded = document.body.appendChild(document.createElement("div"));
  const root = createRoot(reloaded);
  t.after(async () => { root.unmount(); reloaded.remove(); window.localStorage.clear(); await turns(4); });
  root.render(createElement(GlassLayers, { note, vault, glassOn: true, saved: true, studyCounts: {}, onNotice() {} }));
  await turns();
  const input = reloaded.querySelector(".glass-layer-new input");
  assert.equal(input?.value, long);
  type(input, "Upper limb");
  key(input, { key: "Enter" });
  await turns(20);
  assert.equal(first.layerWrites().at(-1).name, "Upper limb");
});
