import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measuredDurations, shardPlan, stepDurations, timeLimitsWarn, verifyPlan } from "../scripts/verify-steps.mjs";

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
  assert.ok(seconds["node tests/menu-file-desktop.mjs"] > 60, "menu-file keeps its measured weight, not the unmeasured default");
});

// A growing recorded time must not fail a pull request by itself (the user's request): there the 210 s limit warns. The
// 260 s stop stays everywhere: the slowest shard ran 1.82x its measured seconds, so 1800 s in the runner's lock queue +
// 120 s of setup + 260 s x 1.82 is the most that ends inside the 2400 s job timeout.
test("the CI shards (ci.yml matrix) each stay within 3.5 measured minutes", () => {
  const matrix = /^ +shard: \[([\d, ]+)\]$/m.exec(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  assert.ok(matrix, "ci.yml shard matrix");
  for (const shard of shardPlan(all, matrix[1].split(",").length, seconds)) {
    assert.ok(shard.seconds <= (timeLimitsWarn() ? 260 : 210), `${shard.seconds} s: ${shard.steps.join(", ")}`);
    if (shard.seconds > 210) console.log(`::warning::a CI shard is planned at ${shard.seconds} s, over its 210 s limit; it fails on main: add a shard to the ci.yml matrix`);
  }
});

test("a step missing from the measured durations still lands in exactly one shard", () => {
  const steps = [...all, "node tests/not-measured-yet.mjs"];
  const shards = shardPlan(steps, 4, seconds);
  assert.equal(shards.filter(shard => shard.steps.includes("node tests/not-measured-yet.mjs")).length, 1);
  assert.equal(shards.flatMap(shard => shard.steps).length, steps.length);
});

test("recorded durations are each command's slowest CI shard result, overruns included, failures not", () => {
  const result = (seconds, failed = []) => ({ shard: 1, of: 1, seconds, failed });
  assert.deepEqual(measuredDurations([
    result({ "node tests/a.mjs": 80, "node tests/b.mjs": 4 }),
    result({ "node tests/a.mjs": 86 }, [{ command: "node tests/a.mjs", kind: "performance" }]),
    result({ "node tests/a.mjs": 83, "node tests/b.mjs": 9 }, [{ command: "node tests/b.mjs", code: 1 }]),
    result({ "node tests/b.mjs": 6 }),
  ]), { "node tests/a.mjs": 86, "node tests/b.mjs": 6 });
});
