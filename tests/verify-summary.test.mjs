import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/verify.mjs", import.meta.url));
const failure = [{ command: "npm run test:fold", code: 1, signal: null, notes: [] }];

// Lays out results as download-artifact@v4 does without merge-multiple: one dir per artifact.
function summary(artifacts) {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-summary-"));
  for (const { shard, attempt, failed = [], name = `verify-shard-${shard}-a${attempt}` } of artifacts) {
    const artifact = path.join(dir, name);
    mkdirSync(artifact);
    writeFileSync(path.join(artifact, `verify-shard-${shard}.json`), JSON.stringify({ shard, of: 10, attempt, steps: 14, seconds: {}, failed }));
  }
  try {
    return spawnSync(process.execPath, [script, "--summary", dir], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const firstAttempt = shard => ({ shard, attempt: 1 });
const others = [1, 2, 3, 4, 5, 6, 7, 9, 10].map(firstAttempt);

test("a rerun of a failed shard decides it; passing shards keep their older attempt", () => {
  const run = summary([...others, { shard: 8, attempt: 1, failed: failure }, { shard: 8, attempt: 2 }]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /shard 8\/10 \(attempt 2\): pass/);
});

test("a shard that only failed fails the summary", () => {
  const run = summary([...others, { shard: 8, attempt: 1, failed: failure }]);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /shard 8\/10: 1 of 14 steps failed/);
});

test("a newer failed attempt overrides an older pass", () => {
  const run = summary([...others, { shard: 8, attempt: 1 }, { shard: 8, attempt: 2, failed: failure }]);
  assert.equal(run.status, 1);
});

test("a missing shard fails the summary", () => {
  const run = summary(others);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /shard 8\/10: no result/);
});

test("two results for one shard attempt fail the summary", () => {
  const run = summary([...others, { shard: 8, attempt: 1 }, { shard: 8, attempt: 1, name: "copy" }]);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /2 results for one attempt/);
});
