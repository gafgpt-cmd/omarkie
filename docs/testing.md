# Testing

## Start

- Install the Node version pinned in `tests/visual-runtime.json`.
- Run `npm ci`.
- Install Semgrep 1.187.0 in an isolated environment.
- Run `npm run lint` for types, ESLint, Knip, security and spec traceability, plus the security and regression-proof gate self-tests.
- Lint is a ratchet. Findings that predate the gate are counted in `scripts/eslint-suppressions.json` and `scripts/security-suppressions.json`; new ones fail. A recorded security count above what the scan finds also fails (`security.stale-suppression`).
- Fixing a counted finding: prune with `npx eslint --config scripts/eslint.config.mjs --prune-suppressions --suppressions-location scripts/eslint-suppressions.json .` or `node scripts/security.mjs suppress`.
- Knip reports unused exports and types as warnings only.
- Run `npm run verify` for the existing unit and desktop battery.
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
- `npm run test:mutation`: incremental Stryker PR scan, blocks PRs; full scan weekly.
- `npm run test:mutation:full`: complete core mutation run; also scheduled weekly.
- `npm run test:mutation:micro`: small mutation check while developing.
- Survivors (shared/ and src/) need an exact source fingerprint and an equivalence rationale.
- `npm run test:regressions`: named consumer assertions must fail on the real pre-fix parent and pass after the fix.
- `npm run test:flakes`: five consecutive executions; any inconsistent result fails.
- `--list` inventories proof cases only. It never counts as execution.

## Security and traceability

- Semgrep uses maintained JavaScript, TypeScript, React, Node, secrets and Electron rules.
- Metrics and version checks are disabled. Parser errors and timeouts fail closed.
- Security reports retain finding metadata, not matched secret text.
- Dependency audit findings fail the gate.
- `docs/spec-traceability.json` links original requirements to consumer assertions or explicit gaps.
- Skipped or todo tests (literal `skip`/`todo` option, `.skip`, `describe.skip`, `t.skip()`) do not count as trace evidence.
- A syntactic mapping check does not replace independent semantic review.
- Missing measurements, unapproved references and captain decisions are not green results.

## CI

- Required PR jobs cover the existing battery, strict static checks, coverage, regression proof and repeat runs. Mutation runs on PRs and blocks. Visual shards and the visual part of `test:bench` skip with a notice until `tests/visual-baselines/capture.json` exists (references pending approval in `approval.json`).
- Visual shards run on every PR but stay out of the required `checks` verdict until references are approved.
- Bench jobs use the same runner route as the other CI jobs (`CI_ROUTE_M`).
- Full mutation runs weekly and by manual dispatch.
- Artifacts preserve failures as well as successful evidence.
