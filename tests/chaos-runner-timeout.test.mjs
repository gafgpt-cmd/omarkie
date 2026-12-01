import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const runner = fileURLToPath(new URL("./chaos/run.mjs", import.meta.url));
const regressions = ["--group", "regressions", "--json", "result.json"];

// Runs the real chaos runner over throwaway rows: only the rows and the scratch cleanup are stand-ins.
function chaos(t, rows, args = regressions) {
  const root = mkdtempSync(path.join(tmpdir(), "chaos-runner-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "tests", "chaos", "rows"), { recursive: true });
  copyFileSync(runner, path.join(root, "tests", "chaos", "run.mjs"));
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(path.join(root, "tests", "chaos", "lib.mjs"), "export async function cleanup() {}\n");
  const group = args[args.indexOf("--group") + 1];
  const json = path.join(root, args[args.indexOf("--json") + 1]);
  writeFileSync(path.join(root, "tests", "chaos", "rows", `${group}.mjs`), `export const rows = ${rows};\n`);
  // The spawn deadline only ends a runner that would otherwise never exit; a healthy one is done in about a second.
  const run = spawnSync(process.execPath, ["tests/chaos/run.mjs", ...args],
    { cwd: root, encoding: "utf8", timeout: 5_000 });
  if (run.stderr) process.stderr.write(run.stderr);
  let summary = null;
  try { summary = JSON.parse(readFileSync(json, "utf8")); } catch { /* no summary written: asserted below */ }
  return { run, summary };
}

test("a row that never settles and holds nothing open fails the run instead of ending it silently", t => {
  const { run, summary } = chaos(t, `[
    { id: 1, name: "never settles", run() { return new Promise(() => {}); } },
    { id: 2, name: "still runs", async run() { return { ok: true }; } },
  ]`, [...regressions, "--timeout", "1"]);
  assert.equal(run.status, 1, `stdout: ${run.stdout}\nstderr: ${run.stderr}`);
  assert.match(run.stdout, /FAIL\s+1 never settles/);
  assert.match(run.stdout, /PASS\s+2 still runs/);
  assert.deepEqual(summary?.results.map(entry => entry.status), ["fail", "pass"]);
});

test("a row that outlives its budget with work still running does not keep the runner alive", t => {
  const { run, summary } = chaos(t, `[
    { id: 1, name: "stuck with a live timer", run() { setInterval(() => {}, 1_000); return new Promise(() => {}); } },
    { id: 2, name: "still runs", async run() { return { ok: true }; } },
  ]`, [...regressions, "--timeout", "1"]);
  assert.equal(run.error, undefined, "the runner exits by itself after the summary");
  assert.equal(run.status, 1);
  assert.match(run.stdout, /regressions: 1 pass, 1 fail, 0 skip of 2 rows/);
  assert.deepEqual(summary?.results.map(entry => entry.status), ["fail", "pass"]);
});

test("rows that finish in time keep the plain exit codes", t => {
  const passing = chaos(t, `[{ id: 1, name: "fine", async run() { return { ok: true }; } }]`);
  assert.equal(passing.run.status, 0, passing.run.stderr);
  assert.equal(passing.summary.passed, 1);
  const failing = chaos(t, `[{ id: 1, name: "broken", async run() { throw new Error("row failed"); } }]`);
  assert.equal(failing.run.status, 1);
  assert.equal(failing.summary.failed, 1);
});

test("Cross-2: the CI FUSE lane fails if every row skips", t => {
  const workflow = parse(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
  const command = workflow.jobs.chaos.steps.map(step => step.run).find(run => /^node tests\/chaos\/run\.mjs --group fuse\b/.test(run));
  assert.ok(command, "CI runs the FUSE group");
  const flags = command.split(/\s+/).slice(2);
  const { run, summary } = chaos(t, `[{ id: 1, name: "FUSE missing", async run() { throw Object.assign(new Error("FUSE missing"), { skip: true }); } }]`, flags);
  assert.equal(summary?.skipped, 1, run.stdout);
  assert.equal(run.status, 1, run.stdout);
});
