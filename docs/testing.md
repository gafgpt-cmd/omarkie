# Testing

## Start

- Install the Node version pinned in `tests/visual-runtime.json`.
- Run `npm ci`.
- Install Semgrep 1.187.0 in an isolated environment.
- Run `npm run lint` for types, ESLint, Knip, security and spec traceability, plus the security, regression-proof, mutation harness and targeted-verify self-tests and the regression manifest's fix-commit and test-name checks.
- Lint is a ratchet. Findings that predate the gate are counted in `scripts/eslint-suppressions.json` and `scripts/security-suppressions.json`; new ones fail. A recorded security count above what the scan finds also fails (`security.stale-suppression`).
- An npm advisory is counted in `scripts/security-suppressions.json` only when no patched version fits the dependency tree and review shows the locked version lacks the vulnerable code; the commit that adds the count records that review.
- Fixing a counted finding: prune with `npx eslint --config scripts/eslint.config.mjs --prune-suppressions --suppressions-location scripts/eslint-suppressions.json .` or `node scripts/security.mjs suppress`.
- Knip reports unused exports and types as warnings only.
- Run `npm run verify` for the existing unit and desktop battery.
- Local runs fan out (no `--shard`, plain or `--changed`):
  - build steps first (they write `dist/`), then `node -e "require('electron')"` once when a remaining step uses Electron, then the rest in N shards at once.
  - timing-budget suites (importing `tests/frame-cadence.mjs` or `tests/perf-budgets.json`, an `assert` naming a `budget`/`p95`, bounding an `elapsed` time or reporting a measured `${…} ms`, or a `budget(` helper) run alone after the shards (`[solo]`): budgets only hold uncontended.
  - shard Xvfb runs `-noreset`: a reset recompiles the keymap into `/tmp` and a full `/tmp` kills the display; a display that dies fails its shard as `Xvfb`.
  - N: half the cores, capped by free memory (1.5 GiB per shard). Override: `--parallel N` or `OMARKIE_VERIFY_PARALLEL=N`. `--parallel 1` = old serial run.
  - `CI=true` defaults to 1; `--shard N/M` always runs one shard serially.
  - per shard: own `TMPDIR` (`$TMPDIR/omvXXXXXX`: Electron profiles, singleton lock, scratch; kept short for the Unix socket path limit), own Xvfb display + X cookie when `OMARKIE_TEST_DISPLAY` is set, own log under `$TMPDIR/omarkie-verify-*/shard-K/verify.log`.
  - console lines carry `[K/N]`; one merged PASS/FAIL, each failure tagged `[shard K/N]`.
  - a passing shard's scratch is removed; a failing shard's stays for inspection.
  - host lock (`scripts/verify-lock.mjs`, `/tmp/omarkie-electron.lock`, override `OMARKIE_ELECTRON_LOCK`): every worktree and gate on the machine shares it, so no wrapper is needed.
    - taken per step, not per run: runs in several checkouts go side by side, and a new run gets in between two steps of a running one.
    - a build step or a shard's step takes one of N host slots: half the cores, capped by total memory (1.5 GiB per slot): 4 on 8 cores, 6 on 12. Override `OMARKIE_VERIFY_SLOTS=N`.
    - each step of the solo lane or of a serial run holds the host alone; steps that arrive meanwhile queue behind it.
    - one checkout runs one verify at a time: a second build would rewrite the `dist/` the first run's suites load.
    - waiting prints one line and has no time limit: it is a queue, never a failure. `OMARKIE_VERIFY_LOCK_SECONDS=N` sets a limit, which fails as step `lock`.
    - `--shard N/M` and `CI=true` skip it: CI takes the same files with `flock(1)`, so a CI shard on the machine runs alone. A run already inside a `flock` on it runs under that lock instead of waiting on itself, and other runs wait for all of it.
  - shards contend for CPU, so steps in parallel shards skip the per-step PERF wall budget; the solo lane, `--parallel 1`, `--shard N/M` and CI enforce it. In-test timing asserts always run.
