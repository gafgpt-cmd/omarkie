// The monkey's step recorder: what a saved crash's step list and problems say when an action or a check fails.
// And its PATH: Drive sync finds no rclone on it, so no Google login starts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DriveSync } from "../electron/drive-sync.mjs";
import { freshHome, stepRecorder, within } from "./monkey-harness.mjs";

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

// Bug: a monkey click on Connect a Google account opened a real Chrome on a host with rclone installed.
test("with rclone installed, Connect a Google account starts no login from the monkey's home", { skip: process.platform === "win32" }, async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-monkey-rclone-")), bin = path.join(root, "bin"), calls = path.join(root, "calls");
  const hostPath = process.env.PATH;
  context.after(async () => { process.env.PATH = hostPath; await rm(root, { recursive: true, force: true }); });
  await mkdir(bin);
  await writeFile(calls, "");
  await writeFile(path.join(bin, "rclone"), `#!/bin/sh\necho "$1 $2" >> "${calls}"\n[ "$1" = version ] && echo "rclone v1.70.0"\nexit 0\n`, { mode: 0o755 });
  process.env.PATH = [bin, hostPath].join(path.delimiter);
  const { env } = await freshHome();
  const drive = new DriveSync({ root, appData: path.join(root, "appdata"), env });
  await assert.rejects(drive.connect({ name: "gdrive" }), { code: "DRIVE_NO_RCLONE" });
  assert.equal(await readFile(calls, "utf8"), "", "rclone ran");
});
