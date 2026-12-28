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

const linux = { skip: process.platform !== "linux" };

// Stand-ins for apt and dpkg: a download leaves one file per package the mirror has, and only packages with a file here get installed.
function aptSandbox(t, { mirrorHas }) {
  const { root, stub, run } = sandbox(t);
  const files = path.join(root, "files"), installed = path.join(root, "installed"), calls = path.join(root, "calls");
  mkdirSync(files);
  writeFileSync(installed, "");
  writeFileSync(calls, "");
  stub("id", 'echo 0');
  stub("chown", "exit 0");
  stub("dpkg-query", `grep -qx "\${@: -1}" ${JSON.stringify(installed)} && printf installed`);
  stub("apt-get", `echo "$*" >> ${JSON.stringify(calls)}
source=$(printf '%s\\n' "$@" | sed -n 's/^Dir::Etc::sourcelist=//p')
[ -z "$source" ] || [ "$source" = /dev/null ] || cat "$source" >> ${JSON.stringify(calls)}
case " $* " in
  *" update "*) exit 0 ;;
  *" --download-only "*)
    for name in "\${@:$(($(printf '%s\\n' "$@" | grep -n -- --download-only | cut -d: -f1) + 1))}"; do
      case " ${mirrorHas.join(" ")} " in *" $name "*) ;; *) echo "E: Unable to locate package $name"; exit 100 ;; esac
    done
    touch ${mirrorHas.map(name => JSON.stringify(path.join(files, `${name}_1_amd64.deb`))).join(" ")} ;;
  *) for file; do case "$file" in *.deb) basename "$file" | cut -d_ -f1 >> ${JSON.stringify(installed)} ;; esac; done ;;
esac`);
  return { files, stub, install: (...names) => run("scripts/install-packages.sh", ["install", files, ...names]), calls: () => readFileSync(calls, "utf8") };
}

// Bug: about 2 in 100 runners got packages at 24 to 800 kB/s from their own mirror, and the shard waited up to 12 minutes for them.
test("install-packages leaves a mirror that runs out of time for another one", linux, t => {
  const { stub, install, calls } = aptSandbox(t, { mirrorHas: ["xvfb", "poppler-utils"] });
  // What timeout does on such a runner: the first command under a limit is stopped with 124, the others finish.
  stub("timeout", 'shift 2\n[ -e "$HOME/stopped" ] || { touch "$HOME/stopped"; exit 124; }\nexec "$@"');
  const result = install("xvfb", "poppler-utils");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /::warning::.*too slow, stopped after 60 s/);
  assert.match(calls(), /^deb http:\/\/archive\.ubuntu\.com\/ubuntu \S*-security main universe$/m);
});

// Asked: a package that is truly missing must still fail the job.
test("install-packages fails and names a package no mirror has", linux, t => {
  const { install } = aptSandbox(t, { mirrorHas: ["xvfb"] });
  const result = install("xvfb", "poppler-utils");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /::error::.*Still missing: .*poppler-utils/);
});

test("install-packages installs cached files without a mirror, and downloads when the cache lacks one", linux, t => {
  const { files, install, calls } = aptSandbox(t, { mirrorHas: ["xvfb", "poppler-utils"] });
  writeFileSync(path.join(files, "xvfb_1_amd64.deb"), "");
  assert.equal(install("xvfb").status, 0);
  assert.doesNotMatch(calls(), /update|--download-only/);
  const incomplete = install("xvfb", "poppler-utils");
  assert.equal(incomplete.status, 0, incomplete.stdout + incomplete.stderr);
  assert.match(calls(), /--download-only xvfb poppler-utils/);
});

// The list comes from the locked Playwright, so an upgrade that stops naming packages must fail the job, not install nothing.
test("install-packages reads the package list from Playwright and fails when there is none", linux, t => {
  const { stub, run } = sandbox(t);
  const listed = run("scripts/install-packages.sh", ["playwright", "chromium"]);
  assert.equal(listed.status, 0, listed.stderr);
  const names = listed.stdout.trim().split("\n");
  for (const name of ["xvfb", "libnss3", "fonts-liberation"]) assert.ok(names.includes(name), `${name} in ${names}`);
  assert.ok(names.every(name => /^[a-z0-9][a-z0-9.+-]+$/.test(name)), names.join(" "));
  stub("npx", "exit 0");
  const empty = run("scripts/install-packages.sh", ["playwright", "chromium"]);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /::error::Playwright named no packages for chromium/);
});
