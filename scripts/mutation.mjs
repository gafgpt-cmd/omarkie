import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import config, { artifacts, heapMB, outsideCheckout, root } from "./stryker.config.mjs";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const json = file => JSON.parse(readFileSync(file, "utf8"));
const require = createRequire(import.meta.url);
const statusNames = ["Killed", "Timeout", "Survived", "NoCoverage", "CompileError", "RuntimeError", "Ignored", "Pending"];
const unresolved = new Set(["Survived", "NoCoverage"]);
const manifestPath = path.join(root, "docs/mutation-exemptions.json");
const coreBaselineName = "docs/mutation-baseline.json";
// Micro mode runs study-sections against its own test file alone; full runs add every other test file, which kill
// mutants that file leaves. Its allowance is kept apart so neither run is judged by the other's counts.
const microBaselineName = "docs/mutation-baseline-micro.json";
const planModes = ["pr", "full", "micro"];
const baselineFor = mode => mode === "micro" ? microBaselineName : coreBaselineName;

function selectedFiles(patterns) {
  return [...globSync(patterns.filter(pattern => !pattern.startsWith("!")), {
    cwd: root,
    exclude: patterns.filter(pattern => pattern.startsWith("!")).map(pattern => pattern.slice(1)),
  })].sort();
}

function fingerprint(files, environment) {
  const hash = createHash("sha256").update(JSON.stringify(environment));
  for (const [name, bytes] of files) hash.update(name).update("\0").update(bytes).update("\0");
  return hash.digest("hex");
}

function incrementalInputs(files, modules, tests) {
  const strykerOwned = new Set([...modules, ...tests]);
  return files.filter(file => !strykerOwned.has(file));
}

function exemptionMatches(entry, mutant) {
  return entry.file === mutant.file && entry.sourceHash === mutant.sourceHash &&
    entry.mutatorName === mutant.mutatorName && entry.replacement === mutant.replacement &&
    JSON.stringify(entry.location) === JSON.stringify(mutant.location);
}

function validateExemptions(manifest) {
  assert.equal(manifest.schemaVersion, 1);
  assert(Array.isArray(manifest.exemptions));
  for (const entry of manifest.exemptions) {
    assert(/^(shared|src)\//.test(entry.file) && !entry.file.includes("..") && !/[?*{}]/.test(entry.file), "Exemption must name one mutated module");
    assert(/^[a-f0-9]{64}$/.test(entry.sourceHash), "Exemption must bind the exact report source");
    assert(["equivalent", "non-contract"].includes(entry.category));
    for (const field of ["mutatorName", "reason", "contract", "evidence"]) assert(typeof entry[field] === "string" && entry[field].trim(), `Missing exemption ${field}`);
    assert(typeof entry.replacement === "string");
    for (const end of ["start", "end"]) {
      assert(Number.isInteger(entry.location?.[end]?.line) && entry.location[end].line > 0);
      assert(Number.isInteger(entry.location?.[end]?.column) && entry.location[end].column >= 0);
    }
  }
}

function validateBaseline(baseline, mutatedModules = null) {
  assert.equal(baseline.schemaVersion, 1);
  assert(baseline.unreviewed && typeof baseline.unreviewed === "object" && !Array.isArray(baseline.unreviewed), "Baseline needs an unreviewed map");
  for (const [file, count] of Object.entries(baseline.unreviewed)) {
    assert(/^(shared|src)\//.test(file) && !file.includes("..") && !/[?*{}]/.test(file), `Baseline must name one mutated module: ${file}`);
    assert(Number.isInteger(count) && count > 0, `Baseline count must be a positive integer (drop modules at 0): ${file}`);
    if (mutatedModules) assert(mutatedModules.includes(file), `Remove the baseline entry for ${file}: it is no longer mutated`);
  }
}

function storedBaseline(name) {
  const file = path.join(root, name);
  return existsSync(file) ? json(file) : null;
}

function readBaseline(name) {
  return storedBaseline(name) ?? { schemaVersion: 1, unreviewed: {} };
}

// current(name) is null while a baseline file does not exist yet: that baseline bootstraps from the measured counts.
function lowerBaselines(scoreSets, current) {
  const measured = new Map();
  for (const { source, mode, modules } of scoreSets) {
    assert(planModes.includes(mode), `${source} comes from an unknown mutation mode: ${mode}`);
    const counts = measured.get(baselineFor(mode)) ?? new Map();
    measured.set(baselineFor(mode), counts);
    for (const module of modules) {
      assert(Number.isInteger(module.unreviewed), `${source} has no unreviewed counts`);
      counts.set(module.file, Math.min(module.unreviewed, counts.get(module.file) ?? Infinity));
    }
  }
  assert([...measured.values()].some(counts => counts.size), "No module-scores.json with measured modules");
  return [...measured].filter(([, counts]) => counts.size).map(([name, counts]) => {
    const stored = current(name);
    const next = { ...stored?.unreviewed };
    const changes = [];
    for (const [file, count] of counts) {
      const limit = stored ? Math.min(count, next[file] ?? 0) : count;
      if (limit !== (next[file] ?? 0)) changes.push(`${file}: ${next[file] ?? 0} -> ${limit}`);
      if (limit) next[file] = limit;
      else delete next[file];
    }
    const baseline = { schemaVersion: 1, unreviewed: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))) };
    validateBaseline(baseline);
    return { name, baseline, changes };
  });
}

