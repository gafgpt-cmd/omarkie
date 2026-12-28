#!/usr/bin/env node
// `npm run verify`: every step of the `verify:steps` chain runs to the end, even after a failure;
// the run exits non-zero once, with every failing step and its first error, so one run shows everything.
// `--shard N/M` runs only shard N of M (CI matrix), `--json FILE` records the result,
// `--summary DIR` reads every shard's JSON under DIR (any depth: one artifact dir per shard and run attempt),
// keeps each shard's newest attempt (a rerun of failed jobs keeps the passing shards of older attempts)
// and fails unless all M shards ran and passed.
// `--changed REF` runs the local targeted set against the merge base with REF (scripts/verify-touched.mjs); with `--shard`
// the shard keeps its full-plan steps that the diff reaches (CI affected selection; `--needs` prints `run=false` when none).
// `--targeted-only` never widens it to the full plan for unmapped files (local runs; CI shards widen: unmapped means everything).
// `--summary` with `--soft-visual` reports visual-only shard failures without failing.
// A functional failure is never rerun (only a PERF-only overrun is, once, under CI): an intermittent step is quarantined
// (scripts/flake-quarantine.mjs), never skipped, retried on a functional failure or given more time.
// `--durations DIR` reads shard JSONs from downloaded CI runs under DIR and sets every measured suite manifest's
// seconds to the slowest run of the command there, so perf budgets follow what CI measures now.
// Without `--shard`, a local run fans out: build steps first, then `--parallel N` shards at once (default from free
// cores and memory, `OMARKIE_VERIFY_PARALLEL`, 1 under CI). Each shard gets its own TMPDIR (so its own Electron
// user data and singleton lock), its own Xvfb display when OMARKIE_TEST_DISPLAY is set, and its own log file.
// Without `--shard` or CI, runs take the machine-wide Electron lock themselves (scripts/verify-lock.mjs): each shard
// one of N host slots, timing-budget steps and serial runs the whole host.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { verifyLock } from "./verify-lock.mjs";
import { measuredDurations, parseShard, shardPlan, shardSelection, stepDurations, summarizeShards, verifyPlan, verifySteps } from "./verify-steps.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values: options } = parseArgs({ options: { shard: { type: "string" }, json: { type: "string" }, summary: { type: "string" }, needs: { type: "boolean" }, changed: { type: "string" }, "targeted-only": { type: "boolean" }, parallel: { type: "string" }, durations: { type: "string" }, "soft-visual": { type: "boolean" } } });

// One shard holds one Electron app plus its Playwright driver and node test process.
const MEMORY_PER_SHARD = 1.5 * 2 ** 30;

function parallelCount() {
  const value = options.parallel ?? process.env.OMARKIE_VERIFY_PARALLEL;
  if (value !== undefined && value !== "") {
    if (!/^[1-9]\d*$/.test(value)) throw new Error(`--parallel expects a positive integer, got "${value}"`);
    return Number(value);
  }
  if (process.env.CI === "true") return 1;
  return Math.max(1, Math.min(Math.floor(os.availableParallelism() / 2), Math.floor(os.freemem() / MEMORY_PER_SHARD)));
}

