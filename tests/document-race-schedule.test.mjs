import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import fc from "fast-check";
import { DocumentStore } from "../electron/store.mjs";
import { ordered, propertyOptions, scheduleSteps, scheduledCall } from "./race-harness.mjs";

// The window's save, autosave, disk check and Tutor replies all wait on the main process.
// The scheduler picks when each request lands and each reply comes back, against typing, outside edits and note switches.
const previous = new Map();
let server, dom, useDocuments, useLiveTutor, PreferencesDialog, defaultPreferences, host, createRoot;
const desktop = { answers: {}, listeners: new Set() };

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  window.desktop = new Proxy({}, {
    get(_, name) {
      if (name === "onFileOperation") return () => () => {};
      if (name === "onTutor") return callback => { desktop.listeners.add(callback); return () => desktop.listeners.delete(callback); };
      if (name === "language" || name === "then") return undefined;
      return async (...args) => {
        try { return { ok: true, value: await desktop.answers[name]?.(...args) }; }
        catch (error) { return { ok: false, error: error.message, code: error.code }; }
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
  ({ useLiveTutor } = await server.ssrLoadModule("/src/components/tutor-live.ts"));
  ({ PreferencesDialog } = await server.ssrLoadModule("/src/components/PreferencesDialog.tsx"));
  ({ host } = await server.ssrLoadModule("/src/host.ts"));
  ({ defaultPreferences } = await server.ssrLoadModule("/src/preferences.ts"));
  ({ createRoot } = await import("react-dom/client"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

const raceScheduler = () => fc.scheduler({ act: work => act(async () => { await work(); }) });
const settle = async s => {
  do {
    await s.waitIdle();
    await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  } while (s.count() > 0);
};

const hash = text => `hash:${text}`;
const note = { id: "/vault/note.md", path: "/vault/note.md", name: "note.md", lineEnding: "\n" };

// Typing, Ctrl+S, the autosave and disk-check timers and an outside editor writing the file, in the order the person did them.
const documentStep = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("a", "b", "c").map(key => ({ type: key })) },
  { weight: 2, arbitrary: fc.constant({ save: true }) },
  { weight: 2, arbitrary: fc.constant({ autosave: true }) },
  { weight: 2, arbitrary: fc.constant({ check: true }) },
  { weight: 1, arbitrary: fc.constant({ outside: true }) },
);

test("save, autosave and the disk check never lose typing, never overwrite an outside edit and never invent a conflict", async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  await fc.assert(fc.asyncProperty(raceScheduler(), fc.array(documentStep, { minLength: 1, maxLength: 14 }), async (s, steps) => {
    let disk = { content: "start", hash: hash("start") }, outside = 0, typed = "start";
    const written = new Set(["start"]);
    desktop.answers = {
      restore: async () => ({ documents: [{ ...note, content: "start", savedContent: "start", diskHash: disk.hash }], activeId: note.id, folder: "/vault" }),
      scan: async () => ({ folder: "/vault", files: [] }),
      recent: async () => [],
      persist: async () => undefined,
      save: scheduledCall(s, "save", (id, content, saveAs, force, { expectedHash }) => {
        if (!force && expectedHash !== disk.hash) throw Object.assign(new Error("The file changed on disk."), { code: "EXTERNAL_CHANGE" });
        disk = { content, hash: hash(content) };
        written.add(content);
        return { path: note.path, name: note.name, diskHash: disk.hash };
      }),
      check: scheduledCall(s, "check", (id, known) => known === disk.hash ? null : { content: disk.content, diskHash: disk.hash }),
      acceptDisk: scheduledCall(s, "acceptDisk", (id, content, diskHash) => ({ content, diskHash, lineEnding: "\n" })),
    };
    let session;
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(createElement(function Window() { session = useDocuments(() => true); return null; })));
    try {
      assert.equal(session.ready, true);
      const stepped = scheduleSteps(s, steps, step => {
        if ("type" in step) { typed += step.type; session.update(note.id, { content: typed }); }
        else if (step.save) void session.save();
        else if (step.autosave) t.mock.timers.tick(1200);
        else if (step.check) t.mock.timers.tick(1800);
        else { outside += 1; disk = { content: `outside ${outside}`, hash: hash(`outside ${outside}`) }; }
      });
      await settle(s);
      await stepped();
      // One last Ctrl+S, then whatever the window still shows must be on disk unless it is holding a conflict.
      await act(async () => { void session.save(); });
      await settle(s);
      const record = session.documents.find(item => item.id === note.id);
      if (record.diskHash === disk.hash) assert.equal(record.savedContent, disk.content, "the window's idea of the disk matches the disk");
      assert.ok(record.content === typed || written.has(typed), "the newest typing is on screen or was saved before it was replaced");
      if (!outside) {
        assert.notEqual(record.conflict, true, "no outside edit, no conflict");
        assert.equal(disk.content, typed, "with no outside edit the disk ends on the newest typing");
      } else if (!record.conflict) assert.equal(disk.content, record.content, "a window that is not in conflict ends in step with the disk");
    } finally {
      await act(async () => root.unmount());
    }
  }), propertyOptions(t, { numRuns: 60 }));
});

// Found by the property above (seed 1592598566): two presses woke from the same write and both sent the old disk hash.
test("Ctrl+S pressed again and again while a write is out never reports a conflict nobody made", async () => {
  let disk = hash("start");
  const writes = [];
  desktop.answers = {
    restore: async () => ({ documents: [{ ...note, content: "start", savedContent: "start", diskHash: disk }], activeId: note.id, folder: "/vault" }),
    scan: async () => ({ folder: "/vault", files: [] }),
    recent: async () => [],
    persist: async () => undefined,
    save: (id, content, saveAs, force, { expectedHash }) => new Promise((resolve, reject) => writes.push(() => {
      if (!force && expectedHash !== disk) return reject(Object.assign(new Error("The file changed on disk."), { code: "EXTERNAL_CHANGE" }));
      disk = hash(content);
      resolve({ path: note.path, name: note.name, diskHash: disk });
    })),
  };
  let session;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(function Window() { session = useDocuments(() => true); return null; })));
  try {
    await act(async () => {
      void session.save(); void session.save(); void session.save();
      session.update(note.id, { content: "start typed" });
    });
    while (writes.length) await act(async () => { writes.shift()(); await new Promise(resolve => setImmediate(resolve)); });
    const record = session.documents.find(item => item.id === note.id);
    assert.notEqual(record.conflict, true, "no outside edit, no conflict");
    assert.equal(disk, hash("start typed"));
    assert.equal(record.savedContent, "start typed");
  } finally {
    await act(async () => root.unmount());
  }
});

