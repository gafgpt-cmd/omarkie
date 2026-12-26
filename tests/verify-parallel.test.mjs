import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));

// Each step records its shard environment, then waits for the other step to start: run one after the other,
// the first step times out and fails, so a pass proves both shards were running at the same time.
const step = (self, other) => `
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
const display = process.env.OMARKIE_TEST_DISPLAY ?? "";
writeFileSync("${self}.start", JSON.stringify({ tmp: process.env.TMPDIR, shard: process.env.OMARKIE_VERIFY_SHARD, display,
  xauthority: process.env.XAUTHORITY ?? "", socket: existsSync("/tmp/.X11-unix/X" + display.replace(/^:/, "")) }));
const deadline = Date.now() + 30_000;
while (!existsSync("${other}.start")) {
  if (Date.now() > deadline) { console.error("FAIL: ${self} never saw ${other} start; shards ran one after another"); process.exit(1); }
  await new Promise(resolve => setTimeout(resolve, 50));
}
writeFileSync("${self}.done", "");
if (existsSync("fail-${self}")) { console.error("FAIL: ${self} broke"); process.exit(1); }
if (existsSync("kill-display-${self}")) {
  const server = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" }).split("\\n")
    .find(line => line.includes("Xvfb") && line.includes(process.env.XAUTHORITY));
  process.kill(Number(server.trim().split(/\\s+/)[0]));
  while (existsSync("/tmp/.X11-unix/X" + display.replace(/^:/, ""))) await new Promise(resolve => setTimeout(resolve, 50));
}
`;

// Timing-budget suites (they import tests/frame-cadence.mjs or tests/perf-budgets.json, assert a budget or an elapsed bound, report a measured time in ms, or call a budget() helper) record whether both shards had already finished.
const timedStep = (self, budgets) => `
import { existsSync, writeFileSync } from "node:fs";
${budgets}
writeFileSync("${self}.start", JSON.stringify({ budget, shard: process.env.OMARKIE_VERIFY_SHARD, after: existsSync("a.done") && existsSync("b.done") }));
`;

// Two independent steps: a runs past its 2 s wall budget (seconds 0.001 → max(0.626, 2.001)), b is quick.
const overrunStep = (self, sleep) => `
import { writeFileSync } from "node:fs";
await new Promise(resolve => setTimeout(resolve, ${sleep}));
writeFileSync("${self}.start", JSON.stringify({ shard: process.env.OMARKIE_VERIFY_SHARD }));
`;

const tempStep = self => `
import { writeFileSync } from "node:fs";
writeFileSync("${self}.start", JSON.stringify({ tmp: process.env.TMPDIR }));
`;

