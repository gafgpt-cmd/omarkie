import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { desktopTests } from "../tests/coverage-desktop.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const baselineFile = fileURLToPath(new URL("./coverage-baseline.json", import.meta.url));
const metrics = ["lines", "statements", "functions", "branches"];
const profile = { c8: "12.0.0", build: ["npm", "run", "build", "--", "--sourcemap"], unit: ["npm", "test"], desktop: desktopTests, src: ["src", "shared"], extension: [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"], include: ["src/**", "shared/**"], exclude: ["**/node_modules/**"], all: true, excludeAfterRemap: true };
const digest = data => createHash("sha256").update(data).digest("hex");
const json = async filename => JSON.parse(await readFile(filename, "utf8"));
const save = (filename, data) => writeFile(filename, `${JSON.stringify(data, null, 2)}\n`);
const portable = (filename, base = root) => path.relative(base, filename).split(path.sep).join("/");

async function outside(filename) {
  await mkdir(filename, { recursive: true });
  const resolved = await realpath(filename), relative = path.relative(await realpath(root), resolved);
  assert.ok(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "Coverage artifacts must be outside the checkout");
  return resolved;
}

function measurement(summary, base) {
  const result = {};
  for (const [filename, values] of Object.entries(summary)) {
    const key = filename === "total" ? filename : portable(filename, base);
    assert.ok(key === "total" || /^(src|shared)\//.test(key), `Unexpected remapped coverage path: ${key}`);
    result[key] = {};
    for (const metric of metrics) {
      const value = values[metric];
      assert.ok(value && Number.isSafeInteger(value.total) && Number.isSafeInteger(value.covered) && value.covered >= 0 && value.covered <= value.total, `Invalid ${key}/${metric} coverage counts`);
      result[key][metric] = { covered: value.covered, total: value.total };
    }
  }
  assert.ok(result.total && Object.keys(result).some(key => key.startsWith("src/")) && Object.keys(result).some(key => key.startsWith("shared/")), "Both src/ and shared/ must be measured");
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

function ratchet(actual, baseline) {
  assert.equal(baseline.version, 1, "Unsupported coverage baseline");
  assert.deepEqual(baseline.profile, profile, "Coverage profile changed; run the complete profile and explicitly regenerate its baseline");
  assert.ok(baseline.observed?.summarySha256 && baseline.measurement?.total, "Baseline must come from observed coverage");
  const regressions = [];
  for (const [file, values] of Object.entries(baseline.measurement)) {
    if (!actual[file]) { regressions.push(`${file}: missing from coverage`); continue; }
    for (const metric of metrics) {
      const before = values[metric], after = actual[file][metric];
      assert.ok(before && Number.isSafeInteger(before.total) && Number.isSafeInteger(before.covered) && before.covered >= 0 && before.covered <= before.total, `Invalid baseline ${file}/${metric}`);
      const oldCovered = before.total === 0 ? 1 : before.covered, oldTotal = before.total === 0 ? 1 : before.total;
      const newCovered = after.total === 0 ? 1 : after.covered, newTotal = after.total === 0 ? 1 : after.total;
      if (BigInt(newCovered) * BigInt(oldTotal) < BigInt(oldCovered) * BigInt(newTotal)) regressions.push(`${file} ${metric}: ${before.covered}/${before.total} -> ${after.covered}/${after.total}`);
    }
  }
  assert.equal(regressions.length, 0, `Coverage regressed:\n${regressions.join("\n")}`);
}

function uncovered(coverage) {
  return Object.entries(coverage).map(([filename, file]) => {
    const branches = [];
    for (const [id, counts] of Object.entries(file.b)) {
      const branch = file.branchMap[id];
      counts.forEach((count, arm) => {
        if (count === 0) branches.push({ id, arm, type: branch.type, ...(branch.locations[arm] ?? branch.loc) });
      });
    }
    return { file: portable(filename), uncoveredBranches: branches.length, branches };
  }).sort((a, b) => b.uncoveredBranches - a.uncoveredBranches || a.file.localeCompare(b.file));
}

async function inventory() {
  const files = [];
  for (const directory of profile.src) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true, recursive: true })) {
      if (entry.isFile() && profile.extension.includes(path.extname(entry.name))) files.push(portable(path.join(entry.parentPath, entry.name)));
    }
  }
  return files.sort();
}

async function observed(directory) {
  const run = await json(path.join(directory, "run.json"));
  assert.equal(run.version, 1);
  assert.deepEqual(run.profile, profile, "Measured profile differs from the complete coverage profile");
  assert.deepEqual(run.exitCodes, { build: 0, unit: 0, desktop: 0, report: 0 }, "Cannot use coverage from a failed or incomplete run");
  const summary = await readFile(path.join(directory, "report", "coverage-summary.json"), "utf8");
  assert.equal(digest(summary), run.summarySha256, "Coverage summary changed after collection");
  const measured = measurement(JSON.parse(summary), run.root);
  for (const filename of await inventory()) assert.ok(measured[filename], `Source omitted from --all coverage: ${filename}`);
  assert.ok(run.rendererReports > 0 && run.rendererHits > 0 && run.nodeReports > 0, "Missing real renderer or native Node V8 coverage");
  return { version: 1, profile, observed: { summarySha256: run.summarySha256, rendererReports: run.rendererReports, rendererHits: run.rendererHits, nodeReports: run.nodeReports }, measurement: measured };
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(code ?? 128 + os.constants.signals[signal]));
  });
}

// Vite's SSR runner evaluates its transformed copy of a module and names it by bare path. Those V8 offsets describe
// text that is not on disk, so point each report at the captured text and remap it through Vite's inline source map.
const transformed = entry => path.isAbsolute(entry.url);
async function captured(sources) {
  const index = new Map();
  for (const name of await readdir(sources)) {
    const filename = path.join(sources, name), text = await readFile(filename, "utf8");
    const url = [...text.matchAll(/^\/\/# sourceURL=(\S+)$/gm)].at(-1)?.[1];
    const map = [...text.matchAll(/^\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)$/gm)].at(-1)?.[1];
    assert.ok(url && map, `Captured SSR module lacks its sourceURL or inline source map: ${filename}`);
    const data = JSON.parse(Buffer.from(map, "base64").toString("utf8")), base = path.dirname(decodeURI(url));
    data.sources = data.sources.map(source => path.resolve(base, source));
    index.set(`${url}\n${text.length}`, { url: pathToFileURL(filename).href, data });
  }
  return index;
}
async function remapTransformed(raw, sources) {
  const index = await captured(sources);
  let remapped = 0;
  for (const name of await readdir(raw)) {
    if (!name.startsWith("coverage-")) continue;
    const filename = path.join(raw, name), data = await json(filename);
    if (!data.result.some(transformed)) continue;
    const cache = data["source-map-cache"] ?? {};
    for (const entry of data.result.filter(transformed)) {
      const capture = index.get(`${entry.url}\n${entry.functions[0].ranges[0].endOffset}`);
      assert.ok(capture, `No captured SSR source for transformed module report: ${entry.url}`);
      entry.url = capture.url;
      cache[capture.url] = { data: capture.data };
      remapped++;
    }
    await writeFile(filename, JSON.stringify({ ...data, "source-map-cache": cache }));
  }
  return remapped;
}

async function collect(artifacts) {
  const require = createRequire(import.meta.url), packageFile = require.resolve("c8/package.json"), metadata = await json(packageFile);
  assert.equal(metadata.name, "c8");
  assert.equal(metadata.version, profile.c8, "Install the verified official c8@12.0.0");
  const directory = await mkdtemp(path.join(await outside(artifacts), "run-"));
  const raw = path.join(directory, "v8"), report = path.join(directory, "report"), qa = path.join(directory, "desktop"), sources = path.join(directory, "ssr");
  await Promise.all([mkdir(raw), mkdir(report), mkdir(qa), mkdir(sources)]);
  console.log(`Coverage run: ${directory}`);
  const manifest = { version: 1, profile, root, exitCodes: {} };
  const ssr = `--import=${pathToFileURL(path.join(root, "tests/coverage-ssr.mjs")).href}`;
  const env = { ...process.env, NODE_V8_COVERAGE: raw, OMARKIE_QA_DIR: qa, OMARKIE_SSR_SOURCES: sources, NODE_OPTIONS: [process.env.NODE_OPTIONS, ssr].filter(Boolean).join(" ") };
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  manifest.exitCodes.build = await run(npm, profile.build.slice(1), { ...process.env, OMARKIE_QA_DIR: qa });
  if (manifest.exitCodes.build !== 0) { await save(path.join(directory, "run.json"), manifest); return manifest.exitCodes.build; }
  manifest.exitCodes.unit = await run(npm, profile.unit.slice(1), env);
  manifest.exitCodes.desktop = await run(process.execPath, ["tests/coverage-desktop.mjs"], { ...env, OMARKIE_RENDERER_COVERAGE: raw });
  console.log(`Coverage remapped ${await remapTransformed(raw, sources)} reports of transformed module copies`);
  const config = path.join(directory, "c8.json");
  await save(config, { all: true, src: profile.src, include: profile.include, exclude: profile.exclude, extension: profile.extension, "exclude-after-remap": true, "exclude-node-modules": true, "temp-directory": raw, "reports-dir": report, reporter: ["text", "json", "json-summary", "lcov", "html"], "merge-async": true });
  const bin = path.resolve(path.dirname(packageFile), typeof metadata.bin === "string" ? metadata.bin : metadata.bin.c8);
  manifest.exitCodes.report = await run(process.execPath, [bin, "report", "--config", config], process.env);
  const failed = Object.values(manifest.exitCodes).find(code => code !== 0);
  if (failed !== undefined) { await save(path.join(directory, "run.json"), manifest); return failed; }
  const rawFiles = await readdir(raw);
  manifest.rendererReports = rawFiles.filter(name => name.startsWith("renderer-")).length;
  manifest.nodeReports = rawFiles.filter(name => name.startsWith("coverage-")).length;
  manifest.rendererHits = 0;
  for (const filename of rawFiles.filter(name => name.startsWith("renderer-"))) {
    const data = await json(path.join(raw, filename));
    for (const entry of data.result) {
      if (fileURLToPath(entry.url).startsWith(path.join(root, "dist") + path.sep)) {
        assert.ok(data["source-map-cache"]?.[entry.url]?.data, `Renderer bundle lacks a source map: ${entry.url}`);
        manifest.rendererHits += entry.functions.filter(fn => fn.ranges.some(range => range.count > 0)).length;
      }
    }
  }
  if (manifest.exitCodes.report === 0) {
    manifest.summarySha256 = digest(await readFile(path.join(report, "coverage-summary.json")));
    const branches = uncovered(await json(path.join(report, "coverage-final.json")));
    await save(path.join(report, "uncovered-branches.json"), branches);
    for (const file of branches) console.log(`${file.file}: ${file.uncoveredBranches} uncovered branches${file.branches.length ? ` (${file.branches.map(branch => `${branch.start.line}:${branch.start.column}#${branch.id}/${branch.arm}`).join(", ")})` : ""}`);
  }
  await save(path.join(directory, "run.json"), manifest);
  const actual = await observed(directory);
  let baseline;
  try { baseline = await json(baselineFile); } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`No observed baseline committed. Bootstrap only from this successful run: node scripts/coverage.mjs --update-baseline --from ${JSON.stringify(directory)}`, { cause: error });
  }
  ratchet(actual.measurement, baseline);
  console.log("Coverage ratchet passed");
  return 0;
}

async function selfTest() {
  const values = covered => Object.fromEntries(metrics.map(metric => [metric, { covered, total: 2 }]));
  const summary = { total: values(1), [path.join(root, "src/example.tsx")]: values(1), [path.join(root, "shared/example.mjs")]: values(1) };
  const actual = measurement(summary), baseline = { version: 1, profile, observed: { summarySha256: "synthetic-self-test-only" }, measurement: actual };
  ratchet(actual, baseline);
  const lower = structuredClone(actual); lower["src/example.tsx"].branches.covered = 0;
  assert.throws(() => ratchet(lower, baseline), /Coverage regressed.*|src\/example.tsx branches/s);
  const missing = structuredClone(actual); delete missing["shared/example.mjs"];
  assert.throws(() => ratchet(missing, baseline), /missing from coverage/);
  const invalid = structuredClone(summary); delete invalid.total.branches;
  assert.throws(() => measurement(invalid), /Invalid total\/branches/);
  assert.throws(() => ratchet(actual, { ...baseline, profile: {} }), /profile changed/);
  const location = { start: { line: 7, column: 2 }, end: { line: 7, column: 12 } };
  assert.deepEqual(uncovered({ [path.join(root, "src/example.tsx")]: { b: { 0: [1, 0] }, branchMap: { 0: { type: "if", locations: [location, location] } } } }), [{ file: "src/example.tsx", uncoveredBranches: 1, branches: [{ id: "0", arm: 1, type: "if", ...location }] }]);
  assert.equal(profile.all, true);
  assert.deepEqual(profile.src, ["src", "shared"]);
  assert.deepEqual(profile.exclude, ["**/node_modules/**"]);
  assert.equal(profile.excludeAfterRemap, true);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omarkie-coverage-ssr-")), raw = path.join(scratch, "v8"), sources = path.join(scratch, "ssr");
  await Promise.all([mkdir(raw), mkdir(sources)]);
  const module = path.join(root, "src/example dir/example.ts"), sourceURL = module.replaceAll(" ", "%20");
  const map = Buffer.from(JSON.stringify({ version: 3, sources: ["example.ts"], sourcesContent: ["export const a = 1;\n"], mappings: ";;;AAAA" })).toString("base64");
  const text = `(async function anonymous(a,b\n) {\n"use strict";\nconst a = 1;\n//# sourceURL=${sourceURL}\n//# sourceMappingURL=data:application/json;base64,${map}\n\n})`;
  const capture = path.join(sources, "capture.js"), disk = pathToFileURL(path.join(root, "shared/example.mjs")).href;
  await writeFile(capture, text);
  const report = (url, end) => ({ url, functions: [{ functionName: "", ranges: [{ startOffset: 0, endOffset: end, count: 1 }] }] });
  await writeFile(path.join(raw, "coverage-1.json"), JSON.stringify({ result: [report(disk, 10), report(sourceURL, text.length)] }));
  assert.equal(await remapTransformed(raw, sources), 1);
  const remapped = await json(path.join(raw, "coverage-1.json"));
  assert.deepEqual(remapped.result.map(entry => entry.url), [disk, pathToFileURL(capture).href]);
  assert.deepEqual(remapped["source-map-cache"][pathToFileURL(capture).href].data.sources, [module]);
  await writeFile(path.join(raw, "coverage-2.json"), JSON.stringify({ result: [report(sourceURL, text.length + 1)] }));
  await assert.rejects(remapTransformed(raw, sources), /No captured SSR source/);
  console.log("coverage ratchet self-test passed");
}

const { values } = parseArgs({ options: { help: { type: "boolean" }, artifacts: { type: "string" }, from: { type: "string" }, "update-baseline": { type: "boolean" }, "self-test": { type: "boolean" } }, strict: true });
if (values.help) console.log("Usage: node scripts/coverage.mjs [--artifacts <outside-checkout>] [--from <successful-run>] [--update-baseline] [--self-test]\nCollect real unit + Electron coverage, enforce the observed per-file ratchet, or inspect an existing complete run.");
else if (values["self-test"]) await selfTest();
else if (values["update-baseline"]) {
  assert.ok(values.from, "--update-baseline requires --from <successful-run-directory>");
  const baseline = await observed(await outside(path.resolve(values.from)));
  await save(baselineFile, baseline);
  console.log(`Observed coverage baseline written: ${baselineFile}`);
} else if (values.from) {
  ratchet((await observed(await outside(path.resolve(values.from)))).measurement, await json(baselineFile));
  console.log("Coverage ratchet passed");
} else process.exitCode = await collect(path.resolve(values.artifacts ?? process.env.OMARKIE_COVERAGE_DIR ?? path.join(os.tmpdir(), "omarkie-coverage")));
