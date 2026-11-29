// The `verify:steps` chain flattened into single commands, and its deterministic split into CI shards.
import { readFileSync } from "node:fs";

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

// Measured CI seconds per step command (scripts/verify-durations.json); only weights, never the step list.
export function stepDurations(file) {
  return JSON.parse(readFileSync(file, "utf8")).seconds;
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
