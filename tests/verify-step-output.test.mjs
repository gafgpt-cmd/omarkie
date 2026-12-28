import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as verifySteps from "../scripts/verify-steps.mjs";

const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));

// Runs the real verify runner over a throwaway project whose only step is the given script.
// verify's clock adds whatever virtual milliseconds a step wrote to clock.ms, so perf cases need no real sleep.
const clock = `import { existsSync, readFileSync } from "node:fs";
const real = performance.now.bind(performance);
performance.now = () => real() + (existsSync("clock.ms") ? Number(readFileSync("clock.ms", "utf8")) : 0);
`;
function verifyStep(t, source, seconds, extraEnv = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "verify-step-output-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts", "verify-durations"), { recursive: true });
  // Older runners predate verify-lock.mjs; copy the modules this checkout has.
  for (const name of ["verify.mjs", "verify-steps.mjs", "verify-lock.mjs"]) if (existsSync(path.join(scripts, name))) copyFileSync(path.join(scripts, name), path.join(root, "scripts", name));
  // The host lock loads koffi; its own lock file keeps this run off the real host lock, which the outer verify run holds.
  symlinkSync(path.join(scripts, "..", "node_modules"), path.join(root, "node_modules"), "junction");
  writeFileSync(path.join(root, "step.mjs"), source);
  writeFileSync(path.join(root, "clock.mjs"), clock);
  const command = `"${process.execPath}" step.mjs`;
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", scripts: { "verify:steps": command } }), "utf8");
  if (seconds !== undefined) writeFileSync(path.join(root, "scripts", "verify-durations", "step.json"), JSON.stringify({ command, seconds }), "utf8");
  const result = path.join(root, "result.json");
  const env = { ...process.env, CI: "", GITHUB_ACTIONS: "", GITHUB_EVENT_NAME: "", OMARKIE_VERIFY_PERF: "", OMARKIE_ELECTRON_LOCK: path.join(root, "electron.lock"), ...extraEnv };
  const run = spawnSync(process.execPath, ["--import", "./clock.mjs", path.join(root, "scripts", "verify.mjs"), "--json", result], { cwd: root, encoding: "utf8", env });
  return { run, root, result: JSON.parse(readFileSync(result, "utf8")) };
}

const later = "ms => new Promise(resolve => setTimeout(resolve, ms))";
const advance = `ms => { const { existsSync, readFileSync, writeFileSync } = process.getBuiltinModule("node:fs"); writeFileSync("clock.ms", String((existsSync("clock.ms") ? Number(readFileSync("clock.ms", "utf8")) : 0) + ms)); }`;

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

