# Omarkie AXI Manual (Agent Reference)

CLI bridge to drive a live Omarkie vault over local IPC. Base Markdown stays byte-identical unless the user clicks **Accept** in Omarkie.

## Preconditions

- Open the target folder in a running Omarkie window first (`omarkie-axi` talks to the vault's live socket; otherwise returns `Glass is not running in this vault`).
- Pass `--vault <dir>` or run with `cwd` inside the vault.
- Output format is TOON (compact YAML-like key/value). Parse `magnet.id` (not the top-level note `id`) when targeting magnets.
- Invoke via installed `omarkie-axi` or repo script `npm run omarkie-axi -- <args>`.

## Quick Recipe: Adorn a Markdown Note End-to-End

```bash
# 1. Inspect vault and note block hashes
omarkie-axi vault map --vault <vault>
omarkie-axi doc view <note.md> --blocks --vault <vault>

# 2. Enable Glass and drop stickies, AI cards, live calculators, stickers, arrows
omarkie-axi glass --on --vault <vault>
omarkie-axi glass add --note <note.md> --magnet s1 --kind sticky \
  --text "Key pearl" --color yellow --near "<unique quote>" --vault <vault>
omarkie-axi glass add --note <note.md> --kind card --card ai \
  --title "Check" --question "Why?" --answer "Because..." --near "<quote>" --vault <vault>
omarkie-axi glass card add --note <note.md> --card calc --title "MAP" \
  --formula "DBP + (SBP - DBP) / 3" \
  --inputs '[{"key":"SBP","label":"SBP","unit":"mmHg","default":110},{"key":"DBP","label":"DBP","unit":"mmHg","default":65}]' \
  --unit "mmHg" --precision 0 --citation "Standard formula" --near "<quote>" --vault <vault>
omarkie-axi glass add --note <note.md> --kind sticker --sticker star --near "<quote>" --vault <vault>

# 3. Snap-move, inspect layers, toggle/fade, bulk-clean or undo
omarkie-axi glass move --note <note.md> --magnet s1 --x 320 --y 16 --snap --grid 16 --vault <vault>
omarkie-axi glass layers list --note <note.md> --vault <vault>
omarkie-axi glass layers opacity --note <note.md> notes 80 --vault <vault>
omarkie-axi glass delete --note <note.md> --magnet s1 --vault <vault>
omarkie-axi glass restore --note <note.md> --magnet s1 --vault <vault>

# 4. Fold preview and clean export (source note untouched)
omarkie-axi fold show --note <note.md> --stop key --vault <vault>
omarkie-axi export --note <note.md> --mode cheatsheet --out <out.md> --vault <vault>
```

## Command Roster (Verified)

### Vault, Documents, Scraps & Proposals

| Command | Purpose | Key flags / notes |
|---|---|---|
| `vault map` | Inventory files, index status, magnet counts | `--vault <dir>` |
| `find <query>` | Full-text search across vault notes | `--limit <n>` |
| `doc view <note.md>` | Read note or block table with SHA hashes | `--blocks`, `--full` |
| `scraps list --doc <note.md>` | List Learning-mode study scraps | `--full` |
| `scrap add --doc <note.md>` | Pin a study scrap to a block or quote | `--block <hash>` or `--quote <text>`, `--text <text>`, `--sheet <id>` |
| `propose --doc <note.md>` | Draft a paragraph rewrite (user must Accept) | `--block <hash> --after-file <file> [--reason <text>]` |
| `proposals` | List pending edit proposals | `[--doc <note.md>] [--full]` |
| `element list` / `element show <id>` | Inspect page elements by ID | `--note <note.md> [--kind <kind>] [--full]` |
| `element swap` / `cover` / `restore` | Propose or cover an image/text element | Never pass `--online` without user consent click |

### Glass Magnets, Drag/Snap, Layers & Bulk Ops

| Command | Purpose | Key flags / notes |
|---|---|---|
| `glass [--on \| --off]` | Toggle Glass overlay on the active vault | `glass shared --on\|--off` for Shared Glass |
| `glass add --note <note.md>` | Add sticky, sticker, arrow, image, card, clip | `--kind sticky\|sticker\|arrow\|image\|card\|clip`, `--near <quote>`, `--magnet <id>` |
| `glass list` / `glass show` | List all magnets + anchors + coordinates | `--note <note.md> [--magnet <id>]` |
| `glass move` | Move/resize/rotate magnet with optional snap | `--magnet <id> --x <px> --y <px> [--snap --grid 8\|16\|24\|0]` |
| `glass edit` | Update text, colour, fold, wrap, tape, lock | `--magnet <id> [--text ...] [--color ...] [--folded\|--unfold]` |
| `glass delete` / `glass restore` | Soft-delete to Glass Trash or restore | Loop `glass delete` over IDs from `glass list` for bulk delete |
| `glass undo` / `glass redo` | Step session Glass history | `[--force]` |
| `glass layers list` | Read the 5 shared shelves + counts | Shelves: `ink`, `notes`, `media`, `cards`, `comments` |
| `glass layers show\|hide\|lock\|unlock` | Control a whole shelf at once | `glass layers hide --note <note.md> notes` |
| `glass layers opacity` | Dim a shelf (`0-100`) | `glass layers opacity --note <note.md> notes 60` |
| `glass merge-down <magnet>` | Preview (`--preview`) or merge into Markdown | User accepts in Omarkie; `glass merge-undo` reverses |
| `glass lift-up --element <id>` | Copy paragraph/image onto Glass; base untouched | `--note <note.md>` |
| `glass card add` / `eval` | Propose cited `calc` or `flow` interactive card | User clicks Accept in Omarkie before `eval` |
| `glass add --draft` / `--run <id>` | Land any mark as a dashed AI draft | `--by <name>`, `--credit '{"url","title","date","licence"}'`; one `--run` = one Undo step |
| `glass label add\|hide\|reveal` | Pin occlusion quiz labels on images | `--image <magnet> --text <name> --x <0..1> --y <0..1>` |
| `glass tracing add\|show\|hide` | Draw/toggle tracing sheets over an image | `--image <id> --sheet <id> --points <json>` |
| `compare set` | Control before/after compare slider | `--magnet <id> --value <0-100> [--swap]` |
| `measure scale\|line\|angle` | Calibrate and measure on images | Normalized `[0..1]` points; units stored literally |
| `glass timeline` / `scrub` / `growth` | Replay Glass history or Fold growth | `--at <ISO\|epoch ms>` |

### Tutor, Comments, Fold, SRS & Export

| Command | Purpose | Key flags / notes |
|---|---|---|
| `poll --wait --owner <name>` | Attach live to Tutor and Bubble asks | Use `--reply-to <id> --agent-reply <text>` to reply and keep listening |
| `reply <id>` / `status <id>` | Answer one ask or mark `seen\|working\|done` | `--text <text>` or `--file <file>` |
| `glass bubble list\|add\|reply` | Manage saved comment threads | Use `poll`+`reply` for live asks, not `bubble reply` |
| `srs due` / `srs review` | List due cards and grade FSRS review | `--card <id> --grade again\|hard\|good\|easy\|1-4` |
| `exam on\|off --note <note.md>` | Toggle Glass Exam quiz mode | Folds cards/labels/bubbles to cues |
| `fold show --note <note.md>` | Render folded note at a stop | `--stop full\|brief\|key\|takeaway\|topic\|estudio` |
| `fold poll` / `fold view` / `fold reply` | Process agent-backed Fold jobs | `--agent claude\|codex\|opencode`, reply with `--file <reply.json>` |
| `export --note <note.md>` | Export note + Glass artefacts | `--mode page\|flat\|handout\|cheatsheet\|bundle\|fold\|slides --out <path>` |
| `import --bundle <folder>` | Import a portable Omarkie bundle | `--vault <dir>` |
| `board add` / `board open` | Pin or open an Excalidraw board magnet | `--note <note.md> --near <quote>` |
| `board add --scene <file>` | Pin a board that already holds your sketch (Excalidraw scene JSON) | `--note <note.md> --near <quote> --scene <file>` |
| `canvas card\|edge\|group add` | Add a card, an arrow or a group to the note's JSON Canvas board | `--note <note.md> --text <md>`; `--from <id> --to <id>`; `--nodes <id,id>` |
| `study up` | Study it up, local tier: questions, highlights, Fold takeaways, outline, gaps (listed under What is missing) and a prepared note board, as one draft run | `--note <note.md> [--sentence "only cards"] [--run <id>]`; then add your own pieces with the same `--run` (those stand beside the local drafts) |
| `glass add --kind highlight\|cover\|link` | Mark the exact words: highlight, hide for recall, or attach a link/video | `--note <note.md> --near <words> [--color yellow\|blue\|pink\|green\|orange\|purple\|red\|gray\|#rrggbb] [--url <url>]` |

## Where the User Sees It (Omarkie Window)

Use these names when telling the user where to click. Same names as the menu bar and tooltips.

| CLI result | Window entry |
|---|---|
| `glass --on` | **Display → Draw**, or top bar **Draw** (`G`) |
| `glass layers …` | top bar **Layers** |
| `propose`, `glass card add` (proposed) | Accept / Reject on the paragraph or card |
| `glass add --draft\|--run` | Dashed frame with AI tag, ✓ / ✕ on the mark; **Layers** panel → **Drafts** row accepts per layer, per run or all |
| `glass merge-down` | **Merge down** on the mark |
| `fold show --stop <s>` | Fold bar stops: Full · Brief · Key · Takeaway · Topic · Estudio |
| `export --mode fold\|slides` | Fold bar **Compare and export** → **Markdown** / **Marp** |
| `srs due`, `srs review` | Bottom bar **Study** → **Study plan** → Review due cards |
| `poll` asks | Toolbar **Tutor**, or comment bubbles (**Ask here**, `Alt+?`) |
| Vault sync | Bottom bar **Sync** |

- Bottom bars: one job per button; dimmed = cannot run yet, tooltip says why. Full map: `docs/feature-coverage.md`.

## Real Gotchas (Verified Live)

| Trap | Fact / Fix |
|---|---|
| Sticky colours | Must be one of: `yellow`, `rose`, `blue`, `green`, `violet`, `slate` (`pink` is rejected). |
| Magnet IDs | Always pass `--magnet <id>` if you plan to `move`/`edit`/`delete` immediately, or read `magnet.id` (not the top-level note `id` hash) from output. |
| Calculator / flow cards | `glass card add --card calc` lands as `status: proposed; Accept it in Omarkie` until the user clicks Accept. |
| Quote marks | `--near` must be the exact words on the page; highlight/cover/link sit on them. `--url` http(s) only. |
| Agent runs | Same `--run <id>` on `study up`, `glass add`, `board add`, `canvas ... add` = one Undo for the whole run. |
| Tutor "Study it up" | Reply JSON only: `{"pieces":[{"kind":"sticky\|highlight\|cover\|card\|sticker","near":"exact words","from":["exact words",...],...}]}`; Omarkie lands them as drafts in the run. A `near` that matches no paragraph, or more than one, is skipped; so is a piece with a `from` quote the note lacks, or a number the note lacks. In the sections they cover, the pieces replace the run's local drafts the user has not touched. |
| Drafts | Stay out of SRS (`srs-card` refuses), export and Send to board until accepted. Credits: http(s) links only. |
| Five fixed layers | `ink`, `notes`, `media`, `cards`, `comments`. Never create per-element layers. |
| Bulk delete via CLI | Run `glass list`, filter by layer/kind, call `glass delete --magnet <id>` per target (all land safely in Glass Trash, undoable). |
| Direct file edits | Never overwrite base `.md` directly during a Tutor session; use `propose` or `glass merge-down --preview` so the user accepts changes explicitly. |
| Full command list | Run `omarkie-axi --help` (84 subcommands). |
