import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

// The main process moves and trashes files, then tells the window which native paths changed. Its own records
// follow path.sep (electron/workspace.mjs); the window's open notes must follow the same paths on every platform.
const previous = new Map();
let server, dom, useDocuments, bridge;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  // The preload bridge: calls answer { ok, value }; the file-operation listener is handed over as it is.
  window.desktop = new Proxy({}, {
    get(_, name) {
      if (name === "onFileOperation") return callback => { bridge.operation = callback; return () => { bridge.operation = undefined; }; };
      if (name === "onGlassDrain") return () => {};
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

const note = (file, flavour, content = "saved") => ({
  id: file, path: file, name: flavour.basename(file), content, savedContent: "saved", diskHash: "hash", lineEnding: "\n",
});

// Opens a window whose session holds the given notes, inside the given folder.
async function openWindow(t, folder, documents) {
  const { createRoot } = await import("react-dom/client");
  bridge = {
    calls: [], operation: undefined,
    answers: {
      restore: async () => ({ documents, activeId: documents[0].id, folder }),
      scan: async () => ({ folder, files: [] }),
      recent: async () => [],
      confirmClose: async () => "cancel",
    },
  };
  let session;
  const root = createRoot(document.getElementById("root"));
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(function Window() { session = useDocuments(); return null; })));
  assert.equal(session.ready, true);
  assert.equal(typeof bridge.operation, "function", "the window listens for file operations");
  return {
    open: () => session.documents.map(record => ({ path: record.path, name: record.name })),
    asked: () => bridge.calls.filter(([name]) => name === "confirmClose").map(([, name]) => name),
    async operation(phase, change) {
      let answer;
      await act(async () => { answer = await bridge.operation(phase, change); });
      return answer;
    },
  };
}

for (const [platform, flavour, root] of [["Windows", path.win32, "C:\\vault"], ["POSIX", path.posix, "/vault"]]) {
  const at = (...parts) => flavour.join(root, ...parts);

  test(`${platform}: trashing a folder asks about an unsaved note inside it`, async t => {
    const app = await openWindow(t, root, [note(at("course", "heart.md"), flavour, "unsaved edit"), note(at("other.md"), flavour, "unsaved too")]);
    assert.equal(await app.operation("prepare", { removedPath: at("course") }), false, "cancelling the prompt cancels the trash");
    assert.deepEqual(app.asked(), ["heart.md"]);
    await app.operation("release", {});
  });

  test(`${platform}: a trashed folder closes the notes inside it and no others`, async t => {
    const app = await openWindow(t, root, [note(at("course", "heart.md"), flavour), note(at("course", "unit", "valves.md"), flavour), note(at("course2", "lungs.md"), flavour), note(at("other.md"), flavour)]);
    assert.equal(await app.operation("commit", { removedPath: at("course") }), true);
    assert.deepEqual(app.open().map(record => record.path), [at("course2", "lungs.md"), at("other.md")]);
  });

  test(`${platform}: a renamed folder carries its open notes along`, async t => {
    const app = await openWindow(t, root, [note(at("course", "heart.md"), flavour), note(at("course", "unit", "valves.md"), flavour), note(at("course2", "lungs.md"), flavour)]);
    assert.equal(await app.operation("commit", { fromPath: at("course"), toPath: at("cardio") }), true);
    assert.deepEqual(app.open(), [
      { path: at("cardio", "heart.md"), name: "heart.md" },
      { path: at("cardio", "unit", "valves.md"), name: "valves.md" },
      { path: at("course2", "lungs.md"), name: "lungs.md" },
    ]);
  });

  test(`${platform}: a renamed note shows its new file name`, async t => {
    const app = await openWindow(t, root, [note(at("other.md"), flavour)]);
    assert.equal(await app.operation("commit", { fromPath: at("other.md"), toPath: at("notes", "renamed.md") }), true);
    assert.deepEqual(app.open(), [{ path: at("notes", "renamed.md"), name: flavour.basename(at("notes", "renamed.md")) }]);
    assert.equal(app.open()[0].name, "renamed.md");
  });
}

test("POSIX: a backslash inside a file name is part of the name", async t => {
  const app = await openWindow(t, "/vault", [note("/vault/other.md", path.posix)]);
  await app.operation("commit", { fromPath: "/vault/other.md", toPath: "/vault/a\\b.md" });
  assert.deepEqual(app.open(), [{ path: "/vault/a\\b.md", name: "a\\b.md" }]);
});
