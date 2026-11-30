import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

// The open folder reaches the window as a native path. The sidebar heading and the Move dialog show its name.
const previous = new Map();
let server, dom, Sidebar, FileOperationDialog;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage"]) expose(key, dom.window[key]);
  expose("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ Sidebar } = await server.ssrLoadModule("/src/components/Sidebar.tsx"));
  ({ FileOperationDialog } = await server.ssrLoadModule("/src/components/WorkspaceDialog.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

async function render(t, element) {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(element));
  return container;
}
const nothing = () => {};
const sidebar = folder => createElement(Sidebar, {
  documents: [], activeId: "", files: [], folder, headings: [], tab: "files", setTab: nothing, select: nothing, openToken: nothing,
  openFolder: nothing, create: nothing, refresh: nothing, close: nothing, jump: nothing, theme: "light", toggleTheme: nothing,
  operation: nothing, search: nothing, recent: nothing, notify: nothing,
});

for (const [platform, flavour, folder] of [
  ["Windows", path.win32, "C:\\Users\\ana\\Medicine"], ["Windows share", path.win32, "\\\\nas\\notes\\Medicine"],
  ["POSIX", path.posix, "/home/ana/Medicine"], ["POSIX with a backslash in the name", path.posix, "/home/ana/Year 1\\2"],
]) {
  const name = flavour.basename(folder);

  test(`${platform}: the sidebar heading is the folder name`, async t => {
    const container = await render(t, sidebar(folder));
    assert.equal(container.querySelector(".sidebar-section-label span").textContent, name);
  });

  test(`${platform}: the Move dialog offers the open folder by name`, async t => {
    const file = flavour.join(folder, "heart.md");
    const container = await render(t, createElement(FileOperationDialog, {
      operation: { action: "move", path: file }, files: [], folder, run: async () => {}, close: nothing,
    }));
    assert.deepEqual([...container.querySelectorAll("select option")].map(option => option.textContent), [name]);
  });
}
