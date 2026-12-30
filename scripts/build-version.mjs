import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Alpha numbering begins at 0.5.0-alpha.1 so every alpha sorts above the earlier plain main builds (up to 0.4.12).
const FIRST_ALPHA_TARGET = "0.5.0";
const CORE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ALPHA_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-alpha\.([1-9]\d*)$/;
const TEST_RE = /^0\.0\.([1-9]\d*)$/;
const BREAKING_SUBJECT_RE = /^[a-z][a-z0-9-]*(?:\([^)]*\))?!:/i;
const BREAKING_FOOTER_RE = /^BREAKING[ -]CHANGE:/m;

const parseCore = version => {
  const match = CORE_RE.exec(version ?? "");
  return match ? match.slice(1).map(Number) : null;
};
const formatCore = ([major, minor, patch]) => `${major}.${minor}.${patch}`;
const compareCore = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
};
const nextPatch = ([major, minor, patch]) => [major, minor, patch + 1];
const nextMinor = ([major, minor]) => [major, minor + 1, 0];

export function parseVersion(text) {
  if (typeof text !== "string") return null;
  const core = parseCore(text);
  if (core) {
    const channel = TEST_RE.test(text) ? "test" : "stable";
    return { version: text, core: text, major: core[0], minor: core[1], patch: core[2], channel, alpha: null };
  }
  const alpha = ALPHA_RE.exec(text);
  if (alpha) {
    const [major, minor, patch, n] = alpha.slice(1).map(Number);
    return { version: text, core: `${major}.${minor}.${patch}`, major, minor, patch, channel: "alpha", alpha: n };
  }
  return null;
}

export function compareVersions(a, b) {
  const left = typeof a === "string" ? parseVersion(a) : a;
  const right = typeof b === "string" ? parseVersion(b) : b;
  if (!left || !right) throw new Error(`Cannot compare versions: ${String(a)} and ${String(b)}`);
  const coreOrder = compareCore([left.major, left.minor, left.patch], [right.major, right.minor, right.patch]);
  if (coreOrder !== 0) return coreOrder;
  if (left.alpha === right.alpha) return 0;
  if (left.alpha === null) return 1;
  if (right.alpha === null) return -1;
  return left.alpha > right.alpha ? 1 : -1;
}

