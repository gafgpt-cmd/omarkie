# Omarkie User Guide

Plain manual for every Omarkie mode, toolbar, card type, and shortcut.
Core rule: study tools never alter your original Markdown unless you explicitly click **Merge down** or **Accept into Markdown**.

---

## 1. Quick Start Map

| Goal | Click | Shortcut |
| --- | --- | --- |
| Write / edit live | Click anywhere in page | — |
| Toggle raw Markdown source | Bottom bar **View** → **Source code mode** | `Ctrl+/` (`Cmd+/`) |
| Open Learning rail | Top-right **Learning mode** | `Ctrl+Shift+Y` |
| Slide both side columns away / back | Top-right **Reader** | `F10` |
| Pick a layer preset | Left rail top: **Reader** / **Study** / **Annotate**; press again to go back | — |
| Show / hide one layer | Eye on its row (Alt-click = only this one) | `Alt+0`…`Alt+9` (Glass open) |
| Open Glass annotation toolbar | Left rail **Glass** | `G` (outside text) |
| Compress long note (Fold) | Left rail **Fold · Key** | `Ctrl+Shift+H` |
| Spatial map (Explode) | Left rail **Explode the note** | `X` (outside text) |
| Study cards & review | Left rail **Study cards** | — |
| Vault progress & Mastery map | Bottom bar **Study** → **Study plan** | — |
| AI summary of the note | Bottom bar **Study** → **AI summary** | — |
| Ask local AI Tutor | Top-right **Tutor** (in Learning mode) | `A` (on selection) |
| Open this guide in-app | **Help → User guide** | `F1` |

---

## 2. Writing & Navigation

