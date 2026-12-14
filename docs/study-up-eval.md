# OM-194 · Study it up eval

**Bar not cleared.** Local tier is safe (0 invented words, note untouched, one Undo). Blind Claude rating fails: local 2.0/5, local + agent 3.4/5, vs hand-made 5.0/5.

- Scope: local tier (`shared/study-up-local.mjs`, no network) and, from round 6, local + agent tier (`study` task in `shared/tutor-verbs.json`).
- Corpus: [fold fixtures](../tests/fixtures/fold/manifest.json) 01–08 (4 EN, 4 ES). Hand-made = `expected-estudio.md`.
- Gate test: `tests/study-up-eval.test.mjs` (in `npm test`).

## Gates

| Gate | Status | Evidence |
| --- | --- | --- |
| Invented words: 0 | **Pass · 01–08** | Every word and number shown in a draft is in the source; only UI label words allowed. |
| Highlights verbatim | **Pass · 01–08** | Every highlight quote is a source substring. |
| Note untouched | **Pass · 01–08** | Base files byte-identical before, after run, after Undo. |
| One Undo clears a run | **Pass · 01–08** | One Undo leaves zero drafts. |
| Blind Claude ≥4/5 vs hand-made | **Fail · 01–08** | Round 6 (local + agent): 3.375/5 vs 5.0/5; hand-made preferred 8/8. Local alone, round 5: 2.0/5. |

## Blind Claude rating

- Export: `OMARKIE_STUDY_EVAL_OUT=<dir> node --import ./tests/setup-language.mjs --test tests/study-up-eval.test.mjs`. Writes `<id>.study-up.md`, `<id>.hand-made.md`, `<id>.source.md`.
- Export shows each highlight inside its sentence, mark in bold (as on the page).
- Blinding: pairs shuffled A/B, fresh key per round. Format tells remain (study-up = copied sentences + clozes).
- Judge: two Claude Opus agents, 4 fixtures each, source + A + B only. Facts outside the source count as invented.
- Scores: scan / discrimination / traps / density / overall, 1–5.

| Round | Study it up | Hand-made | Prefer hand-made | Invented (study-up / hand-made) |
| --- | ---: | ---: | ---: | --- |
| 1 · first build | 1.75 | 5.0 | 8/8 | 0 / few interpretive |
| 2 · parser fixes | 1.75 | 5.0 | 8/8 | 0 / 10 interpretive |
| 3 · sharper self-test | 1.875 | 5.0 | 8/8 | 0 / 9 interpretive |
| 4 · no repeats, context | 1.875 | 5.0 | 8/8 | 0 / 11 interpretive |
| 5 · Never do sticky | 2.0 | 5.0 | 8/8 | 0 / 10 interpretive |
| 6 · local + agent tier | 3.375 | 5.0 | 8/8 | 3 (one note) / 7 interpretive |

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
