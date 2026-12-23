# AGENTS.md

Guide for agents working in this repo. Human setup, the full verify plan and the release steps live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Commands

Fast check, the local gate (`.no-mistakes.yaml` `commands.test`):

```sh
flock -o /tmp/omarkie-electron.lock.gate flock -o /tmp/omarkie-electron.lock xvfb-run -d sh -c 'OMARKIE_TEST_DISPLAY="$DISPLAY" OMARKIE_TEST_HIDDEN=0 OMARKIE_VERIFY_PERF=report npm run verify -- --changed origin/main --targeted-only'
```

- It runs only the tests the diff reaches, against the merge base with `origin/main`. Fetch `origin/main` first.
- The two `flock` calls serialize Electron runs on the host. A wait is a queue, not a failure.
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

Lint (`.no-mistakes.yaml` `commands.lint`): `npm run lint`.

## CI

- The full `npm run verify` runs on CI, not locally. Do not run it as a local gate; use the fast check above.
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
