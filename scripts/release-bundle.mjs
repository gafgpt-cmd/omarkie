import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Merges every per-platform SHA256SUMS-*.txt into the one SHA256SUMS.txt a release ships, verifies
// each listed file, refuses unlisted packages, and checks the asset names the dotfiles installer
// (scripts/omarkie-install.sh) fetches: Omarkie-<version>+r<N>.g<hash>-linux-x64.deb and
// omarkie-<version>.r<N>.g<hash>-<rel>-x86_64.pkg.tar.zst, tagged or not (scripts/arch-electron.mjs).
const PACKAGE = /\.(?:deb|rpm|AppImage|pkg\.tar\.zst|exe|zip|dmg)$/;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function bundleRelease(directory, { version, tag } = {}) {
  if (!version) throw new Error("Release bundle needs the package version");
  if (tag !== undefined && tag !== `v${version}`) throw new Error(`Release tag ${tag} does not match package version v${version}`);
  const files = await readdir(directory), sums = new Map();
  const parts = files.filter(name => /^SHA256SUMS-.+\.txt$/.test(name)).sort();
  if (!parts.length) throw new Error("No per-platform SHA256SUMS-*.txt files to merge");
  for (const part of parts) {
    for (const line of (await readFile(path.join(directory, part), "utf8")).split(/\r?\n/).filter(Boolean)) {
      const entry = /^([a-f0-9]{64}) [ *]([^/\\]+)$/.exec(line);
      if (!entry) throw new Error(`Invalid checksum line in ${part}: ${line}`);
      if (sums.has(entry[2])) throw new Error(`${entry[2]} is listed twice`);
      sums.set(entry[2], entry[1]);
    }
  }
  for (const [name, hash] of sums) {
    const actual = createHash("sha256").update(await readFile(path.join(directory, name))).digest("hex");
    if (actual !== hash) throw new Error(`Checksum mismatch: ${name}`);
  }
  const unlisted = files.filter(name => PACKAGE.test(name) && !sums.has(name));
  if (unlisted.length) throw new Error(`Packages missing from the checksums: ${unlisted.join(", ")}`);
  // Every build, tagged or not, carries r<N>.g<hash>; a plain version is still accepted.
  const past = separator => `(?:\\${separator}r\\d+\\.g[0-9a-f]+)?`;
  const deb = new RegExp(`^Omarkie-${escape(version)}${past("+")}-linux-x64\\.deb$`);
  const arch = new RegExp(`^omarkie-${escape(version)}${past(".")}-\\d+-x86_64\\.pkg\\.tar\\.zst$`);
  if (![...sums.keys()].some(name => deb.test(name))) throw new Error(`Missing the Debian package the installer fetches for ${version}`);
  if (![...sums.keys()].some(name => arch.test(name))) throw new Error(`Missing the Arch package the installer fetches for ${version}`);
  const manifest = [...sums].sort(([a], [b]) => a.localeCompare(b, "en")).map(([name, hash]) => `${hash}  ${name}`).join("\n") + "\n";
  await writeFile(path.join(directory, "SHA256SUMS.txt"), manifest);
  return [...sums.keys()].sort((a, b) => a.localeCompare(b, "en"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [directory, tag] = process.argv.slice(2);
  if (!directory) throw new Error("usage: node scripts/release-bundle.mjs <assets-dir> [release-tag]");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  for (const name of await bundleRelease(directory, { version: pkg.version, tag: tag || undefined })) console.log(name);
}