// Xvfb picks a free display itself (-displayfd), so concurrent shards never race for a number.
// The server loads every cookie in its -auth file whatever display it names; clients look theirs up by display.
const displays = new Set();
async function startDisplay(dir) {
  const auth = path.join(dir, "Xauthority"), cookie = randomBytes(16).toString("hex");
  const xauth = display => {
    const result = spawnSync("xauth", ["-q", "-f", auth, "add", display, ".", cookie], { encoding: "utf8" });
    if (result.status !== 0) throw new Error(`xauth add ${display} failed: ${result.error?.message ?? result.stderr}`);
  };
  writeFileSync(auth, "", { mode: 0o600 });
  xauth(":0");
  // -noreset: Xvfb recompiles its keymap into /tmp on every reset (each time the last client leaves) and dies if that write fails.
  const server = spawn("Xvfb", ["-displayfd", "3", "-auth", auth, "-nolisten", "tcp", "-noreset", "-screen", "0", "640x480x24"], { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  displays.add(server);
  let stderr = "", exited;
  server.on("exit", (code, signal) => { displays.delete(server); exited = signal ?? code; });
  server.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-2000); });
  try {
    const number = await new Promise((resolve, reject) => {
      let text = "";
      server.stdio[3].setEncoding("utf8").on("data", chunk => { text += chunk; if (text.includes("\n")) resolve(text.trim()); });
      server.on("error", reject);
      server.on("exit", code => reject(new Error(`Xvfb exited (${code}) before reporting a display: ${stderr.trim()}`)));
    });
    xauth(`:${number}`);
    return {
      env: { DISPLAY: `:${number}`, OMARKIE_TEST_DISPLAY: `:${number}`, XAUTHORITY: auth }, stop: () => server.kill(),
      died: () => exited === undefined ? undefined : `display :${number} died (${exited}): ${stderr.trim().split("\n").slice(-3).join(" | ")}`,
    };
  } catch (error) {
    server.kill();
    throw error;
  }
}
function stopDisplaysOnExit() {
  const stop = () => { for (const server of displays) server.kill(); };
  process.on("exit", stop);
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(signal, () => { stop(); process.exit(code); });
}

