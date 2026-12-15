import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, chmod, mkdir, mkdtemp, readFile, readdir, rename, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DriveSync, driveFolder } from "../electron/drive-sync.mjs";
import { conflictCopy } from "../shared/sync-conflicts.mjs";

// Real bisync runs against a folder that stands in for Drive: rclone's alias backend, renamed "drive" for the
// account list only. No Google account, no network.
function installedRclone() {
  try {
    const version = /rclone v(\d+)\.(\d+)/.exec(execFileSync("rclone", ["version"], { encoding: "utf8" }));
    return !!version && (Number(version[1]) > 1 || Number(version[2]) >= 66);
  } catch { return false; }
}
const rcloneReady = process.platform !== "win32" && installedRclone();
if (!rcloneReady && process.env.OMARKIE_REQUIRE_RCLONE === "1") throw new Error("OMARKIE_REQUIRE_RCLONE=1 but no rclone 1.66 or newer on PATH");
const realSkip = rcloneReady ? false : "needs rclone 1.66 or newer on PATH";
const shellSkip = process.platform === "win32" ? "fake rclone is a shell script" : false;

async function fixture(name, script) {
  const root = await mkdtemp(path.join(os.tmpdir(), `omarkie-drive-${name}-`));
  const vault = path.join(root, "vault"), appData = path.join(root, "appdata"), drive = path.join(root, "drive"), bin = path.join(root, "bin");
  await Promise.all([vault, appData, drive, bin].map(folder => mkdir(folder, { recursive: true })));
  const rclone = path.join(bin, "rclone");
  await writeFile(rclone, script ?? `#!/bin/sh
case "$1" in
  listremotes) if [ "$2" = "--long" ]; then echo "gdrive: drive"; else echo "gdrive:"; fi; exit 0 ;;
esac
exec rclone "$@"
`);
  await chmod(rclone, 0o755);
  await writeFile(path.join(root, "rclone.conf"), "");
  const env = { ...process.env, RCLONE_CONFIG: path.join(root, "rclone.conf"), RCLONE_CONFIG_GDRIVE_TYPE: "alias", RCLONE_CONFIG_GDRIVE_REMOTE: drive };
  return { root, vault, appData, drive, rclone, env, engine: new DriveSync({ root: vault, appData, rclone, env }) };
}

const read = file => readFile(file, "utf8");
const files = async folder => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/")).sort();
// Two writes in one second with one size must still differ: bisync compares checksums too.
const age = async (file, seconds) => { const when = new Date(Date.now() - seconds * 1000); await utimes(file, when, when); };

test("Drive folder names stay inside the account and never reach another remote", () => {
  assert.equal(driveFolder(" Omarkie/Notes/ "), "Omarkie/Notes");
  for (const bad of ["", "/abs", "a/../b", "other:x", "a\\b", "a//b", "a/./b", "x\u0000y"]) {
    assert.throws(() => driveFolder(bad), { code: "DRIVE_FOLDER_INVALID" }, bad);
  }
});

test("without rclone the Drive panel says so and nothing runs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-drive-missing-"));
  const engine = new DriveSync({ root: path.join(root, "vault"), appData: path.join(root, "appdata"), rclone: path.join(root, "no-such-rclone") });
  const status = await engine.status();
  assert.deepEqual(status.rclone, { installed: false, version: null, supported: false });
  assert.deepEqual(status.remotes, []);
  await assert.rejects(engine.syncNow({ first: true }), { code: "DRIVE_NO_RCLONE" });
  await assert.rejects(readdir(path.join(root, "appdata")), { code: "ENOENT" }, "no state written");
});

test("an rclone older than 1.66 is refused: it lacks the safe conflict flags", { skip: shellSkip }, async () => {
  const { engine } = await fixture("old", "#!/bin/sh\necho 'rclone v1.60.1'\n");
  const status = await engine.status();
  assert.deepEqual(status.rclone, { installed: true, version: "1.60.1", supported: false });
  await assert.rejects(engine.configure({ remote: "gdrive", folder: "Notes" }), { code: "DRIVE_NO_RCLONE" });
});