function baselineFrom(directory) {
  const scoreSets = globSync("**/module-scores.json", { cwd: directory }).sort().map(file => {
    const plan = path.join(directory, path.dirname(file), "plan.json");
    assert(existsSync(plan), `${file} has no plan.json beside it to name its mutation mode`);
    return { source: file, mode: json(plan).mode, modules: json(path.join(directory, file)) };
  });
  assert(scoreSets.length, `No module-scores.json under ${directory}`);
  for (const { name, baseline, changes } of lowerBaselines(scoreSets, storedBaseline)) {
    for (const change of changes) console.log(`${name} ${change}`);
    writeFileSync(path.join(root, name), JSON.stringify(baseline, null, 2) + "\n");
  }
}

function summarize(report, manifest, expectedModules, baseline = { schemaVersion: 1, unreviewed: {} }) {
  validateExemptions(manifest);
  validateBaseline(baseline);
  const survivors = [];
  const modules = [];
  const used = new Set();
  for (const [file, result] of Object.entries(report.files).sort(([a], [b]) => a.localeCompare(b))) {
    const counts = Object.fromEntries(statusNames.map(status => [status, 0]));
    let unreviewedCount = 0;
    for (const mutant of result.mutants) {
      assert(statusNames.includes(mutant.status), `Unknown mutant status: ${mutant.status}`);
      counts[mutant.status]++;
      if (!unresolved.has(mutant.status)) continue;
      const survivor = { file, sourceHash: sha256(result.source), ...mutant };
      const matches = manifest.exemptions.filter(entry => exemptionMatches(entry, survivor));
      assert(matches.length <= 1, `Duplicate exemption: ${file}:${mutant.id}`);
      if (matches.length) {
        survivor.rationale = matches[0];
        used.add(matches[0]);
      } else unreviewedCount++;
      survivors.push(survivor);
    }
    const detected = counts.Killed + counts.Timeout;
    const total = detected + counts.Survived + counts.NoCoverage;
    modules.push({ file, score: total ? detected * 100 / total : null, detected, total, unreviewed: unreviewedCount, counts });
  }
  for (const file of expectedModules) if (!modules.some(module => module.file === file)) {
    modules.push({ file, score: null, detected: 0, total: 0, unreviewed: 0, counts: Object.fromEntries(statusNames.map(status => [status, 0])) });
  }
  modules.sort((a, b) => a.file.localeCompare(b.file));
  // Every mutated module blocks: a src/ survivor is as unreviewed as a shared/ one, up to its baseline count.
  const unreviewed = survivors.filter(mutant => !mutant.rationale);
  const limit = file => baseline.unreviewed[file] ?? 0;
  const regressions = modules.filter(module => module.unreviewed > limit(module.file)).map(module => ({ file: module.file, unreviewed: module.unreviewed, baseline: limit(module.file) }));
  const shrinkable = modules.filter(module => module.unreviewed < limit(module.file)).map(module => ({ file: module.file, unreviewed: module.unreviewed, baseline: limit(module.file) }));
  const stale = manifest.exemptions.filter(entry => expectedModules.includes(entry.file) && !used.has(entry));
  return { modules, survivors, unreviewed, regressions, shrinkable, stale, pending: modules.reduce((total, module) => total + module.counts.Pending, 0) };
}

