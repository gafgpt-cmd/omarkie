# Omarkie learning: ideas backlog

Doc 2026-11-26: "put them all as ideas in the planning. from most bang to least interesting"
Candidates after Fold (G24 / OM-101…126). Not scheduled. Licences of anything borrowed checked before build (not verified yet).
Rank = bang: how much it changes studying for Doc × how new it is × how much existing Glass/Fold it reuses.

| # | Idea | What it does | Reuses / borrows | New? |
|---|---|---|---|---|
| 1 | **Fold a whole course** | one master high-yield sheet from a folder (course, chapter, ACPRO module); every cell links to its note; ⚡ from all your cards | Fold engine, Estudio, FSRS; Humboldt course libraries | yes |
| 2 | **Distractors from "vs" tables** | MIR/USMLE-style vignettes built from the Estudio sheet; wrong answers come from its look-alike tables, deterministic, no AI | Estudio `vs` tables, ExamPanel | yes |
| 3 | **Interactive case** | Estudio decision tree becomes a virtual patient: choose → consequence → feedback, each step linked to its source sentence; anesthesia crises, teaching residents | Estudio flow trees, evidence anchors | yes |
| 4 | **Teach-back (Feynman)** | explain a topic out loud; Tutor compares with the Key level and shows what you missed or got wrong | GlassVoice (offline STT), payload checker | — |
| 5 | **Study cockpit** | one page: all ⚡ weak spots, unread sections, due cards across the vault; live queries, zero setup | srs-core, Glass index (G2c) | — |
| 6 | **Verify this sheet** | one button sends a sheet through the cheatsheet pipeline: every number checked against PMID/DOI; unverified cells flagged | cheatsheet skill / `/vault:cheatsheet`, R-M chain | — |
| 7 | **Prompts inside the note** | review questions live in the text and are answered while reading, not in a separate deck | Glass cards; idea from Orbit / Quantum Country (Matuschak) | — |
| 8 | **Leech rescue** | a card you keep failing is rewritten, split or given a mnemonic automatically | srs-core lapses, adhd-axi Estudio | — |
| 9 | **Interleaved review sized to time** | daily queue mixes topics across notes and fits "20 min today" | FSRS | — |
| 10 | **Audio fold** | listen to the Key level while commuting (offline TTS); cards asked out loud | Fold levels; Kokoro / Piper-type local voices | — |
| 11 | **Concept cards** | each term defined once, hover anywhere in the vault, with backlinks | element model, Glass index; idea from RemNote | — |
| 12 | **Incremental reading** | long books in daily doses: extract → cloze → schedule | Glass clips (G13), FSRS; idea from SuperMemo | — |
| 13 | **Patient fold** | same note folded into a plain-language patient handout | Fold + patient-ed skill | — |
| 14 | **Slides from a note** | Estudio or Key level → presentation for a talk or clinic session | G18 export; Marp / Slidev | — |
| 15 | **Anki in/out** | import existing decks, export Omarkie cards as `.apkg` | Flashcards; genanki | — |
| 16 | **Memory palace** | Estudio sheets as cards on a 2D canvas you navigate spatially; opens in Obsidian too | JSON Canvas format | — |

Already planned elsewhere (not repeated here): Nueva edición, Clase plegada, Rayos X, Corte, Pregunta, Cómo creció → `fold/glass-fold-magic.md`.