function verifyParallel(t, { args = ["--parallel", "2"], env = {}, fail, killDisplay, frames = false, overrun = false, linked = false } = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "verify-parallel-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The run keeps its log dir under TMPDIR: point it inside root so cleanup takes it too.
  const tmp = path.join(root, "tmp");
  mkdirSync(tmp);
  const link = path.join(root, "link");
  if (linked) symlinkSync(tmp, link, "junction");
  const given = linked ? link : tmp;
  mkdirSync(path.join(root, "scripts", "verify-durations"), { recursive: true });
  for (const name of ["verify.mjs", "verify-steps.mjs", "verify-lock.mjs"]) copyFileSync(path.join(scripts, name), path.join(root, "scripts", name));
  // The host lock loads koffi; its own lock file keeps this run off the real host lock, which the outer verify run holds.
  symlinkSync(path.join(scripts, "..", "node_modules"), path.join(root, "node_modules"), "junction");
  const commands = ["a", "b"].map(name => `"${process.execPath}" ${name}.mjs`);
  writeFileSync(path.join(root, "a.mjs"), step("a", "b"));
  writeFileSync(path.join(root, "b.mjs"), step("b", "a"));
  if (overrun) {
    writeFileSync(path.join(root, "a.mjs"), overrunStep("a", 2500));
    writeFileSync(path.join(root, "b.mjs"), overrunStep("b", 0));
  }
  if (linked) for (const name of ["a", "b"]) writeFileSync(path.join(root, `${name}.mjs`), tempStep(name));
  if (fail) writeFileSync(path.join(root, `fail-${fail}`), "");
  if (killDisplay) writeFileSync(path.join(root, `kill-display-${killDisplay}`), "");
  if (frames) {
    mkdirSync(path.join(root, "tests"));
    writeFileSync(path.join(root, "tests", "frame-cadence.mjs"), "export const budget = 1;\n");
    writeFileSync(path.join(root, "tests", "perf-budgets.json"), JSON.stringify({ launch: 2 }));
    writeFileSync(path.join(root, "tests", "c.mjs"), timedStep("c", `import { budget } from "./frame-cadence.mjs";`));
    writeFileSync(path.join(root, "tests", "d.mjs"), timedStep("d", `import budgets from "./perf-budgets.json" with { type: "json" };\nconst budget = budgets.launch;`));
    writeFileSync(path.join(root, "tests", "e.mjs"), timedStep("e", `import assert from "node:assert/strict";\nconst budget = 3;\nassert.ok(performance.now() > 0, "over the budget");`));
    writeFileSync(path.join(root, "tests", "timing.mjs"), `import assert from "node:assert/strict";\nexport function budget(limit, run) { const before = performance.now(); run(); assert.ok(performance.now() - before <= limit, "slow"); }\n`);
    writeFileSync(path.join(root, "tests", "f.mjs"), timedStep("f", `import { budget as within } from "./timing.mjs";\nconst budget = 5000;\nwithin(budget, () => {});`));
    writeFileSync(path.join(root, "tests", "g.mjs"), timedStep("g", `import assert from "node:assert/strict";\nconst budget = 6000;\nconst start = performance.now();\nconst elapsed = performance.now() - start;\nassert.ok(elapsed < 6000, "took too long");`));
    // The line tests/markdown-guard-desktop.mjs bounds a keystroke with: no budget named, only the measured time.
    writeFileSync(path.join(root, "tests", "h.mjs"), timedStep("h", `import assert from "node:assert/strict";\nconst budget = 2000, latencyMs = 2000, typed = 650;\nassert.ok(typed < latencyMs, \`nested strong emph: keystroke took \${typed} ms\`);`));
    commands.unshift(...["c", "d", "e", "f", "g", "h"].map(name => `"${process.execPath}" tests/${name}.mjs`));
  }
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", scripts: { "verify:steps": commands.join(" && ") } }), "utf8");
  for (const [index, command] of commands.entries())
    writeFileSync(path.join(root, "scripts", "verify-durations", `${index}.json`), JSON.stringify({ command, seconds: overrun ? 0.001 : 10 }), "utf8");
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "verify.mjs"), "--json", path.join(root, "result.json"), ...args], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, CI: "", GITHUB_ACTIONS: "", OMARKIE_VERIFY_PERF: "", OMARKIE_VERIFY_PARALLEL: "", OMARKIE_TEST_DISPLAY: "", OMARKIE_ELECTRON_LOCK: path.join(root, "electron.lock"), OMARKIE_VERIFY_SLOTS: "2", TMPDIR: given, TEMP: given, TMP: given, ...env },
  });
  const started = name => existsSync(path.join(root, `${name}.start`)) ? JSON.parse(readFileSync(path.join(root, `${name}.start`), "utf8")) : undefined;
  const result = existsSync(path.join(root, "result.json")) ? JSON.parse(readFileSync(path.join(root, "result.json"), "utf8")) : undefined;
  return { run, tmp, a: started("a"), b: started("b"), c: started("c"), d: started("d"), e: started("e"), f: started("f"), g: started("g"), h: started("h"), result, commands };
}

test("timing-budget suites run alone after the parallel shards finish", t => {
  const { run, a, b, c, d, e, f, g, h } = verifyParallel(t, { frames: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /verify: 2 shards in parallel, then 6 timing-budget steps alone/);
  assert.deepEqual([a.shard, b.shard], ["1/2", "2/2"]);
  assert.deepEqual(c, { budget: 1, shard: "solo", after: true });
  assert.deepEqual(d, { budget: 2, shard: "solo", after: true });
  assert.deepEqual(e, { budget: 3, shard: "solo", after: true });
  assert.deepEqual(f, { budget: 5000, shard: "solo", after: true });
  assert.deepEqual(g, { budget: 6000, shard: "solo", after: true });
  assert.deepEqual(h, { budget: 2000, shard: "solo", after: true });
});

test("two shards run at the same time, each in its own temp dir, and the run passes once", t => {
  const { run, tmp, a, b, result } = verifyParallel(t);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /verify: 2 shards in parallel/);
  assert.ok(run.stdout.includes(`logs in ${tmp}${path.sep}omarkie-verify-`), "the run's logs stay under its TMPDIR");
  assert.match(run.stdout, /VERIFY PASS: 2\/2 steps/);
  assert.deepEqual([a.shard, b.shard], ["1/2", "2/2"]);
  assert.notEqual(a.tmp, b.tmp, "each shard gets its own TMPDIR, so its own Electron profiles and singleton lock");
  assert.deepEqual(result.failed, []);
});

