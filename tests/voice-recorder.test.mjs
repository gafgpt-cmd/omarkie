import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { transformWithOxc } from "vite";

const client = new URL("../src/voice/voice-client.ts", import.meta.url);
const { code, map } = await transformWithOxc(readFileSync(client, "utf8"), client.pathname);
// The inline source map lets coverage count this copy against voice-client.ts instead of leaving it out.
const source = `${code}\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify({ ...map, sources: [client.href] })).toString("base64")}`;
const hook = registerHooks({
  load(url, context, next) {
    if (url !== client.href) return next(url, context);
    return { format: "module", source, shortCircuit: true };
  },
});
const { VoiceRecorder } = await import(client.href).finally(() => hook.deregister());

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
