#!/usr/bin/env node
// The `checks` verdict (ci.yml): one line per real failing job, then exit 1 if any of them blocks.
// node scripts/ci-checks.mjs --needs FILE [--jobs FILE] [--verify DIR] [--quarantine FILE]
//   --needs: toJSON(needs) of the checks job; --jobs: the run's jobs (GET /actions/runs/{id}/jobs?filter=latest),
//   optional: without it each failing need prints as one line; --verify: downloaded verify-shard-* artifacts.
// Env: EVENT (github.event_name), BASE_REF (github.base_ref), GITHUB_STEP_SUMMARY (optional); GH_TOKEN, GITHUB_REPOSITORY
//   and GITHUB_RUN_ID to read earlier main runs.
// Visual diffs (bench-visual, shards whose only failures are screenshot drifts) block PRs into main
// and main runs; on a PR into any other base they print as warnings and leave their artifacts.
// A step over its time limit with every test passed warns on pull requests. On main, nightly and by hand one overrun warns
// too, since a slow machine causes it; it blocks when the last main run that measured the step was over the limit as well,
// so a lasting slowdown is caught in the second run. Those runs' shard results are read with `gh`, only when a step is over.
// A step in tests/flake-quarantine.json (scripts/flake-quarantine.mjs) prints as a warning naming its owner; an expired
// or malformed entry blocks. A job that failed in its setup (checkout, setup-node, artifacts) is named as infrastructure.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { activeQuarantine, loadQuarantine, quarantineProblems, QUARANTINE_FILE } from "./flake-quarantine.mjs";
import { stepDurations, summarizeShards, verifyPlan } from "./verify-steps.mjs";

// Need -> results that pass. Every need of the checks job must be listed.
export const POLICY = {
  "checks-shard": ["success"],
  "bench-static": ["success"],
  "detect-visual": ["success"],
  "bench-visual": ["success", "skipped"],
};
const BAD = new Set(["failure", "cancelled", "timed_out", "startup_failure", "action_required"]);

// A failed step of this kind ran before any test: the job did not fail on the change.
const INFRA_STEP = /^(Set up job|Run actions\/(checkout|setup-node|download-artifact)\b)/;
export const infraStep = job => (job.steps ?? []).find(step => BAD.has(step.conclusion) && INFRA_STEP.test(step.name))?.name;

export const softVisualFor = ({ event, baseRef }) => event === "pull_request" && Boolean(baseRef) && baseRef !== "main";

// A step's time in one run's shard results, newest attempt first; undefined when that run did not measure it: its shard left
// no result, or the step failed on its tests and may have stopped early.
function measuredTime(results, command) {
  const [newest] = results.filter(result => Number.isFinite(result.seconds[command]) && !result.failed.some(entry => entry.command === command && entry.kind !== "performance"))
    .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1));
  return newest && { seconds: newest.seconds[command], limit: newest.performance?.budgets?.[command] };
}

// The earlier run that shows an overrun is lasting, or undefined. It must be over the limit of its own time and over today's:
// recording a new time, higher or lower, starts the count again.
function lastingSince({ command, budgetSeconds }, earlier) {
  for (const { id, results } of earlier) {
    const time = measuredTime(results, command);
    if (time) return time.seconds > time.limit && time.seconds > budgetSeconds ? { id, seconds: time.seconds } : undefined;
  }
  return undefined;
}

// `earlier`: the main runs before this one, newest first, as [{ id, results }], or { unreadable: reason }.
function overrunLine(index, overrun, { event, earlier, quarantined }) {
  const line = { job: `checks-shard (${index})`, state: "over its time limit", blocking: false };
  const note = `${overrun.command} took ${overrun.elapsedSeconds.toFixed(1)} s, limit ${overrun.budgetSeconds.toFixed(1)} s`;
  if (quarantined) return { ...line, note };
  const record = "record the new time in scripts/verify-durations";
  if (event === "pull_request") return { ...line, note, why: `every test passed, not blocking; if it stays this slow, ${record}: main fails on the second overrun in a row` };
  if (earlier.unreadable) return { ...line, blocking: true, note: `${note}; the main runs before could not be read, so a lasting slowdown is not ruled out, rerun this job: ${earlier.unreadable}` };
  const before = lastingSince(overrun, earlier);
  if (before) return { ...line, state: "over its time limit twice in a row", blocking: true, note: `${note}, and ${before.seconds.toFixed(1)} s in main run ${before.id} before it: make it faster or ${record}` };
  return { ...line, note, why: "every test passed and the main run before was not over it too, not blocking; a second overrun in a row fails" };
}

