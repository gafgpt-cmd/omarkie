# Glass cards

Short links in the margin. Click a pill, the card opens beside it. Click again, it folds.
The page text never moves: cards live on the `ai-cards` glass layer, not in the Markdown.

## Kinds

| Kind | Holds | Opens as page |
| --- | --- | --- |
| `static` | A section from another note (`[[Note#Section]]`); resolves on demand, follows edits | The section text |
| `ai` | One question and its cached Tutor answer; cue style | Question + answer |
| `menu` | A list of `{label, body}` choices; quizzes reveal one answer | One section per choice |
| `prompt` | Your question and answer, tucked below the selected passage; answer hidden until reveal, grades go to the FSRS journal | Question + answer |
| `fold` | A Fold view line (`question`), its Full author words (`answer`), its stop and `[[Note#Heading]]` | The line + quoted evidence + source |

- Only one card unfolds at a time. A popup must not bury its neighbours.
- Folded cards mount only the pill; the body's state and link resolution start on unfold.
- A static card polls while unfolded; a missing note or section states why.
- AI answers stay in the journal. Offline, the cached answer still renders. Regenerate asks again.
- Identifiers in a question or its paragraph block the ask until each one is marked not identifying.
- A `fold` card comes from dragging a fold line onto the page (Glass on), or D → Card on the page. Open, it shows the line once, its stop, then the evidence (at Full the evidence is the line). It never merges into the note: its evidence is already there.

## Concept cards

- Open a vault folder. Hover a term in any note to read its definition and backlinks.
- Keyboard: place the caret in the term, Alt+D. Escape or × closes the card and returns focus to the editor. Alt+Enter stays Learning Mode capture.
- Click a source or backlink to open its line. Markdown is never changed by hovering.
- Define an element with ordinary Markdown: `**Kerma**: Energy transferred per unit mass.`
- Or make one concept note:

```markdown
---
type: concept
term: Kerma
aliases: [Kinetic energy released per unit mass]
---
# Kerma

Energy transferred per unit mass.
```

- The first paragraph is the note's definition. Without `term`, its title, first heading or filename supplies the term.
- Define each term once. If duplicate definitions exist, the card shows every source rather than choosing silently.
- Matching ignores case, respects word boundaries (except Chinese, Japanese and Thai terms, which match inside running text) and prefers longer terms. Code is not a hover target.
- Definitions and backlinks use the local Glass index, including external edits and deleted notes.

## Open as page

The button writes a new Markdown note beside the source note. The source note is never edited.
An existing page is never overwritten; a second write gets `(2)` in the name.

## Commands

```sh
omarkie-axi glass add --note review.md --kind card --card static \
  --link '[[Reference#Kerma]]' --near "Kerma is the kinetic energy" --title "Kerma"
omarkie-axi glass add --note review.md --kind card --card ai \
  --question "Why does mass matter?" --near "Kerma is the kinetic energy"
omarkie-axi glass add --note review.md --kind card --card menu \
  --choices '[{"label":"What is kerma?","body":"Energy per unit mass."}]' --near "Kerma is"
omarkie-axi glass edit --note review.md --magnet <id> --unfold
omarkie-axi glass edit --note review.md --magnet <id> --folded
omarkie-axi glass page --note review.md --magnet <id>
omarkie-axi glass list --note review.md
```

Cards are folded when added by an agent. `--unfold` opens one in the app.

## Code

- `shared/glass-cards.mjs`: link parsing, section extraction, choices, page Markdown. Pure.
- `src/glass/card-model.ts`: journal magnet to card, pill placement.
- `src/components/GlassCard.tsx`: pill, panel, AI ask, dialog.
- `shared/concepts.mjs`: concept definitions, term matching, mentions. Pure.
- `src/components/ConceptCards.tsx`: concept hover card, Alt+D.
- `electron/glass-index-worker.mjs`: `concepts` table, definitions and backlinks.
- `electron/glass-service.mjs`: `card` request (resolve/page), journal fields.

## Proof

```sh
node --import ./tests/setup-language.mjs --test tests/glass-cards.test.mjs
node --test tests/concepts.test.mjs
node tests/glass-cards-desktop.mjs
node tests/concepts-desktop.mjs
```

Desktop proof creates all three kinds, folds and unfolds by mouse and keyboard, edits the source
section under a static card, asks and regenerates with a stub agent, reveals menu answers, writes a
page and compares vault checksums, restarts, and measures the glass open with 200 pills against the
plain open (best of three) plus one unfold's main-thread work and frames under trusted input.
