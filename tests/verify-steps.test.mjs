import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shardPlan, stepDurations, verifySteps } from "../scripts/verify-steps.mjs";

const all = verifySteps(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts);
const seconds = stepDurations(new URL("../scripts/verify-durations.json", import.meta.url));

test("CI shards run every verify step exactly once, each shard in chain order", () => {
  for (const count of [1, 2, 3, 4, 5, 8, 9, 10]) {
    const shards = shardPlan(all, count, seconds);
    assert.equal(shards.length, count);
    assert.deepEqual(shards.flatMap(shard => shard.steps).sort(), [...all].sort(), `${count} shards`);
    for (const shard of shards) {
      const positions = shard.steps.map(step => all.indexOf(step));
      assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `${count} shards keep chain order`);
    }
  }
});

test("every verify step has a measured duration, and no measured step is gone", () => {
  assert.deepEqual(Object.keys(seconds).sort(), [...all].sort());
});

test("the 10 CI shards (ci.yml matrix) each stay within 3.5 measured minutes", () => {
  for (const shard of shardPlan(all, 10, seconds)) assert.ok(shard.seconds <= 210, `${shard.seconds} s: ${shard.steps.join(", ")}`);
});

test("a step missing from the measured durations still lands in exactly one shard", () => {
  const steps = [...all, "node tests/not-measured-yet.mjs"];
  const shards = shardPlan(steps, 4, seconds);
  assert.equal(shards.filter(shard => shard.steps.includes("node tests/not-measured-yet.mjs")).length, 1);
  assert.equal(shards.flatMap(shard => shard.steps).length, steps.length);
});
