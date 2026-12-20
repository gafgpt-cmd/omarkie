import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archPkgver, describeBuild } from "../scripts/arch-electron.mjs";

test("builds past the release tag get a pkgver pacman sorts as newer", t => {
  assert.equal(archPkgver("0.1.0", "v0.1.0-3-gdcb6c9e\n"), "0.1.0.r3.gdcb6c9e");
  const vercmp = (a, b) => Number(execFileSync("vercmp", [a, b], { encoding: "utf8" }));
  try { vercmp("1", "1"); } catch { return t.skip("vercmp (pacman) not installed"); }
  assert.equal(vercmp("0.1.0.r3.gdcb6c9e", "0.1.0"), 1);
  assert.equal(vercmp("0.1.0.r10.gaaaaaaa", "0.1.0.r3.gdcb6c9e"), 1);
  assert.equal(vercmp("0.1.1", "0.1.0.r10.gaaaaaaa"), 1);
});

// Intent: an installed Arch build of 9d622b4, a commit with 769 commits behind it, was named 0.4.0.r0.g9d622b4,
// so pacman and About read it as one more 0.4.0. A build that cannot count its commits or name its commit stops.
test("a zero, missing or unreadable commit count fails the build instead of naming it", () => {
  for (const describe of ["v0.4.0-0-g9d622b4", "9d622b4", "", "v0.4.0-769-g"])
    assert.throws(() => archPkgver("0.4.0", describe), /needs a commit count above zero and a commit hash/, JSON.stringify(describe));
});

test("a checkout whose commit count step fails fails the build", t => {
  const repo = mkdtempSync(join(tmpdir(), "omarkie-pkgver-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  try { execFileSync("git", ["-C", repo, "init", "-q"], { stdio: "ignore" }); } catch { return t.skip("git not installed"); }
  const cwd = process.cwd();
  process.chdir(repo);
  // A repository without commits: `git rev-list --count HEAD` exits with an error.
  try { assert.throws(() => describeBuild("0.4.0"), /git rev-list --count HEAD failed/); }
  finally { process.chdir(cwd); }
});

test("an unreleased version still identifies the source commit instead of claiming a plain release", t => {
  let revision;
  try { revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return t.skip("Source archive without Git metadata"); }
  const version = archPkgver("99999.0.0", describeBuild("99999.0.0"));
  assert.ok(version.endsWith(`.g${revision}`), version);
  assert.notEqual(version, "99999.0.0");
});

test("without a version tag, the commit count makes every newer build sort newer", t => {
  const git = args => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  let count;
  try { count = git(["rev-list", "--count", "HEAD"]); }
  catch { return t.skip("Source archive without Git metadata"); }
  if (git(["rev-parse", "--is-shallow-repository"]) === "true") return t.skip("Shallow checkout");
  const version = archPkgver("99999.0.0", describeBuild("99999.0.0"));
  assert.match(version, new RegExp(`^99999\\.0\\.0\\.r${count}\\.g[0-9a-f]+$`));
  const vercmp = (a, b) => Number(execFileSync("vercmp", [a, b], { encoding: "utf8" }));
  try { vercmp("1", "1"); } catch { return t.skip("vercmp (pacman) not installed"); }
  // A later commit with a lower-sorting hash must still upgrade.
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-228-g9d622b4"), archPkgver("0.4.0", "v0.4.0-227-gfe5084b")), 1);
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-1000-gaaaaaaa"), archPkgver("0.4.0", "v0.4.0-999-gfffffff")), 1);
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-228-g9d622b4"), "0.4.0.r0.gfe5084b"), 1);
});

test("a release tag does not reset the commit count", t => {
  const repo = mkdtempSync(join(tmpdir(), "omarkie-pkgver-"));
  const git = args => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try { git(["init", "-q"]); } catch { return t.skip("git not installed"); }
  const cwd = process.cwd();
  process.chdir(repo);
  try {
    for (const n of [1, 2, 3]) git(["commit", "-q", "--allow-empty", "-m", `c${n}`]);
    git(["tag", "v1.0.0", "HEAD~1"]);
    assert.equal(archPkgver("1.0.0", describeBuild("1.0.0")), `1.0.0.r3.g${git(["rev-parse", "--short", "HEAD"])}`);
    git(["tag", "-f", "v1.0.0", "HEAD"]);
    assert.equal(archPkgver("1.0.0", describeBuild("1.0.0")), `1.0.0.r3.g${git(["rev-parse", "--short", "HEAD"])}`);
  } finally { process.chdir(cwd); }
});
