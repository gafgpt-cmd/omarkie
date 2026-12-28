import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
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

// A throwaway checkout holding the real runner.
function checkout(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "verify-parallel-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts", "verify-durations"), { recursive: true });
  for (const name of ["verify.mjs", "verify-steps.mjs", "verify-lock.mjs"]) copyFileSync(path.join(scripts, name), path.join(root, "scripts", name));
  // The host lock loads koffi; its own lock file keeps this run off the real host lock, which the outer verify run holds.
  symlinkSync(path.join(scripts, "..", "node_modules"), path.join(root, "node_modules"), "junction");
  return root;
}

const environment = (root, tmp) => ({ ...process.env, CI: "", GITHUB_ACTIONS: "", GITHUB_EVENT_NAME: "", OMARKIE_VERIFY_PERF: "", OMARKIE_VERIFY_PARALLEL: "", OMARKIE_VERIFY_SHARD: "", OMARKIE_TEST_DISPLAY: "", OMARKIE_ELECTRON_LOCK: path.join(root, "electron.lock"), OMARKIE_VERIFY_SLOTS: "2", TMPDIR: tmp, TEMP: tmp, TMP: tmp });

function verifyParallel(t, { args = ["--parallel", "2"], env = {}, fail, killDisplay, frames = false, overrun = false, linked = false } = {}) {
  const root = checkout(t);
  // The run keeps its log dir under TMPDIR: point it inside root so cleanup takes it too.
  const tmp = path.join(root, "tmp");
  mkdirSync(tmp);
  const link = path.join(root, "link");
  if (linked) symlinkSync(tmp, link, "junction");
  const given = linked ? link : tmp;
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
    env: { ...environment(root, given), ...env },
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

// The user's request: runs from different tasks share a computer instead of taking turns.
// Each step adds its start and end to one log; a step waiting for another holds its place until that one has started.
const tracedStep = (log, name, wait = "", pause = 0) => `
import { appendFileSync, readFileSync } from "node:fs";
const log = ${JSON.stringify(log)}, name = "${name} " + (process.env.RUN_NAME ?? "");
appendFileSync(log, "start " + name + "\\n");
const deadline = Date.now() + 30_000;
while (!readFileSync(log, "utf8").includes("start ${wait}")) {
  if (Date.now() > deadline) { console.error("FAIL: " + name + " never saw ${wait} start"); process.exit(1); }
  await new Promise(resolve => setTimeout(resolve, 20));
}
await new Promise(resolve => setTimeout(resolve, ${pause}));
appendFileSync(log, "end " + name + "\\n");
`;

// A checkout whose steps are the given scripts, and a run of it that starts now and ends on its own.
function tracedCheckout(t, steps) {
  const root = checkout(t), commands = Object.keys(steps).map(name => `"${process.execPath}" ${name}.mjs`);
  for (const [name, source] of Object.entries(steps)) writeFileSync(path.join(root, `${name}.mjs`), source);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", scripts: { "verify:steps": commands.join(" && ") } }), "utf8");
  return root;
}
function startRun(root, env, args = ["--parallel", "2"]) {
  const child = spawn(process.execPath, [path.join(root, "scripts", "verify.mjs"), ...args], { cwd: root, env: { ...environment(root, tmpdir()), ...env } });
  const run = { out: "" };
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", chunk => { run.out += chunk; });
  run.ended = new Promise(resolve => child.on("close", status => { run.over = true; resolve(status); }));
  return run;
}
const sharedLog = t => {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-two-runs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, "log"), "");
  return { log: path.join(dir, "log"), lock: path.join(dir, "electron.lock"), lines: () => readFileSync(path.join(dir, "log"), "utf8").trim().split("\n") };
};

test("a run that fills every slot lets a second run in between its steps", async t => {
  const { log, lock } = sharedLog(t);
  // The last step of each shard passes only once the second run has started; the steps before it are where it gets in.
  const names = ["c", "d", "e", "f", "g", "h"];
  const first = startRun(tracedCheckout(t, {
    a: tracedStep(log, "a", "b", 500), b: tracedStep(log, "b", "a", 500), ...Object.fromEntries(names.map(name => [name, tracedStep(log, name)])),
    y: tracedStep(log, "y", "second"), z: tracedStep(log, "z", "second"),
  }), { OMARKIE_ELECTRON_LOCK: lock });
  while (!first.over && !first.out.includes("=== verify 1/5: ")) await new Promise(resolve => setTimeout(resolve, 20));
  const second = startRun(tracedCheckout(t, { a: tracedStep(log, "second"), b: tracedStep(log, "second") }), { OMARKIE_ELECTRON_LOCK: lock });
  assert.deepEqual(await Promise.all([first.ended, second.ended]), [0, 0], first.out + second.out);
});

