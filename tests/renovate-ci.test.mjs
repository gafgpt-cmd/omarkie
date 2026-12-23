import assert from "node:assert/strict";
import test from "node:test";
import { startMissingCi } from "../scripts/renovate-ci.mjs";

// Intent: a pull request Renovate opens merges only after the normal CI checks pass on it. GitHub holds the
// pull_request runs of Renovate's pushes for a person's approval, so the nightly workflow starts CI on each Renovate
// head commit that has none.
const repository = "example/omarkie";
const pull = (ref, sha, owner = repository) => ({ head: { ref, sha, repo: { full_name: owner } } });

function github(pulls, runs) {
  const calls = [];
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    if (route.startsWith(`/repos/${repository}/pulls?`)) return pulls;
    const sha = new RegExp(`^/repos/${repository}/actions/workflows/ci\\.yml/runs\\?head_sha=([0-9a-f]+)&`).exec(route)?.[1];
    if (method === "GET" && sha) return { total_count: runs[sha] ?? 0, workflow_runs: [] };
    if (method === "POST") return undefined;
    throw new Error(`unexpected ${method} ${route}`);
  };
  return { request, dispatched: () => calls.filter(call => call.method === "POST") };
}

test("CI starts once on each Renovate head commit without a run, and on nothing else", async () => {
  const lockFile = "5c8cb9f61a724f701f31660e9bdc3fb8b1b307e0", advisory = "9de77913a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const { request, dispatched } = github([
    pull("renovate/lock-file-maintenance", lockFile),
    pull("renovate/npm-qs-vulnerability", advisory),
    pull("fix/monkey-undo-original", "434c0305aabbccddeeff00112233445566778899"),
    pull("renovate/lock-file-maintenance", "3c32043d00112233445566778899aabbccddeeff", "someone/omarkie"),
  ], { [advisory]: 1 });
  assert.deepEqual(await startMissingCi(request, repository), ["renovate/lock-file-maintenance"]);
  assert.deepEqual(dispatched(), [{ method: "POST", route: `/repos/${repository}/actions/workflows/ci.yml/dispatches`, body: { ref: "renovate/lock-file-maintenance" } }]);
});
