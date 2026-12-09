#!/usr/bin/env node
// `npm run verify`: every step of the `verify:steps` chain runs to the end, even after a failure;
// the run exits non-zero once, with every failing step and its first error, so one run shows everything.
// `--shard N/M` runs only shard N of M (CI matrix), `--json FILE` records the result,
// `--summary DIR` reads every shard's JSON under DIR (any depth: one artifact dir per shard and run attempt),
// keeps each shard's newest attempt (a rerun of failed jobs keeps the passing shards of older attempts)
// and fails unless all M shards ran and passed.
// `--changed REF` runs the local targeted set against the merge base with REF (scripts/verify-touched.mjs).
// `--durations DIR` reads shard JSONs from downloaded CI runs under DIR and sets every measured suite manifest's
// seconds to the slowest run of the command there, so perf budgets follow what CI measures now.
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { measuredDurations, parseShard, shardPlan, stepDurations, verifyPlan } from "./verify-steps.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values: options } = parseArgs({ options: { shard: { type: "string" }, json: { type: "string" }, summary: { type: "string" }, needs: { type: "boolean" }, changed: { type: "string" }, durations: { type: "string" } } });

function shardNeeds(steps) {
  const queue = [], seen = new Set(), tests = path.join(root, "tests") + path.sep;
  for (const command of steps) {
    for (const token of command.match(/\btests\/[^\s'"]+\.m?js\b/g) ?? []) {
      for (const matched of globSync(token, { cwd: root })) {
        const absolute = path.resolve(root, matched);
        if (!seen.has(absolute)) { seen.add(absolute); queue.push(absolute); }
      }
    }
  }
  let chromium = false, ffmpeg = false, libreoffice = false, pandoc = false, poppler = false;
  while (queue.length) {
    const file = queue.pop();
    const source = readFileSync(file, "utf8");
    if (/\bchromium\.launch\b/.test(source)) chromium = true;
    if (/\brecordVideo\b/.test(source)) ffmpeg = true;
    if (/\b(libreOfficePath|libreoffice|soffice)\b/i.test(source)) libreoffice = true;
    if (/\bpandoc\w*\b/i.test(source)) pandoc = true;
    if (/\b(pdftotext|pdftoppm|pdfinfo)\b/.test(source)) poppler = true;
    for (const match of source.matchAll(/\b(?:import|export)\b[^'"]*?\bfrom\s+['"](\.[^'"]+\.m?js)['"]/g)) {
      const resolved = path.resolve(path.dirname(file), match[1]);
      if (resolved.startsWith(tests) && existsSync(resolved) && !seen.has(resolved)) {
        seen.add(resolved); queue.push(resolved);
      }
    }
  }
  return { chromium, ffmpeg, libreoffice, pandoc, poppler };
}

function run(command) {
  return new Promise(resolve => {
    const child = spawn(command, {
      cwd: root, shell: true, stdio: ["inherit", "pipe", "pipe"],
      env: { ...process.env, PATH: `${path.join(root, "node_modules", ".bin")}${path.delimiter}${process.env.PATH}` },
    });
    const notes = [];
    // node --test top-level failures, or a desktop suite's first error and where it was thrown.
    const note = line => {
      if (/^not ok \d+ - /.test(line) || (/^(\w*Error\b|FAIL:|DRIFT )/.test(line.trim()) && notes.length < 3)
        || (/\btests\/[\w.-]+\.mjs:\d+/.test(line) && !notes.some(note => /\btests\/[\w.-]+\.mjs:\d+/.test(note)))) notes.push(line.trim());
    };
    // Each stream decodes and splits lines on its own: a character cut by a pipe read, or the other stream's
    // output, never lands inside a line. A last line without a newline is still scanned.
    const relay = (stream, out) => {
      let pending = "";
      stream.setEncoding("utf8");
      stream.on("data", chunk => {
        out.write(chunk);
        const lines = (pending + chunk).split("\n");
        pending = lines.pop();
        for (const line of lines) note(line);
      });
      stream.on("end", () => { if (pending) note(pending); });
    };
    relay(child.stdout, process.stdout);
    relay(child.stderr, process.stderr);
    child.on("close", (code, signal) => resolve({ code: code ?? 1, signal, notes }));
  });
}

function printFailures(failed) {
  for (const { command, code, signal, notes, kind } of failed) {
    console.error(`- ${command} (${kind === "performance" ? "performance budget" : signal ?? `exit ${code}`})`);
    for (const note of notes) console.error(`    ${note.slice(0, 300)}`);
  }
}

async function verify() {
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
  if (shard && options.changed !== undefined) throw new Error("--changed and --shard do not combine");
  if (options.changed !== undefined) {
    const { changedPlan } = await import("./verify-touched.mjs");
    const plan = changedPlan(root, scripts, all, options.changed);
    list = plan.steps;
    console.log(plan.note);
  }
  if (shard) {
    const plan = shardPlan(all, shard.count, secondsByStep)[shard.index - 1];
    list = plan.steps;
    label = `shard ${shard.index}/${shard.count}: `;
  }
  if (options.needs) {
    const needs = shardNeeds(list);
    for (const [key, value] of Object.entries(needs)) console.log(`${key}=${value}`);
    return;
  }
  if (shard) {
    const plan = shardPlan(all, shard.count, secondsByStep)[shard.index - 1];
    console.log(`verify ${label}${list.length} of ${all.length} steps, ${Math.round(plan.seconds / 60)} measured CI minutes`);
  }
  const failed = [], seconds = {}, overruns = [];
  // Local gates on slower hosts report perf overruns without failing; CI always enforces every budget.
  const reportPerf = process.env.OMARKIE_VERIFY_PERF === "report" && process.env.CI !== "true";
  for (const [index, command] of list.entries()) {
    console.log(`\n=== verify ${index + 1}/${list.length}: ${command}`);
    let started = performance.now();
    let result = await run(command);
    let elapsedSeconds = (performance.now() - started) / 1000;
    const budget = budgets[command];
    // Retry once under CI when every functional assertion passed and only a noisy-host jitter spike tripped the perf budget.
    if (result.code === 0 && budget !== undefined && elapsedSeconds > budget && process.env.CI === "true") {
      console.warn(`=== verify PERF retry (${elapsedSeconds.toFixed(3)} s > ${budget.toFixed(3)} s): ${command}`);
      started = performance.now();
      result = await run(command);
      elapsedSeconds = (performance.now() - started) / 1000;
    }
    seconds[command] = elapsedSeconds;
    if (result.code !== 0) failed.push({ command, ...result });
    else if (budget !== undefined && elapsedSeconds > budget) {
      const overrun = {
        command, ...result, kind: "performance",
        budgetSeconds: budget, elapsedSeconds,
        notes: [`PERF: ${elapsedSeconds.toFixed(3)} s exceeds ${budget.toFixed(3)} s`],
      };
      if (reportPerf) overruns.push(overrun);
      else failed.push(overrun);
    }
  }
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
  const results = shardResults(dir);
  const count = Math.max(0, ...results.map(result => result.of));
  let ok = count > 0;
  if (!count) console.error(`VERIFY FAIL: no shard results in ${dir}`);
  for (let index = 1; index <= count; index++) {
    const attempts = results.filter(entry => entry.shard === index);
    const newest = Math.max(0, ...attempts.map(entry => entry.attempt ?? 1));
    const latest = attempts.filter(entry => (entry.attempt ?? 1) === newest);
    const result = latest[0];
    const label = `shard ${index}/${count}${attempts.length > 1 ? ` (attempt ${newest})` : ""}`;
    if (!result) {
      ok = false;
      console.error(`shard ${index}/${count}: no result (setup failed, cancelled or timed out)`);
    } else if (latest.length > 1) {
      ok = false;
      console.error(`${label}: ${latest.length} results for one attempt`);
    } else if (!result.failed.length) {
      console.log(`${label}: pass, ${result.steps} steps`);
    } else {
      ok = false;
      console.error(`${label}: ${result.failed.length} of ${result.steps} steps failed`);
      printFailures(result.failed);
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
