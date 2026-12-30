<p align="center">
  <img src="design/icon.svg" alt="Omarkie" width="88" height="88">
</p>

<h1 align="center">Omarkie</h1>

<p align="center">Write in Markdown. Work directly on the page. Keep your files.</p>

<p align="center">
  <a href="https://github.com/gafgpt-cmd/omarkie/releases/latest">Download</a> · <a href="#features">Features</a> · <a href="#see-what-it-renders">See what it renders</a> · <a href="#themes-and-fonts">Themes and fonts</a> · <a href="CONTRIBUTING.md">Contributing</a> · <a href="LICENSE">MIT License</a>
</p>

![Omarkie with the Toyzetlr theme](docs/images/toyzetlr.png)

Omarkie is an open-source Markdown editor with live, inline rendering. Write directly in the formatted document, switch to source when you need it, and keep ordinary `.md` files in your own folders. It feels at home on [Omarchy](https://omarchy.org): it follows your Omarchy theme and font live, and it runs on Linux, Windows and macOS.

**Status:** early development. Builds of `main` are alphas such as **0.5.0-alpha.1**, and a stable release such as **0.5.0** promotes one tested alpha with a short plain list of what is new. The interface is available in English, Spanish, Catalan, Romanian and Chinese.

**No telemetry.** Omarkie never phones home: no analytics, no crash reports, no update checks, and the spellcheck dictionaries are built in.

Every change is AI reviewed and tested before it lands, with [no-mistakes](https://github.com/kunchenguid/no-mistakes) (automated review, tests, lint and CI).

## Features

- **Live Markdown editing**: headings, inline formatting, lists, tasks, tables (row/column grips, size picker), links, footnotes and YAML front matter. Edit code and formulas in place, or switch to the full source view.
- **Shared undo/redo**: rich and source views keep edits in order. Switching views preserves history; each IME commit remains one step.
- **Themes and fonts**: 17 built-in themes, including Toypora, Toyzetlr and live Omarchy themes, plus pickers for the text, heading, code and interface fonts. The fonts are bundled, so documents look the same on any machine.
- **Omarchy integration**: themes follow the current Omarchy palette and font, and update while the app is open when you run `omarchy-theme-set` or `omarchy-font-set`. Under Omarchy, Omarkie uses the Omarchy theme until you choose another theme yourself.
- **A focused writing space**: menu bar, outline, focus and typewriter modes, word counts, find and replace, and personal background images.
- **Optional reading tools**: fold callouts/tables, view and resize images, adjust width, use slash commands and navigate a right outline. Fifteen offline plugins: eight community plugins plus seven focused reading ports ([compatibility scope](docs/plugins.md)).
- **Works with Typora themes and plugins**: install compatible CSS themes and local plugins.
- **Files you control**: folder tree, full-text search, quick open, recent files, autosave, session recovery and external-change conflict detection. Syncthing-style folder sync and Google Drive sync through rclone, with side-by-side compare and recoverable conflict copies, plus an offline [phone companion](https://gafgpt-cmd.github.io/omarkie/) for notes, boards and Bases: [folder sync](docs/folder-sync.md#phone-companion).
- **Vault references**: Ctrl/Cmd-click wikilinks, aliases and tags; search tags; inspect linked mentions; see every note in a graph with zoom, a filter and a view around the open note. Ambiguous targets stay visible.
- **Document workflows**: generic OKF-ready new notes, lazy Properties, explicit note/folder conversion previews and copied OKF bundles. Existing notes never migrate silently.
- **Study and annotate**: preview converted-text cleanup, collect highlights and callouts, tuck scraps under paragraphs, and review spaced-repetition cards. See [Layers and Study](docs/document-workflows.md#layers-and-study). Glass ink follows paragraphs, table cells and list items through edits. Comment bubbles anchor to a page element, show an X-ray of what would be sent, and pin agent answers as cue cards. **Glass tiles** lay a clear square of ice over every block; marks ride their tile, **Move tiles** drags, sizes, turns or fuses them (keys: arrows, `[` `]`, `F`, `Delete` resets), and tiles fold away with their lines in Fold. Glass keeps its journals beside the vault, never inside your notes: [glass storage](docs/glass-storage.md). Move a vault with the **Sync** button through a git remote you already made: [git sync](docs/git-sync.md). Draw Excalidraw diagrams from the Glass **Sketch** button (was Boards), on by default and fully offline: [sketch](docs/boards.md). Open Obsidian `.canvas` boards and clip passages onto them: [canvas](docs/canvas.md). Margin cards embed a section, cache a Tutor answer or quiz a menu: [glass cards](docs/glass-cards.md). Pick any element and Change it — cover it on the glass or replace it in the page with a licensed picture or a Tutor rewrite: [glass swap](docs/glass-swap.md). Pin labels on a picture, hide them for an occlusion quiz, and fold the note to cues in exam mode: [glass study](docs/glass-study.md). Import Anki `.apkg`/`.colpkg` decks with their history and export cards back: [Anki](docs/glass-study.md#anki).
- **Study cockpit**: see [due cards, weak spots, unread sections, retention stats and a per-section mastery map](docs/document-workflows.md#study-cockpit) across the open folder. Offline, no setup.
- **Writing output**: templates, letterheads, [Zotero and Vancouver citations](docs/document-workflows.md#vault-bibliography), and [multi-note DOCX/PDF export](docs/document-workflows.md#project-export). Also includes link/asset reports and Markdown checks.
- **Private by default**: remote media and embeds are blocked until allowed. [Payload summaries and follow-up questions](docs/document-workflows.md#payload) and [LanguageTool](#grammar-with-languagetool) are on, and send text only when you confirm a request.
- **Images, math and diagrams**: [standalone images that fit the reading column](docs/document-workflows.md#reading-images), local and pasted images, Obsidian-style pictures (paths with spaces, `![[picture.png]]`, `![[picture.png|300]]`, `![[picture.png|300x200]]`, found anywhere in the vault), [section embeds](docs/document-workflows.md#section-embeds) (`![[Note#Heading]]`, live and read-only), [Obsidian Bases](docs/document-workflows.md#bases) (`.base` tables and cards with groups, totals and values you change in place, `![[file.base#View]]` embeds), `{width=300}` sizes and `file://` paths, offline MathJax, Mermaid and a [legacy sequence/flow subset](docs/diagrams.md). Optional uploads through a configured PicGo Server.
- **More than UTF-8**: UTF-16 LE/BE, GB18030, GBK, Big5, Shift JIS and Windows-1252. BOM and mixed line endings survive edits, transforms and undo.
- **Import and export**: HTML, PDF and PNG image (whole note or selected lines) built in, with optional smart punctuation (en/es/ca quotes, dashes, ellipses) for reading mode and exports; DOCX, ODT, RTF, EPUB and more through [Pandoc](https://pandoc.org/).

## See what it renders

Five illustrated introductions ship with the app in [docs/showcase](docs/showcase).
First launch opens all five, with the travel journal active.
Saved sessions and explicitly opened files take precedence; existing users keep their notes.
**Help → Showcase Examples** opens the travel journal and shows the Showcase folder, restoring missing notes and pictures without overwriting edits.
Each note demonstrates pictures, tables, formulas or diagrams. Every screenshot below is the real app.

| | |
| --- | --- |
| [![A travel journal with a sunrise photo, rendered in Omarkie](docs/images/showcase-travel.png)](docs/showcase/travel-journal.md) | [![A recipe card with a cake photo and an ingredients table](docs/images/showcase-recipe.png)](docs/showcase/recipe-card.md) |
| **[Seven Days on the Lighthouse Coast](docs/showcase/travel-journal.md)**<br>Local photos, highlights, quotes, callouts, footnotes and a packing checklist. | **[Midnight Lemon Olive Oil Cake](docs/showcase/recipe-card.md)**<br>A sized photo, aligned tables, task lists, a warning box and a little kitchen maths. |
| [![A space explainer with formulas and a distance table in a dark theme](docs/images/showcase-space.png)](docs/showcase/space-explainer.md) | [![A project plan with a flowchart, highlighted YAML and a caution box](docs/images/showcase-plan.png)](docs/showcase/launch-plan.md) |
| **[How Far Is a Light-Year?](docs/showcase/space-explainer.md)**<br>Inline and display math with MathJax, superscripts, a Mermaid diagram and Python code. | **[The Corner Garden: Launch Plan](docs/showcase/launch-plan.md)**<br>A table of contents, a Mermaid timeline and flowchart, checklists, budgets and highlighted YAML. |
| [![A page of short poems with an ink painting in the Warm Paper theme](docs/images/showcase-poetry.png)](docs/showcase/poetry-and-type.md) | |
| **[The Shape of Words](docs/showcase/poetry-and-type.md)**<br>Poems in type: bold, italic, strikethrough, highlights, sub and superscript, emoji. | |

The screenshots use five of the built-in themes: Toyzetlr, Toypora, Toyzetlr Night, Plain White and Warm Paper. All the art in the samples is original and drawn for this project.

## Themes and fonts

| Theme | Colors | Fonts |
| --- | --- | --- |
| **Toypora** / **Toypora Night** | Classic white page / soft night | Open Sans, 16 px, line height 1.6, 860 px column |
| **Toyzetlr** / **Toyzetlr Night** | Warm paper, green accents | Literata text, Inter headings and interface, JetBrains Mono code |
| **Omarchy (auto)** | Your live Omarchy palette | Your Omarchy font for text, headings, code and interface |
| **Omarchy colors · reading fonts** | Your live Omarchy palette | Classic reading fonts |
| **White paper · Omarchy headings** | Classic white page | Omarchy headings, Liberation Sans text |

Under **Preferences → Fonts**, choose the text, heading, code and interface fonts independently: Open Sans, PT Serif, Merriweather, Lato, Vollkorn, Literata, Inter, JetBrains Mono, Arimo, Tinos, your available Omarchy font, or the system fonts. Local-only fonts appear when they are installed. **Restore Toypora classic reading** brings back the classic set in one click.
On Electron, font and size changes survive an immediate quit. No extra Save step.

| Toypora | Omarchy | Fonts |
| --- | --- | --- |
| ![Toypora](docs/images/toypora.png) | ![Omarchy](docs/images/omarchy.png) | ![Font preferences](docs/images/fonts.png) |

## Install

Download the package for your distribution from [Releases](https://github.com/gafgpt-cmd/omarkie/releases/latest) and check it against `SHA256SUMS.txt`. Releases ship Linux packages; the Windows and macOS steps below apply to releases that include those installers.

### Linux

| Distribution | Package | Install |
| --- | --- | --- |
| Arch, Omarchy, Manjaro | `omarkie-<arch-version>-1-x86_64.pkg.tar.zst` | `sudo pacman -U ./omarkie-*-x86_64.pkg.tar.zst` |
| Debian, Ubuntu, Mint | `Omarkie-<version>-linux-x64.deb` | `sudo apt install ./Omarkie-*-linux-x64.deb` |
| Fedora, RHEL | `omarkie-<rpm-version>-1.x86_64.rpm` | `sudo dnf install ./omarkie-*.x86_64.rpm` |
| openSUSE | `omarkie-<rpm-version>-1.x86_64.rpm` | `sudo zypper install ./omarkie-*.x86_64.rpm` |
| Any x64 distribution | `Omarkie-<version>-linux-x64.AppImage` | `chmod +x` the file and run it |

`<version>` is a stable release such as `0.5.0`, or an alpha pre-release such as `0.5.0-alpha.1`. For alphas, Arch packages drop the hyphen (`0.5.0alpha.1-1`) and RPM/Debian package metadata uses `~` (`0.5.0~alpha.1`) so every package manager upgrades from alphas to the promoted stable cleanly. The commands match with `*`, so run them in the folder holding the one download.

On Arch, the package depends on `electron`, which pulls in the newest Electron series in the official repositories. Omarkie runs on the newest installed runtime it can use, including versioned packages such as [`electron45-bin`](https://aur.archlinux.org/packages/electron45-bin). It falls back to an older installed series (43 or newer) without prompting for an upgrade. If no usable runtime is found, the launcher prints an error and shows a critical notification when launched from the desktop with `notify-send` available.

Other packages bundle their runtime. All packages add the launcher and Markdown file association. Uninstalling keeps your documents and recovery data. AppImage may need FUSE 2; without it, run `./Omarkie-*-linux-x64.AppImage --appimage-extract` and then `./squashfs-root/AppRun`. Do not disable Chromium's sandbox.

#### Update, uninstall and clean up

To update, install the new package over the old one with the same command as above. There is no need to remove the old one first. On Arch, a rebuilt package with the same version number also replaces the installed one; on Debian, Fedora and openSUSE it needs `sudo apt reinstall ./<file>.deb`, `sudo dnf reinstall ./<file>.rpm` or `sudo zypper install --force ./<file>.rpm`.

| | Arch, Omarchy, Manjaro | Debian, Ubuntu, Mint | Fedora, RHEL | openSUSE |
| --- | --- | --- | --- | --- |
| Which build is installed | `pacman -Q omarkie` | `dpkg -s omarkie` | `rpm -q omarkie` | `rpm -q omarkie` |
| Uninstall | `sudo pacman -R omarkie` | `sudo apt remove omarkie` | `sudo dnf remove omarkie` | `sudo zypper remove omarkie` |

- Every build of `main` is an alpha (`0.5.0-alpha.1`, `0.5.0-alpha.2`, ...) toward the next stable release. A stable release (`0.5.0`) promotes one tested alpha from its exact commit, and later alphas count toward the next stable (`0.5.1-alpha.1`, or `0.6.0-alpha.1` after a breaking change).
- **About**, release titles and release notes show the logical version (`0.5.0` or `0.5.0-alpha.1`), whether it is **Alpha** or **Stable**, and a short plain list of what is new. Arch's `-1` package release stays inside the Arch package name only.
- Newer alphas, promoted stables and older `0.4.12` / `0.4.0.r<commits>.g<commit>` builds always sort in upgrade order across `pacman`, `dpkg` and `rpm`.
- For a bug report, give the version and the **Commit** line in **About**: it names the exact commit the build was made from. Unpackaged runs show `<version> (dev)` and no commit.

Uninstalling never touches your documents. Settings, recovery drafts, installed themes and plugins, and the background image stay in `~/.config/Omarkie`. Move that folder to the Trash to remove them as well, or to reset Omarkie to its defaults; unsaved drafts in it are lost. For the AppImage, delete the file.

### Windows

Run **Setup.exe**, choose a folder and launch Omarkie from the Start menu. The installer adds an optional desktop shortcut and Markdown file associations. The build is not code-signed yet, so Windows may show an unknown-publisher notice; only use downloads from this repository.

### macOS

Open the DMG and drag **Omarkie** into **Applications**. Requires macOS 14 or later on Apple Silicon. The app is locally signed and not notarized, so macOS may ask you to approve it in **System Settings → Privacy & Security**.

### Optional converters

Install [Pandoc](https://pandoc.org/installing.html) for DOCX, ODT, EPUB and other formats; select its executable in Preferences if it is not detected. Pandoc before 3.12.1 drops equations and table header rows from ODT, so ODT import with it goes through LibreOffice; install LibreOffice or Pandoc 3.12.1+ from its [releases](https://github.com/jgm/pandoc/releases). On Linux and Windows, legacy DOC/RTF import also needs [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/).

PDFs (Linux and Windows): **Open** a `.pdf`, or pass one to `omarkie`, and Omarkie opens a Markdown copy with its pictures, made by an external PDF-to-Markdown converter and kept in the data folder (`PDF/`), so an unchanged PDF opens again without converting. The converter is called as `<converter> <file.pdf> --output <folder>` and must write a `.md` file there. Omarkie uses `OMARKIE_PDF_CONVERTER` (a path, or a JSON list such as `["python3", "/path/to/orchestrator.py"]`), else a `pdf-converter` file with the same content in the data folder, else `pdf-md` on `PATH`. Without a converter, or when it fails, Omarkie offers to open the PDF in your PDF viewer.

### Read handwriting offline

- The pen in **Memory fold** and **Read** in Draw turn ink into text with [Tesseract](https://tesseract-ocr.github.io/tessdoc/Installation.html). Install it separately, with the language data for your app language: `eng`, `spa`, `cat`, `ron` or `chi_sim`.
- Nothing to set: Omarkie uses the `tesseract` it finds on `PATH`. A missing language or program = the buttons say so.
- To use another program, set `OMARKIE_OCR` before launching the app: one program, or a JSON list of the program and its arguments, with `{image}` where the picture goes. It must print the text. It wins over Tesseract.
- Tesseract is made for print: check what it read before you use it. No reader is bundled or downloaded.

### Read aloud offline

- Desktop: **More actions → Read selection or paragraph**, **Read from cursor**, or **Stop reading**.
- In Fold’s **Key** level, select the speaker to read the fold. In card review, enable **Speak questions** to hear each prompt. Revealing the answer stops speech.
- A selection takes priority. With no selection, read the current block or from the cursor to the end. Source mode reads literal Markdown and uses blank lines to find paragraph boundaries.
- Install [eSpeak NG](https://github.com/espeak-ng/espeak-ng) separately. Example on Linux: `OMARKIE_TTS='["espeak-ng","--stdin","-b","1"]' omarkie`.
- Set `OMARKIE_TTS` before launching the app. Use one executable name/path or a JSON array of the executable and fixed arguments. No shell. The program gets UTF-8 text on stdin and must own playback in the foreground.
- The read actions always show. No `OMARKIE_TTS`: Omarkie uses the first offline voice it finds on `PATH`: `spd-say` (speech-dispatcher), then `espeak-ng`, then `espeak`. None found = they say how to set it up.
- Omarkie starts only the configured or found program, only when asked. No speech engine is bundled. Use a trusted offline program; no eSpeak NG (GPL-3.0) code is included. The note is not edited.

## Build from source

Use **Node.js 26** and npm.

```sh
git clone https://github.com/gafgpt-cmd/omarkie.git
cd omarkie
npm ci
npm run package:linux   # DEB, RPM and AppImage in release/linux/
npm run package:arch    # Arch package on the shared Electron runtime, in release/arch/ (needs makepkg)
npm run package:win     # on Windows x64: installer and ZIP in release/windows/
npm run package:mac     # on macOS with Xcode Command Line Tools: release/native/Omarkie.app
```

## First steps

Open a Markdown file or a folder, or start from the Showcase examples (**Help → Showcase Examples**). Click the text to edit it. Enter continues a list or creates a paragraph; Tab moves through table cells.

| Action | Linux / Windows | macOS |
| --- | --- | --- |
| New document | `Ctrl+N` | `⌘N` |
| Open a file | `Ctrl+O` | `⌘O` |
| Save | `Ctrl+S` | `⌘S` |
| Preferences | `Ctrl+,` | `⌘,` |
| Toggle source view | `Ctrl+/` | `⌘/` |
| Find in the document | `Ctrl+F` | `⌘F` |
| Search the folder | `Ctrl+Shift+F` | `⌘⇧F` |
| Quick open | `Ctrl+P` | `⌘⇧O` |

### Spelling

- On by default, offline. Typos get a red wavy underline in the rich and source views. Code, math, links and URLs are skipped.
- Right-click an underlined word: pick a suggestion (undo reverses it) or **Add to dictionary**. With Layers on and the word selected, the same menu also has the study actions.
- Toggle: **Edit → Spell Check** (`F7`) or **Preferences**. Languages: **Preferences → Spellcheck languages**.

![Spelling suggestions](docs/images/spelling-suggestions.png)

### Grammar with LanguageTool

- Start the [self-hosted LanguageTool HTTP server](https://dev.languagetool.org/http-server) (LGPL-2.1). Omarkie does not bundle or start it.
- Run it from **Edit → Check grammar…**. Default: local server `http://localhost:8081/v2/check`, no setup; note text stays on this machine. Change it in **Preferences → LanguageTool grammar**.
- Local server not running: Check grammar says so and shows the start command (`java -cp languagetool-server.jar org.languagetool.server.HTTPServer --port 8081`).
- Language follows the app language (es, ca, en, ro, zh).
- For a non-loopback server, enter its HTTPS `/v2/check` URL and approve its exact origin. Redirects are blocked.
- Choose **Edit → Check grammar… → Send note**. Only this action sends the current Markdown (up to 20,000 characters) to the displayed endpoint. Check the server's data policy before sending sensitive text.
- Click an underline or pick a grammar finding. Choose a replacement to edit, or close to leave the note unchanged. Undo reverses the edit. Editing clears old findings.
- Desktop only. No requests on open or edit. Separate from offline spellcheck and Markdown lint.

## Development

```sh
npm ci
npm run dev:app   # Vite + Electron
npm test          # editor and file-layer unit tests
npm run build     # type check and production build
```

Full verification: [dependencies and commands](CONTRIBUTING.md#make-a-change).

Linux and Windows use Electron; the macOS release uses a native Swift/AppKit host with WKWebView. Both share the same TypeScript/React interface and editing model. Desktop suites, packaging and the project layout are described in [CONTRIBUTING.md](CONTRIBUTING.md) and [the architecture](docs/architecture.md).

## Performance targets

`npm run verify` runs the `test:perf` suites, so CI fails any exceeded [budget](tests/perf-budgets.json). No targets or fixtures relaxed.

- Method: 1 discarded warmup round, then the median of 5 fresh-profile rounds per metric; warm start and working-in-a-note metrics run in the first 3 rounds only, median of 3.
- Headroom: a median of 5 ignores up to 2 slow rounds, a median of 3 ignores 1; warmup keeps first-run disk and font caches out.
- CI absolute numbers: artifact `perf-results` (`test-results/perf/perf-results.json`) on every checks run.
- Last Xvfb CI before this budget gate: launch 1227, cold photo 181 (both over).

Local paired A/B for the budget gate: 12 alternating headless runs, fresh profiles, busy 8-core host (load 11–16). Relative change is the signal; absolute times are host-bound.

| Check | Before median (min) | After median (min) | Change |
| --- | ---: | ---: | ---: |
| Launch to readable note | 2327 (1633) | 1918 (1327) | −18% |
| First cold photo | 278 (174) | 230 (145) | −17% |

- Main process: feature modules (conversion, workflows, plugins, glass, sync, image tools) load on first use; startup file reads run in parallel; Showcase copies and opens notes concurrently; menu locales and the legacy codec load on demand.
- Renderer: one preconfigured sanitizer per config; emoji codes found by a linear scan, not a 1,900-name regex; emoji views skip a render round trip; a refreshed theme list with unchanged CSS no longer restyles the note.
- Photos: cold JPEG body read once and sent in 1 MB slices; preview cache lookups run in parallel.
- Stage timing fields: [architecture tests](docs/architecture.md#tests).

Working in a note (`tests/perf-desktop.mjs`, 1.5 MB note, local Xvfb; table numbers are medians of 5 rounds, the suite budgets a median of 3):

| Metric | Dev before | Dev after | Packaged before | Packaged after | Budget |
| --- | ---: | ---: | ---: | ---: | ---: |
| Switch between open notes | 106 | 60 | 107 | 55 | 90 |
| Open a note from outside | 237 | 190 | 252 | 201 | - |
| Main-thread blocking while typing | 374 | 0 | 435 | 0 | 150 |

- Spell check scans the note in a worker; the main thread only asks about new words.
- Character count reuses the last counts on switch back.
- The fold checker no longer loads at startup.
- Open from outside: gain too small for a budget that fails the old code without flaking; reported only.
- Reported, not budgeted: cold and warm start to first paint and to an editable note, key-to-paint latency, scroll step, side list open.

## Current limitations

- Documents are limited to 20 MB. Files over 12,000,000 characters, or with a single block over 256,000 characters, open in source mode.
- Legacy encodings without a BOM need an explicit encoding choice.
- Format conversion can change layout. Keep the original file when importing.
- Third-party themes, plugins, input methods and image hosts vary in compatibility.

## Contributing

Bug reports, focused fixes and reproducible examples are welcome. Start with [the contribution guide](CONTRIBUTING.md), then open an [issue](https://github.com/gafgpt-cmd/omarkie/issues) or a pull request.

## License

[MIT](LICENSE). Bundled fonts (Open Sans, PT Serif, Merriweather, Lato, Vollkorn, Literata, Inter, JetBrains Mono, Arimo, Tinos) are under the SIL Open Font License; MathJax and its fonts use Apache-2.0. Third-party dependencies keep their own licenses, and the packaged application includes their notices.
