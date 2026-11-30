import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { endpoint, listenBridge, requestBridge } from "../electron/tutor-transport.mjs";

const tutorBridge = createRequire(import.meta.url)("../shared/tutor-bridge.cjs");
const roots = [];
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });

// The bridge ends an idle wait after 90 s of wall clock. Sockets the server accepted are never `connecting`
// when their idle limit is set, so the test fires that limit by hand instead of sleeping through it.
async function idleOut(broker, request) {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-poll-idle-"));
  roots.push(root);
  const accepted = new Set(), setTimeout = net.Socket.prototype.setTimeout;
  let arrived;
  const received = new Promise(resolve => { arrived = resolve; });
  net.Socket.prototype.setTimeout = function (...args) {
    if (!this.connecting) accepted.add(this);
    return setTimeout.apply(this, args);
  };
  const close = await listenBridge(root, { ...broker, client(...args) { broker.client(...args); arrived(); } });
  try {
    const answer = requestBridge(root, request, 600_000);
    await received;
    assert.equal(accepted.size, 1);
    for (const socket of accepted) socket.emit("timeout");
    return await answer;
  } finally {
    net.Socket.prototype.setTimeout = setTimeout;
    await close();
    await rm(endpoint(root).directory, { recursive: true, force: true }).catch(() => {});
  }
}

test("a waiting poll with no ask ends as a running app with nothing to do", async () => {
  const broker = tutorBridge(() => "ask-1", () => {}, target => target, () => Date.now() + 600_000);
  // `null` is what the CLI reports as `app: closed`; the broker's own empty answer is `{ ask: null }`.
  assert.deepEqual(await idleOut(broker, { op: "poll", wait: true, owner: "Tutor" }), { ask: null });
  let reply;
  broker.client({ op: "poll", owner: "Tutor" }, value => { reply = value; }, "next");
  assert.deepEqual(reply, { ask: null }, "the timed-out listener no longer blocks the next poll");
});

test("a request the broker never answers still frees its socket at the idle limit", async () => {
  const silent = { client() {}, stopWait() {}, bind() { return {}; }, unbind() { return 0; } };
  assert.equal(await idleOut(silent, { op: "poll", wait: true, owner: "Tutor" }), null);
});
