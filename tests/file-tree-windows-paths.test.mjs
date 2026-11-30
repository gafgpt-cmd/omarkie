import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

// A folder scan lists every entry with its native path and its path relative to the folder, as path.relative
// gives it (electron/store.mjs): "course\heart.md" on Windows. The sidebar tree nests entries from that list.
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
});

// The same listing a scan of this folder returns: folders first seen, then what they hold.
const layout = [["course", true], ["course/heart.md", false], ["course/unit", true], ["course/unit/valves.md", false], ["course2", true], ["course2/lungs.md", false], ["readme.md", false]];
function scan(flavour, root) {
  return layout.map(([entry, directory]) => {
    const file = flavour.join(root, ...entry.split("/"));
    return { token: entry, name: flavour.basename(file), relative: flavour.relative(root, file), path: file, ...(directory ? { isDirectory: "true" } : {}) };
  });
}
// The tree as nested names, read back from the rendered rows.
function shown(container) {
  const rows = parent => [...parent.children].filter(row => row.getAttribute("role") === "treeitem").map(row => {
    const name = row.querySelector(":scope > button").textContent, group = row.querySelector(":scope > [role=group]");
    return group ? { [name]: rows(group) } : name;
  });
  return rows(container.querySelector("[role=tree]"));
}

for (const [platform, flavour, root] of [["Windows", path.win32, "C:\\vault"], ["POSIX", path.posix, "/vault"]]) {
  test(`${platform}: the file tree nests each entry inside its folder`, async t => {
    const { createRoot } = await import("react-dom/client");
    const container = document.getElementById("root"), tree = createRoot(container);
    t.after(() => act(async () => tree.unmount()));
    const opened = [];
    await act(async () => tree.render(createElement(FileTree, {
      files: scan(flavour, root), folder: root, activePath: null, open: token => opened.push(token), context() {}, move() {},
      sort: "natural", descending: false, foldersFirst: true,
    })));
    assert.deepEqual(shown(container), [
      { course: [{ unit: ["valves.md"] }, "heart.md"] },
      { course2: ["lungs.md"] },
      "readme.md",
    ]);
    // Collapsing a folder hides what it holds and nothing else.
    const row = name => [...container.querySelectorAll("button.tree-entry")].find(button => button.textContent === name);
    await act(async () => row("course").click());
    assert.deepEqual(shown(container), ["course", { course2: ["lungs.md"] }, "readme.md"]);
    await act(async () => row("lungs.md").click());
    assert.deepEqual(opened, ["course2/lungs.md"]);
  });
}

test("POSIX: a backslash in a file name does not move the file into a folder", async t => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), tree = createRoot(container);
  t.after(() => act(async () => tree.unmount()));
  const files = [
    { token: "a", name: "a", relative: "a", path: "/vault/a", isDirectory: "true" },
    { token: "a/in.md", name: "in.md", relative: "a/in.md", path: "/vault/a/in.md" },
    { token: "a\\b.md", name: "a\\b.md", relative: "a\\b.md", path: "/vault/a\\b.md" },
  ];
  await act(async () => tree.render(createElement(FileTree, {
    files, folder: "/vault", activePath: null, open() {}, context() {}, move() {}, sort: "natural", descending: false, foldersFirst: true,
  })));
  assert.deepEqual(shown(container), [{ a: ["in.md"] }, "a\\b.md"]);
});