- Hang watchdog (every run, CI too): a step that printed `PASS` and stays silent and alive 300 s fails as `hung after PASS`, lists every process with its type, ends its tree. A desktop suite whose app is still closing after 10 s logs which waits on quit never ended (file watcher, index worker, Glass storage…). Override `OMARKIE_VERIFY_EXIT_GRACE_SECONDS=N`.
- Run `npm run verify -- --changed origin/main` for the targeted set:
  - always: `verify:steps` (locales, `tsc -b`, vite build, unit tests).
  - plus: steps the diff against the merge base reaches: named in the command, in the suite's import closure, a fixture it names, or its area (`glass-*-desktop` for `GlassLayer.tsx`).
  - an app module no step reaches climbs its importers to the nearest that map.
  - locale fragment (`shared/locales/<lang>/*.json`): app files using a changed key (plural suffix dropped) map as above; suites naming a changed key or value run.
  - `package.json` / lockfile: app files and suites importing a changed package; a lockfile entry counts for each direct dependency pulling it in. `scripts` outside the `build` chain feed only the core chain.
  - TypeScript declarations (`*.d.ts`, `*.d.mts`) map through any runtime sibling (or core `tsc -b` when standalone); `tsconfig.json` `include`/`exclude` edits and `native/` sources run core.
  - full plan: a still unreached runtime file (`src/App.tsx`), a locale key no file names, any other `tsconfig.json` field, a `build` chain script, any other `package.json` field, a package the root build entries (`vite*.config.ts`, `index.html`) import, and the files that change how every CI shard sets up or runs (`.github/workflows/ci.yml`, `scripts/verify*.mjs`, `scripts/install-*.sh`, `.nvmrc`, `.npmrc`).
