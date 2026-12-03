import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Run the shipped launcher against an isolated pacman database and runtime executables.
const linux = process.platform === "linux";
async function sandbox({ obsidian = "", installed = [] } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-launcher-")), log = path.join(root, "calls.log");
  const executable = async (name, body) => { const file = path.join(root, name); await writeFile(file, `#!/usr/bin/bash\n${body}`, { mode: 0o755 }); };
  const stub = (name, body = "") => executable(name, `printf '%s %s\\n' ${JSON.stringify(name)} "$*" >> ${JSON.stringify(log)}\n${body}`);
  await executable("pacman", `case "$*" in
    "-Qi obsidian") ${obsidian ? `printf 'Depends On      : bash  %s\\n' '${obsidian}'` : "exit 1"} ;;
    "-Qq") printf '%s\\n' ${installed.join(" ")} ;;
    *) exit 1 ;;
  esac`);
  const stubElectron = version => executable("electron", `if [[ $ELECTRON_RUN_AS_NODE == 1 && $1 == -p ]]; then printf '%s\\n' '${version}'; else printf '%s %s\\n' electron "$*" >> "$HOME/calls.log"; fi`);
  const launcher = path.join(root, "omarkie");
  await writeFile(launcher, await readFile(new URL("../packaging/arch/omarkie", import.meta.url)), { mode: 0o755 });
  const run = (args = []) => spawnSync(launcher, args, { env: { PATH: root, HOME: root }, encoding: "utf8", timeout: 5000 });
  return { root, stub, stubElectron, run, calls: async () => (await readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean), done: () => rm(root, { recursive: true, force: true }) };
}

test("launcher uses the AUR runtime even with Obsidian's older Electron installed", { skip: !linux }, async () => {
  const box = await sandbox({ obsidian: "electron43>=43.8", installed: ["obsidian", "electron43", "electron44", "electron45-bin"] });
  try {
    for (const series of ["electron43", "electron44"]) await box.stub(series);
    await box.stub("electron45", '[[ $# == 2 && $1 == /usr/lib/omarkie/app.asar && $2 == "notes/My file.md" ]]');
    const result = box.run(["notes/My file.md"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await box.calls(), ["electron45 /usr/lib/omarkie/app.asar notes/My file.md"]);
  } finally { await box.done(); }
});

for (const runtime of ["electron44", "electron43", "electron"]) {
  test(`launcher starts with only ${runtime} installed`, { skip: !linux }, async () => {
    const box = await sandbox({ installed: [runtime] });
    try {
      if (runtime === "electron") await box.stubElectron("44.0.0");
      else await box.stub(runtime);
      const result = box.run();
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(await box.calls(), [`${runtime} /usr/lib/omarkie/app.asar`]);
    } finally { await box.done(); }
  });
}

test("the unversioned executable competes by its actual version", { skip: !linux }, async () => {
  const box = await sandbox({ installed: ["electron49", "electron"] });
  try {
    await box.stub("electron49");
    await box.stubElectron("50.0.0");
    const result = box.run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await box.calls(), ["electron /usr/lib/omarkie/app.asar"]);
  } finally { await box.done(); }
});

test("launcher uses the numerically newest installed series with an executable", { skip: !linux }, async () => {
  const box = await sandbox({ installed: ["electron", "electron100", "electron44", "electron49", "electron102-bin"] });
  try {
    await box.stubElectron("44.0.0");
    for (const series of ["electron44", "electron49", "electron100", "electron103"]) await box.stub(series);
    const result = box.run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await box.calls(), ["electron100 /usr/lib/omarkie/app.asar"]);
  } finally { await box.done(); }
});

const hasPty = linux && spawnSync("/usr/bin/script", ["--version"]).status === 0;

test("desktop launch reports a missing runtime on stderr and through a critical notification", { skip: !linux }, async () => {
  for (const installed of [[], ["electron42"], ["electron45-bin"], ["electron"]]) {
    const box = await sandbox({ installed });
    try {
      await box.stub("electron42");
      await box.stubElectron("42.0.0");
      await box.stub("notify-send");
      const result = box.run();
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /no usable Electron runtime found.*Arch electron package installation/);
      const calls = await box.calls();
      assert.equal(calls.length, 1);
      assert.match(calls[0], /^notify-send --urgency=critical .*no usable Electron runtime found/);
    } finally { await box.done(); }
  }
});

test("terminal launch reports a missing runtime without a desktop notification", { skip: !hasPty }, async () => {
  const box = await sandbox({ installed: ["electron42"] });
  try {
    await box.stub("electron42");
    await box.stub("notify-send");
    const result = spawnSync("/usr/bin/script", ["-qec", 'exec "$HOME/omarkie"', "/dev/null"], { encoding: "utf8", env: { PATH: box.root, HOME: box.root, TERM: "dumb" }, timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /no usable Electron runtime found.*Arch electron package installation/);
    assert.deepEqual(await box.calls(), []);
  } finally { await box.done(); }
});

test("AXI launches the same runtime in Node mode and reports a missing runtime without notifying the desktop", { skip: !linux }, async () => {
  for (const installed of [["electron45-bin"], []]) {
    const box = await sandbox({ installed });
    try {
      const axi = path.join(box.root, "omarkie-axi");
      await symlink("omarkie", axi);
      await box.stub("notify-send");
      if (installed.length) await box.stub("electron45", '[[ $ELECTRON_RUN_AS_NODE == 1 && $OMARKIE_AXI_BIN == "$HOME/omarkie-axi" ]]');
      const result = spawnSync(axi, ["--help"], { env: { PATH: box.root, HOME: box.root }, encoding: "utf8", timeout: 5000 });
      assert.ifError(result.error);
      if (installed.length) {
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(await box.calls(), ["electron45 /usr/lib/omarkie/app.asar/electron/omarkie-axi.mjs --help"]);
      } else {
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /no usable Electron runtime found/);
        assert.deepEqual(await box.calls(), []);
      }
    } finally { await box.done(); }
  }
});