// Bug this guards: the session save waits for a pause in typing, and a language switch reloads the window before it is sent.
test("a language switch right after typing in a new note brings that note back with its text", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new DocumentStore(path.join(directory, "recovery")), file = path.join(directory, "note.md");
  await writeFile(file, "# Already open\n");
  const opened = await store.open(file);
  await store.persist({ documents: [opened], activeId: opened.id });
  // Nothing ticks this clock: the save waiting for a pause never fires, as when the page is gone first.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reloaded = Promise.withResolvers();
  desktop.answers = {
    restore: () => store.restore(),
    persist: session => store.persist(session),
    registerDraft: record => store.registerDraft(record),
    recent: async () => [],
    conversionSettings: async () => ({ pandoc: "", word: false }),
    spellcheckLanguages: async () => [],
    // The app reloads the window here, and the new page's first request is the session.
    setLanguage: () => { reloaded.resolve(store.restore()); },
  };
  let session;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(function Window() {
    session = useDocuments(() => true);
    return createElement(PreferencesDialog, {
      value: defaultPreferences, themes: [], background: null, close() {},
      saveSession: () => host.persist({ documents: session.documents, activeId: session.activeId }),
    });
  })));
  try {
    while (!session.ready) await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
    await act(() => session.create({ name: "new.md", body: "" }));
    await act(async () => session.update(session.activeId, { content: "typed just now" }));
    const picker = [...document.querySelectorAll("select")].find(select => [...select.options].some(option => option.value === "es"));
    await act(async () => {
      picker.value = "es";
      picker.dispatchEvent(new window.Event("change", { bubbles: true }));
      await reloaded.promise;
    });
    const { documents, activeId } = await reloaded.promise;
    assert.equal(documents.find(record => record.id === activeId)?.content, "typed just now");
  } finally {
    await act(async () => root.unmount());
  }
});

