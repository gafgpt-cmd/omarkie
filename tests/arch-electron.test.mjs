import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { archPkgver, describeBuild } from "../scripts/arch-electron.mjs";

test("builds past the release tag get a pkgver pacman sorts as newer", t => {
  assert.equal(archPkgver("0.1.0", "v0.1.0-0-gdcb6c9e\n"), "0.1.0");
  assert.equal(archPkgver("0.1.0", "v0.1.0-3-gdcb6c9e\n"), "0.1.0.r3.gdcb6c9e");
  assert.equal(archPkgver("0.1.2", "v0.1.1-2-gabc1234"), "0.1.2.r2.gabc1234");
  assert.equal(archPkgver("0.1.2", "abc1234"), "0.1.2.r0.gabc1234");
  for (const describe of ["", "garbage"]) assert.equal(archPkgver("0.1.0", describe), "0.1.0");
  const vercmp = (a, b) => Number(execFileSync("vercmp", [a, b], { encoding: "utf8" }));
  try { vercmp("1", "1"); } catch { return t.skip("vercmp (pacman) not installed"); }
  assert.equal(vercmp("0.1.0.r3.gdcb6c9e", "0.1.0"), 1);
  assert.equal(vercmp("0.1.0.r10.gaaaaaaa", "0.1.0.r3.gdcb6c9e"), 1);
  assert.equal(vercmp("0.1.1", "0.1.0.r10.gaaaaaaa"), 1);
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
  // The air7 case: a later commit with a lower-sorting hash must still upgrade.
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-228-g9d622b4"), archPkgver("0.4.0", "v0.4.0-227-gfe5084b")), 1);
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-1000-gaaaaaaa"), archPkgver("0.4.0", "v0.4.0-999-gfffffff")), 1);
  assert.equal(vercmp(archPkgver("0.4.0", "v0.4.0-228-g9d622b4"), "0.4.0.r0.gfe5084b"), 1);
});
