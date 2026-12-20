import { execFileSync } from "node:child_process";

// pkgver of the Arch package: `<version>.r<N>.g<hash>`, N = total commit count of HEAD, tagged or not,
// so every later build sorts newer in pacman and `pacman -Q omarkie` names the build. About shows the same name.
// A build that cannot read N or the hash fails: a plain `<version>` or an `r0` name sorts below the builds
// already installed, so pacman would never replace them.
export function archPkgver(version, describe) {
  const match = /^v.+-([1-9]\d*)-g([0-9a-f]+)$/.exec(describe.trim());
  if (!match) throw new Error(`Cannot name the ${version} build from "${describe.trim()}": it needs a commit count above zero and a commit hash.`);
  return `${version}.r${match[1]}.g${match[2]}`;
}
// Needs full history: a shallow checkout counts only the fetched commits.
export function describeBuild(version) {
  const git = args => {
    try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
    catch (error) { throw new Error(`Cannot name the ${version} build: git ${args.join(" ")} failed. Build from a Git checkout with full history.\n${error.stderr?.trim() || error.message}`, { cause: error }); }
  };
  return `v${version}-${git(["rev-list", "--count", "HEAD"])}-g${git(["rev-parse", "--short", "HEAD"])}`;
}