// `needs`: { job: { result } }; `jobs`: [{ name, conclusion }] or undefined; `verify`: verify --json results.
// `quarantine`: loadQuarantine() result; `known`: the verify plan's commands, to catch entries for removed steps.
export function verdict({ needs, jobs, verify = [], event, baseRef, quarantine = { maxAgeDays: 14, entries: [] }, known, now = Date.now(), earlier = [] }) {
  const softVisual = softVisualFor({ event, baseRef });
  const owners = activeQuarantine(quarantine, { now, known });
  const summary = summarizeShards(verify, { softVisual, quarantine: new Set(owners.keys()) });
  const lines = [];
  for (const { entry, reason } of quarantineProblems(quarantine, { now, known }))
    lines.push({ job: `quarantine ${entry.command ?? "(entry)"}`, state: "invalid", blocking: true, note: reason });
  const unknown = Object.keys(needs).filter(need => !Object.hasOwn(POLICY, need));
  for (const need of unknown) lines.push({ job: need, state: needs[need].result, blocking: true, note: "need missing from scripts/ci-checks.mjs POLICY" });
  const soft = (need, name) => {
    if (!softVisual) return heldShard(need, name);
    if (need === "bench-visual") return true;
    return heldShard(need, name);
  };
  // A shard whose every failure is a quarantined step (or soft visual drift) stops blocking.
  const heldShard = (need, name) => {
    if (need !== "checks-shard") return false;
    const index = Number(/\((\d+)\)$/.exec(name)?.[1]);
    const state = summary.shards.find(shard => shard.index === index)?.state;
    return state === "quarantined" || (softVisual && state === "visual");
  };
  for (const [need, allowed] of Object.entries(POLICY)) {
    const result = needs[need]?.result ?? "missing";
    const failing = (jobs ?? []).filter(job => (job.name === need || job.name.startsWith(`${need} (`)) && BAD.has(job.conclusion));
    for (const job of failing) {
      const shard = summary.shards.find(entry => entry.index === Number(/\((\d+)\)$/.exec(job.name)?.[1]));
      const infra = infraStep(job);
      const note = infra ? `infrastructure: "${infra}" failed before any test ran, rerun failed jobs`
        : need === "checks-shard" && shard?.failed ? shard.failed.map(entry => `${entry.command}${owners.has(entry.command) ? ` [quarantined, owner ${owners.get(entry.command).owner}, ${owners.get(entry.command).issue}]` : ""}`).join(", ") : undefined;
      lines.push({ job: job.name, state: job.conclusion, blocking: !soft(need, job.name), note });
    }
    const emptyShardMatrix = need === "checks-shard" && result === "skipped" && needs["detect-visual"]?.result === "success"
      && summary.ok && summary.shards.every(shard => shard.state === "pass" && shard.steps === 0);
    if (!allowed.includes(result) && !failing.length && !emptyShardMatrix) {
      const visualNeed = need === "bench-visual" || (need === "checks-shard" && summary.shards.some(shard => shard.state !== "pass") && summary.shards.every(shard => shard.state === "pass" || shard.state === "visual"));
      lines.push({ job: need, state: result, blocking: !(softVisual && visualNeed) });
    }
  }
  // A shard job can pass without leaving a result (artifact upload lost): the verify summary still decides.
  for (const shard of summary.shards.filter(entry => entry.state === "missing" || entry.state === "duplicate")) {
    if (!lines.some(line => line.job === `checks-shard (${shard.index})`))
      lines.push({ job: `checks-shard (${shard.index})`, state: shard.state === "missing" ? "no verify result" : `${shard.copies} verify results`, blocking: true });
  }
  for (const { index, overruns = [] } of summary.shards) for (const overrun of overruns)
    lines.push(overrunLine(index, overrun, { event, earlier, quarantined: owners.has(overrun.command) }));
  if (!summary.count && needs["checks-shard"]?.result === "success")
    lines.push({ job: "checks-shard", state: "no verify results", blocking: true });
  return { lines, softVisual, summary, ok: !lines.some(line => line.blocking) };
}

