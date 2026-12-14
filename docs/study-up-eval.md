# OM-194 · Study it up eval

**Bar not cleared.** Local tier is safe (0 invented words, note untouched, one Undo). Blind Claude rating fails: Study it up 1.75/5 vs hand-made 5.0/5.

- Scope: local tier only (no agent, no network), `shared/study-up-local.mjs`. Agent tier: unmeasured here.
- Corpus: [fold fixtures](../tests/fixtures/fold/manifest.json) 01–08 (4 EN, 4 ES). Hand-made = `expected-estudio.md`.
- Gate test: `tests/study-up-eval.test.mjs` (in `npm test`).

## Gates

| Gate | Status | Evidence |
| --- | --- | --- |
| Invented words: 0 | **Pass · 01–08** | Every word and number shown in a draft is in the source; only UI label words allowed. |
| Highlights verbatim | **Pass · 01–08** | Every highlight quote is a source substring. |
| Note untouched | **Pass · 01–08** | Base files byte-identical before, after run, after Undo. |
| One Undo clears a run | **Pass · 01–08** | One Undo leaves zero drafts. |
| Blind Claude ≥4/5 vs hand-made | **Fail · 01–08** | Round 2: 1.75/5 vs 5.0/5; hand-made preferred 8/8. |

## Blind Claude rating

- Export: `OMARKIE_STUDY_EVAL_OUT=<dir> node --import ./tests/setup-language.mjs --test tests/study-up-eval.test.mjs`. Writes `<id>.study-up.md`, `<id>.hand-made.md`, `<id>.source.md`.
- Blinding: pairs shuffled A/B. Format tells remain (study-up = copied sentences + clozes).
- Judge: two Claude Opus agents, 4 fixtures each, source + A + B only. Facts outside the source count as invented.
- Scores: scan / discrimination / traps / density / overall, 1–5.

| Round | Study it up | Hand-made | Prefer hand-made | Invented (study-up / hand-made) |
| --- | ---: | ---: | ---: | --- |
| 1 · first build | 1.75 | 5.0 | 8/8 | 0 / few interpretive |
| 2 · after fixes | 1.75 | 5.0 | 8/8 | 0 / 10 interpretive |

Round 1 defects, fixed before round 2:

- MCQ choices listed twice.
- Cut compound units (`1,4 mg/dL`, `2 mL/kg/h`).
- Bold `**Label:**` lead-ins taken as key terms.
- Roman numerals (`II`, `IV`) taken as undefined acronyms.
- Formula / display math taken as prose.
- Takeaway = a sentence ending in `:`.

Round 2 left:

- Cloze on `mL/min/1,73 m²` cut to `60 mL`: fixed after round 2.

Why it still fails (judges, round 2):

- Copies whole source sentences; no compression.
- No comparison tables, no `vs` contrasts.
- No never-do / trap list.
- Clozes blank trivial words; self-test repeats.

Takeaway: a verbatim-only tier cannot reach ≥4 on synthesis criteria. Closing the gap needs the agent tier (tables, contrasts, traps), checked by the same invented-words gate.