function changedModules(modules, baseRef) {
  const verify = spawnSync("git", ["rev-parse", "--verify", "--quiet", baseRef], { cwd: root, encoding: "utf8" });
  if (verify.status !== 0) return null;
  const diff = spawnSync("git", ["diff", "--name-only", `${baseRef}...HEAD`], { cwd: root, encoding: "utf8" });
  if (diff.status !== 0) return null;
  const touched = new Set(diff.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
  return modules.filter(file => touched.has(file));
}

function parseShard(spec) {
  const match = /^(\d+)\/(\d+)$/.exec(String(spec ?? "").trim());
  assert(match, `Invalid --shard value "${spec}"; expected "<index>/<total>" (1-based)`);
  const index = Number(match[1]);
  const total = Number(match[2]);
  assert(total >= 1 && index >= 1 && index <= total, `Invalid --shard range "${spec}"; expected 1 <= index <= total`);
  return { index, total };
}

function hashPartition(files, shardIndex, shardCount) {
  return files.filter(file => parseInt(sha256(file).slice(0, 8), 16) % shardCount === shardIndex - 1).sort();
}

function balancedPartition(files, shardIndex, shardCount, sizeOf) {
  const buckets = Array.from({ length: shardCount }, () => ({ weight: 0, files: [] }));
  const weighted = files.map(file => ({ file, weight: sizeOf(file) }))
    .sort((a, b) => (b.weight - a.weight) || a.file.localeCompare(b.file));
  for (const item of weighted) {
    const target = buckets.reduce((low, bucket) => bucket.weight < low.weight ? bucket : low);
    target.files.push(item.file);
    target.weight += item.weight;
  }
  return buckets[shardIndex - 1].files.sort();
}

function scopePlan({ files, mutatedModules, narrowed, testPaths, shard, sizeOf = file => statSync(path.join(root, file)).size }) {
  let modules = narrowed ?? mutatedModules;
  if (shard) modules = narrowed ? balancedPartition(modules, shard.index, shard.total, sizeOf) : hashPartition(modules, shard.index, shard.total);
  return { modules, inputs: incrementalInputs(files, mutatedModules, testPaths) };
}

// The tests' scratch folder for one run's output folder: beside the artifact folder, never inside it. A test process Stryker
// kills on a timed-out mutant leaves its scratch behind, and the artifact upload refuses a name tests write there (a:b.md).
const scratchFor = output => path.join(`${path.dirname(output)}-tmp`, path.basename(output));

function selfTest() {
  const location = { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } };
  const report = { files: { "shared/probe.mjs": { source: "x", mutants: statusNames.map((status, id) => ({ id: String(id), status, mutatorName: "BooleanLiteral", replacement: "false", location })) } } };
  const empty = { schemaVersion: 1, exemptions: [] };
  const summary = summarize(report, empty, ["shared/probe.mjs", "src/empty.ts"]);
  assert.equal(summary.modules[0].score, 50);
  assert.equal(summary.modules[1].score, null);
  assert.equal(summary.unreviewed.length, 2);
  assert.equal(summary.pending, 1);
  const exemption = { file: "shared/probe.mjs", sourceHash: sha256("x"), mutatorName: "BooleanLiteral", replacement: "false", location, category: "equivalent", reason: "Both branches return the same public value for every valid input.", contract: "Public return value", evidence: "Exact branch equivalence proof" };
  assert.equal(summarize(report, { ...empty, exemptions: [exemption] }, []).unreviewed.length, 0);
  assert.equal(summarize(report, { ...empty, exemptions: [{ ...exemption, sourceHash: sha256("changed") }] }, ["shared/probe.mjs"]).stale.length, 1);
  assert.throws(() => validateExemptions({ ...empty, exemptions: [{ ...exemption, file: "shared/*.mjs" }] }));
  const srcReport = { files: { "src/probe.ts": { source: "y", mutants: [{ id: "0", status: "Survived", mutatorName: "BooleanLiteral", replacement: "false", location }] } } };
  assert.equal(summarize(srcReport, empty, ["src/probe.ts"]).unreviewed.length, 1, "src/ survivors block");
  assert.equal(summarize(srcReport, { ...empty, exemptions: [{ ...exemption, file: "src/probe.ts", sourceHash: sha256("y") }] }, ["src/probe.ts"]).unreviewed.length, 0);
  assert.throws(() => validateExemptions({ ...empty, exemptions: [{ ...exemption, file: "electron/main.mjs" }] }));
  const baselineOf = unreviewed => ({ schemaVersion: 1, unreviewed });
  assert.equal(summarize(srcReport, empty, ["src/probe.ts"]).regressions.length, 1, "no baseline entry means zero survivors");
  assert.deepEqual(summarize(report, empty, ["shared/probe.mjs"], baselineOf({ "shared/probe.mjs": 1 })).regressions, [{ file: "shared/probe.mjs", unreviewed: 2, baseline: 1 }]);
  assert.equal(summarize(report, empty, ["shared/probe.mjs"], baselineOf({ "shared/probe.mjs": 2 })).regressions.length, 0, "survivors at the baseline pass");
  assert.deepEqual(summarize(report, empty, ["shared/probe.mjs"], baselineOf({ "shared/probe.mjs": 3 })).shrinkable, [{ file: "shared/probe.mjs", unreviewed: 2, baseline: 3 }]);
  assert.equal(summarize(report, { ...empty, exemptions: [exemption] }, ["shared/probe.mjs"]).regressions.length, 0, "exempt survivors do not count");
  assert.throws(() => validateBaseline(baselineOf({ "shared/probe.mjs": 0 })));
  assert.throws(() => validateBaseline(baselineOf({ "shared/probe.mjs": -1 })));
  assert.throws(() => validateBaseline(baselineOf({ "electron/main.mjs": 1 })));
  assert.throws(() => validateBaseline(baselineOf({ "shared/gone.mjs": 1 }), ["shared/probe.mjs"]));
  const scoreSet = (mode, counts) => ({ source: `${mode}/module-scores.json`, mode, modules: Object.entries(counts).map(([file, unreviewed]) => ({ file, unreviewed })) });
  const stored = { [coreBaselineName]: baselineOf({ "shared/a.mjs": 3 }), [microBaselineName]: baselineOf({ "shared/probe.mjs": 8 }) };
  const lowered = (sets, current = name => stored[name] ?? null) => Object.fromEntries(lowerBaselines(sets, current).map(entry => [entry.name, entry.baseline.unreviewed]));
  assert.deepEqual(lowered([scoreSet("pr", { "shared/a.mjs": 2, "shared/probe.mjs": 0 }), scoreSet("micro", { "shared/probe.mjs": 5 })]),
    { [coreBaselineName]: { "shared/a.mjs": 2 }, [microBaselineName]: { "shared/probe.mjs": 5 } }, "each run lowers only its own mode's baseline");
  assert.deepEqual(lowered([scoreSet("micro", { "shared/probe.mjs": 9 })]), { [microBaselineName]: { "shared/probe.mjs": 8 } }, "a micro run never raises the micro allowance or touches the core baseline");
  assert.deepEqual(lowered([scoreSet("full", { "shared/a.mjs": 4 }), scoreSet("full", { "shared/a.mjs": 1 })]), { [coreBaselineName]: { "shared/a.mjs": 1 } }, "the lowest count across shards wins");
  assert.deepEqual(lowered([scoreSet("micro", { "shared/probe.mjs": 6 })], () => null), { [microBaselineName]: { "shared/probe.mjs": 6 } }, "a missing baseline file bootstraps from its mode's counts");
  assert.throws(() => lowerBaselines([scoreSet("nightly", { "shared/a.mjs": 1 })], () => null), /unknown mutation mode/);
  assert.throws(() => lowerBaselines([scoreSet("pr", {})], () => null), /No module-scores.json with measured modules/);
  assert.notEqual(fingerprint([["package-lock.json", "one"]], []), fingerprint([["package-lock.json", "two"]], []));
  assert.notEqual(fingerprint([["loader.mjs", "one"]], []), fingerprint([["loader.mjs", "two"]], []));
  assert.notEqual(fingerprint([], ["node-a"]), fingerprint([], ["node-b"]));
  const cacheFiles = new Map([["shared/probe.mjs", "source"], ["tests/probe.test.mjs", "test"], ["tests/helper.mjs", "helper"], ["scripts/loader.mjs", "loader"], ["scripts/stryker.config.mjs", "config"], ["package-lock.json", "dependencies"]]);
  const cacheKey = (files, environment = []) => fingerprint(
    incrementalInputs([...files.keys()], ["shared/probe.mjs"], ["tests/probe.test.mjs"]).map(file => [file, files.get(file)]),
    environment,
  );
  const originalKey = cacheKey(cacheFiles);
  for (const file of ["shared/probe.mjs", "tests/probe.test.mjs"]) {
    const changed = new Map(cacheFiles).set(file, "changed");
    assert.equal(cacheKey(changed), originalKey, `Stryker owns diffing ${file}`);
  }
  for (const file of ["tests/helper.mjs", "scripts/loader.mjs", "scripts/stryker.config.mjs", "package-lock.json"]) {
    const changed = new Map(cacheFiles).set(file, "changed");
    assert.notEqual(cacheKey(changed), originalKey, `Outer cache must track ${file}`);
  }
  assert.notEqual(cacheKey(cacheFiles, ["node-a"]), cacheKey(cacheFiles, ["node-b"]));
  assert.throws(() => outsideCheckout(root));
  assert.throws(() => outsideCheckout(path.join(root, "reports")));
  assert.throws(() => outsideCheckout(path.dirname(root)));
  // Bug: a core shard's artifact upload failed on a colon-named note a killed test left in scratch inside the uploaded folder.
  const uploaded = path.join(path.dirname(root), "mutation-artifacts");
  for (const mode of ["core", "micro"]) assert.equal(path.relative(uploaded, scratchFor(path.join(uploaded, mode))).split(path.sep)[0], "..", "Test scratch must stay outside the uploaded artifact folder");
  assert.ok(Number.isInteger(config.concurrency) && config.concurrency >= 1 && config.concurrency <= 4);
  assert.equal(config.coverageAnalysis, "perTest");
  const strykerDryRunDefault = json(path.join(root, "node_modules/@stryker-mutator/core/schema/stryker-schema.json")).properties.dryRunTimeoutMinutes.default;
  assert(config.dryRunTimeoutMinutes > strykerDryRunDefault, `The initial test run needs more than Stryker's ${strykerDryRunDefault}-minute default: on a loaded machine it timed out there`);
  assert.equal(config.cleanTempDir, false);
  assert.deepEqual(config.reporters, ["clear-text", "json"]);
  assert.deepEqual(parseShard("2/4"), { index: 2, total: 4 });
  assert.throws(() => parseShard("0/4"));
  assert.throws(() => parseShard("5/4"));
  const syntheticFiles = ["shared/a.mjs", "shared/b.mjs", "shared/c.mjs", "src/d.ts", "src/e.ts"];
  const syntheticSizes = { "shared/a.mjs": 100, "shared/b.mjs": 400, "shared/c.mjs": 300, "src/d.ts": 200, "src/e.ts": 150 };
  const sourceFiles = new Map([...syntheticFiles.map(file => [file, "source"]), ["tests/probe.test.mjs", "test"], ["scripts/loader.mjs", "loader"]]);
  const plan = (files, shard, narrowed = null, mutatedModules = syntheticFiles) => scopePlan({ files: [...files.keys()], mutatedModules, narrowed, testPaths: ["tests/probe.test.mjs"], shard, sizeOf: file => syntheticSizes[file] });
  const shards = [1, 2, 3].map(index => ({ index, total: 3 }));
  const full = shards.map(shard => plan(sourceFiles, shard).modules);
  assert.deepEqual(full.flat().sort(), [...syntheticFiles].sort(), "full sharding covers every module exactly once");
  const grownFiles = [...syntheticFiles, "shared/new.mjs"];
  const grown = shards.map(shard => plan(sourceFiles, shard, null, grownFiles).modules);
  for (const [index, files] of full.entries()) assert.deepEqual(grown[index].filter(file => file !== "shared/new.mjs"), files, "adding a module never moves another module between full shards");
  const fullKey = (files, shard) => {
    const { modules, inputs } = plan(files, shard);
    return fingerprint(inputs.map(file => [file, files.get(file)]), [modules]);
  };
  const owner = full.findIndex(files => files.length);
  const otherEdited = new Map(sourceFiles).set(full[owner][0], "changed");
  for (const shard of shards.filter((_, index) => index !== owner)) assert.equal(fullKey(otherEdited, shard), fullKey(sourceFiles, shard), "editing another shard's module keeps this shard's cache key");
  assert.notEqual(fullKey(new Map(sourceFiles).set("scripts/loader.mjs", "changed"), shards[0]), fullKey(sourceFiles, shards[0]), "non-mutated inputs still invalidate every shard");
  const scoped = shards.map(shard => plan(sourceFiles, shard, ["shared/b.mjs", "shared/c.mjs", "src/d.ts"]).modules);
  assert.deepEqual(scoped, [["shared/b.mjs"], ["shared/c.mjs"], ["src/d.ts"]], "diff-scoped PR shards split changed modules evenly by size");
  console.log("Mutation config/report/cache self-checks passed (synthetic fixtures, not mutation evidence).");
}