export function render({ lines, softVisual, ok }) {
  const out = [];
  for (const line of lines) {
    const text = `${line.job}: ${line.state}${line.note ? ` (${line.note})` : ""}${line.blocking ? "" : ` - ${line.why ?? "visual diff or quarantined step, not blocking"}`}`;
    out.push(`${line.blocking ? "::error::" : "::warning::"}${text}`);
  }
  out.push(ok ? `checks: pass${lines.length ? ` (${lines.length} non-blocking)` : ""}${softVisual ? ", visual diffs report-only" : ""}` : `checks: fail, ${lines.filter(line => line.blocking).length} blocking job(s)`);
  return out;
}

function stepSummary({ lines, softVisual, ok }) {
  const rows = lines.map(line => `| ${line.job} | ${line.state} | ${line.blocking ? "blocking" : "report-only"} | ${line.note ?? ""} |`);
  return [`### checks: ${ok ? "pass" : "fail"}`, "",
    softVisual ? "Visual diffs are report-only on this base (not main). Diff images: `bench-visual-*` and `fold-drift-shard-*` artifacts." : "Visual diffs block on this run.", "",
    ...(rows.length ? ["| job | result | verdict | steps |", "| --- | --- | --- | --- |", ...rows, ""] : []),
  ].join("\n") + "\n";
}

const knownSteps = () => {
  const scripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;
  return verifyPlan(scripts, stepDurations(fileURLToPath(new URL("./verify-durations", import.meta.url))));
};
const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const verifyResults = dir => dir && existsSync(dir)
  ? readdirSync(dir, { recursive: true }).map(String).filter(file => file.endsWith(".json")).map(file => readJson(path.join(dir, file)))
  : [];

// How far back to look for a run that measured the step: a run whose shard crashed has no time for it.
const EARLIER_RUNS = 3;
// The finished main runs before this one, newest first, back to the one that measured every step in `commands`.
function earlierMainRuns(commands, { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId }) {
  const gh = (...args) => {
    // One page of runs is over the 1 MiB a child may print by default.
    const result = spawnSync("gh", args, { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 2 ** 20 });
    if (result.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${(result.error?.message ?? result.stderr).trim()}`);
    return result.stdout;
  };
  const dir = mkdtempSync(path.join(tmpdir(), "earlier-main-runs-"));
  try {
    // A fork can name its branch `main`: its pull request runs are not main's.
    const ids = JSON.parse(gh("api", `repos/${repository}/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=50`)).workflow_runs
      .filter(run => run.event !== "pull_request" && run.id < Number(runId)).map(run => run.id);
    const earlier = [];
    for (const id of ids) {
      if (earlier.length === EARLIER_RUNS || commands.every(command => earlier.some(({ results }) => measuredTime(results, command)))) break;
      const { artifacts } = JSON.parse(gh("api", `repos/${repository}/actions/runs/${id}/artifacts?per_page=100`));
      // A waiting run that a newer push replaced never ran, and old results expire. Neither counts as a run looked at: a busy
      // day leaves several in a row.
      if (!artifacts.some(({ name, expired }) => !expired && name.startsWith("verify-shard-"))) continue;
      gh("run", "download", String(id), "--repo", repository, "--pattern", "verify-shard-*", "--dir", path.join(dir, String(id)));
      earlier.push({ id, results: verifyResults(path.join(dir, String(id))) });
    }
    return earlier;
  } catch (error) {
    return { unreadable: error.message };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({ options: { needs: { type: "string" }, jobs: { type: "string" }, verify: { type: "string" }, quarantine: { type: "string" } } });
  if (!values.needs) throw new Error("--needs FILE is required");
  let jobs;
  if (values.jobs && existsSync(values.jobs)) {
    try { jobs = readJson(values.jobs).jobs; } catch { jobs = undefined; }
  }
  if (!jobs) console.log("::notice::job list unavailable: reporting failing needs, not their matrix jobs");
  const verify = verifyResults(values.verify), event = process.env.EVENT;
  const over = verify.flatMap(result => (result.overruns ?? []).map(overrun => overrun.command));
  const earlier = event !== "pull_request" && over.length ? earlierMainRuns(over, process.env) : [];
  const result = verdict({ needs: readJson(values.needs), jobs, verify, earlier, event, baseRef: process.env.BASE_REF, quarantine: loadQuarantine(values.quarantine ?? QUARANTINE_FILE), known: knownSteps() });
  for (const line of render(result)) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, stepSummary(result), "utf8");
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
