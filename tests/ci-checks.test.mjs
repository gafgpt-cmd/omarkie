import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { infraStep, POLICY, render, softVisualFor, verdict } from "../scripts/ci-checks.mjs";

const green = { "checks-shard": { result: "success" }, "bench-static": { result: "success" }, "detect-visual": { result: "success" }, "bench-visual": { result: "success" } };
const shard = (index, failed = [], extra = {}) => ({ shard: index, of: 3, attempt: 1, steps: 4, seconds: {}, failed, ...extra });
const passing = [shard(1), shard(2), shard(3)];
const drift = { command: "node tests/fold-lecture-desktop.mjs", code: 1, signal: null, notes: ["DRIFT lecture-top: drifted from baseline (mean 9.10, changed 12.0%)"] };
const broken = { command: "node tests/menu-file-desktop.mjs", code: 1, signal: null, notes: ["AssertionError [ERR_ASSERTION]: Save As stays disabled"] };
const job = (name, conclusion = "success") => ({ name, conclusion });
const jobs = (...failing) => [...[1, 2, 3].map(index => job(`checks-shard (${index})`)), job("bench-static"), job("detect-visual"), job("bench-visual (1)"), job("checks", null), ...failing];
const main = { event: "pull_request", baseRef: "main" };
const stacked = { event: "pull_request", baseRef: "fm/om-040-render" };

test("the checks job's needs in ci.yml match the policy", () => {
  // A Windows checkout with core.autocrlf has CRLF line endings; the pattern below is written for LF.
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const needs = /\n {2}checks:\n(?: {4}#.*\n)* {4}needs: \[([^\]]+)\]/.exec(workflow);
  assert.ok(needs, "checks job needs");
  assert.deepEqual(needs[1].split(",").map(name => name.trim()).sort(), Object.keys(POLICY).sort());
});

test("soft visual only on PRs whose base is not main", () => {
  assert.equal(softVisualFor(stacked), true);
  assert.equal(softVisualFor(main), false);
  assert.equal(softVisualFor({ event: "merge_group", baseRef: "" }), false);
  assert.equal(softVisualFor({ event: "push", baseRef: "" }), false);
});

test("all green passes with no job lines", () => {
  const result = verdict({ needs: green, jobs: jobs(), verify: passing, ...main });
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, []);
});

test("each real failing matrix job prints one line naming it and its failing steps", () => {
  const result = verdict({
    needs: { ...green, "checks-shard": { result: "failure" }, "bench-static": { result: "failure" } },
    jobs: [...jobs(), job("checks-shard (2)", "failure"), job("checks-shard (3)", "cancelled"), job("bench-static", "failure")].filter((entry, index, all) => all.findLastIndex(other => other.name === entry.name) === index),
    verify: [shard(1), shard(2, [broken]), shard(3)], ...main,
  });
  assert.equal(result.ok, false);
  const out = render(result);
  assert.deepEqual(out.filter(line => line.startsWith("::error::")), [
    "::error::checks-shard (2): failure (node tests/menu-file-desktop.mjs)",
    "::error::checks-shard (3): cancelled",
    "::error::bench-static: failure",
  ]);
  assert.equal(out.at(-1), "checks: fail, 3 blocking job(s)");
});

test("without the job list a failing need prints as one line", () => {
  const result = verdict({ needs: { ...green, "detect-visual": { result: "failure" } }, verify: passing, ...main });
  assert.deepEqual(render(result).filter(line => line.startsWith("::error::")), ["::error::detect-visual: failure"]);
});

test("visual drift blocks a PR into main", () => {
  const needs = { ...green, "checks-shard": { result: "failure" }, "bench-visual": { result: "failure" } };
  const result = verdict({ needs, jobs: [...jobs(), job("checks-shard (2)", "failure"), job("bench-visual (1)", "failure")], verify: [shard(1), shard(2, [drift]), shard(3)], ...main });
  assert.equal(result.ok, false);
  assert.equal(result.lines.filter(line => line.blocking).length, 2);
});

