# OM-120 · Fold eval

**Release bar not cleared.** Motion passes the strict desktop battery on Xvfb. Blind Claude rating fails: Estudio 2.4/5 vs hand-made 4.1/5. Real-display cadence and the reviewer trial are open.

- Baseline: OM-119 `0e83d50`; later observations are labelled desktop (Linux/Electron, isolated Xvfb). No live generation model; Claude judge only (§5.3); no human trial.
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
| Density: one screen per chunk at 1440 px; prose ≤2 lines | **Pass · desktop, 01–08** | `fold-density-desktop.mjs`, 1440×900 at 100%. All 16 EN/ES layouts fit every rendered chunk within 788 usable px; longest prose preview: two lines. Full text and evidence open inline with Enter. No missing facts, split numbers, broken Wide card spans or horizontal overflow. |
| Rival First Aid: blind Claude score ≥4/5 vs hand-made sheet; human reviewer spot-checks 3 | **Fail · blind Claude, 01–08 · reviewer open** | Blind rating below: Estudio overall 2.4/5 (range 2–3), hand-made 4.1/5; hand-made preferred 8/8. Per-fixture detail: post-reveal note. Reviewer spot-check: trial below. |

### S1 · Before → after

Before: handoff baseline `6b5da1c54b`. The largest chunk initially counted source-matched row heights; after, it measures the whole rendered chunk with its heading and any footer. The source-request cap and required-fact checks did not change. Table cells are recorded separately by the runner, not gated as prose.

| Fixture | Layout | Largest chunk / usable px | Sheet px | Chunks | Max prose lines |
| --- | --- | ---: | ---: | ---: | ---: |
| 01-adhf-ward-guide | Column | 1471/796 → 737/788 | 2464 → 1519 | 2 → 3 | 3 → 1 |
| 01-adhf-ward-guide | Wide | 813/796 → 664/788 | 1302 → 1186 | 2 → 2 | 2 → 2 |
| 04-beta-blockers | Column | 797/796 → 684/788 | 1781 → 1145 | 3 → 2 | 3 → 2 |
| 04-beta-blockers | Wide | 553/796 → 723/788 | 1061 → 932 | 3 → 2 | 3 → 2 |
| 06-acid-base | Column | 704/796 → 704/788 | 1738 → 1130 | 3 → 2 | 4 → 2 |
| 06-acid-base | Wide | 520/796 → 551/788 | 1020 → 874 | 3 → 2 | 4 → 2 |
| 08-nephritic-vs-nephrotic | Column | 1316/796 → 652/788 | 2349 → 1519 | 1 → 3 | 4 → 2 |
| 08-nephritic-vs-nephrotic | Wide | 748/796 → 672/788 | 1311 → 1233 | 1 → 2 | 3 → 2 |
| 02-nota-evolucion-clinica | Column | 701/796 → 674/788 | 1914 → 1226 | 3 → 2 | 3 → 2 |
| 02-nota-evolucion-clinica | Wide | 389/796 → 653/788 | 1105 → 991 | 3 → 2 | 3 → 2 |
| 03-hipertermia-maligna | Column | 1369/796 → 739/788 | 2680 → 1583 | 3 → 3 | 3 → 2 |
| 03-hipertermia-maligna | Wide | 767/796 → 711/788 | 1401 → 1198 | 3 → 2 | 3 → 2 |
| 05-algoritmo-pcr-rcp | Column | 1712/796 → 740/788 | 2482 → 1538 | 1 → 3 | 4 → 2 |
| 05-algoritmo-pcr-rcp | Wide | 939/796 → 543/788 | 1354 → 1302 | 1 → 3 | 3 → 2 |
| 07-metformina-erc | Column | 1243/796 → 661/788 | 2057 → 1190 | 2 → 2 | 3 → 2 |
| 07-metformina-erc | Wide | 606/796 → 619/788 | 1233 → 974 | 2 → 2 | 3 → 2 |

