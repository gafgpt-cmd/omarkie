# Glass × Fold: the magic layer

User 2026-11-26: "study the way current omarkie with glass interacts with the textfold coolthing. this will be a tool that never existed before so it should be really..wow. one of those tech magix"

Base: `glass-x-fold.md` (marks live on the source, project through evidence) + `fold-design.md` (oma-boo2, OM-101…120).
This file adds the moments nobody has shipped: a summary that moves like matter, knows what *you* forget, and tests you on itself.
Every moment reuses Glass code already on PR 23 (paths below); nothing needs a second UI system.

## What exists today (PR 23 head, read 2026-11-26)

| Glass piece | Code | Fold uses it for |
|---|---|---|
| Marks, magnets, layers (max 5), merge | `shared/glass-marks.mjs`, `glass-layers.mjs`, `glass-merge.mjs` | projection, deck chips, merge a fold as a layer |
| Ink split per element | `shared/ink-core.mjs` (`InkBoxRef`), `GlassInk.tsx` | strokes that compress and re-expand |
| Gestures circle / underline / arrow | `shared/glass-gestures.mjs` | ask-the-fold, pin by circling |
| Compare slider | `CompareSlider.tsx`, `GlassCompareCard.tsx` | Full ↔ fold split view |
| Exam, flashcards, FSRS with lapses | `ExamPanel.tsx`, `Flashcards.tsx`, `shared/srs-core.mjs` | recall fold, personal ⚡ |
| Hide-labels quiz | `shared/glass-labels.mjs` | cover fold lines like labels |
| Time scrub of the journal | `shared/glass-scrub.mjs` (`journalTimeline`, `magnetsAt`), `GlassTimeline.tsx` | "how my fold grew" |
| Voice | `GlassVoice.tsx` (`OMARKIE_STT`, offline) | spoken recall answers |
| Anchors + re-anchor tray | `shared/anchor-core.mjs`, G19 tray | new-edition diff |

## The three signature moments (v1)

### 1. La Condensación — the text folds like matter

Drag the slider (or pinch the trackpad, or `Ctrl`+scroll on one paragraph) and the page condenses *continuously*:
words that do not survive dissolve, the survivors glide together into the shorter line, and your highlights ride on their words.

```
Full     The starting dose is intravenous furosemide 40 mg for a patient not on diuretics.
           ░░░ ░░░░░░░░ ░░░░ ░░ ▓▓▓▓▓▓▓▓▓▓▓▓▓ ▓▓▓▓▓▓▓▓▓▓ ▓▓▓▓▓ ░░░ ░ ░░░░░░░ ▓▓▓ ▓▓ ▓▓▓▓▓▓▓▓▓
                                   ╲            ╲         ╲              ╲
Key                       IV furosemide 40 mg if diuretic-naive.      (yellow highlight rides "40 mg")
```

- Word identity where the fold line reuses the author's words (deterministic alignment: longest common subsequence of tokens per unit); unit identity for model-written lines (crossfade). TextFold morphs per unit only.
- Author words keep a faint **source-ink** underline: you see at a glance which words are the source's and which the model's.
- Pinch on one paragraph = fold only that paragraph (semantic zoom, like a map); pinch on the page = whole slider.
- Budget: 60 fps scrub for ≤ 300 visible units, commit ≤ 50 ms; above that, unit-level morph. Reduced motion = crossfade.
- Attaches to: OM-105 (view + motion), OM-107 (projection). New work: token alignment in `shared/fold-morph.mjs`, pure + tested.

### 2. Tu pliegue — a summary that knows what *you* forget

The fold is not generic. Your Glass signals steer it, locally, with no AI:

| Signal (already stored) | Effect on the fold |
|---|---|
| highlight, magnet, circled sentence | pinned: survives to Takeaway, author words kept |
| FSRS lapses on a card from this note (`srs-core`) | ⚡ weak spot: promoted to the top of Estudio |
| exam miss (`ExamPanel`) | ⚡ + a Tarjeta proposed |
| "?" magnet / doubt sticky | Estudio gains a **Dudas** box with the exact sentences |
| never opened section | marked ◌ unread in Topic cards |

