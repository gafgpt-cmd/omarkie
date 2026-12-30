import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeBuild, packageVersions, parseVersion } from "./build-version.mjs";
import { loadReleaseNotes, renderReleaseNotes } from "./release-notes.mjs";

// Merges every per-platform SHA256SUMS-*.txt into the one SHA256SUMS.txt a release ships, verifies
// each listed file, refuses unlisted packages, checks the Debian and Arch asset names for this version
// (Arch pkgver carries no hyphen, e.g. 0.5.0alpha.1, while stable is 0.5.0), and renders plain release notes.
const PACKAGE = /\.(?:deb|rpm|AppImage|pkg\.tar\.zst|exe|zip|dmg)$/;
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function bundleRelease(directory, { version, channel, tag, promotedFrom = null, root = REPO_ROOT } = {}) {
  if (!version) throw new Error("Release bundle needs the build version");
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Invalid release bundle version: ${version}`);
  const resolvedChannel = channel ?? parsed.channel;
  if (tag !== undefined) {
    if (resolvedChannel === "test") throw new Error(`Cannot publish a test build as release tag ${tag}`);
    if (tag !== `v${parsed.version}`) {
      throw new Error(`Release tag ${tag} does not match this commit's version v${parsed.version}`);
    }
  }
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
  const { arch: archPkgver } = packageVersions(parsed.version);
  const deb = new RegExp(`^Omarkie-${escape(parsed.version)}-linux-x64\\.deb$`);
  const arch = new RegExp(`^omarkie-${escape(archPkgver)}-\\d+-x86_64\\.pkg\\.tar\\.zst$`);
  if (![...sums.keys()].some(name => deb.test(name))) throw new Error(`Missing the Debian package the installer fetches for ${parsed.version}`);
  if (![...sums.keys()].some(name => arch.test(name))) throw new Error(`Missing the Arch package the installer fetches for ${parsed.version}`);
  if (resolvedChannel === "test") {
    await writeFile(path.join(directory, "RELEASE-NOTES.md"), `Test build ${parsed.version} (not for release).\n`, "utf8");
  } else {
    const { items } = await loadReleaseNotes({ version: parsed.version, core: parsed.core, channel: resolvedChannel, root });
    const markdown = renderReleaseNotes({ version: parsed.version, channel: resolvedChannel, promotedFrom, items });
    await writeFile(path.join(directory, "RELEASE-NOTES.md"), markdown, "utf8");
  }
  const manifest = [...sums].sort(([a], [b]) => a.localeCompare(b, "en")).map(([name, hash]) => `${hash}  ${name}`).join("\n") + "\n";
  await writeFile(path.join(directory, "SHA256SUMS.txt"), manifest);
  return [...sums.keys()].sort((a, b) => a.localeCompare(b, "en"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [directory, tag] = process.argv.slice(2);
  if (!directory) throw new Error("usage: node scripts/release-bundle.mjs <assets-dir> [release-tag]");
  const build = describeBuild({ releaseTag: tag || process.env.OMARKIE_RELEASE_TAG });
  for (const name of await bundleRelease(directory, {
    version: build.version,
    channel: build.channel,
    promotedFrom: build.promotedFrom,
    tag: tag || undefined,
  })) console.log(name);
}