### Blind Claude rating · 01–08

- Input: each recorded reply through the production check and merge (as G), exported with `estudioMarkdown`; hand-made = `expected-estudio.md`.
- Blinding: AI label, title, evidence footnotes and `==` marks stripped; pairs shuffled A/B. Some format tells remain; named in the post-reveal note.
- Judge: two Claude Opus 5.5 agents, 4 fixtures each, source note + A + B only. Facts outside the source count as invented.
- Scores: scan / discrimination / traps / density / overall, 1–5. Scope: the exported sheet, not the in-app Estudio view.
- Result: overall Estudio 2.4/5, hand-made 4.1/5; hand-made preferred 8/8; target ≥4: **fail**.
- Per-fixture scores, gaps and format tells: post-reveal note at the end. Reviewer: read it only after your A/B reveal.

## §9.6 · Cross-cutting checks

| Rule | Status | Observed evidence / remaining proof |
| --- | --- | --- |
| Feels physical: 60 fps scrub, commit ≤50 ms, no layout jump | **Pass · strict, Xvfb** | `fold-rules-desktop.mjs` strict, 10k words, 12 switches, five consecutive runs: CPU task 29-46 ms, app commit 22.8-40.4 ms, key to frame 25.6-48.4 ms, anchor 0.50 px max. One earlier run of eight on a loaded host read 64 ms CPU. Topic keeps the same lines and scroll offset. Pinned main `c0fc1562`: 91 ms CPU, 576.50 px shift. `fold-view-desktop.mjs` scrub: 0.1 ms input p95, 14 ms longest task, Xvfb frame p95 16.7 ms. Physical compositor cadence unmeasured. |
| Never lies: author vs model obvious; ⚡ never hides ★; AI labelled | **Pass · EN 01 and ES 03** | `fold-rules-desktop.mjs`: 100% author ink through Topic; no fold-added text styled as author. At Estudio, AI label visible at top and end; 136 verbatim quotes within the named source blocks; no ★ lost after lapses. No model-written ladder to measure. |
| Never loses: every mark visible somewhere at every stop; count + jump | **Pass · EN 01 and ES 03** | `fold-rules-desktop.mjs`: 6/6 marks accounted for at each stop, including Estudio. Topic jump restores every counted mark to the page. Estudio dot counts 5/6 and 4/6, zero missing dots; jump focuses a visible missing mark. |
| Offline first: moments 1–3 fully usable without model | **Partial · desktop, typed** | `fold-rules-desktop.mjs`, ES 03: 0 renderer, proxy or off-host main-process network connects; local pin and ⚡ ranking pass; 8/8 exact typed answers pass and 8/8 wrong answers miss. Physical microphone and local speech engine unmeasured. |
| Reversible: all actions undoable; source Markdown unchanged | **Pass · desktop, tested actions** | `fold-rules-desktop.mjs`, EN 01: stops, pin, Adjust, sheet/tray/page sends, recall and Estudio card acceptance each return to prior state. Both notes byte-identical after run, close and reopen. |
| Proof: each moment recorded in light/dark, ES/EN; keyboard-only and reduced motion | **Partial · desktop** | `fold-proof-core-desktop.mjs` and `fold-proof-core2-desktop.mjs`: 12/12 variants each. `fold-proof-study2-desktop.mjs`: 8/8. Remaining moments below; Xvfb does not measure physical display or pointer hardware. |

### Moment-by-moment

Desktop rerun: build the app, then `node tests/<file>`. Recorded desktop passes cover the named inputs, themes and variants, not an unmeasured hardware or model path.