test("visual drift on a stacked PR reports without blocking; a functional failure still blocks", () => {
  const needs = { ...green, "checks-shard": { result: "failure" }, "bench-visual": { result: "failure" } };
  const visual = verdict({ needs, jobs: [...jobs(), job("checks-shard (2)", "failure"), job("bench-visual (1)", "failure")], verify: [shard(1), shard(2, [drift]), shard(3)], ...stacked });
  assert.equal(visual.ok, true);
  assert.ok(render(visual).every(line => !line.startsWith("::error::")));
  assert.match(render(visual).at(-1), /^checks: pass \(2 non-blocking\), visual diffs report-only$/);
  const functional = verdict({ needs, jobs: [...jobs(), job("checks-shard (2)", "failure"), job("bench-visual (1)", "failure")], verify: [shard(1), shard(2, [drift, broken]), shard(3)], ...stacked });
  assert.equal(functional.ok, false);
  assert.deepEqual(functional.lines.filter(line => line.blocking).map(line => line.job), ["checks-shard (2)"]);
});

// The user's request: a step over its recorded time with every test passed warns on a pull request, where people look.
test("a step over its time limit with every test passed prints as a warning naming its times, and does not block", () => {
  const overrun = { command: "node tests/fold-view-desktop.mjs", code: 0, kind: "performance", budgetSeconds: 52.5, elapsedSeconds: 61.234 };
  const result = verdict({ needs: green, jobs: jobs(), verify: [shard(1), shard(2, [], { overruns: [overrun] }), shard(3)], ...main });
  assert.equal(result.ok, true);
  assert.deepEqual(render(result), [
    "::warning::checks-shard (2): over its time limit (node tests/fold-view-desktop.mjs took 61.2 s, limit 52.5 s) - every test passed, not blocking; if it stays this slow, record the new time in scripts/verify-durations: main fails on the second overrun in a row",
    "checks: pass (1 non-blocking)",
  ]);
  const failing = verdict({ needs: { ...green, "checks-shard": { result: "failure" } }, jobs: [job("checks-shard (2)", "failure")], verify: [shard(1), shard(2, [broken], { overruns: [overrun] }), shard(3)], ...main });
  assert.equal(failing.ok, false, "a failing test beside the overrun still blocks");
  assert.deepEqual(failing.lines.map(line => [line.state, line.blocking]), [["failure", true], ["over its time limit", false]]);
});

// The user's request: one slow machine no longer turns main or the nightly run red, but a lasting slowdown still does.
// Every number is a reading from main's own runs: the step, its limit, its times in the four runs before the overrun
// (oldest first), and the overrun, each of which failed main although every test had passed.
const MAIN_OVERRUNS = [
  ["node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/g*.test.mjs", 93.125, [86.688, 78.003, 81.318, 86.845], 111.891],
  ["node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/g*.test.mjs", 93.125, [80.052, 65.253, 84.274, 58.556], 100.784],
  ["node tests/flashcards-desktop.mjs", 16.875, [12.528, 15.724, 14.771, 13.749], 18.237],
  ["node tests/reading-desktop.mjs", 31.875, [25.466, 26.672, 28.314, 28.046], 34.383],
];
const measured = (command, seconds, limit, extra = {}) => shard(2, [], { seconds: { [command]: seconds }, performance: { budgets: limit === undefined ? {} : { [command]: limit } }, ...extra });
const over = (command, seconds, limit) => measured(command, seconds, limit, { overruns: [{ command, code: 0, kind: "performance", budgetSeconds: limit, elapsedSeconds: seconds }] });
const onMain = { needs: green, jobs: jobs(), event: "push", baseRef: "" };

test("one slow run on main warns; the same step over its limit in the next run too fails, until the new time is recorded", () => {
  for (const [command, limit, before, slow] of MAIN_OVERRUNS) {
    const earlier = before.map((seconds, index) => ({ id: 101 + index, results: [measured(command, seconds, limit)] })).reverse();
    const once = verdict({ ...onMain, verify: [shard(1), over(command, slow, limit), shard(3)], earlier });
    assert.equal(once.ok, true, command);
    assert.deepEqual(render(once), [
      `::warning::checks-shard (2): over its time limit (${command} took ${slow.toFixed(1)} s, limit ${limit.toFixed(1)} s) - every test passed and the main run before was not over it too, not blocking; a second overrun in a row fails`,
      "checks: pass (1 non-blocking)",
    ]);
    // The slowdown lasts: the next run takes as long, and the run before it is now the one that only warned.
    const slowRun = { id: 105, results: [over(command, slow, limit)] };
    const twice = verdict({ ...onMain, verify: [shard(1), over(command, slow, limit), shard(3)], earlier: [slowRun, ...earlier] });
    assert.equal(twice.ok, false, command);
    assert.deepEqual(render(twice), [
      `::error::checks-shard (2): over its time limit twice in a row (${command} took ${slow.toFixed(1)} s, limit ${limit.toFixed(1)} s, and ${slow.toFixed(1)} s in main run 105 before it: make it faster or record the new time in scripts/verify-durations)`,
      "checks: fail, 1 blocking job(s)",
    ]);
    // One normal run in between: two separate slow machines, not a slowdown.
    const apart = verdict({ ...onMain, verify: [shard(1), over(command, slow, limit), shard(3)], earlier: [...earlier, slowRun] });
    assert.equal(apart.ok, true, command);
  }
});

