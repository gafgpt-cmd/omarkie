# Omarkie User Guide

Plain manual for every Omarkie mode, toolbar, card type, and shortcut.
Core rule: study tools never alter your original Markdown unless you explicitly click **Merge down** or **Accept into Markdown**.

---

## 1. Quick Start Map

| Goal | Click | Shortcut |
| --- | --- | --- |
| Write / edit live | Click anywhere in page | — |
| Toggle raw Markdown source | Bottom bar **View** → **Source code mode** | `Ctrl+/` (`Cmd+/`) |
| Show / hide the file list | Top bar **Files** | `Ctrl+Shift+L` |
| See the layers over the note | Top bar **Layers** | `Ctrl+Shift+Y` |
| Slide both side columns away / back | Top bar **Reader** | `F10` |
| Set several layers in one go | **Display** → **Reader** / **Study** / **Draw** workspace; press again to go back | `Ctrl+Alt+1` / `2` / `3` |
| Show / hide one layer | Eye on its row (Alt-click = only this one) | `Alt+0`…`Alt+9` (Draw on) |
| Draw, stick notes, add pictures | Top bar **Draw** | `G` (outside text) |
| Study tools, cards & review | Top bar **Study** | — |
| Compress long note (Fold) | **Study** bar → **Fold** | `Ctrl+Shift+H` |
| The note's board | Top bar **Board** | `X` (outside text) |
| All boards in this folder | **Board**, then **All boards**; or **Display → Canvas…** | — |
| Vault progress & Mastery map | Bottom bar **Study** → **Study plan** | — |
| AI summary of the note | Bottom bar **Study** → **AI summary** | — |
| Ask local AI Tutor | Top bar **Tutor** | `A` (on selection) |
| Open this guide in-app | **Help → User guide** | `F1` |

---

## 2. Writing & Navigation

