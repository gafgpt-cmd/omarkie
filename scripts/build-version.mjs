import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Every build before plain numbers was 0.4.0 plus a commit count and hash (or lower), so plain numbers start above it.
const BEFORE_PLAIN_NUMBERS = "0.4.0";
const parts = version => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version ?? "")?.slice(1).map(Number);
const above = (a, b) => { const at = a.findIndex((part, index) => part !== b[index]); return at >= 0 && a[at] > b[at]; };

// The number of the last commit in `written`: the version package.json holds at each commit of main, oldest first.
// Each commit takes that version when it is above the number before it, and otherwise the number before it plus one.
// So a deliberate 0.5.0 is typed once and counts on from there, and a forgotten, repeated or lowered version can
// neither reuse a number nor go back. Null when every commit is older than plain numbers.
export function buildNumber(written) {
  let number = parts(BEFORE_PLAIN_NUMBERS), started = false;
  for (const version of written) {
    const typed = parts(version);
    if (typed && above(typed, number)) { number = typed; started = true; }
    else if (started) number = [number[0], number[1], number[2] + 1];
  }
  return started ? number.join(".") : null;
}

// The version and commit of a build of HEAD. Only main has numbers: two branches of the same length would count to the
// same one. A test build from anywhere else takes OMARKIE_TEST_BUILD and is 0.0.<that>, below every main build, so the
// next update replaces it.
export function describeBuild({ cwd = process.cwd(), testBuild = process.env.OMARKIE_TEST_BUILD } = {}) {
  const git = (...args) => {
    try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim(); }
    catch (error) { throw new Error(`Cannot number this build: git ${args.join(" ")} failed. Build from a Git checkout with full history.\n${error.stderr?.trim() || error.message}`, { cause: error }); }
  };
  const head = git("rev-parse", "HEAD"), commit = head.slice(0, 12);
  // Missing older commits would shift every number.
  if (git("rev-parse", "--is-shallow-repository") === "true") throw new Error("Cannot number this build: the checkout is shallow. Run git fetch --unshallow.");
  const main = git("rev-list", "--first-parent", "--reverse", "refs/remotes/origin/main").split("\n"), at = main.indexOf(head);
  if (at < 0) {
    if (/^[1-9]\d*$/.test(testBuild ?? "")) return { version: `0.0.${testBuild}`, commit };
    throw new Error(`Cannot number this build: ${commit} is not on origin/main. Fetch main and build it, or set OMARKIE_TEST_BUILD to a whole number you have not used for a 0.0.<number> test build.`);
  }
  const changed = new Set(git("log", "-s", "--first-parent", "--diff-merges=first-parent", "-G\"version\"", "--format=%H", head, "--", "package.json").split("\n"));
  let version;
  const written = main.slice(0, at + 1).map(sha => changed.has(sha) ? version = JSON.parse(git("show", `${sha}:package.json`)).version : version);
  const number = buildNumber(written);
  if (!number) throw new Error(`Cannot number this build: ${commit} is older than plain version numbers. Build a later commit of main.`);
  return { version: number, commit };
}

// The names dist/index.html carries for About. A page without the marks would ship as an unpackaged `dev` run.
export function stampBuild(html, { version, commit }) {
  return [["omarkie-build", "dev", version], ["omarkie-commit", "", commit]].reduce((page, [name, blank, value]) => {
    const mark = `name="${name}" content="${blank}"`;
    if (!page.includes(mark)) throw new Error(`dist/index.html lacks <meta ${mark}>`);
    return page.replace(mark, `name="${name}" content="${value}"`);
  }, html);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version, commit } = describeBuild();
  console.log(`${version} ${commit}`);
}