test("Connect runs rclone's own Google login; its stdout, which holds the token, never reaches Omarkie", { skip: shellSkip }, async () => {
  const { root, appData, engine } = await fixture("connect", `#!/bin/sh
state="$(dirname "$0")/made"
case "$1" in
  version) echo "rclone v1.76.0" ;;
  listremotes) if [ -e "$state" ]; then if [ "$2" = "--long" ]; then echo "mine: drive"; else echo "mine:"; fi; fi ;;
  config)
    echo "$@" >> "$(dirname "$0")/calls"
    [ "$2" = "create" ] || exit 0
    echo 'NOTICE: If your browser does not open automatically go to the following link: http://127.0.0.1:53682/auth?state=abc_123' >&2
    sleep 1
    echo '[mine]'; echo 'type = drive'; echo 'token = {"access_token":"SECRET-ACCESS-TOKEN","refresh_token":"SECRET-REFRESH"}'
    touch "$state" ;;
esac
`);
  await assert.rejects(engine.connect({ name: "bad name" }), { code: "DRIVE_NAME_INVALID" });
  const pending = engine.connect({ name: "mine" });
  let seen = null;
  for (let tries = 0; tries < 50 && !seen; tries += 1) {
    await new Promise(resolve => setTimeout(resolve, 50));
    seen = (await engine.status()).connecting?.url ?? null;
  }
  assert.equal(seen, "http://127.0.0.1:53682/auth?state=abc_123");
  const status = await pending;
  assert.deepEqual(status.remotes, ["mine"]);
  assert.equal(status.connecting, null);
  assert.ok(!JSON.stringify(status).includes("SECRET"));
  assert.equal(await read(path.join(root, "bin", "calls")), "config create mine drive scope=drive\n");
  await assert.rejects(engine.connect({ name: "mine" }), { code: "DRIVE_NAME_TAKEN" });
  await engine.configure({ remote: "mine", folder: "Omarkie/Notes" });
  for (const file of await files(appData)) assert.ok(!(await read(path.join(appData, file))).includes("SECRET"), file);
});

test("a cancelled Google login removes only the account entry it started", { skip: shellSkip }, async () => {
  const { root, engine } = await fixture("cancel", `#!/bin/sh
state="$(dirname "$0")/made"
case "$1" in
  version) echo "rclone v1.76.0" ;;
  listremotes) if [ -e "$state" ]; then echo "half:"; fi ;;
  config)
    echo "$@" >> "$(dirname "$0")/calls"
    if [ "$2" = "create" ]; then touch "$state"; echo 'http://127.0.0.1:53682/auth?state=wait' >&2; exec sleep 30; fi ;;
esac
`);
  const pending = engine.connect({ name: "half" });
  for (let tries = 0; tries < 50 && !(await engine.status()).connecting?.url; tries += 1) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(engine.cancelConnect(), true);
  await assert.rejects(pending, { code: "DRIVE_CANCELLED" });
  assert.equal(await read(path.join(root, "bin", "calls")), "config create half drive scope=drive\nconfig delete half\n");
  assert.equal(engine.cancelConnect(), false);
});

