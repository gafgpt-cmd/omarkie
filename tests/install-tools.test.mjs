import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const posix = { skip: process.platform === "win32" };
const rcloneVersion = readFileSync(new URL("../scripts/install-rclone.sh", import.meta.url), "utf8").match(/^version=(\S+)$/m)[1];

// A version report as the real tools print it. The pause after the first line is the scheduler letting a
// one-line reader exit before the rest is written, which is how CI saw rclone killed by SIGPIPE (exit 141).
const report = lines => `printf '%s\\n' ${JSON.stringify(lines[0])}\nsleep 0.3\nprintf '%s\\n' ${lines.slice(1).map(line => JSON.stringify(line)).join(" ")}`;

function sandbox(t) {
  const root = mkdtempSync(path.join(tmpdir(), "install-tools-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const stub = (name, body) => {
    writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  // The scripts run as CI runs them: bash with the scripts' own strict flags, network tools stood in.
  const run = (script, args = [], env = {}) => spawnSync("bash", ["--noprofile", "--norc", script, ...args], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, TMPDIR: root, ...env }, encoding: "utf8",
  });
  return { root, bin, stub, run };
}

// Bug: main CI's rclone step installed and verified rclone, then failed with exit 141 printing its version.
test("install-rclone ends with the version line and exit 0 when rclone prints more after it", posix, t => {
  const { root, stub, run } = sandbox(t);
  const target = path.join(root, "target");
  mkdirSync(target);
  const rclone = report([`rclone v${rcloneVersion}`, "- os/version: ubuntu 22.04 (64 bit)", "- os/kernel: 6.8.0-1017-azure (x86_64)", "- os/type: linux", "- os/arch: amd64", "- go/version: go1.25.4", "- go/linking: static", "- go/tags: none"]);
  stub("curl", 'while [ $# -gt 0 ]; do [ "$1" = --output ] && { printf zip > "$2"; exit 0; }; shift; done; exit 2');
  stub("sha256sum", "cat > /dev/null; exit 0");
  const built = path.join(root, "rclone");
  writeFileSync(built, `#!/bin/bash\n${rclone}\n`);
  stub("unzip", `while [ $# -gt 1 ]; do shift; done; cp ${JSON.stringify(built)} "$1/rclone"`);
  const result = run("scripts/install-rclone.sh", [target]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split("\n").at(-1), `rclone v${rcloneVersion}`);
});

test("install-pandoc ends with the version line and exit 0 when pandoc prints more after it", posix, t => {
  const { stub, run } = sandbox(t);
  const deb = "pandoc deb bytes", digest = createHash("sha256").update(deb).digest("hex");
  const latest = JSON.stringify({ assets: [{ name: "pandoc-3.8.3-1-amd64.deb", browser_download_url: "https://github.com/jgm/pandoc/releases/download/3.8.3/pandoc-3.8.3-1-amd64.deb", digest: `sha256:${digest}` }] });
  stub("curl", `while [ $# -gt 0 ]; do [ "$1" = --output ] && { printf %s ${JSON.stringify(deb)} > "$2"; exit 0; }; shift; done; printf '%s' '${latest}'`);
  stub("sudo", 'exec "$@"');
  stub("apt-get", "exit 0");
  stub("pandoc", report(["pandoc 3.8.3", "Features: +server +lua", "Scripting engine: Lua 5.4", "Copyright (C) 2006-2025 John MacFarlane. Web: https://pandoc.org", "This is free software; see the source for copying conditions. There is no", "warranty, not even for merchantability or fitness for a particular purpose."]));
  const result = run("scripts/install-pandoc.sh", [], { GH_TOKEN: "test-token" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split("\n").at(-1), "pandoc 3.8.3");
});
