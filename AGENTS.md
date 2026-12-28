# AGENTS.md

Guide for agents working in this repo. Human setup, the full verify plan and the release steps live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Commands

Before a push, once each, in this order:

```sh
git fetch origin main
npm run lint
ci-axi preflight
xvfb-run -d sh -c 'OMARKIE_TEST_DISPLAY="$DISPLAY" OMARKIE_TEST_HIDDEN=0 OMARKIE_VERIFY_PERF=report npm run verify -- --changed origin/main --targeted-only'
```

- The last line is `.no-mistakes.yaml` `commands.test`. It builds, then runs the unit test files covering the diff and the suites nearest to it. CI runs every suite the diff reaches: do not widen the local run.
- `npm run verify` shares the computer with other runs by itself. Do not wrap it in `flock`. A wait is a queue, not a failure.
- `npm run verify` needs Pandoc 3, LibreOffice, Playwright Chromium and `pdftotext` on PATH (see CONTRIBUTING.md).

One test file:

```sh
node --import ./tests/setup-language.mjs --test tests/<file>.test.mjs
```

The `--import` line pins the UI language for assertions. Do not drop it.

Translation catalogues (`shared/locales/<language>/<feature>.json`, or a `t()` call site):

```sh
npm run test:locales
```

## CI

- The full `npm run verify` runs on CI, not locally. Do not run it as a local gate; use the check above.
- A step over its recorded time warns on a pull request when every test in it passed. `main` fails on the second overrun in a row: record the new time in `scripts/verify-durations/`.
- Pull requests and pushes to `main` run the Linux checks in `.github/workflows/ci.yml`.

After a push, wait for the result and read the failures:

```sh
ci-axi wait <owner/name>#<number>
ci-axi fail <owner/name>#<number>
```

`ci-axi wait` exits 0 when green, 1 when red (it prints the fail summary), 2 on timeout. Run `ci-axi fail` on red to see the class and the first error.

## Rules that bite

- Keep Markdown, selection and undo behavior intact. Rendering must not change existing documents.
- A restore or revert request does not authorize removing a shipped feature or reducing test coverage.
- Fixing a data-loss, encoding, selection or editing-history bug needs a regression test.
- Do not commit generated bundles, test output, credentials or personal documents.
