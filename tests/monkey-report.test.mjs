// Intent (the maintainer's ask for the random-typing test): on a crash, save the exact typed text and open a task.
// tests/monkey-desktop.mjs saves the input; scripts/monkey-report.mjs opens the task as a GitHub issue from CI.
// The fixture is the file a real crash saved: focus seed 1503951642 with the continuation-indent fix reverted,
// its stack paths made relative to the checkout.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { issueBody, report } from "../scripts/monkey-report.mjs";

const FIXTURE = new URL("./fixtures/monkey-crash/focus-1503951642.json", import.meta.url);
const crash = JSON.parse(readFileSync(FIXTURE, "utf8"));
const run = "https://github.com/OWNER/omarkie/actions/runs/50270807561";
const options = { repo: "OWNER/omarkie", runId: "50270807561", run, sha: "4b67cfa522b75fda4a09e96dde8f5b7d6ff27271", event: "schedule" };
const TITLE = "Monkey crash (focus): console.error: RangeError: Selection points outside of document";

// One folder per downloaded artifact, as actions/download-artifact lays out a pattern download.
function artifacts(t, names) {
  const dir = mkdtempSync(path.join(tmpdir(), "monkey-report-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of names) {
    mkdirSync(path.join(dir, name));
    cpSync(FIXTURE, path.join(dir, name, "focus-1503951642.json"));
  }
  return dir;
}

// Records each gh call; answers the artifact listing, the open-issue list and issue create like GitHub does.
function gh(listing, open) {
  const calls = [];
  const run = (args, input) => {
    calls.push({ args, input });
    if (args[0] === "api") return JSON.stringify([{ total_count: listing.length, artifacts: listing }]);
    if (args[0] === "issue" && args[1] === "list") return JSON.stringify(open);
    if (args[0] === "issue" && args[1] === "create") return "https://github.com/OWNER/omarkie/issues/57\n";
    return "";
  };
  return { run, calls, issues: () => calls.filter(call => call.args[0] === "issue" && call.args[1] !== "list") };
}

test("a saved crash opens a monkey-crash issue linking its artifact, with its replay and every step it typed", t => {
  const dir = artifacts(t, ["monkey-crash-shard-6-a1"]);
  const host = gh([{ id: 17215647139, name: "verify-shard-6-a1" }, { id: 17215647140, name: "monkey-crash-shard-6-a1" }], []);
  report({ ...options, dir }, host.run);
  const [created, ...rest] = host.issues();
  assert.deepEqual(rest, []);
  assert.deepEqual(created.args, ["issue", "create", "--title", TITLE, "--label", "monkey-crash", "--body-file", "-"]);
  assert.ok(created.input.includes(`(${run}/artifacts/17215647140)`), created.input);
  assert.ok(created.input.includes(crash.replay));
  assert.ok(created.input.includes('4: type "x1>"'));
  for (const step of crash.steps) assert.ok(created.input.includes(`${step}\n`), step);
});

test("a crash already open gets a comment there, and one crash in two shards opens one issue", t => {
  const dir = artifacts(t, ["monkey-crash-shard-6-a1", "monkey-crash-shard-9-a1"]);
  const listing = [{ id: 17215647140, name: "monkey-crash-shard-6-a1" }, { id: 17215647141, name: "monkey-crash-shard-9-a1" }];
  const known = gh(listing, [{ number: 41, title: TITLE }]);
  report({ ...options, dir }, known.run);
  assert.deepEqual(known.issues().map(call => call.args.slice(0, 3)), [["issue", "comment", "41"], ["issue", "comment", "41"]]);
  const fresh = gh(listing, []);
  report({ ...options, dir }, fresh.run);
  const [created, again] = fresh.issues();
  assert.equal(created.args[1], "create");
  assert.deepEqual(again.args.slice(0, 3), ["issue", "comment", "57"]);
  assert.ok(again.input.includes(`(${run}/artifacts/17215647141)`));
});

test("a nightly-sized crash shows every step; one too long for a GitHub issue keeps the steps nearest the failure", () => {
  // Runs of MONKEY_STEPS=1000 (the nightly) and 2600: the saved step lines repeat, numbered as the monkey numbers them.
  const lines = crash.steps.map(step => step.replace(/^\d+: /, ""));
  const body = count => issueBody({ ...crash, steps: Array.from({ length: count }, (_, index) => `${index + 1}: ${lines[index % lines.length]}`), file: "focus-1503951642.json" },
    { ...options, artifact: `${run}/artifacts/17215647140` });
  const nightly = body(1030).split("\n");
  assert.ok(nightly.includes("1: open oracle.md"));
  assert.ok(nightly.includes("1030: click in the editor at 1072,853"));
  const long = body(2600);
  assert.ok(long.length <= 65_536, `${long.length} characters`);
  const shown = long.split("\n");
  assert.ok(shown.includes("2600: toggle Control+/"));
  assert.ok(!shown.includes("1: open oracle.md"));
  assert.match(long, /Last \d+ of 2600 steps \(the artifact holds all\)/);
});
