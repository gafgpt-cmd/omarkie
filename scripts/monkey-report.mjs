#!/usr/bin/env node
// Files one GitHub issue per monkey crash a main push or nightly run saved (ci.yml `monkey-report`).
// node scripts/monkey-report.mjs --dir DIR
//   DIR: the run's monkey-crash-* artifacts, one folder per artifact, each holding the
//   <mode>-<seed>.json files tests/monkey-desktop.mjs writes on a failure.
// Env: GH_REPO, RUN_ID, RUN_URL, SHA, EVENT; gh signed in through GH_TOKEN.
// An open monkey-crash issue with the same title gets a comment instead, so a crash the nightly keeps finding stays one issue.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const LABEL = "monkey-crash";
// GitHub refuses an issue or comment body longer than this many characters.
const BODY_LIMIT = 65_536;
const PROBLEMS_LIMIT = 20_000;

const issueTitle = crash => `Monkey crash (${crash.mode}): ${crash.problems[0].split("\n")[0]}`.slice(0, 200);

// A fence longer than any backtick run in the text: typed Markdown can hold backticks and must not close it.
const fenced = text => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(run => run[0].length + 1)));
  return `${fence}text\n${text}\n${fence}`;
};

// links: { artifact, run, sha, event }. Over the limit, the steps furthest from the failure go first; the artifact keeps all.
export function issueBody(crash, links) {
  const problems = crash.problems.join("\n");
  const compose = cut => {
    const steps = crash.steps.slice(cut);
    return [
      `The seeded monkey (\`tests/monkey-desktop.mjs\`) failed in ${crash.mode} mode on a ${links.event} run at ${links.sha}.`,
      "",
      `- Saved input, every step with its exact typed text: [${path.basename(crash.file)} in this artifact](${links.artifact})`,
      `- Run: ${links.run}`,
      `- Seed ${crash.seed}, path ${crash.path}, after ${crash.shrinks} shrink(s)`,
      "",
      `Replay at ${links.sha} after \`npm ci && npm run build\`:`,
      "",
      fenced(crash.replay),
      "",
      "Problems:",
      "",
      fenced(problems.length > PROBLEMS_LIMIT ? `${problems.slice(0, PROBLEMS_LIMIT)}\n[cut at ${PROBLEMS_LIMIT} characters; the artifact holds all]` : problems),
      "",
      `<details><summary>${cut ? `Last ${steps.length} of ${crash.steps.length} steps (the artifact holds all)` : `All ${steps.length} steps`}</summary>`,
      "",
      fenced(steps.join("\n")),
      "",
      "</details>",
      "",
      "Once fixed, this replay becomes a case in `tests/regression-manifest.json`:",
      "",
      fenced(JSON.stringify(crash.regressionCase, null, 2)),
      "",
    ].join("\n");
  };
  let cut = 0, body = compose(cut);
  while (body.length > BODY_LIMIT && cut < crash.steps.length) {
    cut = Math.min(crash.steps.length, cut + Math.ceil((body.length - BODY_LIMIT) / 40) + 1);
    body = compose(cut);
  }
  return body;
}

// download-artifact creates no folder when no artifact matched: then nothing crashed.
function readCrashes(dir, artifacts) {
  const crashes = [];
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const artifact = artifacts.get(name);
    if (!artifact) throw new Error(`monkey-report: ${name} is not an artifact of this run`);
    for (const file of readdirSync(path.join(dir, name)).filter(file => file.endsWith(".json")).sort())
      crashes.push({ crash: { ...JSON.parse(readFileSync(path.join(dir, name, file), "utf8")), file }, artifact });
  }
  return crashes;
}

// gh(args, stdin) runs the gh CLI and returns its stdout. Two crashes with one title in a run make one issue and a comment on it.
export function report({ dir, repo, runId, run, sha, event }, gh) {
  const pages = JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`]));
  const artifacts = new Map(pages.flatMap(page => page.artifacts).map(artifact => [artifact.name, `${run}/artifacts/${artifact.id}`]));
  const crashes = readCrashes(dir, artifacts);
  if (!crashes.length) { console.log("monkey-report: no saved monkey crash in this run"); return; }
  gh(["label", "create", LABEL, "--color", "B60205", "--description", "The seeded monkey crashed the app on main or nightly", "--force"]);
  const open = JSON.parse(gh(["issue", "list", "--label", LABEL, "--state", "open", "--limit", "200", "--json", "number,title"]));
  const numbers = new Map(open.map(issue => [issue.title, String(issue.number)]));
  for (const { crash, artifact } of crashes) {
    const title = issueTitle(crash), body = issueBody(crash, { artifact, run, sha, event });
    if (numbers.has(title)) {
      gh(["issue", "comment", numbers.get(title), "--body-file", "-"], body);
      console.log(`monkey-report: commented on #${numbers.get(title)} (${title})`);
    } else {
      const url = gh(["issue", "create", "--title", title, "--label", LABEL, "--body-file", "-"], body).trim();
      numbers.set(title, url.split("/").pop());
      console.log(`monkey-report: opened ${url}`);
    }
  }
}

function main() {
  const { values } = parseArgs({ options: { dir: { type: "string" } } });
  const { GH_REPO: repo, RUN_ID: runId, RUN_URL: run, SHA: sha, EVENT: event } = process.env;
  if (!values.dir || !repo || !runId || !run || !sha || !event) throw new Error("monkey-report: needs --dir and GH_REPO, RUN_ID, RUN_URL, SHA, EVENT");
  report({ dir: values.dir, repo, runId, run, sha, event }, (args, input) => execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
