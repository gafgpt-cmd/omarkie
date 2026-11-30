import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, createRoot, dom, StickerView;
before(async () => {
  dom = new JSDOM("<!doctype html><body><div id='app'></div></body>", { url: "https://fixture.invalid/", pretendToBeVisual: true });
  const { window } = dom;
  window.Element.prototype.setPointerCapture = () => {};
  for (const key of Object.getOwnPropertyNames(window)) if (!(key in globalThis)) globalThis[key] = window[key];
  for (const key of ["window", "document", "navigator", "localStorage", "Event", "CustomEvent", "requestAnimationFrame", "cancelAnimationFrame"])
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // React DOM probes the page when it loads, so it is imported once the page exists.
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  ({ default: StickerView } = await server.ssrLoadModule("/src/components/StickerView.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
});

async function mount(element) {
  const host = dom.window.document.getElementById("app"), root = createRoot(host);
  await act(async () => root.render(element));
  return { root, render: next => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}
const settle = async () => { for (let turn = 0; turn < 4; turn += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); };

// The paper is 72 px square at (100, 100): its centre is (136, 136) and the handle sits straight above it.
const centre = { x: 136, y: 136 }, grab = { x: 136, y: 80 };

async function turnSticker(start, release) {
  const turns = [];
  const sticker = { id: "s-1", sticker: "star", anchor: { landmarks: [{ kind: "block", block: "A paragraph.", headings: [] }] }, x: 0, y: 0, w: 72, h: 72, rotate: start };
  const view = await mount(createElement(StickerView, { sticker, place: { status: "resolved", x: 0, y: 0, width: 72, height: 72 }, selected: true,
    onSelect() {}, onRotate: value => turns.push(value), onNudge() {}, onDelete() {} }));
  const { document, PointerEvent } = dom.window;
  document.querySelector(".glass-sticker-paper").getBoundingClientRect = () => ({ left: 100, top: 100, width: 72, height: 72, right: 172, bottom: 172, x: 100, y: 100 });
  const handle = document.querySelector("[data-sticker-rotate]");
  const fire = (type, point) => act(async () => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, pointerId: 1, button: 0 })));
  await fire("pointerdown", grab);
  await fire("pointermove", release);
  await fire("pointerup", release);
  await view.unmount();
  return turns;
}

const sameAngle = (actual, expected) => ((actual - expected) % 360 + 360) % 360 === 0;

test("releasing the rotate handle stores the angle the sticker was dragged to", async () => {
  // Dragging the handle from above the centre to each side is a quarter, half and three-quarter turn clockwise.
  const drags = [
    ["right of the centre", { x: centre.x + 100, y: centre.y }, 90],
    ["below the centre", { x: centre.x, y: centre.y + 100 }, 180],
    ["left of the centre", { x: centre.x - 100, y: centre.y }, 270],
  ];
  for (const [name, release, turn] of drags) {
    const [stored, ...extra] = await turnSticker(0, release);
    assert.deepEqual(extra, []);
    assert.ok(sameAngle(stored, turn), `released ${name}: stored ${stored} degrees, dragged ${turn}`);
  }
  const [tilted] = await turnSticker(30, { x: centre.x + 100, y: centre.y });
  assert.ok(sameAngle(tilted, 120), `a sticker already at 30 degrees turned a quarter: stored ${tilted}`);
});

test("pressing and releasing the rotate handle without dragging leaves the sticker as it was", async () => {
  assert.deepEqual(await turnSticker(0, grab), [0]);
  assert.deepEqual(await turnSticker(45, grab), [45]);
});
