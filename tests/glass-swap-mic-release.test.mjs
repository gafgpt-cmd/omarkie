import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, createRoot, dom, GlassSwapPanel;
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
  ({ default: GlassSwapPanel } = await server.ssrLoadModule("/src/components/GlassSwapPanel.tsx"));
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

// jsdom has no microphone: a stand-in device and recorder that only report whether they are still live.
function microphone() {
  const track = { live: true, stop() { this.live = false; } }, opened = [];
  class Recorder {
    static isTypeSupported() { return true; }
    constructor(stream) { this.stream = stream; this.state = "inactive"; this.mimeType = "audio/webm"; this.onstop = null; this.ondataavailable = null; }
    start() { this.state = "recording"; }
    stop() { if (this.state === "inactive") return; this.state = "inactive"; this.onstop?.(); }
  }
  globalThis.MediaRecorder = Recorder;
  let grant = () => {};
  Object.defineProperty(dom.window.navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: () => new Promise(resolve => { grant = () => { const stream = { getTracks: () => [track] }; opened.push(stream); resolve(stream); }; }),
  } });
  return { track, allow: async () => { await act(async () => grant()); await settle(); } };
}

const hooks = { enhance: false, generate: false, stt: true };
const options = { element: { id: "e1", kind: "paragraph", line: 3, headings: [], quote: "A paragraph.", markdown: "A paragraph.", heading_path: "" }, kind: "rewrite",
  actions: ["rewrite"], hooks, online: { allowed: false, code: null, reason: "", searched: false }, neverOnline: false, candidates: [], warnings: [], complaint: "" };

async function openPanel() {
  const actions = [];
  dom.window.desktop = { onGlassChanged: () => () => {}, glass: async request => {
    actions.push(request.action);
    return { ok: true, value: request.action === "swap-options" ? options : { swaps: [], proposals: [], neverOnline: false, hooks } };
  } };
  const view = await mount(createElement(GlassSwapPanel, { note: "note.md", vault: "/vault", element: { id: "e1", kind: "paragraph", line: 3 }, onClose() {}, onApplied() {} }));
  await settle();
  return { view, actions, mic: () => dom.window.document.querySelector("[data-swap-mic]") };
}

test("closing the swap panel while it records releases the microphone and sends nothing", async () => {
  const device = microphone(), panel = await openPanel();
  await act(async () => panel.mic().click());
  await device.allow();
  assert.equal(panel.mic().getAttribute("data-recording"), "on");
  assert.equal(device.track.live, true);
  await panel.view.unmount();
  await settle();
  assert.equal(device.track.live, false, "the microphone is released");
  assert.equal(panel.actions.includes("swap-voice"), false, "no recording is sent for transcription");
});

test("a microphone granted after the swap panel closed is released at once", async () => {
  const device = microphone(), panel = await openPanel();
  await act(async () => panel.mic().click());
  await panel.view.unmount();
  await device.allow();
  assert.equal(device.track.live, false);
});

test("stopping the recording by hand still sends it for transcription", async () => {
  const device = microphone(), panel = await openPanel();
  await act(async () => panel.mic().click());
  await device.allow();
  await act(async () => panel.mic().click());
  // Encoding the recording takes its own time; give up after many turns so a failure still reports.
  for (let turn = 0; turn < 2000 && !panel.actions.includes("swap-voice"); turn += 1) await settle();
  assert.equal(device.track.live, false);
  assert.equal(panel.actions.filter(action => action === "swap-voice").length, 1);
  await panel.view.unmount();
});
