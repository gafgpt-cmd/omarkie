import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { copiedNames, currentNames } from "./regression-names.mjs";
import visualRuntime from "../tests/visual-runtime.json" with { type: "json" };

const root = fileURLToPath(new URL("../", import.meta.url));
const self = fileURLToPath(import.meta.url);
const manifestPath = path.join(root, "tests/regression-manifest.json");
const usage = "node scripts/regression-proof.mjs [--list | --self-test | --check-names | --check-refs [--remote]] [--fetch-refs] [--scratch <outside-checkout>] [--manifest <file>] [--shard <k>/<N>] [--case <id>]...";
const remote = "origin", mainBranch = "main", refSpace = "refs/regression-proof";
const environmentError = /ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_DLOPEN_FAILED|NODE_MODULE_VERSION|Cannot find (?:module|package)|SyntaxError:|hookFailed|before hook|after hook|(?:browserType|electron)\.launch:|Failed to launch|Missing X server|error while loading shared libraries|EACCES:|ENOSPC:|JavaScript heap out of memory|(?:spawn(?:Sync)?|execFile) [^\n]+ ENOENT|(?:npm|node|git): (?:not found|command not found)/;
const safeFile = name => !name.split("/").some(part => /^(?:\.|\.\.|\.env(?:\..*)?|\.git|node_modules|\.?(?:secrets?|credentials?|private|vaults?)(?:\..*)?)$/i.test(part)
    && !/^vaults?\.[cm]?[jt]sx?$/i.test(part))
  && !/(?:^|\/)(?:id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx|keystore))$/i.test(name)
  && /\.(?:[cm]?[jt]sx?|json|css|html|md|txt|base|svg|png|jpe?g|gif|webp|woff2?|ttf|otf|webmanifest|wasm|csv|ya?ml|csl|xml|bib)$/.test(name)
  && /^(?:(?:src|shared|electron|scripts|tests|public|design|plugins|third-party|docs\/showcase)\/.*|(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|vite[^/]*\.[cm]?[jt]s|index\.html|project-diagrams\.html))$/.test(name);
// What may cross from the fixed tree into a parent: test code and locale catalogues, never the parent's chaos rows or launcher.
const crossable = name => safeFile(name)
  && ((name.startsWith("tests/") && !name.startsWith("tests/chaos/") && name !== "tests/desktop-window.mjs")
    || (name.startsWith("shared/locales/") && name.endsWith(".json")));

export default async function* reporter(source) {
  for await (const event of source) yield JSON.stringify(event, (_key, value) => value instanceof Error
    ? { name: value.name, message: value.message, stack: value.stack, code: value.code, failureType: value.failureType,
      cause: value.cause, errors: value.errors, matcherResult: value.matcherResult && { name: value.matcherResult.name, pass: value.matcherResult.pass } } : value) + "\n";
}

export function options(args, flakes = false) {
  if (args.length === 1 && args[0] === "-V") return { version: true };
  const { values } = parseArgs({ args, strict: true, allowPositionals: false, options: {
    help: { type: "boolean" }, version: { type: "boolean", short: "v" }, list: { type: "boolean" },
    "self-test": { type: "boolean" }, "check-refs": { type: "boolean" }, "check-names": { type: "boolean" }, "fetch-refs": { type: "boolean" }, remote: { type: "boolean" },
    scratch: { type: "string" }, manifest: { type: "string" }, shard: { type: "string" }, case: { type: "string", multiple: true },
    changed: { type: "string" },
  } });
  if (values.help || values.version) return values;
  if (!flakes && values.changed !== undefined) throw new Error("--changed belongs to test-flakes.mjs");
  if (values.changed !== undefined && !values.changed) throw new Error("--changed needs a git ref");
  if (values.changed !== undefined && values.shard !== undefined) throw new Error("--changed and --shard do not combine");
  for (const name of ["self-test", "check-refs", "check-names", "fetch-refs", "remote"]) if (flakes && values[name]) throw new Error(`--${name} belongs to regression-proof.mjs`);
  if (values.remote && !values["check-refs"]) throw new Error("--remote belongs to --check-refs");
  if (values.remote && values["fetch-refs"]) throw new Error("--remote checks a throwaway mirror and --fetch-refs updates the checkout; choose one");
  if (values["check-refs"] && (values.list || values["self-test"])) throw new Error("--check-refs runs alone");
  if (values["check-names"] && (values.list || values["self-test"] || values["check-refs"] || values["fetch-refs"])) throw new Error("--check-names runs alone");
  if (values.scratch !== undefined && !values.scratch) throw new Error("--scratch needs a non-empty directory");
  if (values.shard !== undefined) {
    const match = /^(\d+)\/(\d+)$/.exec(values.shard);
    if (!match) throw new Error("--shard must have the form <index>/<total>");
    const index = Number(match[1]), total = Number(match[2]);
    if (total < 1 || index < 1 || index > total) throw new Error(`--shard ${values.shard} is out of range`);
  }
  if (values.list && values.scratch) throw new Error("--list and --scratch are mutually exclusive");
  if (!values.list && !values.scratch) values.scratch = process.env.OMARKIE_REGRESSION_SCRATCH || tmpdir();
  return values;
}

export function shardCases(cases, spec) {
  if (!spec) return cases;
  const [, rawIndex, rawTotal] = /^(\d+)\/(\d+)$/.exec(spec);
  const index = Number(rawIndex), total = Number(rawTotal);
  const byFile = new Map();
  for (const entry of cases) {
    const group = byFile.get(entry.file) ?? [];
    group.push(entry);
    byFile.set(entry.file, group);
  }
  const buckets = Array.from({ length: total }, () => ({ count: 0, cases: [] }));
  const groups = [...byFile.values()].sort((a, b) => b.length - a.length || a[0].file.localeCompare(b[0].file));
  for (const group of groups) {
    buckets.sort((a, b) => a.count - b.count);
    buckets[0].cases.push(...group);
    buckets[0].count += group.length;
  }
  const order = new Map(cases.map((entry, position) => [entry.id, position]));
  return buckets[index - 1].cases.sort((a, b) => order.get(a.id) - order.get(b.id));
}

