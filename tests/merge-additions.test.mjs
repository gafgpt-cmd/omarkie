import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { compileLocales } from "../scripts/locales.mjs";
import { stepDurations, verifyPlan, shardPlan } from "../scripts/verify-steps.mjs";

const languages = ["en", "es", "ca", "ro", "zh"];
function json(root, file, value) {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(value, null, 2) + "\n", "utf8");
}

// Independent branches must retain both runnable suites and both sets of translated keys.
test("two feature branches merge tests, weights and all five locale catalogs without conflicts", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "merge-additions-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
  const git = (...args) => execFileSync("git", ["-C", directory, ...args], { encoding: "utf8", env }).trim();
  const commit = parent => git("commit-tree", git("write-tree"), ...(parent ? ["-p", parent] : []), "-m", "fixture");
  try {
    git("init", "--quiet");
    for (const language of languages) json(directory, `shared/locales/${language}/base.json`, { Existing: `${language} existing` });
    json(directory, "package.json", { scripts: { "verify:steps": "node build.mjs" } });
    git("add", "shared/locales", "package.json");
    const base = commit();
    for (const feature of ["alpha", "omega"]) {
      git("read-tree", base);
      mkdirSync(path.join(directory, "tests"), { recursive: true });
      writeFileSync(path.join(directory, `tests/${feature}.mjs`), `console.log(${JSON.stringify(feature)});\n`, "utf8");
      json(directory, `scripts/verify-durations/${feature}.json`, { command: `node tests/${feature}.mjs` });
      for (const language of languages) json(directory, `shared/locales/${language}/${feature}.json`, { [`${feature} first`]: `${language} first`, [`${feature} last`]: `${language} last` });
      git("add", `tests/${feature}.mjs`, `scripts/verify-durations/${feature}.json`, ...languages.map(language => `shared/locales/${language}/${feature}.json`));
      git("update-ref", `refs/heads/${feature}`, commit(base));
    }
    const tree = git("merge-tree", "--write-tree", "alpha", "omega");
    const merged = path.join(directory, "merged");
    git("read-tree", tree);
    git("checkout-index", "--all", `--prefix=${merged}/`);
    const seconds = stepDurations(path.join(merged, "scripts/verify-durations"));
    assert.deepEqual(Object.values(seconds), [60, 60]);
    const plan = verifyPlan(JSON.parse(readFileSync(path.join(merged, "package.json"), "utf8")).scripts, seconds);
    assert.deepEqual(plan, ["node build.mjs", "node tests/alpha.mjs", "node tests/omega.mjs"]);
    const shards = shardPlan(plan, 2, seconds);
    assert.equal(shards.flatMap(shard => shard.steps).filter(command => command === "node tests/alpha.mjs").length, 1);
    assert.equal(shards.flatMap(shard => shard.steps).filter(command => command === "node tests/omega.mjs").length, 1);
    for (const feature of ["alpha", "omega"]) assert.equal(execFileSync(process.execPath, [`tests/${feature}.mjs`], { cwd: merged, encoding: "utf8" }).trim(), feature);
    compileLocales(path.join(merged, "shared/locales"));
    for (const language of languages) {
      const catalog = JSON.parse(readFileSync(path.join(merged, `shared/locales/${language}.json`), "utf8"));
      assert.deepEqual(catalog, { Existing: `${language} existing`, "alpha first": `${language} first`, "alpha last": `${language} last`, "omega first": `${language} first`, "omega last": `${language} last` });
      assert.deepEqual(Object.keys(catalog), ["Existing", "alpha first", "alpha last", "omega first", "omega last"]);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("duplicate locale keys fail before replacing any compiled catalog", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "locale-duplicate-"));
  try {
    for (const language of languages) {
      json(directory, `${language}/base.json`, { Existing: "original" });
      json(directory, `${language}.json`, { Previous: "keep" });
    }
    json(directory, "zh/conflict.json", { Existing: "replacement" });
    assert.throws(() => compileLocales(directory), /duplicate translation for Existing/);
    for (const language of languages) assert.deepEqual(JSON.parse(readFileSync(path.join(directory, `${language}.json`), "utf8")), { Previous: "keep" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
