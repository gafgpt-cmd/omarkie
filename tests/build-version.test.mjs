// Intent: the user asked omarkie to follow Infinitary's release style: every commit on main is an alpha
// X.Y.Z-alpha.N starting at 0.5.0-alpha.1, a stable X.Y.Z promotes one tested alpha from its exact commit,
// mismatched tags are refused, and Arch's -1 stays inside the Arch package name only.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pkg from "../package.json" with { type: "json" };
import {
  compareVersions,
  describeBuild,
  isBreakingCommit,
  packageVersions,
  parseVersion,
  planHistory,
  resolveAlphaCommit,
  resolveBuildFromHistory,
} from "../scripts/build-version.mjs";
import { resolveRelease } from "../scripts/resolve-release.mjs";

// Independent fixed-width rank for Omarkie versions (never calls compareVersions):
// stable X.Y.Z sorts directly above every X.Y.Z-alpha.N, and higher cores always sort above lower cores.
const rank = version => {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/.exec(version);
  assert.ok(m, `unexpected version shape: ${version}`);
  const core = m.slice(1, 4).map(part => part.padStart(4, "0")).join(".");
  const stage = m[4] ? `0.${m[4].padStart(4, "0")}` : "1.0000";
  return `${core}.${stage}`;
};

// Formal verification (bounded check) — Rule 1:
// For every history of up to 5 commits on main across normal commits, breaking commits, promoted stable tags,
// higher typed versions and lower/invalid typed versions, every alpha and promoted stable from 0.5.0 onward
// has a valid version strictly above every earlier version, and a promoted stable X.Y.Z builds only from a
// commit whose alpha targets X.Y.Z.
test("bounded check: every history of main commits stays strictly monotonic and refuses mismatched stable tags", () => {
  const actions = [
    { name: "plain", make: () => ({ written: undefined, breaking: false, stableTags: [] }) },
    { name: "breaking", make: () => ({ written: undefined, breaking: true, stableTags: [] }) },
    { name: "typed-0.5.0", make: () => ({ written: "0.5.0", breaking: false, stableTags: [] }) },
    { name: "typed-0.6.0", make: () => ({ written: "0.6.0", breaking: false, stableTags: [] }) },
    { name: "typed-bad", make: () => ({ written: "0.4.12", breaking: false, stableTags: [] }) },
    { name: "promote", promoteCurrent: true },
  ];
  let histories = 0;
  let checkedPromotions = 0;

  const grow = (commits, highestRank, started, lastStable, hadBreaking) => {
    for (const action of actions) {
      let commit;
      if (action.promoteCurrent) {
        if (!started) continue;
        // Probe what target this commit gets before tagging it as promoted stable.
        const probe = planHistory([...commits, { written: undefined, breaking: false, stableTags: [] }]);
        const target = probe.at(-1).target;
        commit = { written: undefined, breaking: false, stableTags: [target] };
      } else {
        commit = action.make();
      }
      const next = [...commits, commit];
      const plan = planHistory(next);
      const entry = plan.at(-1);
      histories++;

      if (entry === null) {
        assert.equal(started, false, "numbering must never stop once started");
      } else {
        assert.match(entry.alpha, /^\d+\.\d+\.\d+-alpha\.[1-9]\d*$/);
        assert.match(entry.target, /^\d+\.\d+\.\d+$/);
        assert.ok(rank(entry.alpha) > (highestRank ?? rank("0.4.12")), `${entry.alpha} must sort above ${highestRank ?? "0.4.12"}`);

        const nextBreaking = hadBreaking || Boolean(commit.breaking);
        if (lastStable) {
          const [maj, min, pat] = lastStable.split(".").map(Number);
          const expectedMin = nextBreaking ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
          assert.ok(rank(entry.target) >= rank(expectedMin), `${entry.target} must be at least ${expectedMin} after stable ${lastStable}`);
        }

        const built = resolveBuildFromHistory(next, next.length - 1);
        const emitted = built.version;
        assert.ok(!emitted.endsWith("-1"), `logical version must never carry -1: ${emitted}`);
        assert.ok(rank(emitted) > (highestRank ?? rank("0.4.12")), `${emitted} must sort above ${highestRank ?? "0.4.12"}`);

        if (entry.promoted) {
          assert.equal(built.channel, "stable");
          assert.equal(built.version, entry.target);
          assert.equal(built.promotedFrom, entry.alpha);
          assert.ok(rank(built.version) > rank(entry.alpha));
          checkedPromotions++;
        } else {
          assert.equal(built.channel, "alpha");
          assert.equal(built.version, entry.alpha);
          // A mismatched stable tag on this commit must always be refused.
          const [maj, min, pat] = entry.target.split(".").map(Number);
          const wrongStable = `v${maj}.${min}.${pat + 1}`;
          assert.throws(() => resolveBuildFromHistory(next, next.length - 1, { releaseTag: wrongStable }), /does not match/);
          const wrongAlpha = `v${entry.target}-alpha.${entry.alphaIndex + 1}`;
          assert.throws(() => resolveBuildFromHistory(next, next.length - 1, { releaseTag: wrongAlpha }), /does not match/);
        }

        const nextHighest = rank(emitted);
        const nextStable = entry.promoted ? entry.target : lastStable;
        const resetBreaking = entry.promoted ? false : nextBreaking;
        if (next.length < 5) grow(next, nextHighest, true, nextStable, resetBreaking);
        continue;
      }

      if (next.length < 5) grow(next, highestRank, false, lastStable, false);
    }
  };

  grow([], null, false, null, false);
  assert.ok(histories > 5000, `expected exhaustive search over 5-step histories, ran ${histories}`);
  assert.ok(checkedPromotions > 500, `expected many promoted stable histories, checked ${checkedPromotions}`);
});

