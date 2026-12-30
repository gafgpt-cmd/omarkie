import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describeBuild, resolveAlphaCommit } from "./build-version.mjs";
import { loadReleaseNotes, validateReleaseNotes } from "./release-notes.mjs";

function readNotesAtCommit(cwd, sha, core, channel) {
  let raw;
  try {
    raw = execFileSync("git", ["show", `${sha}:release-notes/${core}.json`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (channel === "stable") {
      throw new Error(`Missing release-notes/${core}.json at commit ${sha.slice(0, 12)}: stable ${core} requires plain release notes.`, { cause: error });
    }
    return { version: core, items: [] };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in release-notes/${core}.json at ${sha.slice(0, 12)}: ${error.message}`, { cause: error });
  }
  return validateReleaseNotes(parsed, core);
}

export async function resolveRelease({
  cwd = process.cwd(),
  tag = "",
  promote = "",
  testBuild = "",
} = {}) {
  const cleanTag = (tag ?? "").trim();
  const cleanPromote = (promote ?? "").trim();

  if (cleanPromote) {
    const resolved = resolveAlphaCommit(cleanPromote, { cwd, releaseTag: cleanTag });
    readNotesAtCommit(cwd, resolved.sha, resolved.core, "stable");
    return {
      checkoutSha: resolved.sha,
      commit: resolved.commit,
      version: resolved.version,
      core: resolved.core,
      channel: "stable",
      releaseTag: cleanTag,
      promotedFrom: resolved.promotedFrom,
      testBuild: "",
    };
  }

  const build = describeBuild({ cwd, testBuild, releaseTag: cleanTag, promote: "" });
  const checkoutSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (build.channel === "stable") {
    await loadReleaseNotes({ version: build.version, core: build.core, channel: "stable", root: cwd });
  } else if (build.channel === "alpha") {
    await loadReleaseNotes({ version: build.version, core: build.core, channel: "alpha", root: cwd });
  }
  return {
    checkoutSha,
    commit: build.commit,
    version: build.version,
    core: build.core,
    channel: build.channel,
    releaseTag: cleanTag,
    promotedFrom: build.promotedFrom ?? "",
    testBuild: build.channel === "test" ? String(testBuild ?? "") : "",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const result = await resolveRelease({
    tag: flag("--tag") ?? process.env.RELEASE_TAG ?? "",
    promote: flag("--promote") ?? process.env.PROMOTE_ALPHA ?? "",
    testBuild: flag("--test-build") ?? process.env.OMARKIE_TEST_BUILD ?? "",
  });
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    const lines = [
      `checkout_sha=${result.checkoutSha}`,
      `commit=${result.commit}`,
      `version=${result.version}`,
      `core=${result.core}`,
      `channel=${result.channel}`,
      `release_tag=${result.releaseTag}`,
      `promoted_from=${result.promotedFrom}`,
      `test_build=${result.testBuild}`,
    ];
    appendFileSync(output, lines.join("\n") + "\n", "utf8");
  }
  console.log(JSON.stringify(result));
}
