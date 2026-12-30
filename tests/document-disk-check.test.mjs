import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

// Every 1.8 s an open window asks the main process whether its notes changed on disk.
const previous = new Map();
let server, dom, useDocuments, bridge;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  window.desktop = new Proxy({}, {
    get(_, name) {
      if (name === "onFileOperation" || name === "onExternalMoves" || name === "onGlassDrain") return () => () => {};
      if (name === "language") return undefined;
      return async (...args) => {
        bridge.calls.push([name, ...args]);
        return { ok: true, value: await bridge.answers[name]?.(...args) };
      };
    },
  });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage"]) expose(key, window[key]);
  expose("getComputedStyle", window.getComputedStyle.bind(window));
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ useDocuments } = await server.ssrLoadModule("/src/useDocuments.ts"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

const record = { id: "/vault/note.md", path: "/vault/note.md", name: "note.md", content: "saved", savedContent: "saved", diskHash: "hash", lineEnding: "\n" };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const turns = async (count = 10) => { for (let at = 0; at < count; at++) await act(async () => { await new Promise(resolve => setImmediate(resolve)); }); };

async function openWindow(t, answers, canPrepare = () => true) {
  const { createRoot } = await import("react-dom/client");
  bridge = {
    calls: [],
    answers: {
      restore: async () => ({ documents: [record], activeId: record.id, folder: "/vault" }),
      scan: async () => ({ folder: "/vault", files: [] }),
      recent: async () => [],
      ...answers,
    },
  };
  t.mock.timers.enable({ apis: ["setInterval"] });
  let session;
  const root = createRoot(document.getElementById("root"));
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(function Window() { session = useDocuments(canPrepare); return null; })));
  assert.equal(session.ready, true);
  return {
    session: () => session,
    called: name => bridge.calls.filter(([call]) => call === name),
    async tick() { t.mock.timers.tick(1800); await turns(); },
  };
}

test("no disk check runs while the editor cannot hand over its text, and the next one runs once it can", async t => {
  let composing = true;
  const app = await openWindow(t, { check: async () => null }, () => !composing);
  await app.tick();
  assert.equal(app.called("check").length, 0, "an IME composition holds the check");
  composing = false;
  await app.tick();
  assert.equal(app.called("check").length, 1);
});

test("a disk change reported while a save of the same note is in flight is left to that save", async t => {
  const check = deferred(), save = deferred();
  const app = await openWindow(t, {
    check: () => check.promise,
    save: () => save.promise,
  });
  await app.tick();
  assert.equal(app.called("check").length, 1);
  let saving;
  await act(async () => { saving = app.session().save(); });
  await turns();
  assert.equal(app.called("save").length, 1, "the save started while the check was waiting");
  check.resolve({ content: "edited elsewhere", diskHash: "other" });
  await turns();
  assert.equal(app.called("acceptDisk").length, 0, "a note being saved never takes the disk's text");
  assert.equal(app.session().documents[0].conflict, undefined, "the check marks nothing");
  save.resolve({ path: record.path, name: record.name, diskHash: "saved-hash" });
  await act(async () => { await saving; });
  assert.equal(app.session().documents[0].diskHash, "saved-hash");
});

test("a check that started before a save and answers before the next render never calls that save a conflict", async t => {
  const check = deferred(), save = deferred();
  const app = await openWindow(t, { check: () => check.promise, save: () => save.promise });
  await act(async () => app.session().update(record.id, { content: "edited" }));
  await app.tick();
  assert.equal(app.called("check").length, 1);
  await act(async () => {
    const saving = app.session().save();
    save.resolve({ path: record.path, name: record.name, diskHash: "saved-hash" });
    await saving;
    // No render yet: the check now reports the window's own save as a disk change.
    check.resolve({ content: "edited", diskHash: "saved-hash" });
    for (let at = 0; at < 10; at++) await Promise.resolve();
  });
  await turns();
  const note = app.session().documents[0];
  assert.equal(note.diskHash, "saved-hash");
  assert.notEqual(note.conflict, true, "its own save is no outside change, so the next Ctrl+S still writes");
});

test("a Glass merge reload that lands while a switched-away note is still composing never lets autosave overwrite the merge", async t => {
  const other = { ...record, id: "/vault/other.md", path: "/vault/other.md", name: "other.md" };
  const merged = { ...record, content: "merged", savedContent: "merged", diskHash: "merged-hash" };
  const reload = deferred();
  let composing = false;
  const app = await openWindow(t, {
    restore: async () => ({ documents: [record, other], activeId: record.id, folder: "/vault" }),
    reload: () => reload.promise,
    save: async () => ({ path: record.path, name: record.name, diskHash: "overwritten" }),
  }, () => !composing);
  let reloading;
  await act(async () => { reloading = app.session().reload({ id: record.id, path: record.path, folder: "/vault" }); });
  composing = true;
  await act(async () => app.session().setActiveId(other.id));
  reload.resolve(merged);
  await act(async () => { await reloading; });
  composing = false;
  await act(async () => app.session().update(record.id, { content: "saved中文" }));
  await new Promise(resolve => setTimeout(resolve, 1400));
  await turns();
  const note = app.session().documents.find(item => item.id === record.id);
  assert.deepEqual(app.called("save"), [], "autosave never writes the pre-merge text over the merge");
  assert.equal(note.diskHash, "hash", "the note keeps the hash of the text its editor still holds");
  assert.equal(note.conflict, true, "the merge waits behind a conflict instead");
});

test("a Glass merge reload for a note never active during the reload applies while another note composes", async t => {
  const other = { ...record, id: "/vault/other.md", path: "/vault/other.md", name: "other.md" };
  const merged = { ...other, content: "merged", savedContent: "merged", diskHash: "merged-hash" };
  const reload = deferred();
  let composing = false;
  const app = await openWindow(t, {
    restore: async () => ({ documents: [record, other], activeId: record.id, folder: "/vault" }),
    reload: () => reload.promise,
  }, () => !composing);
  let reloading;
  await act(async () => { reloading = app.session().reload({ id: other.id, path: other.path, folder: "/vault" }); });
  composing = true;
  reload.resolve(merged);
  await act(async () => { await reloading; });
  const note = app.session().documents.find(item => item.id === other.id);
  assert.equal(note.content, "merged");
  assert.equal(note.diskHash, "merged-hash");
  assert.equal(note.conflict, false);
});