- Two marks, never mixed: ★ = high-yield from the source, ⚡ = your weak spot. ⚡ reorders, never deletes a ★.
- The pre-fold strip says it: `Fold keeps 12 highlights · 3 magnets · ⚡ 4 weak spots   [Ajustar]`.
- Nobody ships this: every summarizer is the same for every reader.
- Attaches to: OM-108 (strip), OM-114 (Estudio engine). New slice OM-121 "personal weights" (pure ranking from local stores, deterministic).

### 3. Pliegue de memoria — the fold tests you on itself

Progressive recall up the ladder: the fold hides, you remember, it unfolds what you missed.

```
Topic      Treatment ▢▢▢▢▢▢▢      you type or say: "furosemide 40 IV, thiazide if no response"
             ↓ unfold
Key        ✓ IV furosemide 40 mg if diuretic-naive.                       (green glow)
           ✓ Thiazide if poor response after 6 h.            "6 h" missing → amber
           ✗ Never fluids for low BP with congestion.        missed → red tint → [Make card]
             ↓ next round one stop down (Takeaway → Key → Brief)
```

- Grading deterministic first: the answer is matched against each unit's must-keep tokens (the payload checker's own lexicon: numbers + units, negations, conditions). Model judge only on request, labelled AI.
- Missed units become Tarjetas through Accept; FSRS schedules them; next time they come back as ⚡ (moment 2).
- Answer by keyboard or voice (`GlassVoice`, offline STT). Or by hand: pen strokes become correctable text through the G17 reader (Tesseract on `PATH`, or `OMARKIE_OCR`), then the same check.
- Covers reuse the hide-labels quiz look (`glass-labels`).
- New slice OM-122 "recall fold", after OM-109 (checker) and OM-116 (cards).

## Next wave

| Moment | What it does | Reuses | Slice |
|---|---|---|---|
| **Rayos X** | hold `Alt` (or press-hold the pen) over a folded line: a lens shows the full source paragraph underneath, with your marks; release = back, no layout change | G17 peek lens | extend OM-106 |
| **Corte** | drag the compare divider across the page: left = Full, right = current stop; what folding removed is tinted | `CompareSlider` | extend OM-106 |
| **Glass se pliega** | your own layer folds too: magnets stack into a deck chip per section, ink strokes compress into a glyph on the absorbing line and re-expand exactly on unfold, sticky notes get their own fold labelled "tus palabras", clips fold to their title | `ink-core` per-element strokes, `glass-clips` | extend OM-107 |
| **Pregunta al pliegue** | circle or "?" a fold line: Tutor says why it is there and what was dropped, quoting evidence | `glass-gestures`, Tutor | OM-125 |

## Later wave

| Moment | What it does | Reuses | Slice |
|---|---|---|---|
| **Nueva edición** | fold two editions of a guideline; Estudio shows only the high-yield that changed: numbers old → new, new never-dos, dropped recommendations ("ESC 2023 → 2026: 3 numbers changed, 1 new contraindication") | G19 re-anchor tray, payload checker numbers | OM-123 |
| **Clase plegada** | lecture recording → transcript note → Topic cards are timestamps; every Estudio cell jumps to that second of audio | `GlassTimeline`, `GlassVoice` | OM-124 |
| **Arrastra el significado** | drag a fold line or Estudio cell onto the page = active card that unfolds to its evidence; onto another note = linked excerpt | G9 cards, D8 drag | OM-118 |
| **Cómo creció** | time-scrub the journal: watch your marks, ⚡ and cards accumulate on the fold over weeks | `glass-scrub` | OM-126 |

## Magic quality bar (every moment)

| Rule | Check |
|---|---|
| Feels physical | 60 fps on scrub, commit ≤ 50 ms, no layout jump (reserved heights) |
| Never lies | author words vs model words always distinguishable; ⚡ never hides ★; AI parts labelled |
| Never loses | every mark visible somewhere on every stop (out-of-fold count + jump) |
| Offline first | moments 1–3 work fully at local stops with no model |
| Reversible | every action undoable; nothing writes the note's Markdown |
| Proof | screen recording of the moment (light + dark, ES + EN) + keyboard-only path + reduced-motion variant |

## Order

v1: Condensación (OM-105/107) → Tu pliegue (OM-121) → Pliegue de memoria (OM-122).
Then Rayos X + Corte + Glass se pliega + Pregunta. Then Nueva edición, Clase plegada, Cómo creció.