// Rule: outside pull requests a step over its limit with every test passed fails `checks` exactly when the last earlier
// main run that measured it was over the limit too, or when those runs cannot be read; everything else only warns, and a
// failing test blocks whatever the times say. Every history of up to three earlier runs, on every event.
test("a time overrun blocks exactly when it lasts, in every history of up to three main runs", () => {
  const [command, limit, , slow] = MAIN_OVERRUNS[1];
  // What an earlier run says about the step: true (over), false (within its limit), undefined (not measured).
  const RUNS = {
    over: [true, [over(command, 97.5, limit)]],
    "over, failed the old way": [true, [measured(command, 97.5, limit, { failed: [{ command, code: 0, kind: "performance", notes: [] }] })]],
    within: [false, [measured(command, 84.274, limit)]],
    "over a lower limit, within today's": [false, [measured(command, 90, 80)]],
    "over today's limit, within a higher one": [false, [measured(command, 97.5, 118.125)]],
    "no limit recorded yet": [false, [measured(command, 97.5, undefined)]],
    "rerun within": [false, [over(command, 97.5, limit), measured(command, 84.274, limit, { attempt: 2 })]],
    "failed on a test": [undefined, [measured(command, 97.5, limit, { failed: [{ command, code: 1, signal: null, notes: ["AssertionError"] }] })]],
    "shard left no result": [undefined, [shard(1)]],
    "nothing kept": [undefined, []],
  };
  const names = Object.keys(RUNS);
  let histories = [[]], last = [[]];
  for (let length = 1; length <= 3; length++) histories = histories.concat(last = last.flatMap(history => names.map(name => [...history, name])));
  const owned = { maxAgeDays: 14, entries: [entry(3, { command })] };
  let cases = 0;
  for (const event of ["push", "schedule", "workflow_dispatch", "merge_group", "pull_request"]) for (const history of [...histories, "unreadable"]) for (const quarantined of [false, true]) for (const failing of [false, true]) {
    const earlier = history === "unreadable" ? { unreadable: "gh api: HTTP 503" } : history.map((name, index) => ({ id: 100 - index, results: RUNS[name][1] }));
    const lasting = history === "unreadable" || history.map(name => RUNS[name][0]).find(state => state !== undefined) === true;
    const result = verdict({
      needs: failing ? { ...green, "checks-shard": { result: "failure" } } : green, jobs: failing ? [job("checks-shard (3)", "failure")] : jobs(),
      verify: [shard(1), over(command, slow, limit), shard(3, failing ? [broken] : [])], event, baseRef: event === "pull_request" ? "main" : "", earlier, ...(quarantined && { quarantine: owned }), known: [command],
    });
    const label = JSON.stringify({ event, history, quarantined, failing });
    const [line] = result.lines.filter(entry => entry.state.startsWith("over its time limit"));
    assert.equal(line?.blocking, event !== "pull_request" && !quarantined && lasting, label);
    assert.equal(result.ok, !failing && !line.blocking, label);
    cases++;
  }
  assert.equal(cases, 5 * (1 + 10 + 100 + 1000 + 1) * 2 * 2);
});

test("a shard job that passed without a verify result still blocks", () => {
  const result = verdict({ needs: green, jobs: jobs(), verify: [shard(1), shard(3)], ...main });
  assert.equal(result.ok, false);
  assert.deepEqual(render(result)[0], "::error::checks-shard (2): no verify result");
});

test("successful shard jobs with no verify results at all still block", () => {
  const result = verdict({ needs: green, jobs: jobs(), verify: [], ...main });
  assert.equal(result.ok, false);
  assert.deepEqual(render(result)[0], "::error::checks-shard: no verify results");
});

const day = 24 * 60 * 60 * 1000;
const now = Date.now();
const ago = days => new Date(now - days * day).toISOString().slice(0, 10);
const entry = (days, extra = {}) => ({ command: broken.command, owner: "menu-file owner", issue: "omarkie#251", since: ago(days), ...extra });
const known = [broken.command, drift.command];
const failing2 = { needs: { ...green, "checks-shard": { result: "failure" } }, jobs: [...jobs(), job("checks-shard (2)", "failure")], verify: [shard(1), shard(2, [broken]), shard(3)] };

