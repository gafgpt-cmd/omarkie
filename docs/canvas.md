# Canvas

`.canvas` files in the open folder, in the [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) format Obsidian uses.

- Top bar **Board** (`X`): with a note open, **Read**, the note pulled apart ([document-workflows](document-workflows.md)). **Arrange** there opens the note's own board, filled. With no note open, **Board** opens the board used last.
- Every board in the folder: **All boards** in Read or on a board, or **Display → Canvas…**. An empty board is **New empty board** there. Old name: Canvas board.
- Cards: text (Markdown), note (live, optional `#Heading` or `#^id` subpath; a missing or repeated id shows a notice), link, group. Edges keep sides, ends, colour, label.
- Save: after a short pause; closing flushes. Writes are atomic and check the file hash first.
- Off until opened: the board UI is a lazy chunk; no `.canvas` read at startup.

## Note board (layer)

Each note has one paired board. It is a layer, on top of the Layers stack.

| Where | Does |
|---|---|
| Layers panel, **Note board** row | eye: board cards float beside the text they came from; none yet: an empty card says how to send one + **Open board**; count: cards from this note, `0` included; slider: their opacity; **Open the filled board**: the whole board |
| Ctrl+wheel out on the page (Board eye on), or in Read from the whole note | the filled board |
| Study plan, a weak spot | the filled board, at the part it comes from |
| **Display → Note board** | the note's board |
| **Board**, then **Arrange** | the filled board; **Read** there goes back |
| Selection popup **Send to** ▾ → **Note board** | quote card, linked back; Undo pill |
| Selection popup **Send to** ▾ → **A board you pick** / **Heading** | a card on that board |
| Glass: select a sticky, sticker, AI card, image or voice memo → **Send to board** | element card, linked back |
| Glass tray **Send ink**, then click a stroke | ink card, linked back |
| Comment bubble **Board** | comment + thread card |
| Tiles: selected tile **Board** | block card, Note text layer |
| Timeline **Send pin to board** | timestamp card; its **Play** chip plays the note from that second |
| Board toolbar **Fold board** | read-only outline: group = heading, card = bullet (reading order), connection = `A → B` line; rebuilt on every change; Esc or **Close** folds back |
| Board: text card from the note **Pin to note** | Glass sticky on the card's line; sticky **▦** opens the card on the board; Glass **Undo** takes it off |
| Board eye on: drag a margin card onto another passage, or focus it + `Alt+↑/↓` | re-anchor: the card now links to that line; pill **Undo** puts it back |

- Every Glass send shows **Undo** for 8 s: takes the card (and a note card it added) back off the board.
- Sending a block or mark the board already holds in the same words adds no card: **Already on this note's board.** Ink and quotes always get their own.
- Opening a board: spinner; Esc or click outside cancels. No answer in 10 s: picker back with **Opening the board took too long. Try again.**

