# Contributing to Omarkie

Thanks for helping improve Omarkie. Small, focused contributions are easier to review and verify.

## Report a problem

Search [existing issues](https://github.com/gafgpt-cmd/omarkie/issues) first. A useful report includes:

- Omarkie version, operating system version, and CPU architecture.
- Steps to reproduce, expected behavior, and actual behavior.
- A minimal Markdown document and a screenshot when they help explain the problem.
- For input problems: input method, rich/source mode, editing location, and the key sequence.
- For import/export problems: source format, target format, and Pandoc version.

Remove personal information and credentials from examples.

## Set up development

Use Node.js 26 and npm. Linux and Windows use Electron; macOS needs macOS 14+ and Xcode Command Line Tools.
- `npm run verify` requires Pandoc 3, LibreOffice, Playwright Chromium and Poppler's `pdftotext` on PATH.
- Linux also needs Xvfb and xauth for the local check below. `npm run verify` takes the host lock itself, so runs in several checkouts share the computer; only CI wraps it with `flock(1)`.
- Missing Chromium libraries: `npx playwright install --with-deps chromium`.
- The Linux CI job uses Ubicloud Ubuntu with these dependencies and the latest digest-verified Pandoc; converters are mandatory via `OMARKIE_REQUIRE_CONVERTERS=1`.

```sh
git clone https://github.com/gafgpt-cmd/omarkie.git
cd omarkie
npm ci
npx playwright install chromium
npm run dev:app
```

The development command launches Vite and an Electron host. `npm run dev` runs a browser preview whose Save action downloads a file; it does not exercise the native filesystem bridge.

## Make a change

1. Create a branch for one fix or feature.
2. Keep Markdown, selection, and undo behavior intact. Do not change existing documents as a side effect of rendering.
   Restore/revert requests do not authorize shipped-feature removal or reduced test coverage; either needs explicit approval.
3. Add a regression test when fixing a data-loss, encoding, selection, or editing-history bug.
4. Run the local check below once before you push and describe the results in the pull request.
5. Update user documentation when behavior or requirements change.

Local check on Linux, once before a push (no-mistakes runs the first and last line too):

```sh
npm run lint
ci-axi preflight   # maintainers' tool: checks the workflows; skip it when it is not installed
xvfb-run -d sh -c 'OMARKIE_TEST_DISPLAY="$DISPLAY" OMARKIE_TEST_HIDDEN=0 OMARKIE_VERIFY_PERF=report npm run verify -- --changed origin/main --targeted-only'
```

The last line builds, then runs the unit test files covering your change and the suites nearest to it. [How it picks them](docs/testing.md#start).

Required compatibility checks in CI:

```sh
npm run verify
```

Includes the production build, unit tests, browser startup, Electron compatibility suites and strict timing (`test:perf`).
Desktop checks cover shared undo, photo previews, reading tools, document workflows, packaged citations and collision-safe file operations.
Timing fails any exceeded budget; see [performance targets](README.md#performance-targets).
A whole step over its recorded time only warns when every test in it passed. On `main` and in the nightly run it fails when the `main` run before was over it too.
Every step runs even after a failure; the run ends with `VERIFY PASS` or `VERIFY FAIL` and lists each failing step with its first error.
Steps: build/unit in `verify:steps` (package.json); each standalone suite is one `scripts/verify-durations/<suite>.json`. A suite without a manifest never runs.

[CI](.github/workflows/ci.yml) runs the Linux checks on pull requests and pushes to `main`.
Pull requests that touch a catalogue or a `t()` call site also run `npm run test:locales` first: the translation contract alone, about a minute.
CI caches Electron's release zip by OS, CPU and locked version, and Ubuntu package files by runner image and package set, never `node_modules`. The [browser setup pilot](.github/workflows/browser-setup-pilot.yml) measures that cache, a browser cache and the official Playwright image whenever the setup changes.
The two macOS suites below run only on manual CI dispatch (not the dispatch that checks a dependency update branch), with Pandoc installed. They do not build or test the installer.
The [pages workflow](.github/workflows/pages.yml) publishes the browser build as the public [phone page](docs/folder-sync.md#phone-companion) after each green push to `main`, scans the files with `scripts/check-public-page.mjs`, then runs `tests/companion-browser.mjs` on the address (`OMARKIE_COMPANION_URL`).
Platform package checks run in the [release workflow](#publish-a-release).

Linux CI-equivalent invocation:

```sh
OMARKIE_REQUIRE_CONVERTERS=1 xvfb-run -d sh -c 'OMARKIE_TEST_DISPLAY="$DISPLAY" OMARKIE_TEST_HIDDEN=0 npm run verify'
```

Focused suites:

| Command | Coverage | Environment |
| --- | --- | --- |
| `npm run test:native` | File bytes, atomic saves, recovery, conflicts, and workspace operations | macOS |
| `npm run test:webkit` | WKWebView, native bridge, reader tools, cited-PDF path resolution, and document export, including project PDF from the UI. Checks stale snapshots after vault-note and Showcase opens, grant revocation on close, and local image decoding with remote media blocked in the editor. Learning mode and Clean check vault, inline data and blob image decoding, local fallback retention, and zero remote fixture requests after an opted-in editing control. | macOS + Pandoc |
| `npm run test:browser` | Illustrated startup, decoded pictures, source roundtrip and restored drafts | Playwright Chromium; run `npm run build` first |
| `npm run test:desktop` | Editing, images, saving, recovery, and export in Electron | macOS, Windows or Linux desktop |
| `npm run test:parity` | Multi-line list/code indentation, table keyboard operations, legacy diagrams and portable HTML | Electron desktop |
| `npm run test:kernel-desktop` | Code/formula editing, keyboard interactions, and shared rich/source history | Electron desktop |
| `npm run test:features` | Menus, preferences, navigation, file workflows, PDF open, startup/plugin ordering, reading/document tools and packaged regressions | Electron + converters; Linux uses the invocation above |
| `npm run test:reading` | Callout/table folding, image viewing/resizing, slash commands, width and right outline, settings surviving an abrupt exit | Electron; included in `test:features` |
| `npm run test:learning` | Clean, Payload, Tutor and its local bridge, study cards, Learning workspace and image placement, Fold view, and five UI locales | Electron; included in `test:features` |
| `npm run test:reader` | Speech hook with a synthetic engine, LanguageTool and `test:document-workflows` | Electron + Pandoc + Poppler; included in `test:features` |
| `npm run test:document-workflows` | Properties, OKF, references, templates, Zotero, single-note and project export | Electron + Pandoc + `pdftotext` |
| `npm run test:preserve` | Illustrated first launch, images, editing, menus, plugins, exports, session recovery, encoding and IME | Electron + Pandoc + LibreOffice |
| `npm run test:alignment` | File workflows, regex replace, tables, images, links, search, emoji, and file tree (also part of `test:features`) | Electron; Linux runs headless |
| `npm run test:encoding` | Encoding conversion, save protection, composition, and image paste | Electron; Linux runs headless |

Automated desktop suites use isolated temporary application data.
Desktop suites launch the app through `tests/desktop-launch.mjs`, which fails the suite when the app reports an unhandled error: a page error, a `console.error` line, a gone renderer or child process, or an unhandled rejection or uncaught exception in the main log. A suite that provokes an error on purpose lists it with a reason under `silentErrors.allow`. The app keeps crash dumps local (`uploadToServer: false`).
Menu and converter compatibility fixtures use `test-results/` on a filesystem supporting native Trash; Trash is not mocked.
To keep screenshots and reports outside the checkout, set `OMARKIE_QA_DIR` to an absolute output directory.
Synthetic composition tests do not replace manual input-method checks.

## Build and install

Packaging downloads Electron's Hunspell spellcheck dictionaries once, checked against pinned SHA-256 hashes, into `build/cache`; the app ships them so it never fetches a dictionary itself. For development runs, `npm run dictionaries` puts them in `dictionaries/`.

On Linux x64, run `npm run package:linux` to create a DEB, an RPM, an AppImage and checksums in `release/linux/`. The RPM needs `rpmbuild` and `bsdtar`, which reads the package back to reject a truncated build; set `OMARKIE_LINUX_TARGETS` (for example `deb,AppImage`) to build a subset. On Arch, `npm run package:arch` builds a package for the shared `electronNN` runtime with `makepkg` into `release/arch/`. See [Linux installation](README.md#linux) for runtime selection and recovery. See [Version numbers](#version-numbers) for the version each package gets.

### Version numbers

`node scripts/build-version.mjs` prints the version and commit of the checked-out commit (pass `--json` for channel and package-format versions). Every packaging script on every platform uses the same answer.

- Every commit on `main` is an alpha targeting the next stable: `0.5.0-alpha.1`, `0.5.0-alpha.2`, and so on. Nobody types the alpha number.
- A stable `X.Y.Z` promotes one tested alpha from its exact commit (tagged `vX.Y.Z`). After `vX.Y.Z`, later commits on `main` advance automatically to `X.Y.(Z+1)-alpha.1` (or `X.(Y+1).0-alpha.1` when a commit since `vX.Y.Z` is a breaking change with `type!:` or a `BREAKING CHANGE:` footer) without editing `package.json`. Typing a higher `X.Y.Z` in `package.json` still steps the target forward when desired.
- Package formats keep upgrade order (`0.4.12 < 0.5.0-alpha.1 < 0.5.0-alpha.10 < 0.5.0 < 0.5.1-alpha.1`): Arch uses `0.5.0alpha.N` (`pkgrel=1`, `-1` in the package name only), and Debian/RPM use `0.5.0~alpha.N`. About, release titles and release notes always show the logical version (`0.5.0` or `0.5.0-alpha.N`) alone, never `-1`.
- Plain release notes live in `release-notes/<X.Y.Z>.json` (validated by `node scripts/release-notes.mjs check`). Packaged builds embed them into **About**, and stable releases refuse to bundle or publish without them.
- The version is worked out from the history of `origin/main` and its `v*` tags. Packaging stops in a shallow checkout and on a commit that is not on `origin/main`: fetch `main` and tags first.
- To package a branch for a test, set `OMARKIE_TEST_BUILD` to a whole number you have not used before: `OMARKIE_TEST_BUILD=1 npm run package:linux` builds `0.0.1`. Every build of `main` is above it, so the next update replaces it.
- Rewriting the history of `main` would renumber its alphas. Do not.

On macOS:

```sh
npm run package:mac
```

This creates `release/native/Omarkie.app` and a ZIP archive. Run `npm run package:release` to additionally create a drag-to-install DMG and `SHA256SUMS.txt`; the DMG wraps the same native application. To install it locally, quit the running application and run:

```sh
node scripts/install.mjs
```

Use `npm run package:preview` for a separate preview application and data directory when checking a change without touching your normal session. Native builds are locally signed, not Apple-notarized.

On Windows x64, run `npm run package:win` to create the NSIS EXE installer, ZIP, and checksums in `release/windows/`. The same original M icon is generated as a multi-resolution ICO. Runtime dependencies are selected by `scripts/prepare-electron.mjs`, including the platform-native file-operation bridge; frontend libraries are already bundled.

After packaging on Windows, `npm run test:windows` installs the EXE into an isolated temporary folder, runs the desktop suite against the installed executable, checks Unicode document arguments, single-instance opening and file-association registration, and uninstalls the application. It preserves recovery data. Evidence goes to `OMARKIE_QA_DIR` in the runner temporary directory. This is automated acceptance on a Windows Server runner, not a manual Windows 10/11 IME check.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/editor/` | Markdown model, rendering, source mapping, and edit transactions |
| `src/components/` | Dialogs and navigation |
| `native/` | AppKit/WebKit host, files, images, and conversion |
| `electron/` | Linux/Windows release host, development, and desktop regression |
| `shared/` | Commands and translations shared by the hosts |
| `tests/` | Unit, native, and desktop integration tests |
| `design/` | Original icon and design sources |

Read [the architecture](docs/architecture.md) before changing the editor or native bridge.

Do not commit generated bundles, test output, credentials, personal documents, or third-party proprietary source/assets. Contributions are licensed under the project's [MIT license](LICENSE); preserve existing third-party notices.

## Publish a release

Every push to `main` that touches the app builds and tests an alpha (`X.Y.Z-alpha.N`) for Linux and Arch without publishing. To publish a **stable** release `X.Y.Z`, promote one tested alpha from its exact commit: write or verify its short plain list in `release-notes/X.Y.Z.json`, tag that exact alpha commit `vX.Y.Z` (or dispatch `release.yml` with `promote=X.Y.Z-alpha.N` and `tag=vX.Y.Z`), and push the tag once approved.

`scripts/resolve-release.mjs` runs first in the [release workflow](.github/workflows/release.yml) and refuses a mismatched tag, a non-`main` commit, a wrong alpha commit, or missing stable release notes before any package builds or publishes. Releases ship Linux only (Ubuntu 22.04 x64 runner plus `archlinux:base-devel` container); Windows x64 and Apple Silicon macOS build and test only when a manual dispatch sets `other_platforms` (with `tag`, that dispatch publishes them too). Windows is installed and uninstalled; Linux tests the installed DEB (including its `Version` field) and extracted AppImage payload, including recovery preservation on uninstall; Arch lints with `namcap`, checks that installation pulls in the official `electron` package, verifies launcher dispatch, and runs `tests/packaged-editing-desktop.mjs` and `tests/packaged-bottom-bar-desktop.mjs` through the installed launcher on Arch's own Electron. The bundle job builds `SHA256SUMS.txt` and `RELEASE-NOTES.md`; the publisher re-verifies `SHA256SUMS.txt`, uploads exactly the listed packages and `SHA256SUMS.txt`, publishes plain release notes, and marks alphas as GitHub pre-releases (`--prerelease`, never `--latest`) while marking stables as `--latest`. Published assets are never overwritten by a rerun.

Linux builds use `npm run package:linux`; in an isolated Ubuntu x64 environment, `xvfb-run -a node tests/linux-install.mjs` installs/removes the DEB with sudo and runs both packaged payloads. Never run that installer test against your ordinary Linux installation.
