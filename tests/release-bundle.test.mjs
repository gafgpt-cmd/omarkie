import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundleRelease } from "../scripts/release-bundle.mjs";

const sha = text => createHash("sha256").update(text).digest("hex");

async function assets(t, files, extra = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "omarkie-bundle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const parts = {};
  for (const [part, names] of Object.entries(files)) {
    parts[part] = names.map(name => `${sha(name)}  ${name}`).join("\n") + "\n";
    for (const name of names) await writeFile(path.join(directory, name), name);
  }
  for (const [name, text] of Object.entries({ ...parts, ...extra })) await writeFile(path.join(directory, name), text);
  return directory;
}

// Names as scripts/package-linux.mjs, package-arch.mjs and package-windows.mjs write them.
const alphaBuild = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.5.0-alpha.7-linux-x64.deb", "Omarkie-0.5.0-alpha.7-linux-x64.AppImage", "omarkie-0.5.0~alpha.7-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.5.0alpha.7-1-x86_64.pkg.tar.zst"],
  "SHA256SUMS-windows-x64.txt": ["Omarkie-0.5.0-alpha.7-windows-x64-Setup.exe", "Omarkie-0.5.0-alpha.7-windows-x64.zip"],
};
const stableBuild = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.5.0-linux-x64.deb", "Omarkie-0.5.0-linux-x64.AppImage", "omarkie-0.5.0-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.5.0-1-x86_64.pkg.tar.zst"],
  "SHA256SUMS-windows-x64.txt": ["Omarkie-0.5.0-windows-x64-Setup.exe", "Omarkie-0.5.0-windows-x64.zip"],
};

test("an alpha build merges every platform checksum and writes plain pre-release notes", async t => {
  const directory = await assets(t, alphaBuild);
  const names = await bundleRelease(directory, { version: "0.5.0-alpha.7" });
  assert.equal(names.length, 6);
  const manifest = await readFile(path.join(directory, "SHA256SUMS.txt"), "utf8");
  const lines = manifest.trimEnd().split("\n");
  assert.equal(lines.length, 6);
  // sha256sum --check format: "<hash>  <name>", each hash matching the file on disk.
  for (const line of lines) {
    const [, hash, name] = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    assert.equal(sha(await readFile(path.join(directory, name))), hash, name);
  }
  const notes = await readFile(path.join(directory, "RELEASE-NOTES.md"), "utf8");
  assert.match(notes, /Pre-release build of Omarkie toward 0\.5\.0/);
  assert.ok(!notes.includes("-1"));
});

test("a promoted stable bundles with its plain release notes and names the tested alpha it came from", async t => {
  const directory = await assets(t, stableBuild);
  await bundleRelease(directory, { version: "0.5.0", tag: "v0.5.0", promotedFrom: "0.5.0-alpha.7" });
  const notes = await readFile(path.join(directory, "RELEASE-NOTES.md"), "utf8");
  assert.match(notes, /What's new in Omarkie 0\.5\.0:/);
  assert.match(notes, /Promoted from tested alpha 0\.5\.0-alpha\.7\./);
  assert.ok(!notes.includes("-1"));
});

// Intent: Arch pkgver uses 0.5.0alpha.N (no hyphen or underscore), never counted .rN.gHASH names.
test("counted names or wrong Arch prerelease separators fail the bundle", async t => {
  const bad = [
    ["SHA256SUMS-linux-x64.txt", "Omarkie-0.5.0+r1008.gabc1234-linux-x64.deb", /Debian package/],
    ["SHA256SUMS-arch.txt", "omarkie-0.5.0.r1008.gabc1234-1-x86_64.pkg.tar.zst", /Arch package/],
    ["SHA256SUMS-arch.txt", "omarkie-0.5.0_alpha.7-1-x86_64.pkg.tar.zst", /Arch package/],
  ];
  for (const [manifest, name, refusal] of bad) {
    await assert.rejects(bundleRelease(await assets(t, { ...alphaBuild, [manifest]: [name] }), { version: "0.5.0-alpha.7", tag: "v0.5.0-alpha.7" }), refusal);
  }
});

test("a tag that does not match the build version, or a stable without release notes, is refused", async t => {
  await assert.rejects(bundleRelease(await assets(t, stableBuild), { version: "0.5.0", tag: "v0.5.1" }), /does not match/);
  await assert.rejects(bundleRelease(await assets(t, alphaBuild), { version: "0.5.0-alpha.7", tag: "v0.5.0" }), /does not match/);
  const emptyNotesRoot = await mkdtemp(path.join(tmpdir(), "omarkie-no-notes-"));
  t.after(() => rm(emptyNotesRoot, { recursive: true, force: true }));
  await assert.rejects(bundleRelease(await assets(t, stableBuild), { version: "0.5.0", tag: "v0.5.0", root: emptyNotesRoot }), /Missing release notes/);
});

test("a corrupted, unlisted, duplicated or missing package fails the bundle", async t => {
  const corrupt = await assets(t, stableBuild);
  await writeFile(path.join(corrupt, "Omarkie-0.5.0-windows-x64-Setup.exe"), "tampered");
  await assert.rejects(bundleRelease(corrupt, { version: "0.5.0" }), /Checksum mismatch: Omarkie-0\.5\.0-windows-x64-Setup\.exe/);

  const unlisted = await assets(t, stableBuild, { "Omarkie-0.4.12-linux-x64.deb": "stale" });
  await assert.rejects(bundleRelease(unlisted, { version: "0.5.0" }), /missing from the checksums: Omarkie-0\.4\.12-linux-x64\.deb/);

  const twice = await assets(t, { ...stableBuild, "SHA256SUMS-extra.txt": ["omarkie-0.5.0-1-x86_64.pkg.tar.zst"] });
  await assert.rejects(bundleRelease(twice, { version: "0.5.0" }), /listed twice/);

  const noDeb = await assets(t, { ...stableBuild, "SHA256SUMS-linux-x64.txt": ["Omarkie-0.5.0-linux-x64.AppImage"] });
  await assert.rejects(bundleRelease(noDeb, { version: "0.5.0" }), /Debian package/);

  const anyArch = await assets(t, { ...stableBuild, "SHA256SUMS-arch.txt": ["omarkie-0.5.0-1-any.pkg.tar.zst"] });
  await assert.rejects(bundleRelease(anyArch, { version: "0.5.0" }), /Arch package/);

  const none = await assets(t, {});
  await assert.rejects(bundleRelease(none, { version: "0.5.0" }), /No per-platform/);
});