| Feature | How to use | Notes |
| --- | --- | --- |
| **Live Preview / Source** | Bottom bar **View** → **Source code mode** or `Ctrl+/` | Lossless round-trip; raw Markdown stays clean. |
| **Sidebar (Files / Tree / Outline)** | Bottom bar **View** → **Show/hide sidebar** or `Ctrl+Shift+L` | Switch tabs: Outline (`Ctrl+Shift+1`), Files (`Ctrl+Shift+2`), Tree (`Ctrl+Shift+3`). |
| **Quick open** | `Ctrl+P` | Jump to any note in the folder. |
| **Search in note / folder** | `Ctrl+F` (note) / Sidebar **Navigate** → **Search folder contents** or `Ctrl+Shift+F` | Includes replace inside the active note. |
| **Focus / Typewriter** | Bottom bar **View** → **Focus mode** or `F8` (Focus) / `F9` (Typewriter) | Focus picker (bottom right, rich view): **Line** / **Sentence** / **Paragraph** stays bright; remembered. `Esc` exits Focus mode. |
| **Light / dark theme** | Bottom bar **View** → **Toggle light/dark theme** | Same as **Display → Toggle light/dark theme**. |
| **History** | Bottom bar **View** → **History** or **Display → History** | Named list of every undo step, oldest first; current step marked, undone steps greyed. Click a step to jump there (same Undo/Redo as the keys). A new edit cuts the greyed steps. |
| **Export** | **File → Export…** | PDF, HTML, DOCX, PNG image, or Anki `.apkg` deck. |
| **Sync / Phone companion** | Bottom bar **Sync** | Desktop: syncs the vault folder with your git remote or a Google Drive folder ([folder sync](folder-sync.md#google-drive-rclone)). Browser: phone companion. |
| **Clean converted text** | Learning rail → **Clean converted text…** | Preview and clean messy OCR/PDF conversions before baking into the note. |

---

## 3. Bottom Bars

One job per button. Grouped by purpose. Every command also sits in the menu bar; the bars never repeat it as a menu.
Hover a button: tooltip = name + shortcut. A dimmed button cannot run yet; its tooltip says why (e.g. *Open a folder first.*).

| Bar | Group | Buttons |
| --- | --- | --- |
| Sidebar footer | **Navigate** | Search folder contents (`Ctrl+Shift+F`) · Recent files and folders · Open folder |
| Bottom-left | **View** | Show/hide sidebar (`Ctrl+Shift+L`) · Source code mode (`Ctrl+/`) · Focus mode (`F8`) · Toggle light/dark theme · History |
| Bottom-left | **Study** | Study plan · AI summary |
| Bottom-left | **Sync** | Sync (desktop) / Phone companion (browser) |
| Fold bar | **Compare and export** | Corte (`C`) · Growth (`T`) · Edition (`E`) · Markdown · Marp · Recall · Handout |

- File operations: **File** menu only.
- Formatting: **Format** / **Paragraph** menus only.
- `Esc` closes any open panel or menu and returns focus to the button that opened it.
- Full map of every command and desktop feature to its entry: [feature-coverage.md](feature-coverage.md).

---

## 4. Layers

Left rail = a stack of layers over the note.
Bottom layer = **Original note** (L0): the text itself, always on, locked.
Every other layer only draws over it. Your Markdown never changes.
Launch = plain note: every layer off.

### Presets (top of the rail)

| Preset | What it turns on |
| --- | --- |
| **Reader** | Hides both side bars, the bottom row and every layer. In the top bar, with or without Learning mode, or `F10`. Press it again, or `Esc`, to bring back what was open. |
| **Study** | Fold at **Key** + every study sheet. Same as the old Learning mode view. |
| **Annotate** | Glass: tray, ink, notes and cards over the note. |
| **Custom** | Shows by itself when you change any row by hand. |

One click sets Fold, study sheets and Glass together.
Each note keeps its own layer state.

### Rows

| Row | Shows | Key |
| --- | --- | --- |
| **Board** | Cards on the board linked to this note | `Alt+0` |
| **Glass layers** (`Ink`, `Notes & stickers`, `Media`, `AI cards`, `Comments`) | What you drew or added on Glass | `Alt+1`, `Alt+2`… top down |
| **Exam blanks** | Hides the key facts; folds bubbles, cards and labels to a cue | next `Alt` digit |
| **Landmarks** | Pins that mark where you are in a long note | next `Alt` digit |
| **Learning: study sheets** | Every study sheet at once; open the row to see each sheet | Study preset |
| **Fold** | A shorter note at the chosen level | `Ctrl+Shift+H` |
| **Original note** | **Live Preview** eye; **Clean converted text** eye fixes PDF/OCR leftovers | `Ctrl+/` (Live Preview) |

Every row:
- Eye = on / off.
- Small number = how many items the layer holds.
- **Alt-click** the eye = show only this layer. Alt-click again = all back.
- `Alt+digit` = eye on / off. `Alt+Shift+digit` = show only this layer.
- `Alt` keys work while Glass is open. Hover the eye to see its key.

### Fold as a layer

- Fold row: pick the level (Full, Key, …). The rail shows where the fold is written and if the source changed.
- While Fold is on: **Marks** and **Hits** sit in the Fold row.
  - **Marks** (`M`): keep only marked passages.
  - **Hits** (`/`): keep only search hits.
- Lines with a card on the note board stay through **Takeaway** (strip **Adjust** → **N board cards** box, on by default). A collapsed range shows **▦ N** on its seam: board cards folded in.
- Editing and the Glass toolbar work on the full page. **Show full page** gets back to it.

### Live Preview

- Eye on the **Original note** row.
- Press **Study** or **Annotate** a second time: back to the view you had before.
- Off = Markdown source. On = rendered page.
- Remembered per note.

---

## 5. Learning Mode (Left Rail)

Open with top-right **Learning mode** (`Ctrl+Shift+Y`). Organized into 3 groups:

### Read
- **Fold · Key** (`Ctrl+Shift+H`): enter Fold view to collapse/expand note detail.
- **Glass** (`G`): show or hide the Glass overlay and bottom Pencil Case toolbar.
- **Explode the note** (`X`): open the spatial exploded view of sections + glass marks.
- **Page without study notes**: hold the backtick key (outside text) to hide them for a moment.
- **L0 Source / Live Preview / Clean converted text…**: inspect or clean the base layer.
- **Glass layers**: eye (hide/show), lock (prevent accidental drags/edits), opacity slider per layer (`Ink`, `Notes & stickers`, `Media`, `AI cards`, `Comments`). Layers appear automatically once you add an item.
- **Study sheets**: color-coded margin scrap layers (`Notes`, `Highlights`, `Images`, `Tutor answers`, `Proposals`, `Doubts`, `Exam points`, `Glossary`). Click to toggle visibility; **Alt-click** to solo one sheet; click the pencil icon to set the active sheet for new notes.

### Practice
- **Study cards**: create, edit, delete, generate, and review flashcards for this note.
- **Search scraps**: search all margin notes, highlights, and scraps across the vault.
- **Incremental reading**: extract passages to read and process over multiple sessions.
- **Canvas** (was Canvas board): open the free-form visual board for this folder.
- **Export notes and cards**: write a Markdown summary of all study notes and cards.
- **Understanding**: expand to rate paragraph comprehension (Not rated / Lost / Shaky / Solid).

### Review
- **Review N due**: launch FSRS spaced-repetition review for all due cards in the vault.

### Selection Menu (`Alt+Enter` on selected text)
Select any text in Learning mode (press `Alt+Enter` if the popup is not open):
- **Note** (`N`): attach a margin note.
- **Doubt** (`D`): mark a question/confusion on the Doubts sheet.
- **This is wrong** (`W`): draft an inline correction on the sheet (can ask Tutor to check).
- **Highlight 1–8**: yellow, blue, pink, green, orange, purple, red, gray study highlights; the colour button opens a custom picker (hex, recent colours).
- **Capture**: **one-capture** — creates a highlight that is immediately a flashcard in your FSRS review queue (no duplicate copy).
- **Make it a card** (`C`): open Study cards with a pre-filled cloze draft.
- **Send to** ▾: one menu for the selection: **Note board**, **A board you pick**, **Heading**, **Excerpt**. `Enter` opens, `↑`/`↓` walk, `Esc` closes. Note board and Excerpt leave an **Undo** pill for 8 s. The entries below stay too.
- **Pull excerpt**: pull the selected quote into Explode view with a live tether.
- **Clip to board / Heading to board**: send the quote or section to a Canvas board you pick.
- **Send to board**: put the quote on this note's own board (Board layer). Ink, comments, voice memos, Timeline pins and tiles send too, each with **Undo**. On the board, **Fold board** shows it as a read-only outline. See [canvas](canvas.md).
- **Comment**: open a Glass comment bubble on this block.
- **Ask Tutor** (`A`): open Tutor with this paragraph as context (`A` answer, `E` explain, `Q` quiz, `P` propose rewrite).

---

## 6. Glass Toolbar (Bottom Pencil Case)

How to open:
1. Enter **Learning mode** (`Ctrl+Shift+Y`).
2. Click **Glass** in the Read controls, or press `G` when the cursor is outside text, or use **Display → Glass overlay**.

| Tool | Shortcut / Click | What it does |
| --- | --- | --- |
| **Select** | Click **Select** | Move, resize, select, or delete glass items. |
| **Sticky** | `N` then click page | Place a sticky note. Double-click to edit, pick 6 colors, fold (`–`), merge into Markdown (`⇩`), or trash (`×`). |
| **Pen / Highlight / Eraser** | `P` / `H` / `E` | Draw or highlight directly over the page. Choose colors, widths, or Bite vs Whole-stroke eraser. |
| **Smart ink (Wand)** | Toggle in tray | Circles become comment bubbles; underlines become highlights; drawn arrows become connectors. Tap chip to keep as ink or undo. |
| **Image** | Image icon / drag & drop / paste | Pin local images to the glass layer. |
| **Label (Tag)** | Tag icon → click image | Pin anatomical or diagram labels on an image. Hide them with **Hide labels** (eye icon) to self-quiz. |
| **Sticker / Arrow** | Star / Arrow icon | Place stickers or draw two-way arrows between paragraphs and marks. |
| **Paper clip / Extra page** | Clip / Page icon | Pin a collapsible mini-page or blank lined/grid/dot sheet beside a paragraph without pushing text. |
| **Scissors (Cutout)** | Scissors icon | Drag a rectangle or lasso to crop a lossless visual cutout from the page. |
| **Tracing sheet / Ruler** | Pencil / Ruler icon | Draw multi-layer overlays (e.g. Muscles/Nerves/Vessels) over an image; set a real-world scale and measure distances/angles. |
| **Compare images** | Columns icon | Before/after slider between any 2 images already pinned to Glass. |
| **Grid / Glass tiles** | Grid / Gem icon | Snap marks to a grid, or show translucent Glass tiles over every block that move with Fold. |
| **Ask here** | `Alt+?` or speech-bubble icon | Drop a comment bubble at the pointer and ask a connected local agent. |
| **Ask (AI summary)** | **Ask** | Connected agent summarizes the selection into an AI card beside it. Nothing selected: confirm, then a whole-note summary pins at the top. Over ~24 KB only the start goes; the card title says so. One Undo removes it. No agent: opens Tutor setup. |
| **Time scrub** | History icon | Replay how your Glass annotations grew over time. |
| **Card** | **Card** button | Create a margin **Glass card** (see §7). |
| **Exam** | **Exam** button | Self-quiz all Glass cards, bubbles, and labels (`Space` reveal, `1–4` preview grade). |
| **Undo / Redo / Trash** | Tray right side | Undo/redo Glass edits or restore deleted Glass marks from Trash. |

---

## 7. Cards & Spaced Repetition

Omarkie has two complementary card tools:

### A. Study Cards (Right Panel — Flashcards & FSRS)
Open from **Practice → Study cards**:
- **New card**: create a blank Question / Answer card manually.
- **Edit / Delete**: expand any saved card in the list to edit its text or delete it.
- **Make cards from highlights and notes**: auto-drafts cards from:
  - Markdown `==highlights==` and study marks/notes
  - Inline `Q:` / `A:` blocks and `Front :: Back` lines in your note
- **Generate questions**: 100% offline generator — builds multiple-choice questions from Markdown tables and cloze cards from highlights, **bold** terms, and clinical doses/numbers.
- **Mimic exam**: paste past exam questions; matches their style and MCQ percentage using your note's content.
- **Quick review**: shows every question + answer together (`↑`/`↓` to walk) without changing due dates.
- **Test me**: blurs the document and runs FSRS spaced repetition (`Space` reveal; `1` Again, `2` Hard, `3` Good, `4` Easy).
  - **Spatial recall** (on by default, switch at the bottom of Test me): a card that is also on its note board shows a small map of the board, neighbours blurred, card as **?** in the middle. Reveal flies it to its place. Grades unchanged.

### B. Glass Cards (Pinned on the Page)
Open from **Glass toolbar → Card**:
- **Section**: live transclusion of `[[Note#Section]]` in the margin.
- **AI**: ask one question and cache the Tutor answer right beside the paragraph.
- **Menu**: expandable `Label | content` quick-reference drawer.
- **Calculator**: safe formula calculator with bounded inputs (`key | label | unit | min | max`) and mandatory citation.
- **Decision flow**: interactive clinical/branching Yes/No algorithm with mandatory citation.
- **Review prompt**: inline FSRS recall prompt pinned right above a paragraph.

### C. Study plan (vault dashboard)
Open from bottom bar **Study** → **Study plan** (needs an open folder):
- **Retention & Streak**: 7 / 30 / 90-day pass rate and active streak.
- **Mastery map**: per-section status (`Solid`, `Shaky`, `Weak`, `Unseen`) for the current note; click any section to jump directly to it.
- **Lanes**: **Due cards** (click **Review due cards**), **Weak spots**, and **Unread sections** across the entire vault.

---

## 8. Fold View & Explode View

### Fold View (`Ctrl+Shift+H` or **Fold · Key**)
- Switches between **Full**, **Key**, **Takeaway**, and **Topic**; each stop shows the share of this note it keeps.
- Keeps cards and red-flag callouts visible (click **Adjust** at the top to toggle).
- Fold bar, top row:
  - **Estudio**: structured table/comparison study mode and practice cases.
  - **Audio**: listen to the folded level read aloud.
  - **Marks (`M`)** / **Hits (`/`)**: filter to marked blocks or search hits.
- Fold bar, **Compare and export** row (always visible):
  - **Corte** (`C`): compare this level with Full.
  - **Growth** (`T`): replay how the note grew.
  - **Edition** (`E`): compare with an earlier edition.
  - **Markdown** / **Marp**: export the current level as Markdown or Marp slides (Marp: Key or Estudio only).
  - **Recall** (`Q`): memory fold. **Handout** (`P`): patient handout.

### Explode View (`X` or **Explode the note**)
- Separates every heading, paragraph, callout, and table into spatial cards with Glass marks docked alongside by live tethers.
- **Navigate**: `Arrow` keys or `Tab` step through elements; `+` `-` zoom between Note / Section / Element stops. Drag empty space or turn the wheel to move around, `Ctrl+wheel` to zoom, drag a card to place it.
- **Dock dial (`D`)**: cycles docked artefacts between *by kind*, *all right*, and *all left* (or click the fling icon on one card to flip its side).
- **Peek**: hold `Space` (or press-and-hold an artefact) to jump-peek its source block.
- **Open free board**: exports the exploded layout straight into a Canvas board.
- **Exit**: press `Esc` (if a toolbar button has focus, press `Esc` once to return focus to the canvas, then `Esc` to exit) or click `×`.

---

## 9. Tutor & Local Agent

- Open **Tutor** from the top-right header (in Learning mode) or press `A` on selected text.
- Connects locally over `omarkie-axi` (no cloud API required; your vault stays local).
- Choose or set up the agent in **Preferences** → **Local agent**.
- Supports cited vault answers (`[S1]` jumps straight to the source block), one-click **Make card**, and safe **Accept into Markdown** diff proposals.
- Click **X-ray** on any selected Glass mark or bubble to inspect exact context and confirm sensitive identifiers are redacted before anything leaves the page.

---

## 10. High-Yield Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `F1` | Open User guide |
| `Ctrl+/` | Toggle Live Preview / Source mode |
| `Ctrl+Shift+Y` | Toggle Learning mode |
| `G` (outside text) | Toggle Glass overlay & bottom toolbar |
| `Ctrl+Shift+H` | Toggle Fold view |
| `Alt+0`…`Alt+9` (Glass open) | Layer eye on / off: Board `0`, then the stack top down |
| `Alt+Shift+0`…`Alt+Shift+9` (Glass open) | Show only that layer; again = all back |
| `X` (outside text) | Toggle Explode view |
| `Alt+Enter` | Open Selection actions menu |
| `N` / `P` / `H` / `E` (in Glass) | Sticky / Pen / Highlighter / Eraser |
| `Alt+?` (in Glass) | Ask bubble at pointer |
| `Space` / `1–4` (in Review / Exam) | Reveal answer / Grade (Again, Hard, Good, Easy) |
| `F8` / `F9` | Focus mode / Typewriter mode |
| `Ctrl+P` / `Ctrl+Shift+F` | Quick open / Search folder contents |
| `Esc` | Close the open panel or menu |