test("a run on a computer short of memory still shares it: one shard in a slot, not each step on the whole host", async t => {
  const { log } = sharedLog(t), root = tracedCheckout(t, { a: tracedStep(log, "a"), b: tracedStep(log, "b") });
  const NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent('import os from "node:os"; os.freemem = () => 0;')}`;
  const run = startRun(root, { NODE_OPTIONS }, []);
  assert.equal(await run.ended, 0, run.out);
  assert.match(run.out, /verify: 1 shards in parallel, then 0 timing-budget steps alone/);
});

test("two runs in one checkout take turns: a build would rewrite the dist/ the other run's suites load", async t => {
  const { log, lines } = sharedLog(t), root = tracedCheckout(t, { a: tracedStep(log, "a", "", 200), b: tracedStep(log, "b", "", 200) });
  const runs = ["one", "two"].map(RUN_NAME => startRun(root, { RUN_NAME, OMARKIE_VERIFY_SLOTS: "4" }));
  assert.deepEqual(await Promise.all(runs.map(run => run.ended)), [0, 0], runs.map(run => run.out).join(""));
  const order = lines().map(line => line.split(" ").at(-1));
  assert.equal(order.length, 8);
  assert.equal(order.filter((name, index) => name !== order[index - 1]).length, 2, lines().join("\n"));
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

// Electron 44+ omits postinstall and downloads/unpacks into node_modules/electron/dist on first require('electron').
// Two processes unpacking into that one folder at the same time fail with EEXIST / ETXTBSY, as O_EXCL models here.
function freshElectronCheckout(t, { usesElectron = true } = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "verify-electron-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts", "verify-durations"), { recursive: true });
  mkdirSync(path.join(root, "tests"), { recursive: true });
  for (const name of ["verify.mjs", "verify-steps.mjs", "verify-lock.mjs"]) copyFileSync(path.join(scripts, name), path.join(root, "scripts", name));
  mkdirSync(path.join(root, "node_modules", "electron"), { recursive: true });
  symlinkSync(path.join(scripts, "..", "node_modules", "koffi"), path.join(root, "node_modules", "koffi"), "junction");
  writeFileSync(path.join(root, "node_modules", "electron", "package.json"), JSON.stringify({ name: "electron", version: "45.6.0", main: "index.js" }));
  writeFileSync(path.join(root, "node_modules", "electron", "install.js"), `
    const fs = require("node:fs"), path = require("node:path");
    if (process.env.FAKE_ELECTRON_FAIL === "1") { console.error("Error: Electron download failed"); process.exit(1); }
    const marker = path.join(__dirname, "unpacking");
    const fd = fs.openSync(marker, "wx");
    const root = path.resolve(__dirname, "..", "..");
    fs.appendFileSync(path.join(__dirname, "installs.log"), JSON.stringify({
      built: fs.existsSync(path.join(root, "built")),
      a: fs.existsSync(path.join(root, "a.start")),
      b: fs.existsSync(path.join(root, "b.start")),
    }) + "\\n");
    setTimeout(() => {
      fs.closeSync(fd);
      fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
      fs.writeFileSync(path.join(__dirname, "dist", "electron"), "binary");
      fs.writeFileSync(path.join(__dirname, "path.txt"), "electron");
      fs.unlinkSync(marker);
    }, 150);
  `);
  writeFileSync(path.join(root, "node_modules", "electron", "index.js"), `
    const { spawnSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
    const pathFile = path.join(__dirname, "path.txt");
    const ready = () => fs.existsSync(pathFile) && fs.existsSync(path.join(__dirname, "dist", fs.readFileSync(pathFile, "utf8")));
    if (!ready()) {
      const out = spawnSync(process.execPath, [path.join(__dirname, "install.js")], { stdio: "inherit" });
      if (out.status !== 0) throw new Error("Electron failed to install correctly.");
    }
    module.exports = path.join(__dirname, "dist", fs.readFileSync(pathFile, "utf8"));
  `);
  writeFileSync(path.join(root, "build.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync("built", "1");\n`);
  const desktopSuite = (self, other) => `
    import assert from "node:assert/strict";
    import { existsSync, writeFileSync } from "node:fs";
    ${usesElectron ? 'import electron from "electron";\n    assert.equal(existsSync(electron), true);' : ""}
    writeFileSync("${self}.start", JSON.stringify({ shard: process.env.OMARKIE_VERIFY_SHARD ?? "serial" }));
    if (!process.env.OMARKIE_VERIFY_SHARD) process.exit(0);
    const deadline = Date.now() + 30_000;
    while (!existsSync("${other}.start")) {
      if (Date.now() > deadline) { console.error("FAIL: ${self} never saw ${other} start"); process.exit(1); }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  `;
  writeFileSync(path.join(root, "tests", "a-desktop.mjs"), desktopSuite("a", "b"));
  writeFileSync(path.join(root, "tests", "b-desktop.mjs"), desktopSuite("b", "a"));
  const build = "node build.mjs", suites = ["node tests/a-desktop.mjs", "node tests/b-desktop.mjs"];
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", scripts: { build, "verify:steps": [build, ...suites].join(" && ") } }));
  for (const [index, command] of suites.entries())
    writeFileSync(path.join(root, "scripts", "verify-durations", `${index}.json`), JSON.stringify({ command, seconds: 10 }));
  return root;
}

