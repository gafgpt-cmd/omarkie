// Starts CI (ci.yml) on the head commit of each open Renovate pull request that has no CI run yet.
// Renovate pushes with the workflow token (.github/workflows/renovate.yml), and GitHub holds the pull_request runs of
// such a push until a person approves them. A workflow_dispatch run starts at once. Renovate waits for its check runs
// before it merges; main's ruleset never counts a dispatched run's checks, so ci.yml's checks job also posts its
// verdict as the commit status `checks`, which the ruleset requires.
import { fileURLToPath } from "node:url";

const WORKFLOW = "ci.yml";

// `request(method, route, body)` answers with the parsed GitHub REST response. Returns the branches it started CI on.
export async function startMissingCi(request, repository) {
  const started = [];
  const pulls = await request("GET", `/repos/${repository}/pulls?state=open&per_page=100`);
  for (const pull of pulls) {
    // A fork's branch is not a ref of this repository, so CI could not be dispatched on it.
    if (!pull.head.ref.startsWith("renovate/") || pull.head.repo?.full_name !== repository) continue;
    const runs = await request("GET", `/repos/${repository}/actions/workflows/${WORKFLOW}/runs?head_sha=${pull.head.sha}&per_page=1`);
    // Any earlier run on this commit counts, failed or cancelled too: a failing update waits for a person, not a rerun.
    if (runs.total_count > 0) continue;
    await request("POST", `/repos/${repository}/actions/workflows/${WORKFLOW}/dispatches`, { ref: pull.head.ref });
    started.push(pull.head.ref);
  }
  return started;
}

async function main() {
  const { GH_TOKEN, GITHUB_API_URL = "https://api.github.com", GITHUB_REPOSITORY } = process.env;
  if (!GH_TOKEN || !GITHUB_REPOSITORY) throw new Error("GH_TOKEN and GITHUB_REPOSITORY are required");
  const request = async (method, route, body) => {
    const response = await fetch(`${GITHUB_API_URL}${route}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${GH_TOKEN}`,
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  };
  const started = await startMissingCi(request, GITHUB_REPOSITORY);
  console.log(started.length ? `Started CI on ${started.join(", ")}` : "Every open Renovate pull request already has a CI run");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
