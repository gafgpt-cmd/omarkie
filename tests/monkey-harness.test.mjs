// The monkey's step recorder: what a saved crash's step list and problems say when an action or a check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stepRecorder, within } from "./monkey-harness.mjs";

const recorder = (checks, { closed = () => false } = {}) => {
  const log = [], problems = [], ran = [];
  const named = Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, async () => { ran.push(name); await check(problems); }]));
  return { log, problems, ran, act: stepRecorder({ page: { isClosed: closed }, log, problems, checks: named }) };
};
const passing = { "busy and blank UI": async () => {}, "main process errors": async () => {} };
const hung = () => within(new Promise(() => {}), 20, "the renderer");

test("a check failing after the action returned logs the step once and names the check", async () => {
  const { log, problems, ran, act } = recorder({ ...passing, "busy and blank UI": hung });
  await act('step {"kind":"click","pick":0.6928}', async () => 'click "Image"');
  assert.deepEqual(log, ['1: click "Image"']);
  assert.deepEqual(problems, ["busy and blank UI check failed: the renderer did not answer in 20 ms"]);
  assert.deepEqual(ran, ["busy and blank UI", "main process errors"]);
});

test("the window closing after the action returned logs the step once", async () => {
  let closed = false;
  const { log, problems, act } = recorder({ ...passing, "busy and blank UI": async () => { closed = true; throw new Error("Target page, context or browser has been closed"); } },
    { closed: () => closed });
  await act('step {"kind":"click","pick":0.6928}', async () => 'click "Image"');
  assert.deepEqual(log, ['1: click "Image"']);
  assert.deepEqual([...new Set(problems)], ["main window closed"]);
});

test("main process errors still reach the problems when the renderer check fails", async () => {
  const { problems, act } = recorder({ "busy and blank UI": hung, "main process errors": async problems => { problems.push("main uncaughtException: Error: lost"); } });
  await act("step x", async () => "press End");
  assert.deepEqual(problems, ["busy and blank UI check failed: the renderer did not answer in 20 ms", "main uncaughtException: Error: lost"]);
});

test("an action that fails is logged once by its label, named in the problem, and skips the checks", async () => {
  const { log, problems, ran, act } = recorder(passing);
  await act('edit {"kind":"type","text":"ab"}', async () => { throw new Error("keyboard.type: Target crashed"); });
  assert.deepEqual(log, ['1: edit {"kind":"type","text":"ab"}']);
  assert.deepEqual(problems, ['edit {"kind":"type","text":"ab"} failed: keyboard.type: Target crashed']);
  assert.deepEqual(ran, []);
});

test("passing steps each add one numbered line and no problem", async () => {
  const { log, problems, act } = recorder(passing);
  await act("open oracle.md", async () => "open oracle.md");
  await act('edit {"kind":"type","text":"ab"}', async () => 'type "ab"');
  assert.deepEqual(log, ["1: open oracle.md", '2: type "ab"']);
  assert.deepEqual(problems, []);
});
