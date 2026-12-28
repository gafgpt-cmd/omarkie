# Glass study

Pin names on a picture, hide them, review what you missed. One card framework: labels, menu cards, marked bubbles and [Study cards](document-workflows.md#study-cards) all feed the same FSRS-6 queue.

## Labels

Picture tool → **Label** → click the picture. The pin keeps a fraction of the image box, so resizing or wrapping never shears it.
Type the name, Enter saves. Double-click renames. Drag moves the text; the leader line follows.

| Control | Does |
| --- | --- |
| **Hide labels** | Every name folds to a pin with `?`; click a pin to reveal that answer |
| ✓ / ✗ after reveal | Right keeps the schedule; wrong creates a due card immediately |
| ★ | Marks the label for exam mode |

## Spaced repetition

- One `study.jsonl` per vault, append-only, beside the glass journal.
- FSRS-6 through `ts-fsrs`; parameters are explicit (`enable_fuzz: false`) so tests are stable.
- A miss creates the card due now; the first review is the first real grade, never recorded twice.
- Review sheet: **Review N due** in the rail. Space reveals, `1`-`4` grade (again, hard, good, easy), **Skip card** moves on, Esc closes.
  - **Minutes today** sizes the session before the first answer or skip. Default: 20 minutes.
  - Alternates notes; prioritizes overdue cards with lower FSRS stability.
  - Uses each card's last ten answer times. New cards: 30-second estimate.
  - One pass per session. Skipped and unanswered cards stay due.
  - N includes due [review prompts](glass-cards.md); they are graded in their note, so the sheet plans and counts only cards, and names the due prompts once no card is due.
  - Stops when time runs out; estimates cannot guarantee every answer will fit.
- Due counts refresh when the rail gains focus, every minute, and after a label miss.

## Leech rescue

- After three FSRS lapses, **Rescue card** appears in review and Estudio’s weak spots.
- Offline suggestions: split semicolon/newline-separated facts, rewrite as a cloze, or add an initials mnemonic.
- Preview the original and proposed cards. **Confirm rescue** saves; **Cancel** changes nothing.
- Only study cards change. Source Markdown stays untouched.
- Original card keeps its review history; extra split cards start fresh.
- Another rescue is offered after three more lapses.

## Anki

Review sheet, bottom row: **Import from Anki…** and **Export to Anki…**. Offline; nothing leaves the machine.

Import (`.apkg`, `.colpkg`; Anki 2.1 and current formats):

- One new note per deck: `Pharma::Opioids` becomes `Anki/Pharma/Opioids.md`. Over 200 cards: `Opioids 2.md`, and so on.
- Existing notes and files are never rewritten. A taken name gets ` (2)`.
- Basic, reversed and cloze cards, each cloze number as its own card. Templates are filled in; styling is dropped.
- Pictures and sounds go to `Anki/media/`. Review shows the pictures. MathJax becomes `$…$`.
- History: every Anki answer is replayed through FSRS, so due dates continue. Suspended cards stay suspended.
  - A forgotten card starts over. Manual reschedules and cramming outside the schedule are not answers.
- Importing the same package again adds nothing.
- Left out, and counted in the result line: image occlusion, cards with an empty question, cards past the text limit.
- Not imported: tags, flags, deck options, card styling.
- Limits per package: 10,000 cards, 200,000 answers, 20 MiB per media file. Larger: export one deck at a time from Anki.

Export (`.apkg`, opens in Anki 2.1 and later):

- Every review card, one deck per note (`notes/kinetics.md` becomes `notes::kinetics`), with its answers, FSRS state and suspension.
- Pictures and sounds the cards link to inside the vault are packed. Prompts answered inside a note are not cards and stay out.
- All cards use one note type, **Omarkie Basic**. A card imported from Anki and exported again is a new Anki note, not an update of the original.

## Exam mode

**Exam mode** folds every bubble, card and label on the note to a cue. The panel walks cues one by one:
Space reveals, arrows move, `1`-`4` preview the next interval.
Preview grades write nothing, so a mock exam never moves a due date. **Quiz only what I marked** filters to ★ items.

**Quiz only what I marked** turns on whenever the note has ★ items on open. It does not remember your last choice between opens.
Untick it and Exam mode also hides the key facts on the page under frosted chips, not ice over whole blocks; the rest of each sentence stays readable as the question.
Ticked, page blanks are neither walked nor frosted.
Picks: a short definition body (a long one hides its term), a highlighted then bold term, a number with a unit, comparator or range, and every second plain list item.
Same page, same blanks: at most one per sentence, three per paragraph, 60 per page. Each chip is a **Fill the blank** cue; a click or Space reveals it, and blanks never touch FSRS.
Blanks are picked from the note blocks currently loaded. A note over 400 blocks loads only a window, so on such a note the set follows what is loaded and can change as you scroll. A chip shows once its block is on screen.
Glass tiles hide while the exam is open.

## Memory fold

- Open **Memory fold** in the Fold bar. Recall hidden author text from Topic, then Takeaway, then Key.
- Type and press Enter, or dictate with the configured local GlassVoice hook. Edit the transcript before grading.
- Or press the pen button and write by hand. **Turn into text** puts your words in the answer box, where you correct them before the same check. Unread writing stays with its question until you clear it.
- Handwriting is read by [Tesseract](https://tesseract-ocr.github.io/tessdoc/Installation.html) when it is on `PATH`, in the app’s language; nothing to set. If its data for that language is missing, the pen button names it. To use another program, set `OMARKIE_OCR` before Omarkie starts: one program, or a JSON list such as `["my-reader","{image}"]`. It must print the text, and it wins over Tesseract. With neither, the pen button says a program is needed.
- **I don’t know** reveals the source as a miss. Local grading names missing qualifiers and values.
- **Ask AI to grade** sends the cue, source and response to the Tutor only when requested. It never changes the local result.
- **Make card → Accept** adds a source-linked FSRS card due now. Practice does not change any schedule.
- **Teach-back** (switch inside Memory fold): explain the hidden Key in your own words, typed or dictated. A local word and detail check answers at once: each Key phrase matched, not matched or needing review, with missing details; paraphrases may not match.
- **Ask AI what I missed** (after the local check) sends the explanation and the topic's Key lines to the Tutor only when requested. Its answer is labelled AI and names each line you missed or got wrong; the local result stays. **Make card → Accept** on a point adds the Key line as an FSRS card. The note is never changed.
- **Quick review** (switch in Memory fold, the exam bar, Repaso and the card list): fast-read list of every question with its answer shown. ↑↓ / j k / Home End move. Never grades, never changes FSRS or SM-2 schedules. Normal recall keeps its no-peek backdrop.

## Commands

```sh
omarkie-axi glass label add --note review.md --image <magnet> --text "Median nerve" --x 0.55 --y 0.45
omarkie-axi glass label hide --note review.md --magnet <label>
omarkie-axi glass label reveal --note review.md
omarkie-axi srs due --vault .
omarkie-axi srs review --card <id> --grade good
omarkie-axi exam on --note review.md
omarkie-axi exam off --note review.md
```

`--preview` on `srs review` returns the next interval without writing a review.

## Code

- `shared/glass-labels.mjs`: target and pin validation, normalized point, text box. Pure.
- `shared/srs-core.mjs`: journal parse, FSRS replay, due queue, cockpit stats, exam filter. Pure.
- `shared/deck-magnet.mjs`, `shared/deck-queue.mjs`: study-card twins and one-time SM-2 migration into `study.jsonl`. Pure.
- `shared/inline-cards.mjs`: inline `Q:/A:`, `::` and `:::` Markdown card parser. Pure.
- `shared/question-gen.mjs`: offline table MCQ, cloze, short-answer and past-exam mimic generator. Pure.
- `shared/mastery-map.mjs`: 7/30/90-day retention stats, review streak and per-section mastery map. Pure.
- `shared/leech-rescue.mjs`: leech threshold, offline split/rewrite/mnemonic proposals. Pure.
- `src/components/GlassLabel.tsx`: pin, leader, hidden quiz, edit and drag.
- `src/components/SrsPanel.tsx`, `StudyQueue.tsx`: due count and keyboard review.
- `src/components/LeechRescue.tsx`: rescue preview, confirm, cancel.
- `src/glass/review-plan.ts`: minutes-today queue, note interleave, stability order. Pure.
- `src/components/ExamPanel.tsx`: cue walk and preview grades.
- `src/glass/exam-blanks.ts`: which key facts become blanks, caps and stable ids. Pure.
- `src/components/GlassExamBlanks.tsx`: chips on the page for connected blocks.
- `electron/glass-service.mjs`: label fields, `study.jsonl`, `srs-*`, `study-*`.
- `electron/deck-queue.mjs`: syncs `.omarkie/store.jsonl` study cards into `study.jsonl`.
- `electron/anki-format.mjs`: Anki templates, cloze, HTML to card text and back, answer log to grades. Pure.
- `electron/anki-package.mjs`: read `.apkg`/`.colpkg` (zip, zstd, SQLite), write `.apkg`.
- `electron/anki.mjs`: import into notes, media and `study.jsonl`; export from them.

## Proof

```sh
node --test tests/glass-labels.test.mjs tests/exam-blanks.test.mjs tests/srs-core.test.mjs tests/deck-queue.test.mjs tests/review-plan.test.mjs tests/leech-rescue.test.mjs tests/anki.test.mjs tests/generate-b3.test.mjs
node tests/glass-study-desktop.mjs
node tests/glass-exam-blanks-desktop.mjs
node tests/leech-rescue-desktop.mjs
node tests/anki-desktop.mjs
node tests/generate-b3-desktop.mjs
npm run test:review
```

Desktop proof pins a label on a dropped picture, hides and reveals it, misses it into a due card,
reviews with Space and `3`, marks it, folds the note to a cue in exam mode without moving due dates,
checks label hide/reveal and exam on/off through the CLI, and restarts to prove state persists.
Exam blanks (chips, choice persistence, FSRS) are proved in `tests/glass-exam-blanks-desktop.mjs`.

Anki fixtures in `tests/fixtures/anki/` are written by Anki's own library; `make-fixtures.py` rebuilds them.
