import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("./chaos/run.mjs", import.meta.url));

// Runs the real chaos runner over throwaway rows: only the rows and the scratch cleanup are stand-ins.
function chaos(t, rows, args = []) {
  const root = mkdtempSync(path.join(tmpdir(), "chaos-runner-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "chaos", "rows"), { recursive: true });
  copyFileSync(runner, path.join(root, "chaos", "run.mjs"));
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(path.join(root, "chaos", "lib.mjs"), "export async function cleanup() {}\n");
  writeFileSync(path.join(root, "chaos", "rows", "regressions.mjs"), `export const rows = ${rows};\n`);
  const json = path.join(root, "result.json");
  // The spawn deadline only ends a runner that would otherwise never exit; a healthy one is done in about a second.
  const run = spawnSync(process.execPath, [path.join(root, "chaos", "run.mjs"), "--group", "regressions", "--json", json, ...args],
    { cwd: root, encoding: "utf8", timeout: 5_000 });
  if (run.stderr) process.stderr.write(run.stderr);
  let summary = null;
  try { summary = JSON.parse(readFileSync(json, "utf8")); } catch {}
  return { run, summary };
}

test("a row that never settles and holds nothing open fails the run instead of ending it silently", t => {
  const { run, summary } = chaos(t, `[
    { id: 1, name: "never settles", run() { return new Promise(() => {}); } },
    { id: 2, name: "still runs", async run() { return { ok: true }; } },
  ]`, ["--timeout", "1"]);
  assert.equal(run.status, 1, `stdout: ${run.stdout}\nstderr: ${run.stderr}`);
  assert.match(run.stdout, /FAIL\s+1 never settles/);
  assert.match(run.stdout, /PASS\s+2 still runs/);
  assert.deepEqual(summary?.results.map(entry => entry.status), ["fail", "pass"]);
});

test("a row that outlives its budget with work still running does not keep the runner alive", t => {
  const { run, summary } = chaos(t, `[
    { id: 1, name: "stuck with a live timer", run() { setInterval(() => {}, 1_000); return new Promise(() => {}); } },
    { id: 2, name: "still runs", async run() { return { ok: true }; } },
  ]`, ["--timeout", "1"]);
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
