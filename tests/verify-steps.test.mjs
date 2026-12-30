import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { verdict } from "../scripts/ci-checks.mjs";
import { measuredDurations, planShards, shardPlan, shardSelection, stepDurations, summarizeShards, timeLimitsWarn, verifyPlan } from "../scripts/verify-steps.mjs";

const seconds = stepDurations(fileURLToPath(new URL("../scripts/verify-durations", import.meta.url)));
const all = verifyPlan(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts, seconds);
const ciShardTotal = () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const planned = /\bverify\.mjs --plan-shards (\d+)\b/.exec(workflow);
  assert.ok(planned, "ci.yml --plan-shards count");
  return Number(planned[1]);
};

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
  const shards = shardPlan(all, ciShardTotal(), seconds);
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
  for (const shard of shardPlan(all, ciShardTotal(), seconds)) {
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

// Rule: for every verify step selection and shard count, the planned active shards run every selected step once
// with no empty shard started, and their results combined with the skipped-shard records pass the summary check if and only
// if every active shard ran and passed.
test("bounded check: active and skipped shard plans partition every subset up to 6 steps across 1..8 shards without dropping checks", () => {
  const sample = all.slice(0, 6);
  const greenNeeds = { "checks-shard": { result: "success" }, "bench-static": { result: "success" }, "detect-visual": { result: "success" }, "bench-visual": { result: "success" } };
  let cases = 0;
  for (let count = 1; count <= 8; count++) {
    for (let mask = 0; mask < (1 << sample.length); mask++) {
      const selected = sample.filter((_, index) => (mask & (1 << index)) !== 0);
      const planned = planShards(sample, count, seconds, selected);
      const selection = shardSelection(sample, count, seconds, selected);
      assert.equal(planned.total, count);
      assert.equal(planned.active.length + planned.skipped.length, count);
      assert.deepEqual([...planned.active, ...planned.skipped.map(entry => entry.shard)].sort((a, b) => a - b),
        Array.from({ length: count }, (_, index) => index + 1));
      const ranSteps = planned.active.flatMap(shard => {
        assert.ok(selection[shard - 1].steps.length > 0, "no empty shard is planned active");
        return selection[shard - 1].steps;
      });
      for (const skipped of planned.skipped) assert.equal(selection[skipped.shard - 1].steps.length, 0);
      assert.deepEqual([...ranSteps].sort(), [...selected].sort());

      const activePass = planned.active.map(shard => ({ shard, of: count, attempt: 1, steps: selection[shard - 1].steps.length, seconds: {}, failed: [], overruns: [] }));
      assert.equal(summarizeShards([...activePass, ...planned.skipped]).ok, true);
      const needs = planned.active.length ? greenNeeds : { ...greenNeeds, "checks-shard": { result: "skipped" } };
      assert.equal(verdict({ needs, verify: [...activePass, ...planned.skipped], event: "pull_request", baseRef: "main" }).ok, true);

      for (let drop = 0; drop < activePass.length; drop++) {
        const missing = [...activePass.slice(0, drop), ...activePass.slice(drop + 1), ...planned.skipped];
        assert.equal(summarizeShards(missing).ok, false, "dropping any active shard fails the summary");
        assert.equal(verdict({ needs: greenNeeds, verify: missing, event: "pull_request", baseRef: "main" }).ok, false);
        const failing = [...activePass];
        failing[drop] = { ...failing[drop], failed: [{ command: selection[failing[drop].shard - 1].steps[0], code: 1, signal: null, notes: ["AssertionError"] }] };
        assert.equal(summarizeShards([...failing, ...planned.skipped]).ok, false);
      }
      if (activePass.length) {
        const partialRerun = [{ ...activePass[0], attempt: 2 }, ...activePass.slice(1), ...planned.skipped];
        assert.equal(summarizeShards(partialRerun).ok, true, "rerunning only failed active shards keeps attempt-1 skipped records");
        const fullRerun = [...activePass, ...planned.skipped, ...activePass.map(entry => ({ ...entry, attempt: 2 })), ...planShards(sample, count, seconds, selected, { attempt: 2 }).skipped];
        assert.equal(summarizeShards(fullRerun).ok, true, "a full rerun supersedes attempt-1 records without duplicates");
      }
      cases++;
    }
  }
  assert.equal(cases, 8 * 64);
  assert.equal(verdict({ needs: { ...greenNeeds, "detect-visual": { result: "failure" }, "checks-shard": { result: "skipped" } }, verify: [], event: "pull_request", baseRef: "main" }).ok, false,
    "a failed planning job with skipped shards still blocks checks");
});

// The user's request: pull request checks wait less when 2-4 pull requests overlap, with no check dropped and outside
// pull requests kept off self-hosted runners. verify.mjs --plan-shards writes clean $GITHUB_OUTPUT lines on stdout and
// empty-pass records for skipped shards, ci.yml keeps its planned shard_total rather than strategy.job-total, and
// bench-deep caps main pushes to 2 jobs at once.
test("CI workflows plan dynamic PR shards with fixed shard_total denominator, cap bench-deep pushes to 2, and keep PRs off self-hosted runners", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "plan-shards-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const total = ciShardTotal();
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/verify.mjs", import.meta.url)), "--plan-shards", String(total), "--skipped-dir", dir],
    { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  const outputs = Object.fromEntries(cli.stdout.trim().split("\n").map(line => line.split(/=(.*)/s, 2)));
  assert.equal(outputs.total, String(total));
  assert.equal(outputs.active, String(total));
  assert.equal(outputs.skipped, "0");
  assert.equal(JSON.parse(outputs.shards).length, total);
  assert.deepEqual(readdirSync(dir), []);

  const ciText = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const ci = parse(ciText);
  assert.deepEqual(ci.jobs["checks-shard"].needs, ["detect-visual"]);
  assert.equal(ci.jobs["checks-shard"].strategy.matrix.shard, "${{ fromJSON(needs.detect-visual.outputs.shards) }}");
  const shardRuns = [JSON.stringify(ci.jobs["checks-shard"].env ?? {}), ...ci.jobs["checks-shard"].steps.map(step => `${step.run ?? ""} ${JSON.stringify(step.env ?? {})}`)].join("\n");
  assert.doesNotMatch(shardRuns, /strategy\.job-total/, "dynamic shard matrix must use shard_total, never strategy.job-total");
  assert.match(shardRuns, /needs\.detect-visual\.outputs\.shard_total/);

  const benchDeep = parse(readFileSync(new URL("../.github/workflows/bench-deep.yml", import.meta.url), "utf8"));
  assert.equal(benchDeep.jobs["bench-deep"].strategy["max-parallel"], "${{ github.event_name == 'push' && 2 || 256 }}");
  assert.deepEqual(benchDeep.jobs["bench-flakes-changed"].needs, ["bench-deep"]);
  assert.match(benchDeep.jobs["bench-flakes-changed"].if, /always\(\)\s*&&\s*!cancelled\(\)/);

  const locales = parse(readFileSync(new URL("../.github/workflows/locales.yml", import.meta.url), "utf8"));
  assert.equal(locales.concurrency["cancel-in-progress"], true);

  const workflowsDir = fileURLToPath(new URL("../.github/workflows", import.meta.url));
  for (const file of readdirSync(workflowsDir).filter(name => name.endsWith(".yml"))) {
    const wf = parse(readFileSync(path.join(workflowsDir, file), "utf8"));
    const triggers = wf.on && typeof wf.on === "object" && !Array.isArray(wf.on) ? Object.keys(wf.on) : [wf.on].flat();
    if (!triggers.includes("pull_request") && !triggers.includes("pull_request_target")) continue;
    for (const [jobName, job] of Object.entries(wf.jobs ?? {})) {
      assert.doesNotMatch(JSON.stringify(job["runs-on"] ?? ""), /self-hosted|mutation/, `${file} ${jobName} must not route pull requests to self-hosted runners`);
    }
  }
});
