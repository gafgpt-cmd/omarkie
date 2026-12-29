# OM-120 · Fold eval

**Blind Claude bar cleared, 01–08; release still waits on two checks by a person.** Estudio 4.06/5 in both reading orders, every sheet ≥4, no invented fact; hand-made 3.69/5. **Not cleared on new notes:** 3.58 and 3.83/5 on six notes nobody tuned the prompt or the code on (66–71); the version before scores 2.92 with both readers beside it. Six readings of new notes in a row (36–71) end between 3.58 and 4.0, each after the faults of the one before were fixed: the score has stopped rising. Motion passes the strict desktop battery on Xvfb. Real-display cadence and the reviewer trial are open.

- Baseline: OM-119 `0e83d50`; later observations are labelled desktop (Linux/Electron, isolated Xvfb). No live generation model; Claude judge only (§5.3); no human trial.
- Criteria: [OM-120 plan](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/plan.md#fold), [§5.3 Quality bar](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/fold-design.md#53-quality-bar), [§9.6 Magic quality bar](https://github.com/gafgpt-cmd/planning/blob/main/plans/omarkie/fold-design.md#96-magic-quality-bar-every-moment).
- **Pass / Fail** = observed on the stated scope. **Unmeasured** = no result for the full criterion. Desktop test names are rerun targets, not passing evidence.

## §5.3 · Estudio quality

[Corpus](../tests/fixtures/fold/manifest.json): 14 synthetic notes (7 ES, 7 EN). G runs **8 recorded Estudio replies (01–08)** through the production checker and merge. F checks all 14 fixture packages and reference sheets, not generated output. Fixture 12, the 10,000-word chapter, has recorded replies for its eleven requests and is measured on its own below. Fixtures 09, 10, 11, 13 and 14 have no recorded Estudio reply, so G does not cover them; their sheets were rated blind once, with 21 more notes that are not in the corpus (below).

| Gate | Status | Observed evidence |
| --- | --- | --- |
| Evidence coverage: 100% of lines | **Pass · 01–08** | G: every checked Estudio line had ≥1 evidence span; every span matched the source at its offsets. |
| Invented numbers: 0 | **Pass · 01–08** | G: 0 checker gaps across the 8 sheets. Injected wrong numbers became visible gaps, not accepted values. This is checker evidence, not an independent number audit. |
| Must-keep facts: 100% | **Pass · golden assertions, 01–08** | G: every listed number, negation and condition matched the oracle. Numbers match source phrasing or a parsed value/range with compatible units; this does not grade paraphrase meaning. |
| Negation / condition polarity: 100% | **Pass · golden + checker, 01–08** | G: all listed negation and condition spans were quoted by a line with a matching payload class or token; EN/ES checker cases rejected dropped or invented polarity. Not a blind clause-by-clause audit. |
| ★ recall: ≥0.8 per fixture | **Pass · lexical proxy, 01–08** | G: 8/8 sheets reached ≥0.8 using ≥50% fact-word overlap with starred items (table match is table-level; the starred rows of Números now count as one table too). Exact recall scores were not emitted. |
| Structure: ≥1 comparison table for ≥2 entities; Números for ≥3 numbers | **Pass · fixture flags, 01–08** | G: 7/7 flagged comparison sheets had a `vs` table; 8/8 flagged numbers sheets had ≥3 rows with a number. A number row of a `vs` table counts too since each number has one home; before, only Números rows counted. |
| Density: one screen per chunk at 1440 px; prose ≤2 lines | **Pass · desktop, 01–08** | `fold-density-desktop.mjs`, 1440×900 at 100%. All 16 EN/ES layouts fit every rendered chunk within 695 usable px; longest prose preview: two lines. Full text and evidence open inline with Enter. No missing facts, no number split from its unit, no table wider than its card, no broken Wide card spans, no horizontal overflow. |
| Rival First Aid: blind Claude score ≥4/5 vs hand-made sheet; human reviewer spot-checks 3 | **Pass · blind Claude, 01–08 · reviewer open** | Blind rating below: Estudio overall 4.06/5 (range 4–4.5) in both reading orders, hand-made 3.69/5. Per-fixture detail: post-reveal note. New notes score lower: 27–31 at 3.7 and 3.8/5, 32–35 at 3.1 and 3.4, 36–41 at 3.83 twice, 42–47 at 3.92 and 4.0, 48–53 at 3.58 twice, 54–59 at 3.75 and 3.83, 60–65 at 3.67 twice, 66–71 at 3.58 and 3.83. Reviewer spot-check: trial below. |

### S1 · Before → after

Before: handoff baseline `6b5da1c54b`. The largest chunk initially counted source-matched row heights; after, it measures the whole rendered chunk with its heading and any footer. The required-fact checks did not change. Table cells are recorded separately by the runner, not gated as prose. After: the replies rated below; a short note is one request, and the sheet still splits into screens by height.

| Fixture | Layout | Largest chunk / usable px | Sheet px | Chunks | Max prose lines |
| --- | --- | ---: | ---: | ---: | ---: |
| 01-adhf-ward-guide | Column | 1471/796 → 623/695 | 2464 → 1342 | 2 → 3 | 3 → 2 |
| 01-adhf-ward-guide | Wide | 813/796 → 487/695 | 1302 → 961 | 2 → 2 | 2 → 2 |
| 04-beta-blockers | Column | 797/796 → 660/695 | 1781 → 1233 | 3 → 2 | 3 → 2 |
| 04-beta-blockers | Wide | 553/796 → 521/695 | 1061 → 905 | 3 → 2 | 3 → 2 |
| 06-acid-base | Column | 704/796 → 647/695 | 1738 → 1469 | 3 → 3 | 4 → 2 |
| 06-acid-base | Wide | 520/796 → 553/695 | 1020 → 1122 | 3 → 3 | 4 → 2 |
| 08-nephritic-vs-nephrotic | Column | 1316/796 → 548/695 | 2349 → 1271 | 1 → 3 | 4 → 2 |
| 08-nephritic-vs-nephrotic | Wide | 748/796 → 641/695 | 1311 → 929 | 1 → 2 | 3 → 2 |
| 02-nota-evolucion-clinica | Column | 701/796 → 627/695 | 1914 → 1741 | 3 → 3 | 3 → 2 |
| 02-nota-evolucion-clinica | Wide | 389/796 → 565/695 | 1105 → 1247 | 3 → 3 | 3 → 2 |
| 03-hipertermia-maligna | Column | 1369/796 → 659/695 | 2680 → 1607 | 3 → 3 | 3 → 2 |
| 03-hipertermia-maligna | Wide | 767/796 → 649/695 | 1401 → 1248 | 3 → 2 | 3 → 2 |
| 05-algoritmo-pcr-rcp | Column | 1712/796 → 654/695 | 2482 → 1417 | 1 → 3 | 4 → 2 |
| 05-algoritmo-pcr-rcp | Wide | 939/796 → 606/695 | 1354 → 1039 | 1 → 2 | 3 → 2 |
| 07-metformina-erc | Column | 1243/796 → 610/695 | 2057 → 971 | 2 → 2 | 3 → 2 |
| 07-metformina-erc | Wide | 606/796 → 443/695 | 1233 → 700 | 2 → 2 | 3 → 2 |

### Blind Claude rating · 01–08

- Input: each recorded reply through the production check and merge (as G), exported with `estudioMarkdown`; hand-made = `expected-estudio.md`.
- Recorded replies: written by a fresh Claude Sonnet agent that saw only the production prompt and the note, then the app's one retry. No reply was edited by hand.
- Blinding: AI label, title, evidence footnotes and `==` marks stripped; pairs shuffled A/B, fresh key per round. Some format tells remain; named in the post-reveal note.
- Judge: two Claude Opus agents, 4 fixtures each, source note + A + B only. Facts outside the source count as unsupported, and the readers quote every one.
- Scores: scan / discrimination / traps / density / overall, 1–5, whole or half points (the baseline used whole points and another instruction, so compare across that line with care). Scope: the exported sheet, not the in-app Estudio view, which shows Never above the flows.
- Rounds 3 and 4 were read again by two new agents with A and B swapped.

| Round | Sheets | Estudio | Hand-made | Swapped: Estudio / hand-made |
| --- | --- | ---: | ---: | --- |
| Baseline | 01–08 | 2.4 | 4.1 | not read |
| 1 | 01–08 | 3.94 | 3.7 | not read |
| 2 | 01–08 | 3.875 | 3.625 | not read |
| 3 | 01–08 | 3.875 | 3.75 | 3.875 / 3.875 |
| 4 | 01–08 | **4.06** | 3.69 | **4.06** / 3.69 |

What changed the score:

- **A short note goes to the model whole.** 02 and 06 were cut into three requests, and no request could see what another had written. Estudio now takes a note of ≤24 units or ≤1,000 words in one.
- **Tables merge on the same words only.** Two near-alike titles ("Nephritic prototypes", "Nephrotic prototypes") used to merge, which put rows under the wrong heading.
- **Nothing is left out silently.** An item left out is counted under its part of the note in "Left out of this sheet", with its quotes.
- **One home per fact.** The prompt gives each fact one place and look-alikes one table, and asks for presentation, causes, uses and complications when the note has them.
- **Export:** each fact shows once; the evidence list under a flow is gone.

Limits of this result:

- The prompt was tuned while reading these eight notes, so they are not a fresh test. Fresh tests: next section.
- 02, 04 and 07 were written again once in the last round: their first sheets missed a golden check, and two general lines of the prompt changed because of it. 01, 03, 05, 06 and 08 were written just before those two lines were added.
- One reply per note was rated. How much a second reply would vary is unmeasured.
- Per-fixture scores, gaps and format tells: post-reveal note at the end. Reviewer: read it only after your A/B reveal.

### Blind Claude rating · 09–14 and new notes

Same method and rubric as 01–08, with these differences:

- Every pair was read by both readers. The second got A and B swapped.
- New notes 15–26: 12 synthetic notes (5 ES, 7 EN) with a reference sheet each: 7 short clinical, 1 pharmacology, 2 not medical (a service contract, a safety procedure), 2 long chapters. The writers of 21–26 did not see how Estudio works. "Hand-made" for all of these is a reference sheet written by a Claude agent.
- The prompt was changed after 15–20 were read and again after 21–26, so those are spent. 27–31 were written after the last change to the prompt. The checks were changed after they were read, so they are spent too. 32–35 are spent too. The writers of 27–35 did not see how Estudio works. These notes were read once each, against the sheets of the version before, not against a hand-made sheet.
- The last change aims at claims the note does not make (listed under 21–26). The new sheets of 21–26 no longer make the six the readers quoted. That was checked by the author of the change, not blind, and those sheets were not scored again.
- New notes 36–47: 12 synthetic notes (6 ES, 6 EN) in two readings, eight clinical of which two are long chapters (41, 47), four not medical (pool rules, bread dough, library loans, a home battery). Each reading followed a change to prompt and checks, so both are spent too.
- New notes 48–53: 6 synthetic notes (3 ES, 3 EN): four clinical, of which 53 is a long chapter, and two not medical (community garden rules, a darkroom). The checks and prompt were changed after them, so they are spent too.
- New notes 54–59: 6 synthetic notes (2 ES, 4 EN): four clinical, of which 59 is a chapter of 4,501 words, and two not medical (shared flat rules, two beehives). Spent too.
- New notes 60–65: 6 synthetic notes (3 ES, 3 EN): four clinical, of which 65 is a chapter of 4,429 words, and two not medical (a pottery workshop, a village hall). Spent too: the prompt and the checks were changed after them.
- New notes 66–71: 6 synthetic notes (3 ES, 3 EN): four clinical, of which 71 is a chapter of 5,152 words, and two not medical (a mountain refuge, a club dinghy fleet). **They were written after the last change to the prompt and are the result that counts.** Repairs to the checks came after them, listed below.
- Who did what in 36–71: Gemini models wrote the notes and every sheet, one and the same model for both versions; reader 1 was a fresh Claude Opus agent, reader 2 a Gemini model with A and B swapped. A reader saw only the source note and the two sheets. For 66–71 the Gemini model of reader 2 also read each new sheet alone against its note, in a separate request, and reviewed the code.
- New notes 27–31: 5 synthetic notes (2 ES, 3 EN) of 660 to 810 words: 4 clinical, 1 not medical (festival entry rules).
- New notes 32–35: 4 synthetic notes (2 ES, 2 EN) of 700 to 800 words: 2 clinical with a treatment flow, 1 lecture, 1 not medical (travel and expenses rules).
- The new notes are not fixtures. They have been read, so another round needs others.
- In the first replies for 21–26, 14 of 22 writers built their JSON with a script although told not to, and some checked their own quotes. No reply was edited and no other input was opened. 17 of the 22 needed the one retry; after it all passed.
- **The old sheets of eight Spanish notes were written in English (43, 45, 47, 49, 51, 53, 55, 57).** That was a fault of the test setup, not of the version before: the app picks the language of a sheet the same way in both. Those old scores do not count, nor do the means of the version before that hold them. On the ten English notes of 42–59 the comparison holds: 3.75 / 3.7 now against 3.15 / 2.8 before. The scores of the new sheets are what the target is read on; whether a weaker sheet beside them raised those eight is not known.

| Notes | Prompt tuned on them | Estudio, reader 1 / 2 | Hand-made, reader 1 / 2 | Sheets ≥4 with both |
| --- | --- | ---: | ---: | ---: |
| 09–14, before this change | no | 2.5 / 2.5 | 3.92 / 3.75 | 0 of 6 |
| 09–14, after | yes | 3.92 / 4.08 | 3.75 / 3.58 | 5 of 6 |
| 15–20, one step earlier | no | 3.33 / 2.5 | 4.0 / 3.92 | 0 of 6 |
| 21–26, one step earlier | no | 3.0 / 3.08 | 4.33 / 4.25 | 0 of 6 |

#### 66–71 · the result that counts

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 66 · Acute atrial fibrillation | 4 / 4.5 | 3.5 / 3 | drugs with dose and limit in one table; the old sheet scatters them over small sections |
| 67 · Meningitis bacteriana aguda | **3 / 2.5** | 3.5 / 3.5 | the flow lacks its main step, "PL directa", and sends the reader to the note |
| 68 · Acute red eye | 4 / 4.5 | 3 / 3 | look-alikes and bans in two tables; the old sheet blanks a drug strength |
| 69 · Normas del refugio de montaña | 4 / 4.5 | 2.5 / 2.5 | short and whole; the old sheet is twice as long as the note and blanks two timetables |
| 70 · Club dinghy fleet | **3.5 / 3.5** | 3 / 3 | two rows are told twice; the old sheet blanks the depth for the rudder |
| 71 · Ventilación mecánica, long chapter | **3 / 3.5** | 2 / 2.5 | broader than the old sheet; lung-protective volumes are left out and five bans do not name what they ban |
| **Mean** | **3.58 / 3.83** | 2.92 / 2.92 | words on the six sheets: 8,533 now, 8,947 before |

- **Target: not met.** Three of six sheets reach 4 with both readers. Both versions were asked in the language of the note.
- Invented facts: 0. **Wrong terms: 1**, in 66: "AV block" for "blocking the AV node". Lines with a blank: 0 now, 9 before.
- **The new sheet of 67 is below the old one with both readers.**
- The separate reading of each new sheet against its note: 0 invented facts, the same wrong term, 3.25 on average (3.5, 3, 3.5, 3.5, 3, 3).
- Wordings wider or tighter than the note: 66 (3 weeks of anticoagulation stated as a rule for unknown onset), 67 ("adultos" dropped; the reason to keep vancomycin dropped), 69 (a card offers the loan crampons for the north snowfield), 70 ("someone ashore watches" shortened), 71 (settings for obstructive disease without naming it).
- Left out of 71: starting volumes in ARDS, how to run the breathing trial, starting settings of non-invasive ventilation and high flow.

| Cause | Where | Now |
| --- | --- | --- |
| A true step of a flow refused, so the flow had a hole | 67 | fixed |
| A true row refused | 69, 71 | fixed |
| One row told twice in other words | 70, 71 | fixed: told once |
| Bans of one subject filed under another subject's table | 71 | fixed: one table for each subject |
| A limit worded with a negation ("no dar más de N") read as its opposite, or refused when right | code review | fixed |
| Crowded bullets; one fact in table, never and card; topics of a long note left out | 66–71 | open: the model's choice, not the check's |

The scores were read before these repairs. Nobody has rated the sheets built again.

#### 60–65 · one step earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 60 · Community-acquired pneumonia | 4 / 4 | 3.5 / 2.5 | severity bands and antibiotics side by side; the old flow chains three causes that are alternatives |
| 61 · Crisis tiroidea | 4 / **3.5** | 3.5 / 3.5 | doses, traps and order in one table; the steroids stand in it twice |
| 62 · Spinal anaesthesia for caesarean | **3 / 3** | 3.5 / 3 | the emergency table is printed twice and the exception column is empty |
| 63 · Normas del taller de cerámica | **3 / 3** | 4 / 4 | "Poro" and "Poros", "Ampolla" and "Ampollas" as four rows; rules packed in long bullets |
| 64 · Village hall | 4 / 4.5 | 3 / 2.5 | the old sheet blanks three times and tells most facts twice |
| 65 · Tromboembolia y anticoagulación, long chapter | 4 / 4 | 2.5 / 2.5 | the waiting times by drug, kidney and block are there; the old sheet leaves out whole topics |
| **Mean** | **3.67 / 3.67** | 3.33 / 3.0 | words on the six sheets: 8,115 now, 9,293 before |

- **Target: not met.** Three of six sheets reach 4 with both readers. Both versions were asked in the language of the note.
- Invented facts: 0. Wrong terms: 0. Blanks: 0 now, 4 before.
- **The new sheet of 63 is below the old one with both readers**, and that of 62 with reader 1.
- Wordings wider or tighter than the note: 60 (who may go home; the ECG check ahead of the first dose of any antibiotic; an exception for mask ventilation made from an aside), 62 (asthma without "NSAID-sensitive" in one card; phenylephrine without "prophylactic"), 64 (overruns tied to the damage deposit), 65 (three drugs without when to give them).
- Left out of 65: rescue with oral vitamin K, fondaparinux in detail, when bridging starts.

| Cause | Where | Now |
| --- | --- | --- |
| A passed table sent back under a new title on the retry | 62 | fixed: told once |
| A passed row sent back in the plural, or under the drug's name | 61, 63 | fixed: told once |
| A column with a dash in every row | 62 | fixed: not shown |
| Rules packed in long bullets; one fact in table, never and card | 60, 62, 63, 65 | open: the model's choice, not the check's |

Built again from the same replies, 61, 62 and 63 lose the doubled rows, the doubled table and the empty column, and no other sheet changes. Nobody has rated the sheets built again.

#### 54–59 · two steps earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 54 · Acute severe asthma | 4 / 4.5 | 3 / 2.5 | grades, doses and who goes to intensive care each in one place |
| 55 · Toxicidad por anestésicos locales | 4 / 4.5 | 2.5 / 2.5 | the lipid doses by weight side by side; one way of the flow has a blank for its condition |
| 56 · Hyponatraemia | 4 / 4 | 3 / 3 | the limits per 24 h stand beside who they apply to; one infusion time is blank |
| 57 · Shared flat rules | 4 / 4 | 2 / 2 | the old sheet blanks fees and dates |
| 58 · Two beehives | **3.5 / 3.5** | 3.5 / 2.5 | the mite count that makes August urgent is blank, twice |
| 59 · Perioperative diabetes, long chapter | **3 / 2.5** | 2.5 / 2 | ketoacidosis treatment, when to start the variable-rate drip and how to step down are left out; two pairs of rows say one thing |
| **Mean** | **3.75 / 3.83** | 2.75 / 2.42, English notes alone 3.0 / 2.5 | words on the six sheets: 7,504 now, 8,572 before |

- **Target: not met.** Four of six sheets reach 4 with both readers.
- Invented facts: 0. Wrong terms: 0. No sheet is below the old one with either reader.
- Wordings wider or tighter than the note, as the readers listed them: 54 (when to give nebulisers back to back; a pH range without "down to"), 56 (an osmolality tied to chronic cases; one card without the acute exception), 57 ("suelen ser" lost), 58 (two cards join a count or a target to a treatment the note gives elsewhere), 59 ("never plain 5% glucose"; advice to delay surgery filed as a ban).
- The replies had most of what is missing. Built again from the same replies, 54–59 show no blank where there were seven; nobody has rated the sheets built again.

| Cause | Where | Now |
| --- | --- | --- |
| "—?" in place of a right limit: the note sets the number in bold, "más de **48 horas**" | 55, 57, 58 | fixed |
| "—?" in place of a right dose: "10 mL/kg over 1 h", "0.5-1 units/h" | 56, 59 | fixed |
| The condition of a way blanked after a retry quoted less of its sentence | 55 | fixed |
| Whole topics off the sheet of a long note | 59 | the room grows with the note: 0.6 of its words, from 2,100 to 2,800 |
| Leave to do something, and a target, under "Never" | 59 | fixed: they move to the key points |
| One fact in two rows, one exception told twice | 59 | fixed |

#### 48–53 · three steps earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 48 · Acute upper GI bleed | 4 / 4 | 3.5 / 3.5 | variceal and ulcer bleeding side by side; the old sheet spreads the drugs over three sections |
| 49 · Anafilaxia | **3.5 / 3** | 2.5 / 2.5 | methylene blue is left out and one dose has two rows; the old sheet blanks the fluid bolus |
| 50 · Post-dural puncture headache | **3.5 / 3** | 3.5 / 3.5 | the caffeine doses are gone, and with them the limit in breastfeeding |
| 51 · Community garden rules | 4 / 4.5 | 1.5 / 1.5 | the old sheet blanks both fees and drops the watering days |
| 52 · Darkroom | **3.5 / 3.5** | 2.5 / 2.5 | four of the faults that look alike are left out; the old sheet drops the table of baths and dilutions |
| 53 · Hemorragia obstétrica, long chapter | **3 / 3.5** | 2.5 / 2 | the oxytocin row is missing, the 3 h limit of tranexamic acid and the 2-4 g of fibrinogen are blank |
| **Mean** | **3.6 / 3.6** | 2.7 / 2.6, English notes alone 3.2 / 3.2 | words on the six sheets: 7,407 now, 9,039 before |

- **Target: not met.** Two of six sheets reach 4 with both readers. 50 is lower than the old sheet with one reader.
- Invented facts: 0. Wrong terms: 0. No dose or limit is wrong; some are missing.
- Claims the note does not make, each checked against the note:

| Note | The new sheet | The note |
| --- | --- | --- |
| 48 | "Stable OGD timing: within 24 h" | said of bleeds that are not variceal, with no "stable" |
| 51 | card: the committee decides the reduced fee | the fee is asked of the committee; who decides is not said |
| 53 | bleeding with instability listed under major or massive haemorrhage | instability at any volume makes it a haemorrhage, not a major one |
| 53 | under "Fondo uterino": "Antes incluso de atonía franca" | said of when the bleeding starts, not of the uterus |

- The replies had almost every missing fact, and the check threw them away. Built again from the same replies the sheets show them; nobody has rated the sheets built again.

| Cause | Where | Now |
| --- | --- | --- |
| A table was cut after seven rows | 49, 52 | fixed: fifteen rows |
| A true row refused: the source has the ban twice, in the table and in a paragraph, and the check asked for "nunca" twice | 53 | fixed |
| A true row refused: "soft data: unsure" was read as a web address | 50 | fixed |
| A true row refused: "except" asked for under a column headed "Exception" | 50 | fixed |
| True cards refused: the question had turned the note's "if" into the case it asks about | 38, 43, 44, 50 | fixed |
| "—?" in place of a right number: "fibrinógeno 2 a 4 g" against "2-4 g"; "por encima de las 3 horas" against "> 3 h" | 53 | fixed |
| A word such as "stable" or "major" moves to the neighbouring case; cells of up to 88 words | 48, 53 | the prompt asks for neither |

#### 42–47 · four steps earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 42 · Status epilepticus | 4 / 3.5 | 3.5 / 3 | timed steps with their doses; one step is missing, and says so |
| 43 · Cetoacidosis | 4 / 4.5 | 2.5 / 2 | the potassium table is whole; the old sheet lacks two of its rows and blanks about nine limits |
| 44 · Shoulder injections | 4 / 4.5 | 3.5 / 2.5 | one table of target, needle and volume; the old sheet files relative contraindications under "Never" |
| 45 · Library loans | 4 / 4 | 2.5 / 2 | the old sheet blanks six limits and loses the rule of one card per person |
| 46 · Home battery | 4 / 4 | 3 / 3 | each fault beside what tells it apart; the old sheet uses medical headings and blanks the 100 % target |
| 47 · Sepsis, long chapter | 3.5 / 3.5 | 2.5 / 2.5 | shorter to scan and no rule reversed; ventilation limits and treatment length are left out |
| **Mean** | **3.9 / 4.0** | 2.9 / 2.5, English notes alone 3.3 / 2.8 | words on the six sheets: 7,350 now, 8,983 before |

- **Target: missed by one reader, by a tenth.** The five short notes reach 4.0 and 4.1; the chapter does not reach 4.
- Better than the old sheet on six of six with both readers. Invented facts: 0. Wrong terms: 0.
- Claims the note does not make, each checked against the note:

| Note | The new sheet | The note |
| --- | --- | --- |
| 42 | "Repeat benzo" | said of lorazepam |
| 42 | true convulsive seizure as a row of the look-alikes table | what the look-alikes are compared with |
| 43 | "Nunca rápido" for potassium | "Nunca bolo de KCl en vía periférica rápida" |
| 44 | card: "Impingement: painful arc 60-120 deg" | the arc belongs to the bursa above the tendon |
| 45 | one card joins two rules for suspension | two rules, each with its own trigger |
| 47 | one card joins the triggers for vasopressin and hydrocortisone | each drug has its own |

- What held the chapter back, and one short note:

| Cause | Where | Now |
| --- | --- | --- |
| The opening line of a later part of a long note went without a trace, and with it ventilation limits, treatment length and the full first dose | 47 | fixed: it stays when it gives a number, a ban or a condition, else it is listed as left out |
| Two parts of a note each open a table on one topic | 47 | fixed |
| "—?" in place of a right number: "<10 000/µl", thousands set apart by a space | 47 | fixed |
| "Left out of this sheet" counts facts the sheet does show | 38, 47 | fixed |
| A right step refused: "AED" where the note writes "AEDs" | 42 | fixed |
| The exception column repeats the condition of the rule; a card gives two rules one trigger | 45, 47 | the prompt asks for neither |

#### 36–41 · five steps earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 36 · Hyperkalaemia on the ward | **3.5 / 3** | 3.5 / 3 | a flow opens with a blank, "K+ —?", and calcium chloride has two rows; before, the three grades of severity are blank |
| 37 · Angioedema | 4 / 4 | 3.5 / 3 | the old sheet loses the antihistamine dose and spreads each decision over four sections |
| 38 · Neuromuscular blockers | 4 / 4.5 | 3 / 2.5 | drugs, phases of the block and reversal each in one table; the old sheet blanks the rapid dose of rocuronium |
| 39 · Pool rules | 4 / 4.5 | 3 / 2.5 | the old sheet drops opening hours and capacity and files house rules under "Never" |
| 40 · Bread dough | 4 / 3.5 | 3.5 / 4 | faults and causes in one table; "ignore if just wet" lost its "just" |
| 41 · Pulmonary embolism, long chapter | 3.5 / 3.5 | 2.5 / 2.5 | shorter to scan; whole topics left out, one temperature blank |
| **Mean** | **3.8 / 3.8** | **3.2 / 2.9** | words on the six sheets: 7,117 now, 9,276 before |

- **Target: not met.** Invented facts: 0. 36 is no better than the old sheet, and 40 is lower with one reader.
- Fixed after it: the blank trigger, the doubled row, a limit in words over a flow, and the room of a long sheet, 2,100 words in place of 1,800.

#### 32–35 · six steps earlier

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 32 · Crisis asmática | **3 / 3.5** | 3.5 / 3.5 | one step is missing, and says so: who is admitted after 1-3 h, and the margin at 60-70 % |
| 33 · Acute severe ulcerative colitis | 4 / 4 | 3 / 3 | the two rescue drugs side by side; before, spread over five sections |
| 34 · Travel and expenses rules | **2.5 / 3** | 3 / 3 | four limits blank: 1.500 €, 20 %, 15 %, 80 %; before, two are blank everywhere (10 days, 1.500 €) and two only in a table |
| 35 · Lipoproteins and calculated LDL | 3 / 3 | 3 / 2.5 | the LDL and TG cut-offs are blank in both; the new sheet keeps the mmol/L formula |
| **Mean** | **3.1 / 3.4** | **3.1 / 3.0** | words on the four sheets: 3,381 now, 4,933 before |

- **Target (≥4 with both readers on new notes): not met.** One of four sheets reaches 4 with both; before, none.
- **Not better everywhere:** 32 and 34 fall a quarter of a point below the old sheet, both readers averaged.
- Invented facts: 0 in both versions, by both readers. No dose limit is lost.
- Order: the new sheet was B in all four pairs for reader 1 and A in all four for reader 2. That balances the order between the readers, not within one.
- Claims the note does not make, as the readers list them, each checked against the note: 10 in the new sheets, 14 in the old ones.

| Note | The new sheet | The note |
| --- | --- | --- |
| 32 | prednisone "tarda unas 4 h" | "Tarda unas 4 h en notarse" |
| 32 | the flow draws "Cualquier dato de crisis vital, en cualquier momento" after "Reevaluar a la hora" | "no esperar a la hora": the step says it right, its arrow does not |
| 32 | aminophylline under "⚠ Nunca" | "no recomendada" |
| 33 | the flow goes steroids → sigmoidoscopy → pre-rescue screen | admission tasks with no order; the screen goes "early", since a test "may come back indeterminate once on steroids" |
| 33 | the flow goes from day 3 to rescue with no condition | one of the three day 3 groups goes to rescue; the table above it says so |
| 33 | full colonoscopy under "⚠ Never" | "is avoided" |
| 33 | "Contraindications / risks … Avoid: renal impairment, uncontrolled hypertension" | "Avoid with" |
| 35 | fenofibrate as the exception to "not combined with gemfibrozil" | "fenofibrate is safer" |
| 35 | "measure LDL directly" tied to LDL < 70 alone | "In those cases", after the do-not-use list too |
| 35 | "TG high" for ≥ 500 | the note gives that band no name |

- Wrong terms: "TG high" (35, both readers). One reader or both also object to the fixed titles "Typical case" over a worked sum, "Pitfalls" over statin timing (35) and "Contraindications" (33).
- The old sheets: the steroid "según el caso" where the note gives it to all but one group (32); medical headings over travel rules (34); "usually stopped" under "Never" and xanthomas widened to every form of the disease (35).

What held them back. The replies had every one of these numbers and the step right; the check refused them:

| Cause | Where | Now |
| --- | --- | --- |
| "—?" in place of a right number: a small word between the limit and its number, "hasta **un** 15 %", "hasta **el** 80 %", "al menos **un** 20 %", against "hasta 15 %", "hasta 80 %", "al menos 20 %" | 34 | fixed |
| "—?" in place of a right number: "> 1.500 €" against "pasa de 1.500 €" | 34 | fixed |
| "—?" in place of a right number: a unit that only a heading gives, "Cut-offs (mg/dL)" over "LDL ≥ 190" | 35 | fixed |
| A right step refused: "Si no llega al 70 %" is read as "if not", against "Si entonces no llega al 70 %" | 32 | fixed |
| A flow puts tasks with no order one after the other, or leaves out the condition of a branch | 32, 33 | fixed: the prompt asks for steps only where the note gives an order, and a branch without its condition is asked for again |

#### 27–31 · seven steps earlier

The checks were changed after this reading. Built again from the same replies, 27 shows its nine steps and its 10 mmHg; 29 keeps the reasons for a CT out of "Never" and loses "TG"; 31 keeps the weight limit of its formula. The sheets of 09–26 are no worse. Nobody has rated the sheets built again.

| Note | Now, reader 1 / 2 | Before, reader 1 / 2 | What decided it |
| --- | ---: | ---: | --- |
| 27 · Varices | **2 / 2.5** | 4 / 4 | the treatment steps are gone: endoscopy within 12 h, banding or glue, who gets a TIPS, the 24 h balloon limit, secondary prophylaxis; 10 mmHg is blank |
| 28 · Acute vertigo | 4.5 / 4.5 | 2.5 / 2.5 | the old sheet lost the five-way comparison the note is about |
| 29 · Biliary pancreatitis, day 3 | 4 / **3.5** | 3.5 / 4 | shorter, but the reasons to do a CT stand under "Never" |
| 30 · Festival entry rules | 4 / 4.5 | 3 / 3 | the old sheet files festival rules under Diagnosis, Treatment and Monitoring |
| 31 · Iron and hepcidin | 4 / 4 | 3 / 3 | the old sheet blanks the ferritin cut-off of 100 µg/L; the new one drops the weight limit of the iron formula |
| **Mean** | **3.7 / 3.8** | **3.2 / 3.3** | words on the five sheets: 3,839 now, 5,863 before |

- **Target (≥4 with both readers on new notes): not met.** Three of five sheets reach 4 with both; before, one did.
- **Not better everywhere:** 27 falls below the old sheet with both readers, 29 with one.
- Invented facts: 0 in both versions, by both readers.
- Claims the note does not make, each checked against the note:

| Note | The sheet | The note |
| --- | --- | --- |
| 29 | under "⚠ Nunca": "TC con contraste si empeora el dolor, fiebre > 38 °C, PCR que vuelve a subir o fallo de órgano; si no, no se hace" | the same words as an order in the plan, not a ban |
| 29 | "Atlanta moderadamente grave, no grave: lipasa 2.840 U/L …, ALT 212 U/L …; BISAP 2" | the grade rests on the respiratory failure: "Fallo respiratorio transitorio (< 48 h): Atlanta moderadamente grave" |
| 28 | "All three peripheral → neuritis" | "All three must be peripheral to call it neuritis": needed, not enough |
| 27 | under "Consecuencia": "Fracaso del tratamiento, mayor mortalidad" | "se asocia a fracaso del tratamiento y mayor mortalidad" |
| 30 | card: "how much generated imagery is allowed?" | "Generated images or voices" |
| 31 | "Ferric carboxymaltose: … No test dose; observe 30 min after each infusion" | said after a line on IV iron in general; the old sheet ties it to the one product too |

- Wrong terms: 29 writes "TG" where the note writes "triglicéridos". The readers also object to "Best prize" (30) and to the fixed titles "Caso típico" (29, both versions) and "Excepción" over a caution or a substitute (27, 28).
- The old sheets on these notes: "no hay datos de colangitis" beside the admission results (29), "Haemochromatosis screen" (31), the same product line (31), and a card whose answer contradicts itself after a blanked 10 % (30).

#### 21–26 · one step earlier

Against the version before this change, on the same new notes, in a separate reading by two more blind readers. 26 was not run on the old version; chapter 12 below compares both on a long note.

| Note | After, reader 1 / 2 | Before, reader 1 / 2 | What the old sheet lacked |
| --- | ---: | ---: | --- |
| 21 | 3.5 / 3.5 | 3.5 / 4 | nothing important; management spread over ten sections |
| 22 | 4 / 4 | 1.5 / 2 | the three-way comparison the note is about; five numbers blank |
| 23 | 3.5 / 4 | 2.5 / 3 | the sodium course, today's value included |
| 24 | 4.5 / 4.5 | 3 / 3 | the 20-minute limit on the gas test; filed under medical headings |
| 25 | 4 / 4.5 | 3 / 3 | the gentamicin intervals |
| **Mean** | **3.9 / 4.1** | **2.7 / 3.0** | words on the five sheets: 3,852 after, 5,091 before |

- Better on four of five with both readers. On 21 it ties with one and is half a point lower with the other: the new sheet left the 4-24 h window of the nomogram blank, the old one printed it. The sheet built again from the same replies shows it now; nobody has rated that sheet.
- 3.9 and 4.1 are not the target met. The same five sheets got 3.2 and 3.3 beside a hand-made sheet: a score depends on its neighbour, so compare inside a table, not across.
- The gain over the old version carries over to new notes; the level reached on 09–14 does not.
- Invented facts, 21–26: no invented dose, drug or number, and no term the note does not have. The readers did quote claims the note does not make: 23 lists magnesium 1.5 among the risks for demyelination; 25 a card adds MRSA to the pneumonia case; 26 "No prophylactic antibiotics" without its perioperative exception, "Main loss now" without "after 24 hours", and a pulse oximeter ban wider than the note's; 24 a card has the Attendant miss the checks the Attendant makes. The sheets of the version before, read on 21–25, had none of these. Each one quotes true words of the note, so the check of that version passed it. The prompt now asks for items that stay true to their passage, and an abbreviation has to stand in the item's own passage: on the recorded sheets of 09–26 that refuses 8 of 659 items, 7 of them right.
- 13, the tenancy note, keeps its 30 days' notice, its 3-year cap and every other deadline.

What held the new notes back. In every blank listed here the reply had the right number and the check did not recognise it:

| Cause | Where | Now |
| --- | --- | --- |
| "—?" in place of a right number: "entre las 4 y las 24 h" against "4-24 h" | 21 | fixed |
| "—?" in place of a right number: a quote cut after an escaped "\\>"; "intravenously over 15 minutes" against "IV over 15 min"; "1,000 volts or more" against "≥ 1,000 volts" | 22, 26 | fixed |
| "—?" in place of a right number: a number in a table title; a unit only the first line of a list names; "one to two years" against "1-2 years" | 22, 26 | open |
| The retry brings a row back under a new label, and both stay | 21, 26 | fixed |
| A ban from one part of a long note is not joined to its exception from another | 26 | fixed |
| Facts repeated in cards; short sections far apart; a table column left empty | 21, 22, 24, 26 | open |
| Whole topics left out, named only by chapter and count | 20, 26, 27 | fewer: a long sheet has more room and keeps the opening rule of each part |
| A flow is kept or dropped whole. Two of nine steps were refused, both right: "técnicamente no posible" against "no es técnicamente posible", "ninguna de las dos" against "no hace falta ninguna de las dos cosas" | 27 | fixed: both wordings pass, and a refused step leaves a line that says so |
| "—?" in place of a right number: "≥ 10 mmHg" against "a partir de 10 mmHg" | 27 | fixed |
| An order filed under "Never", since its passage ends in a "not" | 29 | fixed |
| A short form the note does not use passes the term check ("TG") | 29 | fixed |
| The retry splits one line in two, the block runs over its eight lines, and the cut takes the limit (35 kg) while its formula stays | 31 | fixed |

- One fix is not in the table, since no recorded reply met it: a short Catalan line such as "Una barca espera a la cambra. Resclosa del canal" was read as Spanish and asked for again.
- The recorded replies of 09–26 were checked again with the fixes. Sixteen of the eighteen sheets are the same. 21 shows the window and one plasma row in place of two. 26 loses a second "Low voltage" row, and the room goes to an item the model had ranked higher, toxic shock syndrome, in place of the start of enteral feeding.

Length alone does not explain it: the sheets of 09–11 and 13–14 are 1.6 to 2 times as long as their notes and score 4 to 4.5.

### Long chapter · 12

Eleven requests write 279 checked items besides the ones always shown: 7,371 words. The sheet had room for 1,800. The same recorded replies and the same count, before and after rules with an exception became items that are always shown:

| Sheet | Words | Rules with an exception | Prohibitions | Key numbers | Must-know |
| --- | ---: | ---: | ---: | ---: | ---: |
| App alone, before | 1,799 | 2 of 3 | 9 of 9 | 5 of 8 | 0.70 |
| Model picks by number, before | 1,800 | 1 of 3 | 9 of 9 | 4 of 8 | 0.81 |
| App alone, after | 1,798 | 3 of 3 | 9 of 9 | 5 of 8 | 0.69 |
| Model picks by number, after | 1,789 | **3 of 3** | 9 of 9 | 4 of 8 | 0.83 |

The sheet then had room for 2,100 words, and the same replies give 280 items and 7,444 words. Here a key number counts when all its figures stand on the sheet, an easier count than the one above, so both rooms are given:

| Sheet, that version | Words | Rules with an exception | Prohibitions | Key numbers | Must-know |
| --- | ---: | ---: | ---: | ---: | ---: |
| App alone, room for 1,800 | 1,798 | 3 of 3 | 9 of 9 | 6 of 8 | 0.71 |
| Model picks by number, room for 1,800 | 1,789 | 3 of 3 | 9 of 9 | 6 of 8 | 0.85 |
| App alone, room for 2,100 | 2,100 | 3 of 3 | 9 of 9 | 8 of 8 | 0.76 |
| **Model picks by number, room for 2,100** | 2,087 | **3 of 3** | 9 of 9 | 6 of 8 | 0.85 |

A chapter this long has room for 2,800 words now. Must-know rises to 0.79 for the app alone and 0.88 when the model picks; every prohibition and rule with an exception stays.

- Must-know: seven facts of the chapter, share of their words on the sheet. All 14 parts are on every sheet above. Before a model picked, the first items up to each limit left eight parts with one to three items.
- Both blind readers put the new sheet above the old one: 2.5 against 2.0, and 3.0 against 2.0. Neither reaches 4.
- Stars are a weak signal here: the model gives two to most items. That is why a model ranks, and why the app alone is the fallback, not the rule.
- Picking cannot write: the reply is numbers, and each item of the sheet is word for word one the checks passed.
- Two wordings in the recorded replies were corrected by hand to the chapter's own terms, because the check now refuses the old ones: "tetany" is "tetanic contraction", and the title "Dyshaemoglobinaemias" names the two conditions.
- Not covered: one ranking of one chapter.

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

Run from the repo root with dependencies installed. All six commands exited 0.

```sh
# G · 89 passed; 8 golden Estudio sheets
node --import ./tests/setup-language.mjs --test --test-concurrency=1 tests/fold-estudio.test.mjs tests/fold-check.test.mjs tests/fold-ladder.test.mjs
# C · 13 passed; the 10,000-word chapter, chosen by number
node --import ./tests/setup-language.mjs --test tests/fold-choice.test.mjs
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
- **Blind quality:** Claude rating passes on 01–08 (4.06/5, see §5.3) and fails on new notes (66–71: 3.58 and 3.83/5, against 2.92 with both readers for the version before). The faults a check can catch are fixed; what is left is how the model groups and words a sheet. Reviewer spot-check below stays open.

## Reviewer trial · open, after Omarkie 0.3.1 installs

- [ ] Open copies of the three synthetic notes below. No real patient notes.
- [x] Claude rating: done blind, all 8 golden sheets. Its A/B key is spent. The sheets were recorded again since the first rating. Its per-sheet scores sit in the post-reveal note; read that only after your reveal.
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

- Format tells left after blinding: Mermaid flow, sentence-length table cells, a cards section that asks about facts above it.
- Scores: round 4, scan/discrimination/traps/density/**overall**, first reading then swapped reading.

| Fixture | Estudio | Hand-made | What still holds Estudio back |
| --- | --- | --- | --- |
| 01 · ADHF ward guide | 4/4.5/4.5/4/**4** · 4/4/4.5/4/**4** | 4/4/3.5/3/**3.5** · 4/4/4/3/**3.5** | unbranched flow, not tied to the four profiles; one-line sections |
| 02 · Nota de evolución | 3.5/4/4/4/**4** · 3.5/4/4/3.5/**4** | 4/3.5/3/3/**3** · 4/3.5/3/3.5/**3.5** | long bullets; admission data in several sections |
| 03 · Hipertermia maligna | 4/4/4.5/4.5/**4** · 4/4/5/4/**4** | 4.5/4/4/3/**3.5** · 4.5/4/3.5/3.5/**3.5** | doses stand apart from the flow |
| 04 · Beta blockers | 4/4/4/4.5/**4** · 4/4/4.5/4.5/**4** | 4/4.5/4/3/**3.5** · 4/4.5/4/3/**3.5** | sentences close to the note's own; overdose in two sections |
| 05 · Algoritmo PCR/RCP | 4/4.5/4/4/**4** · 3.5/4.5/4/4/**4** | 4/4/4/3.5/**4** · 4.5/4.5/4.5/3.5/**4** | flow has no rhythm check and no shock sequence |
| 06 · Acid-base | 3.5/4/4.5/4/**4** · 3.5/4.5/4.5/4/**4** | 4.5/4.5/4/4/**4** · 4.5/4/4/4/**4** | gap formula and ranges come after the steps that need them |
| 07 · Metformina y ERC | 3.5/3.5/4/4/**4** · 3.5/3.5/4/4/**4** | 4.5/4.5/4/3.5/**4** · 4.5/4.5/4/4/**4** | contrast rule split between Nunca and Números |
| 08 · Nephritic vs nephrotic | 4/4.5/4.5/4.5/**4.5** · 4.5/5/4.5/4.5/**4.5** | 4.5/4.5/4/3.5/**4** · 4/4/4/3/**3.5** | wordy table cells |
| **Mean overall** | **4.06** · **4.06** | **3.69** · **3.69** | target ≥4 overall: **pass** |

- Invented facts: Estudio 0 in 8 sheets. The readers named five small wordings: 01 a flow that sends every patient to furosemide (the note spares warm and dry) and "diuretic" added to "dose-response curve"; 02 a flow that reads as if easier breathing led to the dose change, and "mal controlada" set beside 152/88; 08 a card that says "within 1-3 days of pharyngitis" for "synpharyngitic". Hand-made: 8/8 sheets had claims the note does not state (e.g. 07 a restart condition, 04 "first-line antidote").
- Weakest: scan, 3.5 on 02, 06 and 07. The hand-made sheets read faster on 02, 03, 06 and 07, and lose on repeats and dropped qualifiers.

### 09–14 and new notes

- Scores: scan/discrimination/traps/density/**overall**, reader 1 then reader 2 (A and B swapped).
- Format tells: as above. An unbranched flow is now numbered steps, so Mermaid only shows where a flow branches.

| Note | Estudio | Hand-made |
| --- | --- | --- |
| 09 · Anestesia regional | 3.5/4.5/5/3.5/**4** · 3.5/4/5/3.5/**4** | 4.5/4.5/4/3.5/**4** · 4.5/4.5/4.5/3.5/**4** |
| 10 · Sepsis | 4/4.5/5/4/**4.5** · 4/4.5/5/4/**4.5** | 4.5/4/3.5/3/**3.5** · 4.5/4.5/4/3.5/**3.5** |
| 11 | 3.5/4.5/5/3.5/**4** · 4/4.5/5/3.5/**4** | 4.5/4.5/3.5/3.5/**3.5** · 4.5/4.5/4/3.5/**3.5** |
| 12 · Long chapter | 2.5/4/4.5/3/**3** · 3/4.5/5/3.5/**3.5** | 4.5/4/3.5/2.5/**3** · 4.5/4/3.5/2.5/**2.5** |
| 13 · Tenancy | 3.5/4.5/5/3/**4** · 4/4.5/5/3.5/**4** | 4.5/4.5/3.5/4/**4** · 4.5/4.5/3.5/3.5/**3.5** |
| 14 | 4/4.5/5/3.5/**4** · 4.5/4.5/5/4/**4.5** | 5/5/5/4/**4.5** · 5/4.5/5/4/**4.5** |
| 15 · Cetoacidosis en UCI | 3/4.5/4.5/2.5/**3.5** · 2.5/4.5/5/2/**2.5** | 4.5/4/4.5/4/**4** · 4.5/4/4/4/**4** |
| 16 · Anticoagulant reversal | 3/4.5/4.5/2.5/**3.5** · 2.5/4.5/4.5/2/**2.5** | 5/4.5/4.5/4.5/**4.5** · 5/4/4/4.5/**4** |
| 17 · Preeclampsia | 3/4.5/4/2.5/**3.5** · 2.5/4.5/3.5/2/**2.5** | 4.5/4/4/3.5/**3.5** · 4.5/3.5/3.5/3.5/**3.5** |
| 18 · Contrato de servicio | 3.5/4.5/5/3/**4** · 3/4.5/5/2.5/**3** | 4.5/4/3.5/4/**3.5** · 4.5/4.5/3.5/4/**3.5** |
| 19 · Lithium vs valproate | 3.5/4.5/5/2.5/**3.5** · 2.5/4.5/5/2/**2.5** | 4.5/4/4/4.5/**4** · 4.5/4/4/4.5/**4** |
| 20 · Haemostasis chapter | 2.5/3/3/2/**2** · 2.5/3/3/2/**2** | 5/5/4.5/4.5/**4.5** · 5/5/4.5/4.5/**4.5** |
| 21 · Intoxicación por paracetamol | 3/3.5/3/3/**3** · 3/3/3/3/**3** | 4.5/4/4.5/4.5/**4.5** · 4.5/4/4.5/4.5/**4.5** |
| 22 · Hot swollen joint | 3/4/3/3.5/**3** · 3/4/3/3.5/**3** | 4.5/4.5/4.5/4/**4.5** · 4.5/4.5/4.5/4.5/**4.5** |
| 23 · Hiponatremia por tiazida | 3/3/4.5/3/**3** · 3/3/4/3.5/**3** | 4.5/4.5/4.5/4.5/**4.5** · 4.5/4.5/4.5/4/**4** |
| 24 · Confined space entry | 3.5/4/4.5/3.5/**3.5** · 3.5/4.5/4.5/4/**4** | 4.5/4.5/4.5/4.5/**4.5** · 4.5/4.5/4.5/4.5/**4.5** |
| 25 · Antibiotic PK/PD | 3.5/4/4.5/4/**3.5** · 3.5/4/4.5/4/**3.5** | 4.5/4.5/4/4/**4** · 4.5/4.5/4/4/**4** |
| 26 · Major burns chapter | 2.5/4/3/2.5/**2** · 2/3.5/3/2.5/**2** | 4.5/4.5/4/4.5/**4** · 4.5/4.5/4/4.5/**4** |

27–65, against the version before instead of a hand-made sheet:

| Note | Estudio now | Estudio before |
| --- | --- | --- |
| 27 · Varices | 3/2.5/2.5/2/**2** · 3.5/3/3/2.5/**2.5** | 3.5/4.5/4.5/3.5/**4** · 4/4.5/4.5/3.5/**4** |
| 28 · Acute vertigo | 4/4.5/4.5/4.5/**4.5** · 4/4.5/4.5/4.5/**4.5** | 3/2/4/3/**2.5** · 3.5/2.5/4/3/**2.5** |
| 29 · Biliary pancreatitis, day 3 | 4/3.5/3.5/4.5/**4** · 3.5/3.5/3.5/4/**3.5** | 3.5/3.5/4/3.5/**3.5** · 3.5/3.5/4.5/3.5/**4** |
| 30 · Festival entry rules | 4/4.5/4.5/4.5/**4** · 4/4.5/4.5/4.5/**4.5** | 3/4/4/3/**3** · 3/4/4/3/**3** |
| 31 · Iron and hepcidin | 4/3.5/4/4.5/**4** · 4/4/4/4.5/**4** | 3/4/3/2.5/**3** · 3/4/3.5/2.5/**3** |
| 32 · Crisis asmática | 3.5/3.5/3.5/4/**3** · 4/3.5/3.5/4/**3.5** | 3.5/4/4/3.5/**3.5** · 3/4.5/4/3/**3.5** |
| 33 · Acute severe ulcerative colitis | 4/4.5/4/4.5/**4** · 4/4.5/4/4.5/**4** | 3/3/4/3/**3** · 3/2.5/4/3/**3** |
| 34 · Travel and expenses rules | 4/3.5/2.5/3.5/**2.5** · 4/3.5/2.5/3.5/**3** | 3.5/4/3/3/**3** · 3/4/3.5/3/**3** |
| 35 · Lipoproteins and calculated LDL | 3.5/4/2.5/3.5/**3** · 3.5/4/2.5/3.5/**3** | 3/4/3/3/**3** · 2.5/4/2.5/2.5/**2.5** |
| 36 · Hyperkalaemia on the ward | 3.5/4/4/3.5/**3.5** · 3.5/3.5/3.5/3/**3** | 3.5/4/4.5/3.5/**3.5** · 3.5/3.5/4.5/2.5/**3** |
| 37 · Angioedema | 4/4.5/4.5/4.5/**4** · 4/4/4.5/4/**4** | 3.5/4.5/4/3/**3.5** · 3/4/3.5/2.5/**3** |
| 38 · Neuromuscular blockers | 4/4/4.5/4.5/**4** · 4.5/4/4.5/4.5/**4.5** | 3/4/4.5/2.5/**3** · 2.5/3.5/3.5/2/**2.5** |
| 39 · Pool rules | 4.5/4/4/4.5/**4** · 4.5/4/4.5/4.5/**4.5** | 3/4/3.5/3/**3** · 3/4/3.5/2.5/**2.5** |
| 40 · Bread dough | 4/3.5/4.5/4.5/**4** · 3.5/3.5/3.5/4/**3.5** | 3.5/4.5/4.5/3/**3.5** · 3.5/4.5/4.5/3.5/**4** |
| 41 · Pulmonary embolism, long chapter | 4/4.5/3.5/3.5/**3.5** · 4/4.5/3.5/3.5/**3.5** | 3.5/2.5/4/2.5/**2.5** · 3/3/3.5/2.5/**2.5** |
| 42 · Status epilepticus | 4/4/4/4/**4** · 4/4.5/4/3.5/**3.5** | 3.5/3.5/4.5/3.5/**3.5** · 3/3.5/4.5/3/**3** |
| 43 · Cetoacidosis | 4/4/4.5/4.5/**4** · 4.5/4.5/4.5/4/**4.5** | 3/3.5/2/2.5/**2.5** · 2.5/2.5/2/2/**2** |
| 44 · Shoulder injections | 4.5/4.5/4.5/4.5/**4** · 4.5/5/4.5/4.5/**4.5** | 4/4/3.5/3.5/**3.5** · 2.5/4/2.5/2/**2.5** |
| 45 · Library loans | 4/4/4.5/4.5/**4** · 4/4.5/4.5/4/**4** | 3/3.5/2/2.5/**2.5** · 3.5/4/2.5/2/**2** |
| 46 · Home battery | 4/4/4/4/**4** · 4/4.5/4/3.5/**4** | 3.5/4/3.5/3/**3** · 3/4/3.5/3.5/**3** |
| 47 · Sepsis, long chapter | 3.5/4/4/3.5/**3.5** · 3.5/4.5/4/3.5/**3.5** | 3/2.5/3.5/2.5/**2.5** · 2.5/3/3/2.5/**2.5** |
| 48 · Acute upper GI bleed | 4/4/4/4/**4** · 4/4.5/3.5/4/**4** | 3.5/3.5/4/3/**3.5** · 3/3.5/4.5/3/**3.5** |
| 49 · Anafilaxia | 3.5/4/4/3/**3.5** · 3.5/3.5/4/2.5/**3** | 3/3.5/3/2/**2.5** · 3/4/2.5/2/**2.5** |
| 50 · Post-dural puncture headache | 3.5/4/4/3.5/**3.5** · 4.5/4/3.5/3/**3** | 3.5/4/4.5/3/**3.5** · 3/4/4.5/3/**3.5** |
| 51 · Community garden rules | 4/4/4/4/**4** · 4.5/4/4.5/4.5/**4.5** | 2.5/3/2.5/2/**1.5** · 2.5/2.5/2/1.5/**1.5** |
| 52 · Darkroom | 4/3.5/4.5/4/**3.5** · 4/3/4.5/3.5/**3.5** | 3/4.5/4/2.5/**2.5** · 2.5/3/3/2/**2.5** |
| 53 · Hemorragia obstétrica, long chapter | 3.5/4/3/3.5/**3** · 4/4/3.5/3.5/**3.5** | 3/4/4/2/**2.5** · 2.5/3.5/3.5/2/**2** |
| 54 · Acute severe asthma | 4/4/4.5/4/**4** · 4.5/4.5/4.5/4.5/**4.5** | 3/4/3.5/2.5/**3** · 3/4.5/3.5/2/**2.5** |
| 55 · Toxicidad por anestésicos locales | 4/4.5/4.5/4/**4** · 4/4.5/4.5/4.5/**4.5** | 3/4/3/2.5/**2.5** · 2.5/3.5/2.5/2.5/**2.5** |
| 56 · Hyponatraemia | 4/4.5/4/4/**4** · 4/4/4.5/4.5/**4** | 3/3.5/4/2.5/**3** · 3/3/3/2.5/**3** |
| 57 · Shared flat rules | 4/4/3.5/4/**4** · 4.5/4.5/3.5/4/**4** | 3/3.5/2/2/**2** · 2.5/4/2/2/**2** |
| 58 · Two beehives | 3.5/4/3.5/3.5/**3.5** · 4/4.5/3.5/3.5/**3.5** | 3.5/4.5/3.5/3.5/**3.5** · 2.5/3.5/3/2.5/**2.5** |
| 59 · Perioperative diabetes, long chapter | 3/4/3.5/3/**3** · 3.5/4/3.5/2.5/**2.5** | 2.5/3.5/3.5/2.5/**2.5** · 3/2.5/3/2/**2** |
| 60 · Community-acquired pneumonia | 4/4/4.5/4/**4** · 3.5/4/4.5/4/**4** | 3/4/4/2.5/**3.5** · 2.5/3.5/3.5/2.5/**2.5** |
| 61 · Crisis tiroidea | 4/4/4.5/3.5/**4** · 3.5/3.5/3.5/3.5/**3.5** | 3.5/4/4.5/3/**3.5** · 3/4/4.5/3/**3.5** |
| 62 · Spinal anaesthesia for caesarean | 3/3.5/4/3/**3** · 3/3.5/4.5/3/**3** | 3.5/4/4/3.5/**3.5** · 3/4/4/3/**3** |
| 63 · Normas del taller de cerámica | 3.5/3/4/3/**3** · 3/3/4/3/**3** | 4/4.5/4/3.5/**4** · 3.5/4.5/4.5/4/**4** |
| 64 · Village hall | 4/4/4.5/4.5/**4** · 4.5/4.5/5/4.5/**4.5** | 3/4/3.5/2.5/**3** · 2.5/4/3/2/**2.5** |
| 65 · Tromboembolia y anticoagulación, long chapter | 3.5/4.5/4/4/**4** · 4/4.5/4/4/**4** | 3.5/3.5/3/2.5/**2.5** · 3.5/3/2.5/2/**2.5** |
