# Document workflows

- File → Document tools: OKF, templates, citations, upkeep.
- File → Properties: preview one YAML property, then apply to draft.
- Ctrl/Cmd-click wiki links and tags in rich mode.
- Ambiguous targets list every candidate. Missing targets never create files.
- Heading and paragraph fragments (`[[Note#Heading]]`, `[[Note#^id]]`) open their target line.
- A note opened alone in Home, Downloads, Desktop or a folder of over 500 entries: Markdown and wiki links open neighbouring notes in that folder or below it. The folder is not indexed, so a wiki link to a note not yet opened needs its exact file name and path: capitals count, aliases and subfolder searches do not.
- Open a folder before vault search, linked mentions or graph.
- Graph: see [Vault graph](#vault-graph). Reports use the bounded inventory below.

## Vault graph

- File → Vault graph. Loads only when opened. Every note of the folder is one dot; a line joins two notes when either links to the other.
- Bigger dot: more links. Open note: accent colour with a ring.
- Hover a dot: its path and its links. Click it: opens the note.
- Zoom: wheel, pinch or the corner buttons. Drag to move. Keyboard, with the picture focused: arrows move, `+` and `-` zoom, `0` fits.
- Filter: every word must match the path, an alias or a tag. `#word` looks at tags only. Case and accents are ignored.
- **Around the open note**: notes up to 1, 2 or 3 links away, laid out on their own.
- The list below the picture holds the same notes, 100 at a time, for keyboard and screen reader.
- A link that several notes could answer draws no line. Images draw none.
- Reduced motion: only the settled picture shows.
- Unsaved drafts count. Nothing is written.
- macOS app: draws the bounded inventory below and says when it is incomplete.

## Section embeds

| Syntax | Shows |
| --- | --- |
| `![[Note]]` | whole note, no frontmatter |
| `![[Note#Heading]]` | heading + its section, to next heading of same or higher level |
| `![[#Heading]]` | section of this note |
| `![[Note#Parent#Heading]]` | nested heading path |
| `![[Note#Heading-1]]` | 2nd duplicate heading (`-1`, `-2`: same ids as heading links) |
| `![[Note#^id]]` | the one paragraph that ends with ` ^id`, without the id |

- Read-only preview in rich mode and reading layer. Source stays the line you wrote.
- Click the title, or Ctrl/Cmd+Enter on the line: opens the source note at the heading. Arrow keys stop on embed lines.
- Paragraph ids: letters, digits, `-`, `_`; upper and lower case match alike.
- At the end of a list item, ` ^id` names the item with its sub-items. Alone on a line, `^id` names the block above: a list, table, quote or code block.
- A missing id, or one used twice in the note, shows a notice. Nothing is picked for you.
- Headings and paragraph ids in fences and frontmatter never match. Exact heading text wins over slug match.
- Paths and images inside the section resolve from the embedded note's folder.
- Unsaved drafts win over disk. Every open note embedding a changed note refreshes, no save needed.
- Visible states: missing note, several notes (write the folder), missing heading, duplicate heading, missing paragraph id, duplicate paragraph id, self/cycle, too deep (4 levels), too long (512 KiB total).
- Vault notes only. No remote loads. Local reads: 64 notes per batch, 8 MiB per note, inside the vault.
- HTML/PDF export: section or paragraph text frozen in, title links to the source note.
- Word and the other Pandoc formats, one note or a whole folder: the section's or paragraph's text stands in place of the embed line, with its lists, tables, pictures, footnotes and links. In a table cell, heading or bold text it becomes running text.
- Audio, video, PDF and canvas embeds become their file name there, or the label after `|`: `![[talks/lecture.mp3]]` reads `lecture.mp3`. No link: the exported file can be saved anywhere.
- A note or base embed without text stops a Pandoc export before a file is written, listed as `note:line`.
- Saved Markdown keeps `![[...]]`. Vault bundle: embed becomes a link to its note; an unresolved embed stops the export at `note:line`.

## Bases

Obsidian `.base` files: a table or cards of vault notes, with values you can change in place.

- New: File → New Base…, or right-click in the file list. It lists the notes in that folder and the folders inside it.
- **Columns and groups**: add or remove columns, pick a total for each, group the notes and set the group order. Each choice is saved in the `.base` file; everything else in the file stays as written.
- Change a value: click it. Enter saves, Tab saves and goes to the next one, Escape leaves it. A tick box changes on the click.
  - By keyboard: Right (F2 in cards) goes from a row to its values, Enter types, Left goes back.
  - The value is written to that note's properties. The rest of the note stays byte for byte.
  - A note open in the editor takes the value into its draft, and is saved as you save that note.
  - `file.*` columns and nested values cannot be typed.
- Undo and Redo: Ctrl+Z, Ctrl+Shift+Z or the buttons, for values and for columns and groups. They stay after the Base closes, until the app does.
- A value that changed in the file meanwhile is not overwritten: a notice says nothing was written.
- Open from the file list or Quick Open. View tabs on top.
- Keyboard: Left/Right/Home/End switch views; Tab into rows or cards; Up/Down/Left/Right/Home/End move; Enter or Space opens the note.
- Embed in a note: `![[file.base]]` (first view) or `![[file.base#View]]`.
  - Read-only, live, click a row or card to open its note.
  - Ctrl/Cmd+Enter on the embed line opens the full base.
  - Unknown view: notice, first view shown. Missing or ambiguous file: notice.
  - HTML export keeps the rows as drawn. Word and the other Pandoc formats get them as a table; an unknown view stops the export.
- Live: drafts, external edits, renames and deletes update rows. No reindex, no save needed.
- Opening a Base writes nothing; only a change you make does. In the [phone companion](folder-sync.md#phone-companion), **Edit source** changes its text. No network. No JS, DataviewJS, remote data or executable formulas.

| Part | Supported |
| --- | --- |
| `filters` (global + per view) | `and` / `or` / `not`, comparisons, `&&` `\|\|` `!`, `+ -` dates and durations (`"1 week"`, `"3M"`) |
| Functions | `file.hasTag`, `file.inFolder`, `file.hasProperty`, `date()`, `now()`, `today()`, `number()`, `list()`, `if()` |
| Methods | `contains`, `containsAll`, `containsAny`, `startsWith`, `endsWith`, `lower`, `upper`, `trim`, `isEmpty`, `isTruthy`, `toString`, `.length` |
| Columns (`order`) | `file.name/basename/path/folder/ext/size/ctime/mtime/tags`, note properties (`author`, `note.author`, `note["x y"]`) |
| `properties.*.displayName` | column titles |
| `sort`, `limit` | yes; empties last, then path order |
| `groupBy` | one property, `ASC` or `DESC`; notes without it come last under "No value" |
| `summaries` | Sum, Average, Median, Min, Max, Range, Stddev, Earliest, Latest, Checked, Unchecked, Filled, Empty, Unique; per group and for all notes |
| View types | `table`, `cards` (title + property list); others shown as a table |

Not supported, with a visible notice: `formulas`, custom `summaries` formulas, unknown keys, unknown functions or fields (e.g. `file.backlinks`).

- Unsupported filter part: not applied, never hides rows. View flagged "may list extra notes".
- `limit` cut: count shows "Showing N of M".
- Bounds: 256 KiB `.base`, 4096-char expression, depth 48, 500 filter conditions, 64 views, 1000 rows drawn.
- Notes that fail to read are counted, not guessed.

## Reading summary

- File → Collect highlights and callouts.
- Collects `==highlights==` and `> [!type]` callouts from the current draft, in source order.
- Opens a separate Markdown draft. Save it wherever you want.
- No matches: no draft. The source note stays unchanged.
- Parser: existing markdown-it (MIT). [Quartz](https://github.com/jackyzha0/quartz/blob/v4/quartz/plugins/transformers/ofm.ts) (MIT) reviewed; no code copied.

## Source safety

- Opening/saving existing notes never adds metadata.
- New notes declare generic `Reference`; no inferred domain type.
- Properties edit YAML node ranges, not a whole-document serializer.
- Unknown YAML fields/comments and body text remain unchanged.
- Cyclic YAML aliases stay intact; their value is source-edit-only in Properties.
- Note/folder make-ready previews each proposed change; index.md/log.md are excluded.
- Validation: only the selected folder's root index.md may declare `okf_version`. Other index metadata and all log.md frontmatter are rejected.
- Apply uses editor history; normal conflict-aware saving remains responsible for disk writes.
- Re-preview after any intervening edit.
- Properties preserve mixed line endings through the byte-aware model and shared undo history.
- Upkeep reports only. No asset deletion.

## Clean converted text

- **File → Clean converted text** opens a read-only preview. **Back to source** or `Esc` closes it without applying. See [preview media](#preview-media).
- Show changes compares the changed Markdown range. Bake into source applies one undoable edit. Save/Autosave writes it normally; Undo restores the original Markdown.
- A change to the note or its disk revision requires a fresh preview.
- Built in: conservative dehyphenation, page furniture at explicit page breaks, headings, lists, pipe tables, adjacent captions and missing frontmatter. Existing frontmatter is preserved.
- Optional desktop hook: set `OMARKIE_CLEAN_SCRIPT` to an executable path or a JSON array of executable and arguments.
- The hook runs the installed Stage 2 p01–p07 CLI on a private UTF-8 scratch copy: `source.md --passes 1,2,3,4,5,6,7 --report report.json`. No pipeline code is bundled or copied.
- The hook receives no original path. Asset-dependent repairs cannot inspect the source folder. Failed hooks leave the document untouched; unset the hook to use the built-in cleanup alone.

## Layers and Study

- Toggle **Layers** in the title bar, **Display**, or **Plugin Manager** (listed there as Layers and study). Shortcut: `Ctrl+Shift+Y` (`⌘⇧Y` on macOS). Saving study items and using Tutor require a saved note inside an open vault.
- **Layers** lists every layer and study sheet on the left. The eye shows or hides one; press its name to show it alone and send new notes there; **…** holds opacity, lock, rename and clear. **Study** in the title bar opens a floating bar: Quiz, Cards, Review, Fold and **More**.
- **Display → Source code mode** (`Ctrl+/`) switches the current note between rendered view and source without changing the global preference. The base stays locked while Layers is on.
- Tutor uses the right Payload slot. When Tutor is unavailable, including on a standalone note, enabled [Payload](#payload) still offers confirm-before-send questions. In a half tile, opening either right panel closes the Files drawer and vice versa.
- `Alt+Enter` focuses the selection actions. `N` note, `D` doubt, `W` correction, `A` ask, `E` explain back, `Q` quiz, `C` card, `P` propose, `1`-`8` highlight colour.
- **Understanding** (**Study → More**) cycles each paragraph through not rated, lost, shaky and solid. Quiz feedback can set the same rating. Ratings are stored with the anchor, not in Markdown.
- **Search scraps** searches the whole vault. Electron and macOS match word prefixes across scrap text, questions, and anchor quotes in the current journal. Neither writes a separate index to disk.
- Click a paper tab to fold or unfold a note. Drag its tab or header to another paragraph, onto a note to stack, or into **Loose scraps**. **Move** also lets you click a paragraph.
- Drop a PNG, JPEG, GIF, or WebP onto the page, or paste a copied image. Drop to the left or right of the paragraph; text wraps around the picture. Several dropped or pasted at once are one **Undo** step.
- Drag the picture or its grip to move it. Drag the resize handle on the inner edge. **Peel off** removes the scrap; **Undo** restores it.
- **Write into note… → Accept** imports the image as a note asset and inserts `![label](path){width=240 float=right}`. Save the note as usual. Other Markdown apps can still render the image.
- Hold the backtick key to see the base page. Turn off **Layers** to edit Markdown.
- **Incremental reading** (**Study → More**): a bounded daily passage from a saved note: one section, past the frontmatter, shown without Markdown marks; its bookmark survives edits. **Extract to Glass** keeps exact text; pick an extract, select the answer, preview the cloze and **Schedule cloze** into the FSRS queue. Keys: arrows select a sentence, `Shift` extends, `Enter` extracts, `C` opens cloze. Undo restores the passage or extract; the note is never rewritten.
- **Fold view** (`Ctrl+Shift+H`, `⌘⇧H` on macOS; also Display menu, toolbar overflow, Study bar) replaces the page with a read-only fold and turns Learning mode on. Local stops: Full, Brief, Key, Takeaway, Topic; Brief hides when it keeps every word of Full. Estudio is model-written. Opens at Key; stop is session-only.
  - Keys: `[` `]` (or `←` `→` on the page) step, `1`-`6` jump, `↑` `↓` move between lines and seams, `Esc` closes peek → Cómo creció → Corte → picked passage → fold mode → fold (leaves at the fold's top line).
  - Evidence peek: `Enter` or `Alt`+click a line. Shows the line's Full source + `Source · line N` + its role (red flag, else the model ladder's role when written). Stop never changes. `Esc` closes it at the same y.
  - Open in editor: `Shift+Enter` (or the peek button). Fold closes, source line lands at the same y, its block flashes 1.2 s. `Esc` or **Back to fold** reopens the fold there.
  - Rayos X: hold `Alt` (or press-hold the pen) for a lens showing the source + marks under the pointer. No layout shift. Keyboard: lens sits on the focused line.
  - Ask the fold (OM-125): `?` on the focused line, a pen circle around a line, or **Why this line?** on the evidence peek. `?` again or `Esc` closes.
    - Tutor card, labelled **Local · fold rules, no model**: the rule that kept the line, kept and dropped sentences quoted verbatim with their source line, lines it stands for (Takeaway, Topic).
    - **Meaning dropped**: negations, conditions, numbers, scope the OM-109 checker finds in the dropped text. Runs off the main thread.
    - **Ask {model}** only on a ready Ladder route (Preferences → Fold); names the destination first. Never automatic. Cancel drops it.
    - Model answer labelled **AI · route**; quotes not found in the note are left out and counted. Local route, unsaved note or no vault: local answer only, with the reason.
    - Agent route: the question arrives as an `ask` job in `omarkie-axi fold poll`; reply `{why, dropped, quotes}`.
  - **Corte** (`C` or bar button): divider over the page. Left = Full, right = current stop; dropped words tinted. Drag or `←` `→` `Home` `End` move it.
  - **Cómo creció** (`T` or bar button): read-only replay of how the fold grew. One range over every moment a mark was born or left, or a card turned ⚡.
    - Shows: highlights (from their study stamp), Glass magnets (journal clocks: add, delete, restore), study cards on their magnet's line (glass on), ⚡ = first FSRS lapse.
    - `←` `→` `Home` `End` step; **Play** steps every 0.45 s; `Esc` or **Back to now** returns to the live fold. Highlighting, Corte and fold modes are off while it is open.
    - Counts per moment: Marks, Cards, Weak spots. Out-of-fold chips and stop ticks follow the moment. Agents: `omarkie-axi glass growth --note <note.md>`.
  - **Fold modes** (range collapse, **Marks**, **Hits**):
    - Range collapse: pick two passages with `R`, `Shift`+click, or a two-finger pinch-in to fold everything between them under one seam (`~N ¶ folded` + their Takeaway lines, else Key lines). Click, `Enter`, or pinch-out on a seam opens it and focuses its first passage. Adjacent passages fold nothing. Off in Corte, Cómo creció, Topic, Estudio, New edition, or short notes.
    - **Marks** (`M` or bar button): keeps only marked passages and folds the rest under seams; disabled with no marks.
    - **Hits** (`/` or bar button): keeps only passages matching the query (case- and accent-blind across Full text, seeded from the editor's active search) and highlights matches on the page; `Enter` jumps to the first hit. Empty query or no hits hides nothing.
    - Kept passages, unfolded seams and opened neighbours show even when the active stop drops them; entering **Marks** or **Hits** from Topic switches to Key, and switching to Topic leaves the mode.
    - Neighbours (`+`/`=`, `Ctrl`+wheel up, or two-finger pinch-out on a shown passage): opens only the hidden passage immediately before and after it.
  - Drag the level bar or `Ctrl`+wheel to scrub between stops; release settles on the nearest. `Ctrl`+wheel over one unit folds only that unit (`Ctrl`+wheel up beside a seam opens neighbours first).
  - Topic shows **Cards** or **Map** (toggle remembered): each section's lead line, author words only; tables, code, formulas and images as chips. Click or `Enter` opens that line at Key, at the same height. Cards: arrows move by card and row. Map: `↑` `↓` walk, `←` parent, `→` first child.
  - Drag-out: grip beside a line (or `D`, `Shift+F10`, menu key) sends it with its Full evidence to a study sheet, **Loose scraps**, or the page: a scrap anchored to the evidence, or with Glass on a `fold` card that unfolds to it. **Show on page** jumps there; **Undo** removes it.
  - Other apps and notes: drag the grip out or `Ctrl+C` on a focused line. Carries `text/plain`, `text/markdown` (linked excerpt: line, quoted evidence, `[[Note#Heading]] · L<n>`), `application/x-omarkie-fold+json`, `text/uri-list` (`omarkie://open?note=…&line=…&stop=…`, saved notes only). Pasting or dropping it into an Omarkie note inserts the linked excerpt. Opening the link opens the note in Fold view at that stop, focused on the line.
  - Pre-fold strip, above the first line: what the fold keeps (`Fold keeps 2 highlights · 1 card · 2 red flags`) + **Adjust**. Opens by itself on a note's first fold, then stays one line.
    - Ticked groups reach Takeaway in the author's words. Suggested (local rules, no model): keep highlights, ink, cards, magnets, red flags (contraindicated, do not use, avoid, never, maximum dose, do not exceed, warning, black box; ES too); let labels and arrows fold. "No contraindications" is not a flag. Choice saved per note.
    - `Tab` into the list, `Space` toggles, **Use suggestions** resets, `Esc` closes it back to **Adjust**.
    - **Make cards** opens card drafts from highlights without a card; nothing saves until you save.
  - Hints, never applied by themselves: ★ your pin, ⚑ suggested red flag, `Negation/Condition/Limit/Number kept` when the plain stop would drop it; **Keep** on an out-of-fold chip keeps that group.
  - **New edition** (`E` or bar button): compare this note with an earlier edition of it. Picker lists open notes and vault notes, look-alike names first; type to filter, `Enter` picks.
    - Shows only changed units, by section: `+` Added, `−` Removed, `~` Changed. Inserted words underlined, dropped words struck through.
    - Fact chips: numbers old → new, new never-dos (with their clause), dropped conditions/scope/hedges. Summary strip counts each; unchanged units stay hidden.
    - Stops fold each card locally, no model. Keys: `↑` `↓` cards, `Enter` Full, `Shift+Enter` opens the line in the editor, `Esc` folds the card back, then leaves.
    - Folding runs in a worker; a 50 kB pair stays under 50 ms per main-thread task.
  - Lecture notes (a `![[x.m4a]]` embed plus `mm:ss.t` paragraphs): Topic lines and cards show `▶ mm:ss`; click or `Enter` opens at Key and plays from that second. The bar gets a play/pause button (`Tab` to it; `Space`/`Enter`). The playing paragraph is marked as it goes.
  - **Estudio** (`6`): source-linked study sheet. Choose its model in **Preferences → Fold**. **Write study sheet** starts the run; opening the stop does not.
    - **Wide** fits two columns at ≥1100 px when the reading area has room. Smaller windows stay in one column.
    - Hover a fact, table cell or flow arrow for the quote. Click or `Enter` unfolds it; `Shift+Enter` opens the source. Coloured dots are projected Glass marks.
    - **Verify this sheet** checks the numbers on a current, saved sheet with the allowed Estudio agent. It sends numeric cells and their context, not the note. Plain Payload does not retrieve sources.
    - Cells the agent cannot support stay flagged. Open a checked cell for its reported passages, PMID/DOI and retrieval dates. Decisive values need two papers. This is an AI check, not independent validation. Results stay in the active Fold session and never change the note.
    - Tarjetas preview the questions and answers. Nothing is added to the card queue.
    - Cached sheets open offline. Short notes show **Too short to fold**.
  - **Export [stop] as Markdown** in the Fold bar: saves the current stop to a new file. Uses the saved note, not the personal marks or temporary peeks. Estudio includes cached facts, source quotes, and flows as numbered steps or, when they branch, as Mermaid diagrams; no model call.
  - **Export [stop] as Marp slides** (Key or Estudio): editable 16:9 Marp Markdown in a new file. Key keeps the author's words; Estudio uses the cached sheet with its evidence and AI attribution. No model call. External media stays linked; existing files are never overwritten.
  - CLI: `omarkie-axi fold show --note <note.md> --stop <stop> --full` reads the same stop. `omarkie-axi export --mode fold --note <note.md> --stop <stop> --out <file.md>` saves it; `--mode slides --stop <key|estudio>` saves slides. Stops: `full`, `brief`, `key`, `takeaway`, `topic`, `estudio`. Relative links point back to the original files.
  - **Patient handout** (`P` or bar button): offline draft from matching note sections (what you need to know, what to expect, home care, medicines, when to get help, contact and follow-up). Doses, warnings and conditions stay verbatim. Edit, preview, tick the review box, then **Save printable handout** (A4 HTML). The note never changes; a changed note asks for a rebuild.
  - **Fold a whole course**: right-click a folder in Files. One read-only sheet of whole author passages from every note below it, each with a source link, plus missed reviews from FSRS and Study cards. Paged; no model, no network.
  - **Tu pliegue**: your own weights over the fold. Local stores only (FSRS reviews, Glass marks, doubts, exam misses, sections read); no model, no network.
    - ⚡ weak spot: a card you forgot (lapse or last answer Again) or an Estudio exam cell you missed. Rider beside the line's ★; ⚡ never replaces ★. Heaviest first, then document order.
    - Strip line: `⚡ 2 weak spots · ? 3 doubts`; either opens Estudio.
    - Estudio **Weak spots**: cue → answer, why (`Forgot 2 times in review`), **Accept** turns a missed exam cell into a review card. **Dudas**: each doubt (Doubt scraps, Doubts sheet, `?` stickers) with the exact sentence it sits on and your words.
    - Topic `◌`: a section you never opened. Read = 1 s on screen at Key or wider, in the fold or the editor.
    - Ranked at render. Never in `fold.json`, the fold cache key, pins, exports or the note.
- **Board, Read** (`X`, or **Board** in the top bar; was Explode): pulls the page apart into its parts in one column, opening at the part in view. Never edits the note text.
  - Visible highlights and Glass artefacts dock beside the part they ride. **Dock** dial: by kind (cards, questions, notes right; highlights, ink, clips, drawings, labels left), all right, all left. `D` turns it. Choice remembered.
  - Keys and clicks frame one item at its own zoom: pictures fit; text, tables and cards keep at least reading size and read in pages when taller than the view; highlights and ink frame large.
  - Keys: arrows or `Tab` / `Shift+Tab` step (each part, then its artefacts; tall text/tables page by page), `+` `-` or `PageUp` `PageDown` zoom out to section and whole note and back, `Home` whole note. Click a part, artefact or section to frame it. `D` also moves focus into the top bar; there `Tab` cycles only the bar and layer buttons, `Esc` leaves. Page selection shortcuts are off while exploded.
  - Mouse: drag empty space to pan, wheel up and down, `Shift+wheel` sideways, `Ctrl+wheel` or pinch zooms at the pointer. The camera stays where you leave it until a key or click frames something.
  - Drag any card to move it; its lines follow. Places last while Read is open (the **Dock** dial docks marks again) and go along to a board that has no card for it yet. Double-click a card returns to that part on the page.
  - Ink strokes that belong together are one card, named by the words they mark. `G`, or the button on the card, shows each stroke on its own and groups them again.
  - Step out one level: `Backspace` or click empty space. Camera history: `Alt+Left` / `Alt+Right`.
  - Layer buttons (Cards, Notes, Highlights, Ink, Clips): one tap hides or shows that layer. Only layers present show.
  - Side fling: `⇄` on an artefact, or `Shift+Left` / `Shift+Right` on the framed one, moves it to that side. Overrides the Dock dial for that piece; remembered.
  - Excerpts: select text in the note, **Send to → Excerpt** keeps it as a Glass clip and opens Read at it. Dragging a fold piece onto Read or the **Board** button does the same. The quoted words get a faint tint in the source part.
  - Tether: leader line to the source lights while both are in view or the artefact is framed.
  - Peek: hold `Space` on a framed artefact, or press-hold it 220 ms, to fly to its source; release returns. Review schedule untouched.
  - Ink arrows between parts or Glass items draw as links, fading with distance. Click the line or the link pill on either end to fly to the other end.
  - AI square on every part and artefact asks Tutor about that piece (Tutor on only).
  - **Arrange**: opens the note's own board (`note.md` → `note.canvas`) at the framed card, filled with the parts it lacks. `Ctrl+wheel` out from the whole note does the same. See [filling](canvas.md#filling). A read-only board opens untouched.
  - `Esc` or `Enter` returns to the page at the framed line.
- Minor edits reattach scraps at 0.8 similarity; missing or ambiguous anchors go to **Loose scraps**. Existing margin notes appear as scraps without rewriting history.
- **Export notes and cards** saves a separate Markdown copy for the vault. It never overwrites a file.
- Back up `.omarkie` with the vault. Image bytes live in `.omarkie/scraps/`; image placements and other study items live in `.omarkie/store.jsonl`.
- Opening a vault does not create a journal. Reading writes, rename, move, Undo and Trash share a lock across Omarkie processes, even before the first journal entry.
- File operations in writable subfolders can proceed if permissions prevent creating the lock and neither a journal nor a lock exists.
- Trash and macOS Undo Trash update the journal before moving the file. A crash between those steps can leave the file and history out of sync.
- Electron has no in-app Trash undo. On macOS, Undo restores reading history when the system returns a Trash location and the undo is still available.
- Omarkie attempts to purge detached history after successful Trash on Electron, or when macOS has no Trash undo, replaces it, or quits. If cleanup is recorded as pending in `.omarkie`, reopening the vault retries it. This does not erase earlier journal rows.
- A rename or move reports an error if it contains an unreadable tracked note. Missing notes retain their history at the old path.
- Anchoring model: [Hypothesis](https://web.hypothes.is/blog/fuzzy-anchoring/), BSD-2-Clause. No code copied.

### Tutor

- Open **Tutor** from the title bar, or select text and choose **Ask Tutor**.
- On Electron for Unix, **Local agent** is the default. In Tutor or a Glass comment, **Copy connection instructions** gives an existing agent the exact vault and how to listen before you send. Nothing is installed.
- No agent listening: Tutor lists supported CLI agents found on PATH (Claude Code, Codex, oh-my-pi, Pi, Gemini CLI, GitHub Copilot). Pick one to start it as the listening agent: one headless, tool-restricted run per question in the vault folder. **Disconnect agent** stops it. It stays attached across notes in the same vault.
- You can still send first. The question waits until an agent claims it. Only the ask context and, for Tutor, cited vault sections go through the local socket. No HTTP listener.
- Vault citations (Local agent): before an answer, Omarkie searches the open vault with its own lexical index (no embeddings, nothing stored, no network) and hands the agent the top sections as S1-S5. Each `[S1]` in the answer is a button: it opens that note and selects the exact block. An answer that cites none says **No vault section supports this answer.** Quiz, verdicts, edits and Payload answers carry no citations.
- Switch to **Payload** to use its configured endpoint, approved origin and privacy notice. No automatic fallback.
- One question at a time. **Stick on paragraph** saves the answer on the Tutor answers sheet. Each `[S1]` becomes its plain place, `(note.md:12 · Heading)`; no citation data is kept.
- **Still lost** asks for a simpler answer and stacks it on the original when pinned. **Explain back** pins your explanation with Tutor feedback. **Exam points** and **Glossary** have dedicated sheets.
- **Check correction** opens Tutor with your proposed layer-only correction. A suggested base edit still requires **Accept into Markdown**.
- **Quiz me** asks one retrieval question. **Answer quiz** checks your answer. **Make it a card** opens the existing card editor with the Tutor reply.
- **Propose edit** saves a before/after draft on the Proposals sheet. **Reject** discards it. Only **Accept into Markdown** updates the note. Save as usual.
- Accept checks the exact paragraph, its position, and disk changes. A stale draft cannot write. Use normal **Undo** to revert an accepted edit in one step.

### Tutor CLI

- Arch: `omarkie-axi` on PATH. Other Linux builds: `omarkie-axi` beside the installed binary. From source: `npm run --silent omarkie-axi -- --help`.
- App closed: `doc view <note.md> --blocks` gives paragraph hashes. Use `scrap add`, `propose`, `scraps list`, or `proposals` against the same vault journal. No base Markdown writes.
- App running: `poll --wait`, `ask view <id> --full`, `status <id> working`, `reply <id> --text <answer>`. To reply and listen again, use `poll --wait --reply-to <id> --agent-reply <answer>` with the same vault and owner. An idle `app: running` with no asks means renew the wait, not that the app closed.
- The socket opens when a saved note in the vault enters Learning mode, even with Tutor closed. Leaving the last attached Learning view closes it. Open asks are session-only; saved scraps and proposals persist.
- `omarkie-axi setup hooks --vault <dir>` opts that project into Claude Code, Codex, and OpenCode 2 notices. Optional: `--agent <name>`. Put `omarkie-axi` on PATH and review the Codex hook with `/hooks`.
- Hooks announce pending ask count, not note text. They do not connect an agent. Read the `omarkie-tutor` skill with `omarkie-axi skill`.
- Glass overlay state is per vault: `omarkie-axi glass [--on | --off] [--vault <dir>]` reads or sets `.omarkie/glass/vault.json` (the overlay toggle, beside the per-note magnet journals), and an open window follows the file live. `G` or the Display menu toggles the same state.
- With Glass on, hover for the element type or click to select. In the document, Tab and Shift+Tab walk elements; Enter focuses the actions, and Escape returns to the document.
- `omarkie-axi element list --note <note.md>` lists elements and their IDs. `omarkie-axi element show <id> --note <note.md>` shows one element's Markdown and heading path.
- Hover an element or select text, then **Comment** to open a bubble anchored to it. Type one question, open **X-ray preview** to see the exact text, heading path and neighbours that will leave the machine. Names, medical record numbers and birth dates are flagged wherever they appear in what would be sent (element text, quote, question, headings, neighbours), and **Send** stays blocked until each is removed or confirmed. **Send** asks the local agent (queuing until one connects); the reply threads in the bubble, and **Pin as cue card** saves a compact cue on the Tutor answers sheet. When the local agent bridge is unavailable, the bubble stays a plain local comment.
- With Omarkie open, `omarkie-axi glass bubble add --note <note.md> --element <id> --text "<question>"` opens a bubble; for separately saved comments (not live asks received by `poll`, which are answered by ask ID), `glass bubble list --pending` lists pending bubbles and `glass bubble reply --note <note.md> --element <id> --text "<answer>"` answers the newest pending bubble on that element. Bubbles and threads persist in the magnet journal and survive restart.

### Preview media

- Learning mode and Clean block remote media even if editing allows it. One exception: a Glass Timeline card the user makes on a YouTube embed plays it when Show remote images is on ([Glass voice](glass-voice.md)).
- Vault media and supported inline `data:` and page-created `blob:` media still render. In mixed image or audio/video sources, previews drop remote candidates and keep supported local fallbacks.
- Dropping an HTTPS image URL asks before sending a direct request to its origin. No note data, credentials, or redirects. Limit: 20 MB per image.

## Study cards

- Open a folder and a saved note. Select **Study → Cards**.
- **Make cards from highlights and notes** drafts up to 10 per note from Markdown and study highlights, margin notes, and Glass sticky notes. Aim for 5–10; fewer distinct sources produce fewer cards. Nothing saves until you save.
  - Inline cards in plain Markdown merge first: multi-line `Q:` / `A:`, `front :: back`, and bidirectional `front ::: back` (skips frontmatter, fenced code, display math and table rows).
- **Generate questions** builds deterministic offline drafts from the note: MCQs from Markdown tables (columns with ≥3 distinct values; distractors come only from sibling rows), clozes from `==highlights==`, `**bold**` or doses/measurements, and short-answer cards from `Term: definition` lines.
- **Mimic exam** takes pasted past exam questions, matches their count (within the 10-card per-note limit), MCQ vs short/cloze ratio and keywords against the note, and drafts matching cards offline.
- Edit the questions and answers. Save only the selected cards.
- For a single card, select text with Layers on and choose **Make it a card**. Opening the composer saves nothing.
- **Capture** (selection actions): one object is the highlight, a Study card (question front, selected text back) and an FSRS review item. No copy. Deleting the highlight suspends its review. Captures do not count toward the 10-card limit.
- One review queue: study cards join the FSRS queue that Repaso, the cockpit and Estudio cards use. Same due counts everywhere.
- **Test me** starts that queue: due cards across the open folder. Recall before revealing: the page selection clears and the source is veiled. Grade `1`–`4` (Again, Hard, Good, Easy); the status line shows when that card returns. A Repaso popover closes when Test me starts.
- **Again** repeats the card in the session.
- Cards stay in `.omarkie/store.jsonl`; grades go to the FSRS study journal (on hosts without Glass, such as macOS, **Test me** falls back to SM-2 in `.omarkie/store.jsonl`). Source Markdown stays untouched.
- Old 0–5 ratings migrate once, kept with their dates: 0–2 Again, 3 Hard, 4 Good, 5 Easy. Safe to rerun; nothing is written twice.
- To save a Markdown copy, see [Layers and Study](#layers-and-study).
- [Obsidian Spaced Repetition](https://stephenmwangi.com/obsidian-spaced-repetition/flashcards/reviewing/) (MIT): review UI ideas only; no code copied.

### Estudio cards and exam

- **Fold → Estudio → Accept** (or **Accept all**) sends proposals to the FSRS **Review** queue.
- In **Review**, **Jump to source** selects the evidence, down to the original table cell. Changed source? No guess.
- **Quiz cells** hides comparison and number answers until revealed. Practice grades add no cards and change no due dates.

### Study cockpit

- Open a folder in the Electron app. Choose **Study cockpit** in the toolbar.
- Docks beside the page. Choosing an item moves the note there; the plan stays open and marks the item shown. `Esc` or `×` closes it.
- **Retention stats**: 7-, 30- and 90-day pass rates (real non-Again reviews, previews excluded) and consecutive-day review streak (UTC days).
- **Mastery map**: per-section FSRS stability for the open note (or the first vault note with sections). Cards match headings by whole words or CJK runs. States: `solid` (median ≥14 d), `shaky` (3–<14 d), `weak` (<3 d or last rating Again), `unseen` (no reviewed cards). Click a section to jump there.
- **Due cards**: start anywhere in the FSRS queue. `Space` reveals; `1`–`4` grades. Study cards included.
- **Weak spots**: forgotten cards and quiz misses. Open an item to see its part on the note's board.
- **Unread sections**: headings and opening text not yet seen on this device; the open note's come first. Choose one to jump there.
- Updates as the folder changes or cards come due. No setup, model call, or Markdown changes.

## Reading images

These rules cover a picture alone on its line with no size of its own:

| Picture | Shown as |
| --- | --- |
| Landscape photo: 4:3 or wider, at least 320 × 100 px | Fills the text column |
| Square or tall photo | Enlarged up to 2×, at most 600 px high |
| Long strip: over 2.5 times as tall as wide, such as a full-page screenshot | Enlarged up to 2×, any height |
| Small wide picture, such as an icon or a badge | Enlarged up to 2× |

- Nothing is ever wider than the text column.
- Photos in an embedded note follow the same rules; there the column is the text inside the embed.
- Preferences → Image → Standalone image scale limit: 1.5× lowers the 2× above; landscape photos still fill the column. **Off (natural size)** enlarges nothing.
- Explicit dimensions take precedence: Markdown `{width=N}`, wiki `![[image|N]]`, or HTML dimensions. Floated pictures, pictures in tables and pictures within a line of text keep their size.
- Display only. Markdown, HTML and Word exports, and the full-window Image viewer are unchanged. A PDF keeps the 600 px height for square and tall photos and enlarges nothing.

## Bounds

- Selected folder only; no symlink traversal or ancestor-vault grants.
- Existing tree inventory: 1,000 entries; depth 8.
- Graph inventory: 50,000 entries; depth 32; 8 MiB/note; 128 MiB text; 30 seconds. Notes past the text limits stay in the graph without links, and the graph says how many.
- Reference scan: 8 MiB/note; 64 MiB text; 5 seconds.
- Assets: 50,000 entries; depth 12.
- Incomplete inventory is visible; copied bundle export refuses it.
- Duplicate/escaping/missing bundle targets must be fixed before export.
- Export creates a fresh directory outside the source vault.
- Notes/assets are copied; root index.md/log.md are real OKF documents.

## Vault bibliography

- Open a notes folder in the desktop app, then **File → Document tools → Writing and export**.
- **Import CSL JSON** saves one bibliography for that folder. To save pasted or edited CSL JSON, use **Save vault bibliography**. Without a folder, import and paste apply only to the current export.
- In either editor, type `[@` and a key, author, or title prefix. Choose a match with click, Enter, or Tab; use ↑/↓ to move and Escape to dismiss. The insertion is one undo step.
- In **Writing and export**, enable Vancouver citations to export with the saved bibliography, or edit the field for a one-off export.
- Vault bibliographies are stored in this app profile, keyed by the selected folder. They are not written into notes or shared with other profiles.

### Zotero

1. In Zotero with [Better BibTeX](https://retorque.re/zotero-better-bibtex/exporting/auto/) installed, export a collection as **Better CSL JSON** with **Keep updated** checked.
2. Choose **Link Zotero auto-export** and select that JSON file. Keep it at the same path. External changes refresh suggestions and exports while the vault is open; missing or malformed exports keep the last valid copy.
3. To include PDF paths, add this snippet under Better BibTeX → Export → Postscript before exporting:

   ```js
   if (Translator.BetterCSLJSON) {
     const pdfs = (zotero.attachments || []).map(a => a.localPath)
       .filter(file => typeof file === "string" && /\.pdf$/i.test(file));
     if (pdfs.length) csl["omarkie-pdf"] = pdfs;
   }
   ```

- Right-click `[@key]` → **Open cited PDF**, or place the caret in it and press Alt+Enter. The first valid local PDF opens in the system viewer. No Zotero API, remote URL, or PDF conversion.
- **Disconnect Zotero** retains the bibliography but disables live refresh and PDF opening. **Clear vault bibliography** removes the saved bibliography and link without changing the Zotero export.
- Limits: 2 MiB and 5,000 unique keys per export. Keep JSON with attachment paths private.

## Export

- Actual Pandoc citeproc; maintained official NLM/Vancouver style.
- Neutral configurable letterhead; actual DOCX or PDF.
- Converter options are structured and allowlisted. No arbitrary flags, filters or CSL paths.
- Citation or letterhead exports strip frontmatter from the export copy, not the note.
- PDF rendering blocks network access. Local images travel through the existing portable conversion path.
- **File → Export LaTeX…** writes `<name>.tex` and puts the note's pictures and diagrams in `<name>.assets` beside it. Move the two together. A character TeX cannot open in a path, such as `#` or `%`, becomes `-` in the folder's name. WebP, GIF, AVIF and SVG pictures become PNG, and a photo with a rotation tag is saved upright. A note without pictures gets no folder.
- **File → Export MediaWiki…** writes `<name>.wiki` and puts the note's pictures and diagrams in `<name>.assets` beside it. Upload those files to the wiki under the names they have: the page links each one by name, because a wiki has no folders. AVIF and SVG pictures become PNG, which every wiki takes. A caption shows under its picture.
- Pandoc required for document-tool PDF and all citation/letterhead exports. No plain-text or textutil substitute for these.
- Templates persist locally; using one creates a separate draft. While a vault is open, the draft finds the pictures its text names in that vault, as a saved note does.

## Project export

1. File → Document tools → Writing and export → Choose project folder.
2. Set a numeric YAML `order:` in each chapter, e.g. `order: 10`.
3. Enable Vancouver citations to reuse the saved vault bibliography. Set the letterhead in the same panel, then export as DOCX or PDF.
4. Save outside the project folder.

- Includes Markdown notes in subfolders. Lower numbers first; ties and unnumbered notes sort by relative path. Unnumbered notes come last. An incomplete folder scan blocks export.
- Uses open drafts, drops each chapter's frontmatter from the output, and leaves source files untouched.
- Local images resolve from their chapter, inside the project only. Remote images and symlinks are not read. See [diagram export](diagrams.md#export).
- One [Pandoc](https://pandoc.org/MANUAL.html#option--file-scope) conversion, bibliography and letterhead. Pandoc (GPL-2.0-or-later) is an external executable; no code copied.

## Reuse

- Markdown parsing: existing markdown-it, MIT.
- YAML CST/ranges: yaml, ISC; loaded with document tools.
- Markdown checks: markdownlint, MIT; loaded on request.
- Graph layout and zoom: d3-force 3.0.1, d3-zoom 3.0.1, d3-selection 3.0.1 (exact pins), ISC; no install scripts, no network calls.
- Link/backlink model informed by Foam graph/workspace, MIT. No Foam source copied.
- Zotero interoperability: Better BibTeX (MIT), documented Better CSL JSON export and postscript APIs. Zettlr (GPL-3.0) citation UX reference only; no code copied.
- OKF: official v0.2 §§4, 8, 9, 11; https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md
- Official producer inspected: https://github.com/GoogleCloudPlatform/open-knowledge-format
- Its Python package depends on cloud tooling; not installed or advertised as a validator.
- Structural validation follows the permissive spec: unknown types/fields and absent optional families are allowed.
- Document tools add no cloud service, analytics or telemetry.

## Payload

- Desktop: **Payload** button, on by default; set it up in Preferences → Payload. No background requests.
- Set the OpenAI-compatible base URL (default `http://127.0.0.1:11434/v1`) and model. The app appends `/chat/completions`.
- Optional API key: set it for the session. It stays in memory, scoped to the configured origin, never saved to disk.
- Non-loopback URLs require HTTPS and an explicit allowance for that scheme, host and port. To revoke, select its URL and uncheck the allowance. Redirects are refused.
- Select text or use the current note. Open **Payload**, review the destination and sensitive-data notice, then choose **Send text for summary**. Even local servers can forward requests.
- The recipe keeps decisions, thresholds, exceptions and red flags. Spanish by default; a question can ask for English. Output may be wrong; check it against the source.
- Input: up to 24 KB of text and a 1,000-character question. Output: up to 768 tokens for summaries, 384 for answers. Choose `max_completion_tokens` if your endpoint requires it.
- **Append as callout** is one undoable edit. Questions reuse the original text, not previous answers; only the latest answer stays visible. No request history, cache or telemetry.
- Reuse: Markdown preview uses the existing markdown-it parser (MIT). Single-question interaction inspired by DeepTutor (Apache-2.0); no code copied.