test("a quarantined step still runs and prints, naming its owner, but does not block", () => {
  const result = verdict({ ...failing2, ...main, now, known, quarantine: { maxAgeDays: 14, entries: [entry(3)] } });
  assert.equal(result.ok, true);
  assert.deepEqual(render(result).filter(line => line.startsWith("::warning::")),
    ["::warning::checks-shard (2): failure (node tests/menu-file-desktop.mjs [quarantined, owner menu-file owner, omarkie#251]) - visual diff or quarantined step, not blocking"]);
});

test("a quarantine also holds on a PR into main and for a stacked PR, but only for the listed step", () => {
  const other = { ...broken, command: drift.command, notes: ["AssertionError: not a drift"] };
  const quarantine = { maxAgeDays: 14, entries: [entry(3)] };
  assert.equal(verdict({ ...failing2, ...stacked, now, known, quarantine }).ok, true);
  const unlisted = verdict({ ...failing2, verify: [shard(1), shard(2, [broken, other]), shard(3)], ...main, now, known, quarantine });
  assert.equal(unlisted.ok, false, "a second failing step in the shard still blocks");
});

test("a quarantine past its age limit blocks again and says to fix the step", () => {
  const result = verdict({ ...failing2, ...main, now, known, quarantine: { maxAgeDays: 14, entries: [entry(15)] } });
  assert.equal(result.ok, false);
  assert.deepEqual(render(result).filter(line => line.startsWith("::error::")), [
    "::error::quarantine node tests/menu-file-desktop.mjs: invalid (quarantined for more than 14 days: fix it (owner menu-file owner, omarkie#251))",
    "::error::checks-shard (2): failure (node tests/menu-file-desktop.mjs)",
  ]);
});

test("an entry without an owner or issue, or for a step that is gone, blocks even when nothing failed", () => {
  for (const [bad, reason] of [[entry(1, { owner: "" }), /missing owner/], [entry(1, { issue: undefined }), /missing issue/], [entry(1, { command: "node tests/gone.mjs" }), /not a verify step any more/]]) {
    const result = verdict({ needs: green, jobs: jobs(), verify: passing, ...main, now, known, quarantine: { maxAgeDays: 14, entries: [bad] } });
    assert.equal(result.ok, false);
    assert.match(result.lines[0].note, reason);
  }
});

test("a job that failed at checkout is named as infrastructure, not as a code failure", () => {
  const checkout = { name: "checks-shard (2)", conclusion: "failure", steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run actions/checkout@v7", conclusion: "failure" }, { name: "Verify this shard", conclusion: "skipped" }] };
  assert.equal(infraStep(checkout), "Run actions/checkout@v7");
  assert.equal(infraStep({ ...checkout, steps: [{ name: "Verify this shard", conclusion: "failure" }] }), undefined);
  const result = verdict({ ...failing2, jobs: [...jobs(), checkout], verify: passing, ...main, now, known });
  assert.equal(render(result)[0], '::error::checks-shard (2): failure (infrastructure: "Run actions/checkout@v7" failed before any test ran, rerun failed jobs)');
});

test("the CLI reads the repository quarantine file and the verify plan", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "ci-checks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "verify"), { recursive: true });
  for (const result of [shard(1), shard(2), shard(3)]) writeFileSync(path.join(dir, "verify", `verify-shard-${result.shard}.json`), JSON.stringify(result));
  writeFileSync(path.join(dir, "needs.json"), JSON.stringify(green));
  writeFileSync(path.join(dir, "jobs.json"), JSON.stringify({ jobs: jobs() }));
  writeFileSync(path.join(dir, "quarantine.json"), JSON.stringify({ maxAgeDays: 14, entries: [{ command: "node tests/gone-desktop.mjs", owner: "x", issue: "y", since: ago(1) }] }));
  const cli = quarantine => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/ci-checks.mjs", import.meta.url)), "--needs", path.join(dir, "needs.json"), "--jobs", path.join(dir, "jobs.json"), "--verify", path.join(dir, "verify"), ...(quarantine ? ["--quarantine", quarantine] : [])],
    { encoding: "utf8", env: { ...process.env, EVENT: "pull_request", BASE_REF: "main", GITHUB_STEP_SUMMARY: path.join(dir, "summary.md") } });
  const stale = cli(path.join(dir, "quarantine.json"));
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /not a verify step any more/);
  const committed = cli();
  assert.equal(committed.status, 0, committed.stdout + committed.stderr);
  assert.match(readFileSync(path.join(dir, "summary.md"), "utf8"), /### checks: pass/);
});

