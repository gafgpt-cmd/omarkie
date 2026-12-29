// Build/unit scripts plus one scripts/verify-durations/<suite>.json per standalone suite.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Seconds a step without a measured duration counts for when shards are balanced.
const UNMEASURED_SECONDS = 60;

// Whether a time limit only ever warns: local runs with `OMARKIE_VERIFY_PERF=report` and pull requests. Recorded times
// grow with every suite that gains a test, so a pull request must not wait on another one's drift. On main and in the
// nightly run a lasting overrun still blocks (scripts/ci-checks.mjs).
export const timeLimitsWarn = (env = process.env) => env.OMARKIE_VERIFY_PERF === "report" && (env.CI !== "true" || env.GITHUB_EVENT_NAME === "pull_request");

// `npm run x` / `npm test` steps expand into their own chains; anything else is one step.
export function verifySteps(scripts, name = "verify:steps", trail = []) {
  if (trail.includes(name)) throw new Error(`script cycle: ${[...trail, name].join(" -> ")}`);
  const body = scripts[name];
  if (body === undefined) throw new Error(`no npm script "${name}"`);
  return body.split("&&").map(part => part.trim()).flatMap(part => {
    const nested = part.match(/^npm (?:run )?([\w:.-]+)$/);
    return nested ? verifySteps(scripts, nested[1], [...trail, name]) : [part];
  });
}

// A new suite needs only { "command": "node tests/<suite>.mjs" }; measured seconds are optional.
export function stepDurations(directory) {
  const seconds = Object.create(null);
  for (const file of readdirSync(directory).filter(file => file.endsWith(".json")).sort()) {
    const entry = JSON.parse(readFileSync(path.join(directory, file), "utf8"));
    if (typeof entry.command !== "string" || !entry.command.trim()) throw new Error(`${file}: missing command`);
    if (Object.hasOwn(seconds, entry.command)) throw new Error(`${file}: duplicate command ${entry.command}`);
    if (entry.seconds !== undefined && (!Number.isFinite(entry.seconds) || entry.seconds < 0)) throw new Error(`${file}: invalid seconds`);
    seconds[entry.command] = entry.seconds ?? UNMEASURED_SECONDS;
  }
  return seconds;
}

// Slowest seconds per command over shard results (verify.mjs --json), so no recorded CI run would overrun its budget.
// A step that failed on its own assertions may have stopped early, so it does not count; one that only overran ran in full.
export function measuredDurations(results) {
  const slowest = Object.create(null);
  for (const result of results) {
    const failed = new Set(result.failed.filter(entry => entry.kind !== "performance").map(entry => entry.command));
    for (const [command, seconds] of Object.entries(result.seconds))
      if (!failed.has(command) && Number.isFinite(seconds)) slowest[command] = Math.max(slowest[command] ?? 0, seconds);
  }
  return { ...slowest };
}

export function verifyPlan(scripts, seconds) {
  return [...new Set([...verifySteps(scripts), ...Object.keys(seconds)])];
}

// Longest step first onto the least loaded shard (ties: earlier step, lower shard); each shard keeps chain order.
export function shardPlan(steps, count, seconds) {
  if (!Number.isInteger(count) || count < 1) throw new Error(`shard count must be a positive integer, got ${count}`);
  const weight = command => seconds[command] ?? UNMEASURED_SECONDS;
  const shards = Array.from({ length: count }, () => ({ indexes: [], seconds: 0 }));
  const order = steps.map((command, index) => ({ command, index }))
    .sort((a, b) => weight(b.command) - weight(a.command) || a.index - b.index);
  for (const { command, index } of order) {
    const lightest = shards.reduce((best, shard) => shard.seconds < best.seconds ? shard : best);
    lightest.indexes.push(index);
    lightest.seconds += weight(command);
  }
  return shards.map(({ indexes, seconds: total }) => ({
    steps: indexes.sort((a, b) => a - b).map(index => steps[index]),
    seconds: total,
  }));
}