// Package managers disagree on hyphens and separators for prereleases:
// - Arch libalpm (vercmp) rejects hyphens in pkgver and treats `_` or `~` before `alpha` as newer than the release,
//   whereas `0.5.0alpha.N` (no separator before the letters) sorts strictly below `0.5.0` and numerically by N.
// - Debian dpkg and RPM treat `~` as lower than everything, so `0.5.0~alpha.N` sorts strictly below `0.5.0`.
export function packageVersions(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Invalid version: ${String(version)}`);
  const tilde = parsed.channel === "alpha" ? `${parsed.core}~alpha.${parsed.alpha}` : parsed.version;
  const arch = parsed.channel === "alpha" ? `${parsed.core}alpha.${parsed.alpha}` : parsed.version;
  return { logical: parsed.version, core: parsed.core, arch, deb: tilde, rpm: tilde };
}

export function isBreakingCommit(message) {
  if (typeof message !== "string" || !message) return false;
  const [subject, ...rest] = message.split(/\r?\n/);
  return BREAKING_SUBJECT_RE.test(subject.trim()) || BREAKING_FOOTER_RE.test(rest.join("\n"));
}

// Walks first-parent commits of main (oldest first) and assigns each commit from the 0.5.0 cutover onward its alpha
// identity (`X.Y.Z-alpha.N`) targeting the next stable `X.Y.Z`.
// Each entry: `{ written?: string, breaking?: boolean, stableTags?: string[] }`.
export function planHistory(commits) {
  const floor = parseCore(FIRST_ALPHA_TARGET);
  let started = false, lastStable = null, target = null, alphaIndex = 0, breakingSinceStable = false;
  const plan = [];

  for (let index = 0; index < commits.length; index++) {
    const commit = commits[index] ?? {};
    const typed = parseCore(commit.written);
    const stableTags = [...new Set((commit.stableTags ?? []).filter(Boolean))];

    if (!started) {
      if (typed && compareCore(typed, floor) >= 0) {
        started = true;
        target = typed;
        alphaIndex = 1;
        breakingSinceStable = Boolean(commit.breaking);
      } else {
        for (const tag of stableTags) {
          const parsed = parseCore(tag);
          if (parsed && (!lastStable || compareCore(parsed, lastStable) > 0)) {
            lastStable = parsed;
            breakingSinceStable = false;
          }
        }
        plan.push(null);
        continue;
      }
    } else {
      if (commit.breaking) breakingSinceStable = true;
      let nextTarget = target;
      if (lastStable) {
        const minFromStable = breakingSinceStable ? nextMinor(lastStable) : nextPatch(lastStable);
        if (compareCore(minFromStable, nextTarget) > 0) nextTarget = minFromStable;
      }
      if (typed && compareCore(typed, nextTarget) > 0) nextTarget = typed;
      if (compareCore(nextTarget, target) > 0) {
        target = nextTarget;
        alphaIndex = 1;
      } else {
        alphaIndex += 1;
      }
    }

    const alphaTarget = formatCore(target);
    const alphaVersion = `${alphaTarget}-alpha.${alphaIndex}`;
    if (stableTags.length > 1) {
      throw new Error(`Multiple stable tags (${stableTags.map(tag => `v${tag}`).join(", ")}) point to ${alphaVersion}.`);
    }
    const stableTag = stableTags[0] ?? null;
    if (stableTag) {
      if (stableTag !== alphaTarget) {
        throw new Error(`Tag v${stableTag} does not match commit alpha ${alphaVersion} (expected v${alphaTarget}).`);
      }
      lastStable = parseCore(stableTag);
      breakingSinceStable = false;
    }

    plan.push({
      target: alphaTarget,
      alpha: alphaVersion,
      alphaIndex,
      promoted: Boolean(stableTag),
    });
  }

  return plan;
}

export function resolveBuildFromHistory(commits, index, { releaseTag = "", promote = "" } = {}) {
  const plan = planHistory(commits);
  const entry = plan[index];
  if (!entry) throw new Error("This commit is older than 0.5.0 alpha version numbers. Build a later commit of main.");

  const cleanTag = (releaseTag ?? "").trim();
  const cleanPromote = (promote ?? "").trim();

  if (cleanPromote) {
    const parsedPromote = parseVersion(cleanPromote);
    if (!parsedPromote || parsedPromote.channel !== "alpha") {
      throw new Error(`Invalid alpha version to promote: ${cleanPromote} (expected X.Y.Z-alpha.N).`);
    }
    if (entry.alpha !== cleanPromote) {
      throw new Error(`Cannot promote ${cleanPromote}: this commit is ${entry.alpha}, not ${cleanPromote}.`);
    }
    if (cleanTag && cleanTag !== `v${entry.target}`) {
      throw new Error(`Release tag ${cleanTag} does not match promoted stable v${entry.target} for ${cleanPromote}.`);
    }
    return {
      version: entry.target,
      core: entry.target,
      channel: "stable",
      alpha: entry.alpha,
      target: entry.target,
      promotedFrom: entry.alpha,
      packages: packageVersions(entry.target),
    };
  }

  if (cleanTag) {
    if (!cleanTag.startsWith("v")) throw new Error(`Release tag must start with v: ${cleanTag}`);
    const parsedTag = parseVersion(cleanTag.slice(1));
    if (!parsedTag || parsedTag.channel === "test") {
      throw new Error(`Invalid release tag: ${cleanTag} (expected vX.Y.Z or vX.Y.Z-alpha.N).`);
    }
    if (parsedTag.channel === "stable") {
      if (parsedTag.version !== entry.target) {
        throw new Error(`Release tag ${cleanTag} does not match this commit's alpha ${entry.alpha} (expected v${entry.target}).`);
      }
      return {
        version: entry.target,
        core: entry.target,
        channel: "stable",
        alpha: entry.alpha,
        target: entry.target,
        promotedFrom: entry.alpha,
        packages: packageVersions(entry.target),
      };
    }
    if (parsedTag.version !== entry.alpha) {
      throw new Error(`Release tag ${cleanTag} does not match this commit's alpha ${entry.alpha}.`);
    }
    return {
      version: entry.alpha,
      core: entry.target,
      channel: "alpha",
      alpha: entry.alpha,
      target: entry.target,
      promotedFrom: null,
      packages: packageVersions(entry.alpha),
    };
  }

  if (entry.promoted) {
    return {
      version: entry.target,
      core: entry.target,
      channel: "stable",
      alpha: entry.alpha,
      target: entry.target,
      promotedFrom: entry.alpha,
      packages: packageVersions(entry.target),
    };
  }

  return {
    version: entry.alpha,
    core: entry.target,
    channel: "alpha",
    alpha: entry.alpha,
    target: entry.target,
    promotedFrom: null,
    packages: packageVersions(entry.alpha),
  };
}

