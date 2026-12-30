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
const stableLinux = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.5.0-linux-x64.deb", "Omarkie-0.5.0-linux-x64.AppImage", "omarkie-0.5.0-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.5.0-1-x86_64.pkg.tar.zst"],
};
const stableWindows = { "SHA256SUMS-windows-x64.txt": ["Omarkie-0.5.0-windows-x64-Setup.exe", "Omarkie-0.5.0-windows-x64.zip"] };
const alphaLinux = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.5.0-alpha.10-linux-x64.deb", "Omarkie-0.5.0-alpha.10-linux-x64.AppImage", "omarkie-0.5.0~alpha.10-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.5.0alpha.10-1-x86_64.pkg.tar.zst"],
};

// Runs the real step body under the runner's bash flags after the bundle job's own merge; gh is the stand-in,
// and like the real one it refuses an upload path that is not a file.
async function publish(t, parts, { version = "0.5.0", tag = `v${version}`, channel = "", promotedFrom = null, release = "absent" } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "release-publish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = path.join(root, "release-assets"), bin = path.join(root, "bin"), log = path.join(root, "gh.log");
  mkdirSync(assets); mkdirSync(bin);
  for (const [part, names] of Object.entries(parts)) {
    writeFileSync(path.join(assets, part), names.map(name => `${sha(name)}  ${name}`).join("\n") + "\n");
    for (const name of names) writeFileSync(path.join(assets, name), name);
  }
  await bundleRelease(assets, { version, promotedFrom });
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
    env: { PATH: `${bin}:${process.env.PATH}`, RELEASE_TAG: tag, RELEASE_CHANNEL: channel, RUNNER_TEMP: root },
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { run, calls };
}
const uploaded = calls => calls.find(call => call.startsWith("gh release upload"))?.split(" ").slice(4).sort();

test("a stable release publishes as latest with plain release notes and without prerelease", posix, async t => {
  const { run, calls } = await publish(t, stableLinux, { version: "0.5.0", channel: "stable", promotedFrom: "0.5.0-alpha.10" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls.map(call => call.split(" ").slice(0, 3).join(" ")), ["gh release view", "gh release create", "gh release upload", "gh release edit"]);
  assert.match(calls[1], /--title Omarkie 0\.5\.0 --notes-file release-assets\/RELEASE-NOTES\.md$/);
  assert.ok(!calls[1].includes("--prerelease"), "stable create must not pass --prerelease");
  assert.deepEqual(uploaded(calls), [...Object.values(stableLinux).flat(), "SHA256SUMS.txt"].map(name => `release-assets/${name}`).sort());
  assert.equal(calls.at(-1), "gh release edit v0.5.0 --draft=false --prerelease=false --latest --notes-file release-assets/RELEASE-NOTES.md");
});

// Intent: GitHub marks alphas as pre-releases if they are ever published, never latest.
test("an alpha release publishes as a GitHub pre-release and never as latest", posix, async t => {
  const { run, calls } = await publish(t, alphaLinux, { version: "0.5.0-alpha.10", channel: "alpha" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls.map(call => call.split(" ").slice(0, 3).join(" ")), ["gh release view", "gh release create", "gh release upload", "gh release edit"]);
  assert.match(calls[1], /--title Omarkie 0\.5\.0-alpha\.10 --notes-file release-assets\/RELEASE-NOTES\.md --prerelease$/);
  assert.deepEqual(uploaded(calls), [...Object.values(alphaLinux).flat(), "SHA256SUMS.txt"].map(name => `release-assets/${name}`).sort());
  assert.equal(calls.at(-1), "gh release edit v0.5.0-alpha.10 --draft=false --prerelease --latest=false --notes-file release-assets/RELEASE-NOTES.md");
});

test("a release that also built Windows uploads its installer and zip with the Linux packages", posix, async t => {
  const { run, calls } = await publish(t, { ...stableLinux, ...stableWindows }, { version: "0.5.0", channel: "stable", release: "draft" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!calls.some(call => call.startsWith("gh release create")), "an existing draft is reused");
  assert.deepEqual(uploaded(calls), [...Object.values(stableLinux).flat(), ...Object.values(stableWindows).flat(), "SHA256SUMS.txt"].map(name => `release-assets/${name}`).sort());
});

test("an already published release, channel mismatch, or unexpected tag publishes nothing", posix, async t => {
  const already = await publish(t, stableLinux, { version: "0.5.0", channel: "stable", release: "published" });
  assert.notEqual(already.run.status, 0);
  assert.match(already.run.stderr, /already published; refusing to replace its assets/);
  assert.deepEqual(already.calls, ["gh release view v0.5.0 --json isDraft --jq .isDraft"]);

  const mismatch = await publish(t, alphaLinux, { version: "0.5.0-alpha.10", channel: "stable" });
  assert.notEqual(mismatch.run.status, 0);
  assert.match(mismatch.run.stderr, /Channel mismatch/);
  assert.deepEqual(mismatch.calls, []);

  const badTag = await publish(t, stableLinux, { version: "0.5.0", tag: "v0.5.0-1", channel: "stable" });
  assert.notEqual(badTag.run.status, 0);
  assert.match(badTag.run.stderr, /unexpected release tag/);
  assert.deepEqual(badTag.calls, []);
});