- Before a push, run `npm run lint`, `ci-axi preflight` and the no-mistakes `test` command once each ([commands](../CONTRIBUTING.md#make-a-change)). That command adds `--targeted-only` to the line above:
  - the build steps, without the other unit test files.
  - unit test files: each touched one, and each that imports or names a touched file.
  - suites: every touched one, plus for each other touched file the 3 nearest of those it reaches: most words shared with its name, then the shortest recorded time.
  - never widens to the full plan. Docs, or tooling no test names, run nothing.
  - its first line names how many it picked. CI runs every suite the diff reaches, so one left out here is found later, never missed; the no-mistakes CI step fixes failures there.
- No-mistakes `lint` waits 10 min for the host lock, then runs unlocked.
- Run `npm run test:bench` for verification, coverage, mutation, approved visuals, regression proof and five repeat runs.

## Isolation

- Synthetic vaults only. Never use a personal vault.
- Desktop tests launch the real Electron app through Playwright `_electron`.
- One desktop worker per job. No retries hiding failures.
- Keep evidence outside the checkout with `OMARKIE_BENCH_DIR`.
- Local canonical runs need rootless Podman and a self-contained Node distribution.
- `tests/visual-runtime.json` pins the image digest, architecture, Node version and About version (bench and regression-proof builds).
- The complete local bench mounts linked-worktree Git metadata read-only for parent-commit proof.

## Glass and Fold

- `npm run test:visual` compares approved references and runs axe on captured views.
- Projects cover ES/EN, every bundled theme, desktop/narrow layouts and 100%/200% zoom.
- First references require an explicit `SOURCE_DATE_EPOCH` and `OMARKIE_VISUAL_UPDATE=1`.
- Review raw captures before approving `tests/visual-baselines/approval.json`.
- Record captain approvals with `node scripts/visual-approve.mjs <variant>/<flow>-<view>.png ...` (`--revoke` removes). Commit only approved PNGs.
- Comparison runs only variants holding an approved reference, and pixel-compares only approved views. Unapproved views stay listed and audited, not compared.
- Later comparisons reuse the captured epoch. Do not substitute the current date.
- `OMARKIE_VISUAL_PROOF_ONLY=1` measures actual UI without comparing references. It is not a visual-regression pass.
- Only two things are masked: audio durations (active counters and a just-saved memo's or lecture's recorded length) and, in every flow except `shell`, the shared chrome (`.toolbar`, `.sidebar`, `.statusbar`). The shell flow compares the chrome once; other flows compare their content region, with the same boxes masked in the capture and its reference (`tests/visual-scope.mjs`). Raw evidence stays unmasked.
- The saved lecture's native seek track repeats that length: its loaded shade ends one pixel early for about half of all lengths (float rounding). Only the track's right end is masked (3 px plus the usual 2 px padding); rewound and fully loaded stay asserted.
- Every pixel-compared journey runs twice, each from a fresh launch. An approved view that differs between the two launches fails; an unapproved one is annotated `unstable-unapproved-view`.
- Lecture card mask is one fixed box: the clock at its widest form plus the Help button it pushes. Same box for `00:05` and `00:05.3`.
- Deterministic capture (`tests/bench-ui.mjs`):
  - software raster, one raster thread, no LCD text, DPR 1, sRGB (switches recorded in `capture.json` runtime);
  - before each shot: fonts, images and finite animations settle, infinite animations pause at 0, caret hidden, two frames painted;
  - steps wait out app timers (autosave, notices) before capture.
- Recording stop, save, cancel, playback and persistence remain functional assertions.
- Fonts, colors, target sizes, focus, overflow and contrast remain audited.
- Physical refresh-rate claims require appropriate hardware evidence, not a software-rendered frame average.

## Core evidence

- `npm run test:properties`: fast-check properties: core, Glass layer model (`fc.commands`), save/autosave/watcher/AI/IPC race orderings (`fc.scheduler`, `tests/race-harness.mjs`); mode and busy machines (`xstate/graph` paths, `fc.commands`, `fc.scheduler`).
  - Seed: fixed on PRs and pushes, rotated by UTC day on the nightly schedule. Printed every run; replay with `OMARKIE_PROPERTY_SEED=<seed>`.
- `npm run test:coverage`: c8 unit and real-desktop coverage, with per-module branch ratchets.
- Coverage baseline updates require a successful measured run. Never invent starting percentages.
- Renderer chunks build unminified and split onto each source's own text (`scripts/coverage-map.mjs`): exact function offsets, unrun stretches placed per source, tree-shaken code unrun. c8 gets no chunk source map.
- `npm run test:mutation`: incremental Stryker scan; CI tier in [CI](#ci) (`mutation-core.yml`).
- `npm run test:mutation:full`: complete core mutation run; workflow triggers in [CI](#ci).
- `npm run test:mutation:micro`: small mutation check while developing: `shared/study-sections.mjs` against `tests/study-sections.test.mjs` alone, its unexempted survivors capped by `docs/mutation-baseline-micro.json`.
- Core and full scans run on the mutation runner by default: dispatch `mutation-core.yml` or `mutation-weekly.yml` on the branch to scan (see [CI](#ci)). Locally, use `test:mutation:micro` while developing; `test:bench` still runs `test:mutation`.
- Stryker's initial test run may take 30 min (`dryRunTimeoutMinutes` in `scripts/stryker.config.mjs`), not Stryker's 5-min default: it takes about 2-3 min on an idle machine, and on a loaded one it passed 5 min and failed the run with `Initial test run timed out!`.
- Survivors (shared/ and src/) need an exact source fingerprint and an equivalence rationale.
- `npm run test:regressions`: named consumer assertions must fail on the real pre-fix parent and pass after the fix.
- Every fix in `tests/regression-manifest.json` names commits that are in main, or adds `"pr": <number>` for the pull request whose head keeps them after a squash merge. `node scripts/regression-proof.mjs --check-refs` checks this offline and reports `degraded` for what the checkout cannot prove; `--check-refs --remote` checks against GitHub; `--fetch-refs` fetches the named history before a run.
- A fix whose parent is older than a window redesign adds `"casesFrom": <full SHA in main>`, the last commit whose cases drive the old window. The parent runs those; the fixed app always runs the current cases.
- The proof runs each case by its test's exact name. `node scripts/regression-proof.mjs --check-names` (in `npm run lint`) fails and names the case when that test was renamed or removed. No test runs.
  - A name written out in the file is read from its source. A `node:test` name built at run time comes from loading the file, so run `node scripts/locales.mjs` first in a fresh checkout.
  - A desktop or measured name built at run time is matched by its fixed parts: a change to only the variable part, or to a repeat number such as `#2`, still shows only in the deep checks.
  - With `casesFrom` the test must have the same name in that commit's copy. Renaming today's test and its case together therefore fails. A shallow checkout reports `degraded`; on a pull request `--check-refs --remote` reads the copy from GitHub.
- `npm run test:flakes`: five consecutive executions; any inconsistent result fails.
- `node tests/monkey-desktop.mjs`: seeded monkey, fast-check actions played by Playwright, one fresh app per mode (rich, source, focus, learning).
  - Edits on `oracle.md` first (typing, Markdown chars, Enter, paste, undo/redo, mode switch), then chaos (clicks, keys, Shift+wheel, Learning 2-4 presses fast, fast tab close).
  - Fails on: uncaught renderer/main error, console error, crash, empty React root, busy marker past `MONKEY_BUSY_MS`, disk != editor after quiet + save, Ctrl+Z all the way != original.
  - Seed printed every run. A failure shrinks (time box `MONKEY_SHRINK_SECONDS`), then prints `MONKEY_SEED` + `MONKEY_PATH` replay and a ready regression case.
  - A failure also saves `test-results/monkey/<mode>-<seed>.json` (`$OMARKIE_QA_DIR/monkey` when set) and prints its path: seed, path, replay, problems, every step it played with the exact typed text, and the regression case. A passing run writes nothing.
  - Each step is one line. A problem names the step whose action failed, or the check that failed after it ran (`busy and blank UI check failed: ...`, `main process errors check failed: ...`, or `main window closed`).
  - Budget: `MONKEY_EDITS` (30), `MONKEY_STEPS` (100), `MONKEY_SECONDS` per mode (25, 0 = none; 4 modes fit the 210 s shard cap; replays print 0). CI: fixed seed on PRs and pushes, new seed + 1000 planned steps nightly, same time box. Release lane: fixed seed, installed DEB; a failure's saved input rides the `linux-acceptance` artifact.
  - Each trial's app closes without throwing, so a failure keeps its problems and steps. An error the launcher reports at close is one `app reported: ...` problem per line, any other close error one `closing failed: ...`; a close still pending after 15 s is killed and adds none. Chromium's console line for a remote request the monkey's network block cancels (`ERR_BLOCKED_BY_CLIENT`) fails neither the monkey nor the launcher. `node tests/monkey-close-desktop.mjs` checks these.
  - Every failing seed becomes a desktop case in `tests/regression-manifest.json` with its fix.
  - No control `SKIP` names (`tests/monkey-harness.mjs`: quit, close or new window, print, exit, in every UI language) acts, whether clicked, pressed with Space or Enter, or run from Quick Open. `node tests/monkey-skip-desktop.mjs` checks it.
  - The app's PATH hides agent CLIs and rclone by file (`tests/path-shadow.mjs`): their folders stay reachable through a shadow folder without them, so no Google login opens and tools beside them, such as `bwrap` in `/usr/bin`, still run. A file input's chooser is answered cancel; no native chooser opens. `node tests/monkey-file-input-desktop.mjs` checks both on Glass Image and the custom sticker.
- `--list` inventories proof cases only. It never counts as execution.

## Security and traceability

- Semgrep uses maintained JavaScript, TypeScript, React, Node, secrets and Electron rules.
- Metrics and version checks are disabled. Parser errors and timeouts fail closed.
- Scan covers tracked files only; untracked files are excluded.
- PR CI (`OMARKIE_SECURITY_CHANGED=HEAD^1`) scans only the PR's changed files. Full scan instead when the PR deletes a file or touches a scan input (`scripts/security.mjs`, `scripts/semgrep.yml`, suppressions, `.semgrepignore`, `ci.yml` scanner pin, triage/reviewed sources, local rules). Push to main and nightly scan everything.
- No-mistakes `lint` takes the same host lock as `test`, so the scan stays off a verify step's CPU while the lock is free within 10 min.
- Security reports retain finding metadata, not matched secret text.
- `npm run test:electron-checklist` (in `test:security`, so in lint): Electron checklist on `electron/` code and pages.
  - Every window: `sandbox`, `contextIsolation`, no `nodeIntegration`, `setWindowOpenHandler` + `will-navigate`.
  - Every `ipcMain` handler checks `senderFrame`. CSP meta: no inline/eval scripts, `object-src 'none'`. A permission handler exists.
  - `--fuses <binary>`: installed app fuses match `scripts/electron-checklist.json`, each with its reason (release lane, DEB + AppImage).
- Dependency audit findings outside the lint ratchet's recorded counts fail the gate. Push to main and nightly judge the whole lock file.
  - PR CI audits the base too, from its `package.json`, `package-lock.json`, `.npmrc` and suppressions, and fails only on findings the PR adds. An advisory published against what main already locks fails main's runs, not every open PR.
  - A base that cannot be audited adds `npm.base-audit-error`, and the PR is judged on its own findings.
- [Dependency updates](../.github/workflows/renovate.yml) run [Renovate](../.github/renovate.json5) on a GitHub-hosted runner (`ubuntu-24.04`, free for this public repository), hourly from 00:17 to 03:17 UTC; mutation jobs never delay it.
  - It opens a fix PR for an npm advisory against a direct dependency, and a lock file refresh (npm `--before` 3 days), which also moves transitive dependencies to patched releases. Other version updates stay off.
  - Any pass builds the refresh when none is open and the lock file would change, so a pass that starts late, or a night's dropped first pass, postpones the refresh instead of skipping it.
  - GitHub holds the `pull_request` runs of its pushes for a person's approval, so it dispatches `ci.yml` on each update branch (`scripts/renovate-ci.mjs`). That run tests everything, and its security gate judges the branch like a PR against its parent.
  - A dispatched run's checks never count toward main's required `checks`, so that run's `checks` job also posts its verdict as the commit status `checks` on the tested commit.
  - It squash-merges a PR on a later pass once every check on its head passed, even if main has moved on since. It rebases a branch only when it conflicts with main (`rebaseWhen: conflicted`); main's ruleset does not require an up-to-date branch. Its merges start no push run (they use the workflow token), so main's nightly CI tests the merged result. A failed update stays open for a person.
  - A refresh that clears a counted advisory fails as `security.stale-suppression` until someone prunes the count.
- `docs/spec-traceability.json` links original requirements to consumer assertions or explicit gaps.
- Skipped or todo tests (literal `skip`/`todo` option, `.skip`, `describe.skip`, `t.skip()`) do not count as trace evidence.
- A syntactic mapping check does not replace independent semantic review.
- Missing measurements, unapproved references and captain decisions are not green results.

## CI

- Required PR jobs (`checks`): existing battery shards and strict static checks + mutation harness self-test (`bench-static`).
- `mutation-core.yml` (its own workflow, job `bench-core`: sharded Stryker mutation, `OM_MUTATION_SHARD=N/total`, outside `checks`) runs only on manual `workflow_dispatch` (never on push to main, schedule, or PR labels), so a dispatch cannot hold `ci.yml` runs in its concurrency group, with each module's unexempted survivors capped by `docs/mutation-baseline.json`.
  - Dispatch inputs: `total` (shard count, default 8) and `parts` (shards to run, comma-separated, such as `1,2,5`; empty runs all). A module's shard is a stable hash of its path, so shard k of 8 splits into k and k+8 of 16: rerun one slow shard in halves with `total` 16 and `parts` `k,k+8`.
  - A split never divides one module: the shard with `shared/fold-check.mjs` (about 5,000 mutants) takes about 7 h at any `total` with the machine to itself, and over 8 h beside a second shard. `bench-core` allows 48 h, so shard 7 of 8, which holds it (about 17 h), also finishes whole.
  - Each shard uploads `bench-mutation-<part>-of-<total>`; dispatches of different selections on one branch run side by side.
- Mutation runner: `mutation-core.yml` and `mutation-weekly.yml` run only on `runs-on: [self-hosted, mutation]`, the project's dedicated self-hosted CI machine.
  - No GitHub-hosted or paid fallback: while that runner is offline, a dispatched mutation job waits in the queue, and GitHub fails it after 24 h.
  - No job container: the runner offers no container engine and runs jobs as a non-root user, so the read-only-file tests that skip as root still run.
  - The runner's job image carries Chromium's libraries but not GTK 3, which Electron's binary links even as plain Node (`tests/fold-route.test.mjs`); each mutation job installs `libgtk-3-0` when it is missing.
  - Node comes from `actions/setup-node` (`26.13.1`); the incremental mutation cache is keyed on the Node version, so it stays pinned.
- Survivor ratchet: a module fails when its unexempted survivors (`docs/mutation-exemptions.json`) exceed its count in `docs/mutation-baseline.json`; a module absent there allows 0. Micro mode reads `docs/mutation-baseline-micro.json` instead: one test file kills fewer mutants than the full test list, so its counts never mix with the full-scope ones.
- Tests killed mutants: `node scripts/mutation.mjs --baseline-from <dir>` sets each module's baseline to the `module-scores.json` counts in downloaded `bench-mutation-*` artifacts or a local artifact directory; the `plan.json` beside each count names its mode, so micro counts lower only the micro allowance. With no baseline file yet it bootstraps from those counts, otherwise it only lowers entries. Commit the result.
- `bench-deep` (`.github/workflows/bench-deep.yml`, its own workflow so it never holds the `CI` verdict) runs coverage ratchet and sharded regressions with fix-ref fetch on main push, nightly and manual dispatch (`gates`: `all`, `deep`, `flakes`), never on PRs, and is not part of `checks`. On a main push `bench-deep` runs at most 2 jobs at once (`max-parallel: 2`), followed by `bench-flakes-changed`, so continuous merges leave hosted runners free for pull requests; nightly and manual runs keep full parallelism. `bench-flakes` runs every flake case x5 in 8 shards nightly and on dispatch; a main push runs only the cases whose files it changed (`bench-flakes-changed`, `test:flakes -- --changed HEAD^1`; none changed passes). A main or nightly failure opens or updates one open issue labelled `bench-deep-failure` with the run URL (`bench-deep-report`); it never blocks merges.
- A failing battery shard uploads its saved monkey input as `monkey-crash-shard-N-aK`. On a main push or the nightly, `monkey-report` (`scripts/monkey-report.mjs`) opens one issue labelled `monkey-crash` per crash, titled by mode and first problem, linking that artifact with the replay, problems and steps; an open issue with the same title gets a comment instead. It never blocks merges.
- New pushes cancel the in-progress run of the same PR. A `CI` or `bench-deep` run in progress on main is never cancelled: a new push waits for it, and only the newest waiting push is kept.
- Outside pull requests `checks-shard` runs at most 16 shards at once (`max-parallel`), so a push to main leaves machines for pull requests: the account runs about 40 jobs at once. Main still runs every shard and takes longer to finish.
- `detect-visual` gates `bench-visual` and plans `checks-shard` (`verify.mjs --plan-shards 32`): unaffected pull request shards get empty-pass JSON artifacts there instead of starting runner VMs, while `checks` still verifies all 32 shard results. Visual shards and the visual part of `test:bench` skip with a notice until `tests/visual-baselines/capture.json` exists and `approval.json` holds at least one approved reference. A skipped visual shard passes.
- Visual diffs (`bench-visual`, and battery shards whose only failures are baseline drift) block PRs into main and main pushes; on PRs into any other base they report as warnings with their diff artifacts.
- `checks` (`scripts/ci-checks.mjs`) prints one line per real failing job (`checks-shard (3): failure (node tests/x.mjs)`), then fails. Its step summary holds the same table. A step that only ran over its recorded time prints as a warning there; on `main` it fails when it lasts (Recorded times, below).
- The `bench-deep.yml` jobs prefer the heavy runner route (`CI_ROUTE_H`), falling back to `CI_ROUTE_M`; mutation jobs use the fixed `mutation` label above, never a route variable; other jobs use `CI_ROUTE_M`.
- Each battery shard resolves its own tools transitively across local imports (`verify.mjs --shard N/M --needs`): Pandoc, LibreOffice, poppler, Playwright `ffmpeg` (`recordVideo`), and Chromium install only on shards whose suites use them.
- Ubuntu packages install through `.github/actions/packages` (`scripts/install-packages.sh`): from cached package files when that set was installed before on the same runner image, else from the runner's own mirror for at most 60 s, then `archive.ubuntu.com` for at most 120 s, then the first mirror again. A runner whose mirror is slow warns in its log. A package that is still missing fails the job by name.
- PRs run only affected suites (`verify.mjs --changed HEAD^1`, mapped by `scripts/verify-touched.mjs`): core steps always; docs-only changes run core only; `package*.json`, unmapped app paths and the files that change how every shard sets up or runs (`ci.yml`, `.github/actions/`, `scripts/verify*.mjs`, `scripts/install-*.sh`, `.nvmrc`, `.npmrc`) run everything. Shards left with no step skip setup and pass. Main pushes, the nightly schedule and manual dispatch run the full suite.
- Recorded times (`scripts/verify-durations/`): a step may take 1.25 times its recorded seconds. A step that exits 0 but takes longer:
  - on a pull request: warns, once, without a second run. Record the new time before merging if it stays that slow, or `main` fails on the second overrun in a row.
  - on a push to `main`, the nightly run and manual dispatch: runs a second time; still over, the shard reports it and `checks` decides. One overrun warns, since a slow machine causes it.
  - `checks` fails when the last earlier `main` run that measured the step was over the limit too, so a lasting slowdown fails in its second run. It reads that run's `verify-shard-*` results; if GitHub does not answer, the overrun fails.
  - the earlier run counts only when it was over its own limit and over today's: recording a new time in `scripts/verify-durations/` clears it.
  - failing tests, hung steps, step timeouts and the speed limits inside suites (`tests/perf-budgets.json`) block everywhere.
- Shard plan: no shard may be planned over 210 s (`tests/verify-steps.test.mjs`). On a pull request a plan of up to 260 s warns, since recorded times grow with other changes too; over 260 s it fails everywhere, before a slow machine could reach the 40 min job timeout. Either way, add a shard to the `ci.yml` matrix.
- Flake quarantine (`tests/flake-quarantine.json`, `scripts/flake-quarantine.mjs`): an intermittent verify step is listed with `command`, `owner`, `issue` and `since`. It keeps running in its shard with its own budget and timeout, and its failure prints with its owner, but no longer blocks `checks`. It is never skipped, given a functional retry or given more time. An entry with no owner or issue, for a step that no longer exists, or older than `maxAgeDays` (14) blocks `checks` until the step is fixed and the entry removed.
- A job that fails in its own setup (`Set up job`, checkout, setup-node, artifact download) is reported by `checks` as infrastructure, naming the step and advising a rerun of the failed jobs: a GitHub 503 at checkout is not a code failure.
- Merge queue is not enabled. GitHub offers it only to organization-owned repositories, and this repository belongs to a user account (no rulesets, no branch protection, auto-merge off). `ci.yml` has no `merge_group` trigger, so there is nothing to run for a queue. Pull requests are checked against their merge with the base, and `checks` runs again on every push to `main`. To enable it after moving the repository to an organization: add `merge_group:` to `ci.yml`'s triggers and require the `checks` check with a merge queue in a ruleset for `main`; the checks, `--changed` and visual rules above already treat a `merge_group` run like `main`.
- Refresh approved visual references in the same pinned container CI compares them in: `npm run test:visual:refresh -- [Playwright filters]` (needs `OMARKIE_BENCH_DIR` outside the checkout). It rewrites at the recorded epoch and seed and lists the approvals it broke; review the new PNGs, then re-approve with `node scripts/visual-approve.mjs`.
- From GitHub: comment `/refresh-baselines [filters]` on a same-repo PR, or run `visual-refresh` manually with a branch. It commits refreshed references to the PR branch. That push starts CI only when secret `VISUAL_REFRESH_TOKEN` is set.
- `OMARKIE_VERIFY_PERF=report` (the no-mistakes `test` command and `ci.yml` set it) reports recorded-time overruns without failing the run; without it an overrun fails.
- `scripts/ci.Dockerfile` defines a pre-baked CI image, built by `ci-image.yml` (weekly, manual, or on change) to `ghcr.io/<owner>/omarkie-ci`.
- Full mutation (`mutation-weekly.yml`) runs only by manual `workflow_dispatch` on the `mutation` runner (never scheduled); regular full scans run there too, by dispatch.
- Artifacts preserve failures as well as successful evidence.
