# Glass storage

Glass lives beside a vault, never inside its notes. The first glass change may add one hidden folder; opening a vault or switching Glass on adds nothing. Notes, attachments, `.obsidian/` and their timestamps stay untouched. Deleting `.omarkie/` restores the folder exactly.

## Layout

```
My Vault/
└─ .omarkie/                              the only added folder
   ├─ README.md                           one line per item
   ├─ settings.json                       vault id and storage mode
   ├─ notes.jsonl                         id ↔ vault-relative path ↔ fingerprint
   ├─ .gitattributes                      *.jsonl merge=union
   ├─ writer.lock                         one writer's host and pid
   ├─ glass/
   │  └─ Note title ~a1b2c3.jsonl          one append-only journal per note with glass
   └─ assets/
      ├─ Note title ~a1b2c3/              that note's glass images
      └─ boards/
         └─ <magnet>.excalidraw.json       optional Excalidraw scenes
```

- One journal per note, flat, even for 50,000 notes. The short id decides identity; the title is for people and is sanitized for Windows and exFAT (NFC, no `<>:"/\|?*`, no reserved names like `CON`, at most 120 bytes).
- Each journal line is one change: `{opId, op, magnetId, field, value, hlc, device}`. `opId` is deterministic (device + clock + op + magnet + field), so a duplicated line from a union merge or a sync copy applies once. The lines of one change, such as a new width and height, go out in one append and one fsync, so a reader never stops between two fields. A half-written last line is ignored on open. `field: "anchor"` holds the versioned landmark stack; see `glass-anchors.md`.
- Conflicts resolve per field by hybrid logical clock (time + counter + device), not wall time. Clocks compare at fixed width, so a legacy short clock keeps its order without being rewritten.
- `op: "delete"` is a tombstone with `op: "restore"` as its undo. The newest delete or restore wins, so an older device merging a late delete cannot resurrect a note the user already undid, and a field edit never clears a tombstone. Unknown operation kinds are kept and ignored, never rewritten.
- A repeated `opId` with a different payload is quarantined whole: neither copy is applied, the lines stay on disk, and the open reports the count and logs it. A line that does not parse is quarantined the same way, including mid-file.
- `.gitattributes` gives git a line union merge for every JSONL file, so two devices can both keep their lines. Union is only transport: dedupe, HLC order and tombstones all happen in the reader.

## Modes

| Mode | When | Where |
| --- | --- | --- |
| Inside | Default; the vault is writable | `<vault>/.omarkie/` |
| Outside | Read-only vault, or a vault that already has an outside store | Omarkie app data, `glass-vaults/<vault-id>/`, same layout |

The vault id in `settings.json` identifies the vault if its path changes. Outside mode records the vault path in app data so the next open finds the same store; an existing outside store stays outside after the vault becomes writable, so glass never seems to disappear. A registry file is a convenience only; the journals are the truth.

## One writer

`writer.lock` holds the host, process id and a random token. A second Omarkie window on the same vault opens read-only and says so; it reads journals but never writes. Closing the owner removes its own lock. A lock from a dead process on the same host is reclaimed. A lock naming *another* computer counts only on a mount two computers can open at once (network or FUSE, where polling watches for changes): a lock a folder-sync app copied into a local vault names a machine that writes nothing here, so it is reclaimed instead of making this device read-only.

## Failure behavior

- Disk full or any append error: the operation stays in memory, status reports the error and pending count, and the same line is retried with backoff. No existing byte is truncated.
- Every append checks the byte count returned by the write. A short write (a full disk can return fewer bytes with no exception) is a failure: the file is truncated back to the last complete line, the operation stays queued, and the status says the change was not saved. A torn line is never left behind.
- A partial append is rolled back to the previous complete line before retry.
- Crash or `kill -9`: the next open ignores the incomplete tail and repairs it before the next append. An unparsable line anywhere else is quarantined, not applied.
- Saving later works without restarting Omarkie.

## Sticky notes

