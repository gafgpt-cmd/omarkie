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
const windows = ["Omarkie-0.3.0-windows-x64-Setup.exe", "Omarkie-0.3.0-windows-x64.zip"];
const build = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.3.0+r4.gabc1234-linux-x64.deb", "Omarkie-0.3.0+r4.gabc1234-linux-x64.AppImage", "omarkie-0.3.0+r4.gabc1234-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.3.0.r4.gabc1234-1-x86_64.pkg.tar.zst"],
  "SHA256SUMS-windows-x64.txt": windows,
};
const plain = {
  "SHA256SUMS-linux-x64.txt": ["Omarkie-0.3.0-linux-x64.deb", "Omarkie-0.3.0-linux-x64.AppImage", "omarkie-0.3.0-1.x86_64.rpm"],
  "SHA256SUMS-arch.txt": ["omarkie-0.3.0-1-x86_64.pkg.tar.zst"],
  "SHA256SUMS-windows-x64.txt": windows,
};

test("a main build merges every platform checksum into one verified SHA256SUMS.txt", async t => {
  const directory = await assets(t, build);
  const names = await bundleRelease(directory, { version: "0.3.0" });
  assert.equal(names.length, 6);
  const manifest = await readFile(path.join(directory, "SHA256SUMS.txt"), "utf8");
  const lines = manifest.trimEnd().split("\n");
  assert.equal(lines.length, 6);
  // sha256sum --check format: "<hash>  <name>", each hash matching the file on disk.
  for (const line of lines) {
    const [, hash, name] = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    assert.equal(sha(await readFile(path.join(directory, name))), hash, name);
  }
});

test("a tagged release manifest carries the commit-count asset names", async t => {
  const directory = await assets(t, build);
  await bundleRelease(directory, { version: "0.3.0", tag: "v0.3.0" });
  const manifest = await readFile(path.join(directory, "SHA256SUMS.txt"), "utf8");
  // A tagged release carries the commit count too, so pacman -U upgrades over every earlier build.
  assert.match(manifest, /^[0-9a-f]{64} [ *]Omarkie-0\.3\.0\+r[0-9]+\.g[0-9a-f]+-linux-x64\.deb$/m);
  assert.match(manifest, /^[0-9a-f]{64} [ *]omarkie-0\.3\.0\.r[0-9]+\.g[0-9a-f]+-[0-9]+-(any|x86_64)\.pkg\.tar\.zst$/m);
});

test("plain-version packages still bundle, tagged or not", async t => {
  await bundleRelease(await assets(t, plain), { version: "0.3.0", tag: "v0.3.0" });
  await bundleRelease(await assets(t, plain), { version: "0.3.0" });
});

test("a tag that does not match package.json is refused", async t => {
  const directory = await assets(t, build);
  await assert.rejects(bundleRelease(directory, { version: "0.3.0", tag: "v0.3.1" }), /does not match/);
});

test("a corrupted, unlisted, duplicated or missing package fails the bundle", async t => {
  const corrupt = await assets(t, build);
  await writeFile(path.join(corrupt, "Omarkie-0.3.0-windows-x64-Setup.exe"), "tampered");
  await assert.rejects(bundleRelease(corrupt, { version: "0.3.0" }), /Checksum mismatch: Omarkie-0\.3\.0-windows-x64-Setup\.exe/);

  const unlisted = await assets(t, build, { "Omarkie-0.2.9-linux-x64.deb": "stale" });
  await assert.rejects(bundleRelease(unlisted, { version: "0.3.0" }), /missing from the checksums: Omarkie-0\.2\.9-linux-x64\.deb/);

  const twice = await assets(t, { ...build, "SHA256SUMS-extra.txt": ["omarkie-0.3.0.r4.gabc1234-1-x86_64.pkg.tar.zst"] });
  await assert.rejects(bundleRelease(twice, { version: "0.3.0" }), /listed twice/);

  const noDeb = await assets(t, { ...build, "SHA256SUMS-linux-x64.txt": ["Omarkie-0.3.0+r4.gabc1234-linux-x64.AppImage"] });
  await assert.rejects(bundleRelease(noDeb, { version: "0.3.0" }), /Debian package/);

  const anyArch = await assets(t, { ...build, "SHA256SUMS-arch.txt": ["omarkie-0.3.0.r4.gabc1234-1-any.pkg.tar.zst"] });
  await assert.rejects(bundleRelease(anyArch, { version: "0.3.0" }), /Arch package/);

  const none = await assets(t, {});
  await assert.rejects(bundleRelease(none, { version: "0.3.0" }), /No per-platform/);
});