export async function inventory(file = manifestPath, ids, includeControls = false, shard) {
  const manifest = JSON.parse(await readFile(file, "utf8"));
  assert.equal(manifest.version, 1, "unsupported regression manifest version");
  assert.ok(Array.isArray(manifest.cases) && manifest.cases.length, "manifest needs real regression cases");
  assert.ok(manifest.fixes && typeof manifest.fixes === "object", "manifest needs fix/parent SHAs");
  if (includeControls) {
    assert.ok(Array.isArray(manifest.controls), "flake manifest needs its explicit contract controls");
    manifest.cases = [...manifest.cases, ...manifest.controls.map(entry => ({ ...entry, kind: "contract" }))];
  }
  const seen = new Set();
  const checkedFiles = new Set();
  const caseKeys = new Set();
  for (const entry of manifest.cases) {
    assert.match(entry.id ?? "", /^[a-z0-9][a-z0-9-]+$/, "case needs a stable id");
    assert.ok(!seen.has(entry.id), `duplicate case ${entry.id}`); seen.add(entry.id);
    assert.ok(typeof entry.file === "string" && safeFile(entry.file) && entry.file.startsWith("tests/") && entry.file.endsWith(".mjs"), `${entry.id}: unsafe or missing test file`);
    if (!checkedFiles.has(entry.file)) {
      assert.ok((await lstat(path.join(root, entry.file)).catch(() => null))?.isFile(), `${entry.id}: test file is missing or symlinked`);
      checkedFiles.add(entry.file);
    }
    assert.ok(["node", "desktop", "gates", "playwright"].includes(entry.runner), `${entry.id}: unknown runner`);
    assert.ok(typeof entry.name === "string" && entry.name.trim(), `${entry.id}: missing assertion case name`);
    const key = JSON.stringify([entry.file, entry.name]);
    assert.ok(!caseKeys.has(key), `${entry.id}: duplicate named regression`); caseKeys.add(key);
    assert.ok(Object.hasOwn(manifest.fixes, entry.fix), `${entry.id}: missing fix definition`);
    assert.ok(["locales", "renderer"].includes(entry.build), `${entry.id}: missing official build prerequisite`);
    if (entry.runner === "desktop") {
      assert.equal(entry.build, "renderer", `${entry.id}: desktop needs renderer`);
      for (const key of ["pass", "fail"]) assert.ok(typeof entry[key] === "string" && entry[key], `${entry.id}: missing ${key} assertion evidence`);
      const messages = Array.isArray(entry.assertion) ? entry.assertion : [entry.assertion];
      assert.ok(messages.length && messages.every(value => typeof value === "string" && value), `${entry.id}: missing expected consumer assertion message`);
    }
    if (entry.runner === "gates" || entry.runner === "playwright") assert.equal(entry.build, "renderer", `${entry.id}: measured UI cases need the renderer`);
    if (entry.aggregate !== undefined) assert.ok(entry.runner === "gates" && entry.aggregate === "all", `${entry.id}: unsupported measurement aggregation`);
    if (entry.runner === "playwright") assert.ok(entry.args !== undefined, `${entry.id}: official Playwright cases require CLI arguments`);
    if (entry.args !== undefined) {
      assert.ok(entry.runner === "gates" || entry.runner === "playwright", `${entry.id}: CLI arguments need the maintained UI runner`);
      assert.ok(Array.isArray(entry.args) && entry.args.every(value => typeof value === "string" && value), `${entry.id}: invalid maintained-runner arguments`);
      assert.equal(entry.args[0], "node_modules/playwright/cli.js", `${entry.id}: use the maintained Playwright CLI`);
      assert.equal(entry.args[1], "test", `${entry.id}: expected the Playwright test command`);
    }
    const fixSupport = manifest.fixes[entry.fix]?.support;
    assert.ok(entry.support === undefined || Array.isArray(entry.support), `${entry.id}: support must be an array`);
    assert.ok(fixSupport === undefined || Array.isArray(fixSupport), `${entry.fix}: support must be an array`);
    const support = [...(entry.support ?? []), ...(fixSupport ?? [])];
    for (const name of support) {
      assert.ok(typeof name === "string" && crossable(name), `${entry.id}: unsafe or missing proof support`);
      assert.ok((await lstat(path.join(root, name))).isFile(), `${entry.id}: missing or symlinked proof support ${name}`);
    }
    if (entry.requiresEnv !== undefined) {
      assert.ok(Array.isArray(entry.requiresEnv) && entry.requiresEnv.every(name => ["OMARKIE_VISUAL_CANONICAL_IMAGE", "OMARKIE_VISUAL_CONTAINER", "SOURCE_DATE_EPOCH"].includes(name)), `${entry.id}: unknown required environment input`);
    }
    if (entry.failure) {
      assert.equal(entry.runner, "node", `${entry.id}: crash metadata needs a named node:test body`);
      assert.ok(typeof entry.failure.name === "string" && entry.failure.name, `${entry.id}: missing expected error name`);
      assert.ok(typeof entry.failure.stackIncludes === "string" && entry.failure.stackIncludes, `${entry.id}: missing consumer stack location`);
    }
    for (const [key, value] of Object.entries(entry.env ?? {})) {
      assert.ok((["REGRESSION_ONLY", "GLASS_UI_ONLY", "OMARKIE_VISUAL_PROOF_ONLY", "TZ"].includes(key) || entry.file === "tests/monkey-desktop.mjs" && ["MONKEY_SEED", "MONKEY_PATH", "MONKEY_MODES", "MONKEY_STEPS", "MONKEY_EDITS", "MONKEY_SECONDS", "MONKEY_SHRINK_SECONDS"].includes(key)) && typeof value === "string" && value, `${entry.id}: unsupported environment selector`);
      if (key === "OMARKIE_VISUAL_PROOF_ONLY") assert.equal(value, "1", `${entry.id}: explicitly enable only measurement proof mode`);
      else if (key === "TZ") assert.equal(value, "UTC", `${entry.id}: canonical measurements use UTC`);
      else new RegExp(value);
    }
  }
  for (const [id, fix] of Object.entries(manifest.fixes)) {
    assert.match(fix.parent ?? "", /^[a-f0-9]{40}$/, `${id}: actual parent SHA required`);
    assert.ok(fix.commit === null || /^[a-f0-9]{40}$/.test(fix.commit), `${id}: commit must be SHA or null for working changes`);
    assert.ok(fix.pr === undefined || (Number.isSafeInteger(fix.pr) && fix.pr > 0), `${id}: pr must be the number of the pull request whose head keeps the fix commits`);
    assert.ok(fix.casesFrom === undefined || /^[a-f0-9]{40}$/.test(fix.casesFrom), `${id}: casesFrom must be the full SHA the parent takes its cases from`);
    const other = Object.entries(manifest.fixes).find(([, entry]) => entry.parent === fix.parent && entry.casesFrom !== fix.casesFrom);
    assert.ok(!other, `${id}: ${other?.[0]} shares its parent, so both need the same casesFrom`);
  }
  for (const id of ids ?? []) assert.ok(seen.has(id), `unknown regression case ${id}`);
  const selected = ids?.length ? manifest.cases.filter(entry => ids.includes(entry.id)) : manifest.cases;
  return { ...manifest, cases: shardCases(selected, shard) };
}

async function command(executable, args, cwd, directory, label, env = {}) {
  const stdout = path.join(directory, `${label}.stdout.log`), stderr = path.join(directory, `${label}.stderr.log`);
  const out = await open(stdout, "wx"), err = await open(stderr, "wx");
  const started = new Date().toISOString();
  try {
    const result = await new Promise(resolve => {
      // A parent commit can leave a handle open after its test fails; never wait on it forever.
      const child = spawn(executable, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", out.fd, err.fd], timeout: 30 * 60_000, killSignal: "SIGKILL" });
      child.once("error", error => resolve({ exit: null, signal: null, error: error.message }));
      child.once("close", (exit, signal) => resolve({ exit, signal }));
    });
    return { command: [executable, ...args], cwd, started, ...result, stdout, stderr };
  } finally { await out.close(); await err.close(); }
}

async function git(args, directory, label) {
  const result = await command("git", ["-C", root, ...args], root, directory, label);
  assert.equal(result.exit, 0, `git ${args[0]} failed; see ${result.stderr}`);
  return (await readFile(result.stdout, "utf8")).trimEnd();
}

function quietGit(repo, args, env = {}) {
  return new Promise(resolve => {
    const child = execFile("git", ["-C", repo, ...args], { env: { ...process.env, GIT_NO_LAZY_FETCH: "1", ...env }, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ ok: !error, stdout: stdout.trimEnd(), stderr: stderr.trim() || error?.message }));
    child.stdin?.end();
  });
}

// A squash merge leaves a fix commit outside main; its pull request head keeps it for good.
async function fetchFixRefs(fixes, repo, filter = []) {
  const pulls = [...new Set(Object.values(fixes).map(fix => fix.pr).filter(pr => pr !== undefined))].sort((a, b) => a - b);
  const shallow = (await quietGit(repo, ["rev-parse", "--is-shallow-repository"])).stdout === "true";
  const result = await quietGit(repo, ["fetch", "--no-tags", ...(shallow ? ["--unshallow"] : []), ...filter, remote,
    `+refs/heads/${mainBranch}:${refSpace}/main`, ...pulls.map(pr => `+refs/pull/${pr}/head:${refSpace}/pull/${pr}`)]);
  assert.ok(result.ok, `could not fetch ${mainBranch} and pull request heads [${pulls.join(", ")}] from ${remote}: ${result.stderr}`);
}

// Offline: every SHA a fix names must sit in main or in the pull request head the fix declares.
async function resolveFixes(fixes, repo = root) {
  const query = (...args) => quietGit(repo, args);
  const exists = async name => (await query("rev-parse", "--verify", "--quiet", `${name}^{commit}`)).ok;
  const contains = async (sha, ref) => (await query("merge-base", "--is-ancestor", sha, ref)).ok;
  const shallow = (await query("rev-parse", "--is-shallow-repository")).stdout === "true";
  const mains = [];
  for (const ref of [`${refSpace}/main`, `refs/remotes/${remote}/${mainBranch}`]) if (await exists(ref)) mains.push(ref);
  const blind = shallow ? `${mainBranch} history is cut by a shallow checkout` : mains.length ? "" : `${mainBranch} is not fetched`;
  const absent = blind ? `cannot be placed in ${mainBranch} (${blind})` : `is not in ${mainBranch}`;
  const miss = reason => blind ? { unverified: reason } : { failed: reason };
  async function locate(sha, pr) {
    const present = await exists(sha);
    if (present) for (const ref of mains) if (await contains(sha, ref)) return { via: mainBranch };
    if (pr === undefined) return miss(`${sha} ${absent} and the fix declares no pr`);
    const ref = `${refSpace}/pull/${pr}`;
    if (!await exists(ref)) return { unverified: `${sha} ${absent} and refs/pull/${pr}/head is not fetched` };
    if (present && await contains(sha, ref)) return { via: `pull/${pr}` };
    return miss(`${sha} ${absent} and is not in refs/pull/${pr}/head`);
  }
  const results = [];
  for (const [id, fix] of Object.entries(fixes)) {
    const parent = await locate(fix.parent, fix.pr), commit = fix.commit ? await locate(fix.commit, fix.pr) : { via: "working-tree" };
    const found = [["commit", commit], ["parent", parent]];
    if (commit.via && fix.commit) {
      const actual = (await query("rev-parse", "--verify", "--quiet", `${fix.commit}^`)).stdout;
      if (actual !== fix.parent) found.push(["declared", actual || !shallow ? { failed: `parent differs from Git (${actual || "none"})` } : { unverified: `parent cannot be read (${blind})` }]);
    }
    if (fix.casesFrom) found.push(["casesFrom", await locate(fix.casesFrom)]);
    const failed = found.filter(([, where]) => where.failed).map(([role, where]) => `${role} ${where.failed}`);
    const unverified = found.filter(([, where]) => where.unverified).map(([role, where]) => `${role} ${where.unverified}`);
    results.push({ id, commit: commit.via ?? "unresolved", parent: parent.via ?? "unresolved",
      status: failed.length ? "failed" : unverified.length ? "unverified" : "verified", detail: [...failed, ...unverified].join("; ") });
  }
  return results;
}