- In Learning mode, press `G` to show Glass. Select the sticky-note tool, then click a paragraph, or press `N`. After one sticky lands, the tool returns to Select.
- Drag the top grip to move. Drag a right or bottom edge to resize.
- Pick a colour, fold to a dot, or delete. Open the pencil-case trash to undo.
- On a focused note: arrows nudge, `Enter` edits, `F` folds, `Delete` trashes, `Esc` exits editing.

## Scale, new editions, timelines and access

- A 1,000-page note builds its block model once per text. Scrolling only refreshes which mounted paragraphs the cached blocks point at, and the glass mounts boxes in the viewport plus 600 px overscan (cap 300; the focused magnet is always mounted). Page height is cached too, so scrolling never forces the 20,000-paragraph layout.
- Cold-open cost is the whole glass open after the editor's identical text extraction: live blocks, indexing, anchoring, placement, the page write and React's commit (`omarkie:glass-open`). Scroll cost is the magnet phase of the synchronous handler. Neither uses animation-frame deltas. On the 1,000-page fixture, 200 magnets stay inside the run-to-run spread of the full glass build, and their scroll cost is about 30 ms p95 (`scale.json` in the G19 evidence folder); the test fails above 500 ms of added open work, above 500 ms added scroll work, or on a 500 ms long task during that window. Measurements leave `omarkie:glass-measure` and `omarkie:glass-open`; long tasks leave `omarkie:glass-longtask` for CI.
- A new edition re-anchors every mark in one bulk pass. 80% confidence and up places it; 50–80% opens the "check placement" tray with the old and new quote and heading side by side; below 50% or a vanished paragraph opens "marks whose paragraph is gone". Place here, Keep, or Unanchor; nothing is deleted and the page is never rewritten.
- Offline journals from two devices merge per field by hybrid logical clock (time, counter, device), including tombstones and restore. `.gitattributes` line-union keeps both sides' lines; `tests/glass-offline-merge.test.mjs` runs a laptop offline hour against phone edits.
- Audio and video notes get a timeline magnet (`kind: timeline`, `src`, `title`, optional `duration`, `transcript`). Transcript rows are `[00:12.5] text` lines in the note. A timestamp magnet stores `kind: timestamp`, `timeline`, `t` and `label`. Clicking a pin seeks the player; a transcript row seeks and highlights; playback marks the active transcript row and pin. The card lists every pin.
- Every magnet has an `aria-label` and a keyboard stop. Culled magnets stay reachable through the single off-screen control, so a 2,000-magnet note does not put 2,000 tab stops in the page at once. Sticky colours also carry a shape mark; `prefers-contrast` and `forced-colors` keep borders and shape cues.
- RTL notes mirror x from the inline start, and trays use logical start/end offsets. The timeline axis stays left-to-right while its text mirrors. Anchors fold accents and never depend on the UI language, so mixed Spanish and English paragraphs match the same way.

## Pictures

A glass image is a photo magnet: it anchors to one paragraph like a sticky note and never writes the `.md`.

- Drop a file on the page, paste a copied picture, or use the pencil case Image tool. With Glass on, Learning mode hands file drops to the glass; its own image scraps are the legacy form, imported the first time a note's glass is listed.
- Original bytes stay untouched in `.omarkie/assets/<note> ~<id>/<human name>.<ext>`. Big photos (over 2 MB, 12 MP or 2400 px) also get `<name> ~display.webp`, so the page never decodes the original while scrolling. HEIC and TIFF need an external converter (`OMARKIE_IMAGE_CONVERT` or `image-convert` in app data) for that light copy; without one the magnet shows its file name.
- Chromium decodes EXIF orientation, so a phone photo keeps its upright aspect.
- Move: drag the picture. Free modes save x and y offsets from the paragraph; wrap modes re-anchor to the paragraph under the pointer when dropped.
- Resize: drag the corner handle, hold Shift to keep the ratio. Rotate: drag the round handle above the frame, Shift snaps to 15°.
- Wrap: left or right pushes the paragraph text aside with a real CSS float, capped at 60% of the measure so a readable column stays beside it; behind paints the picture under the page text and keeps its frame as the handle; in front paints above the text.
- Washi tape is decorative and rotates with the picture. Lock makes it refuse every gesture; unlock to move again.
- On a selected picture: `Delete` trashes it, `L` locks, `T` toggles tape, `[` and `]` turn 15°, arrows nudge (Shift arrows resize on free modes).
- The pencil-case trash restores it. Bytes are never removed by delete; the magnet's trash state is a journal tombstone.
- The renderer asks for bytes lazily near the viewport and caches one copy per magnet per session. No network.
- Limits: 64 MB per file, 48–4000 px per side, rotation ±360°.

