# Testing

## Start

- Install the Node version pinned in `tests/visual-runtime.json`.
- Run `npm ci`.
- Install Semgrep 1.187.0 in an isolated environment.
- Run `npm run lint` for types, ESLint, Knip, security and spec traceability, plus the security, regression-proof, mutation harness and targeted-verify self-tests and the regression manifest's fix-commit check.
- Lint is a ratchet. Findings that predate the gate are counted in `scripts/eslint-suppressions.json` and `scripts/security-suppressions.json`; new ones fail. A recorded security count above what the scan finds also fails (`security.stale-suppression`).
- Fixing a counted finding: prune with `npx eslint --config scripts/eslint.config.mjs --prune-suppressions --suppressions-location scripts/eslint-suppressions.json .` or `node scripts/security.mjs suppress`.
- Knip reports unused exports and types as warnings only.
- Run `npm run verify` for the existing unit and desktop battery.
- Run `npm run verify -- --changed origin/main` for the targeted set (the local no-mistakes `test` command):
  - always: `verify:steps` (locales, `tsc -b`, vite build, unit tests).
  - plus: steps the diff against the merge base reaches: named in the command, in the suite's import closure, a fixture it names, or its area (`glass-*-desktop` for `GlassLayer.tsx`).
  - an app module no step reaches climbs its importers to the nearest that map.
  - `package.json`, lockfile, or a still unreached runtime file (`src/App.tsx`, `electron/main.mjs`): full plan.
  - broad regression stays on CI (`npm run verify` shards); the no-mistakes CI step fixes failures there.
- Run `npm run test:bench` for verification, coverage, mutation, approved visuals, regression proof and five repeat runs.

## Isolation

- Synthetic vaults only. Never use a personal vault.
- Desktop tests launch the real Electron app through Playwright `_electron`.
- One desktop worker per job. No retries hiding failures.
- Keep evidence outside the checkout with `OMARKIE_BENCH_DIR`.
- Local canonical runs need rootless Podman and a self-contained Node distribution.
- `tests/visual-runtime.json` pins the image digest, architecture and Node version.
- The complete local bench mounts linked-worktree Git metadata read-only for parent-commit proof.

## Glass and Fold

- `npm run test:visual` compares approved references and runs axe on captured views.
- Projects cover ES/EN, every bundled theme, desktop/narrow layouts and 100%/200% zoom.
- First references require an explicit `SOURCE_DATE_EPOCH` and `OMARKIE_VISUAL_UPDATE=1`.
- Review raw captures before approving `tests/visual-baselines/approval.json`.
- Later comparisons reuse the captured epoch. Do not substitute the current date.
- `OMARKIE_VISUAL_PROOF_ONLY=1` measures actual UI without comparing references. It is not a visual-regression pass.
- Only active audio counters may be masked. Raw evidence stays unmasked.
- Recording stop, save, cancel, playback and persistence remain functional assertions.
- Fonts, colors, target sizes, focus, overflow and contrast remain audited.
- Physical refresh-rate claims require appropriate hardware evidence, not a software-rendered frame average.

## Core evidence

