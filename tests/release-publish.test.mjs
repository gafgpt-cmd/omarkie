import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { bundleRelease } from "../scripts/release-bundle.mjs";

const workflow = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
const step = workflow.jobs.publish.steps.find(s => s.name === "Publish desktop packages, including the lightweight Arch build");
const posix = { skip: process.platform === "win32" };
const sha = text => createHash("sha256").update(text).digest("hex");

// Names as scripts/package-linux.mjs, package-arch.mjs and package-windows.mjs write them.
const linux = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.4.0+r860.g1a2b3c4-linux-x64.deb", "Omarkie-0.4.0+r860.g1a2b3c4-linux-x64.AppImage", "omarkie-0.4.0+r860.g1a2b3c4-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.4.0.r860.g1a2b3c4-1-x86_64.pkg.tar.zst"],
};
const windows = { "SHA256SUMS-windows-x64.txt": ["Omarkie-0.4.0-windows-x64-Setup.exe", "Omarkie-0.4.0-windows-x64.zip"] };

// Runs the real step body under the runner's bash flags after the bundle job's own merge; gh is the stand-in,
// and like the real one it refuses an upload path that is not a file.
async function publish(t, parts, { release = "absent" } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "release-publish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = path.join(root, "release-assets"), bin = path.join(root, "bin"), log = path.join(root, "gh.log");
  mkdirSync(assets); mkdirSync(bin);
  for (const [part, names] of Object.entries(parts)) {
    writeFileSync(path.join(assets, part), names.map(name => `${sha(name)}  ${name}`).join("\n") + "\n");
    for (const name of names) writeFileSync(path.join(assets, name), name);
  }
  await bundleRelease(assets, { version: "0.4.0", tag: "v0.4.0" });
  const view = { absent: 'echo "release not found" >&2; exit 1', draft: "echo true", published: "echo false" }[release];
  writeFileSync(path.join(bin, "gh"), `#!/bin/bash
echo "gh $*" >> "${log}"
case "$1 $2" in
  "release view") ${view} ;;
  "release upload") shift 3; for file in "$@"; do [ -f "$file" ] || { echo "open $file: no such file or directory" >&2; exit 1; }; done ;;
esac
`);
  chmodSync(path.join(bin, "gh"), 0o755);
  const script = path.join(root, "step.sh");
  writeFileSync(script, step.run);
  const run = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    cwd: root, encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, RELEASE_TAG: "v0.4.0", RUNNER_TEMP: root },
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { run, calls };
}
const uploaded = calls => calls.find(call => call.startsWith("gh release upload"))?.split(" ").slice(4).sort();

test("a Linux-only release creates the draft, uploads exactly the bundled packages and publishes it", posix, async t => {
  const { run, calls } = await publish(t, linux);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls.map(call => call.split(" ").slice(0, 3).join(" ")), ["gh release view", "gh release create", "gh release upload", "gh release edit"]);
  assert.deepEqual(uploaded(calls), [...Object.values(linux).flat(), "SHA256SUMS.txt"].map(name => `release-assets/${name}`).sort());
  assert.equal(calls.at(-1), "gh release edit v0.4.0 --draft=false --latest");
});

test("a release that also built Windows uploads its installer and zip with the Linux packages", posix, async t => {
  const { run, calls } = await publish(t, { ...linux, ...windows }, { release: "draft" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!calls.some(call => call.startsWith("gh release create")), "an existing draft is reused");
  assert.deepEqual(uploaded(calls), [...Object.values(linux).flat(), ...Object.values(windows).flat(), "SHA256SUMS.txt"].map(name => `release-assets/${name}`).sort());
});

test("an already published release keeps its assets: nothing is uploaded", posix, async t => {
  const { run, calls } = await publish(t, linux, { release: "published" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /already published; refusing to replace its assets/);
  assert.deepEqual(calls, ["gh release view v0.4.0 --json isDraft --jq .isDraft"]);
});