| Feature | How to use | Notes |
| --- | --- | --- |
| **Live Preview / Source** | Bottom bar **View** → **Source code mode** or `Ctrl+/` | Lossless round-trip; raw Markdown stays clean. |
| **Sidebar (Files / Tree / Outline)** | Bottom bar **View** → **Show/hide sidebar** or `Ctrl+Shift+L` | Switch tabs: Outline (`Ctrl+Shift+1`), Files (`Ctrl+Shift+2`), Tree (`Ctrl+Shift+3`). Closed on the first start, then it stays as you left it. Opening a folder shows its notes first; notes still open from other folders sit closed below under **Open elsewhere**, where **Close saved** clears saved ones without touching unsaved notes or files on disk. |
| **Quick open** | `Ctrl+P` | Jump to any note in the folder. |
| **Search in note / folder** | `Ctrl+F` (note) / Sidebar **Navigate** → **Search folder contents** or `Ctrl+Shift+F` | Includes replace inside the active note. |
| **Focus / Typewriter** | Bottom bar **View** → **Focus mode** or `F8` (Focus) / `F9` (Typewriter) | Focus picker (bottom right, rich view): **Line** / **Sentence** / **Paragraph** stays bright; remembered. `Esc` exits Focus mode. |
| **Light / dark theme** | Bottom bar **View** → **Toggle light/dark theme** | Same as **Display → Toggle light/dark theme**. |
| **History** | Bottom bar **View** → **History** or **Display → History** | Named list of every undo step, oldest first; current step marked, undone steps greyed. Click a step to jump there (same Undo/Redo as the keys). A new edit cuts the greyed steps. |
| **Export** | **File → Export…** | PDF, HTML, DOCX, PNG image, or Anki `.apkg` deck. Under a dark theme the PDF still has white paper and dark text; it keeps the theme's fonts. Diagrams in Word and the other converted files, and in a PNG with the Light theme, are drawn for white paper too. |
| **Sync / Phone companion** | Bottom bar **Sync** | Desktop: syncs the vault folder with your git remote or a Google Drive folder ([folder sync](folder-sync.md#google-drive-rclone)). Browser: [phone companion](folder-sync.md#phone-companion). |
| **Clean converted text** | **File** → **Clean converted text…** | Preview and clean messy OCR/PDF conversions before baking into the note. |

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

## 4. The Words in the Top Bar

**Files · Layers · Study · Draw · Board · Reader · Tutor · Outline**

One rule for all: press = open, press again = closed, and the page is as it was before.
Launch = plain note: every study layer off.

### Layers (`Ctrl+Shift+Y`)

A list of what lies over the note. It takes the place of the file list on the left; **Files** brings that back.
Bottom row = **Original note**: the text itself, always on, locked. Your Markdown never changes.

| Row | Shows | Key |
| --- | --- | --- |
| **Board** | Cards on the board linked to this note | `Alt+0` |
| **Drawn layers** (`Ink`, `Notes & stickers`, `Media`, `AI cards`, `Comments`) | What you drew or added with Draw; a row appears with its first item | `Alt+1`, `Alt+2`… top down |
| **Exam blanks** | Hides the key facts; folds bubbles, cards and labels to a cue | next `Alt` digit |
| **Landmarks** | Pins that mark where you are in a long note | next `Alt` digit |
| **Study sheets** (`Notes`, `Highlights`, `Images`, `Tutor answers`, `Proposals`, `Doubts`, `Exam points`, `Glossary`) | Your study notes, one sheet per kind | — |

Every row:
- Eye = on / off. Small number = how many items the layer holds.
- Press the **name** = show this one alone, and new notes go there. Press again = all back.
- **…** = opacity, lock, rename, clear or delete.
- Drag a row, or `Alt+Up` / `Alt+Down`, to change the order.
- `Alt+digit` = eye on / off. `Alt+Shift+digit` = show only this layer. These keys work while Draw is on; hover the eye to see its key.
- Under the list: **New layer** and **Flatten**. Flatten is also in **Display**.
- The eye at the top hides or shows every layer at once.

### Study

A bar over the page. It takes no room from the text.

- **Quiz**: make → quiz → grade → review in one place.
- **Cards**: create, edit, delete, generate and review flashcards for this note.
- **Review**, with the number due: spaced-repetition review for the whole vault.
- **Fold** (`Ctrl+Shift+H`): a shorter note at the chosen level (Full, Key, …). The bar shows where the fold is written and if the source changed.
  - **Marks** (`M`): keep only marked passages. **Hits** (`/`): keep only search hits.
  - Lines with a card on the note board stay through **Takeaway** (strip **Adjust** → **N board cards** box, on by default). A collapsed range shows **▦ N** on its seam: board cards folded in.
  - Editing and drawing work on the full page. **Show full page** gets back to it.
- **More**:
  - **Search scraps**: search all margin notes, highlights and scraps across the vault.
  - **Incremental reading**: extract passages to read and process over multiple sessions.
  - **Export notes and cards**: write a Markdown summary of all study notes and cards.
  - **Undo / Redo**: take study changes back, or bring them back, one at a time.
  - **Understanding**: rate paragraph comprehension (Not rated / Lost / Shaky / Solid).

### Workspaces (in **Display**)

| Workspace | What it turns on | Key |
| --- | --- | --- |
| **Reader** | Hides both side columns, the bottom row and every layer. `Esc` also brings back what was open. | `Ctrl+Alt+1` or `F10` |
| **Study** | Fold at **Key** + every study sheet | `Ctrl+Alt+2` |
| **Draw** | The drawing tray, ink, notes and cards over the note | `Ctrl+Alt+3` |
| Your own | **Save workspace…** keeps what is on now under a name | `Ctrl+Alt+4`…`9` |

- Press the same one again: back to the view you had before.
- Each note keeps its own layer state.

### Live Preview

- **Display** → **Source code mode**, or `Ctrl+/`.
- Source on = Markdown. Source off = rendered page. Remembered per note.
- **File** → **Clean converted text…** fixes PDF/OCR leftovers.

---

## 5. Working on the Page

- **Page without study notes**: hold the backtick key (outside text) to hide them for a moment.

### Selection Menu (`Alt+Enter` on selected text)
With **Layers**, **Study** or **Draw** on, select any text (press `Alt+Enter` if the popup is not open). Right-click the selected words for the same menu with **Cut**, **Copy**, **Paste** and **Select all** on top; a misspelled word shows its suggestions first. Cut, Paste and a suggestion close the layers so the text can change; undo reverses them.

`↑`/`↓` walk the menu, `Enter` picks, `Esc` closes. From top to bottom:
- **Highlight 1–8**: yellow, blue, pink, green, orange, purple, red, gray study highlights; the colour button opens a custom picker (hex, recent colours).
- **Capture**: **one-capture**, a highlight that is immediately a flashcard in your FSRS review queue (no duplicate copy).
- **Note** (`N`): attach a margin note.
- **Doubt** (`D`): mark a question/confusion on the Doubts sheet.
- **This is wrong** (`W`): draft an inline correction on the sheet (can ask Tutor to check).
- **Comment**: open a Glass comment bubble on this block.
- **Make it a card** (`C`): open Study cards with a pre-filled cloze draft.
- **Ask Tutor** (`A`): open Tutor with this paragraph as context (`A` answer, `E` explain, `Q` quiz, `P` propose rewrite).
- **AI summary**: summarise the selected words.
- **Send to** ▾: `Enter` opens, `↑`/`↓` walk, `Esc` closes. Each one leaves an **Undo** pill for 8 s where it can be taken back.
  - **Note board**: the quote on this note's own board (Board layer). Ink, comments, voice memos, Timeline pins and tiles send too, each with **Undo**. On the board, **Fold board** shows it as a read-only outline. See [canvas](canvas.md).
  - **A board you pick**: the quote on a Canvas board you pick.
  - **Heading**: the section on that board as a live card.
  - **Excerpt**: pull the quote into Board, **Read**, with a live tether.
  - **Sticker**: lift the words into a sticker over themselves; drag it off, it stays tethered.

---

## 6. Draw (Bottom Pencil Case)

How to open:
- Top bar **Draw**, or `G` when the cursor is outside text, or **Display → Draw**.

The menu has 17 buttons: Select, Sticky, Picture, Media, Pen, Highlight, Eraser, Arrow, Sticker, Card, Exam, Ask, Page, Undo, Redo, Trash and Help.
- **Sticky**, **Picture** and **Ask** show the tool you used last. The small arrow beside them lists the rest.
- **Media** and **Page** open a list. A narrow window shows icons without words.
- Only the tool in hand looks picked. A dot on **Page** or **Exam** says something in it is on.

| Tool | Shortcut / Click | What it does |
| --- | --- | --- |
| **Select** | Click **Select** | Move, resize, select, or delete glass items. |
| **Sticky → Sticky note** | `N` then click page | Place a sticky note. Double-click to edit, pick 6 colors, fold (`–`), merge into Markdown (`⇩`), or trash (`×`). |
| **Sticky → Paper clip / Extra page** | `Ctrl+Shift+K` clips a paper to the paragraph | Pin a collapsible mini-page or blank lined/grid/dot sheet beside a paragraph without pushing text. |
| **Sticky → Scissors** | Drag on the page | Cut a rectangle or lasso from the page as a lossless picture. |
| **Picture → Image** | Click, drag & drop or paste | Pin local images to the glass layer. |
| **Picture → Sketch** | Click **Sketch** | Draw a diagram kept with the note. The count says how many the note has. |
| **Picture → Label** | Click an image | Pin anatomical or diagram labels on an image. Hide them with **Page → Hide labels** to self-quiz. |
| **Picture → Tracing sheet / Ruler and angle** | Select an image first | Draw multi-layer overlays (e.g. Muscles/Nerves/Vessels) over an image; set a real-world scale and measure distances/angles. |
| **Picture → Compare images** | Click **Compare images** | Before/after slider between any 2 images already pinned to Glass. |
| **Media** | Click, then pick | Record a lecture, a voice memo or a spoken sticky; add a Timeline, attach a recording, get its transcript. |
| **Pen / Highlight / Eraser** | `P` / `H` / `E` | Draw or highlight directly over the page. One tool is on at a time. The shaded row above the tools says what the next stroke does. Pen and Highlighter each keep their own color and width, shown by the bar under the button. The Highlighter draws **Straight**; pick **Freehand** to mark any shape (`Shift` still draws straight), or **Along words** to color the words themselves, in one of eight colors. An Along words highlight is the one the menu for selected words makes, so it moves with the text. It stays within one paragraph, list or table. The way you pick stays until you change it. The Eraser takes a **Bite** or the **Whole stroke**. |
| **Smart ink** | Row of the Pen, and of the Highlighter on Freehand | A circle can become a comment, an underline a highlight, a drawn arrow an arrow. **Ask first** (default) leaves the stroke as drawn and offers the change. **Automatic** changes it at once; its chip can keep the ink or undo. **Off** never changes a stroke. A line across words stays ink. |
| **Read / To board / Merge** | Same row, once there is ink | **Read** turns the line you click into text with the Tesseract installed on your computer, **To board** copies it to the note board, **Merge** puts the newest stroke into the page. |
| **Sticker / Arrow** | Star / Arrow icon | Place stickers or draw two-way arrows between paragraphs and marks. One row above the tools sets the arrow just drawn or clicked, else the next one. `Delete` removes a clicked arrow. |
| **Card** | **Card** button | Create a margin **Glass card** (see §7). |
| **Exam** | **Exam** button | Self-quiz all Glass cards, bubbles, and labels (`Space` reveal, `1–4` preview grade). |
| **Ask → Ask AI** | **Ask** | Connected agent summarizes the selection into an AI card beside it. Nothing selected: confirm, then a whole-note summary pins at the top. Over ~24 KB only the start goes; the card title says so. One Undo removes it. No agent: opens Tutor setup. |
| **Ask → Ask here** | `Alt+?` | Drop a comment bubble at the pointer and ask a connected local agent. |
| **Ask → Study it up / Find videos and pictures online** | Click, then review | Draft questions, highlights and gaps from the note offline, or search online after you say yes. With an AI agent connected, its cards replace the offline ones in the sections it covers; drafts you accepted or edited stay. |
| **Page → Grid / Glass tiles / Hide labels** | Switches; the list stays open | Snap marks to a grid of 8, 16 or 24, show translucent tiles over every block, or hide picture labels. They work with every tool and never change the tool in hand. |
| **Page → Move tiles / Gather floating blocks** | Shown while tiles are on, or a block floats | Drag, size, turn and fuse the tiles, or send every floating block home. |
| **Page → Time scrub** | Click **Time scrub** | Replay how your Glass annotations grew over time. |
| **Undo / Redo / Trash** | Tray right side | Undo/redo Glass edits or restore deleted Glass marks from Trash. |

---

## 7. Cards & Spaced Repetition

Omarkie has two complementary card tools:

### A. Study Cards (Right Panel — Flashcards & FSRS)
Open from **Study** → **Cards**:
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
Open from **Draw → Card**:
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
- **Lanes**: **Due cards** (click **Review due cards**; a card new from an AI study plan says so), **Weak spots** (click one to open its part on the note's board), and **Unread sections** across the entire vault.

---

## 8. Fold View & Board

### Fold View (`Ctrl+Shift+H` or **Study** → **Fold**)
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

### Board (`X` or top bar **Board**)
- Separates every heading, paragraph, callout, and table into spatial cards with Glass marks docked alongside by live tethers.
- **Navigate**: `Arrow` keys or `Tab` step through elements; `+` `-` zoom between Note / Section / Element stops. Drag empty space or turn the wheel to move around, `Ctrl+wheel` to zoom, drag a card to place it.
- **Dock dial (`D`)**: cycles docked artefacts between *by kind*, *all right*, and *all left* (or click the fling icon on one card to flip its side).
- **Peek**: hold `Space` (or press-and-hold an artefact) to jump-peek its source block.
- **Read** and **Arrange**: Board opens in Read. **Arrange** opens the note's saved board, filled with its parts, highlights and ink. Cards you placed stay where they are.
- **Take off** (`Delete`) removes a part from the board, and it stays off. **Bring back** returns the parts you took off. The note never changes.
- **Add notes** puts several notes of the folder on the board at once. The arrow on a note opens it into its parts where it sits, and closes it again. A part you drag out stays out.
- **Link**, then press a card, chains parts of different notes; dragging the dot on a card's edge does the same. The numbers show the order **Play** walks. A closed note opens for its step.
- **Scraps** (bottom left) keeps loose text, pictures and parts at hand. Drag one onto the board when you need it. Play skips them.
- **AI study plan**: pick notes or a folder, check what is sent and to which program, then **Send**. Accept or reject the reading order, links and cards it proposes; one **Undo** takes back the last accept. **Plan without AI** works offline. What leaves the computer: [Canvas](canvas.md#ai-study-plan).
- **All boards**: every board in the folder, and **New empty board**.
- **Exit**: press `Esc` (if a toolbar button has focus, press `Esc` once to return focus to the canvas, then `Esc` to exit) or click `×`.

---

## 9. Tutor & Local Agent

- Open **Tutor** from the top bar or press `A` on selected text.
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
| `Ctrl+Shift+Y` | Layers on / off |
| `G` (outside text) | Draw on / off |
| `Ctrl+Shift+H` | Toggle Fold view |
| `Alt+0`…`Alt+9` (Draw on) | Layer eye on / off: Board `0`, then the stack top down |
| `Alt+Shift+0`…`Alt+Shift+9` (Draw on) | Show only that layer; again = all back |
| `X` (outside text) | Open or close Board |
| `Alt+Enter` | Open Selection actions menu |
| `N` / `P` / `H` / `E` (in Glass) | Sticky / Pen / Highlighter / Eraser |
| `Ctrl+Shift+K` (in Glass) | Paper clip on the paragraph |
| `Alt+?` (in Glass) | Ask bubble at pointer |
| `Space` / `1–4` (in Review / Exam) | Reveal answer / Grade (Again, Hard, Good, Easy) |
| `F8` / `F9` | Focus mode / Typewriter mode |
| `Ctrl+P` / `Ctrl+Shift+F` | Quick open / Search folder contents |
| `Esc` | Close the open panel or menu |
