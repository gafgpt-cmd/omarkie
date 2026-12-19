// Flake quarantine: tests/flake-quarantine.json lists verify steps that fail intermittently.
// A quarantined step still runs in its shard with its own budget and timeout, and its failure is still printed with
// its owner; it only stops blocking `checks`. It is never skipped, given a functional retry or given more time. An entry must name an
// owner and an issue, and expires after `maxAgeDays`: an expired or malformed entry blocks `checks` until the step is
// fixed and the entry removed.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const QUARANTINE_FILE = fileURLToPath(new URL("../tests/flake-quarantine.json", import.meta.url));
const DAY = 24 * 60 * 60 * 1000;

export function loadQuarantine(file = QUARANTINE_FILE) {
  if (!existsSync(file)) return { maxAgeDays: 14, entries: [] };
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  return { maxAgeDays: parsed.maxAgeDays ?? 14, entries: parsed.entries ?? [] };
}

// Entries that no longer qualify, each with the reason `checks` prints. `known`: the verify plan's commands.
export function quarantineProblems({ maxAgeDays, entries }, { now = Date.now(), known } = {}) {
  const problems = [];
  for (const entry of entries) {
    const missing = ["command", "owner", "issue", "since"].filter(key => typeof entry[key] !== "string" || !entry[key].trim());
    const since = Date.parse(entry.since);
    if (missing.length) problems.push({ entry, reason: `missing ${missing.join(", ")}` });
    else if (Number.isNaN(since)) problems.push({ entry, reason: `"since" is not a date: ${entry.since}` });
    else if (now - since > maxAgeDays * DAY) problems.push({ entry, reason: `quarantined for more than ${maxAgeDays} days: fix it (owner ${entry.owner}, ${entry.issue})` });
    else if (known && !known.includes(entry.command)) problems.push({ entry, reason: "not a verify step any more: remove the entry" });
  }
  return problems;
}

// Commands whose failure does not block: valid entries only, so an expired one blocks again.
export function activeQuarantine(quarantine, options) {
  const bad = new Set(quarantineProblems(quarantine, options).map(problem => problem.entry));
  return new Map(quarantine.entries.filter(entry => !bad.has(entry)).map(entry => [entry.command, entry]));
}