## Pen, highlighter and eraser

- In Learning mode, press `G`, then Pen (`P`), Highlighter (`H`) or Eraser (`E`).
- Pen: width and colour popover above the active pen, with round colour swatches. Highlighter: chisel nib, translucent, multiplies under the text. Eraser: bite (partial) or whole stroke.
- Undo/redo: one stack for all Glass changes. Each stroke or eraser bite is one step.
- A stroke still in hand when its note changes, closes or is renamed, when Draw closes or when the app quits is stored as far as it was drawn, on the note it was drawn on. The same goes for a highlight along the words, a traced picture and ink on a page. If it cannot be stored, a notice names the note and says why.
- Pencil case: one Tab stop; arrow keys move between tools.
- A stroke splits per element box (paragraph, list item, table cell, formula, code block) and each part stays glued to its box through edits, reflow and scrolling. Ink drawn beside or below the text anchors to the nearest element.
- Points are stored as fractions of the box, so ink on the text stretches with it. A part that leaves its box also stores `drawn`, the box's width and height in pixels at that time: outside the box the ink keeps its distance in pixels from the nearest edge, so it stays put when a one-line paragraph wraps. The page scrolls far enough to reach the lowest ink.
- A note with no text has no element to hold ink, so the stroke hangs from the page itself. It keeps its distance in pixels from the note's first line, follows the width of the text column, and stays where it was drawn when text is typed, changed or deleted later.
- Pressure widens the nib. With a stylus present, fingers and palms leave no marks; a mouse works too.
- The page is never written; strokes live in the glass journal.
- Live ink repaints at most once per frame. Dense settled pen strokes share a bounded bitmap; translucent marks keep their SVG blending.

Agents read ink as SVG paths in percent of the anchored element box:

```sh
omarkie-axi glass ink list --note notes/map.md
omarkie-axi glass ink list --note notes/map.md --full
omarkie-axi glass ink delete --note notes/map.md --magnet m-6f2a1c
```

Each listed part names its `box`, the element it follows (`element.id`, `element.kind`, `element.line`), and the path in the box's own coordinates. With `--full`, a part that leaves its box also lists `drawn`; percentages below 0 or above 100 are measured against that size.

Ink drawn before the note had text lists `box.kind` as `page` and `element` as null. That box is as wide as the text and 1 pixel tall, starting at the note's first line.

## Stickers and arrows

- Sticker tool: pick a built-in mark (star, check, cross, warning, question, heart, 1–9, emoji) or choose a custom PNG/JPEG/WebP/GIF under 300 KB, then click a paragraph.
- Stickers are paper on the Notes & stickers layer: drag to move, drag the corner grip to scale, turn with the circular handle, `Delete` or the × to trash.
- Arrow tool: drag from a paragraph or sticker to another. Both ends stay anchored, so edits and reflow re-route the line.
- Selected arrows offer straight/curved, ink/red/blue/green, solid/open/no head, a label, and delete. Dragging an end near the viewport edge scrolls the page.
- When the other end is off-screen, the arrow ends in a labelled jump chip; click it to scroll there.
- Agent parity: `omarkie-axi glass add --note <note.md> --kind sticker --sticker star --near <quote> --magnet m-star`, or `--kind arrow --from element:<id> --to magnet:<id> --style curved --color red --head open --label "dose → mechanism"`.