test("a local gate with OMARKIE_VERIFY_PERF=report reports a perf overrun without failing", t => {
  const { run, result } = verifyStep(t, `(${advance})(2300); process.stdout.write('completed');`, 0.000001, { OMARKIE_VERIFY_PERF: "report" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
  assert.equal(result.overruns[0].kind, "performance");
  assert.match(run.stderr, /verify PERF reported/);
});

// The user's request: one slow machine no longer turns main or the nightly run red. The shard measures twice and reports;
// `checks` blocks when the step was over its limit in the main run before too (tests/ci-checks.test.mjs).
test("a main or nightly run gives a step over its time limit a second try, then reports it for checks to judge", t => {
  for (const GITHUB_EVENT_NAME of ["push", "schedule", "workflow_dispatch"]) {
    const { run, root, result } = verifyStep(t, `
      import { appendFileSync } from "node:fs";
      appendFileSync("runs.log", "x");
      (${advance})(2300);
    `, 0.000001, { CI: "true", GITHUB_EVENT_NAME, OMARKIE_VERIFY_PERF: "report" });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(result.failed, []);
    const [command] = Object.keys(result.seconds);
    assert.deepEqual(result.overruns.map(({ kind, budgetSeconds, elapsedSeconds }) => [kind, budgetSeconds, elapsedSeconds]), [["performance", 0.000001 + 2, result.seconds[command]]], GITHUB_EVENT_NAME);
    assert.equal(readFileSync(path.join(root, "runs.log"), "utf8"), "xx", `${GITHUB_EVENT_NAME}: measured twice`);
  }
});

test("CI fails on a step over its time limit when the workflow does not ask for a report", t => {
  const { run, result } = verifyStep(t, `(${advance})(2300);`, 0.000001, { CI: "true", GITHUB_EVENT_NAME: "push" });
  assert.equal(run.status, 1);
  assert.deepEqual(result.failed.map(({ kind }) => kind), ["performance"]);
  assert.deepEqual(result.overruns, []);
});

// The user's request: on a pull request a step over its recorded time only warns when every test in it passed.
const pullRequest = { CI: "true", GITHUB_EVENT_NAME: "pull_request", OMARKIE_VERIFY_PERF: "report" };

test("a pull request's CI run warns about a perf overrun with every test passed, and runs the step once", t => {
  const { run, root, result } = verifyStep(t, `
    import { appendFileSync } from "node:fs";
    appendFileSync("runs.log", "x");
    (${advance})(2300);
  `, 0.000001, pullRequest);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.overruns.map(({ kind, budgetSeconds }) => [kind, budgetSeconds]), [["performance", 0.000001 + 2]]);
  assert.match(run.stderr, /verify PERF reported, not failing: .*step\.mjs: PERF: 2\.\d{3} s exceeds 2\.000 s; every test in it passed/);
  assert.equal(readFileSync(path.join(root, "runs.log"), "utf8"), "x");
});

test("a CI run still fails on a failing test, over its time or not, on a pull request and on main", t => {
  for (const GITHUB_EVENT_NAME of ["pull_request", "push", "schedule"]) {
    const { run, result } = verifyStep(t, `
      (${advance})(2300);
      process.stderr.write("FAIL: real failure\\n");
      process.exitCode = 1;
    `, 0.000001, { ...pullRequest, GITHUB_EVENT_NAME });
    assert.equal(run.status, 1, GITHUB_EVENT_NAME);
    assert.deepEqual(result.failed.map(({ kind, notes }) => [kind, notes]), [[undefined, ["FAIL: real failure"]]]);
    assert.deepEqual(result.overruns, []);
  }
});

test("CI retries a PERF-only spike once and passes when the retry is within budget", t => {
  const { run, result } = verifyStep(t, `
    import { existsSync, writeFileSync } from "node:fs";
    const marker = "attempt.flag";
    if (!existsSync(marker)) {
      writeFileSync(marker, "1");
      (${advance})(2200);
    }
    process.stdout.write("completed");
  `, 0.000001, { CI: "true" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
  assert.match(run.stderr, /verify PERF retry/);
});

test("CI never retries functional failures even when CI is true", t => {
  const { run, root, result } = verifyStep(t, `
    import { appendFileSync } from "node:fs";
    appendFileSync("runs.log", "x");
    process.stderr.write("FAIL: real failure\\n");
    process.exitCode = 1;
  `, 0.000001, { CI: "true" });
  assert.equal(run.status, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(readFileSync(path.join(root, "runs.log"), "utf8"), "x", "the failing step ran exactly once");
  assert.doesNotMatch(run.stderr, /verify PERF retry/);
});

test("--needs reports every tool a shard's suites reach, on whichever shard they land", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const count = 18;
  const shards = Array.from({ length: count }, (_, i) => {
    const out = spawnSync(process.execPath, [path.join(scripts, "verify.mjs"), "--shard", `${i + 1}/${count}`, "--needs"], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return Object.fromEntries(out.stdout.trim().split("\n").map(line => line.split("=")));
  });
  const { stepDurations, verifyPlan, shardPlan } = verifySteps;
  const seconds = stepDurations(path.join(scripts, "verify-durations"));
  const plan = shardPlan(verifyPlan(JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")).scripts, seconds), count, seconds);
  const shardOf = suite => plan.findIndex(({ steps }) => steps.some(command =>
    (command.match(/\btests\/[^\s'"]+\.m?js\b/g) ?? []).some(token => path.matchesGlob(suite, token))));
  // Suites that reach a converter or browser at run time: Word export through the UI, convertExport, release converter checks, pdftotext or pdfimages on exported PDFs, Playwright Chromium, Playwright recordVideo (ffmpeg).
  const required = {
    "tests/reading-desktop.mjs": ["pandoc"],
    "tests/source-lines.test.mjs": ["pandoc"],
    "tests/menu-file-desktop.mjs": ["pandoc"],
    "tests/packaged-citations-desktop.mjs": ["pandoc"],
    "tests/document-workflows.test.mjs": ["pandoc"],
    "tests/document-workflows-desktop.mjs": ["pandoc", "poppler"],
    "tests/compatibility-desktop.mjs": ["pandoc", "libreoffice"],
    "tests/interchange.test.mjs": ["pandoc", "libreoffice"],
    "tests/smart-punctuation-desktop.mjs": ["poppler"],
    "tests/bibliography-desktop.mjs": ["poppler"],
    "tests/glass-export-desktop.mjs": ["pandoc", "poppler"],
    "tests/photo-width-desktop.mjs": ["poppler"],
    "tests/companion-browser.mjs": ["chromium"],
    "tests/companion-storage-browser.mjs": ["chromium"],
    "tests/companion-update-browser.mjs": ["chromium"],
    "tests/browser-startup.mjs": ["chromium"],
    "tests/fold-proof-core-desktop.mjs": ["ffmpeg"],
    "tests/fold-proof-core2-desktop.mjs": ["ffmpeg"],
    "tests/fold-proof-study-desktop.mjs": ["ffmpeg"],
    "tests/fold-proof-study2-desktop.mjs": ["ffmpeg"],
    "tests/glass-proof-desktop.mjs": ["ffmpeg"],
    "tests/glass-rules-desktop.mjs": ["ffmpeg"],
    "tests/glass-ui-regressions-desktop.mjs": ["ffmpeg"],
    "tests/glass-media-attach-desktop.mjs": ["media"],
    "tests/drive-sync.test.mjs": ["rclone"],
    "tests/drive-sync-desktop.mjs": ["rclone"],
  };
  for (const [suite, tools] of Object.entries(required)) {
    const index = shardOf(suite);
    assert.ok(index >= 0, `${suite} runs in some shard`);
    for (const tool of tools) assert.equal(shards[index][tool], "true", `shard ${index + 1} runs ${suite}, so it needs ${tool}`);
  }
  assert.ok(shards.some(needs => needs.libreoffice === "false" && needs.chromium === "false" && needs.pandoc === "false"), "a shard with no converter suite installs none");
});

// The user's request: a hang after PASS names every process still running and its type, however long the list,
// and the log, public on CI, leaves out the checkout folder.
test("a step that prints PASS and then never exits fails with every process and its type named instead of hanging verify", { skip: process.platform !== "linux" && "verify names and ends the step tree from /proc" }, t => {
  const started = Date.now();
  // The arguments Electron gives its helpers, as a CI hang listed them; the last two sat past the old 600-character cut.
  const helpers = [["--type=zygote", "--no-zygote-sandbox"], ["--type=gpu-process", "--ozone-platform=x11"], ["--type=utility", "--utility-sub-type=network.mojom.NetworkService"], ["--type=renderer", "--app-path=APP"]];
  const { run, root, result } = verifyStep(t, `
    const { spawn } = process.getBuiltinModule("node:child_process");
    for (const args of ${JSON.stringify(helpers)}) spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", ...args.map(arg => arg.replace("APP", process.cwd() + "/")), "--user-data-dir=" + "x".repeat(150)], { stdio: "ignore" });
    console.log("PASS: all good");
    setInterval(() => {}, 1000);
  `, undefined, { OMARKIE_VERIFY_EXIT_GRACE_SECONDS: "1" });
  assert.equal(run.status, 1);
  assert.ok(Date.now() - started < 30_000, "verify returns soon after the grace");
  assert.equal(result.failed[0].signal, "hung after PASS");
  const [summary, ...running] = result.failed[0].notes;
  assert.match(summary, /^PASS, then still running 1 s later: \d+ processes$/);
  for (const type of ["zygote", "gpu-process", "utility network.mojom.NetworkService", "renderer"])
    assert.ok(running.some(line => new RegExp(`^\\d+ ${type}: `).test(line)), `${type} in:\n${running.join("\n")}`);
  assert.ok(running.some(line => line.endsWith("step.mjs")), running.join("\n"));
  assert.ok(!running.join("\n").includes(root), "the checkout folder stays out of the log");
});

test("a step whose orphaned child still holds its output after PASS fails instead of hanging verify", { skip: process.platform !== "linux" && "verify names and ends the step tree from /proc" }, t => {
  const pidFile = path.join(tmpdir(), `verify-orphan-${process.pid}-${Date.now()}`);
  t.after(() => {
    if (!existsSync(pidFile)) return;
    try { process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL"); } catch { /* already gone */ }
    rmSync(pidFile, { force: true });
  });
  // Like a Chromium helper that outlives Electron: detached from the step, holding the step's stdout and stderr.
  const { run, result } = verifyStep(t, `
    const { spawn } = process.getBuiltinModule("node:child_process");
    const { writeFileSync } = process.getBuiltinModule("node:fs");
    const orphan = spawn("sleep", ["120"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
    writeFileSync(${JSON.stringify(pidFile)}, String(orphan.pid));
    orphan.unref();
    console.log("PASS: all good");
  `, undefined, { OMARKIE_VERIFY_EXIT_GRACE_SECONDS: "1" });
  assert.equal(run.status, 1);
  assert.equal(result.failed[0].signal, "hung after PASS");
  assert.ok(result.failed[0].notes.includes(`${readFileSync(pidFile, "utf8")} sleep: sleep 120`), result.failed[0].notes.join("\n"));
});

test("a step that prints PASS and exits passes untouched", t => {
  const { run, result } = verifyStep(t, `console.log("PASS: all good");`, undefined, { OMARKIE_VERIFY_EXIT_GRACE_SECONDS: "1" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.failed, []);
});