async function checkRefs(manifest, fetch, mirrored) {
  let repo = root, mirror, url;
  try {
    if (mirrored) {
      // Commits only, in a throwaway mirror: a shallow checkout stays exactly as it was.
      url = (await quietGit(root, ["config", "--get", `remote.${remote}.url`])).stdout;
      assert.ok(url, `remote ${remote} has no URL`);
      repo = mirror = await mkdtemp(path.join(tmpdir(), "regression-refs-"));
      for (const args of [["init", "--quiet", "--bare"], ["remote", "add", remote, url]]) {
        const result = await quietGit(mirror, args);
        assert.ok(result.ok, `git ${args[0]} failed: ${result.stderr}`);
      }
      await fetchFixRefs(manifest.fixes, mirror, ["--filter=tree:0"]);
    } else if (fetch) await fetchFixRefs(manifest.fixes, root);
    const results = await resolveFixes(manifest.fixes, repo);
    const failed = results.filter(fix => fix.status === "failed"), unverified = results.filter(fix => fix.status === "unverified");
    const strict = fetch || mirrored;
    console.log(`check_refs: ${failed.length ? "fail" : unverified.length ? "degraded" : "pass"}\nsource: ${mirrored ? `${remote} commit graph` : fetch ? "checkout after fetch" : "checkout, offline"}`);
    console.log(`fixes[${results.length}]{id,commit,parent,status}:`);
    for (const fix of results) console.log(`  ${fix.id},${fix.commit},${fix.parent},${fix.status}`);
    for (const [label, entries] of [["failed", failed], ["unverified", unverified]]) if (entries.length) {
      console.log(`${label}[${entries.length}]:`);
      for (const fix of entries) console.log(`  ${fix.id}: ${fix.detail}`);
    }
    if (failed.length) console.log(`help: ${JSON.stringify(`each fix needs its real commit and parent, in ${mainBranch} or in the head of the pull request it declares as "pr": <number>`)}`);
    else if (unverified.length) console.log(`degraded: ${unverified.length} of ${results.length} fixes were not checked against Git history${strict ? "" : "; not a pass"}\nhelp: ${JSON.stringify("node scripts/regression-proof.mjs --check-refs --remote")}`);
    if (failed.length || (strict && unverified.length)) process.exitCode = 1;
    else if (mirrored) await checkMirroredCopies(manifest, url);
  } finally { if (mirror) await rm(mirror, { recursive: true, force: true }); }
}

// The case files older fixes take from casesFrom, read from GitHub. They need whole commits, and Git cannot add those to the
// commits-only mirror: a second filter in one repository aborts its pack-objects.
async function checkMirroredCopies(manifest, url) {
  const commits = [...new Set(Object.values(manifest.fixes).map(fix => fix.casesFrom).filter(Boolean))];
  if (!commits.length) return;
  const mirror = await mkdtemp(path.join(tmpdir(), "regression-copies-"));
  try {
    for (const args of [["init", "--quiet", "--bare"], ["fetch", "--quiet", "--no-tags", "--depth=1", url, ...commits]]) {
      const result = await quietGit(mirror, args);
      assert.ok(result.ok, `git ${args[0]} failed: ${result.stderr}`);
    }
    const { missing, unverified, cases } = await copiedNames(manifest, (...args) => quietGit(mirror, args));
    reportNames({ source: `${remote} copies of older case files`, cases, missing, unverified, strict: true });
  } finally { await rm(mirror, { recursive: true, force: true }); }
}

async function checkNames(manifest) {
  const missing = await currentNames(manifest.cases);
  const copies = await copiedNames(manifest, (...args) => quietGit(root, args));
  reportNames({ source: "checkout, offline", cases: manifest.cases.length, missing: [...missing, ...copies.missing], unverified: copies.unverified });
}

function reportNames({ source, cases, missing, unverified, strict = false }) {
  console.log(`check_names: ${missing.length ? "fail" : unverified.length ? "degraded" : "pass"}\nsource: ${source}\ncases: ${cases}`);
  if (missing.length) {
    console.log(`missing[${missing.length}]:`);
    for (const { id, file, name, problem } of missing) console.log(`  ${id}: ${file} ${problem ? `cannot be loaded (${problem}) to find` : "has no test named"} ${JSON.stringify(name)}`);
    console.log(`help: ${JSON.stringify("the regression proof runs each case by its test's exact name: keep the name, or update the case in tests/regression-manifest.json; a fix with casesFrom also runs that commit's copy, so its names stay as they are there")}`);
  }
  if (unverified.length) console.log(`unverified[${unverified.length}]:\n${unverified.map(line => `  ${line}`).join("\n")}\nhelp: ${JSON.stringify("node scripts/regression-proof.mjs --check-refs --remote")}`);
  if (missing.length || (strict && unverified.length)) process.exitCode = 1;
}

function verdict(entry, result, events, text, baseline, playwrightReport) {
  if (result.signal || result.error || !Number.isInteger(result.exit)) return { ok: false, reason: "command could not finish normally" };
  if (environmentError.test(text)) return { ok: false, reason: "environment/import/setup failure, not fail-first evidence" };
  for (const event of events) {
    if (!event.data?.details?.error) continue;
    const seen = new Set();
    for (let error = event.data.details.error; error && typeof error === "object" && !seen.has(error); error = error.cause) {
      seen.add(error);
      if (typeof error.message === "string" && environmentError.test(error.message) || typeof error.code === "string" && environmentError.test(error.code))
        return { ok: false, reason: "environment/import/setup failure in the test's diagnostics, not fail-first evidence" };
    }
  }
  if (entry.runner === "playwright") {
    if (baseline) return { ok: false, reason: "benchmark contract controls make no fail-first claim" };
    try {
      const tests = [];
      const visit = suite => {
        for (const spec of suite.specs ?? []) if (spec.title === entry.name) tests.push(...spec.tests);
        for (const child of suite.suites ?? []) visit(child);
      };
      for (const suite of playwrightReport?.suites ?? []) visit(suite);
      const ok = result.exit === 0 && playwrightReport?.errors?.length === 0 && tests.length === 1
        && tests[0].expectedStatus === "passed" && tests[0].results.length === 1 && tests[0].results[0].status === "passed"
        && tests[0].results[0].errors.length === 0;
      return { ok, reason: "requires one unskipped, unretried official Playwright case to pass",
        officialCases: tests.map(test => ({ project: test.projectName, expected: test.expectedStatus,
          attempts: test.results.map(attempt => ({ status: attempt.status, errors: attempt.errors.map(error => error.message) })) })) };
    } catch (error) { return { ok: false, reason: `invalid official Playwright case data: ${error.message}` }; }
  }
  if (entry.runner === "gates") {
    let measurements;
    try { measurements = text.split("\n").map(line => line.trimStart()).filter(line => line.startsWith("OMARKIE_REGRESSION_RESULT ")).map(line => JSON.parse(line.slice("OMARKIE_REGRESSION_RESULT ".length))); }
    catch (error) { return { ok: false, reason: `invalid measured assertion JSON: ${error.message}` }; }
    if (measurements.some(value => !value || typeof value !== "object" || typeof value.case !== "string"))
      return { ok: false, reason: "measured assertion metadata needs a named object" };
    const target = measurements.filter(value => value.case === entry.name);
    const count = entry.aggregate === "all" ? target.length > 0 : target.length === 1;
    const known = target.every(value => value.assertion === true && typeof value.ok === "boolean");
    const ok = count && known && (baseline ? result.exit === 1 && target.some(value => value.ok === false) : result.exit === 0 && target.every(value => value.ok === true));
    return { ok, reason: ok ? (baseline ? "named measured assertion failed" : "all named measured assertions passed") : "missing, duplicate or mismatched measured assertions", measurements: target };
  }
  if (entry.runner === "desktop") {
    const lines = text.split("\n"), pass = lines.filter(line => line === entry.pass), failed = lines.filter(line => line === entry.fail);
    let errors;
    try { errors = lines.filter(line => line.startsWith("OMARKIE_REGRESSION_ERROR ")).map(line => JSON.parse(line.slice("OMARKIE_REGRESSION_ERROR ".length))); }
    catch (error) { return { ok: false, reason: `invalid named desktop error JSON: ${error.message}` }; }
    if (errors.some(value => !value || typeof value !== "object" || typeof value.case !== "string"))
      return { ok: false, reason: "desktop error metadata needs a named object" };
    const error = errors.find(value => value.case === entry.name);
    const messages = Array.isArray(entry.assertion) ? entry.assertion : [entry.assertion];
    const assertion = errors.length === 1 && error?.assertion === true && typeof error.message === "string" && messages.some(value => error.message.includes(value))
      && typeof error.stack === "string" && error.stack.includes(entry.file);
    return { ok: baseline ? result.exit === 1 && assertion && failed.length === 1 && pass.length === 0
      : result.exit === 0 && pass.length === 1 && failed.length === 0 && errors.length === 0, reason: baseline ? "requires the named consumer assertion to fail" : "requires the named consumer case to pass", error };
  }
  const outcomes = events.filter(event => ["test:pass", "test:fail"].includes(event.type));
  const target = outcomes.filter(event => event.data.name === entry.name);
  const selected = target[0];
  if (target.length !== 1 || selected.data.skip || selected.data.todo) return { ok: false, reason: "exactly one unskipped named case must execute" };
  const failed = outcomes.filter(event => event.type === "test:fail");
  const error = selected.data.details?.error;
  const causes = [];
  for (let cause = error?.cause ?? error; cause && typeof cause === "object" && !causes.includes(cause); cause = cause.cause) causes.push(cause);
  const assertion = error?.failureType === "testCodeFailure" && causes.some((cause, index) =>
    cause.code === "ERR_ASSERTION" && (index === 0 || typeof cause.stack === "string" && cause.stack.includes(entry.file))
    || typeof cause.matcherResult?.pass === "boolean" && typeof cause.stack === "string" && cause.stack.includes(entry.file));
  const consumerCrash = error?.failureType === "testCodeFailure" && entry.failure && causes.some(cause =>
    cause.name === entry.failure.name && typeof cause.stack === "string"
    && cause.stack.includes(entry.failure.stackIncludes) && cause.stack.includes(entry.file));
  const ok = baseline ? result.exit === 1 && selected.type === "test:fail" && failed.length === 1 && (assertion || consumerCrash)
    : result.exit === 0 && selected.type === "test:pass" && failed.length === 0;
  return { ok: Boolean(ok), reason: ok ? (baseline ? (consumerCrash ? "named consumer operation crashed as specified" : "named assertion failed") : "named case passed")
    : `exit=${result.exit}; case=${selected.type}; failure=${error?.failureType ?? "none"}; code=${error?.cause?.code ?? error?.code ?? "none"}`, error };
}

