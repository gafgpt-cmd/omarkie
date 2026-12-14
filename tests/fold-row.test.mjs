import assert from "node:assert/strict";
import { test } from "node:test";
import { foldRowState } from "../shared/fold-row.mjs";

const route = name => ({ route: name });

test("fold row shows route badge, age dot and local, writing or stale state", () => {
  assert.deepEqual(foldRowState({ supported: false, busy: false, state: null, run: null }), { route: "local", age: "fresh", state: "local", done: 0, total: 0 });
  assert.equal(foldRowState({ supported: true, state: { stale: 0, route: route("agent") } }).route, "agent");
  assert.equal(foldRowState({ supported: true, state: { stale: 0, route: route("payload") } }).route, "payload");
  assert.deepEqual(foldRowState({ supported: true, busy: true, state: { stale: 0, route: route("payload") }, run: { running: true, done: 3, total: 8 } }), { route: "payload", age: "fresh", state: "writing", done: 3, total: 8 });
  assert.deepEqual(foldRowState({ supported: true, busy: false, state: { stale: 2, route: route("local") }, run: null }), { route: "local", age: "stale", state: "stale", done: 0, total: 0 });
});
