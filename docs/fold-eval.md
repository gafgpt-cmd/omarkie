# OM-120 · Fold eval

**Release bar not cleared.** Headless checks passed; desktop proof and the blind review are open.

- Baseline: OM-119 `0e83d50`; Linux, Node `v26.13.1`. No Electron, live model, or human trial.
- Criteria: [OM-120 plan](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/plan.md#fold), [§5.3 Quality bar](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/fold-design.md#53-quality-bar), [§9.6 Magic quality bar](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/fold-design.md#96-magic-quality-bar-every-moment).
- **Pass / Fail** = observed on the stated scope. **Unmeasured** = no result for the full criterion. Desktop test names are rerun targets, not passing evidence.

## §5.3 · Estudio quality

[Corpus](../tests/fixtures/fold/manifest.json): 14 synthetic notes (7 ES, 7 EN). G runs **8 recorded Estudio replies (01–08)** through the production checker and merge. F checks all 14 fixture packages and reference sheets, not generated output. Fixtures 09–14 have no recorded Estudio reply; output quality is **unmeasured** there.

| Gate | Status | Observed evidence |
| --- | --- | --- |
| Evidence coverage: 100% of lines | **Pass · 01–08** | G: every checked Estudio line had ≥1 evidence span; every span matched the source at its offsets. |
| Invented numbers: 0 | **Pass · 01–08** | G: 0 checker gaps across the 8 sheets. Injected wrong numbers became visible gaps, not accepted values. This is checker evidence, not an independent number audit. |
| Must-keep facts: 100% | **Pass · golden assertions, 01–08** | G: every listed number, negation and condition matched the oracle. Numbers match source phrasing or a parsed value/range with compatible units; this does not grade paraphrase meaning. |
| Negation / condition polarity: 100% | **Pass · golden + checker, 01–08** | G: all listed negation and condition spans were quoted by a line with a matching payload class or token; EN/ES checker cases rejected dropped or invented polarity. Not a blind clause-by-clause audit. |
| ★ recall: ≥0.8 per fixture | **Pass · lexical proxy, 01–08** | G: 8/8 sheets reached ≥0.8 using ≥50% fact-word overlap with starred items (table match is table-level). Exact recall scores were not emitted. |
| Structure: ≥1 comparison table for ≥2 entities; Números for ≥3 numbers | **Pass · fixture flags, 01–08** | G: 7/7 flagged comparison sheets had a `vs` table; 8/8 flagged numbers sheets had ≥3 Números rows. |
| Density: one screen per chunk at 1440 px; prose ≤2 lines | **Fail · desktop, 01–08** | `node tests/fold-density-desktop.mjs`, Linux/Xvfb at 1440×900, 100%, EN/ES. 7/16 sheets and 12/36 chunk/layout pairs exceeded the usable 760–772 px. Prose exceeded two lines in 15/16 layouts (worst: four). No missing items, broken Wide card spans, or horizontal overflow. |
| Rival First Aid: blind Claude score ≥4/5 vs hand-made sheet; Doc spot-checks 3 | **Unmeasured · blind review** | No scores. Use the trial below. |

## §9.6 · Cross-cutting checks

| Rule | Status | Observed evidence / remaining proof |
| --- | --- | --- |
| Feels physical: 60 fps scrub, commit ≤50 ms, no layout jump | **Unmeasured · desktop** | M: word correspondence and 300-unit cutoff; P: compute/cache only. Run strict desktop budgets and capture actual cadence, commit and anchor/height changes. |
| Never lies: author vs model obvious; ⚡ never hides ★; AI labelled | **Unmeasured · full rule** | N: data contract separates author and model lines; Ask takes only exact source quotes. Verify source ink and AI labels in the renderer, and ⚡/★ together after OM-121. |
| Never loses: every mark visible somewhere at every stop; count + jump | **Pass · local projection; desktop unmeasured** | M: 7/7 test marks accounted for exactly once at each local stop, including the orphan tray. Verify visible counts, jumps and Estudio coverage in the app. |
| Offline first: moments 1–3 fully usable without model | **Unmeasured · end to end** | M: morph, pins and recall grading are local. N: 5 CLI stops without a model. Verify all three app paths, including local voice and personal ranking, with network/model disabled. |
| Reversible: all actions undoable; source Markdown unchanged | **Unmeasured · full rule** | N: CLI Fold/export left source bytes unchanged; drag preserves the evidence scrap. Desktop: undo each state change, reopen, compare source hashes. |
| Proof: each moment recorded in light/dark, ES/EN; keyboard-only and reduced motion | **Unmeasured · desktop** | No recordings collected. Screenshot checks in existing tests do not satisfy the video requirement. |

### Moment-by-moment

No full §9.6 passes. **Unmeasured** here means the full moment has not cleared the desktop bar, even where a unit path passed. Desktop command: `node tests/<file>` after building the app on the runner. The links identify existing checks; extend recording/coverage where needed.

| Moment | Status | Headless result | Desktop target / gap |
| --- | --- | --- | --- |
| 1 · La Condensación | **Unmeasured** | M pass: author token identity across fixture 12; large-token fallback and scrub segment mapping. | [fold-view-desktop.mjs](../tests/fold-view-desktop.mjs): cadence, commit, reserved heights, reduced motion; add pinch and Ctrl+scroll proof. |
| 2 · Tu pliegue | **Unmeasured** | M pass: highlight pins keep author words through Takeaway. No personalized-ranking result. | [fold-glass-desktop.mjs](../tests/fold-glass-desktop.mjs) for pins; full ⚡/★, Dudas and unread paths after OM-121 (out of scope). |
| 3 · Pliegue de memoria | **Unmeasured** | M pass: Topic → Takeaway → Key, token grading and accepted draft due immediately. | [fold-estudio-desktop.mjs](../tests/fold-estudio-desktop.mjs): recall path; capture local voice, reveal stability and FSRS → ⚡ loop. |
| Rayos X | **Unmeasured** | No headless lens measurement. | [fold-evidence-desktop.mjs](../tests/fold-evidence-desktop.mjs): pen, keyboard and hold/release with stable layout. |
| Corte | **Unmeasured** | M pass: changing stop keeps Full-side words and marks dropped words. | [fold-evidence-desktop.mjs](../tests/fold-evidence-desktop.mjs): divider drag, keyboard and tint. |
| Glass se pliega | **Unmeasured** | M pass: decks, out-of-fold marks, stickies, ink and orphan projection. | [fold-glass-desktop.mjs](../tests/fold-glass-desktop.mjs): ink round trip, count/jump, undo and no note write. |
| Pregunta al pliegue | **Unmeasured** | N pass: exact kept/dropped quotes; local answer work <50 ms at each tested stop on a 100 KB note, excluding renderer time. | [fold-ask-desktop.mjs](../tests/fold-ask-desktop.mjs): `?`/pen, visible labels and renderer commit. |
| Nueva edición | **Unmeasured** | N pass: ES/EN changed numbers, new never-dos, dropped recommendations and sections. | [fold-edition-desktop.mjs](../tests/fold-edition-desktop.mjs): keyboard, source reveal and renderer work. |
| Clase plegada | **Partial desktop** | M pass: Topic timestamps match transcript lines; timestamp magnets survive the journal. | [Recorded keyboard proof](../tests/fold-proof-study2-desktop.mjs): 46/46 checks, EN/ES light/dark with reduced motion variants; Estudio, editor and return all land at 7.2 s. [Recording and player](../tests/fold-lecture-desktop.mjs): landings within 200 ms; 1440 px images pass; 720 px images differ in baseline crop height. Audible output on a physical device remains unmeasured. |
| Arrastra el significado | **Partial desktop** | N pass: four payload types, source link and exact evidence in the journaled scrap. | [Recorded proof](../tests/fold-proof-study2-desktop.mjs): 58/58 checks, EN/ES light/dark with reduced motion variants. Line grip and Estudio cell drops make an active card; its link returns to the original cell. Keyboard send and undo pass. [Desktop drag](../tests/fold-drag-desktop.mjs): four payload types, linked paste and return pass. Direct drop into another note remains unmeasured. |
| Cómo creció | **Unmeasured** | N pass: journal replay restores what stood at a moment; lapsed card becomes weak. | [fold-growth-desktop.mjs](../tests/fold-growth-desktop.mjs): scrub, playback and visible mark history. |

### Local timing · P

5 warm-ups, median of 7 measured runs. A CPU pass is neither a wall-clock nor a renderer commit pass.

| Probe | Budget | Median | Status |
| --- | --- | --- | --- |
| Five local stops · 1,000 words | ≤15 ms thread CPU | 4.7 ms CPU / 5.5 ms wall | **Pass** |
| Five local stops · 100 KB | ≤50 ms thread CPU | 43.7 ms CPU / 57.5 ms wall | **Pass** |
| Persisted Fold JSON open, no model call | ≤30 ms wall | 3.4 ms wall | **Pass** |

### Reproduce the headless evidence

Run from the repo root with dependencies installed. All five commands exited 0.

```sh
# G · 56 passed; 8 golden Estudio sheets
node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/fold-estudio.test.mjs tests/fold-check.test.mjs tests/fold-ladder.test.mjs
# F · 2 passed; 14 fixture packages
node --import ./tests/setup-language.mjs --test --test-concurrency=1 --test-name-pattern='manifest covers|every fixture ships' tests/fold-fixtures.test.mjs
# M · 31 passed; morph, projection, recall, Topic and timeline
node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/fold-morph.test.mjs tests/fold-project.test.mjs tests/fold-recall.test.mjs tests/fold-topic.test.mjs tests/glass-timeline.test.mjs
# N · 14 passed; selected Ask, drag, edition, export, provenance and growth checks
node --import ./tests/setup-language.mjs --test --test-concurrency=1 --test-name-pattern='quotes|100 KB note|four types|evidence scrap|numbers read old|new never-do|dropped recommendation|five local stops|author text and written text|growth at a moment' tests/fold-ask.test.mjs tests/fold-drag.test.mjs tests/fold-edition.test.mjs tests/fold-export.test.mjs tests/fold-format.test.mjs tests/fold-growth.test.mjs
# P · 3 passed; local ladder and persisted open
node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/fold-perf.mjs
```

### Follow-ups before release

- **Golden:** record Estudio replies for 09–14. Score factual equivalence and ★ at the fact/row level, not just token overlap.
- **CI/desktop:** build and run the linked desktop checks with `OMARKIE_STRICT_BUDGETS=1`. Capture commit, layout shifts and 1440 px density separately from CPU time.
- **Real display:** `OMARKIE_REAL_COMPOSITOR=1 OMARKIE_STRICT_BUDGETS=1 node tests/fold-view-desktop.mjs` on a real compositor (`OMARKIE_TEST_DISPLAY` on Linux). The harness otherwise logs cadence without asserting it. Save per-moment recordings and keyboard/reduced-motion proof; no substitute from headless CI.
- **Blind quality:** get the Claude ratings and Doc spot-check below. No observed product failure in the completed headless checks; these are release evidence gaps.

## Doc trial · results blank

- [ ] Open copies of the three synthetic notes below. No real patient notes.
- [ ] Randomize each Estudio/hand-made pair as A/B; keep provenance hidden. Ask Claude to rate both, then spot-check all three yourself before revealing A/B.
- [ ] Score each sheet 1–5 for **scan speed** (find the decision fast), **discrimination** (tell look-alikes apart), **traps** (limits, negations, exceptions), **density** (no filler; easy to scan). Record scores and any missing or invented fact. Estudio target: ≥4/5 vs the hand-made sheet.
- [ ] On desktop, scrub, mark a line, try Memory fold offline, undo, then reopen. Note any jump, missing mark, misleading AI label or source change.

| Fixture | Claude A/B scores | Doc A/B scores | Missing/wrong facts or UI issues |
| --- | --- | --- | --- |
| 01 · Ward guide (EN) | | | |
| 03 · Hipertermia maligna (ES) | | | |
| 08 · Nephritic vs nephrotic (EN) | | | |

Desktop build / OS / display:  
A/B reveal key:  
Trial decision:
