import assert from "node:assert/strict";
import test from "node:test";
import { createSpeechPlayback } from "../src/speech-playback.ts";

function fixture() {
  const requests = [];
  const player = createSpeechPlayback(text => {
    if (text === null) { requests.push({ text }); return Promise.resolve(); }
    const { promise, resolve, reject } = Promise.withResolvers();
    requests.push({ text, resolve, reject });
    return promise;
  });
  return { player, requests };
}

test("an old view cannot stop its replacement or present a stale error", async () => {
  const { player, requests } = fixture();
  const finished = [];
  const cancelKey = player.play("Key", failure => finished.push(["Key", failure]));
  const cancelCard = player.play("Card front", failure => finished.push(["Card", failure]));
  cancelKey();
  requests[0].reject(new Error("stale hook failure"));
  await Promise.resolve();
  assert.deepEqual(requests.map(({ text }) => text), ["Key", null, "Card front"]);
  assert.deepEqual(finished, [["Key", undefined]]);
  cancelCard();
  requests[2].resolve();
  await Promise.resolve();
  assert.deepEqual(requests.map(({ text }) => text), ["Key", null, "Card front", null]);
  assert.deepEqual(finished, [["Key", undefined], ["Card", undefined]]);
});

test("current failures surface once; completed playback is not stopped by later cleanup", async () => {
  const { player, requests } = fixture();
  const finished = [], problem = new Error("can't play");
  const cancelFirst = player.play("First", error => finished.push(error));
  requests[0].reject(problem);
  await Promise.resolve();
  cancelFirst();
  const cancelSecond = player.play("Second", error => finished.push(error));
  requests[1].resolve();
  await Promise.resolve();
  cancelSecond();
  assert.deepEqual(requests.map(({ text }) => text), ["First", "Second"]);
  assert.deepEqual(finished, [problem, undefined]);
});
