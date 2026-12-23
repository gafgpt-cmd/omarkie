import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

process.env.OMARKIE_LANGUAGE = "en";

// The drawing engine needs a real canvas; the board only hands it a scene and listens for changes.
const canvas = {
  name: "board-canvas-stub", enforce: "pre",
  resolveId(id) { if (id.startsWith("@excalidraw/excalidraw")) return id.endsWith(".css") ? "\0board-style" : "\0board-canvas"; },
  load(id) {
    if (id === "\0board-style") return "export default {};";
    if (id === "\0board-canvas") return "export function Excalidraw(props) { globalThis.boardCanvas = props; return null; }";
  },
};

const previous = new Map(), boards = new Map();
let server, dom, BoardView, opened = 0;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const blank = () => ({ type: "excalidraw", version: 2, source: "omarkie", elements: [], appState: {}, files: {} });
const shape = (id, version = 1) => ({ id, version, versionNonce: version, isDeleted: false });
const saved = () => ({ ok: true, value: {} });
// One turn of the event loop, as a reply from the main process takes. React renders between turns on its own:
// waiting inside act() would never return while a component keeps updating itself.
const turn = () => new Promise(resolve => setImmediate(resolve));
async function turns(count) { for (let at = 0; at < count; at++) await turn(); }

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  // The preload bridge: every call answers { ok, value } or { ok: false, error }.
  window.desktop = {
    async glass(request) {
      const board = boards.get(request.magnet);
      // A board whose test is over gets no more answers, so nothing it left running outlives the test.
      if (!board) return new Promise(() => {});
      board.requests.push(request);
      await turn();
      return request.mode === "load" ? { ok: true, value: { scene: blank() } } : board.reply(request);
    },
  };
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage", "MutationObserver"]) expose(key, window[key]);
  expose("getComputedStyle", window.getComputedStyle.bind(window));
  server = await createServer({
    configFile: false, plugins: [canvas, react()], appType: "custom", ssr: { noExternal: [/^@excalidraw\//] },
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  BoardView = (await server.ssrLoadModule("/src/components/BoardView.tsx")).default;
});
after(async () => {
  await server?.close();
  dom?.window.close();
  delete globalThis.boardCanvas;
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

async function openBoard(t) {
  const { createRoot } = await import("react-dom/client");
  const magnet = `board-${++opened}`, bridge = { requests: [], reply: saved };
  boards.set(magnet, bridge);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = createRoot(document.getElementById("root"));
  let closed = 0;
  t.after(async () => { boards.delete(magnet); root.unmount(); await turns(5); });
  root.render(createElement(BoardView, { note: "Anatomy.md", magnet, name: "Heart", close() { closed++; } }));
  await turns(10);
  assert.equal(typeof globalThis.boardCanvas?.onChange, "function", "the board mounted its canvas");
  return {
    saves: () => bridge.requests.filter(request => request.mode === "save"),
    reply(next) { bridge.reply = next; },
    draw(elements) { globalThis.boardCanvas.onChange(elements, {}, {}); },
    async settle() { t.mock.timers.tick(700); await turns(40); },
    closed: () => closed,
  };
}
const status = () => document.querySelector(".board-status").textContent;
const alerts = () => [...document.querySelectorAll("[role=alert]")].map(item => item.textContent);

test("a board edit is saved once after the pause", async t => {
  const board = await openBoard(t);
  board.draw([shape("a")]);
  assert.equal(board.saves().length, 0, "nothing is written before the pause ends");
  await board.settle();
  assert.equal(board.saves().length, 1);
  assert.deepEqual(board.saves()[0].scene.elements, [shape("a")]);
  assert.equal(status(), "Saved locally");
});

test("a save that fails is not repeated until the board changes again", async t => {
  const board = await openBoard(t);
  board.reply(() => ({ ok: false, error: "A board is limited to 16 MB. Split it into smaller boards." }));
  board.draw([shape("a")]);
  await board.settle();
  assert.equal(board.saves().length, 1, "one edit asks for one save, however long the failure is left alone");
  assert.equal(status(), "Not saved");
  assert.deepEqual(alerts(), ["A board is limited to 16 MB. Split it into smaller boards."]);

  // The next edit tries again, and a save that works clears the failure.
  board.reply(saved);
  board.draw([shape("a"), shape("b")]);
  await board.settle();
  assert.equal(board.saves().length, 2);
  assert.deepEqual(board.saves()[1].scene.elements, [shape("a"), shape("b")]);
  assert.equal(status(), "Saved locally");
  assert.deepEqual(alerts(), []);
});

test("closing a board whose save failed keeps it open, then asks before dropping the edits", async t => {
  const board = await openBoard(t);
  board.reply(() => ({ ok: false, error: "Board not found." }));
  board.draw([shape("a")]);
  await board.settle();
  assert.equal(board.saves().length, 1);
  const asked = [];
  window.confirm = message => { asked.push(message); return asked.length > 1; };
  document.querySelector(".board-close").click();
  await turns(40);
  assert.equal(board.closed(), 0, "a refused discard keeps the board");
  assert.equal(board.saves().length, 2, "closing tries once more first");
  document.querySelector(".board-close").click();
  await turns(40);
  assert.equal(board.closed(), 1);
});

test("an edit made while a save is on its way is saved when that save lands", async t => {
  const board = await openBoard(t);
  const first = Promise.withResolvers();
  board.reply(() => first.promise);
  board.draw([shape("a")]);
  t.mock.timers.tick(700);
  await turns(5);
  assert.equal(board.saves().length, 1);
  board.draw([shape("a"), shape("b")]);
  board.reply(saved);
  first.resolve(saved());
  await turns(40);
  assert.ok(board.saves().length >= 2);
  assert.deepEqual(board.saves().at(-1).scene.elements, [shape("a"), shape("b")]);
});