- Storage: `<note>.canvas` beside the note. Loose notes (Downloads, home): app data `boards/`, never the folder.
- Made on first send or first open (Arrange, Open board, a weak spot). Read, showing the layer or counting never writes a file.
- First sent card adds the note itself as a card; sent cards stack to its right.
- Link: `x-omarkie-link` on the card (note, line, layer, element id). Obsidian ignores it.
- Card click (page or board **Jump to source**): goes to its place in the note; Glass elements get selected.
- Delete on the board: board only. A part of the note is **Take off** ([filling](#filling)). Delete in the note: card stays, marked **Gone from note**.
- Board toolbar: show/hide cards per source layer (Note text, Ink, Notes, Media, Cards, Comments). Page cards also hide with their Glass layer.
- Old path kept: **Canvas…** picker (was Canvas board…).

## Filling

Opening a note's board fills it: one card for each part, highlight, Glass item and ink drawing that has none.

| Rule | How |
|---|---|
| Only what is missing is added | a card is matched to its part by its words, then by its place in the note |
| A block or mark already sent | its card is the part's card; a block edited between sending and the first fill gets a second one |
| No card moves | a new card goes beside its neighbour, or in a free column on the right |
| A part edited in the note | its card follows, unless the card was rewritten on the board |
| A part deleted from the note | its card stays |
| **Take off** (`Delete`) | the part leaves the board and no later fill returns it |
| **Bring back** | every part taken off returns to its place, with its connections |
| Undo | one step for each |

- The note is never written.
- The list of parts taken off is in the board file, `x-omarkie-taken-off`; Obsidian ignores it.
- Equal paragraphs: of two with the same words side by side, the board cannot tell which one left the note.
- A board changed by another app while it fills is read again and filled once more, never written over.
- A note that cannot be read in time: its board opens as saved and says so. A board over the card limit stays as it was.

## Several notes on one board

| Control | Does | Saved as |
|---|---|---|
| **Add notes** | tick notes of the folder: they land closed, side by side, over nothing; one undo | note cards |
| Arrow at the top left of a note | opens the note into its parts where it sits, or closes it; cards beside it make room and come back | open: a group, `x-omarkie-note`. Closed: the note's file card, its parts folded in `x-omarkie-closed` |
| Drag a part out of a note | it stays out when the note closes | its own card |
| **Link** (`Ctrl+L`), then press a card; or drag the dot on a card's edge | links two cards | an edge |
| Link to a part of a closed note | holds to the note's card and goes back to the part when the note opens | the edge ends on the note's card, the part in `x-omarkie-held` |
| Number on a card | its place in the chain **Play** walks | nothing |
| **Play** | opens a closed note for its step and closes it after | nothing |
| **Scraps**, bottom left | loose text, pictures and parts. Type or drop to add; drag a card there, or select it and press **Put the selected cards in Scraps**. Drag one onto the board, or press **+** | a group named Scraps |
| **Take off** on a note | takes it off with its parts; **Bring back**, **Add notes** or opening its card returns it | `x-omarkie-taken-off` |

- Only notes inside the folder can be added.
- An unchanged part follows its note, closed or open. A part rewritten on the board stays as you wrote it.
- Play and the ledger skip Scraps; so do search, Tidy and the outline.
- Obsidian shows a closed note as its note, each link drawn to a card that exists, and Scraps as a group.
- Notes and groups cannot go in Scraps.
- A board opens at 75% zoom or closer, so text stays readable. **Fit** shows all of it, clear of the tools and Scraps.

## Board powers

| Control | Does | Saved as |
|---|---|---|
| Sticky | yellow sticky note | text card, `x-omarkie-kind: sticky` |
| Picture | photo card: preview + caption (double-click) | file card, picture copied to `<board> files/`, `x-omarkie-caption` |
| Pen / Arrow | draw on the board; Escape stops | SVG file card at the stroke, `x-omarkie-kind: ink` |
| Sketch | Excalidraw drawing; double-click edits it again | SVG with the scene inside, `x-omarkie-kind: sketch` |
| Pin (P) | card stays put on tidy | `x-omarkie-pin: true` |
| Search (Ctrl+F) | non-matches dim; Escape clears | nothing |
| Follow | arrows walk connected cards (Alt+arrow always) | local storage |
| Cork (Corcho) | cork, paper, pins, yarn; file unchanged | local storage |
| Tidy / Mind map | tree / radial layout; one undo restores | geometry |
| Play | story along the strings, Space / arrows, Escape stops | nothing |
| PNG / Print | board as on screen: PNG, or PDF page | file you pick |
| Supports / Contradicts (S / C), Weight (W) | typed, weighted string | `x-omarkie-relation`, `x-omarkie-weight` |
| Ledger | lists contradictions + text cards with no source (no clip, link, `[@cite]`, `[[link]]` or URL) | nothing |

- Picture cards are plain JSON Canvas file nodes: Obsidian shows them.
- Every board control shows for everyone: no levels, no hidden tools.

## Round-trip rules

| Kept as is | How |
|---|---|
| ids, node/edge order, geometry, colours, subpaths | written back unchanged |
| unknown fields on canvas, nodes, edges | carried through |
| unknown node types | board opens read-only |
| edges to missing cards | hidden, kept in the file |

Viewport lives in local storage, not in the file.

## Keyboard

| Key | Does |
|---|---|
| Tab, Enter / Space | focus, select a card |
| Arrows (Shift = 4 steps) | move selected cards one grid step; one undo step each |
| Enter / F2 | edit the selected text card, group name or link label |
| Ctrl+Enter | new text card |
| Ctrl+G / Ctrl+L | group selection / link: two selected are linked at once, one waits for the card you press next (Escape cancels) |
| Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y | undo, redo |
| Delete | remove selection |
| Escape | let go of the selection, focus stays on the board; nothing selected: close |
| + / - | zoom in / out |
| 0 | fit the board to the view |

## Mouse

- Empty board: a hint says how to add a card; the minimap shows once there are cards.
- Double-click empty board: new text card at the pointer.
- New cards open on the nearest free spot inside the view, clear of the toolbar, zoom buttons and minimap; a new card closed empty is dropped (no undo step).
- View full: the card goes to the nearest free spot outside it and the view pans just enough to show it.
- Drag a link from the dot on a card's edge and drop it anywhere on the other card.
- Double-click a link: edit its label (Enter saves, Escape cancels, empty removes it).
- Wheel over a card zooms the board; a card whose text overflows scrolls its text instead.

## Live UX check 2026-12-04

Real study flow on the running app: new board, cards, links, labels, zoom/pan, reopen, Explode → board.
Regression steps: `tests/canvas-desktop.mjs` (last run), `tests/study-canvas.test.mjs`.

| # | Found | Status |
|---|---|---|
| D1 | New cards (toolbar, Ctrl+Enter) stacked on each other mid-view | fixed |
| D2 | A new card closed without text stayed as an empty card | fixed |
| D3 | Wheel did nothing over any card, so zoom died on a full board | fixed |
| D4 | Escape on a card dropped focus out of the board; next Escape did nothing | fixed |
| D5 | No double-click to add a card | fixed |
| D6 | A link dropped on the card body (not the small point) was lost | fixed |
| D7 | Links could not be labelled in the app | fixed |
| L1 | Empty board shows no hint | fixed: hint, 5 languages |
| L2 | Minimap is an empty box on an empty board | fixed: hidden until there are cards |
| L3 | No keyboard zoom keys (Controls buttons only) | fixed: + / - / 0 |
| L4 | Explode snapshot cards are short; the chip row ate the height, text cut mid-line | fixed: short cards float the chips, text fits |
| D8 | Double-click near the view edge: card half off-screen, under the toolbar, zoom buttons or minimap | fixed |
| D9 | First card on an empty board jumped to mid-view, away from the pointer | fixed |
| D10 | Clip / Heading to board on a full view: card landed off-view | fixed: view pans to it |

Viewport reopen, close while editing, Explode → board layout: no defect.
Left by design: Explode fly-to-focus centres the focused card, so neighbours can sit off-view.

| Before (D1, D2, D6: stacked cards, empty card, lost link) | After |
|---|---|
| ![before](images/canvas-qa-before.png) | ![after](images/canvas-qa-after-label.png) |

| Before (D8: edge cards under the tools) | After |
|---|---|
| ![before](images/canvas-edge-before.png) | ![after](images/canvas-edge-after.png) |

## Outside edits

- Clean board: window focus reloads it from disk.
- Unsaved edits: banner offers keep mine, load disk, or save mine as a copy. Nothing is overwritten silently.

## Papercut clips

- Learning selection → **Send to** → **A board you pick**: a text card `> quote` plus `Snapshot · [[note#Heading|…]]`. Obsidian follows the link.
- Source kept in `x-omarkie-clip` (`file`, `quote`, `line`, `heading`): an unknown field, so other apps keep it.
- Snapshot never changes. Note edited so the words are gone: **Source moved** chip; jump to source refuses.
- **Send to** → **Heading**: a live note card on that section; it follows the note.
- **Ask Tutor**: user-triggered only. A preview shows exactly the selected clips first. No Tutor state in the `.canvas`.

## AI study plan

**AI study plan** in the board's tools (Arrange) opens a panel with three steps.

1. **Pick notes**: one folder's notes, or the whole folder. The panel names the notes, their characters, the program and the number of requests. Unsaved edits of a picked note are saved first.
2. **Send**: the program reads each note, then orders and links them. **Cancel** stops it. A request stops after 3 minutes.
3. **Accept or reject**: a reading order, links between notes and draft cards.

| Accepted | Becomes |
|---|---|
| Reading order | the notes on the board, chained in that order |
| Link | an edge between the parts it quotes, with its reason as label |
| Draft card | a card in **Study plan**, due now |

- One **Undo** takes back the last accept, its cards too. **Accept all** is one accept.
- A rejected piece leaves nothing. Nothing is saved before an accept.
- Each link and card quotes its notes word for word. One that does not is left out, and the panel says how many.
- **Plan without AI**: the folder's own order and cards from the notes' own words. No program runs, and it works offline.

What leaves the computer, only on **Send**:

| Sent | Never sent |
|---|---|
| Text of the picked notes, one request each; a note past 24,000 characters goes in parts | Ink, pictures, comments, scraps, other notes |
| One last request with titles and quotes only, for two notes or more | API keys: they are taken out of the program's environment |

- It goes to **Claude Code**, **Codex** or **Gemini CLI**, signed in to your own plan, with its tools off. An API key sign-in is refused.
- Your own standing instruction file for Codex (`AGENTS.md`) or Gemini (`GEMINI.md`) goes along, because the program adds it. Gemini CLI also makes a small request of its own to choose a model.
- Claude Code needs 2.1.248 or newer.
- A folder set to never go online is refused; plan it without AI.
- Do not send notes that name patients.

## Memory palace

- In **Estudio**, choose **Add to memory palace**, then pick a board or create one.
- Each note gets one study sheet snapshot per board. Re-adding centers the card without changing its text or position.
- Move and connect the cards like any others. The `.canvas` has the sheet, AI attribution and source quotes, so it opens in Obsidian without Omarkie.
- **Spatial recall**: in **Test me**, a due card that sits on its note board asks where it was; the answer flies it there among its blurred neighbours. Switch in Test me, on by default.

## Offline

- Only **Send** in the AI study plan reaches the network, through the program you chose.
- Link cards render URL text only; no fetch, no favicon, no preview.
- Desktop test (`tests/canvas-desktop.mjs`) asserts zero HTTP(S) requests through open, clip, edit, reload, conflict, jump and Tutor preview.

## Dependency: @xyflow/react

Installed npm dependency, not vendored or ported. Adoption gate:

| Package | Version | Licence | Install script |
|---|---|---|---|
| @xyflow/react | 13.0.3 (exact pin) | MIT | none |
| @xyflow/system | 1.0.1 | MIT | none |
| zustand (nested) | 5.1.0 | MIT | none |
| classcat | 5.0.5 | MIT | none |
| react-compiler-runtime | 1.0.0 | MIT | none |
| d3-drag, d3-selection, d3-zoom, d3-interpolate, d3-transition | 3.x | ISC | none, already in tree |

- Egress: only URLs in the code are `reactflow.dev` help/attribution strings; never fetched.
- Attribution badge hidden (`proOptions.hideAttribution`, allowed by the MIT licence); credited here.
- No telemetry or phone-home in the package.
- Update owner: whoever bumps the pin re-runs `tests/canvas-desktop.mjs`, `tests/explode-desktop.mjs` and the egress grep.