// Every tests/ file the steps name (globs expanded) plus their local imports under tests/.
function testClosure(steps) {
  const queue = [], seen = new Map(), tests = path.join(root, "tests") + path.sep;
  for (const command of steps) {
    for (const token of command.match(/\btests\/[^\s'"]+\.m?js\b/g) ?? []) {
      for (const matched of globSync(token, { cwd: root })) {
        const absolute = path.resolve(root, matched);
        if (!seen.has(absolute)) { seen.set(absolute, ""); queue.push(absolute); }
      }
    }
  }
  while (queue.length) {
    const file = queue.pop();
    const source = readFileSync(file, "utf8");
    seen.set(file, source);
    for (const match of source.matchAll(/\b(?:import|export)\b[^'"]*?\bfrom\s+['"](\.[^'"]+\.m?js)['"]/g)) {
      const resolved = path.resolve(path.dirname(file), match[1]);
      if (resolved.startsWith(tests) && existsSync(resolved) && !seen.has(resolved)) {
        seen.set(resolved, ""); queue.push(resolved);
      }
    }
  }
  return seen;
}

function shardNeeds(steps) {
  let chromium = false, ffmpeg = false, libreoffice = false, media = false, pandoc = false, poppler = false, rclone = false;
  for (const source of testClosure(steps).values()) {
    if (/\bchromium\.launch\b/.test(source)) chromium = true;
    if (/\brecordVideo\b/.test(source)) ffmpeg = true;
    // The ffmpeg command line itself (lavfi fixtures, decoding), not Playwright's recorder build.
    if (/\bexecFileSync\("ffmpeg"/.test(source)) media = true;
    if (/\b(libreOfficePath|libreoffice|soffice)\b/i.test(source)) libreoffice = true;
    if (/\bpandoc\w*\b/i.test(source)) pandoc = true;
    if (/\b(pdftotext|pdftoppm|pdfinfo|pdfimages)\b/.test(source)) poppler = true;
    if (/\brclone\b/.test(source)) rclone = true;
  }
  return { chromium, ffmpeg, libreoffice, media, pandoc, poppler, rclone };
}

// Suites that assert timing budgets only hold them on an uncontended host: frame and long-task budgets
// (tests/frame-cadence.mjs), launch/open medians (tests/perf-budgets.json), in-test asserts naming a budget or p95,
// bounding an elapsed time or reporting a measured `${…} ms`, and budget() helpers.
const frameBudgets = path.join(root, "tests", "frame-cadence.mjs");
const timingBudget = /\bfrom\s+["']\.\/perf-budgets\.json["']|\bassert(?:\.\w+)?\([^;]*(?<!\.)(?:budget|p95)|\bassert(?:\.\w+)?\(\s*\w*elapsed\w*\s*<|\bassert(?:\.\w+)?\([^;]*\} ms\b|\bbudget\(/i;
const measuresTime = command => {
  const closure = testClosure([command]);
  return closure.has(frameBudgets) || [...closure.values()].some(source => timingBudget.test(source));
};

// A shard (`prefix` set) writes whole lines tagged with its prefix and keeps a raw copy in `log`.
function run(command, { env = process.env, prefix = "", log } = {}) {
  return new Promise(resolve => {
    const child = spawn(command, {
      cwd: root, shell: true, stdio: [prefix ? "ignore" : "inherit", "pipe", "pipe"],
      env: { ...env, PATH: `${path.join(root, "node_modules", ".bin")}${path.delimiter}${env.PATH}` },
    });
    const notes = [];
    // node --test top-level failures, or a desktop suite's first error and where it was thrown.
    const note = line => {
      if (!ended) armHang(line);
      if (/^not ok \d+ - /.test(line) || (/^(\w*Error\b|FAIL:|DRIFT )/.test(line.trim()) && notes.length < 3)
        || (/\btests\/[\w.-]+\.mjs:\d+/.test(line) && !notes.some(note => /\btests\/[\w.-]+\.mjs:\d+/.test(note)))) notes.push(line.trim());
    };
    // Each stream decodes and splits lines on its own: a character cut by a pipe read, or the other stream's
    // output, never lands inside a line. A last line without a newline is still scanned.
    const relay = (stream, out) => {
      let pending = "";
      stream.setEncoding("utf8");
      stream.on("data", chunk => {
        if (!prefix) out.write(chunk);
        log?.write(chunk);
        const lines = (pending + chunk).split("\n");
        pending = lines.pop();
        for (const line of lines) {
          if (prefix) out.write(`${prefix}${line}\n`);
          note(line);
        }
      });
      stream.on("end", () => {
        if (!pending) return;
        if (prefix) out.write(`${prefix}${pending}\n`);
        note(pending);
      });
    };
    // A suite that printed PASS and then stays silent and alive is stuck in teardown (an open handle, an app or
    // helper process holding its pipes): fail the step and end its process tree instead of waiting on the job timeout.
    let hang, hung = false, ended = false;
    const finish = result => { if (ended) return; ended = true; clearTimeout(hang); resolve(result); };
    const armHang = line => {
      if (hung || (!hang && !/^PASS\b/.test(line.trim()))) return;
      clearTimeout(hang);
      hang = setTimeout(() => {
        hung = true;
        const tree = child.exitCode === null && child.signalCode === null ? descendants(child.pid) : [];
        notes.unshift(`PASS, then still running ${exitGrace} s later: ${tree.length ? tree.map(({ pid, args }) => `${pid} ${args}`).join("; ").slice(0, 600) : "the step exited, an orphan holds its output"}`);
        for (const { pid } of tree) try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
        hang = setTimeout(() => {
          for (const { pid } of tree) try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
          hang = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish({ code: 1, signal: "hung after PASS", notes }); }, 1000);
        }, tree.length ? 5000 : 0);
      }, exitGrace * 1000);
    };
    relay(child.stdout, process.stdout);
    relay(child.stderr, process.stderr);
    child.on("close", (code, signal) => finish(hung ? { code: 1, signal: "hung after PASS", notes } : { code: code ?? 1, signal, notes }));
  });
}

const exitGrace = Number(process.env.OMARKIE_VERIFY_EXIT_GRACE_SECONDS) || 300;

// `pid` and every process below it, from /proc (Linux); empty elsewhere.
function descendants(pid) {
  const parent = new Map();
  try {
    for (const name of readdirSync("/proc").filter(name => /^\d+$/.test(name))) {
      try { parent.set(Number(name), Number(readFileSync(`/proc/${name}/stat`, "utf8").split(") ").at(-1).split(" ")[1])); } catch { /* exited */ }
    }
  } catch { return [{ pid, args: "" }]; }
  const tree = [pid];
  for (let index = 0; index < tree.length; index++) for (const [child, of] of parent) if (of === tree[index]) tree.push(child);
  return tree.map(pid => {
    let args = "";
    try { args = readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim(); } catch { /* exited */ }
    return { pid, args: args.slice(0, 120) };
  });
}

function printFailures(failed) {
  for (const { command, code, signal, notes, kind, shard } of failed) {
    console.error(`- ${shard ? `[shard ${shard}] ` : ""}${command} (${kind === "performance" ? "performance budget" : signal ?? `exit ${code}`})`);
    for (const note of notes) console.error(`    ${note.slice(0, 300)}`);
  }
}

// Runs `list` in order into the shared `results`; a shard passes its env, line prefix, log and name.
async function runSteps(list, results, { budgets, reportPerf, env, prefix = "", log, shard }) {
  const say = (write, line) => { write(`${line.startsWith("\n") ? "\n" : ""}${prefix}${line.replace(/^\n/, "")}`); log?.write(`${line}\n`); };
  for (const [index, command] of list.entries()) {
    say(console.log, `\n=== verify ${index + 1}/${list.length}: ${command}`);
    let started = performance.now();
    let result = await run(command, { env, prefix, log });
    let elapsedSeconds = (performance.now() - started) / 1000;
    const budget = budgets[command];
    // Retry once under CI when every functional assertion passed and only a noisy-host jitter spike tripped the perf budget.
    if (result.code === 0 && budget !== undefined && elapsedSeconds > budget && process.env.CI === "true") {
      say(console.warn, `=== verify PERF retry (${elapsedSeconds.toFixed(3)} s > ${budget.toFixed(3)} s): ${command}`);
      started = performance.now();
      result = await run(command, { env, prefix, log });
      elapsedSeconds = (performance.now() - started) / 1000;
    }
    results.seconds[command] = elapsedSeconds;
    if (result.code !== 0) results.failed.push({ command, ...result, ...(shard && { shard }) });
    else if (budget !== undefined && elapsedSeconds > budget) {
      const overrun = {
        command, ...result, kind: "performance",
        budgetSeconds: budget, elapsedSeconds,
        notes: [`PERF: ${elapsedSeconds.toFixed(3)} s exceeds ${budget.toFixed(3)} s`],
        ...(shard && { shard }),
      };
      if (reportPerf) results.overruns.push(overrun);
      else results.failed.push(overrun);
    }
  }
}

// Runs `body` while holding the lock `take` returns; a lock never granted fails as one `lock` step.
async function locked(take, results, body, shard) {
  let release;
  try {
    release = await take();
  } catch (error) {
    results.failed.push({ command: "lock", code: 1, signal: null, notes: [String(error.message)], ...(shard && { shard }) });
    return false;
  }
  try { await body(); } finally { release(); }
  return true;
}

// Build steps write dist/ that desktop suites load, so they run first; the rest split into shards that run at once.
async function runParallel(list, count, results, { scripts, secondsByStep, lock, ...stepOptions }) {
  const build = new Set(scripts.build === undefined ? [] : verifySteps(scripts, "build"));
  if (!await locked(lock.shared, results, () => runSteps(list.filter(command => build.has(command)), results, stepOptions))) return;
  const rest = list.filter(command => !build.has(command));
  const solo = rest.filter(measuresTime);
  const plans = shardPlan(rest.filter(command => !solo.includes(command)), count, secondsByStep).filter(plan => plan.steps.length);
  if (!plans.length && !solo.length) return;
  const runDir = mkdtempSync(path.join(os.tmpdir(), "omarkie-verify-"));
  console.log(`\nverify: ${plans.length} shards in parallel, then ${solo.length} timing-budget steps alone; logs in ${runDir}`);
  if (process.env.OMARKIE_TEST_DISPLAY) stopDisplaysOnExit();
  const runShard = (shard, name, steps, budgets = stepOptions.budgets) => locked(shard === "solo" ? lock.exclusive : lock.shard, results, async () => {
    const dir = path.join(runDir, name);
    mkdirSync(dir);
    // Chromium's SingletonSocket lands under TMPDIR and a Unix socket path stops at 107 bytes: keep the shard TMPDIR one short level deep.
    const tmp = mkdtempSync(path.join(os.tmpdir(), "omv"));
    const log = createWriteStream(path.join(dir, "verify.log"));
    log.on("error", error => console.warn(`verify shard ${shard}: log write failed: ${error.message}`));
    console.log(`verify shard ${shard}: ${steps.length} steps, TMPDIR ${tmp}, log ${path.join(dir, "verify.log")}`);
    const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, OMARKIE_VERIFY_SHARD: shard };
    let display;
    try {
      if (process.env.OMARKIE_TEST_DISPLAY) display = await startDisplay(dir);
    } catch (error) {
      results.failed.push({ command: "Xvfb", code: 1, signal: null, notes: [String(error.message)], shard });
      log.end();
      return;
    }
    try {
      await runSteps(steps, results, { ...stepOptions, budgets, env: { ...env, ...display?.env }, prefix: `[${shard}] `, log, shard });
      const died = display?.died();
      if (died) results.failed.push({ command: "Xvfb", code: 1, signal: null, notes: [died], shard });
    } finally {
      display?.stop();
      await new Promise(resolve => log.end(resolve));
    }
    // Keep a failing shard's scratch for inspection; a passing shard's Electron profiles are only bulk.
    if (!results.failed.some(entry => entry.shard === shard)) rmSync(tmp, { recursive: true, force: true });
  }, shard);
  // Per-step wall budgets are calibrated on a serial run: shards contending for CPU skip them; the solo lane keeps them.
  const granted = await Promise.all(plans.map((plan, index) => runShard(`${index + 1}/${plans.length}`, `shard-${index + 1}`, plan.steps, {})));
  if (solo.length && granted.every(Boolean)) await runShard("solo", "solo", solo);
}

async function verify() {
  // The app refuses paths through a symbolic link, so steps under a linked temp folder fail whatever the change.
  // Windows reads TEMP and TMP, not TMPDIR.
  const temp = realpathSync(os.tmpdir());
  Object.assign(process.env, { TMPDIR: temp, TEMP: temp, TMP: temp });
  const directory = path.join(root, "scripts", "verify-durations");
  const secondsByStep = stepDurations(directory);
  const budgets = Object.fromEntries(readdirSync(directory).filter(file => file.endsWith(".json"))
    .map(file => JSON.parse(readFileSync(path.join(directory, file), "utf8")))
    .filter(entry => Number.isFinite(entry.seconds) && entry.seconds > 0)
    .map(entry => [entry.command, Math.max((entry.seconds + 0.5) * 1.25, entry.seconds + 2)]));
  const scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts;
  const all = verifyPlan(scripts, secondsByStep);
  let list = all, label = "";
  const shard = options.shard === undefined ? undefined : parseShard(options.shard);
  if (options["targeted-only"] && options.changed === undefined) throw new Error("--targeted-only needs --changed");
  if (shard && options.parallel !== undefined) throw new Error("--parallel and --shard do not combine");
  let selected;
  if (options.changed !== undefined) {
    const { changedPlan } = await import("./verify-touched.mjs");
    const plan = changedPlan(root, scripts, all, options.changed, { targetedOnly: options["targeted-only"] });
    list = plan.steps;
    selected = plan.steps;
    // --needs writes $GITHUB_OUTPUT lines on stdout: keep the note on stderr there.
    (options.needs ? console.error : console.log)(plan.note);
  }
  if (shard) {
    const selection = shardSelection(all, shard.count, secondsByStep, selected)[shard.index - 1];
    list = selection.steps;
    label = `shard ${shard.index}/${shard.count}: `;
    const plan = shardPlan(all, shard.count, secondsByStep)[shard.index - 1];
    const skipped = selection.skipped ? `, ${selection.skipped} unaffected skipped` : "";
    (options.needs ? console.error : console.log)(`verify ${label}${list.length} of ${all.length} steps${skipped}, ${Math.round(plan.seconds / 60)} measured CI minutes`);
  }
  if (options.needs) {
    const needs = shardNeeds(list);
    console.log(`run=${list.length > 0}`);
    for (const [key, value] of Object.entries(needs)) console.log(`${key}=${value}`);
    return;
  }
  const results = { failed: [], seconds: {}, overruns: [] };
  // Local gates on slower hosts report perf overruns without failing; CI always enforces every budget.
  const reportPerf = process.env.OMARKIE_VERIFY_PERF === "report" && process.env.CI !== "true";
  const count = shard ? 1 : Math.min(parallelCount(), list.length);
  // CI and `--shard` runs sit inside the caller's flock(1) on the same file: taking it again would wait on themselves.
  const free = async () => () => {};
  const lock = shard || process.env.CI === "true" ? { shared: free, shard: free, exclusive: free } : verifyLock();
  if (count > 1) await runParallel(list, count, results, { scripts, secondsByStep, lock, budgets, reportPerf });
  else await locked(lock.exclusive, results, () => runSteps(list, results, { budgets, reportPerf }));
  const { failed, seconds, overruns } = results;
  if (options.json) {
    mkdirSync(path.dirname(path.resolve(options.json)), { recursive: true });
    writeFileSync(options.json, JSON.stringify({
      shard: shard?.index ?? 1, of: shard?.count ?? 1, attempt: Number(process.env.GITHUB_RUN_ATTEMPT) || 1, steps: list.length, seconds, failed, overruns,
      performance: { ratio: 1.25, budgets, unmeasured: list.filter(command => budgets[command] === undefined) },
    }, null, 2) + "\n", "utf8");
  }
  for (const { command, notes } of overruns) console.warn(`=== verify PERF reported (not failing, OMARKIE_VERIFY_PERF=report): ${command}: ${notes[0]}`);
  if (!failed.length) {
    console.log(`\nVERIFY PASS: ${label}${list.length}/${list.length} steps`);
  } else {
    console.error(`\nVERIFY FAIL: ${label}${failed.length} of ${list.length} steps failed`);
    printFailures(failed);
    process.exitCode = 1;
  }
}

const shardResults = dir => existsSync(dir)
  ? readdirSync(dir, { recursive: true }).filter(file => file.endsWith(".json")).map(file => JSON.parse(readFileSync(path.join(dir, file), "utf8")))
  : [];

function summarize(dir) {
  const { count, shards, ok } = summarizeShards(shardResults(dir), { softVisual: options["soft-visual"] });
  if (!count) console.error(`VERIFY FAIL: no shard results in ${dir}`);
  for (const shard of shards) {
    if (shard.state === "missing") console.error(`${shard.label}: no result (setup failed, cancelled or timed out)`);
    else if (shard.state === "duplicate") console.error(`${shard.label}: ${shard.copies} results for one attempt`);
    else if (shard.state === "pass") console.log(`${shard.label}: pass, ${shard.steps} steps`);
    else {
      const visual = shard.state === "visual";
      (visual ? console.warn : console.error)(`${shard.label}: ${shard.failed.length} of ${shard.steps} steps failed${visual ? " (visual drift only, not blocking)" : ""}`);
      printFailures(shard.failed);
    }
  }
  console.log(ok ? `\nVERIFY PASS: ${count} shards` : "\nVERIFY FAIL");
  if (!ok) process.exitCode = 1;
}

function recordDurations(dir) {
  const slowest = measuredDurations(shardResults(dir)), directory = path.join(root, "scripts", "verify-durations");
  if (!Object.keys(slowest).length) throw new Error(`no shard results in ${dir}`);
  for (const file of readdirSync(directory).filter(file => file.endsWith(".json")).sort()) {
    const entry = JSON.parse(readFileSync(path.join(directory, file), "utf8"));
    if (entry.seconds === undefined || slowest[entry.command] === undefined) continue;
    const seconds = Math.ceil(slowest[entry.command]);
    if (seconds === entry.seconds) continue;
    console.log(`${file}: ${entry.seconds} -> ${seconds} s`);
    writeFileSync(path.join(directory, file), JSON.stringify({ ...entry, seconds }, null, 2) + "\n", "utf8");
  }
}

if (options.summary !== undefined) summarize(options.summary);
else if (options.durations !== undefined) recordDurations(options.durations);
else await verify();