function createGit(cwd) {
  return (...args) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
    } catch (error) {
      throw new Error(`Cannot number this build: git ${args.join(" ")} failed. Build from a Git checkout with full history.\n${error.stderr?.trim() || error.message}`, { cause: error });
    }
  };
}

function readMainHistory(git, endRef) {
  const shas = git("rev-list", "--first-parent", "--reverse", endRef).split("\n").filter(Boolean);
  const changed = new Set(
    git("log", "-s", "--first-parent", "--diff-merges=first-parent", '-G"version"', "--format=%H", endRef, "--", "package.json")
      .split("\n")
      .filter(Boolean),
  );
  const rawMessages = git("log", "--first-parent", "--reverse", "--format=%H%x1f%B%x00", endRef);
  const breakingBySha = new Map();
  for (const record of rawMessages.split("\0")) {
    if (!record) continue;
    const sep = record.indexOf("\x1f");
    if (sep < 0) continue;
    breakingBySha.set(record.slice(0, sep).trim(), isBreakingCommit(record.slice(sep + 1)));
  }

  const rawTags = git("for-each-ref", "--format=%(refname:short)%09%(*objectname)%09%(objectname)", "refs/tags/v*");
  const stableTagsBySha = new Map();
  const tagToSha = new Map();
  for (const line of rawTags.split("\n").filter(Boolean)) {
    const [tagName, peeled, direct] = line.split("\t");
    const targetSha = peeled || direct;
    tagToSha.set(tagName, targetSha);
    const parsed = parseVersion(tagName.slice(1));
    if (parsed?.channel === "stable") {
      const list = stableTagsBySha.get(targetSha) ?? [];
      list.push(parsed.version);
      stableTagsBySha.set(targetSha, list);
    }
  }

  let version;
  const commits = shas.map(sha => {
    if (changed.has(sha)) version = JSON.parse(git("show", `${sha}:package.json`)).version;
    return {
      sha,
      written: version,
      breaking: breakingBySha.get(sha) ?? false,
      stableTags: stableTagsBySha.get(sha) ?? [],
    };
  });

  return { shas, commits, tagToSha };
}

// The version, channel and commit of a build of HEAD. Only origin/main has alpha/stable numbers: two branches of the
// same length would count to the same alpha. A test build from anywhere else takes OMARKIE_TEST_BUILD and is 0.0.<N>,
// below every real build, so the next update replaces it.
export function describeBuild({
  cwd = process.cwd(),
  testBuild = process.env.OMARKIE_TEST_BUILD,
  releaseTag = process.env.OMARKIE_RELEASE_TAG,
  promote = process.env.OMARKIE_PROMOTE,
} = {}) {
  const git = createGit(cwd);
  const head = git("rev-parse", "HEAD"), commit = head.slice(0, 12);
  // Missing older commits would shift every alpha number.
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("Cannot number this build: the checkout is shallow. Run git fetch --unshallow.");
  }
  const { shas, commits, tagToSha } = readMainHistory(git, "refs/remotes/origin/main");
  const at = shas.indexOf(head);
  const cleanTag = (releaseTag ?? "").trim();
  const cleanPromote = (promote ?? "").trim();

  if (at < 0) {
    if (cleanTag || cleanPromote) {
      throw new Error(`Cannot release ${cleanTag || cleanPromote}: ${commit} is not on origin/main.`);
    }
    if (/^[1-9]\d*$/.test(testBuild ?? "")) {
      const version = `0.0.${testBuild}`;
      return {
        version,
        core: version,
        channel: "test",
        alpha: null,
        target: version,
        promotedFrom: null,
        commit,
        packages: packageVersions(version),
      };
    }
    throw new Error(`Cannot number this build: ${commit} is not on origin/main. Fetch main and build it, or set OMARKIE_TEST_BUILD to a whole number you have not used for a 0.0.<number> test build.`);
  }

  if (cleanTag && tagToSha.has(cleanTag) && tagToSha.get(cleanTag) !== head) {
    throw new Error(`Release tag ${cleanTag} points to ${tagToSha.get(cleanTag).slice(0, 12)}, not checked-out commit ${commit}.`);
  }
  if (cleanPromote) {
    const alphaTag = `v${cleanPromote}`;
    if (tagToSha.has(alphaTag) && tagToSha.get(alphaTag) !== head) {
      throw new Error(`Alpha tag ${alphaTag} points to ${tagToSha.get(alphaTag).slice(0, 12)}, not checked-out commit ${commit}.`);
    }
  }

  // Validate only history up to HEAD so unrelated future commits/tags do not perturb an older commit's build,
  // while still detecting a stable tag already pointing elsewhere when promoting.
  const resolved = resolveBuildFromHistory(commits.slice(0, at + 1), at, { releaseTag: cleanTag, promote: cleanPromote });
  if (resolved.channel === "stable") {
    const stableTagName = `v${resolved.version}`;
    if (tagToSha.has(stableTagName) && tagToSha.get(stableTagName) !== head) {
      throw new Error(`Stable tag ${stableTagName} already points to ${tagToSha.get(stableTagName).slice(0, 12)}, not ${commit}.`);
    }
  }
  return { ...resolved, commit };
}

