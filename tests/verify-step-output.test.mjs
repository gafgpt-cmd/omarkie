import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));

// Runs the real verify runner over a throwaway project whose only step is the given script.
function verifyStep(t, source, seconds, extraEnv = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "verify-step-output-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts", "verify-durations"), { recursive: true });
  for (const name of ["verify.mjs", "verify-steps.mjs"]) copyFileSync(path.join(scripts, name), path.join(root, "scripts", name));
  writeFileSync(path.join(root, "step.mjs"), source);
  const command = `"${process.execPath}" step.mjs`;
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", scripts: { "verify:steps": command } }), "utf8");
  if (seconds !== undefined) writeFileSync(path.join(root, "scripts", "verify-durations", "step.json"), JSON.stringify({ command, seconds }), "utf8");
  const result = path.join(root, "result.json");
  const env = { ...process.env, GITHUB_ACTIONS: "", ...extraEnv };
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "verify.mjs"), "--json", result], { cwd: root, encoding: "utf8", env });
  return { run, result: JSON.parse(readFileSync(result, "utf8")) };
}

const later = "ms => new Promise(resolve => setTimeout(resolve, ms))";

test("a multibyte character that reaches the pipe in two pieces is relayed and noted intact", t => {
  // "开" is three bytes (E5 BC 80); the first one is written alone, the other two follow later.
  const { run, result } = verifyStep(t, `
    const later = ${later};
    const bytes = Buffer.from("FAIL: 开\\n");
    const cut = bytes.indexOf(0xe5) + 1;
    process.stdout.write(bytes.subarray(0, cut));
    await later(300);
    process.stdout.write(bytes.subarray(cut));
    process.exitCode = 1;
  `);
  assert.equal(run.status, 1);
  assert.ok(run.stdout.includes("FAIL: 开\n"), `the step's line is relayed byte for byte, saw ${JSON.stringify(run.stdout)}`);
  assert.ok(!run.stdout.includes("\uFFFD"), "no replacement character is invented");
  assert.deepEqual(result.failed[0].notes, ["FAIL: 开"]);
});

test("an error line on stderr is noted even while stdout holds an unfinished line", t => {
  const { run, result } = verifyStep(t, `
    const later = ${later};
    process.stdout.write("progress 50%");
    await later(300);
    process.stderr.write("Error: boom\\n");
    await later(300);
    process.stdout.write(" done\\n");
    process.exitCode = 1;
  `);
  assert.equal(run.status, 1);
  assert.deepEqual(result.failed[0].notes, ["Error: boom"]);
  assert.ok(run.stdout.includes("progress 50% done\n"));
});

test("a step whose last line has no newline still gets its first error noted", t => {
  const { run, result } = verifyStep(t, `
    process.stderr.write("FAIL: no trailing newline");
    process.exitCode = 1;
  `);
  assert.equal(run.status, 1);
  assert.deepEqual(result.failed[0].notes, ["FAIL: no trailing newline"]);
});

test("a successful step over its recorded duration plus rounding slack fails the performance budget", t => {
  const { run, result } = verifyStep(t, `await (${later})(2300); process.stdout.write('completed');`, 0.000001);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /completed/);
  assert.equal(result.failed[0].kind, "performance");
  assert.equal(result.failed[0].code, 0);
  assert.equal(result.failed[0].budgetSeconds, 0.000001 + 2);
  assert.ok(result.failed[0].elapsedSeconds > result.failed[0].budgetSeconds);
  assert.equal(result.seconds[result.failed[0].command], result.failed[0].elapsedSeconds);
  assert.match(run.stderr, /VERIFY FAIL/);
});

test("a step recorded as a whole second passes when it runs at its real sub-second-longer speed", t => {
  const { run, result } = verifyStep(t, `await (${later})(1400); process.stdout.write('completed');`, 1);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
});

test("a one-second step keeps two seconds of absolute slack against runner noise", t => {
  const { run, result } = verifyStep(t, `await (${later})(2500); process.stdout.write('completed');`, 1);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
});

test("CI retries a PERF-only spike once and passes when the retry is within budget", t => {
  const { run, result } = verifyStep(t, `
    import { existsSync, writeFileSync } from "node:fs";
    const marker = "attempt.flag";
    if (!existsSync(marker)) {
      writeFileSync(marker, "1");
      await (${later})(2200);
    }
    process.stdout.write("completed");
  `, 0.000001, { GITHUB_ACTIONS: "true" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
  assert.match(run.stderr, /verify PERF retry/);
});

test("CI never retries functional failures even when GITHUB_ACTIONS is true", t => {
  const { run, result } = verifyStep(t, `
    import { appendFileSync } from "node:fs";
    appendFileSync("runs.log", "x");
    process.stderr.write("FAIL: real failure\\n");
    process.exitCode = 1;
  `, 0.000001, { GITHUB_ACTIONS: "true" });
  assert.equal(run.status, 1);
  assert.equal(result.failed.length, 1);
  assert.doesNotMatch(run.stderr, /verify PERF retry/);
});

test("--needs inspects shard test sources to report only required system dependencies", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const check = shard => {
    const out = spawnSync(process.execPath, [path.join(scripts, "verify.mjs"), "--shard", shard, "--needs"], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return Object.fromEntries(out.stdout.trim().split("\n").map(line => line.split("=")));
  };
  const all = Array.from({ length: 18 }, (_, i) => check(`${i + 1}/18`));
  assert.equal(all.filter(n => n.chromium === "true").length, 2, "only 2 shards run Playwright Chromium");
  assert.equal(all.filter(n => n.libreoffice === "true").length, 2, "only 2 shards run LibreOffice");
  assert.ok(all.filter(n => n.pandoc === "true").length <= 6, "only converter shards install Pandoc");
  assert.ok(all.filter(n => n.poppler === "true").length <= 3, "only PDF text shards install poppler");
});
