import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";

const workflow = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
const step = workflow.jobs.linux.steps.find(s => s.name === "Install desktop runtime libraries");
// The step runs on the Ubuntu release runner; npm test also runs on Windows and macOS.
const linux = { skip: process.platform !== "linux" && "release apt step is Ubuntu bash" };
const runtime = ["rpm", "libarchive-tools", "xvfb", "libgtk-3-0", "libnss3", "libgbm1", "libxss1", "libxtst6", "xdg-utils", "desktop-file-utils", "fonts-noto-cjk", "libreoffice-writer"];

// Runs the real step body under the runner's bash flags; only sudo, apt, dpkg-query and sleep are stand-ins.
function install(t, { present = [], fail = {}, t64 = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "release-apt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, "calls.log");
  const stub = (name, body) => {
    writeFileSync(path.join(root, name), `#!/bin/bash\n${body}\n`);
    chmodSync(path.join(root, name), 0o755);
  };
  stub("sudo", 'exec "$@"');
  stub("sleep", `echo "sleep $*" >> "${log}"`);
  stub("dpkg-query", `for p in ${present.join(" ")}; do [ "$p" = "\${@: -1}" ] && { printf installed; exit 0; }; done; exit 1`);
  stub("apt-cache", `[ "$2" = libasound2t64 ] && exit ${t64 ? 0 : 100}; exit 0`);
  const failures = Object.entries(fail).map(([verb, n]) => `[ "$3" = ${verb} ] && [ "$(grep -c "^apt-get .* $3" "${log}")" -le ${n} ] && exit 100`).join("\n");
  stub("apt-get", `echo "apt-get $*" >> "${log}"\n${failures}\nexit 0`);
  const script = path.join(root, "step.sh");
  writeFileSync(script, step.run);
  const run = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { env: { PATH: `${root}:${process.env.PATH}` }, encoding: "utf8" });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { run, calls };
}

test("release apt: a baked runner with every library skips apt entirely", linux, t => {
  const { run, calls } = install(t, { present: [...runtime, "libasound2t64"] });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /already present; skipping apt/);
  assert.deepEqual(calls, []);
});

test("release apt: legacy libasound2 also counts as present", linux, t => {
  const { run, calls } = install(t, { present: [...runtime, "libasound2"] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls, []);
});

test("release apt: Ubuntu 24.04 t64 renames count as present", linux, t => {
  const { run, calls } = install(t, { present: [...runtime.map(p => (p === "libgtk-3-0" ? "libgtk-3-0t64" : p)), "libasound2t64"] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls, []);
});

test("release apt: installs only the missing libraries with Acquire retries", linux, t => {
  const { run, calls } = install(t, { present: runtime.filter(p => p !== "xvfb" && p !== "libreoffice-writer") });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls, [
    "apt-get -o Acquire::Retries=3 update",
    "apt-get -o Acquire::Retries=3 install -y xvfb libreoffice-writer libasound2t64",
  ]);
});

test("release apt: falls back to libasound2 where the t64 rename is absent", linux, t => {
  const { run, calls } = install(t, { present: runtime, t64: false });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.at(-1), "apt-get -o Acquire::Retries=3 install -y libasound2");
});

test("release apt: a flaky mirror retries update and install with backoff, then succeeds", linux, t => {
  const { run, calls } = install(t, { fail: { update: 2, install: 1 } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls.filter(c => c.startsWith("sleep")), ["sleep 15", "sleep 30", "sleep 15"]);
  assert.equal(calls.filter(c => c.endsWith(" update")).length, 3);
  assert.equal(calls.filter(c => c.includes(" install ")).length, 2);
  assert.match(run.stdout, /::warning::apt-get update failed \(attempt 2\/3\), retrying/);
});

test("release apt: gives up after three attempts and fails the step", linux, t => {
  const { run, calls } = install(t, { fail: { update: 99 } });
  assert.notEqual(run.status, 0);
  assert.equal(calls.filter(c => c.endsWith(" update")).length, 3);
  assert.equal(calls.filter(c => c.includes(" install ")).length, 0);
  assert.deepEqual(calls.filter(c => c.startsWith("sleep")), ["sleep 15", "sleep 30"]);
});