// Finds the exact commit of a tested alpha on origin/main so a stable promotion always builds that exact commit.
export function resolveAlphaCommit(alphaVersion, { cwd = process.cwd(), releaseTag = "" } = {}) {
  const parsed = parseVersion((alphaVersion ?? "").trim());
  if (!parsed || parsed.channel !== "alpha") {
    throw new Error(`Invalid alpha version to promote: ${String(alphaVersion)} (expected X.Y.Z-alpha.N).`);
  }
  const git = createGit(cwd);
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("Cannot resolve alpha commit: the checkout is shallow. Run git fetch --unshallow.");
  }
  const { shas, commits, tagToSha } = readMainHistory(git, "refs/remotes/origin/main");
  const plan = planHistory(commits);
  const index = plan.findIndex(entry => entry?.alpha === parsed.version);
  if (index < 0) {
    throw new Error(`Alpha ${parsed.version} was not found on origin/main.`);
  }
  const sha = shas[index], commit = sha.slice(0, 12);
  const alphaTag = `v${parsed.version}`;
  if (tagToSha.has(alphaTag) && tagToSha.get(alphaTag) !== sha) {
    throw new Error(`Alpha tag ${alphaTag} points to ${tagToSha.get(alphaTag).slice(0, 12)}, not ${commit}.`);
  }
  const stableTag = `v${parsed.core}`;
  const cleanTag = (releaseTag ?? "").trim();
  if (cleanTag && cleanTag !== stableTag) {
    throw new Error(`Release tag ${cleanTag} does not match promoted stable ${stableTag} for ${parsed.version}.`);
  }
  if (tagToSha.has(stableTag) && tagToSha.get(stableTag) !== sha) {
    throw new Error(`Stable tag ${stableTag} points to ${tagToSha.get(stableTag).slice(0, 12)}, not ${parsed.version} (${commit}).`);
  }
  return {
    sha,
    commit,
    version: parsed.core,
    core: parsed.core,
    channel: "stable",
    alpha: parsed.version,
    target: parsed.core,
    promotedFrom: parsed.version,
    tag: stableTag,
    packages: packageVersions(parsed.core),
  };
}

const escapeAttr = text => String(text)
  .replaceAll("&", "&amp;")
  .replaceAll('"', "&quot;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");

// The names dist/index.html carries for About. A page without the marks would ship as an unpackaged `dev` run.
export function stampBuild(html, { version, channel = "", commit = "", notes = [] }) {
  const serializedNotes = Array.isArray(notes) && notes.length ? JSON.stringify(notes) : "";
  const marks = [
    ["omarkie-build", "dev", version],
    ["omarkie-channel", "", channel],
    ["omarkie-commit", "", commit],
    ["omarkie-notes", "", serializedNotes],
  ];
  return marks.reduce((page, [name, blank, value]) => {
    const mark = `name="${name}" content="${blank}"`;
    if (!page.includes(mark)) throw new Error(`dist/index.html lacks <meta ${mark}>`);
    return page.replace(mark, `name="${name}" content="${escapeAttr(value)}"`);
  }, html);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const resolveAlpha = flag("--resolve-alpha");
  const releaseTag = flag("--tag");
  const promote = flag("--promote");
  if (resolveAlpha) {
    console.log(JSON.stringify(resolveAlphaCommit(resolveAlpha, { releaseTag })));
  } else {
    const build = describeBuild({
      ...(releaseTag !== undefined ? { releaseTag } : {}),
      ...(promote !== undefined ? { promote } : {}),
    });
    if (args.includes("--json")) console.log(JSON.stringify(build));
    else console.log(`${build.version} ${build.commit}`);
  }
}