test("breaking commit detection recognizes conventional ! and BREAKING CHANGE footers", () => {
  assert.equal(isBreakingCommit("feat!: drop old format"), true);
  assert.equal(isBreakingCommit("fix(editor)!: change anchor shape"), true);
  assert.equal(isBreakingCommit("feat(sync): new format\n\nBREAKING CHANGE: requires resync"), true);
  assert.equal(isBreakingCommit("feat(sync): new format\n\nBREAKING-CHANGE: requires resync"), true);
  assert.equal(isBreakingCommit("feat(about): show what is new"), false);
  assert.equal(isBreakingCommit("fix: keep breaking words in subject"), false);
});

// Formal verification (bounded check) — Rule 2:
// Every ordered pair across test builds, 0.4.12, 0.5.0 alphas (including multi-digit alpha.10),
// promoted stable 0.5.0, and the next patch/minor/major alphas preserves strict ordering in semver
// and in pacman (vercmp), dpkg, and rpm, while keeping Arch's -1 out of logical versions.
const orderedChain = [
  "0.0.1",
  "0.0.812",
  "0.4.12",
  "0.5.0-alpha.1",
  "0.5.0-alpha.2",
  "0.5.0-alpha.9",
  "0.5.0-alpha.10",
  "0.5.0",
  "0.5.1-alpha.1",
  "0.5.1-alpha.10",
  "0.5.1",
  "0.6.0-alpha.1",
  "0.6.0",
  "1.0.0-alpha.1",
  "1.0.0",
];

test("bounded check: semver and package version mappings preserve strict order with no -1 in logical versions", () => {
  for (const version of orderedChain) {
    const parsed = parseVersion(version);
    assert.ok(parsed, `should parse ${version}`);
    const mapped = packageVersions(version);
    assert.equal(mapped.logical, version);
    assert.ok(!mapped.logical.endsWith("-1"), `logical version must not carry -1: ${mapped.logical}`);
    assert.ok(!mapped.arch.includes("-"), `Arch pkgver must hold no hyphen: ${mapped.arch}`);
  }
  let pairs = 0;
  for (let i = 0; i < orderedChain.length; i++) {
    for (let j = i + 1; j < orderedChain.length; j++) {
      const older = orderedChain[i], newer = orderedChain[j];
      assert.equal(compareVersions(older, newer), -1, `${older} < ${newer}`);
      assert.equal(compareVersions(newer, older), 1, `${newer} > ${older}`);
      assert.ok(rank(older) < rank(newer), `independent rank ${older} < ${newer}`);
      pairs++;
    }
  }
  assert.equal(pairs, (orderedChain.length * (orderedChain.length - 1)) / 2);
});

const managerPairs = [];
for (let i = 0; i < orderedChain.length; i++) {
  for (let j = i + 1; j < orderedChain.length; j++) managerPairs.push([orderedChain[j], orderedChain[i]]);
}

const managers = {
  pacman: {
    format: version => `${packageVersions(version).arch}-1`,
    extra: [["0.5.0alpha.1-1", "0.4.0.r1001.g1c6fa8ee-1"]],
    sortsAbove: (a, b) => execFileSync("vercmp", [a, b], { encoding: "utf8" }).trim() === "1",
  },
  dpkg: {
    format: version => packageVersions(version).deb,
    extra: [["0.5.0~alpha.1", "0.4.0+r1001.g1c6fa8ee"]],
    sortsAbove: (a, b) => {
      try { execFileSync("dpkg", ["--compare-versions", a, "gt", b]); return true; }
      catch (error) { if (error.status === 1) return false; throw error; }
    },
  },
  rpm: {
    format: version => packageVersions(version).rpm,
    extra: [["0.5.0~alpha.1", "0.4.0+r1001.g1c6fa8ee"]],
    sortsAbove: (a, b) => execFileSync("rpm", ["--eval", `%{lua: print(rpm.vercmp("${a}", "${b}"))}`], { encoding: "utf8" }).trim() === "1",
  },
};

