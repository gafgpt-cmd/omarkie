# OM-194 · Study it up eval

**Bar cleared for local + agent.** Blind Claude rating: 4.375/5 (round 8), 4.3125/5 with the reading order reversed; the bar is 4. Hand-made in the same readings: 3.5 and 3.6875. Local alone stays at 2.0/5 (round 5, not rated again). Both tiers are safe: note untouched, one Undo.

- Scope: local tier (`shared/study-up-local.mjs`, no network) and, from round 6, local + agent tier (`study` task in `shared/tutor-verbs.json`).
- Corpus: [fold fixtures](../tests/fixtures/fold/manifest.json) 01–08 (4 EN, 4 ES). Hand-made = `expected-estudio.md`.
- Gate test: `tests/study-up-eval.test.mjs` (in `npm test`).

## Gates

| Gate | Status | Evidence |
| --- | --- | --- |
| Invented words: 0, local tier | **Pass · 01–08** | Every word and number shown in a draft is in the source; only UI label words allowed. |
| Invented numbers: 0, agent tier | **Pass · 01–08** | Every number an agent's draft shows is in the source, or the draft is dropped. Its wording is its own, so other claims are judged by the blind readers only. |
| Covered sections | **Pass · 01–08** | Where the agent lands a card or a side note, no local card of that run is left. |
| Highlights verbatim | **Pass · 01–08** | Every highlight quote is a source substring. |
| Note untouched | **Pass · 01–08** | Base files byte-identical before, after run, after Undo. |
| One Undo clears a run | **Pass · 01–08** | One Undo leaves zero drafts. |
| Blind Claude ≥4/5, local + agent | **Pass · 01–08** | Round 8: 4.375/5 vs 3.5/5, agent sheet preferred 8/8. Same drafts, order reversed: 4.3125/5 vs 3.6875/5, 7/8. |

## Blind Claude rating

- Export: `OMARKIE_STUDY_EVAL_OUT=<dir> node --import ./tests/setup-language.mjs --test tests/study-up-eval.test.mjs`. Writes `<id>.study-up.md`, `<id>.hand-made.md`, `<id>.source.md`.
- Export shows each highlight inside its sentence, mark in bold (as on the page).
- Agent sheets: the same command also writes `<id>.ask.txt` (what the agent gets) and, for each reply `<id>.json` in `OMARKIE_STUDY_EVAL_REPLIES`, `<id>.study-up-ai.md`. The replies of round 8 are kept in `tests/fixtures/study-up/` and are what the gate test runs on.
- Blinding: pairs shuffled A/B, fresh key per round. Format tells remain (study-up = copied sentences + clozes).
- Judge: two Claude Opus agents, 4 fixtures each, source + A + B only. Facts outside the source count as invented.
- Scores: scan / discrimination / traps / density / overall, 1–5. Whole points to round 6, whole or half points from round 7.
- From round 7 the readers list, for each sheet, every claim the note does not state, quoting it. The instruction of rounds 1–6 was not kept, so compare scores across that line with care; the hand-made sheets fell from 5.0 to 3.5–3.8 on it.

| Round | Study it up | Hand-made | Prefer hand-made | Invented (study-up / hand-made) |
| --- | ---: | ---: | ---: | --- |
| 1 · first build | 1.75 | 5.0 | 8/8 | 0 / few interpretive |
| 2 · parser fixes | 1.75 | 5.0 | 8/8 | 0 / 10 interpretive |
| 3 · sharper self-test | 1.875 | 5.0 | 8/8 | 0 / 9 interpretive |
| 4 · no repeats, context | 1.875 | 5.0 | 8/8 | 0 / 11 interpretive |
| 5 · Never do sticky | 2.0 | 5.0 | 8/8 | 0 / 10 interpretive |
| 6 · local + agent tier | 3.375 | 5.0 | 8/8 | 3 (one note) / 7 interpretive |
| 7 · covered local drafts dropped, new task text | 3.875 | 3.8125 | 2/8 | 7 / 23 |
| 8 · one home per fact, fewer cards and marks | **4.375** | 3.5 | 0/8 | 1 / 28 |
| 8, same drafts, A/B order reversed | **4.3125** | 3.6875 | 1/8 | 3 / 20 |

Fixed after round 1:

