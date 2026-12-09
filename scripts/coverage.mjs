import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { SourceMap, createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { desktopTests } from "../tests/coverage-desktop.mjs";
import { absent, parse, split as splitChunk } from "./coverage-map.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const baselineFile = fileURLToPath(new URL("./coverage-baseline.json", import.meta.url));
const metrics = ["lines", "statements", "functions", "branches"];
const floorMargin = 1;
const profile = { c8: "12.0.0", build: ["npm", "run", "build", "--", "--sourcemap", "--minify", "false"], unit: ["npm", "test"], desktop: desktopTests, src: ["src", "shared"], extension: [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"], include: ["src/**", "shared/**"], exclude: ["**/node_modules/**"], all: true, excludeAfterRemap: true, score: "source-inventory" };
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
  // Racy timing paths move a few counts run to run: the total keeps a fixed floor, each file a small band.
  for (const metric of metrics) {
    const floor = baseline.floor?.[metric], after = actual.total?.[metric];
    assert.ok(Number.isFinite(floor) && floor >= 0 && floor <= 100, `Baseline needs a total floor for ${metric}`);
    if (!after || (after.total ? 100 * after.covered / after.total : 100) < floor) regressions.push(`total ${metric}: ${after ? `${after.covered}/${after.total}` : "missing"} below ${floor}%`);
  }
  for (const [file, values] of Object.entries(baseline.measurement)) {
    if (file === "total") continue;
    if (!actual[file]) { regressions.push(`${file}: missing from coverage`); continue; }
    for (const metric of metrics) {
      const before = values[metric], after = actual[file][metric];
      assert.ok(before && Number.isSafeInteger(before.total) && Number.isSafeInteger(before.covered) && before.covered >= 0 && before.covered <= before.total, `Invalid baseline ${file}/${metric}`);
      const oldTotal = before.total === 0 ? 1 : before.total, oldCovered = before.total === 0 ? 1 : before.covered;
      const newCovered = after.total === 0 ? 1 : after.covered, newTotal = after.total === 0 ? 1 : after.total;
      const slack = Math.max(3, Math.ceil(0.02 * oldTotal));
      if (BigInt(newCovered) * BigInt(oldTotal) < BigInt(oldCovered - slack) * BigInt(newTotal)) regressions.push(`${file} ${metric}: ${before.covered}/${before.total} -> ${after.covered}/${after.total}`);
    }
  }
  assert.equal(regressions.length, 0, `Coverage regressed:\n${regressions.join("\n")}`);
}

async function inventory(base = root) {
  const files = [];
  for (const directory of profile.src) {
    for (const entry of await readdir(path.join(base, directory), { withFileTypes: true, recursive: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; })) {
      if (entry.isFile() && profile.extension.includes(path.extname(entry.name)) && !entry.parentPath.split(path.sep).includes("node_modules")) files.push(portable(path.join(entry.parentPath, entry.name), base));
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

// Each count keeps its lowest observed value; the total floor sits a fixed margin under the lowest observed total.
function lowest(runs) {
  const [first] = runs, measurement = structuredClone(first.measurement);
  for (const { measurement: other } of runs.slice(1)) {
    for (const [file, values] of Object.entries(measurement)) {
      for (const metric of metrics) {
        assert.equal(other[file]?.[metric]?.total, values[metric].total, `Runs disagree on ${file}/${metric} totals`);
        values[metric].covered = Math.min(values[metric].covered, other[file][metric].covered);
      }
    }
  }
  const floor = Object.fromEntries(metrics.map(metric => {
    const { covered, total } = measurement.total[metric];
    return [metric, Math.max(0, Math.floor(1000 * ((total ? 100 * covered / total : 100) - floorMargin)) / 1000)];
  }));
  return { ...first, observed: { ...first.observed, runs: runs.map(run => run.observed.summarySha256) }, floor, measurement };
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(code ?? 128 + os.constants.signals[signal]));
  });
}

// V8 lists a nested range only when its count differs from its parent's, and c8 sums counts across processes, so which
// covered branches a report holds follows how often code ran and how many processes ran it. Both change between two
// runs of the same tests. Merge on whether text ran instead: a function keeps its range and each stretch no process
// ran. Uncovered lines and functions stay exactly what c8 would report; branches stop drifting with the counts.
function unrun(ranges) {
  const zero = [], open = [];
  let at = ranges[0].startOffset;
  const flush = to => {
    if (to <= at) return;
    if (open.at(-1).count === 0) { if (zero.at(-1)?.[1] === at) zero.at(-1)[1] = to; else zero.push([at, to]); }
    at = to;
  };
  for (const range of ranges) {
    while (open.length && open.at(-1).endOffset <= range.startOffset) { flush(open.at(-1).endOffset); open.pop(); }
    if (open.length) flush(range.startOffset);
    open.push(range);
  }
  while (open.length) { flush(open.at(-1).endOffset); open.pop(); }
  return zero;
}
function both(a, b) {
  const zero = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const from = Math.max(a[i][0], b[j][0]), to = Math.min(a[i][1], b[j][1]);
    if (from < to) zero.push([from, to]);
    if (a[i][1] < b[j][1]) i++; else j++;
  }
  return zero;
}
function either(a, b) {
  const zero = [];
  for (const [from, to] of [...a, ...b].sort((x, y) => x[0] - y[0])) {
    if (zero.length && from <= zero.at(-1)[1]) zero.at(-1)[1] = Math.max(zero.at(-1)[1], to);
    else zero.push([from, to]);
  }
  return zero;
}
function include(scripts, url, { functionName, startOffset, endOffset, zero }) {
  if (!scripts.has(url)) scripts.set(url, new Map());
  const functions = scripts.get(url), key = `${startOffset}:${endOffset}`, seen = functions.get(key);
  if (seen) seen.zero = both(seen.zero, zero);
  else functions.set(key, { functionName, startOffset, endOffset, zero });
}
function gather(scripts, entry) {
  for (const fn of entry.functions) include(scripts, entry.url, { functionName: fn.functionName, startOffset: fn.ranges[0].startOffset, endOffset: fn.ranges[0].endOffset, zero: unrun(fn.ranges) });
}
const gathered = scripts => [...scripts].map(([url, functions]) => ({ url, functions: [...functions.values()].sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset).map(({ functionName, startOffset, endOffset, zero }) => {
  const ran = !(zero.length === 1 && zero[0][0] === startOffset && zero[0][1] === endOffset);
  return { functionName, isBlockCoverage: ran, ranges: [{ startOffset, endOffset, count: ran ? 1 : 0 }, ...(ran ? zero.map(([from, to]) => ({ startOffset: from, endOffset: to, count: 0 })) : [])] };
}) }));

// c8 counts a branch per V8 block range and a function per reported function, so its totals move with which code ran
// and with the offsets each process reports a function at. The scored inventory is read off the source instead: its
// statements, functions and branch arms (coverage-map.mjs). A point ran when some report ran it, the innermost of that
// report's functions holding the point deciding. Totals depend on the source alone; the covered counts on what ran.
function report(reports, url, functions) {
  if (!reports.has(url)) reports.set(url, new Map());
  const sorted = functions.map(({ startOffset, endOffset, zero }) => ({ startOffset, endOffset, zero })).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  reports.get(url).set(JSON.stringify(sorted), sorted);
}
const inside = (zero, point) => { let low = 0, high = zero.length; while (low < high) { const middle = (low + high) >> 1; if (zero[middle][1] <= point) low = middle + 1; else high = middle; } return low < zero.length && zero[low][0] <= point; };
function ran(functions, points, hit) {
  const open = [];
  let next = 0;
  for (const point of points) {
    while (next < functions.length && functions[next].startOffset <= point) open.push(functions[next++]);
    while (open.length && open.at(-1).endOffset <= point) open.pop();
    if (open.length && !inside(open.at(-1).zero, point)) hit.add(point);
  }
}
async function score(reports, base) {
  const summary = {}, uncovered = [], sum = Object.fromEntries(metrics.map(metric => [metric, { total: 0, covered: 0 }]));
  for (const file of await inventory(base)) {
    const filename = path.join(base, file), { lines, functions, statements, branches } = parse(filename, await readFile(filename, "utf8"));
    const bodies = functions.filter(fn => fn.source).map(fn => fn.body), arms = branches.flat();
    const points = [...new Set([...statements.map(statement => statement.start), ...bodies, ...arms])].sort((a, b) => a - b), hit = new Set();
    for (const one of reports.get(pathToFileURL(filename).href)?.values() ?? []) ran(one, points, hit);
    const rows = new Map();
    for (const { start } of statements) { const line = lineOf(lines, start); rows.set(line, rows.get(line) || hit.has(start)); }
    const count = list => ({ total: list.length, covered: list.filter(point => hit.has(point)).length });
    summary[filename] = { lines: { total: rows.size, covered: [...rows.values()].filter(Boolean).length }, statements: count(statements.map(statement => statement.start)), functions: count(bodies), branches: count(arms) };
    for (const metric of metrics) for (const key of ["total", "covered"]) sum[metric][key] += summary[filename][metric][key];
    const missed = arms.filter(point => !hit.has(point)).map(point => { const line = lineOf(lines, point); return `${line + 1}:${point - lines[line]}`; });
    if (missed.length) uncovered.push({ file, uncoveredBranches: missed.length, branches: missed });
  }
  return { summary: { total: sum, ...summary }, uncovered: uncovered.sort((a, b) => b.uncoveredBranches - a.uncoveredBranches || a.file.localeCompare(b.file)) };
}

// Vite's SSR runner evaluates its transformed copy of a module and names it by bare path. Those V8 offsets describe
// text that is not on disk, so each report is read against the captured text and Vite's inline source map.
// A unit test that transpiles a source in a load hook captures its copy the same way (tests/coverage-capture.mjs):
// under the source's own URL, the copy's offsets would be read against the file on disk and land on unrelated code.
const transformed = entry => path.isAbsolute(entry.url);
const loadable = /\.[cm]?[jt]s$/;
const lineStarts = text => { const starts = [0]; for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; };
const lineOf = (starts, offset) => { let low = 0, high = starts.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1; } return low; };
async function captured(sources) {
  const index = new Map();
  for (const name of await readdir(sources)) {
    const filename = path.join(sources, name), text = await readFile(filename, "utf8");
    const url = [...text.matchAll(/^\/\/# sourceURL=(\S+)$/gm)].at(-1)?.[1];
    const map = [...text.matchAll(/^\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)$/gm)].at(-1)?.[1];
    // Vite inlines both comments or neither; a module without them (raw text, JSON) reaches V8 unnamed and is never reported by path.
    if (!url && !map) continue;
    assert.ok(url && map, `Captured SSR module lacks its sourceURL or inline source map: ${filename}`);
    const data = JSON.parse(Buffer.from(map, "base64").toString("utf8")), base = path.dirname(decodeURI(url)), key = `${url}\n${text.length}`;
    data.sources = data.sources.map(source => path.resolve(base, source));
    // A V8 report carries only the name and length of its text; two different texts sharing both cannot be told apart.
    index.set(key, index.has(key) ? null : { url: pathToFileURL(filename).href, data, text });
  }
  return index;
}
// Node also loads these sources from disk, and two reports of one file merge only when they name the same offsets. An
// offset moves onto the on-disk text when the map anchors it and the text from that anchor to the offset is unchanged,
// which makes it exact. A report with any offset that cannot move stays on the captured text and goes through the map.
// Loose placement, for scoring only, moves such an offset by its distance from the anchor and leaves out what has none.
async function placed(capture, entry, loose = false) {
  const [source] = capture.data.sources;
  if (capture.data.sources.length !== 1 || !loadable.test(source)) return undefined;
  if (!capture.lines) {
    const original = await readFile(source, "utf8");
    Object.assign(capture, { map: new SourceMap(capture.data), lines: lineStarts(capture.text), original, originalLines: lineStarts(original) });
  }
  const { text, map, lines, original, originalLines } = capture;
  const at = offset => {
    let near;
    for (const probe of [offset, offset - 1]) {
      const line = lineOf(lines, probe), found = map.findEntry(line, probe - lines[line]);
      if (found.generatedLine !== line || found.originalLine === undefined) continue;
      const from = lines[line] + found.generatedColumn, anchor = originalLines[found.originalLine] + found.originalColumn, moved = anchor + offset - from;
      if (text.slice(from, offset) === original.slice(anchor, moved)) return moved;
      near ??= Math.min(moved, originalLines[found.originalLine + 1] ?? original.length);
    }
    return loose ? near : undefined;
  };
  const functions = [], vite = text.startsWith("(async function anonymous(");
  let module = false;
  copy: for (const fn of entry.functions) {
    const [outer] = fn.ranges;
    // The script holding Vite's wrapper and Vite's own export getters are not source code; the wrapper function is the module.
    // A test's load hook hands Node a plain ES module instead, whose whole text is the module.
    if (vite && outer.startOffset === 0 && outer.endOffset === text.length && fn.ranges.length === 1) continue;
    if (vite && /__vite_ssr_exportName__\("[^"\n]*", $/.test(text.slice(Math.max(0, outer.startOffset - 256), outer.startOffset))) continue;
    const wrapper = vite ? outer.startOffset === 1 && outer.endOffset === text.length - 1 : outer.startOffset === 0 && outer.endOffset === text.length, ranges = [];
    module ||= wrapper;
    // The merge keeps only a function's range and its unrun stretches, so only those offsets move. A transpiler that
    // reprints code (oxc, rolldown) changes whitespace and literals inside run code, where other range bounds can sit.
    // A function that never ran clears no unrun text on merge, so one the transpiler moved, like the class field
    // initializer oxc rebuilds, is left out and the source's other reports decide it.
    const kept = outer.count === 0 ? [outer] : [outer, ...unrun(fn.ranges).map(([startOffset, endOffset]) => ({ startOffset, endOffset, count: 0 }))];
    for (const range of kept) {
      const whole = wrapper && range === outer, startOffset = whole ? 0 : at(range.startOffset), endOffset = whole ? original.length : at(range.endOffset);
      if ((startOffset === undefined || endOffset === undefined || startOffset >= endOffset) && ((outer.count === 0 && !wrapper) || (loose && range === outer))) continue copy;
      if ((startOffset === undefined || endOffset === undefined || startOffset >= endOffset) && loose) continue;
      if (startOffset === undefined || endOffset === undefined || startOffset >= endOffset) return undefined;
      ranges.push({ startOffset, endOffset, count: range.count });
    }
    functions.push({ ...fn, functionName: wrapper ? "" : fn.functionName, ranges });
  }
  return module ? { ...entry, url: pathToFileURL(source).href, functions } : undefined;
}

// A test's load hook can hand Node other text for a source, such as TypeScript it transpiled, without a source map.
// V8 then reports offsets into that text under the source's own URL, and they land on unrelated code of the file.
// Node runs a source as written and adds only a sourceURL comment after erasing TypeScript types, so the module range
// tells whether a report's offsets belong to the file on disk. The comment, and the query a test adds to load a file
// again, are cut off so every report of one file merges.
const named = "\n\n//# sourceURL=";
async function written(entry, lengths) {
  if (!lengths.has(entry.url)) lengths.set(entry.url, await readFile(new URL(entry.url), "utf8").then(text => text.length, () => -1));
  const length = lengths.get(entry.url), [first, ...rest] = entry.functions, [module, ...nested] = first.ranges;
  if (module.startOffset !== 0 || (module.endOffset !== length && module.endOffset !== length + named.length + entry.url.length)) return undefined;
  return { ...entry, url: entry.url.replace(/[?#].*$/, ""), functions: [{ ...first, ranges: [{ ...module, endOffset: length }, ...nested] }, ...rest] };
}

// For a map with several sources, c8 checks include/exclude against each source as the map writes it, before resolving
// it, so a relative source like ../../src/App.tsx of a Vite chunk is excluded and every range of the chunk is dropped.
// Sources are resolved against the map's own location (or the script's when the map is inline) as the spec says.
function resolved(map, script) {
  const base = map.url?.startsWith("file:") ? map.url : script, prefix = map.data.sourceRoot ? map.data.sourceRoot.replace(/\/?$/, "/") : "";
  const sources = map.data.sources.map(source => {
    if (path.isAbsolute(source)) return source;
    const url = new URL(`${prefix}${source}`, base);
    return url.protocol === "file:" ? fileURLToPath(url) : source;
  });
  const data = { ...map.data, sources };
  delete data.sourceRoot;
  return { ...map, data };
}

// c8 reports src and shared only, so a script matters when it lies there or carries a source map that may point there.
// A renderer chunk is split into reports on its sources' own text (coverage-map.mjs) and leaves c8 no source map.
async function settle(raw, sources, merged, base = root) {
  const index = await captured(sources), counts = { placed: 0, remapped: 0, rewritten: 0, split: 0, functions: 0, dropped: 0, stretches: 0, lost: 0 }, scripts = new Map(), cache = {}, lengths = new Map(), reports = new Map();
  const kept = profile.src.map(folder => `${pathToFileURL(path.join(base, folder)).href}/`);
  const rendered = new Map(), parsed = new Map(), present = new Map(), chunks = new Map(), seen = new Set();
  const source = async file => {
    if (!parsed.has(file)) {
      const url = pathToFileURL(file).href;
      parsed.set(file, kept.some(folder => url.startsWith(folder)) && !file.split(path.sep).includes("node_modules") && profile.extension.includes(path.extname(file)) ? { url, ...parse(file, await readFile(file, "utf8")) } : null);
    }
    return parsed.get(file);
  };
  for (const name of await readdir(raw)) {
    if (!name.startsWith("coverage-") && !name.startsWith("renderer-")) continue;
    const data = await json(path.join(raw, name)), maps = data["source-map-cache"] ?? {};
    for (let entry of data.result) {
      let map = maps[entry.url];
      if (name.startsWith("renderer-") && map) {
        const { data: { sources: files, mappings } } = resolved(map, entry.url);
        if (!chunks.has(entry.url)) chunks.set(entry.url, await readFile(new URL(entry.url), "utf8"));
        // Coverage started after a page loaded reports no top-level function; its ranges must still fit the chunk.
        const text = chunks.get(entry.url), module = entry.functions.find(fn => fn.ranges[0].startOffset === 0)?.ranges[0];
        assert.ok(module ? module.endOffset === text.length : entry.functions.every(fn => fn.ranges[0].endOffset <= text.length), `Renderer chunk changed after coverage: ${entry.url}`);
        const { entries, anchors, counts: split } = splitChunk(entry, text, mappings, await Promise.all(files.map(source)));
        for (const key of ["functions", "dropped", "stretches", "lost"]) counts[key] += split[key];
        counts.split++;
        for (const part of entries) for (const fn of part.functions) include(rendered, part.url, fn);
        if (!seen.has(entry.url)) {
          seen.add(entry.url);
          anchors.forEach((list, at) => { if (list.length && parsed.get(files[at])) present.set(files[at], [...present.get(files[at]) ?? [], ...list]); });
        }
        continue;
      }
      if (name.startsWith("coverage-") && transformed(entry)) {
        const capture = index.get(`${entry.url}\n${entry.functions[0].ranges[0].endOffset}`);
        assert.ok(capture !== null, `Two captured SSR sources match one transformed module report: ${entry.url}`);
        assert.ok(capture, `No captured SSR source for transformed module report: ${entry.url}`);
        const exact = await placed(capture, entry);
        if (exact) { entry = exact; map = undefined; counts.placed++; }
        else {
          const near = await placed(capture, entry, true);
          if (near) report(reports, near.url, near.functions.map(fn => ({ startOffset: fn.ranges[0].startOffset, endOffset: fn.ranges[0].endOffset, zero: unrun(fn.ranges) })));
          entry = { ...entry, url: capture.url }; map = { data: capture.data }; counts.remapped++;
        }
      }
      if (map) cache[entry.url] = resolved(map, entry.url);
      else if (!kept.some(folder => entry.url.startsWith(folder))) continue;
      else if (!(entry = await written(entry, lengths))) { counts.rewritten++; continue; }
      if (!map) report(reports, entry.url, entry.functions.map(fn => ({ startOffset: fn.ranges[0].startOffset, endOffset: fn.ranges[0].endOffset, zero: unrun(fn.ranges) })));
      gather(scripts, entry);
    }
  }
  // Source text no chunk holds never ran in the renderer; another process that ran it clears it again on merge.
  for (const [url, functions] of rendered) {
    const file = fileURLToPath(url), gone = absent(parsed.get(file), [...new Set(present.get(file) ?? [])].sort((a, b) => a - b)), whole = [];
    for (const fn of functions.values()) {
      const settled = { ...fn, zero: either(fn.zero, gone.flatMap(([from, to]) => from < fn.endOffset && to > fn.startOffset ? [[Math.max(from, fn.startOffset), Math.min(to, fn.endOffset)]] : [])) };
      include(scripts, url, settled);
      whole.push(settled);
    }
    // The renderer's functions sit on the source's own functions, so its merged reports read as one report.
    report(reports, url, whole);
  }
  await writeFile(path.join(merged, "coverage-static.json"), JSON.stringify(await score(reports, base)));
  await writeFile(path.join(merged, "coverage-merged.json"), JSON.stringify({ result: gathered(scripts), "source-map-cache": cache }));
  return counts;
}

async function collect(artifacts) {
  const require = createRequire(import.meta.url), packageFile = require.resolve("c8/package.json"), metadata = await json(packageFile);
  assert.equal(metadata.name, "c8");
  assert.equal(metadata.version, profile.c8, "Install the verified official c8@12.0.0");
  const directory = await mkdtemp(path.join(await outside(artifacts), "run-"));
  const raw = path.join(directory, "v8"), report = path.join(directory, "report"), qa = path.join(directory, "desktop"), sources = path.join(directory, "ssr"), merged = path.join(directory, "merged");
  await Promise.all([mkdir(raw), mkdir(report), mkdir(qa), mkdir(sources), mkdir(merged)]);
  console.log(`Coverage run: ${directory}`);
  const manifest = { version: 1, profile, root, exitCodes: {} };
  const ssr = `--import=${pathToFileURL(path.join(root, "tests/coverage-ssr.mjs")).href}`;
  const env = { ...process.env, NODE_V8_COVERAGE: raw, OMARKIE_QA_DIR: qa, OMARKIE_SSR_SOURCES: sources, NODE_OPTIONS: [process.env.NODE_OPTIONS, ssr].filter(Boolean).join(" ") };
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  manifest.exitCodes.build = await run(npm, profile.build.slice(1), { ...process.env, OMARKIE_QA_DIR: qa });
  if (manifest.exitCodes.build !== 0) { await save(path.join(directory, "run.json"), manifest); return manifest.exitCodes.build; }
  manifest.exitCodes.unit = await run(npm, profile.unit.slice(1), env);
  manifest.exitCodes.desktop = await run(process.execPath, ["tests/coverage-desktop.mjs"], { ...env, OMARKIE_RENDERER_COVERAGE: raw });
  const settled = await settle(raw, sources, merged);
  console.log(`Coverage placed ${settled.placed} reports of transformed module copies on their source text, remapped ${settled.remapped} through source maps and left out ${settled.rewritten} of sources a test hook rewrote without a source map`);
  console.log(`Coverage split ${settled.split} renderer chunk reports onto their sources: ${settled.functions - settled.dropped}/${settled.functions} functions and ${settled.stretches - settled.lost}/${settled.stretches} unrun stretches placed`);
  const config = path.join(directory, "c8.json");
  await save(config, { all: true, src: profile.src, include: profile.include, exclude: profile.exclude, extension: profile.extension, "exclude-after-remap": true, "exclude-node-modules": true, "temp-directory": merged, "reports-dir": report, reporter: ["lcov", "html"], "merge-async": true });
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
    // c8's own report stays for browsing; the ratchet reads the scored inventory.
    const { summary, uncovered } = await json(path.join(merged, "coverage-static.json"));
    await save(path.join(report, "coverage-summary.json"), summary);
    manifest.summarySha256 = digest(await readFile(path.join(report, "coverage-summary.json")));
    await save(path.join(report, "uncovered-branches.json"), uncovered);
    for (const file of uncovered) console.log(`${file.file}: ${file.uncoveredBranches} uncovered branches (${file.branches.join(", ")})`);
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
  const values = covered => Object.fromEntries(metrics.map(metric => [metric, { covered, total: 1000 }]));
  const summary = { total: values(900), [path.join(root, "src/example.tsx")]: values(900), [path.join(root, "shared/example.mjs")]: values(900) };
  const actual = measurement(summary);
  const observedRun = measurement => ({ version: 1, profile, observed: { summarySha256: "synthetic-self-test-only" }, measurement });
  const wobble = structuredClone(actual); wobble.total.lines.covered = 895; wobble["src/example.tsx"].lines.covered = 895;
  const baseline = lowest([observedRun(actual), observedRun(wobble)]);
  assert.equal(baseline.measurement["src/example.tsx"].lines.covered, 895);
  assert.equal(baseline.floor.lines, 88.5);
  ratchet(actual, baseline);
  const band = structuredClone(actual); band["src/example.tsx"].branches.covered = 881; band.total.branches.covered = 890;
  ratchet(band, baseline);
  const lower = structuredClone(actual); lower["src/example.tsx"].branches.covered = 879;
  assert.throws(() => ratchet(lower, baseline), /Coverage regressed.*src\/example.tsx branches/s);
  const sunk = structuredClone(actual); sunk.total.functions.covered = 880;
  assert.throws(() => ratchet(sunk, baseline), /total functions: 880\/1000 below 89%/);
  const missing = structuredClone(actual); delete missing["shared/example.mjs"];
  assert.throws(() => ratchet(missing, baseline), /missing from coverage/);
  const invalid = structuredClone(summary); delete invalid.total.branches;
  assert.throws(() => measurement(invalid), /Invalid total\/branches/);
  assert.throws(() => ratchet(actual, { ...baseline, profile: {} }), /profile changed/);
  assert.equal(profile.all, true);
  assert.deepEqual(profile.src, ["src", "shared"]);
  assert.deepEqual(profile.exclude, ["**/node_modules/**"]);
  assert.equal(profile.excludeAfterRemap, true);
  const scripts = new Map(), block = (startOffset, endOffset, count) => ({ startOffset, endOffset, count });
  gather(scripts, { url: "a", functions: [{ functionName: "f", ranges: [block(0, 9, 5), block(1, 3, 0), block(4, 8, 0), block(5, 6, 2)] }, { functionName: "g", ranges: [block(10, 12, 0)] }] });
  gather(scripts, { url: "a", functions: [{ functionName: "f", ranges: [block(0, 9, 1), block(4, 7, 0)] }] });
  assert.deepEqual(gathered(scripts), [{ url: "a", functions: [
    { functionName: "f", isBlockCoverage: true, ranges: [block(0, 9, 1), block(4, 5, 0), block(6, 7, 0)] },
    { functionName: "g", isBlockCoverage: false, ranges: [block(10, 12, 0)] }] }]);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omarkie-coverage-ssr-")), raw = path.join(scratch, "v8"), sources = path.join(scratch, "ssr"), merged = path.join(scratch, "merged"), folder = path.join(scratch, "src/example dir");
  await Promise.all([mkdir(raw), mkdir(sources), mkdir(merged), mkdir(folder, { recursive: true })]);
  const original = "export const a = () => {\n  return 1;\n};\n", module = path.join(folder, "example.mjs"), view = path.join(folder, "example.tsx");
  await writeFile(module, original);
  const copy = async source => {
    const map = Buffer.from(JSON.stringify({ version: 3, sources: [path.basename(source)], sourcesContent: [original], mappings: ";;;;AAAO;AACP;AACA" })).toString("base64"), url = source.replaceAll(" ", "%20");
    const text = `(async function anonymous(a,b\n) {\n"use strict";\n__vite_ssr_exportName__("a", () => { try { return a } catch {} });\nconst a = () => {\n  return 1;\n};\n//# sourceURL=${url}\n//# sourceMappingURL=data:application/json;base64,${map}\n\n})`;
    const capture = path.join(sources, `${path.basename(source)}.js`), whole = (startOffset, endOffset, count) => ({ startOffset, endOffset, count });
    await writeFile(capture, text);
    return { text, capture: pathToFileURL(capture).href, report: { url, functions: [
      { functionName: "", ranges: [whole(0, text.length, 1)] },
      { functionName: "anonymous", ranges: [whole(1, text.length - 1, 1)] },
      { functionName: "", ranges: [whole(text.indexOf("() => { try"), text.indexOf(");\nconst"), 0)] },
      { functionName: "a", ranges: [whole(text.indexOf("() => {\n"), text.indexOf("};\n") + 1, 3)] }] } };
  };
  const exact = await copy(module), mapped = await copy(view), disk = pathToFileURL(module).href;
  const stray = { url: pathToFileURL(path.join(scratch, "elsewhere.mjs")).href, functions: [{ functionName: "", ranges: [block(0, 5, 1)] }] };
  const native = end => ({ url: disk, functions: [{ functionName: "", ranges: [block(0, end, 2)] }] }), ghost = { functionName: "ghost", ranges: [block(0, 5, 0)] };
  const rewritten = { url: disk, functions: [...native(original.length - 1).functions, ghost] };
  const again = `${disk}?again=1`, reloaded = { ...native(original.length + named.length + again.length), url: again };
  await writeFile(path.join(raw, "coverage-1.json"), JSON.stringify({ result: [native(original.length), native(original.length + named.length + disk.length), reloaded, rewritten, stray, exact.report, mapped.report] }));
  assert.deepEqual(await settle(raw, sources, merged, scratch), { placed: 1, remapped: 1, rewritten: 1, split: 0, functions: 0, dropped: 0, stretches: 0, lost: 0 });
  const settled = await json(path.join(merged, "coverage-merged.json"));
  assert.deepEqual(settled.result.map(entry => entry.url), [disk, mapped.capture]);
  assert.deepEqual(settled.result[0].functions, [
    { functionName: "", isBlockCoverage: true, ranges: [block(0, original.length, 1)] },
    { functionName: "a", isBlockCoverage: true, ranges: [block(original.indexOf("() =>"), original.indexOf("};") + 1, 1)] }]);
  assert.deepEqual(settled.result[1].functions.map(fn => fn.ranges[0].count), [1, 1, 0, 1]);
  assert.deepEqual(settled["source-map-cache"][mapped.capture].data.sources, [view]);
  assert.deepEqual(Object.keys(settled["source-map-cache"]), [mapped.capture]);
  // A load hook's ES module copy: the whole text is the module and its offsets land on the file on disk.
  const esm = `${original}//# sourceURL=${module}\n//# sourceMappingURL=data:application/json;base64,e30=\n`;
  const esmCapture = { data: { sources: [module], mappings: "AAAA;AACA;AACA" }, text: esm };
  assert.deepEqual(await placed(esmCapture, { url: module, functions: [
    { functionName: "", ranges: [block(0, esm.length, 1)] },
    { functionName: "a", ranges: [block(original.indexOf("() =>"), original.indexOf("};") + 1, 2), block(original.indexOf("return"), original.indexOf("1;") + 2, 0)] },
    { functionName: "moved", ranges: [block(original.length + 2, original.length + 9, 0)] }] }), { url: disk, functions: [
    { functionName: "", ranges: [block(0, original.length, 1)] },
    { functionName: "a", ranges: [block(original.indexOf("() =>"), original.indexOf("};") + 1, 2), block(original.indexOf("return"), original.indexOf("1;") + 2, 0)] }] });
  const chunk = path.join(scratch, "dist/assets/chunk.js"), chunkURL = pathToFileURL(chunk).href, renderer = path.join(scratch, "renderer");
  await mkdir(renderer);
  // A chunk holding both sources, with `export`, the parameter type and the unused `c` gone, as the printer emits it.
  const tsx = "export function b(flag: boolean) {\n  if (flag) {\n    return 2;\n  }\n  return 3;\n}\nexport function c() {\n  return 4;\n}\n";
  const text = "const a = () => {\n  return 1;\n};\nfunction b(flag) {\n  if (flag) {\n    return 2;\n  }\n  return 3;\n}\n";
  await Promise.all([writeFile(view, tsx), mkdir(path.dirname(chunk), { recursive: true })]);
  await writeFile(chunk, text);
  const vlq = n => { let v = n < 0 ? (-n << 1) | 1 : n << 1, out = ""; do { const d = v & 31; v >>>= 5; out += "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[v ? d | 32 : d]; } while (v); return out; };
  const segments = [[0, 1, 0, 7], [2, 1, 1, 2], [0, 1, 2, 0], [0, 0, 0, 7], [2, 0, 1, 2], [4, 0, 2, 4], [2, 0, 3, 2], [2, 0, 4, 2], [0, 0, 5, 0]];
  let previous = [0, 0, 0];
  const mappings = segments.map(([column, ...at]) => { const field = [column, ...at.map((value, i) => value - previous[i])]; previous = at; return field.map(vlq).join(""); }).join(";");
  const chunkMap = sourceRoot => ({ url: `${chunkURL}.map`, data: { version: 3, ...sourceRoot, sources: ["../../src/example dir/example.tsx", "../../src/example dir/example.mjs"], mappings } });
  const ifBlock = text.indexOf("{\n    return 2"), report = length => ({ result: [{ url: chunkURL, functions: [
    { functionName: "", ranges: [block(0, length, 1)] },
    { functionName: "a", ranges: [block(text.indexOf("() =>"), text.indexOf("};") + 1, 0)] },
    { functionName: "b", ranges: [block(text.indexOf("function b"), text.length - 1, 1), block(ifBlock, text.indexOf("}", ifBlock) + 1, 0)] }] }], "source-map-cache": { [chunkURL]: chunkMap({ sourceRoot: "" }) } });
  await writeFile(path.join(renderer, "renderer-1.json"), JSON.stringify(report(text.length)));
  assert.deepEqual(await settle(renderer, sources, merged, scratch), { placed: 0, remapped: 0, rewritten: 0, split: 1, functions: 2, dropped: 0, stretches: 1, lost: 0 });
  const split = await json(path.join(merged, "coverage-merged.json")), sourceIf = tsx.indexOf("{\n    return 2"), unused = tsx.indexOf("export function c");
  assert.deepEqual(split, { "source-map-cache": {}, result: [
    { url: pathToFileURL(view).href, functions: [
      { functionName: "", isBlockCoverage: true, ranges: [block(0, tsx.length, 1), block(unused, tsx.length - 1, 0)] },
      { functionName: "b", isBlockCoverage: true, ranges: [block(tsx.indexOf("function b"), unused - 1, 1), block(sourceIf, tsx.indexOf("}", sourceIf) + 1, 0)] }] },
    { url: disk, functions: [
      { functionName: "", isBlockCoverage: true, ranges: [block(0, original.length, 1)] },
      { functionName: "a", isBlockCoverage: false, ranges: [block(original.indexOf("() =>"), original.indexOf("};") + 1, 0)] }] }] });
  // Scored on the source: b's untaken `if` arm and all of c, which no chunk holds, stay unrun; the totals are b's and c's.
  const scored = await json(path.join(merged, "coverage-static.json"));
  assert.deepEqual(scored.summary[view], { lines: { total: 6, covered: 3 }, statements: { total: 6, covered: 3 }, functions: { total: 2, covered: 1 }, branches: { total: 1, covered: 0 } });
  assert.deepEqual(scored.uncovered.find(file => file.file === portable(view, scratch)), { file: portable(view, scratch), uncoveredBranches: 1, branches: ["2:12"] });
  await writeFile(path.join(renderer, "renderer-1.json"), JSON.stringify(report(text.length + 1)));
  await assert.rejects(settle(renderer, sources, merged, scratch), /Renderer chunk changed after coverage/);
  const late = end => ({ ...report(text.length), result: [{ url: chunkURL, functions: [{ functionName: "b", ranges: [block(text.indexOf("function b"), end, 1)] }] }] });
  await writeFile(path.join(renderer, "renderer-1.json"), JSON.stringify(late(text.length - 1)));
  assert.equal((await settle(renderer, sources, merged, scratch)).functions, 1);
  await writeFile(path.join(renderer, "renderer-1.json"), JSON.stringify(late(text.length + 1)));
  await assert.rejects(settle(renderer, sources, merged, scratch), /Renderer chunk changed after coverage/);
  assert.deepEqual(resolved(chunkMap({ sourceRoot: "assets" }), chunkURL).data, { version: 3, sources: [path.join(scratch, "dist/src/example dir/example.tsx"), path.join(scratch, "dist/src/example dir/example.mjs")], mappings });
  await writeFile(path.join(raw, "coverage-2.json"), JSON.stringify({ result: [{ ...exact.report, functions: [{ functionName: "", ranges: [{ startOffset: 0, endOffset: exact.text.length + 1, count: 1 }] }] }] }));
  await assert.rejects(settle(raw, sources, merged, scratch), /No captured SSR source/);
  await writeFile(path.join(sources, "twin.js"), exact.text.replace("return 1", "return 2"));
  await writeFile(path.join(raw, "coverage-2.json"), JSON.stringify({ result: [exact.report] }));
  await assert.rejects(settle(raw, sources, merged, scratch), /Two captured SSR sources/);
  console.log("coverage ratchet self-test passed");
}

const { values } = parseArgs({ options: { help: { type: "boolean" }, artifacts: { type: "string" }, from: { type: "string", multiple: true }, "update-baseline": { type: "boolean" }, "self-test": { type: "boolean" } }, strict: true });
if (values.help) console.log("Usage: node scripts/coverage.mjs [--artifacts <outside-checkout>] [--from <successful-run>] [--update-baseline] [--self-test]\nCollect real unit + Electron coverage, enforce the observed per-file ratchet, or inspect an existing complete run.");
else if (values["self-test"]) await selfTest();
else if (values["update-baseline"]) {
  assert.ok(values.from?.length, "--update-baseline requires --from <successful-run-directory> (repeat it to keep the lowest of several runs)");
  const runs = [];
  for (const from of values.from) runs.push(await observed(await outside(path.resolve(from))));
  await save(baselineFile, lowest(runs));
  console.log(`Observed coverage baseline written: ${baselineFile}`);
} else if (values.from) {
  for (const from of values.from) ratchet((await observed(await outside(path.resolve(from)))).measurement, await json(baselineFile));
  console.log("Coverage ratchet passed");
} else process.exitCode = await collect(path.resolve(values.artifacts ?? process.env.OMARKIE_COVERAGE_DIR ?? path.join(os.tmpdir(), "omarkie-coverage")));
