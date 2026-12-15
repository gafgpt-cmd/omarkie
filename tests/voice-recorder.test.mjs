import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { transformWithOxc } from "vite";
import { capture } from "./coverage-capture.mjs";

const client = new URL("../src/voice/voice-client.ts", import.meta.url);
const { code, map } = await transformWithOxc(readFileSync(client, "utf8"), client.pathname);
const source = capture(client.href, code, map);
const hook = registerHooks({
  load(url, context, next) {
    if (url !== client.href) return next(url, context);
    return { format: "module", source, shortCircuit: true };
  },
});
const { VoiceRecorder, blobBase64, transcribeCapture, cancelTranscribe } = await import(client.href).finally(() => hook.deregister());

function microphone(t, getUserMedia, Recorder, Audio = class {}) {
  for (const [name, value] of Object.entries({ navigator: { mediaDevices: { getUserMedia } }, MediaRecorder: Recorder, AudioContext: Audio })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : Reflect.deleteProperty(globalThis, name));
  }
}

class Recorder extends EventTarget {
  static isTypeSupported() { return false; }
  state = "inactive";
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; }
}

test("cancelling during the permission prompt never starts the microphone", async t => {
  const permission = Promise.withResolvers();
  const track = { stop: t.mock.fn() };
  const start = t.mock.fn(Recorder.prototype.start);
  microphone(t, () => permission.promise, class extends Recorder { start = start; });
  const capture = new VoiceRecorder();
  const pending = capture.start();
  capture.cancel();
  permission.resolve({ getTracks: () => [track] });
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(start.mock.callCount(), 0);
});

test("recording startup failure releases the microphone", async t => {
  const track = { stop: t.mock.fn() };
  microphone(t, async () => ({ getTracks: () => [track] }), class extends Recorder {
    start() { throw new DOMException("Cannot record this stream", "NotSupportedError"); }
  });
  const capture = new VoiceRecorder();
  await assert.rejects(capture.start(), { name: "NotSupportedError" });
  assert.equal(track.stop.mock.callCount(), 1);
});

test("recorded chunks that decode to no audio are reported as an empty recording", async t => {
  const track = { stop: t.mock.fn() }, decoded = [];
  microphone(t, async () => ({ getTracks: () => [track] }), class extends Recorder {
    stop() {
      super.stop();
      for (const data of [new Blob([]), new Blob(["opus"])]) this.dispatchEvent(Object.assign(new Event("dataavailable"), { data }));
      this.dispatchEvent(new Event("stop"));
    }
  }, class { async decodeAudioData(buffer) { decoded.push(buffer.byteLength); return { length: 0 }; } async close() {} });
  const capture = new VoiceRecorder();
  await capture.start();
  await assert.rejects(capture.stop(), { message: "The recording was empty." });
  assert.deepEqual(decoded, [4], "only the chunk with data is decoded");
  assert.equal(track.stop.mock.callCount(), 1);
});

test("a capture goes to the host as base64 with its defaults; a refusal or a missing host is an error", async t => {
  assert.equal(await blobBase64(new Blob(["opus"])), Buffer.from("opus").toString("base64"));
  const calls = [];
  let reply = { ok: true, value: { ok: true, code: "ok", text: "hello" } };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { desktop: { voice: async request => { calls.push(request); return reply; } } } });
  t.after(() => original ? Object.defineProperty(globalThis, "window", original) : Reflect.deleteProperty(globalThis, "window"));
  assert.deepEqual(await transcribeCapture(new Uint8Array([1, 2, 3]), { id: "take" }), reply.value);
  assert.deepEqual(calls.at(-1), { action: "transcribe", wav: "AQID", mode: "dictation", language: "auto", id: "take", discardOnFailure: undefined });
  reply = { ok: false, error: "Engine busy." };
  await assert.rejects(transcribeCapture(new Uint8Array(), { mode: "memo", language: "es" }), { message: "Engine busy." });
  assert.deepEqual([calls.at(-1).mode, calls.at(-1).language], ["memo", "es"]);
  cancelTranscribe("take");
  assert.deepEqual(calls.at(-1), { action: "cancel", id: "take" });
  globalThis.window.desktop = {};
  await assert.rejects(transcribeCapture(new Uint8Array(), {}), { message: "Speech-to-text is unavailable." });
});
