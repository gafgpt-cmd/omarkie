import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { options, shardCases } from "../scripts/regression-proof.mjs";

test("shardCases partitions every case across all shards exactly once while keeping files grouped", () => {
  const cases = [
    { id: "a-1", file: "tests/a.test.mjs" },
    { id: "a-2", file: "tests/a.test.mjs" },
    { id: "a-3", file: "tests/a.test.mjs" },
    { id: "b-1", file: "tests/b.test.mjs" },
    { id: "b-2", file: "tests/b.test.mjs" },
    { id: "c-1", file: "tests/c.test.mjs" },
    { id: "d-1", file: "tests/d.test.mjs" },
  ];
  const shards = [1, 2, 3].map(index => shardCases(cases, `${index}/3`));
  assert.deepEqual(shards.flat().map(entry => entry.id).sort(), cases.map(entry => entry.id).sort());
  for (const file of ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs", "tests/d.test.mjs"]) {
    const owners = shards.filter(bucket => bucket.some(entry => entry.file === file));
    assert.equal(owners.length, 1, `${file} must not split across shards`);
  }
});

test("options validates --shard bounds", () => {
  assert.equal(options(["--list", "--shard", "2/4"]).shard, "2/4");
  assert.throws(() => options(["--list", "--shard", "0/4"]), /out of range/);
  assert.throws(() => options(["--list", "--shard", "5/4"]), /out of range/);
  assert.throws(() => options(["--list", "--shard", "bad"]), /<index>\/<total>/);
});

test("ci.yml keeps concurrency cancellation, artifact-safe NODE_OPTIONS, and valid bench-deep slugs", () => {
  const ci = parse(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  assert.ok(ci.concurrency?.group, "ci.yml must define concurrency.group");
  assert.equal(ci.jobs["bench-core"].env?.NODE_OPTIONS, undefined, "NODE_OPTIONS must not cap actions/upload-artifact");
  assert.equal(ci.jobs["bench-deep"].env?.NODE_OPTIONS, undefined, "NODE_OPTIONS must not cap actions/upload-artifact");
  assert.equal(ci.jobs["bench-static"].env?.NODE_OPTIONS, undefined, "NODE_OPTIONS must not cap actions/upload-artifact");
  for (const entry of ci.jobs["bench-deep"].strategy.matrix.include) {
    assert.ok(!entry.slug.includes("/"), `artifact slug must not contain '/': ${entry.slug}`);
  }
  assert.deepEqual(ci.jobs["bench-visual"].needs, ["detect-visual"]);
  const ciImage = parse(readFileSync(new URL("../.github/workflows/ci-image.yml", import.meta.url), "utf8"));
  assert.ok(ciImage.jobs.build, "ci-image.yml parses cleanly");
});