// "2/4" -> { index: 2, count: 4 }.
export function parseShard(value) {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? "");
  const index = Number(match?.[1]), count = Number(match?.[2]);
  if (!match || count < 1 || index < 1 || index > count) throw new Error(`--shard expects N/M with 1 <= N <= M, got "${value}"`);
  return { index, count };
}

// CI affected selection: each shard keeps its full-plan assignment (stable across PRs) and runs only the steps in
// `selected` (verify-touched.mjs). A shard left with no step skips its heavy setup (`run: false`).
export function shardSelection(steps, count, seconds, selected) {
  const keep = selected === undefined ? undefined : new Set(selected);
  return shardPlan(steps, count, seconds).map(plan => {
    const kept = keep ? plan.steps.filter(step => keep.has(step)) : plan.steps;
    return { steps: kept, run: kept.length > 0, skipped: plan.steps.length - kept.length };
  });
}

// Splits `count` shards into `active` 1-based shard numbers (for ci.yml's dynamic matrix) and pre-built empty-pass
// JSON records for `skipped` shards, so unaffected PR shards never allocate hosted runner VMs while `checks` still
// verifies all `1..count` shard results.
export function planShards(steps, count, seconds, selected, { attempt = 1, budgets = {} } = {}) {
  const active = [], skipped = [];
  for (const [index, entry] of shardSelection(steps, count, seconds, selected).entries()) {
    const shard = index + 1;
    if (entry.run) active.push(shard);
    else skipped.push({ shard, of: count, attempt, steps: 0, seconds: {}, failed: [], overruns: [], performance: { ratio: 1.25, budgets, unmeasured: [] } });
  }
  return { total: count, active, skipped };
}

// A failure is visual-only when its notes report a screenshot drift and nothing but drift lines and stack locations.
const VISUAL_NOTE = /\bDRIFT\b|drifted from baseline|baseline (?:width|height|size) differs|screenshot drift/i;
const LOCATION_NOTE = /^at\s|^\S*tests\/[\w.-]+\.mjs:\d+(?::\d+)?\)?$/;
export function visualOnly(failure) {
  const notes = failure.notes ?? [];
  return failure.kind !== "performance" && notes.some(note => VISUAL_NOTE.test(note))
    && notes.every(note => VISUAL_NOTE.test(note) || LOCATION_NOTE.test(note.trim()));
}

// Newest attempt per shard over verify.mjs --json results. A shard's failures are `soft` when each is a visual drift
// (with `softVisual`) or a quarantined step (`quarantine`: a Set of commands, see flake-quarantine.mjs); a shard whose
// failures are all soft is "quarantined" (when any is) or "visual", otherwise "fail".
export function summarizeShards(results, { softVisual = false, quarantine = new Set() } = {}) {
  const count = Math.max(0, ...results.map(result => result.of));
  const shards = [];
  for (let index = 1; index <= count; index++) {
    const attempts = results.filter(entry => entry.shard === index);
    const newest = Math.max(0, ...attempts.map(entry => entry.attempt ?? 1));
    const latest = attempts.filter(entry => (entry.attempt ?? 1) === newest);
    const result = latest[0];
    const label = `shard ${index}/${count}${attempts.length > 1 ? ` (attempt ${newest})` : ""}`;
    if (!result) { shards.push({ index, label, state: "missing" }); continue; }
    // Steps whose tests all passed over their time limit, reported by the shard (`OMARKIE_VERIFY_PERF=report`).
    const overruns = result.overruns ?? [];
    if (latest.length > 1) { shards.push({ index, label, state: "duplicate", copies: latest.length }); continue; }
    if (!result.failed.length) { shards.push({ index, label, state: "pass", steps: result.steps, overruns }); continue; }
    const held = result.failed.filter(failure => quarantine.has(failure.command));
    const soft = result.failed.every(failure => quarantine.has(failure.command) || (softVisual && visualOnly(failure)));
    shards.push({ index, label, state: !soft ? "fail" : held.length ? "quarantined" : "visual", steps: result.steps, failed: result.failed, overruns, quarantined: held.map(failure => failure.command) });
  }
  return { count, shards, ok: count > 0 && shards.every(shard => shard.state === "pass" || shard.state === "visual" || shard.state === "quarantined") };
}
