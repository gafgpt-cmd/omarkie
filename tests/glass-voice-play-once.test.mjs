import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, createRoot, dom, GlassVoice;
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
  ({ default: GlassVoice } = await server.ssrLoadModule("/src/components/GlassVoice.tsx"));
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

// jsdom has no media playback: a counting stand-in for the browser's Audio element.
const players = [], urls = { made: [], revoked: [] };
class CountingAudio extends EventTarget {
  constructor(src) { super(); this.src = src; this.paused = true; this.currentTime = 0; players.push(this); }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}
const playing = () => players.filter(player => !player.paused).length;
const memo = { id: "m-voice", text: "spoken words", audio: "memo.webm", mime: "audio/webm", duration: 1200, lang: "auto", segments: [],
  anchor: { landmarks: [{ kind: "block", block: "A paragraph.", headings: [] }] }, x: 0, y: 0, w: 320, h: 64 };

// The recording arrives only when the test releases it, like a slow disk read.
function slowRecording() {
  const waiting = [];
  players.length = 0; urls.made.length = 0; urls.revoked.length = 0;
  globalThis.Audio = CountingAudio;
  URL.createObjectURL = () => { const url = `blob:fixture/${urls.made.length + 1}`; urls.made.push(url); return url; };
  URL.revokeObjectURL = url => { urls.revoked.push(url); };
  dom.window.desktop = { glass: request => new Promise(resolve => {
    assert.equal(request.action, "asset");
    waiting.push(() => resolve({ ok: true, value: { base64: Buffer.from("synthetic audio").toString("base64"), mime: "audio/webm" } }));
  }) };
  return async () => { await act(async () => { for (const release of waiting.splice(0)) release(); }); await settle(); };
}

const memoView = () => createElement(GlassVoice, { memo, place: { x: 0, y: 0, width: 320, height: 64 }, note: "note.md", selected: false, onSelect() {}, onDelete() {} });
const press = () => act(async () => dom.window.document.querySelector("[data-voice-play]").click());

test("pressing Play twice while the recording loads plays it once and Pause stops it", async () => {
  const arrive = slowRecording();
  const view = await mount(memoView());
  await press();
  await press();
  await arrive();
  assert.equal(playing(), 1, "one recording plays");
  await press();
  await settle();
  assert.equal(playing(), 0, "Pause silences the memo");
  await view.unmount();
  assert.deepEqual(urls.revoked, urls.made, "every loaded recording is released with the memo");
});

test("a memo removed while its recording loads never starts playing", async () => {
  const arrive = slowRecording();
  const view = await mount(memoView());
  await press();
  await view.unmount();
  await arrive();
  assert.equal(playing(), 0);
  assert.deepEqual(urls.revoked, urls.made);
});
