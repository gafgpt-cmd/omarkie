import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseVersion } from "./build-version.mjs";

const CORE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ALLOWED_KEYS = new Set(["version", "items"]);
const RAW_COMMIT_RE = /^(?:feat|fix|chore|refactor|test|ci|docs|perf|build|style)(?:\([^)]*\))?!?:/i;
const ARCH_SUFFIX_RE = /\b\d+\.\d+\.\d+(?:alpha\.\d+)?-1\b/;
const HTML_TAG_RE = /<[a-z!/][^>]*>/i;

export function validateReleaseNotes(data, expectedVersion) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Release notes must be a JSON object with version and items.");
  }
  for (const key of Object.keys(data)) {
    if (!ALLOWED_KEYS.has(key)) throw new Error(`Unknown release notes field: ${key}`);
  }
  if (typeof data.version !== "string" || !CORE_RE.test(data.version)) {
    throw new Error(`Release notes version must be X.Y.Z, got ${String(data.version)}`);
  }
  if (expectedVersion && data.version !== expectedVersion) {
    throw new Error(`Release notes version ${data.version} does not match expected ${expectedVersion}`);
  }
  if (!Array.isArray(data.items) || data.items.length === 0 || data.items.length > 12) {
    throw new Error(`Release notes for ${data.version} must list 1 to 12 plain items.`);
  }
  const items = [];
  for (const raw of data.items) {
    if (typeof raw !== "string") throw new Error(`Release notes for ${data.version} contain a non-string item.`);
    const item = raw.trim();
    if (!item || item !== raw) throw new Error(`Release notes for ${data.version} contain an empty or padded item.`);
    if (item.includes("\n") || item.includes("\r")) throw new Error(`Release notes item must be one line: ${item}`);
    if (item.length > 200) throw new Error(`Release notes item exceeds 200 characters: ${item}`);
    if (RAW_COMMIT_RE.test(item)) throw new Error(`Release notes item must be plain language, not a commit title: ${item}`);
    if (ARCH_SUFFIX_RE.test(item)) throw new Error(`Release notes item must not include the Arch -1 package suffix: ${item}`);
    if (HTML_TAG_RE.test(item)) throw new Error(`Release notes item must be plain text, not HTML: ${item}`);
    items.push(item);
  }
  return { version: data.version, items };
}

export async function loadReleaseNotes({ version, core, channel = "alpha", root = process.cwd() } = {}) {
  const parsed = parseVersion(version ?? core);
  const target = core ?? parsed?.core;
  if (!target || !CORE_RE.test(target)) throw new Error(`Cannot load release notes for invalid version: ${String(version ?? core)}`);
  const file = path.join(root, "release-notes", `${target}.json`);
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      if (channel === "stable") {
        throw new Error(`Missing release notes: release-notes/${target}.json is required for stable ${version ?? target}.`, { cause: error });
      }
      return { version: target, items: [] };
    }
    throw error;
  }
  let parsedJson;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in release-notes/${target}.json: ${error.message}`, { cause: error });
  }
  return validateReleaseNotes(parsedJson, target);
}

export async function checkAllReleaseNotes(root = process.cwd()) {
  const dir = path.join(root, "release-notes");
  const files = (await readdir(dir)).filter(name => name.endsWith(".json")).sort();
  if (!files.length) throw new Error("release-notes/ contains no release notes files.");
  const loaded = [];
  for (const name of files) {
    const version = name.slice(0, -".json".length);
    if (!CORE_RE.test(version)) throw new Error(`Unexpected release notes filename: release-notes/${name}`);
    loaded.push(await loadReleaseNotes({ version, core: version, channel: "stable", root }));
  }
  return loaded;
}

export function renderReleaseNotes({ version, channel, promotedFrom = null, items = [] }) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Cannot render release notes for invalid version: ${String(version)}`);
  const resolvedChannel = channel || parsed.channel;
  const lines = [];
  if (resolvedChannel === "stable") {
    if (!items.length) throw new Error(`Stable ${version} requires at least one plain release note item.`);
    lines.push(`What's new in Omarkie ${parsed.version}:`, "");
    for (const item of items) lines.push(`- ${item}`);
    if (promotedFrom) lines.push("", `Promoted from tested alpha ${promotedFrom}.`);
  } else {
    lines.push(`Pre-release build of Omarkie toward ${parsed.core}.`);
    if (items.length) {
      lines.push("", "What's new so far:", "");
      for (const item of items) lines.push(`- ${item}`);
    }
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const flag = name => {
    const index = rest.indexOf(name);
    return index >= 0 ? rest[index + 1] : undefined;
  };
  if (command === "check") {
    const target = rest[0];
    if (target) {
      const notes = await loadReleaseNotes({ version: target, core: target, channel: "stable" });
      console.log(`ok release-notes/${notes.version}.json (${notes.items.length} items)`);
    } else {
      const all = await checkAllReleaseNotes();
      console.log(`ok ${all.length} release notes file(s): ${all.map(entry => entry.version).join(", ")}`);
    }
  } else if (command === "render") {
    const version = flag("--version");
    const channel = flag("--channel");
    const promotedFrom = flag("--promoted-from") || null;
    if (!version) throw new Error("usage: node scripts/release-notes.mjs render --version <v> [--channel stable|alpha] [--promoted-from <alpha>]");
    const parsed = parseVersion(version);
    if (!parsed) throw new Error(`Invalid version: ${version}`);
    const resolvedChannel = channel || parsed.channel;
    const { items } = await loadReleaseNotes({ version: parsed.version, core: parsed.core, channel: resolvedChannel });
    process.stdout.write(renderReleaseNotes({ version: parsed.version, channel: resolvedChannel, promotedFrom, items }));
  } else {
    throw new Error("usage: node scripts/release-notes.mjs <check [version] | render --version <v>>");
  }
}