## Renderer and agents

The Electron main process owns one `GlassService` per open vault. The renderer calls `window.desktop.glass({action})` and subscribes to `window.desktop.onGlassStorage(status)` for read-only, disk-full and recovery notices.

Agents use the same service through the local bridge:

```sh
omarkie-axi glass add --note notes/map.md --kind sticky --near "Closely spaced contour lines" --text "Steep here" --color rose
omarkie-axi glass move --note notes/map.md --magnet m-6f2a1c --x 64 --y 24
omarkie-axi glass edit --note notes/map.md --magnet m-6f2a1c --text "Steep here" --folded
omarkie-axi glass delete --note notes/map.md --magnet m-6f2a1c
omarkie-axi glass restore --note notes/map.md --magnet m-6f2a1c
omarkie-axi glass list --note notes/map.md
omarkie-axi glass show --note notes/map.md --magnet m-6f2a1c
omarkie-axi glass status
omarkie-axi glass add --note notes/map.md --kind image --file photos/harbour.png --near "Closely spaced contour lines" --wrap right
omarkie-axi glass edit --note notes/map.md --magnet m-6f2a1c --wrap behind --tape --lock
omarkie-axi glass move --note notes/map.md --magnet m-6f2a1c --x 64 --y 24 --rot -8
omarkie-axi glass move --note notes/map.md --magnet m-6f2a1c --x 403 --y 391 --snap --grid 16
```

A sticky note or picture anchors to the one paragraph holding `--near`; x and y are offsets from that paragraph, so the magnet follows it through edits and reflow. `--wrap` takes `left`, `right`, `behind` or `front`; `--tape`, `--lock`, `--rot` change a picture. Every CLI change reaches an open glass immediately. `--snap` runs the app's own guide rules on what a note can measure offline — the grid (`--grid 8|16|24|0`) and the magnets on the same paragraph — and returns the guides it used; the rendered text column and line glue are applied by the app on a real drag.

The verbs need the vault open in Omarkie, because Omarkie is the only writer.

## Moves, folders and drives

The vault's Markdown structure is owned by the vault, not by glass. A watcher sees moves and the next scan reconciles them.

- A single note moved to another folder keeps its id and journals; `notes.jsonl` gets one `move` line.
- A renamed folder that holds many notes gets one `folder old/ -> new/` line, not one line per note.
- A copy-then-delete move is treated like a sync tool: wait for the folder to go quiet, then pair it once.
- A move made while Omarkie was closed is paired on the next open by hash, then by name and heading shape.
- mtime is only a hint. On FAT/exFAT, where timestamps are loose, the hash decides; name matching folds NFC and case on drives that need it.
- Glass that cannot be paired goes to the lost-glass list. It is never deleted.
- The index lives at `~/.cache/omarkie/<vault-id>/index.db`, never in the vault, and can be rebuilt at any time.

`notes.jsonl` and the per-note journals are the truth. The index only answers search and move questions faster.

```sh
omarkie-axi vault map              # counts per kind, biggest folders, unindexed files, lost glass
omarkie-axi find "dose units"      # note text and glass magnets
omarkie-axi glass finder           # glass this computer knows from other folders
omarkie-axi glass bring --note notes/map.md
```

Opening another vault that contains notes this computer already has glass for shows a banner; **Bring glass** copies the known journals into that vault.

## Privacy and backups

Glass journals are plain files inside the vault, so the vault's existing git, Syncthing, Drive or backup setup carries them. The local index and previews live in Omarkie's cache, outside the vault, and can always be rebuilt. No network request is made for storage. Sync is explicit: it runs only when the user presses **Sync** or calls `omarkie-axi sync now`; see [git sync](git-sync.md).

Secrets never live in `.omarkie/`: that folder syncs to every device and backup. A sync token belongs in the OS keychain, and the app refuses to open a store whose settings carry one.