export async function runCase(entry, cwd, directory, label, baseline, batches = new Map()) {
  const cacheKey = JSON.stringify([cwd, entry.file, entry.args ?? [], entry.env ?? {}]);
  let execution = entry.runner === "gates" || entry.runner === "playwright" ? batches.get(cacheKey) : null;
  if (!execution) {
    const eventsFile = path.join(directory, `${label}.events.jsonl`);
    const screenshots = path.join(directory, `${label}-screenshots`);
    const runtime = path.join(directory, `${label}-runtime`);
    await mkdir(runtime, { mode: 0o700 });
    await mkdir(screenshots);
    await Promise.all(["home", "cache", "config", "data", "state"].map(suffix =>
      mkdir(path.join(directory, `${label}-${suffix}`), { mode: 0o700 })));
    const args = entry.runner === "node" ? ["--import", "./tests/setup-language.mjs", "--test", "--test-concurrency=1", "--test-force-exit",
      `--test-name-pattern=^${entry.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, `--test-reporter=${self}`, `--test-reporter-destination=${eventsFile}`, entry.file]
      : entry.args ? [...entry.args, "--workers=1", "--retries=0", `--output=${path.join(directory, `${label}-playwright`)}`] : [entry.file];
    const result = await command(process.execPath, args, cwd, directory, label, {
      ...entry.env, OMARKIE_EVIDENCE: screenshots, OMARKIE_QA_DIR: screenshots,
      ...(entry.args && { OMARKIE_BENCH_DIR: screenshots }),
      XDG_RUNTIME_DIR: runtime,
      HOME: path.join(directory, `${label}-home`), XDG_CACHE_HOME: path.join(directory, `${label}-cache`),
      XDG_CONFIG_HOME: path.join(directory, `${label}-config`), XDG_DATA_HOME: path.join(directory, `${label}-data`),
      XDG_STATE_HOME: path.join(directory, `${label}-state`), TMPDIR: path.join(directory, "tmp"),
      SWC_NATIVE_BINDING_CACHE: path.join(directory, "swc-cache"), npm_config_cache: path.join(directory, "npm-cache"),
    });
    let events, metadataError, playwrightReport, playwrightReportFile;
    try {
      events = entry.runner === "node" ? (await readFile(eventsFile, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
      assert.ok(events.every(event => {
        if (!event || typeof event !== "object" || typeof event.type !== "string") return false;
        if (event.type === "test:stderr" || event.type === "test:stdout") return typeof event.data?.message === "string";
        return event.type !== "test:pass" && event.type !== "test:fail" || event.data && typeof event.data === "object";
      }), "test reporter events need named outcome data");
      if (entry.args) {
        playwrightReportFile = path.join(screenshots, "report.json");
        playwrightReport = JSON.parse(await readFile(playwrightReportFile, "utf8"));
        assert.ok(Array.isArray(playwrightReport?.suites) && Array.isArray(playwrightReport.errors), "official Playwright report needs suites and errors");
      }
    }
    catch (error) { metadataError = `invalid maintained-runner metadata: ${error.message}`; events = []; }
    const text = stripVTControlCharacters(await readFile(result.stdout, "utf8") + await readFile(result.stderr, "utf8") + events.filter(event => ["test:stderr", "test:stdout"].includes(event.type)).map(event => event.data.message).join(""));
    execution = { result, events, text, metadataError, playwrightReport, playwrightReportFile, eventsFile: entry.runner === "node" ? eventsFile : null };
    if (entry.runner === "gates" || entry.runner === "playwright") batches.set(cacheKey, execution);
  }
  return { ...execution.result, selector: entry.env ?? {}, requiredEnvironment: entry.requiresEnv?.length ? Object.fromEntries(entry.requiresEnv.map(name => [name, process.env[name]])) : undefined,
    mode: entry.env?.OMARKIE_VISUAL_PROOF_ONLY === "1" ? "measurement-only; PNG comparison not run" : undefined,
    events: execution.eventsFile, playwrightReport: execution.playwrightReportFile,
    ...(execution.metadataError ? { ok: false, reason: execution.metadataError } : verdict(entry, execution.result, execution.events, execution.text, baseline, execution.playwrightReport)) };
}

async function appendCanonicalSandboxArgument(source) {
  const ts = (await import("typescript")).default;
  const file = ts.createSourceFile("desktop-window.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.equal(file.parseDiagnostics.length, 0, "parent launcher must parse before compatibility overlay");
  const declarations = [];
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "headlessArguments") declarations.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.equal(declarations.length, 1, "expected exactly one old headlessArguments declaration");
  const insertions = [];
  const arrays = expression => {
    assert.ok(expression, "old headlessArguments needs an initializer");
    if (ts.isParenthesizedExpression(expression)) return arrays(expression.expression);
    if (ts.isConditionalExpression(expression)) { arrays(expression.whenTrue); arrays(expression.whenFalse); return; }
    assert.ok(ts.isArrayLiteralExpression(expression), "old launcher initializer must have unambiguous array branches");
    insertions.push({ at: expression.end - 1, text: `${expression.elements.length && !expression.elements.hasTrailingComma ? ", " : ""}"--no-sandbox"` });
  };
  arrays(declarations[0].initializer);
  let patched = source;
  for (const insertion of insertions.sort((a, b) => b.at - a.at))
    patched = patched.slice(0, insertion.at) + insertion.text + patched.slice(insertion.at);
  return { source: patched, insertions, initializerSpan: { start: declarations[0].initializer.getStart(file), end: declarations[0].initializer.end }, typescriptVersion: ts.version };
}

// Case files cross over to the parent but its harness stays; names the harness gained since then come from the fixed copy.
async function backfillHarnessExports(harness, caseSources, fixedHarness) {
  const ts = (await import("typescript")).default;
  const parse = source => ts.createSourceFile("module.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const exported = new Set();
  for (const statement of parse(harness).statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause))
      for (const element of statement.exportClause.elements) exported.add(element.name.text);
    if (!statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) exported.add(declaration.name.text);
    } else if (statement.name) exported.add(statement.name.text);
  }
  const missing = new Set();
  for (const source of caseSources) for (const statement of parse(source).statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "./desktop-window.mjs") continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) {
      const name = (element.propertyName ?? element.name).text;
      if (!exported.has(name)) missing.add(name);
    }
  }
  const names = [...missing].sort();
  return { names, source: names.length ? `${harness}\nexport { ${names.join(", ")} } from ${JSON.stringify(fixedHarness)};\n` : harness };
}

// A crossed file can import a test module written after its parent. The parent has no copy, so the case could not load
// there and its run proved nothing. Such a module cannot replace parent code, so it crosses with its importer, as declared
// support would, and so does what it imports in turn. A module the parent has keeps the parent's copy.
async function newTestImports(crossed, parentPaths, readFixed) {
  const ts = (await import("typescript")).default;
  const found = [], seen = new Set(crossed), queue = [...crossed];
  while (queue.length) {
    const importer = queue.shift();
    if (!/\.[cm]?[jt]sx?$/.test(importer)) continue;
    const source = await readFixed(importer);
    if (source === null) continue;
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!/^\.\.?\//.test(fileName)) continue;
      const name = path.posix.normalize(path.posix.join(path.posix.dirname(importer), fileName));
      if (seen.has(name) || parentPaths.has(name) || !crossable(name) || await readFixed(name) === null) continue;
      seen.add(name); found.push({ file: name, importedBy: importer }); queue.push(name);
    }
  }
  return found;
}

export async function prepare(manifest, scratch, baselines) {
  // CI names a fresh evidence folder; create it so the first run does not fail on a missing path.
  assert.ok(!`${path.resolve(scratch)}/`.startsWith(root), "scratch must be outside the checkout");
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  const destination = await realpath(scratch);
  assert.ok(destination !== root.slice(0, -1) && !destination.startsWith(root), "scratch must be outside the checkout");
  for (const entry of manifest.cases) for (const name of entry.requiresEnv ?? []) {
    const value = process.env[name];
    assert.ok(typeof value === "string" && value, `${entry.id}: required environment input ${name} is missing`);
    if (name === "SOURCE_DATE_EPOCH") assert.ok(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0, `${entry.id}: SOURCE_DATE_EPOCH must be actual positive epoch seconds`);
    else if (name === "OMARKIE_VISUAL_CONTAINER") assert.equal(value, "1", `${entry.id}: run inside the actual pinned visual container`);
    else assert.match(value, /^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/i, `${entry.id}: an approved canonical image@sha256:digest is required`);
  }
  if (baselines) {
    const needed = new Set(manifest.cases.map(entry => entry.fix));
    const unresolved = (await resolveFixes(Object.fromEntries(Object.entries(manifest.fixes).filter(([id]) => needed.has(id))))).filter(fix => fix.status !== "verified");
    assert.ok(!unresolved.length, `${unresolved.map(fix => `${fix.id}: ${fix.detail}`).join("; ")}${unresolved.some(fix => fix.status === "failed") ? "" : "; rerun with --fetch-refs"}`);
  }
  const directory = await mkdtemp(path.join(destination, "regression-"));
  await mkdir(path.join(directory, "tmp"));
  const fixedSha = await git(["rev-parse", "HEAD"], directory, "head");
  const tracked = (await git(["ls-files", "-z", "--cached"], directory, "tracked")).split("\0").filter(safeFile);
  const additions = (await git(["ls-files", "-z", "--others", "--exclude-standard"], directory, "additions")).split("\0").filter(safeFile);
  const files = [...new Set([...tracked, ...additions])].filter(Boolean).sort();
  const modules = await realpath(path.join(root, "node_modules"));
  const sourceHash = createHash("sha256");
  const fixed = path.join(directory, "fixed");
  await mkdir(fixed);
  async function exportCommit(sha, target, label) {
    await mkdir(target, { recursive: true });
    const tree = (await git(["ls-tree", "-r", "--format=%(objectmode) %(path)", sha], directory, `${label}-tree`)).split("\n");
    const selected = tree.filter(line => line.startsWith("100") && safeFile(line.slice(line.indexOf(" ") + 1))).map(line => line.slice(line.indexOf(" ") + 1));
    assert.ok(selected.length, `${sha}: no safe tracked source`);
    const archive = path.join(directory, `${label}.tar`);
    await git(["archive", "--format=tar", `--output=${archive}`, sha, "--", ...selected], directory, `${label}-archive`);
    const extracted = await command("tar", ["-xf", archive, "-C", target], root, directory, `${label}-extract`);
    assert.equal(extracted.exit, 0, `archive extraction failed: ${extracted.stderr}`);
    return new Set(selected);
  }
  const fixedPaths = await exportCommit(fixedSha, fixed, "fixed");
  const deleted = [];
  for (const name of files) {
    const info = await lstat(path.join(root, name)).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (!info) {
      deleted.push(name); sourceHash.update(`deleted:${name}\0`);
      if (fixedPaths.has(name)) {
        await mkdir(path.dirname(path.join(directory, "deleted", name)), { recursive: true });
        await rename(path.join(fixed, name), path.join(directory, "deleted", name));
      }
      continue;
    }
    assert.ok(info.isFile(), `${name}: symlinked or non-regular source cannot be safely exported`);
    const bytes = await readFile(path.join(root, name)); sourceHash.update(name + "\0").update(bytes);
    await mkdir(path.dirname(path.join(fixed, name)), { recursive: true });
    await writeFile(path.join(fixed, name), bytes, { mode: info.mode });
  }
  const snapshots = new Map([["fixed", fixed]]), launcherOverlays = [], importedSupport = [], caseTrees = new Map();
  if (baselines) for (const id of new Set(manifest.cases.map(entry => entry.fix))) {
    const fix = manifest.fixes[id];
    const parent = fix.commit ? await git(["rev-parse", `${fix.commit}^`], directory, `${id}-parent`) : fix.parent;
    assert.equal(parent, fix.parent, `${id}: declared parent differs from Git`);
    if (!snapshots.has(parent)) {
      const target = path.join(directory, parent);
      const parentPaths = await exportCommit(parent, target, parent);
      const entries = manifest.cases.filter(entry => manifest.fixes[entry.fix].parent === parent);
      const support = new Set(entries.flatMap(entry => [
        ...(entry.support ?? []), ...(manifest.fixes[entry.fix].support ?? []),
      ]));
      for (const name of support) assert.ok(!parentPaths.has(name), `${name}: support cannot replace pre-existing parent implementation`);
      // The current cases press the current window's buttons. A parent older than a window redesign lacks them and would fail for that
      // reason, so its fix names the last commit whose cases drive the old window; the fixed app always runs the current cases.
      const { casesFrom } = manifest.fixes[id], written = casesFrom && path.join(directory, `cases-${casesFrom}`);
      if (written && !caseTrees.has(casesFrom)) caseTrees.set(casesFrom, await exportCommit(casesFrom, written, `cases-${casesFrom}`));
      const sourceOf = name => path.join(caseTrees.get(casesFrom)?.has(name) ? written : fixed, name);
      // Preserve parent harness/chaos code; only cases, their declared support and the new test modules those import cross over.
      const declared = [...new Set([...entries.map(entry => entry.file), ...support])];
      const imported = await newTestImports(declared, parentPaths, name => readFile(sourceOf(name), "utf8")
        .catch(error => { if (error.code === "ENOENT") return null; throw error; }));
      const crossed = [...declared, ...imported.map(entry => entry.file)];
      for (const name of crossed) {
        await mkdir(path.dirname(path.join(target, name)), { recursive: true });
        await copyFile(sourceOf(name), path.join(target, name));
      }
      importedSupport.push(...imported.map(entry => ({ parent, ...entry })));
      if (process.env.OMARKIE_VISUAL_CONTAINER === "1") {
        const name = "tests/desktop-window.mjs", file = path.join(target, name), source = await readFile(file, "utf8");
        const overlay = await appendCanonicalSandboxArgument(source);
        await writeFile(file, overlay.source);
        launcherOverlays.push({ parent, file: name, kind: "canonical-container launcher argument only; original isolation and ozone logic preserved",
          sourceSha256: createHash("sha256").update(source).digest("hex"), patchedSha256: createHash("sha256").update(overlay.source).digest("hex"),
          insertions: overlay.insertions, initializerSpan: overlay.initializerSpan, typescriptVersion: overlay.typescriptVersion });
      }
      const harnessName = "tests/desktop-window.mjs", harnessFile = path.join(target, harnessName);
      if (parentPaths.has(harnessName)) {
        const importers = crossed.filter(name => path.dirname(name) === "tests");
        const harness = await readFile(harnessFile, "utf8");
        const backfill = await backfillHarnessExports(harness, await Promise.all(importers.map(name => readFile(path.join(target, name), "utf8"))),
          path.relative(path.dirname(harnessFile), path.join(fixed, harnessName)));
        if (backfill.names.length) {
          await writeFile(harnessFile, backfill.source);
          launcherOverlays.push({ parent, file: harnessName, kind: "harness exports the crossed cases import, re-exported from the fixed harness; parent harness code preserved",
            names: backfill.names, sourceSha256: createHash("sha256").update(harness).digest("hex"), patchedSha256: createHash("sha256").update(backfill.source).digest("hex") });
        }
      }
      snapshots.set(parent, target);
    }
  }
  for (const [key, target] of snapshots) {
    const localModules = path.join(target, "node_modules");
    await mkdir(localModules);
    for (const name of await readdir(modules)) {
      if (name.startsWith(".") && name !== ".bin") continue;
      await symlink(path.join(modules, name), path.join(localModules, name));
    }
    for (const name of [".cache", ".vite", ".vite-temp", ".tmp"]) await mkdir(path.join(localModules, name));
    const entries = key === "fixed" ? manifest.cases : manifest.cases.filter(entry => manifest.fixes[entry.fix].parent === key);
    const renderer = entries.some(entry => entry.build === "renderer");
    const result = await command(renderer ? "npm" : process.execPath, renderer ? ["run", "build"] : ["scripts/locales.mjs"], target, directory, `${key}-build`, {
      npm_config_cache: path.join(directory, "npm-cache"), SWC_NATIVE_BINDING_CACHE: path.join(directory, "swc-cache"),
      // The bench pins the About version so approved references never change with a package.json bump.
      VITE_OMARKIE_VISUAL_VERSION: visualRuntime.aboutVersion,
    });
    assert.equal(result.exit, 0, `official ${renderer ? "build" : "locale compilation"} failed; see ${result.stderr}; not regression evidence`);
  }
  const snapshot = { fixedSha, workingSourceSha256: sourceHash.digest("hex"), files: files.filter(name => !deleted.includes(name)), deleted, launcherOverlays, importedSupport, node: process.version, manifest };
  await writeFile(path.join(directory, "snapshot.json"), JSON.stringify(snapshot, null, 2) + "\n");
  return { directory, snapshots, snapshot };
}

export async function save(directory, report) {
  await writeFile(path.join(directory, "results.json"), JSON.stringify(report, null, 2) + "\n");
}

export function list(manifest) {
  console.log(`bin: ${JSON.stringify(path.resolve(process.argv[1]))}\ndescription: Named regression cases and their actual pre-fix parents.`);
  console.log(`cases[${manifest.cases.length}]{id,runner,baseline}:`);
  for (const entry of manifest.cases) console.log(`  ${entry.id},${entry.runner},${manifest.fixes[entry.fix].parent}`);
}

async function selfTest(scratch) {
  const entry = { runner: "node", name: "consumer behavior" };
  const event = (type, error) => ({ type, data: { name: entry.name, details: { error } } });
  const assertion = event("test:fail", { failureType: "testCodeFailure", cause: { code: "ERR_ASSERTION" } });
  const cyclic = {}; cyclic.self = cyclic;
  const structuralError = Object.assign(new Error("synthetic assertion"), { code: "ERR_ASSERTION", actual: cyclic, expected: cyclic });
  for await (const line of reporter([event("test:fail", { failureType: "testCodeFailure", cause: structuralError })]))
    assert.equal(JSON.parse(line).data.details.error.cause.code, "ERR_ASSERTION");
  assert.equal(verdict(entry, { exit: 1 }, [assertion], "", true).ok, true);
  for (const [result, events, text] of [
    [{ exit: 1 }, [event("test:fail", { failureType: "hookFailed", cause: { code: "ERR_ASSERTION" } })], ""],
    [{ exit: 1 }, [event("test:fail", { failureType: "testCodeFailure", cause: { code: "ERR_MODULE_NOT_FOUND" } })], ""],
    [{ exit: 1 }, [], ""], [{ exit: 0 }, [event("test:pass")], ""],
    [{ exit: 1 }, [assertion], "Cannot find package missing"], [{ exit: null, signal: "SIGTERM" }, [assertion], ""],
    [{ exit: 1 }, [assertion, assertion], ""],
    [{ exit: 1 }, [event("test:fail", { failureType: "testCodeFailure", cause: { code: "ERR_ASSERTION", message: "Cannot find package missing" } })], ""],
  ]) assert.equal(verdict(entry, result, events, text, true).ok, false);
  assert.equal(verdict(entry, { exit: 0 }, [event("test:pass")], "", false).ok, true);
  for (const flakes of [false, true]) {
    const defaults = options([], flakes);
    assert.notEqual(defaults.list, true, "default invocation must execute, never silently list");
    assert.equal(defaults.scratch, process.env.OMARKIE_REGRESSION_SCRATCH || tmpdir());
    assert.equal(options(["--list"], flakes).list, true);
    assert.equal(options(["--list"], flakes).scratch, undefined);
    assert.equal(options(["--scratch", scratch ?? tmpdir()], flakes).scratch, scratch ?? tmpdir());
    assert.throws(() => options(["--scratch", ""], flakes));
  }
  assert.throws(() => options(["--typo"]));
  assert.throws(() => options(["--case"]));
  assert.throws(() => options(["unexpected-positional"]));
  assert.throws(() => options(["--list", "--scratch", "/tmp"]));
  assert.equal(options(["--list", "--changed", "HEAD^1"], true).changed, "HEAD^1");
  assert.throws(() => options(["--list", "--changed", "HEAD^1"]));
  assert.throws(() => options(["--list", "--changed", ""], true));
  assert.throws(() => options(["--list", "--changed", "HEAD^1", "--shard", "1/8"], true));
  assert.equal(safeFile("shared/.env"), false);
  assert.equal(safeFile("electron/vault.mjs"), true);
  assert.equal(safeFile("public/.secrets.json"), false);
  assert.equal(safeFile("shared/.credentials.json"), false);
  assert.equal(verdict(entry, { exit: 1 }, [event("test:fail", { code: "ERR_ASSERTION", failureType: "testCodeFailure",
    cause: { code: "ERR_DLOPEN_FAILED", message: "loading addon" } })], "", true).ok, false);
  assert.equal(safeFile("tests/chaos/rows/vault.mjs"), true);
  assert.equal(safeFile("shared/vault.json"), false);
  assert.equal(safeFile("tests/fixtures/key.pem"), false);
  assert.equal(safeFile("src/../private/data.json"), false);
  assert.equal(safeFile("tests/fixtures/bases/reading.base"), true);
  const crashEntry = { ...entry, file: "tests/consumer.test.mjs", failure: { name: "TypeError", stackIncludes: "src/editor/" } };
  const crash = event("test:fail", { failureType: "testCodeFailure", cause: { name: "TypeError", stack: "src/editor/RichEditor.ts\nat tests/consumer.test.mjs" } });
  assert.equal(verdict(crashEntry, { exit: 1 }, [crash], "", true).ok, true);
  assert.equal(verdict(entry, { exit: 1 }, [crash], "", true).ok, false);
  const gateEntry = { runner: "gates", name: "measured geometry" };
  const measured = value => `OMARKIE_REGRESSION_RESULT ${JSON.stringify({ case: gateEntry.name, assertion: true, ok: value })}\n`;
  assert.equal(verdict(gateEntry, { exit: 1 }, [], measured(false), true).ok, true);
  assert.equal(verdict(gateEntry, { exit: 0 }, [], measured(true), false).ok, true);
  assert.equal(verdict(gateEntry, { exit: 1 }, [], measured(true), true).ok, false);
  assert.equal(verdict(gateEntry, { exit: 1 }, [], "OMARKIE_REGRESSION_RESULT " + JSON.stringify({ case: gateEntry.name, assertion: false, ok: false }), true).ok, false);
  assert.equal(verdict(gateEntry, { exit: 1 }, [], "", true).ok, false);
  assert.equal(verdict(gateEntry, { exit: 1 }, [], measured(false) + measured(true), true).ok, false);
  const aggregate = { ...gateEntry, aggregate: "all" };
  assert.equal(verdict(aggregate, { exit: 1 }, [], measured(false) + measured(true), true).ok, true);
  assert.equal(verdict(aggregate, { exit: 0 }, [], measured(true) + measured(true), false).ok, true);
  assert.equal(verdict(aggregate, { exit: 0 }, [], measured(false) + measured(true), false).ok, false);
  assert.equal(verdict(aggregate, { exit: 1 }, [], "OMARKIE_REGRESSION_RESULT not-json", true).ok, false);
  assert.equal(verdict(aggregate, { exit: 1 }, [], "OMARKIE_REGRESSION_RESULT null", true).ok, false);
  const desktop = { runner: "desktop", name: "visible control", file: "tests/fixture.mjs",
    pass: "ok visible control", fail: "FAIL visible control", assertion: ["measured width", "actual contrast"] };
  const desktopError = `OMARKIE_REGRESSION_ERROR ${JSON.stringify({ case: desktop.name, assertion: true, message: "actual contrast is too low", stack: "tests/fixture.mjs:1" })}\n`;
  assert.equal(verdict(desktop, { exit: 1 }, [], `${desktop.fail}\n${desktopError}`, true).ok, true);
  assert.equal(verdict(desktop, { exit: 1 }, [], desktopError, true).ok, false);
  assert.equal(verdict(desktop, { exit: 1 }, [], `${desktop.fail}\nOMARKIE_REGRESSION_ERROR null`, true).ok, false);
  assert.equal(verdict(desktop, { exit: 0 }, [], `${desktop.pass}\n`, false).ok, true);
  const directory = await mkdtemp(path.join(await realpath(scratch ?? process.env.TMPDIR ?? tmpdir()), "regression-self-test-"));
  await mkdir(path.join(directory, "tests")); await mkdir(path.join(directory, "tmp"));
  await writeFile(path.join(directory, "tests/setup-language.mjs"), "");
  for (const [index, body, baseline, expected, prefix = "", failure] of [
    [1, "assert.equal(1, 2)", true, true], [2, "assert.equal(1, 1)", false, true],
    [3, "throw new Error('fixture setup')", true, false],
    [4, "assert.equal(1, 1)", true, false],
    [5, "assert.equal(1, 2)", true, false, "import 'nonexistent-proof-self-test';"],
    [6, "assert.equal(1, 2)", true, false, "before(() => assert.fail('setup'));"],
    [7, "throw Object.assign(new Error('expected value'), { matcherResult: { pass: false } })", true, true],
    [8, "assert.equal(dirname(process.env.XDG_RUNTIME_DIR), process.cwd()); assert.equal(statSync(process.env.XDG_RUNTIME_DIR).mode & 0o777, 0o700); assert.equal(statSync(process.env.HOME).isDirectory(), true)", false, true,
      "import { dirname } from 'node:path'; import { statSync } from 'node:fs';"],
    [9, "assert.equal(1, 2)", true, false, "const broken = ;"],
    [10, "JSON.parse('not-json')", true, true, "", { name: "SyntaxError", stackIncludes: "JSON.parse" }],
    [11, "throw Object.assign(new Error('Property failed'), { cause: Object.assign(new Error('predicate'), { code: 'ERR_ASSERTION' }) })", true, true],
    [12, "assert.equal(1, 2, 'Cannot find package missing')", true, false],
  ]) {
    await writeFile(path.join(directory, `tests/fake-${index}.mjs`), `import test, { before } from 'node:test'; import assert from 'node:assert/strict'; ${prefix} test('consumer behavior', () => { ${body}; });\n`);
    const result = await runCase({ ...entry, file: `tests/fake-${index}.mjs`, ...(failure && { failure }) }, directory, directory, `fake-${index}`, baseline);
    assert.equal(result.ok, expected, JSON.stringify(result));
  }
  const oldLauncher = 'export const headlessArguments = process.env.OMARKIE_AST_BRANCH ? ["old-ozone"] : []; export const packagedScreenshotArguments = [...headlessArguments, "old-capture"]; export const isolatedEnvironment = () => "old isolation behavior";';
  const launcher = await appendCanonicalSandboxArgument(oldLauncher);
  const previousBranch = process.env.OMARKIE_AST_BRANCH;
  try {
    for (const enabled of [false, true]) {
      if (enabled) process.env.OMARKIE_AST_BRANCH = "1"; else delete process.env.OMARKIE_AST_BRANCH;
      const module = await import(`data:text/javascript;base64,${Buffer.from(launcher.source).toString("base64")}#${enabled}`);
      assert.deepEqual(module.headlessArguments, enabled ? ["old-ozone", "--no-sandbox"] : ["--no-sandbox"]);
      assert.deepEqual(module.packagedScreenshotArguments, [...module.headlessArguments, "old-capture"]);
      assert.equal(module.isolatedEnvironment(), "old isolation behavior");
    }
  } finally { if (previousBranch === undefined) delete process.env.OMARKIE_AST_BRANCH; else process.env.OMARKIE_AST_BRANCH = previousBranch; }
  await assert.rejects(appendCanonicalSandboxArgument("export const unrelated = [];"));
  await assert.rejects(appendCanonicalSandboxArgument("const headlessArguments = []; { const headlessArguments = []; }"));
  await assert.rejects(appendCanonicalSandboxArgument("export const headlessArguments = unknown();"));
  await mkdir(path.join(directory, "fixed-harness"));
  await writeFile(path.join(directory, "fixed-harness/harness.mjs"), 'export const isolatedEnvironment = () => "fixed isolation"; export function closeElectron() { return "fixed close"; } export const seedPluginsOff = () => "fixed seed";');
  const parentHarness = 'export const isolatedEnvironment = () => "old isolation behavior"; const headlessArguments = []; export { headlessArguments };';
  const backfill = await backfillHarnessExports(parentHarness, [
    'import { closeElectron, headlessArguments, isolatedEnvironment as isolated } from "./desktop-window.mjs"; import { other } from "./other.mjs";',
    'import { seedPluginsOff } from "./desktop-window.mjs";',
  ], "./fixed-harness/harness.mjs");
  assert.deepEqual(backfill.names, ["closeElectron", "seedPluginsOff"]);
  await writeFile(path.join(directory, "backfilled-harness.mjs"), backfill.source);
  const backfilled = await import(pathToFileURL(path.join(directory, "backfilled-harness.mjs")).href);
  assert.equal(backfilled.isolatedEnvironment(), "old isolation behavior");
  assert.equal(backfilled.closeElectron(), "fixed close");
  assert.deepEqual(backfilled.headlessArguments, []);
  assert.equal((await backfillHarnessExports(parentHarness, ['import { isolatedEnvironment } from "./desktop-window.mjs";'], "./x.mjs")).source, parentHarness);
  // bench-deep regressions 4/4: tests/bench-ui.mjs gained ./visual-scope.mjs after the current-ui parent, whose tree then
  // could not load the crossed spec, so every ui-metric parent run failed as a setup error.
  const fixedSources = new Map([
    ["tests/visual-bench.spec.mjs", 'import { launchBench } from "./bench-ui.mjs"; import { appReady } from "./app-readiness.mjs"; import visualRuntime from "./visual-runtime.json" with { type: "json" };'],
    ["tests/bench-ui.mjs", 'import sharp from "sharp"; import { GlassService } from "../electron/glass-service.mjs"; import commands from "../shared/commands.json" with { type: "json" }; import { closeElectron } from "./desktop-window.mjs"; import { CHROME } from "./visual-scope.mjs"; import { row } from "./chaos/rows/vault.mjs"; import { gone } from "./deleted-helper.mjs"; const audio = () => import("./lecture-audio.mjs");'],
    ["tests/visual-scope.mjs", 'import sharp from "sharp"; export { approval } from "./visual-baselines/approval.json" with { type: "json" }; import { CHROME } from "./visual-scope.mjs";'],
    ["tests/visual-baselines/approval.json", "{}"], ["tests/visual-runtime.json", "{}"], ["tests/lecture-audio.mjs", ""], ["tests/app-readiness.mjs", ""],
    ["tests/desktop-window.mjs", ""], ["tests/chaos/rows/vault.mjs", ""], ["electron/glass-service.mjs", ""], ["shared/commands.json", "{}"],
  ]);
  const parentTree = new Set(["tests/app-readiness.mjs", "tests/desktop-window.mjs", "electron/glass-service.mjs"]);
  assert.deepEqual(await newTestImports(["tests/visual-bench.spec.mjs", "tests/bench-ui.mjs", "tests/visual-runtime.json"], parentTree,
    async name => fixedSources.get(name) ?? null), [
    { file: "tests/visual-scope.mjs", importedBy: "tests/bench-ui.mjs" },
    { file: "tests/lecture-audio.mjs", importedBy: "tests/bench-ui.mjs" },
    { file: "tests/visual-baselines/approval.json", importedBy: "tests/visual-scope.mjs" },
  ]);
  const fakeCli = path.join(directory, "node_modules/playwright/cli.js");
  await mkdir(path.dirname(fakeCli), { recursive: true });
  await writeFile(fakeCli, `const assert = require('node:assert/strict');
assert.ok(process.argv.includes('--workers=1')); assert.ok(process.argv.includes('--retries=0'));
assert.ok(!process.argv.some(arg => arg.startsWith('--reporter='))); assert.ok(process.argv.some(arg => arg.startsWith('--output=')));
assert.ok(process.env.OMARKIE_BENCH_DIR.startsWith(process.cwd()));
require('node:fs').writeFileSync(require('node:path').join(process.env.OMARKIE_BENCH_DIR, 'report.json'),
  JSON.stringify({errors:[],suites:[{specs:[{title:'fake journey',tests:[{projectName:'fake',expectedStatus:'passed',results:[{status:'passed',errors:[]}]}]}]}]}));
for (const name of ['first metric', 'second metric'])
  console.log('\\u001b[2K  OMARKIE_REGRESSION_RESULT ' + JSON.stringify({ case: name, assertion: true, ok: true }));
`);
  const cache = new Map(), cliEntry = { runner: "gates", file: "tests/fake.spec.mjs",
    args: ["node_modules/playwright/cli.js", "test", "--project=first"], name: "first metric" };
  const first = await runCase(cliEntry, directory, directory, "fake-cli-first", false, cache);
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await runCase({ ...cliEntry, name: "second metric" }, directory, directory, "fake-cli-cached", false, cache);
  assert.equal(second.ok, true, JSON.stringify(second)); assert.equal(second.stdout, first.stdout);
  const official = await runCase({ ...cliEntry, runner: "playwright", name: "fake journey" }, directory, directory, "fake-cli-official", false, cache);
  assert.equal(official.ok, true, JSON.stringify(official)); assert.equal(official.stdout, first.stdout);
  const skipped = { errors: [], suites: [{ specs: [{ title: "fake journey", tests: [{ expectedStatus: "passed", results: [{ status: "skipped", errors: [] }] }] }] }] };
  assert.equal(verdict({ runner: "playwright", name: "fake journey" }, { exit: 0 }, [], "", false, skipped).ok, false);
  const officialEntry = { runner: "playwright", name: "fake journey" };
  const retried = structuredClone(skipped);
  retried.suites[0].specs[0].tests[0].results = [{ status: "passed", errors: [] }, { status: "passed", errors: [] }];
  for (const report of [undefined, { errors: [], suites: [] }, retried,
    { errors: [], suites: [{ specs: [{ title: "fake journey", tests: [{}] }] }] }])
    assert.equal(verdict(officialEntry, { exit: 0 }, [], "", false, report).ok, false);
  assert.equal(verdict(officialEntry, { exit: 1 }, [], "", true, retried).ok, false);
  const changed = await runCase({ ...cliEntry, args: ["node_modules/playwright/cli.js", "test", "--project=second"] }, directory, directory, "fake-cli-changed", false, cache);
  assert.equal(changed.ok, true, JSON.stringify(changed)); assert.notEqual(changed.stdout, first.stdout);
  const refRepo = path.join(directory, "refs.git");
  const stamp = { GIT_AUTHOR_NAME: "self-test", GIT_AUTHOR_EMAIL: "self-test@example.invalid", GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
    GIT_COMMITTER_NAME: "self-test", GIT_COMMITTER_EMAIL: "self-test@example.invalid", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z" };
  const plumb = async (...args) => { const result = await quietGit(refRepo, args, stamp); assert.ok(result.ok, `git ${args[0]}: ${result.stderr}`); return result.stdout; };
  await mkdir(refRepo); await plumb("init", "--quiet", "--bare");
  const tree = await plumb("mktree");
  const commit = (message, ...parents) => plumb("commit-tree", tree, ...parents.flatMap(parent => ["-p", parent]), "-m", message);
  const base = await commit("base"), landed = await commit("landed", base), firstFix = await commit("first fix", landed), secondFix = await commit("second fix", firstFix);
  await plumb("update-ref", `refs/remotes/${remote}/${mainBranch}`, landed);
  await plumb("update-ref", `${refSpace}/pull/7`, secondFix); await plumb("update-ref", `${refSpace}/pull/8`, landed);
  const statuses = async fixes => Object.fromEntries((await resolveFixes(fixes, refRepo)).map(fix => [fix.id, fix.status]));
  assert.deepEqual(await statuses({
    landed: { commit: landed, parent: base }, kept: { commit: secondFix, parent: firstFix, pr: 7 }, working: { commit: null, parent: firstFix, pr: 7 },
    squashed: { commit: secondFix, parent: firstFix }, workingSquashed: { commit: null, parent: firstFix }, elsewhere: { commit: secondFix, parent: firstFix, pr: 8 },
    wrongParent: { commit: secondFix, parent: landed, pr: 7 }, unknown: { commit: "0".repeat(40), parent: base }, unfetched: { commit: secondFix, parent: firstFix, pr: 9 },
    oldCases: { commit: landed, parent: base, casesFrom: landed }, lostCases: { commit: landed, parent: base, casesFrom: secondFix },
  }), { landed: "verified", kept: "verified", working: "verified", squashed: "failed", workingSquashed: "failed", elsewhere: "failed",
    wrongParent: "failed", unknown: "failed", unfetched: "unverified", oldCases: "verified", lostCases: "failed" });
  await plumb("update-ref", "-d", `refs/remotes/${remote}/${mainBranch}`);
  assert.deepEqual(await statuses({ landed: { commit: landed, parent: base }, kept: { commit: secondFix, parent: firstFix, pr: 7 } }), { landed: "unverified", kept: "verified" });
  console.log(`self_test: pass\nevidence: ${JSON.stringify(directory)}`);
}

async function main() {
  let config;
  try { config = options(process.argv.slice(2)); } catch (error) { console.log(`error: ${JSON.stringify(error.message)}\nhelp: ${JSON.stringify(usage)}`); process.exitCode = 2; return; }
  if (config.version) { console.log("1.0.0"); return; }
  if (config.help) { console.log(`usage: ${JSON.stringify(usage)}\ndescription: Prove each named regression fails its real parent assertion and passes fixed source.\ndefault: Execute selected cases; only explicit --list lists them.\nscratch: --scratch, OMARKIE_REGRESSION_SCRATCH, or the OS temp directory; creates a unique private sandbox.\nevidence: results.json, snapshot.json, command logs and native captures; setup/import failures are not proof.\ncanonical: Visual measurement cases require the actual pinned container, OMARKIE_VISUAL_CANONICAL_IMAGE and SOURCE_DATE_EPOCH. Measurement-only is not a PNG/visual-regression pass.\nrefs: Each fix names commits in ${mainBranch}, or the pr whose head keeps them. --check-refs verifies that offline and reports degraded for what the checkout cannot prove; --check-refs --remote asks ${remote}; --fetch-refs fetches the named history into the checkout.\nnames: --check-names fails when a case's test was renamed or removed, in today's file or in the casesFrom copy its parent runs; no test runs. --check-refs --remote reads those copies from ${remote}.\nexamples[2]:\n  node scripts/regression-proof.mjs --list\n  node scripts/regression-proof.mjs --scratch <evidence-directory> --case <id>`); return; }
  if (config["self-test"]) { await selfTest(config.scratch); return; }
  if (config["check-refs"]) { await checkRefs(await inventory(config.manifest), config["fetch-refs"], config.remote); return; }
  if (config["check-names"]) { await checkNames(await inventory(config.manifest, config.case, true, config.shard)); return; }
  const manifest = await inventory(config.manifest, config.case, false, config.shard);
  if (config.list) { list(manifest); return; }
  if (config["fetch-refs"]) await fetchFixRefs(manifest.fixes, root);
  const { directory, snapshots, snapshot } = await prepare(manifest, config.scratch, true);
  const report = { kind: "fail-first", snapshot, shard: config.shard ?? null, cases: [] };
  const batches = new Map();
  for (const entry of manifest.cases) {
    const parent = manifest.fixes[entry.fix].parent;
    const fixed = await runCase(entry, snapshots.get("fixed"), directory, `${entry.id}-fixed`, false, batches);
    const before = await runCase(entry, snapshots.get(parent), directory, `${entry.id}-parent`, true, batches);
    report.cases.push({ id: entry.id, test: entry.name, file: entry.file, parent, before, fixed, ok: before.ok && fixed.ok });
    await save(directory, report);
  }
  const failed = report.cases.filter(entry => !entry.ok);
  console.log(`result: ${failed.length === 0 ? "pass" : "fail"}\ncases: ${report.cases.length}\nfailed: ${failed.length}\nevidence: ${JSON.stringify(path.join(directory, "results.json"))}`);
  for (const entry of failed) {
    const detail = [!entry.fixed.ok && `fixed(${entry.fixed.reason})`, !entry.before.ok && `parent(${entry.before.reason})`].filter(Boolean).join(", ");
    console.log(`FAIL ${entry.id} [${entry.file}]: ${entry.test} -> ${detail}`);
  }
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === self) await main().catch(error => {
  console.log(`error: ${JSON.stringify(error.message)}\nhelp: ${JSON.stringify(usage)}`); process.exitCode = 1;
});