function main() {
  const args = process.argv.slice(2);
  let mode = undefined;
  let baseRef = process.env.OM_MUTATION_BASE || "";
  let shardSpec = process.env.OM_MUTATION_SHARD || "";
  let evidence = "";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--changed") {
      baseRef = args[++i] ?? "";
      assert(baseRef, "--changed requires a git base ref");
    } else if (arg === "--shard") {
      shardSpec = args[++i] ?? "";
      assert(shardSpec, "--shard requires <index>/<total>");
    } else if (arg === "--baseline-from") {
      assert(!mode, "Only one mode flag may be passed");
      mode = arg;
      evidence = args[++i] ?? "";
      assert(evidence, "--baseline-from requires a mutation artifact directory");
    } else if (["--pr", "--full", "--micro", "--check", "--self-test", "--help"].includes(arg)) {
      assert(!mode, "Only one mode flag may be passed");
      mode = arg;
    } else {
      throw new Error(`Usage: node scripts/mutation.mjs [--pr|--full|--micro|--check|--self-test|--help|--baseline-from <artifact-dir>] [--changed <base-ref>] [--shard <index>/<total>]`);
    }
  }
  if (mode === "--help") {
    console.log("Usage: node scripts/mutation.mjs [--pr|--full|--micro|--check|--self-test|--help|--baseline-from <artifact-dir>] [--changed <base-ref>] [--shard <index>/<total>]\nNative node:test via the official Stryker TAP runner. PR mode reuses validated incremental results (and narrows to changed mutated modules when --changed or OM_MUTATION_BASE is set); --shard/OM_MUTATION_SHARD partitions modules across CI shards (stable path hash for full scans, size-balanced for diff-scoped PRs); full mode reruns all mutants; micro mode exercises study-sections only. Unexempted survivors may not exceed a module's count in docs/mutation-baseline.json (micro mode: docs/mutation-baseline-micro.json); --baseline-from lowers each run's baseline, chosen by the mode in its plan.json, to the module-scores.json counts under an artifact directory.");
    return;
  }
  if (mode === "--self-test") return selfTest();
  if (mode === "--baseline-from") return baselineFrom(path.resolve(evidence));
  const shard = shardSpec ? parseShard(shardSpec) : null;
  const micro = mode === "--micro";
  const full = mode === "--full" || micro;
  const scope = micro ? ["shared/study-sections.mjs"] : config.mutate;
  const tests = micro ? ["tests/study-sections.test.mjs"] : config.tap.testFiles;
  const mutatedModules = selectedFiles(scope);
  const testPaths = selectedFiles(tests);
  assert(mutatedModules.length && testPaths.length, "Mutation scope and native tests must be nonempty");
  validateExemptions(json(manifestPath));
  const versions = ["@stryker-mutator/core", "@stryker-mutator/tap-runner"].map(name => {
    const metadata = json(require.resolve(`${name}/package.json`));
    assert.equal(metadata.version, "10.1.1", `${name} must be pinned to 10.1.1`);
    return `${name}@${metadata.version}`;
  });
  const narrowed = !full && baseRef ? changedModules(mutatedModules, baseRef) : null;
  const diffScoped = narrowed !== null;
  // Stryker diffs mutated modules and native tests; fingerprint everything it cannot diff.
  const { modules, inputs } = scopePlan({
    files: selectedFiles(["package*.json", "*config*", "scripts/**", "shared/**", "src/**", "electron/**", "tests/**", "docs/mutation-exemptions.json", "!tests/visual-baselines/**"])
      .filter(file => statSync(path.join(root, file)).isFile()),
    mutatedModules, narrowed, testPaths, shard,
  });
  const activeScope = (diffScoped || shard) ? modules : scope;
  const key = fingerprint(inputs.map(file => [file, sha256(readFileSync(path.join(root, file)))]), [process.version, process.platform, process.arch, versions, activeScope, tests, "zh", "UTC", heapMB]);
  const output = path.join(artifacts, micro ? "micro" : "core");
  const cache = path.join(output, "cache", key, "incremental.json");
  const plan = { mode: micro ? "micro" : full ? "full" : "pr", diffScoped, baseRef: diffScoped ? baseRef : null, shard: shard ? `${shard.index}/${shard.total}` : null, concurrency: config.concurrency, key, cache, output, versions, modules, tests: testPaths, invalidationInputs: inputs };
  if (mode === "--check") {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  const baselineName = baselineFor(plan.mode);
  const baseline = readBaseline(baselineName);
  validateBaseline(baseline, mutatedModules);
  mkdirSync(output, { recursive: true });
  outsideCheckout(realpathSync(output));
  writeFileSync(path.join(output, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
  if ((diffScoped || shard) && modules.length === 0) {
    writeFileSync(path.join(output, "mutation.json"), JSON.stringify({ schemaVersion: "1", thresholds: { high: 80, low: 60 }, files: {} }, null, 2) + "\n");
    writeFileSync(path.join(output, "module-scores.json"), "[]\n");
    writeFileSync(path.join(output, "survivors.json"), JSON.stringify({ survivors: [], unreviewed: [], regressions: [], shrinkable: [], stale: [], pending: 0 }, null, 2) + "\n");
    const reason = shard ? `shard ${shard.index}/${shard.total}` : `since ${baseRef}`;
    console.log(`Mutation --pr (${reason}): 0 mutated modules assigned; skipping Stryker.`);
    return;
  }
  const temporary = outsideCheckout(scratchFor(output));
  mkdirSync(temporary, { recursive: true });
  const cli = path.join(path.dirname(require.resolve("@stryker-mutator/core/package.json")), "bin/stryker.js");
  const runConfig = path.join(output, "stryker.config.json");
  writeFileSync(runConfig, JSON.stringify({
    ...config,
    $schema: path.join(root, "node_modules/@stryker-mutator/core/schema/stryker-schema.json"),
    mutate: activeScope,
    tap: { ...config.tap, testFiles: tests },
    force: full,
    incrementalFile: cache,
    tempDirName: path.join(output, "sandboxes"),
    jsonReporter: { fileName: path.join(output, "mutation.json") },
  }, null, 2) + "\n");
  const result = spawnSync(process.execPath, [`--max-old-space-size=${heapMB}`, cli, "run", runConfig],
    { cwd: root, stdio: "inherit", env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${heapMB}`, OM_MUTATION_ARTIFACT_DIR: artifacts, OMARKIE_LANGUAGE: "zh", TZ: "UTC", TMPDIR: temporary, TMP: temporary, TEMP: temporary } });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Stryker terminated by ${result.signal}`);
  if (result.status !== 0) {
    process.exitCode = result.status || 1;
    return;
  }
  const summary = summarize(json(path.join(output, "mutation.json")), json(manifestPath), modules, baseline);
  writeFileSync(path.join(output, "module-scores.json"), JSON.stringify(summary.modules, null, 2) + "\n");
  writeFileSync(path.join(output, "survivors.json"), JSON.stringify({ survivors: summary.survivors, unreviewed: summary.unreviewed, regressions: summary.regressions, shrinkable: summary.shrinkable, stale: summary.stale, pending: summary.pending }, null, 2) + "\n");
  for (const module of summary.modules) console.log(`${module.file}: ${module.score === null ? "n/a (no scored mutants)" : module.score.toFixed(2) + "%"} (${module.detected}/${module.total}), unreviewed ${module.unreviewed}/${baseline.unreviewed[module.file] ?? 0} allowed`);
  for (const entry of summary.shrinkable) console.log(`Baseline can shrink: ${entry.file} ${entry.baseline} -> ${entry.unreviewed} (node scripts/mutation.mjs --baseline-from <artifact-dir>)`);
  assert.equal(summary.pending, 0, "Incomplete mutation report");
  assert.equal(summary.stale.length, 0, "Remove stale or source-mismatched mutation exemptions");
  assert.equal(summary.regressions.length, 0, `Survivors rose above ${baselineName} (${summary.regressions.map(entry => `${entry.file} ${entry.unreviewed} > ${entry.baseline}`).join(", ")}); they require real tests or exact equivalent/non-contract rationale; see survivors.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