| Moment | Status | Headless result | Desktop target / gap |
| --- | --- | --- | --- |
| 1 · La Condensación | **Pass · desktop gesture proof** | M pass: author token identity across fixture 12; large-token fallback and scrub segment mapping. | [Recorded proof](../tests/fold-proof-core-desktop.mjs): 4/4 variants. Trusted pointer drag interpolates word positions and opacity; Ctrl-wheel and pinch reach the expected paragraph and page stops. Physical trackpad unmeasured. |
| 2 · Tu pliegue | **Pass · desktop pin proof** | M pass: highlight pins keep author words through Takeaway. | [Recorded proof](../tests/fold-proof-core-desktop.mjs): 4/4 variants; paragraph and exact sentence highlights survive with ★, including punctuation, then Undo restores the unpinned text. Offline ⚡ ranking measured separately above. |
| 3 · Pliegue de memoria | **Partial · desktop, typed** | M pass: Topic → Takeaway → Key, token grading and accepted draft due immediately. | [Recorded proof](../tests/fold-proof-core-desktop.mjs): 4/4 variants; typing, covered answers, partial and missed grading, stable row geometry, accepts a card and returns focus. Local voice and FSRS → ⚡ loop unmeasured in this proof. |
| Rayos X | **Pass · desktop proof** | No headless lens measurement. | [Recorded proof](../tests/fold-proof-core2-desktop.mjs): 4/4 EN/ES light/dark and reduced-motion variants; keyboard and trusted pen input, author text and highlight, no layout movement. |
| Corte | **Pass · desktop proof** | M pass: changing stop keeps Full-side words and marks dropped words. | [Recorded proof](../tests/fold-proof-core2-desktop.mjs): 4/4 variants; keyboard and real pointer divider, correct tint, stable layout, Escape keeps the prior stop and focus. |
| Glass se pliega | **Pass · desktop proof** | M pass: decks, out-of-fold marks, stickies, ink and orphan projection. | [Recorded proof](../tests/fold-proof-core2-desktop.mjs): 4/4 variants; ink and sticky reveal, clip deck, truthful counts, Topic jump via keys and click, Undo and unchanged note bytes. |
| Pregunta al pliegue | **Pass · desktop proof** | N pass: exact kept/dropped quotes; local answer work <50 ms at each tested stop on a 100 KB note, excluding renderer time. | [fold-ask-desktop.mjs](../tests/fold-ask-desktop.mjs): `?` and pen open the local answer within its 250 ms CI ceiling; exact quotes, AI label and cancel pass. EN/ES light/dark captures. |
| Nueva edición | **Pass · desktop proof** | N pass: ES/EN changed numbers, new never-dos, dropped recommendations and sections. | [fold-edition-desktop.mjs](../tests/fold-edition-desktop.mjs): keyboard picker, old/new numbers, dropped lines, source reveal and worker budget pass. EN/ES light/dark captures. |
| Clase plegada | **Partial desktop** | M pass: Topic timestamps match transcript lines; timestamp magnets survive the journal. | [Recorded keyboard proof](../tests/fold-proof-study2-desktop.mjs): 46/46 checks, EN/ES light/dark with reduced motion variants; Estudio, editor and return all land at 7.2 s. [Recording and player](../tests/fold-lecture-desktop.mjs): landings within 500 ms; 1440 px images pass; 720 px images differ in baseline crop height. Audible output on a physical device remains unmeasured. |
| Arrastra el significado | **Partial · desktop** | N pass: four payload types, source link and exact evidence in the journaled scrap. | [Recorded proof](../tests/fold-proof-study2-desktop.mjs): 62/62 checks across four variants. Line grip and Estudio cell drops make an active card; its link returns to the cited line. `D` sends the Estudio fact to a sheet or loose tray; Undo returns focus to the cell. [Desktop drag](../tests/fold-drag-desktop.mjs): linked paste and return pass. Direct drop into another note unmeasured. |
| Cómo creció | **Pass · desktop proof** | N pass: journal replay restores what stood at a moment; lapsed card becomes weak. | [fold-growth-desktop.mjs](../tests/fold-growth-desktop.mjs): EN/ES light/dark; scrub, replay, weak cards, Corte handoff and unchanged source. Longest renderer task 24.8 ms CPU. |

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
- **Blind quality:** Claude rating failed (2.4/5, see §5.3). Fix the gaps in the post-reveal note, then re-rate. Reviewer spot-check below stays open.