- `npm run test:properties`: deterministic fast-check properties.
- `npm run test:coverage`: c8 unit and real-desktop coverage, with per-module branch ratchets.
- Coverage baseline updates require a successful measured run. Never invent starting percentages.
- Renderer chunks build unminified and split onto each source's own text (`scripts/coverage-map.mjs`): exact function offsets, unrun stretches placed per source, tree-shaken code unrun. c8 gets no chunk source map.
- `npm run test:mutation`: incremental Stryker scan; CI usage in [Mutation](#mutation).
- `npm run test:mutation:full`: complete core mutation run.
- `npm run test:mutation:micro`: small mutation check while developing.
- Survivors (shared/ and src/) need a real test, an exact source fingerprint and equivalence rationale, or a known entry in the generated baseline ([Mutation](#mutation)).
- `npm run test:regressions`: named consumer assertions must fail on the real pre-fix parent and pass after the fix.
- Every fix in `tests/regression-manifest.json` names commits that are in main, or adds `"pr": <number>` for the pull request whose head keeps them after a squash merge. `node scripts/regression-proof.mjs --check-refs` checks this offline and reports `degraded` for what the checkout cannot prove; `--check-refs --remote` checks against GitHub; `--fetch-refs` fetches the named history before a run.
- `npm run test:flakes`: five consecutive executions; any inconsistent result fails.
- `--list` inventories proof cases only. It never counts as execution.

## Mutation

Stryker 10.1.1 with the official TAP runner over native `node:test` (`scripts/mutation.mjs`, `scripts/stryker.config.mjs`).

Local:

| Command | Scope |
| --- | --- |
| `npm run test:mutation` | incremental: reuses validated results, reruns changed mutants |
| `node scripts/mutation.mjs --pr --changed origin/main` | only mutated modules changed since the ref |
| `npm run test:mutation:full` | every core mutant, no reuse |
| `npm run test:mutation:micro` | `shared/study-sections.mjs` only, quick smoke |
| `node scripts/mutation.mjs --check` | prints the plan, runs nothing |
| `node scripts/mutation.mjs --write-baseline` | records the last unsharded full run's survivors as known |

- `OM_MUTATION_ARTIFACT_DIR`: evidence + sandboxes, must be outside the checkout (default: system temp).
- `OM_MUTATION_CONCURRENCY`: Stryker workers, 1-4 (default: CPUs - 1, max 4).
- `OM_MUTATION_BUDGET_MINUTES`: optional Stryker wall-clock budget. At the limit Stryker gets SIGINT, saves a partial incremental report and the run exits nonzero; rerun to resume (default: no budget).
- `OM_MUTATION_RESUME=1`: `--full` reuses saved incremental evidence instead of forcing every mutant, so repeated full runs converge (default: off, full reruns all).
- Priority: Stryker runs (`--pr`, `--full`, `--micro`) set nice 19 and, where `ionice` exists, the idle IO class; Stryker and its workers inherit both, so other host work keeps the CPU and disk. CI also starts the step with `nice -n 19`.
- Outputs: `plan.json`, `mutation.json`, `module-scores.json`, `survivors.json` (`unreviewed` = new, `known`, `resolved`).
- Gate: zero new survivors. A Survived/NoCoverage mutant passes only with an exemption in `docs/mutation-exemptions.json` or a known entry in `docs/mutation-baseline.json`.

Known-survivors baseline (`docs/mutation-baseline.json`):

- Generated from one unsharded full run; never hand-edited. No file = empty baseline: every survivor is new.
- Identity: module, mutator, replacement and the exact original text of the mutated span, with a count. Line and column are ignored, so edits elsewhere in a module keep its entries.
- A src/shared PR that adds no survivor passes; a new survivor, or more copies of a known one, fails.
- Killed known survivors print a refresh hint; they never fail the gate.
- Refresh after tests kill survivors or scope changes: `npm run test:mutation:full; node scripts/mutation.mjs --write-baseline` (`;`: the full run exits nonzero while survivors are unrecorded), then commit the file. One Stryker run at a time; check free RAM first.

GitHub (`.github/workflows/mutation.yml`):

- Runs only on the self-hosted runner carrying the label in the workflow's `runs-on`. `runs-on` is fixed: no hosted, Ubicloud or variable-routed fallback. No runner online = job queues.
- Pull requests touching `shared/**` or `src/**`: diff-scoped scan against the base branch.
- Manual: Actions > Mutation > Run workflow, mode `pr` (incremental, all modules) or `full`.
- No job container: steps run in the runner's own environment with Node 26.13.1 (`setup-node`). `npm ci` keeps the Electron download (`tests/fold-route.test.mjs` imports it).
- Job limit 180 min, one runner, no sharding. Stryker budget 150 min (`OM_MUTATION_BUDGET_MINUTES`); `full` sets `OM_MUTATION_RESUME=1`.
- A full run cut at the budget saves partial incremental evidence to the Actions cache (saved every attempt, newest restored). Dispatch `full` again to resume until it completes.
- Incremental evidence persists in the Actions cache; artifact `mutation-<mode>` keeps outputs 14 days.
- Fork PRs: repository setting Settings > Actions > General > "Require approval for all external contributors" must stay on, so the self-hosted runner never runs fork code before a maintainer approves it.

## Security and traceability

- Semgrep uses maintained JavaScript, TypeScript, React, Node, secrets and Electron rules.
- Metrics and version checks are disabled. Parser errors and timeouts fail closed.
- Security reports retain finding metadata, not matched secret text.
- Dependency audit findings outside the lint ratchet's recorded counts fail the gate.
- `docs/spec-traceability.json` links original requirements to consumer assertions or explicit gaps.
- Skipped or todo tests (literal `skip`/`todo` option, `.skip`, `describe.skip`, `t.skip()`) do not count as trace evidence.
- A syntactic mapping check does not replace independent semantic review.
- Missing measurements, unapproved references and captain decisions are not green results.

## CI

- Required PR jobs (`checks`): existing battery shards, strict static checks + mutation harness self-test (`bench-static`), and the deep bench (`bench-deep`).
- Mutation runs only in `mutation.yml` on the self-hosted mutation runner ([Mutation](#mutation)); hosted CI keeps just the harness self-test.
- `bench-deep` (coverage ratchet, sharded regressions with fix-ref fetch, sharded flakes) runs on every PR, main push, nightly and manual dispatch, and must pass for `checks`: a PR that would turn main red fails its own checks.
- New pushes cancel the in-progress run of the same PR; main runs are never cancelled.
- `detect-visual` gates `bench-visual`: visual shards and the visual part of `test:bench` skip with a notice until `tests/visual-baselines/capture.json` exists (references pending approval in `approval.json`). Visual shards stay out of the required `checks` verdict until references are approved.
- `bench-deep` prefers the heavy runner route (`CI_ROUTE_H`), falling back to `CI_ROUTE_M`; other hosted jobs use `CI_ROUTE_M`.
- Each battery shard resolves its own tools transitively across local imports (`verify.mjs --shard N/M --needs`): Pandoc, LibreOffice, poppler, Playwright `ffmpeg` (`recordVideo`), and Chromium install only on shards whose suites use them.
- With `CI=true`, a step that exits 0 but overruns its PERF budget retries once; functional failures never retry.
- Outside CI, `OMARKIE_VERIFY_PERF=report` prints PERF overruns without failing (the local no-mistakes `test` command sets it); `CI=true` ignores it and enforces every budget.
- `scripts/ci.Dockerfile` defines a pre-baked CI image, built by `ci-image.yml` (weekly, manual, or on change) to `ghcr.io/<owner>/omarkie-ci`.
- Artifacts preserve failures as well as successful evidence.