test("after a fresh npm ci, Electron is fetched once before parallel desktop suites start", t => {
  const root = freshElectronCheckout(t), tmp = path.join(root, "tmp");
  mkdirSync(tmp);
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "verify.mjs"), "--parallel", "2", "--json", path.join(root, "result.json")], {
    cwd: root, encoding: "utf8", env: environment(root, tmp),
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /VERIFY PASS: 3\/3 steps/);
  const installs = readFileSync(path.join(root, "node_modules", "electron", "installs.log"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(installs, [{ built: true, a: false, b: false }]);
  assert.deepEqual(["a", "b"].map(name => JSON.parse(readFileSync(path.join(root, `${name}.start`), "utf8")).shard).sort(), ["1/2", "2/2"]);

  const serial = freshElectronCheckout(t), serialTmp = path.join(serial, "tmp");
  mkdirSync(serialTmp);
  const serialRun = spawnSync(process.execPath, [path.join(serial, "scripts", "verify.mjs"), "--parallel", "1"], {
    cwd: serial, encoding: "utf8", env: environment(serial, serialTmp),
  });
  assert.equal(serialRun.status, 0, serialRun.stdout + serialRun.stderr);
  const serialInstalls = readFileSync(path.join(serial, "node_modules", "electron", "installs.log"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(serialInstalls, [{ built: false, a: false, b: false }]);
});

test("Electron is not fetched when no selected step uses it, and a failed fetch stops before shards start", t => {
  const plain = freshElectronCheckout(t, { usesElectron: false }), plainTmp = path.join(plain, "tmp");
  mkdirSync(plainTmp);
  const plainRun = spawnSync(process.execPath, [path.join(plain, "scripts", "verify.mjs"), "--parallel", "2"], {
    cwd: plain, encoding: "utf8", env: environment(plain, plainTmp),
  });
  assert.equal(plainRun.status, 0, plainRun.stdout + plainRun.stderr);
  assert.equal(existsSync(path.join(plain, "node_modules", "electron", "installs.log")), false);

  const broken = freshElectronCheckout(t), brokenTmp = path.join(broken, "tmp");
  mkdirSync(brokenTmp);
  const brokenRun = spawnSync(process.execPath, [path.join(broken, "scripts", "verify.mjs"), "--parallel", "2", "--json", path.join(broken, "result.json")], {
    cwd: broken, encoding: "utf8", env: { ...environment(broken, brokenTmp), FAKE_ELECTRON_FAIL: "1" },
  });
  assert.equal(brokenRun.status, 1);
  assert.equal(existsSync(path.join(broken, "a.start")) || existsSync(path.join(broken, "b.start")), false);
  const result = JSON.parse(readFileSync(path.join(broken, "result.json"), "utf8"));
  assert.deepEqual(result.failed.map(entry => entry.command), [`node -e "require('electron')"`]);
  assert.ok(result.failed[0].notes.some(note => note.includes("Error: Electron download failed")), JSON.stringify(result.failed));
});