## Reviewer trial · open, after Omarkie 0.3.1 installs

- [ ] Open copies of the three synthetic notes below. No real patient notes.
- [x] Claude rating: done blind, all 8 golden sheets. Its A/B key is spent. Its per-sheet scores sit in the post-reveal note; read that only after your reveal.
- [ ] Re-randomize each Estudio/hand-made pair as A/B; keep provenance hidden. Spot-check all three yourself before revealing A/B.
- [ ] Score each sheet 1–5 for **scan speed** (find the decision fast), **discrimination** (tell look-alikes apart), **traps** (limits, negations, exceptions), **density** (no filler; easy to scan). Record scores and any missing or invented fact. Estudio target: ≥4/5 vs the hand-made sheet.
- [ ] On desktop, scrub, mark a line, try Memory fold offline, undo, then reopen. Note any jump, missing mark, misleading AI label or source change.

| Fixture | Reviewer A/B scores | Missing/wrong facts or UI issues |
| --- | --- | --- |
| 01 · Ward guide (EN) | | |
| 03 · Hipertermia maligna (ES) | | |
| 08 · Nephritic vs nephrotic (EN) | | |

Desktop build / OS / display:  
A/B reveal key:  
Trial decision:

## Post-reveal note · Claude rating detail

Reviewer: stop here until your A/B reveal is recorded above. This note names each sheet and its format tells.

- Format tells left after blinding: Mermaid flow, Flow evidence list.

| Fixture | Estudio · Claude A/B scores | Hand-made · Claude A/B scores | Preferred | Main Estudio gaps |
| --- | --- | --- | --- | --- |
| 01 · ADHF ward guide | 3/4/4/2/**3** | 4/4/5/4/**4** | hand-made | furosemide repeated; why K⁺/renal recheck; NT-proBNP meaning |
| 02 · Nota de evolución | 3/2/3/2/**2** | 4/3/4/4/**4** | hand-made | presentation, imaging, home drug doses, monitoring plan |
| 03 · Hipertermia maligna | 3/4/4/2/**3** | 5/5/5/5/**4** | hand-made | hyperkalaemia treatment, late signs; flow stops at cooling |
| 04 · Beta blockers | 3/3/4/3/**2** | 4/5/5/4/**4** | hand-made | clinical uses, overdose presentation, glucagon mechanism |
| 05 · Algoritmo PCR/RCP | 3/2/4/2/**2** | 5/5/5/5/**4** | hand-made | shockable vs non-shockable table; lidocaine; each fact 2–3× |
| 06 · Acid-base | 3/2/3/2/**2** | 5/4/5/5/**5** | hand-made | HAGMA/NAGMA causes, AG formulas, "per 10 mmHg" unit |
| 07 · Metformina y ERC | 4/3/4/2/**3** | 5/5/5/5/**4** | hand-made | eGFR bands repeated; contrast timing; scenario table |
| 08 · Nephritic vs nephrotic | 3/3/4/2/**2** | 5/5/5/5/**4** | hand-made | nephrotic prototypes; vs table rows; facts repeated |
| **Mean** | 3.1/2.9/3.8/2.1/**2.4** | 4.6/4.5/4.9/4.6/**4.1** | hand-made 8/8 | target ≥4 overall: **fail** |

- Invented facts: Estudio 0 in 8 sheets. Hand-made 8/8 sheets had ≥1 overstated or inferred fact (e.g. 02 drops "probablemente"; 04 adds "absolute", "first-line").
- Weakest: density 2.1. Same fact shown as Flow, Flow evidence, Numbers and Treatment line.
- Next: one home per fact in the export; one vs table across look-alikes; cover uses, causes and complications the source lists.
