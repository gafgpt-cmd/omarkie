// Intent: regression tests for big-folder inventory, FileTree note-on-note drop, pinned-folder
// delete, colon-named notes on Linux/macOS, unique draft names, and first-save front-matter title
// sync (OMAR-201 faults 3-6, 8-9).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { readNotes, vaultSnapshot } from "../electron/document-workflows.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { newNote, nextDraftName, syncDraftTitle } from "../shared/new-note.mjs";
import { properties } from "../shared/frontmatter.mjs";
import { referenceIndex } from "../shared/references.mjs";

const scratch = [];
const previous = new Map();
let server, dom, FileTree;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage"]) expose(key, dom.window[key]);
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ FileTree } = await server.ssrLoadModule("/src/components/FileTree.tsx"));
});

after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

async function makeTemp(prefix) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

test("scanWhole reaches notes past the 1000-entry folder-view cap and reports depth truncation", async () => {
  const root = await makeTemp("omarkie-big-folder-");
  const vault = path.join(root, "curso");
  for (let subject = 1; subject <= 15; subject++) {
    const subDir = path.join(vault, `A${String(subject).padStart(2, "0")}_Asignatura`);
    await mkdir(subDir, { recursive: true });
    await Promise.all(Array.from({ length: 70 }, (_, idx) => {
      const topic = idx + 1;
      const body = subject === 15 && topic === 70 ? "# Tema 70\n\nzarzaparrilla\n" : `# Tema ${topic}\n`;
      return writeFile(path.join(subDir, `T${String(topic).padStart(2, "0")}_tema.md`), body, "utf8");
    }));
  }

  const store = new DocumentStore(path.join(root, "data"));
  const capped = await store.scan(vault);
  assert.equal(capped.truncated, true);
  assert.equal(capped.files.some(file => file.relative.endsWith("T70_tema.md") && file.relative.startsWith("A15_Asignatura")), false);

  const whole = await store.scanWhole();
  assert.equal(whole.truncated, false);
  const late = whole.files.find(file => file.relative === path.join("A15_Asignatura", "T70_tema.md"));
  assert.ok(late, "scanWhole lists note #1050");
  const opened = await store.openToken(late.token);
  assert.match(opened.content, /zarzaparrilla/);

  let deep = vault;
  for (let depth = 0; depth <= 33; depth++) deep = path.join(deep, `d${depth}`);
  await mkdir(deep, { recursive: true });
  await writeFile(path.join(deep, "bottom.md"), "# Bottom\n", "utf8");
  const deepWhole = await store.scanWhole();
  assert.equal(deepWhole.truncated, true, "depth past 32 marks scanWhole as truncated");
});

test("FileTree dropping a note on another note does not move it to the folder top", async t => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), tree = createRoot(container);
  t.after(() => act(async () => tree.unmount()));
  const moves = [];
  const files = [
    { token: "bio", name: "Bio", relative: "Bio", path: "/vault/Bio", isDirectory: "true" },
    { token: "bio/cell.md", name: "cell.md", relative: "Bio/cell.md", path: "/vault/Bio/cell.md" },
    { token: "bio/dna.md", name: "dna.md", relative: "Bio/dna.md", path: "/vault/Bio/dna.md" },
  ];
  await act(async () => tree.render(createElement(FileTree, {
    files, folder: "/vault", activePath: null, open() {}, context() {}, move: (from, to) => moves.push([from, to]),
    sort: "natural", descending: false, foldersFirst: true,
  })));

  const row = name => [...container.querySelectorAll("button.tree-entry")].find(button => button.textContent === name);
  const dropEvent = dragged => {
    const event = new dom.window.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { types: ["application/x-omarkie-file"], getData: type => type === "application/x-omarkie-file" ? dragged : "" },
    });
    return event;
  };

  // Dropping Bio/cell.md onto Bio/dna.md must not bubble to the root folder drop handler.
  await act(async () => { row("dna.md").dispatchEvent(dropEvent("/vault/Bio/cell.md")); });
  assert.deepEqual(moves, []);

  // Dropping onto a directory still moves into that directory.
  await act(async () => { row("Bio").dispatchEvent(dropEvent("/vault/Bio/cell.md")); });
  assert.deepEqual(moves, [["/vault/Bio/cell.md", "/vault/Bio"]]);
});