- MCQ choices listed twice.
- Cut compound units (`1,4 mg/dL`, `2 mL/kg/h`, `mL/min/1,73 m²`).
- Bold `**Label:**` lead-ins taken as key terms.
- Roman numerals (`II`, `IV`) taken as undefined acronyms.
- Formula / display math taken as prose.
- Takeaway = a sentence ending in `:`.

Fixed after rounds 2–3 (`shared/question-gen.mjs`, also used by Flashcards):

- Cloze front = one sentence, not the paragraph.
- Whole ranges blanked (`30 y 44 mL/min`, `8 to 12 mEq/L`).
- Never-do clozes: blank `never` / `nunca` / `do not` / `contraindicated` (traps score 2 → 3–4).
- Clozes spread over paragraphs; MCQ over columns and rows.
- MCQ distractors same shape only (a dose never vs a time).
- Short Q: label ≤5 words, answer = first sentence.
- No answer twice; no answer inside an earlier one from the same paragraph.
- Every dose highlighted (`g/day`, `g/dL`, `h`).

Added after round 4:

- `Never do` sticky: every prohibition sentence, verbatim, grouped (traps 3–4 on 7/8; 1 on the note with none).

Why it still fails (judges, round 5):

- Copies source sentences; no compression.
- No comparison tables, no `vs` contrasts (discrimination 1–2).
- Misses rules without a number or negation word.

Takeaway: verbatim-only tier plateaus near 2/5. Reaching ≥4 needs synthesis (tables, contrasts, merged rules): agent tier, held by the same invented-words gate.

Round 6: local + agent tier.

- Agent: a Claude agent given the `study` task only (empty learner sentence); its pieces go through `agentStudyPieces` (exact `near` quote, one paragraph). 168/170 kept.
- Task now asks for what the local tier cannot make: `A vs B` stickies, a key-numbers sticky, contrast / threshold / next-step cards, cue-style, no mechanism or ranking the note lacks.
- Discrimination 1–2 → 4–5. Overall 3–4 per note (4,3,4,4,3,3,3,3); hand-made still preferred 8/8.
- Judges, against it: local sections repeat what the agent says; `Never do` held a not-routinely advice and a fact with "never" (fixed: clause-start only, "routinely" excluded); 3 interpretive claims on 02 (agent).

Takeaway: synthesis lifts the score but not to 4. Next: drop local sections the agent covers in the same run.

Rounds 7 and 8: the agent's drafts replace the local ones.

- Same run, same section: the agent's cards and side notes replace the local questions, takeaways and gaps. Local marks go only when the agent marks the page itself, the never-do list only when it writes its own, the outline only when every section is taught. A draft the user accepted or edited stays.
- Task text: comparison tables, threshold cards, every prohibition, no claim beyond the note. A piece that draws on more than one place quotes each one (`from`), and all quotes must be found.
- Round 7 missed (3.875): the same fact stood in a table, a card and a mark (density 2.4).
- Round 8 gave each fact one home: 4–6 short cards, at most three marks, no key-number list beside a table that holds the numbers.

| Overall per note | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Round 7 | 4 | 4 | 4 | 4 | 3.5 | 3.5 | 4 | 4 |
| Round 8 | 4 | 4 | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 |
| Round 8, reversed | 4.5 | 4 | 4.5 | 4.5 | 4 | 4 | 4.5 | 4.5 |

| Mean, agent sheet | Scan | Discrimination | Traps | Density |
| --- | ---: | ---: | ---: | ---: |
| Round 7 | 3.44 | 4.56 | 4.56 | 2.44 |
| Round 8 | 4.125 | 4.81 | 4.69 | 3.5 |
| Round 8, reversed | 4.0 | 4.625 | 4.5 | 3.44 |

Limits of the result:

- The shuffle of round 8 put the agent sheet first on 7 of 8 notes, so the same drafts were read again in the opposite order.
- Every half point rounded down still gives 4.0 in both readings.
- Readers and drafts are the same model family; no clinician has rated these sheets.
- Claims the readers flagged in round 8, both readings: "typical case" for a use the note only lists (04), adrenaline "alternating with compressions" (05), "below" the nephrotic threshold read as the nephritic range (08). Small, and none is a number, so the number gate cannot catch them.
- Weakest score is density: marks still repeat words a table holds.