test("a temp folder reached through a symbolic link is handed to every step by its real path", t => {
  for (const args of [["--parallel", "2"], ["--parallel", "1"], ["--shard", "1/1"]]) {
    const { run, tmp, a, b } = verifyParallel(t, { args, linked: true });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    for (const step of [a, b]) {
      assert.ok(step.tmp === tmp || step.tmp.startsWith(tmp + path.sep), `${args.join(" ")}: ${step.tmp} is not under ${tmp}`);
    }
  }
});

test("a failure in one shard fails the whole run and names that shard", t => {
  const { run, a, b, result, commands } = verifyParallel(t, { fail: "b" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.ok(a && b, "both shards started");
  assert.match(run.stderr, /VERIFY FAIL: 1 of 2 steps failed/);
  assert.ok(run.stderr.includes(`- [shard 2/2] ${commands[1]} (exit 1)`), run.stderr);
  assert.ok(run.stderr.includes("FAIL: b broke"), "the failing step's first error is reported");
  assert.deepEqual(result.failed.map(entry => [entry.shard, entry.command]), [["2/2", commands[1]]]);
});

test("a parallel shard step over its wall budget passes, the same overrun fails a serial run", t => {
  const parallel = verifyParallel(t, { overrun: true });
  assert.equal(parallel.run.status, 0, parallel.run.stdout + parallel.run.stderr);
  assert.deepEqual([parallel.a.shard, parallel.b.shard].sort(), ["1/2", "2/2"]);
  assert.deepEqual(parallel.result.failed, []);
  const serial = verifyParallel(t, { overrun: true, args: ["--parallel", "1"] });
  assert.equal(serial.run.status, 1, serial.run.stdout + serial.run.stderr);
  assert.deepEqual(serial.result.failed.map(entry => [entry.kind, entry.command]), [["performance", serial.commands[0]]]);
  assert.ok(serial.run.stderr.includes(`- ${serial.commands[0]} (performance budget)`), serial.run.stderr);
});

test("OMARKIE_VERIFY_PARALLEL sets the shard count and a bad count is refused", t => {
  assert.equal(verifyParallel(t, { args: [], env: { OMARKIE_VERIFY_PARALLEL: "2" } }).run.status, 0);
  const refused = verifyParallel(t, { args: ["--parallel", "0"] }).run;
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--parallel expects a positive integer, got "0"/);
  const combined = verifyParallel(t, { args: ["--parallel", "2", "--shard", "1/2"] }).run;
  assert.notEqual(combined.status, 0);
  assert.match(combined.stderr, /--parallel and --shard do not combine/);
});

const xvfb = process.platform === "linux" && spawnSync("Xvfb", ["-help"]).error === undefined;
test("with a test display each shard gets its own live Xvfb display and X authority", { skip: !xvfb && "Xvfb is not installed" }, t => {
  const { run, a, b } = verifyParallel(t, { env: { OMARKIE_TEST_DISPLAY: ":outer" } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  for (const shard of [a, b]) {
    assert.match(shard.display, /^:\d+$/, "the shard's display replaces the outer one");
    assert.ok(shard.socket, `display ${shard.display} is up while the shard runs`);
    assert.match(shard.xauthority, /omarkie-verify-[^/]+\/shard-\d\/Xauthority$/, "the cookie file lives in the shard's own dir");
  }
  assert.notEqual(a.display, b.display);
});

test("a shard whose display dies fails the run and names the dead display", { skip: !xvfb && "Xvfb is not installed" }, t => {
  const { run, a, result } = verifyParallel(t, { env: { OMARKIE_TEST_DISPLAY: ":outer" }, killDisplay: "a" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.ok(run.stderr.includes(`- [shard 1/2] Xvfb (exit 1)`), run.stderr);
  assert.ok(run.stderr.includes(`display ${a.display} died`), run.stderr);
  assert.deepEqual(result.failed.map(entry => [entry.shard, entry.command]), [["1/2", "Xvfb"]]);
});