test("deleting one pinned note keeps the pinned short list and persists it across restart", async () => {
  const root = await makeTemp("omarkie-pinned-delete-");
  const downloads = path.join(root, "Downloads");
  await mkdir(downloads, { recursive: true });
  const aPath = path.join(downloads, "a.md");
  const bPath = path.join(downloads, "b.md");
  await writeFile(aPath, "# Note A\n\nAlpha body.\n", "utf8");
  await writeFile(bPath, "# Note B\n\nBeta body.\n", "utf8");
  for (let i = 0; i < 15; i++) await writeFile(path.join(downloads, `extra-${i}.md`), `# Extra ${i}\n`, "utf8");

  const dataDir = path.join(root, "data");
  const store = new DocumentStore(dataDir);
  const recA = await store.open(aPath);
  const recB = await store.open(bPath);
  const initial = await store.scan(downloads, [aPath, bPath]);
  assert.equal(initial.pinned, true);
  assert.deepEqual(initial.files.map(file => file.name).sort(), ["a.md", "b.md"]);

  await unlink(bPath);
  const checked = await store.check(recB.id, recB.diskHash);
  assert.equal(checked.missing, true);
  assert.ok(store.pinned, "deleting a pinned note must keep store.pinned");

  const rescanned = await store.scan();
  assert.equal(rescanned.pinned, true);
  assert.deepEqual(rescanned.files.map(file => file.name), ["a.md"]);

  await store.persist({ documents: [recA], activeId: recA.id });
  const restored = new DocumentStore(dataDir);
  await restored.restore();
  const afterRestart = await restored.scan();
  assert.equal(afterRestart.pinned, true);
  assert.deepEqual(afterRestart.files.map(file => file.name), ["a.md"]);
});

test("colon-named notes can be read, snapshotted and resolved on Linux and macOS", { skip: process.platform === "win32" }, async () => {
  const root = await makeTemp("omarkie-colon-");
  const vault = path.join(root, "vault");
  await mkdir(vault, { recursive: true });
  const citedA = "Smith 2020: Dolor cronico.md";
  const citedB = "Smith: Resumen.md";
  await writeFile(path.join(vault, "Indice.md"), "# Indice\n\n![[Smith 2020: Dolor cronico]]\n\n![[Smith: Resumen]]\n", "utf8");
  await writeFile(path.join(vault, citedA), "# Smith 2020\n\nHallazgo clinico clave.\n", "utf8");
  await writeFile(path.join(vault, citedB), "# Resumen\n\nNota con dos puntos sin espacio.\n", "utf8");

  const store = new DocumentStore(path.join(root, "data"));
  await store.scan(vault);
  const read = await readNotes(store, [citedA, citedB]);
  assert.deepEqual(read.map(note => note.relative), [citedA, citedB]);
  assert.match(read[0].content, /Hallazgo clinico clave/);
  assert.match(read[1].content, /dos puntos sin espacio/);

  const snap = await vaultSnapshot(store);
  assert.equal(snap.truncated, false);
  const index = referenceIndex(snap);
  const from = index.notes.find(note => note.relative === "Indice.md");
  assert.equal(index.resolve(from, "Smith 2020: Dolor cronico").state, "resolved");
  assert.equal(index.resolve(from, "Smith: Resumen").state, "resolved");
  assert.equal(index.resolve(from, "file:///outside").state, "escape");
});

test("nextDraftName avoids collisions when earlier drafts are closed", () => {
  const first = "Untitled.md";
  const numbered = count => `Untitled ${count}.md`;
  assert.equal(nextDraftName([], first, numbered), "Untitled.md");
  assert.equal(nextDraftName(["Untitled.md"], first, numbered), "Untitled 2.md");
  assert.equal(nextDraftName(["Untitled 2.md"], first, numbered), "Untitled.md");
  assert.equal(nextDraftName(["Untitled.md", "Untitled 2.md"], first, numbered), "Untitled 3.md");
});

test("first save of an unsaved draft updates matching front-matter title and preserves custom titles", async () => {
  const root = await makeTemp("omarkie-draft-title-");
  const vault = path.join(root, "vault");
  await mkdir(vault, { recursive: true });
  const store = new DocumentStore(path.join(root, "data"));

  const draftContent = newNote("Untitled.md") + "Notas de seminario.\n";
  await store.registerDraft({ id: "d1", path: null, name: "Untitled.md", content: draftContent, savedContent: "", diskHash: null, lineEnding: "\n" });
  const dest = path.join(vault, "Seminario.md");
  const saved = await store.save("d1", draftContent, dest);
  assert.equal(properties(saved.content).title, "Seminario");
  assert.equal(properties(await readFile(dest, "utf8")).title, "Seminario");

  // A custom title typed by the user must not be overwritten on save.
  const custom = draftContent.replace('title: "Untitled"', 'title: "Mi titulo propio"');
  assert.equal(properties(syncDraftTitle(custom, "Untitled.md", "Otro.md")).title, "Mi titulo propio");
});
