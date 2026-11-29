import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { transformWithOxc } from "vite";

const client = new URL("../src/voice/voice-client.ts", import.meta.url);
const { code } = await transformWithOxc(readFileSync(client, "utf8"), client.pathname);
const hook = registerHooks({
  load(url, context, next) {
    if (url !== client.href) return next(url, context);
    return { format: "module", source: code, shortCircuit: true };
  },
});
const { VoiceRecorder } = await import(client.href).finally(() => hook.deregister());

function microphone(t, getUserMedia, Recorder) {
  for (const [name, value] of Object.entries({ navigator: { mediaDevices: { getUserMedia } }, MediaRecorder: Recorder, AudioContext: class {} })) {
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
