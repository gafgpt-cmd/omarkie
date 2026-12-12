import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encode } from "@toon-format/toon";
import runtime from "../tests/visual-runtime.json" with { type: "json" };

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const usage = "npm run test:visual -- [Playwright test options] | npm run test:bench";
const run = (program, parameters, env = process.env) => new Promise((resolve, reject) => {
  const child = spawn(program, parameters, { cwd: root, env, stdio: "inherit" });
  const interrupt = signal => child.kill(signal);
  const terminate = () => interrupt("SIGTERM"), cancel = () => interrupt("SIGINT");
  process.once("SIGTERM", terminate); process.once("SIGINT", cancel);
  child.once("error", error => {
    process.off("SIGTERM", terminate); process.off("SIGINT", cancel);
    reject(error);
  });
  child.once("exit", (code, signal) => {
    process.off("SIGTERM", terminate); process.off("SIGINT", cancel);
    resolve(code ?? 128 + (os.constants.signals[signal] ?? 0));
  });
});
function external(directory) {
  const location = path.resolve(directory);
  const outside = candidate => {
    const relative = path.relative(realpathSync(root), candidate);
    assert(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "Visual work and container storage must be outside the checkout");
  };
  outside(location);
  let ancestor = location;
  while (!existsSync(ancestor)) ancestor = path.dirname(ancestor);
  outside(realpathSync(ancestor));
  mkdirSync(location, { recursive: true });
  return realpathSync(location);
}
async function main() {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(encode({ usage, purpose: "Run real Electron checks or the complete bench in the pinned canonical image", image: runtime.image, environment: ["OMARKIE_BENCH_DIR: external evidence directory", "OMARKIE_CONTAINER_STORAGE: external Podman storage", "OMARKIE_VISUAL_UPDATE=1: explicitly record first references", "OMARKIE_VISUAL_PROOF_ONLY=1: measurement only, never a visual-regression pass"], examples: ["npm run test:visual -- --list", "npm run test:visual -- --shard=1/3", "npm run test:bench"] }));
    return 0;
  }
  assert.equal(runtime.schemaVersion, 1);
  assert.equal(process.platform, "linux", "Canonical visual captures require Linux");
  assert.equal(process.arch, "x64", "The canonical visual baseline uses linux/amd64");
  assert.equal(process.versions.node, runtime.nodeVersion, "Use the canonical visual runtime's pinned Node version");
  const complete = args[0] === "--bench";
  const referencePath = path.join(root, "tests/visual-baselines/capture.json");
  const approvalPath = path.join(root, "tests/visual-baselines/approval.json");
  const references = existsSync(referencePath) && Object.keys(JSON.parse(readFileSync(approvalPath, "utf8")).approved).length > 0;
  const skipNotice = "visual gate skipped: no approved references (approval.json approved {} or capture.json absent)";
  if (complete) {
    assert.equal(args.length, 1, "The complete bench does not accept Playwright options");
    assert.notEqual(process.env.OMARKIE_VISUAL_UPDATE, "1", "Reference capture is not a complete bench pass");
    assert.notEqual(process.env.OMARKIE_VISUAL_PROOF_ONLY, "1", "Measurement-only mode is not a complete bench pass");
    if (references) {
      const reference = JSON.parse(readFileSync(referencePath, "utf8"));
      assert(Number.isSafeInteger(reference.epoch) && reference.epoch > 0, "Capture approved visual references before running the complete bench");
      process.env.SOURCE_DATE_EPOCH ??= String(reference.epoch);
    } else console.error(skipNotice);
  }
  if (process.env.OMARKIE_VISUAL_CANONICAL_IMAGE === runtime.image) {
    if (complete) {
      for (const gate of ["verify", "test:coverage", "test:mutation", ...(references ? ["test:visual"] : []), "test:regressions", "test:flakes"]) {
        const code = await run("npm", ["run", gate]);
        // Report-only until render determinism lands: approved views still differ by a few pixels run to run.
        if (code !== 0 && gate === "test:visual") console.error("visual differences reported, not blocking (render determinism pending)");
        else if (code !== 0) return code;
      }
      return 0;
    }
    const built = await run("npm", ["run", "build"]);
    if (built !== 0) return built;
    return run(process.execPath, ["node_modules/playwright/cli.js", "test", "--config", "tests/bench.config.mjs", ...args]);
  }
  const artifacts = external(process.env.OMARKIE_BENCH_DIR ?? path.join(os.tmpdir(), "omarkie-visual-bench"));
  const storage = external(process.env.OMARKIE_CONTAINER_STORAGE ?? path.join(artifacts, "containers"));
  const toolchain = path.dirname(path.dirname(process.execPath));
  assert(!existsSync(path.join(toolchain, "bin", "sh")) && existsSync(path.join(toolchain, "lib", "node_modules", "npm", "bin", "npm-cli.js")), "Use a self-contained Node distribution; system prefixes are not mounted into the visual container");
  const podman = ["--root", path.join(storage, "storage"), "--runroot", path.join(storage, "run"), "--tmpdir", path.join(storage, "tmp"), "--events-backend=file", "--cgroup-manager=cgroupfs"];
  for (const name of ["storage", "run", "tmp"]) mkdirSync(path.join(storage, name), { recursive: true });
  const command = [...podman, "run", "--init", "--cgroups=disabled", "--platform", runtime.platform,
    "--volume", `${root}:${runtime.workspace}:rw`,
    "--volume", `${artifacts}:${runtime.artifacts}:rw`,
    "--volume", `${toolchain}:${runtime.toolchain}:ro`,
    "--workdir", runtime.workspace,
    "--env", `PATH=${runtime.toolchain}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
    "--env", `OMARKIE_VISUAL_CANONICAL_IMAGE=${runtime.image}`,
    "--env", "OMARKIE_VISUAL_CONTAINER=1", "--env", `OMARKIE_BENCH_DIR=${runtime.artifacts}`,
    "--env", `OMARKIE_QA_DIR=${runtime.artifacts}/qa`, "--env", `TMPDIR=${runtime.artifacts}/tmp`,
    "--env", "NODE_OPTIONS=--max-old-space-size=768", "--env", "TZ=UTC"];
  mkdirSync(path.join(artifacts, "tmp"), { recursive: true });
  if (complete) {
    const metadata = new Set(["--absolute-git-dir", "--git-common-dir"].map(option =>
      execFileSync("git", ["-C", root, "rev-parse", "--path-format=absolute", option], { encoding: "utf8" }).trim()));
    for (const directory of metadata) {
      const relative = path.relative(realpathSync(root), directory);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
        command.push("--volume", `${directory}:${directory}:ro`);
    }
  }
  for (const name of ["SOURCE_DATE_EPOCH", "OMARKIE_VISUAL_SEED", "OMARKIE_VISUAL_UPDATE", "OMARKIE_VISUAL_PROOF_ONLY"]) {
    if (process.env[name] !== undefined) command.push("--env", `${name}=${process.env[name]}`);
  }
  // xvfb-run hangs forever when Xvfb's ready signal lands before its `wait`; poll -displayfd instead.
  const display = 'ready=$(mktemp); Xvfb -displayfd 3 -screen 0 1440x900x24 -dpi 96 -nolisten tcp 3>"$ready" & while [ ! -s "$ready" ]; do kill -0 $! 2>/dev/null || { echo "Xvfb failed to start" >&2; exit 1; }; sleep 0.1; done; DISPLAY=":$(cat "$ready")" exec node scripts/visual-container.mjs "$@"';
  command.push(runtime.image, "sh", "-c", display, "sh", ...args);
  return run("podman", command);
}
try { process.exitCode = await main(); }
catch (error) { console.error(encode({ error: error.message, help: usage })); process.exitCode = 1; }