// The Tutor's answer comes from an outside agent at any time: after the note changed, after the ask expired, or after a newer ask.
const tutorStep = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("why", "how", "what").map(question => ({ ask: question })) },
  { weight: 1, arbitrary: fc.constant({ switch: true }) },
  { weight: 1, arbitrary: fc.constant({ expire: true }) },
);
const target = { block: "A paragraph.", quote: "A paragraph.", headings: ["Note"], line: 3 };

test("a Tutor reply reaches only the ask and the note it answers, and every ask settles once", async t => {
  await fc.assert(fc.asyncProperty(raceScheduler(), fc.array(tutorStep, { minLength: 1, maxLength: 10 }), async (s, steps) => {
    const sends = [], received = [];
    let shown = "a.md", count = 0, binding, ask;
    // The main process handles one Tutor request at a time, in the order they were sent, and its replies and events share one pipe back.
    const toMain = ordered(s), fromMain = ordered(s);
    const emit = event => {
      if (!binding) return;
      const lease = binding.lease;
      void fromMain(`${event.type} ${event.id}`, () => { for (const listener of [...desktop.listeners]) listener({ ...event, lease }); });
    };
    // The agent picks the ask up and answers it whenever it likes; an ask the window dropped gets nothing more.
    const agent = current => s.schedule(Promise.resolve(), `agent sees ${current.id}`)
      .then(() => { if (ask !== current) return false; emit({ type: "receipt", id: current.id, owner: "agent", status: "seen" }); return true; })
      .then(seen => seen && s.schedule(Promise.resolve(), `agent answers ${current.id}`))
      .then(() => { if (ask !== current || current.done) return; current.done = true; emit({ type: "reply", id: current.id, owner: "agent", text: `answer to ${current.question}` }); });
    desktop.listeners.clear();
    // The main session's rules: a new lease or note drops the old binding and its ask, one open ask per window, an answered ask says nothing more.
    desktop.answers = {
      tutorBridge: scheduledCall(s, "tutor", (id, request) => {
        if (request.action === "detach") { if (binding?.lease === request.lease) binding = ask = undefined; return; }
        if (request.action === "agents") return { agents: [] };
        if (binding && (binding.lease !== request.lease || binding.note !== id)) binding = ask = undefined;
        binding = { lease: request.lease, note: id };
        if (request.action === "attach") return { vault: "/vault" };
        if (ask && !ask.done) throw new Error("Only one Tutor request at a time.");
        ask = { id: `ask-${++count}`, question: request.question };
        emit({ type: "receipt", id: ask.id, owner: null, status: "queued" });
        void agent(ask);
        return { id: ask.id };
      }, { inbound: toMain, outbound: fromMain }),
    };
    let tutor;
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const Panel = ({ id }) => {
      tutor = useLiveTutor(id, true, () => {}, async reply => { received.push({ note: id, now: shown, body: reply.body, question: reply.question }); });
      return null;
    };
    await act(async () => root.render(createElement(Panel, { id: shown })));
    await settle(s);
    try {
      const stepped = scheduleSteps(s, steps, step => {
        if ("ask" in step) {
          const note = shown;
          sends.push(tutor.send({ anchor: target, verb: "answer" }, step.ask).then(reply => ({ note, now: shown, question: step.ask, reply })));
        } else if (step.switch) {
          shown = shown === "a.md" ? "b.md" : "a.md";
          root.render(createElement(Panel, { id: shown }));
        } else if (ask) {
          // The ask outlived its time on the main side.
          const expired = ask;
          ask = undefined;
          if (!expired.done) emit({ type: "expired", id: expired.id });
        }
      });
      await settle(s);
      await stepped();
      const pending = Symbol("pending");
      const answers = await Promise.all(sends.map(send => Promise.race([send, new Promise(resolve => setImmediate(() => resolve(pending)))])));
      assert.ok(!answers.includes(pending), "every Tutor ask settles");
      for (const { note, now, question, reply } of answers) if (reply) {
        assert.equal(reply.question, question, "an ask settles with its own question");
        assert.equal(reply.body, `answer to ${question}`, "an ask settles with the answer to its own question");
        assert.equal(note, now, "an answer only reaches the note that is still open");
      }
      for (const item of received) {
        assert.equal(item.note, item.now, "a stored answer belongs to the note on screen");
        assert.equal(item.body, `answer to ${item.question}`);
      }
    } finally {
      await act(async () => root.unmount());
    }
  }), propertyOptions(t, { numRuns: 80 }));
});
