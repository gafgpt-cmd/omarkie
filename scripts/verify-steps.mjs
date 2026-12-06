// Build/unit scripts plus one scripts/verify-durations/<suite>.json per standalone suite.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Seconds a step without a measured duration counts for when shards are balanced.
const UNMEASURED_SECONDS = 60;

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
