import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    "::warning::checks-shard (2): over its time limit (node tests/fold-view-desktop.mjs took 61.2 s, limit 52.5 s) - every test passed, not blocking; main fails on it until scripts/verify-durations records the new time",
    "checks: pass (1 non-blocking)",
  ]);
  const failing = verdict({ needs: { ...green, "checks-shard": { result: "failure" } }, jobs: [job("checks-shard (2)", "failure")], verify: [shard(1), shard(2, [broken], { overruns: [overrun] }), shard(3)], ...main });
  assert.equal(failing.ok, false, "a failing test beside the overrun still blocks");
  assert.deepEqual(failing.lines.map(line => [line.state, line.blocking]), [["failure", true], ["over its time limit", false]]);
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
