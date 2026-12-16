import { execFileSync } from "node:child_process";

// pkgver of the Arch package: `<version>.r<N>.g<hash>`, N = total commit count of HEAD, tagged or not,
// so every later build sorts newer in pacman and `pacman -Q omarkie` names the build.
export function archPkgver(version, describe) {
  const match = /^v(.+)-(\d+)-g([0-9a-f]+)$/.exec(describe.trim());
  return match ? `${version}.r${match[2]}.g${match[3]}` : version;
}
// Needs full history: a shallow checkout counts only the fetched commits.
export function describeBuild(version) {
  const git = args => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try { return `v${version}-${git(["rev-list", "--count", "HEAD"])}-g${git(["rev-parse", "--short", "HEAD"])}`; }
  catch { return ""; }
}