// A stand-in for GitHub: `gh api` prints the saved answer for its path and `gh run download` copies that run's results.
const GH = `#!/usr/bin/env node
const { appendFileSync, cpSync, existsSync, readFileSync } = require("node:fs"), path = require("node:path");
const home = path.join(__dirname, "github"), args = process.argv.slice(2);
appendFileSync(path.join(home, "calls.log"), args.join(" ") + "\\n");
if (args[0] === "api") {
  const file = path.join(home, args[1].split("?")[0].replaceAll("/", "_") + ".json");
  if (!existsSync(file)) { console.error("gh: Server Error (HTTP 503)"); process.exit(1); }
  process.stdout.write(readFileSync(file));
} else cpSync(path.join(home, args[2]), args[args.indexOf("--dir") + 1], { recursive: true });
`;

test("on main the CLI asks GitHub for the runs before this one only when a step is over, and a lasting slowdown fails", { skip: process.platform === "win32" }, t => {
  const [command, limit, , slow] = MAIN_OVERRUNS[1];
  const dir = mkdtempSync(path.join(tmpdir(), "ci-checks-main-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin"), github = path.join(bin, "github");
  mkdirSync(github, { recursive: true });
  writeFileSync(path.join(bin, "gh"), GH);
  chmodSync(path.join(bin, "gh"), 0o755);
  writeFileSync(path.join(github, "calls.log"), "");
  writeFileSync(path.join(dir, "needs.json"), JSON.stringify(green));
  const save = (folder, results) => { mkdirSync(folder, { recursive: true }); for (const result of results) writeFileSync(path.join(folder, `verify-shard-${result.shard}.json`), JSON.stringify(result)); };
  const run = (id, event, results) => {
    writeFileSync(path.join(github, `repos_o_r_actions_runs_${id}_artifacts.json`), JSON.stringify({ artifacts: [{ name: "perf-results", expired: false }, { name: "verify-shard-2-a1", expired: !results }] }));
    if (results) save(path.join(github, String(id)), results);
    return { id, event };
  };
  const list = runs => writeFileSync(path.join(github, "repos_o_r_actions_workflows_ci.yml_runs.json"), JSON.stringify({ workflow_runs: runs }));
  const cli = (name, verify) => {
    save(path.join(dir, name), verify);
    return spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/ci-checks.mjs", import.meta.url)), "--needs", path.join(dir, "needs.json"), "--verify", path.join(dir, name)],
      { encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, EVENT: "push", BASE_REF: "", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "50", GITHUB_STEP_SUMMARY: "" } });
  };
  const calls = () => readFileSync(path.join(github, "calls.log"), "utf8");
  const slowRun = [shard(1), over(command, slow, limit), shard(3)];

  const quiet = cli("quiet", passing);
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.equal(calls(), "", "no step is over, so nothing is asked");

  const unreadable = cli("unreadable", slowRun);
  assert.equal(unreadable.status, 1);
  assert.match(unreadable.stdout, /::error::checks-shard \(2\): over its time limit .*could not be read.*rerun this job: gh api .*HTTP 503/);

  // Newest first, as GitHub lists them: a later run, a fork's pull request from its own `main`, four runs a newer push
  // replaced while they waited (one more than the runs looked at), then the run that measured the step, within its limit.
  const fork = run(49, "pull_request", slowRun), later = run(51, "push", slowRun), replaced = [48, 47, 46, 45].map(id => run(id, "push"));
  list([later, fork, ...replaced, run(44, "schedule", [measured(command, 58.556, limit)]), run(43, "push", slowRun)]);
  const once = cli("once", slowRun);
  assert.equal(once.status, 0, once.stdout + once.stderr);
  assert.match(once.stdout, /::warning::checks-shard \(2\): over its time limit .*not blocking/);
  assert.deepEqual(calls().match(/run download \d+/g), ["run download 44"], "stops at the run that measured the step");

  list([later, fork, ...replaced, run(44, "schedule", slowRun)]);
  const twice = cli("twice", slowRun);
  assert.equal(twice.status, 1);
  assert.match(twice.stdout, /::error::checks-shard \(2\): over its time limit twice in a row .*100\.8 s in main run 44 before it/);
});