for (const [name, { format, extra, sortsAbove }] of Object.entries(managers)) {
  test(`${name} orders 0.4.12 < 0.5.0-alpha.1 < 0.5.0-alpha.10 < 0.5.0 < next alpha across all 105 pairs`, t => {
    const pairs = [...managerPairs.map(([update, installed]) => [format(update), format(installed)]), ...extra];
    for (const [update, installed] of pairs) {
      try { assert.ok(sortsAbove(update, installed), `${name}: ${update} must sort above ${installed}`); }
      catch (error) { if (error.code === "ENOENT") return t.skip(`${name} is not installed`); throw error; }
      assert.ok(!sortsAbove(installed, update), `${name}: ${installed} must not sort above ${update}`);
    }
  });
}

function checkout(t) {
  const root = mkdtempSync(path.join(tmpdir(), "omarkie-build-version-")), repo = path.join(root, "repo");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(repo);
  const git = (...args) => execFileSync(
    "git",
    ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  git("init", "-q", "-b", "main");
  const writeNotes = (version, items = ["Plain user-facing change."]) => {
    mkdirSync(path.join(repo, "release-notes"), { recursive: true });
    writeFileSync(path.join(repo, "release-notes", `${version}.json`), JSON.stringify({ version, items }, null, 2));
    git("add", `release-notes/${version}.json`);
  };
  const commit = (message, { version, notes } = {}) => {
    if (version) {
      writeFileSync(path.join(repo, "package.json"), JSON.stringify({ ...pkg, version }, null, 2));
      git("add", "package.json");
    }
    if (notes) writeNotes(notes.version, notes.items);
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const publish = () => git("update-ref", "refs/remotes/origin/main", "main");
  const describe = (options = {}, cwd = repo) => describeBuild({ cwd, testBuild: "", releaseTag: "", promote: "", ...options });
  return { root, repo, git, commit, publish, describe, writeNotes };
}

test("main builds produce 0.5.0-alpha.N, exact alpha promotion produces stable 0.5.0, then next alphas advance automatically", async t => {
  const { repo, git, commit, publish, describe } = checkout(t);
  commit("old release", { version: "0.4.0" });
  git("tag", "v0.4.0");
  commit("old plain build", { version: "0.4.1" });
  publish();
  assert.throws(() => describe(), /older than 0\.5\.0 alpha/);

  const c1 = commit("feat(release): start alpha cycle", { version: "0.5.0", notes: { version: "0.5.0" } });
  publish();
  assert.equal(describe().version, "0.5.0-alpha.1");
  assert.equal(describe().channel, "alpha");
  assert.equal(describe().packages.arch, "0.5.0alpha.1");
  assert.equal(describe().packages.deb, "0.5.0~alpha.1");
  assert.equal(describe().packages.rpm, "0.5.0~alpha.1");
  assert.equal(describe().commit, c1.slice(0, 12));

  commit("fix(editor): keep cursor position");
  publish();
  assert.equal(describe().version, "0.5.0-alpha.2");

  // A merged branch counts as one alpha on main.
  git("switch", "-q", "-c", "feature");
  commit("branch commit one");
  commit("branch commit two");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "feat(board): polish cards", "feature");
  const c3 = git("rev-parse", "HEAD");
  // Even if another commit lands on main while alpha.3 is being tested, promoting alpha.3 builds c3.
  const c4 = commit("fix(sidebar): extra commit after alpha.3");
  publish();
  assert.equal(describe().version, "0.5.0-alpha.4");

  const resolved = resolveAlphaCommit("0.5.0-alpha.3", { cwd: repo });
  assert.equal(resolved.sha, c3);
  assert.equal(resolved.version, "0.5.0");
  assert.equal(resolved.channel, "stable");
  assert.equal(resolved.promotedFrom, "0.5.0-alpha.3");

  // Promoting via resolveRelease returns c3 even when invoked from main at c4.
  const promoted = await resolveRelease({ cwd: repo, promote: "0.5.0-alpha.3" });
  assert.equal(promoted.checkoutSha, c3);
  assert.equal(promoted.version, "0.5.0");
  assert.equal(promoted.channel, "stable");
  assert.equal(promoted.promotedFrom, "0.5.0-alpha.3");

  // Tagging v0.5.0 on c3 promotes c3 to stable 0.5.0 and moves c4 automatically to 0.5.1-alpha.1 without editing package.json.
  git("tag", "v0.5.0", c3);
  assert.equal(describe().version, "0.5.1-alpha.1");
  assert.equal(describe().channel, "alpha");

  // Checking out c3 reports stable 0.5.0, and explicit alpha tag v0.5.0-alpha.3 on c3 still resolves alpha.
  git("switch", "-q", "--detach", c3);
  assert.equal(describe().version, "0.5.0");
  assert.equal(describe().channel, "stable");
  assert.equal(describe({ releaseTag: "v0.5.0" }).version, "0.5.0");
  assert.equal(describe({ releaseTag: "v0.5.0-alpha.3" }).version, "0.5.0-alpha.3");
  assert.equal(describe({ releaseTag: "v0.5.0-alpha.3" }).channel, "alpha");

  // A breaking change after v0.5.0 advances the alpha target to 0.6.0-alpha.1.
  git("switch", "-q", "main");
  assert.equal(git("rev-parse", "HEAD"), c4);
  commit("feat!: redesign sync file layout");
  publish();
  assert.equal(describe().version, "0.6.0-alpha.1");
  commit("fix(sync): follow-up after breaking change");
  publish();
  assert.equal(describe().version, "0.6.0-alpha.2");
});

test("mismatched tags, wrong commits, missing stable notes, non-main commits and shallow checkouts are refused", async t => {
  const { root, repo, git, commit, publish, describe } = checkout(t);
  const c1 = commit("feat: first alpha", { version: "0.5.0" });
  const c2 = commit("fix: second alpha");
  publish();

  // Mismatched tags on c2 (0.5.0-alpha.2) are refused before anything builds or publishes.
  assert.throws(() => describe({ releaseTag: "v0.5.1" }), /does not match/);
  assert.throws(() => describe({ releaseTag: "v0.5.0-alpha.1" }), /does not match/);
  assert.throws(() => describe({ releaseTag: "v0.5.0-1" }), /Invalid release tag/);
  assert.throws(() => describe({ promote: "0.5.0-alpha.1" }), /is 0\.5\.0-alpha\.2, not 0\.5\.0-alpha\.1/);
  assert.throws(() => describe({ promote: "0.5.0-alpha.2", releaseTag: "v0.5.1" }), /does not match promoted stable v0\.5\.0/);

  // Stable promotion without release-notes/0.5.0.json is refused by resolveRelease,
  // even when CI sets OMARKIE_PROMOTE / OMARKIE_RELEASE_TAG in the environment.
  const prevPromote = process.env.OMARKIE_PROMOTE;
  const prevTag = process.env.OMARKIE_RELEASE_TAG;
  process.env.OMARKIE_PROMOTE = "0.5.0-alpha.5";
  process.env.OMARKIE_RELEASE_TAG = "v0.5.0";
  try {
    await assert.rejects(resolveRelease({ cwd: repo, promote: "0.5.0-alpha.2" }), /Missing release-notes\/0\.5\.0\.json/);
    await assert.rejects(resolveRelease({ cwd: repo, tag: "v0.5.0" }), /Missing release notes/);
  } finally {
    if (prevPromote === undefined) delete process.env.OMARKIE_PROMOTE;
    else process.env.OMARKIE_PROMOTE = prevPromote;
    if (prevTag === undefined) delete process.env.OMARKIE_RELEASE_TAG;
    else process.env.OMARKIE_RELEASE_TAG = prevTag;
  }

  // A tag pointing to a different commit than the promoted alpha is refused.
  git("tag", "v0.5.0", c1);
  assert.throws(() => resolveAlphaCommit("0.5.0-alpha.2", { cwd: repo }), /was not found|points to/);
  git("tag", "-d", "v0.5.0");
  git("tag", "v0.5.0", c2);
  assert.throws(() => resolveAlphaCommit("0.5.0-alpha.1", { cwd: repo }), /points to/);
  git("tag", "-d", "v0.5.0");

  // Non-main commits cannot be tagged/promoted, and only take OMARKIE_TEST_BUILD for 0.0.N test builds.
  git("switch", "-q", "-c", "feature");
  commit("not merged");
  assert.throws(() => describe(), /is not on origin\/main/);
  assert.throws(() => describe({ releaseTag: "v0.5.0", testBuild: "812" }), /is not on origin\/main/);
  assert.throws(() => describe({ promote: "0.5.0-alpha.2", testBuild: "812" }), /is not on origin\/main/);
  assert.equal(describe({ testBuild: "812" }).version, "0.0.812");
  assert.equal(describe({ testBuild: "812" }).channel, "test");

  // Shallow checkout is refused.
  const shallow = path.join(root, "shallow");
  execFileSync("git", ["clone", "-q", "--depth", "1", pathToFileURL(repo).href, shallow], { stdio: "ignore" });
  assert.throws(() => describe({ testBuild: "812" }, shallow), /the checkout is shallow/);
});