test("closing the vault stops a running Drive sync instead of waiting for the transfer", { skip: shellSkip }, async () => {
  const { root, vault, engine } = await fixture("close", `#!/bin/sh
case "$1" in
  version) echo "rclone v1.76.0" ;;
  listremotes) if [ "$2" = "--long" ]; then echo "gdrive: drive"; else echo "gdrive:"; fi ;;
  bisync) touch "$(dirname "$0")/started"; exec sleep 30 ;;
esac
`);
  await writeFile(path.join(vault, "note.md"), "kept\n");
  await engine.configure({ remote: "gdrive", folder: "Notes" });
  const pending = engine.syncNow({ first: true });
  for (let tries = 0; tries < 100; tries += 1) {
    if (await readFile(path.join(root, "bin", "started")).then(() => true, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const started = Date.now();
  engine.close();
  await assert.rejects(pending, { code: "DRIVE_STOPPED" });
  assert.ok(Date.now() - started < 10_000, "the run ended with the close, not with rclone");
  assert.equal(await read(path.join(vault, "note.md")), "kept\n");
  const status = await engine.status();
  assert.equal(status.ready, false);
  assert.equal(status.last.state, "error");
  assert.doesNotMatch(status.last.message, /exit null/);
});

test("an unreachable Drive keeps every local edit and says so",{ skip: shellSkip }, async () => {
  const { vault, engine } = await fixture("offline", `#!/bin/sh
case "$1" in
  version) echo "rclone v1.76.0" ;;
  listremotes) if [ "$2" = "--long" ]; then echo "gdrive: drive"; else echo "gdrive:"; fi ;;
  *) echo 'ERROR : Failed to create file system: dial tcp: lookup www.googleapis.com: no such host' >&2; exit 1 ;;
esac
`);
  await writeFile(path.join(vault, "note.md"), "kept\n");
  await engine.configure({ remote: "gdrive", folder: "Notes" });
  await assert.rejects(engine.syncNow(), { code: "DRIVE_FIRST" });
  await assert.rejects(engine.syncNow({ first: true }), { code: "DRIVE_OFFLINE" });
  assert.equal(await read(path.join(vault, "note.md")), "kept\n");
  const status = await engine.status();
  assert.equal(status.ready, false);
  assert.equal(status.last.state, "error");
});

test("bisync with Drive: first sync joins both sides, then edits flow both ways", { skip: realSkip }, async () => {
  const { vault, drive, engine } = await fixture("flow");
  await mkdir(path.join(vault, ".omarkie"), { recursive: true });
  await mkdir(path.join(vault, ".git"), { recursive: true });
  await writeFile(path.join(vault, ".git", "HEAD"), "ref: refs/heads/main\n");
  await writeFile(path.join(vault, ".omarkie", "writer.lock"), "this machine\n");
  await writeFile(path.join(vault, "local.md"), "# Local\n");
  await writeFile(path.join(vault, "both.md"), "older here\n");
  await age(path.join(vault, "both.md"), 600);
  await mkdir(path.join(drive, "Omarkie", "Notes"), { recursive: true });
  await writeFile(path.join(drive, "Omarkie", "Notes", "remote.md"), "# Remote\n");
  await writeFile(path.join(drive, "Omarkie", "Notes", "both.md"), "newer on Drive\n");

  await engine.configure({ remote: "gdrive", folder: "Omarkie/Notes" });
  const first = await engine.syncNow({ first: true });
  assert.equal(first.state, "ok");
  const side = path.join(drive, "Omarkie", "Notes");
  assert.deepEqual(await files(side), ["both.md", "local.md", "remote.md"], ".git and machine locks stay local");
  assert.equal(await read(path.join(vault, "remote.md")), "# Remote\n");
  assert.equal(await read(path.join(vault, "both.md")), "newer on Drive\n");
  const backups = path.join(engine.backups);
  assert.deepEqual((await files(backups)).map(file => file.split("/").slice(1).join("/")), ["both.md"], "the replaced local copy is kept");
  assert.equal((await engine.status()).ready, true);

  await writeFile(path.join(vault, "local.md"), "# Local edited\n");
  await writeFile(path.join(side, "remote.md"), "# Remote edited\n");
  const second = await engine.syncNow();
  assert.equal(second.state, "ok");
  assert.equal(await read(path.join(side, "local.md")), "# Local edited\n");
  assert.equal(await read(path.join(vault, "remote.md")), "# Remote edited\n");
});

test("bisync with Drive: a note changed on both sides keeps both versions; journals merge line by line", { skip: realSkip }, async () => {
  const { vault, drive, engine } = await fixture("conflict");
  const side = path.join(drive, "Notes");
  await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
  await writeFile(path.join(vault, "plan.md"), "base\n");
  await writeFile(path.join(vault, "keep.md"), "untouched\n");
  await writeFile(path.join(vault, ".omarkie", "glass", "plan.jsonl"), '{"op":1}\n');
  await engine.configure({ remote: "gdrive", folder: "Notes" });
  await engine.syncNow({ first: true });

  // Same size, same second on both sides: only the checksum tells them apart.
  await writeFile(path.join(vault, "plan.md"), "mine\n");
  await writeFile(path.join(side, "plan.md"), "them\n");
  const when = new Date();
  await utimes(path.join(vault, "plan.md"), when, when);
  await utimes(path.join(side, "plan.md"), when, when);
  await appendFile(path.join(vault, ".omarkie", "glass", "plan.jsonl"), '{"op":"here"}\n');
  await appendFile(path.join(side, ".omarkie", "glass", "plan.jsonl"), '{"op":"there"}\n');

  const result = await engine.syncNow();
  assert.equal(result.state, "conflict");
  assert.equal(result.merged, 1);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].path, "plan.md");
  assert.equal(await read(path.join(vault, "plan.md")), "mine\n", "the local note keeps its name and text");
  const copies = (await files(vault)).filter(file => conflictCopy(path.basename(file)));
  assert.equal(copies.length, 1, copies.join());
  assert.deepEqual({ ...conflictCopy(copies[0]), at: undefined }, { base: "plan.md", app: "omarkie", at: undefined, origin: "drive1" });
  assert.equal(await read(path.join(vault, copies[0])), "them\n", "Drive's text waits beside it");
  assert.deepEqual(await files(side), [".omarkie/glass/plan.jsonl", copies[0], "keep.md", "plan.md"].sort());
  assert.equal(await read(path.join(side, copies[0])), "them\n");
  const journal = '{"op":1}\n{"op":"here"}\n{"op":"there"}\n';
  assert.equal(await read(path.join(vault, ".omarkie", "glass", "plan.jsonl")), journal);
  assert.equal(await read(path.join(side, ".omarkie", "glass", "plan.jsonl")), journal);
  assert.ok((await files(engine.backups)).some(file => /merged\/\.omarkie\/glass\/plan\.omarkie-conflict-.+-drive1\.jsonl$/.test(file)), "Drive's journal copy is backed up");
});

test("bisync with Drive: a mass delete stops untouched until the user allows it, and the deleted files are backed up", { skip: realSkip }, async () => {
  const { vault, drive, engine } = await fixture("guard");
  const side = path.join(drive, "Notes");
  for (const name of ["a", "b", "c", "d"]) await writeFile(path.join(vault, `${name}.md`), `${name}\n`);
  await engine.configure({ remote: "gdrive", folder: "Notes" });
  await engine.syncNow({ first: true });

  const trash = path.join(drive, "elsewhere");
  await mkdir(trash);
  for (const name of ["b", "c"]) await rename(path.join(side, `${name}.md`), path.join(trash, `${name}.md`));
  await assert.rejects(engine.syncNow(), { code: "DRIVE_GUARD" });
  assert.deepEqual(await files(vault), ["a.md", "b.md", "c.md", "d.md"], "nothing deleted");
  assert.equal((await engine.status()).last.state, "guard");

  await engine.syncNow({ force: true });
  assert.deepEqual(await files(vault), ["a.md", "d.md"]);
  assert.deepEqual((await files(engine.backups)).map(file => file.split("/").slice(1).join("/")).sort(), ["b.md", "c.md"]);
  assert.equal(await read(path.join(engine.backups, (await files(engine.backups))[0])), "b\n");

  // Every file changed on one side at once is rclone's other guard: same stop, same way through.
  for (const name of ["a", "d"]) await writeFile(path.join(side, `${name}.md`), `${name} rewritten\n`);
  await assert.rejects(engine.syncNow(), { code: "DRIVE_GUARD" });
  assert.equal(await read(path.join(vault, "a.md")), "a\n");
  await engine.syncNow({ force: true });
  assert.equal(await read(path.join(vault, "a.md")), "a rewritten\n");
});

test("bisync with Drive: changing the account or folder needs a new first sync", { skip: realSkip }, async () => {
  const { vault, engine } = await fixture("refolder");
  await writeFile(path.join(vault, "a.md"), "a\n");
  await engine.configure({ remote: "gdrive", folder: "One" });
  await engine.syncNow({ first: true });
  assert.equal((await engine.configure({ remote: "gdrive", folder: "One" })).ready, true);
  assert.equal((await engine.configure({ remote: "gdrive", folder: "Two" })).ready, false);
  await assert.rejects(engine.syncNow(), { code: "DRIVE_FIRST" });
  await assert.rejects(engine.configure({ remote: "other", folder: "Two" }), { code: "DRIVE_REMOTE_UNKNOWN" });
});
