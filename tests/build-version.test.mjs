// Intent: the user's ask. Updates used to install as 0.4.0.r1001.g1c6fa8ee: the same 0.4.0 with a commit count and hash
// added to the end. Every update is now a plain three-part number, starting at 0.4.1, that rises by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pkg from "../package.json" with { type: "json" };
import { buildNumber, describeBuild } from "../scripts/build-version.mjs";

// Rule: whatever anyone types as the version in package.json, each commit of main has a plain number above the number of
// every commit before it, and a version typed above the last number is used as it stands.
// Every history up to six commits over versions below, at and above the start, at a digit's edge, and unusable.
test("every commit of main has a plain number above all numbers before it, whatever version was typed", () => {
  const typed = ["0.3.9", "0.4.0", "0.4.1", "0.4.9", "0.5.0", "1.0.0", "0.5.0-beta"];
  // Fixed-width text orders like the numbers do, without the comparison the build uses.
  const rank = version => version.split(".").map(part => part.padStart(4, "0")).join(".");
  let histories = 0;
  const grow = (written, before) => {
    for (const version of typed) {
      const history = [...written, version], number = buildNumber(history), told = history.join(", ");
      histories++;
      if (number === null) {
        assert.equal(before, null, `numbers stopped at ${told}`);
        assert.ok(["0.3.9", "0.4.0", "0.5.0-beta"].includes(version), `no number for ${told}`);
      } else {
        assert.match(number, /^\d+\.\d+\.\d+$/, told);
        assert.ok(rank(number) > rank(before ?? "0.4.0"), `${number} after ${before} for ${told}`);
        if (version !== "0.5.0-beta" && rank(version) > rank(before ?? "0.4.0")) assert.equal(number, version, told);
      }
      if (history.length < 6) grow(history, number);
    }
  };
  grow([], null);
  assert.equal(histories, 7 + 7 ** 2 + 7 ** 3 + 7 ** 4 + 7 ** 5 + 7 ** 6);
});

function checkout(t) {
  const root = mkdtempSync(path.join(tmpdir(), "omarkie-build-version-")), repo = path.join(root, "repo");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  const commit = (message, version) => {
    if (version) { writeFileSync(path.join(repo, "package.json"), JSON.stringify({ ...pkg, version }, null, 2)); git("add", "package.json"); }
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const publish = () => git("update-ref", "refs/remotes/origin/main", "main");
  // The test build number is passed even when empty: the release workflow sets it in the environment.
  const describe = (testBuild = "", cwd = repo) => describeBuild({ cwd, testBuild });
  return { root, repo, git, commit, publish, describe };
}

test("a build of main reads its number and commit from Git: 0.4.1 first, then one more per change", t => {
  const { git, commit, publish, describe } = checkout(t);
  const numbered = (message, version) => { commit(message, version); publish(); return describe().version; };
  commit("last counted build", "0.4.0"); publish();
  assert.throws(() => describe(), /is older than plain version numbers/);
  assert.equal(numbered("plain numbers", "0.4.1"), "0.4.1");
  assert.equal(describe().commit, git("rev-parse", "HEAD").slice(0, 12));
  assert.equal(numbered("a fix"), "0.4.2");
  // A merged branch is one change, however many commits it holds.
  git("switch", "-q", "-c", "feature"); commit("one"); commit("two");
  git("switch", "-q", "main"); git("merge", "-q", "--no-ff", "-m", "merge feature", "feature"); publish();
  assert.equal(describe().version, "0.4.3");
  assert.equal(numbered("a deliberate step", "0.5.0"), "0.5.0");
  assert.equal(numbered("the next fix"), "0.5.1");
  // An older commit keeps the number it was built with.
  git("switch", "-q", "--detach", "HEAD~3");
  assert.equal(describe().version, "0.4.2");
});

test("a commit outside main gets no update number, only a test build's below every update", t => {
  const { git, commit, publish, describe } = checkout(t);
  commit("plain numbers", "0.4.1"); publish();
  git("switch", "-q", "-c", "feature"); commit("not merged");
  assert.throws(() => describe(), /is not on origin\/main/);
  assert.throws(() => describe("0.4.2"), /is not on origin\/main/);
  assert.deepEqual(describe("812"), { version: "0.0.812", commit: git("rev-parse", "HEAD").slice(0, 12) });
  git("switch", "-q", "main");
  assert.equal(describe("812").version, "0.4.1", "a commit of main keeps its number");
});

test("a checkout that cannot count main's history stops instead of naming a build", t => {
  const { root, repo, commit, describe } = checkout(t);
  assert.throws(() => describe(), /git rev-parse HEAD failed/);
  commit("plain numbers", "0.4.1");
  assert.throws(() => describe(), /git rev-list .*origin\/main failed/s);
  commit("a fix");
  const shallow = path.join(root, "shallow");
  execFileSync("git", ["clone", "-q", "--depth", "1", pathToFileURL(repo).href, shallow], { stdio: "ignore" });
  assert.throws(() => describe("812", shallow), /the checkout is shallow/);
});

// Each package manager's own comparison, in the forms it lists: the last counted build, its first plain successor, a digit's
// edge, and a test build, which every update replaces.
const newer = (mark, release) => [[`0.4.1${release}`, `0.4.0${mark}r1001.g1c6fa8ee${release}`], [`0.4.10${release}`, `0.4.9${release}`], [`0.4.1${release}`, `0.0.812${release}`]];
const managers = {
  pacman: { pairs: newer(".", "-1"), sortsAbove: (a, b) => execFileSync("vercmp", [a, b], { encoding: "utf8" }).trim() === "1" },
  dpkg: { pairs: newer("+", ""), sortsAbove: (a, b) => { try { execFileSync("dpkg", ["--compare-versions", a, "gt", b]); return true; } catch (error) { if (error.status === 1) return false; throw error; } } },
  rpm: { pairs: newer("+", ""), sortsAbove: (a, b) => execFileSync("rpm", ["--eval", `%{lua: print(rpm.vercmp("${a}", "${b}"))}`], { encoding: "utf8" }).trim() === "1" },
};
for (const [name, { pairs, sortsAbove }] of Object.entries(managers)) test(`${name} installs each newer build over the older one`, t => {
  for (const [update, installed] of pairs) {
    try { assert.ok(sortsAbove(update, installed), `${update} must sort above ${installed}`); }
    catch (error) { if (error.code === "ENOENT") return t.skip(`${name} is not installed`); throw error; }
    assert.ok(!sortsAbove(installed, update), `${installed} must not sort above ${update}`);
  }
});
