import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { shardPlan, stepDurations, verifyPlan } from "../scripts/verify-steps.mjs";

const seconds = stepDurations(fileURLToPath(new URL("../scripts/verify-durations", import.meta.url)));
const all = verifyPlan(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts, seconds);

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

test("Cross-1: CI discovers the Glass smart desktop suite exactly once", () => {
  const matrix = /^ +shard: \[([\d, ]+)\]$/m.exec(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  assert.ok(matrix, "ci.yml shard matrix");
  const shards = shardPlan(all, matrix[1].split(",").length, seconds);
  assert.equal(shards.flatMap(shard => shard.steps).filter(step => step === "node tests/glass-smart-desktop.mjs").length, 1);
});

test("suite manifests retain their measured weights and include build/unit steps", () => {
  for (const command of ["node scripts/locales.mjs", "node tests/menu-file-desktop.mjs", "node tests/startup-desktop.mjs"]) assert.ok(all.includes(command), command);
  assert.ok(all.length >= 96, `${all.length} steps`);
  assert.equal(seconds["node tests/menu-file-desktop.mjs"], 210);
});

test("the CI shards (ci.yml matrix) each stay within 3.5 measured minutes", () => {
  const matrix = /^ +shard: \[([\d, ]+)\]$/m.exec(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  assert.ok(matrix, "ci.yml shard matrix");
  for (const shard of shardPlan(all, matrix[1].split(",").length, seconds)) assert.ok(shard.seconds <= 210, `${shard.seconds} s: ${shard.steps.join(", ")}`);
});

test("a step missing from the measured durations still lands in exactly one shard", () => {
  const steps = [...all, "node tests/not-measured-yet.mjs"];
  const shards = shardPlan(steps, 4, seconds);
  assert.equal(shards.filter(shard => shard.steps.includes("node tests/not-measured-yet.mjs")).length, 1);
  assert.equal(shards.flatMap(shard => shard.steps).length, steps.length);
});
