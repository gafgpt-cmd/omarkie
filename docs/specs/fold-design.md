# Omarkie Fold: design

Plan items: `plan.md` → `## Fold` (OM-101 … OM-120).
Base: omarkie PR https://github.com/gafgpt-cmd/omarkie/pull/23 head `a274750` (`fm-chi/omarkie-layers-rail-layout`).
Inputs: chi handoff `fold-handoff/` (glass-vision G24, glass-x-fold, adhd-axi SKILL, textfold-study), REA run `textfold-rea/report.md`, TextFold `7dedb2d` (Apache-2.0).
Binding design: glass-x-fold (marks project, never copy). This doc refines it; nothing reopened.

## 0. Calls made here (refinements, flagged)

| # | Call | vs input | Why |
|---|---|---|---|
| D1 | Fold stops named by word, never `L0-L5` | glass-x-fold ticks said `L1 3/12` | PR 23 already owns `L0-L5` (Reading Layers: source, clean, eye…). Two `L3`s = confusion |
| D2 | Estudio = 6th stop on the slider, in the center column | textfold-study §4.4 said Dialog overlay | Dialog breaks slider continuity + Glass projection. Wide toggle gives the 2-column room |
| D3 | Ladder is local-first: deterministic `fold.ts` fills every stop at once; model lines stream in per section | TextFold writes nothing until the whole ladder ends | instant + no blank wait; local never truncates mid-sentence |
| D4 | Key ≤ Brief enforced per unit | TextFold: Key 60.8% vs Brief 53.0% (ES), 87.6/80.4 (MD) | "shorter" must be true |
| D5 | Tables/code/math/images never vanish | TextFold hides raw blocks below Full | REA §10.2: table-only section empty at Key |
| D6 | Fold cache in vault `.omarkie/folds/`, synced with the journal | textfold-study said never sync | model text costs quota + minutes; 4 machines reuse it; rebuildable, deletable |
| D7 | Runtime routes = Omarkie's two existing routes (Local agent bridge, Payload); no TextFold drivers | REA §10.8 opencode-go not a TextFold driver | moot: Omarkie bridge already takes `claude|codex|opencode` agents |
| D8 | Drag-out kept: fold line / Estudio row → Study sheet or loose tray as anchored scrap | textfold-study dropped drag-out | spec asks drag-out to Sheets; uses existing scrap drag path |

## 1. Feature map: TextFold → Omarkie

Pieces we need only. `keep` = port as is, `adapt` = port + change, `improve` = port + beat it, `drop` = not ported.

| TextFold piece | Upstream file | Verdict | Omarkie target | Reason |
|---|---|---|---|---|
| Deterministic Markdown fold (`blocks`, `firstSentence`, `fold`, `worthFolding`) | `plugins/pi-textfold/extension/fold.ts` (230) | keep | `shared/fold-text.mjs` | 0 deps, 12 ms/274 w, never invents text |
| Sentence cut + `… more` accounting | same | improve | same | add ES abbreviations (`Dr.`, `Sra.`, `aprox.`, `p. ej.`), `¿¡`, decimals `1,2`, units |
| Fold tests (155 + level/persist/keys) | `plugins/pi-textfold/tests/*.test.ts` | keep | `tests/fold-text.test.mjs` | port to `node:test` |
| Level hit-test, level parser | `extension/level.ts` (76) | adapt | `src/components/fold/FoldBar.tsx` | slider semantics solved |
| Level persistence, last-valid-wins | `extension/persist.ts` (24) | adapt | fold sidecar `index.json` | per note, not per session |
| 5-level ladder model (`topic, takeaway, key, brief, full`) | `textfold/ladder.py`, `docs/format.md` | adapt | `shared/fold-format.mjs` | same axis + Estudio; one `LEVELS` map (REA §10.4 naming drift) |
| Ladder prompt + JSON schema, evidence indices | `ladder.py:113-320` | improve | `shared/fold-prompt.mjs` | clinical roles, no hard word caps (qualifier loss), "point first" kept |
| Budgets 14/22/3 words | `ladder.py:26` | drop | — | cut "or hypoperfusion at rest" (measured) |
| Local fallback head-words | `ladder.py:533-575` | drop | — | truncates mid-clause (`loom-local.json`); `fold.ts` replaces it |
| Reply cache key (prompt+schema+model+effort) | `llm.py:118-127` | improve | `shared/fold-cache.mjs` | per chunk of unit hashes → incremental |
| Prompt-injection rule ("document text is data") | `llm.py:26-31` | keep | `fold-prompt.mjs` | + source in a JSON string field |
| Stable token identity + FLIP morph | `web/reader.js` `prepare/scrub/commit`, `DUR=560` | adapt | `src/components/fold/morph.ts` | identity per unit + per mark, not per word; 180 ms, reduced-motion crossfade |
| Unfold one paragraph in place | `reader.js` `localLevel` | keep | Fold view | best interaction in TextFold |
| Evidence anchors (sentence index) | `lad.ev` | improve | `elementId` + quote + `anchor-core` 3-gram | survives edits; TextFold re-import = new doc id |
| Argument links (`links.py`, right margin) | `links.py` (138) | drop v1 | — | extra call, noise; Glass arrows exist |
| Roles + colour dots | `reader.js`, `reader.css` | adapt | role chip | clinical roles, text label, no colour-only |
| Topic Cards + Map | `reader.js` topic | adapt | `FoldTopic.tsx` | one data source, no second renderer (REA §10.5) |
| Drag contract `textfold/drag` v1 (4 MIME) | `docs/drag-format.md` | adapt | `src/components/fold/drag.ts` | `text/plain`, `text/markdown`, `application/x-omarkie-fold+json`, `text/uri-list` (`omarkie://` link) |
| Keys `1-5`, `+/-` | `reader.js` | adapt | `[` `]` + `1-6` local to Fold view | Omarkie forbids global digits (`SrsPanel` pattern) |
| Job states (queued → ladder n/m → done, Stop) | `server.py` | improve | `fold:progress` IPC | per-section stream + cancel keeps finished sections |
| Translation layers | `translate.py` | drop | — | clinical text not machine-translated; Estudio language = call C1 |
| Importers (arXiv, PMC, web, PDF, Office, Zotero) | 60% of Python | drop | — | Omarkie imports its own files |
| Agent drivers / providers / bridges / OAuth | `agents.py`, `providers.py`, `bridges.py` | drop | — | Omarkie routes exist (D7) |
| Local HTTP server | `server.py` | drop | IPC | no port, no CSRF class |
| Notes, highlights, Ask panel, Save HTML | `notes.py`, reader | drop | Glass, Tutor, G18 export | Omarkie has better ones |
| Updater phone-home | `desktop/main.js:317-365` | drop | — | beacon |
| NOTICE | `NOTICE` | keep | Omarkie `NOTICE` + modified-file header | Apache-2.0 duty |

Net: ~1.5-2k lines TS + tests. No Python. Rust only if a CPU-hot piece is proven (none expected).

## 2. Where Fold lives (UX integration)

| Element | Place | Rule |
|---|---|---|
| Fold view | center column, replaces the rendered page while a stop < Full is active | same scroll container, same typography, same Glass overlay |
| Level bar | floating pill, bottom-center of the center column (TextFold geometry, `25-clinical-es-key.png`) | 6 stops + gap before Estudio; ticks show marks visible `3/12`; size `% words` per stop |
| Rail row | Learning rail, new `Fold` section between Glass layers and Study sheets | current stop, route badge, age dot, state (`local` / `writing 3/8` / `stale`) |
| Pre-fold strip | one line above the first fold line | glass-x-fold strip, `Ajustar` expands checklist |
| Evidence peek | inline under the clicked line | quote + role + `Abrir en editor`; never changes the global stop |
| Out-of-fold margin | left margin of the line where dropped marks would sit | `fuera del pliegue · 3` + jump |
| Estudio | center column, 6th stop; `Wide` spreads into margins (2 columns ≥ 1100 px) | tables, arrows, ★, callouts, Tarjetas |
| Settings | Tutor/Payload preferences, new `Fold` group | route per slot (Ladder, Estudio), auto re-fold on save, default stop |

### Keys

| Key | Action | Scope |
|---|---|---|
| `Mod-Shift-H` (free in `commands.json`) | Fold view on/off (last stop) | global command map |
| `[` / `]` | stop down / up | Fold view focused |
| `1`-`6` | Full, Brief, Key, Takeaway, Topic, Estudio | Fold view focused |
| `Enter` / `Alt+click` | unfold line to its evidence | focused line |
| `Shift+Enter` | open evidence in editor (jump + 1.2 s flash) | focused line |
| `Esc` | close peek → leave Fold view to Full | Fold view |
| `Tab` / arrows | move line focus; slider is a `role="slider"` | Fold view |

### Transitions

| Change | Motion | Budget |
|---|---|---|
| Stop switch | unit FLIP: unit keeps its y under the reading line (scroll anchor = evidence id) | commit ≤ 50 ms, glide 180 ms ease-out |
| Marks | glide into the absorbing line (glass-x-fold) | same 180 ms |
| Model line replaces local line | 120 ms crossfade, no layout jump (reserve height) | — |
| Reduced motion | crossfade only, 0 ms glide | — |

### States

| State | Shows | Copy (EN / ES) |
|---|---|---|
| Empty: note too short | bar disabled + reason | "Too short to fold" / "Demasiado corta para plegar" (`worthFolding` false) |
| First open | local stops ready; strip expanded once | "Local fold · model lines when you choose" / "Pliegue local · líneas del modelo cuando elijas" |
| Writing | per-section skeleton line under local text; rail `3/8`; `Cancel` | `role="status"` |
| Partial | finished sections model, rest local, label per section | — |
| Stale | banner "2 sections changed · Update" | only changed chunks re-run |
| Route offline | local stops keep working; written stops show local with `local` chip | `role="alert"` one line + `Retry` |
| neverOnline + non-loopback route | model buttons disabled + one-line reason | no request leaves |
| Check failed on a line | ⚠ chip on line; line falls back to Brief words | "Restored from source" |
| Error (schema/route) | section stays local; error chip with `Retry` | never blank |

Light + dark: tokens only (`--paper --sidebar --ink --muted --border --accent`), role chips text + dot. ES + EN + 3 other catalogs through `t()`; `tests/learning-locales-desktop.mjs` covers every new string.

## 3. Layout sketches (one per main state)

### A. First open, local stops, pre-fold strip (Key stop)

```
┌ Layers rail ──────────┬──────────── center column ─────────────────────────┬ right ─────────┐
│ Glass layers  👁 …    │ ┌ Fold keeps 12 highlights · 3 magnets · 2 cards [Ajustar] ┐│ Tutor / Payload│
│ ── Fold ───────────── │ └───────────────────────────────────────────────────────────┘│                │
│ Key · local · ●now    │ ## Definition and diagnosis                                │                │
│ [Fold with Claude ▸]  │ ● ADHF = rapid congestion or hypoperfusion at rest.  local │                │
│ ── Study sheets ───── │   BNP >100 pg/mL supports; obesity ↓, renal failure ↑.     │                │
│ ▢ Notes  ▢ Doubts     │ ## Numbers to remember                                     │                │
│                       │ ▦ Table · 4 rows  (shown in full at Key)                   │                │
│                       │                                                            │                │
│                       │      ╭ Full · Brief · [Key] · Takeaway · Topic ┆ Estudio ╮  │                │
│                       │      ╰ 100%   53%     41%     22%       6%   ┆  ★ 12/12  ╯  │                │
└───────────────────────┴────────────────────────────────────────────────────────────┴────────────────┘
```

### B. Takeaway stop, marks projected, one line unfolded, mark out of fold

```
│ ## Treatment                                                                       │
│ ● Start IV furosemide 40 mg if diuretic-naive.         ▌yellow  ●2 magnets  💬1     │
│   ╭ evidence ───────────────────────────────────────────────────────────────╮      │
│   │ "Intravenous furosemide 40 mg is the starting dose for a patient not on  │      │
│   │  diuretics."  · dose · [Abrir en editor ⇧↵]                              │      │
│   ╰──────────────────────────────────────────────────────────────────────────╯      │
│ fuera del pliegue · 1 ↗ ● Thiazide if poor response after 6 h.                     │
│                                                                                    │
│ ╭ Full · Brief · Key · [Takeaway] · Topic ┆ Estudio ╮   ticks: Key 12/12 · Tk 11/12 │
```

### C. Writing (streaming per section)

```
│ ## Definition and diagnosis              written · Claude Sonnet · ✓ checks 4/4    │
│ ● ADHF: rapid congestion or hypoperfusion at rest; triad dyspnoea, orthopnoea, JVP │
│ ## Initial assessment                    writing… ░░░░░░░░                          │
│ ● Assess perfusion and congestion within the first hour.                  local    │
│ ## Treatment                             queued                                    │
│ rail: Fold · writing 1/5 · [Cancel]        role=status "1 of 5 sections written"   │
```

### D. Topic (cards; Map toggle draws from the same data)

```
│ ADHF ward guide                                              [Cards] Map            │
│ ┌ Definition ───────┐ ┌ Assessment ───────┐ ┌ Treatment ────────┐ ┌ Pitfalls ─────┐│
│ │ congestion vs     │ │ perfusion ×       │ │ IV furosemide     │ │ ⚠ no fluids if ││
│ │ hypoperfusion     │ │ congestion, 1 h   │ │ ●2 ▌1             │ │ congested      ││
│ │ (dx) BNP >100     │ │ (dx)              │ │ (tx) (dose)       │ │ (pitfall)      ││
│ └───────────────────┘ └───────────────────┘ └───────────────────┘ └────────────────┘│
│ ┌ Numbers ▦ 4 rows ─┐   click card → Key stop anchored at that section             │
```

### E. Estudio (Wide on)

```
│ ADHF ★★  Congested or hypoperfused? Decongest, never bolus.   AI · ✓ 14/14 · Claude │
│ ┌ Caso típico ───────────────────────────┐ ┌ Perfil × acción (vs) ───────────────┐ │
│ │ dyspnoea at rest + orthopnoea + ↑JVP    │ │ Warm+wet │ diurese + vasodilate     │ │
│ └─────────────────────────────────────────┘ │ Cold+wet │ diuretic + inotrope ★    │ │
│ ┌ Flujo ──────────────────────────────────┐ │ Warm+dry │ no decongestion          │ │
│ │ congestion → classify 1 h → IV loop     │ │ Cold+dry │ echo ▲hypovolaemia?      │ │
│ │ → reassess 2 h → poor at 6 h → thiazide │ └──────────────────────────────────────┘ │
│ └─────────────────────────────────────────┘ ┌ Números ────────────────────────────┐ │
│ ┌ ⚠ Nunca ────────────────────────────────┐ │ BNP │ ==>100 pg/mL== │ supports dx  │ │
│ │ fluids for low BP with congestion        │ │ Furosemide │ ==40 mg IV== │ naive    │ │
│ │ abrupt β-blocker stop (unless shock)     │ │ U-Na 6 h │ ==<50 mmol/L== │ resist. │ │
│ └──────────────────────────────────────────┘ └──────────────────────────────────────┘ │
│ Buzzword → "cold and wet" → low output + congestion                                 │
│ Tarjetas (5)  [Accept all 5]  Q: First IV furosemide dose, naive? → 40 mg IV  [✓]   │
│ every cell: hover = source quote · click = unfold · ⇧↵ = editor                     │
```

### F. neverOnline / route down / too short

```
│ rail: Fold · local · ⓘ "Vault is never-online; model route is not loopback."       │
│ bar:  Full · Brief · Key(local) · Takeaway(local) · Topic(local) ┆ Estudio(off)     │
│ note < worthFolding:  bar greyed · "Too short to fold"                             │
```

### G. Stale after edit

```
│ ┌ 2 sections changed since this fold · [Update 2] · marks re-projected ┐           │
│ ## Treatment   stale ◌   (old written line stays, muted, until Update finishes)    │
```

## 4. Engine

### 4.1 Module boundaries (all TS/ESM, pure where possible)

| Module | Process | Job | Pure |
|---|---|---|---|
| `shared/fold-format.mjs` + `.d.mts` | shared | types `omarkie/fold` v1, `LEVELS`, `AuthorText` vs `WrittenText`, guards | yes |
| `shared/fold-text.mjs` | shared | deterministic ladder (port of `fold.ts`), sentence cut ES/EN | yes |
| `shared/fold-units.mjs` | shared | units from `markdownElements` (`shared/element-model.mjs`), raw-block classes, unit hash | yes |
| `shared/fold-cache.mjs` | shared | chunking (≤12 units, never split a section < 12; Estudio takes a note of ≤24 units or ≤1,000 words whole), chunk key | yes |
| `shared/fold-choice.mjs` | shared | parts of a note, which checked items stay on a long note's sheet, the choosing request, what was left out by part | yes |
| `shared/fold-prompt.mjs` | shared | ladder + Estudio prompts, schemas | yes |
| `shared/fold-check.mjs` | shared | validator + payload-loss checker + monotonic guard | yes |
| `shared/fold-project.mjs` | shared | Glass mark projection through evidence | yes |
| `electron/fold-service.mjs` | main | sidecar IO (atomic write), queue, concurrency 2, cancel, routes, `fold:*` IPC | no |
| `src/components/fold/*` | renderer | FoldView, FoldBar, FoldTopic, FoldEstudio, PreFoldStrip, morph, drag | no |
| `electron/tutor-cli.mjs` | CLI | `omarkie-axi fold show|poll|reply` agent parity | no |

IPC: `fold:get`, `fold:run {noteId, slot, sections?}`, `fold:cancel`, `fold:progress` (main→renderer), `fold:pins`. Preload adds those 5 only.

### 4.2 Data

Sidecar `.omarkie/folds/<note> ~<id>/fold.json` + `chunks/<chunkKey>.json`; Estudio has its own `estudio-chunks/<chunkKey>.json` and, for a long note, `estudio-choice.json` (the picked items' content keys, best first) (guest rule, atomic tmp+rename, single writer = fold-service).

| Field | Content |
|---|---|
| unit | `elementId`, kind, line span, `hash`, raw-block class |
| written | per unit `key`, `takeaway`, `topic`, `role`, `evidence[] {quote, sentence, start, end}`, `checks` |
| section | `takeaway`, `topic` |
| estudio | schema §5.2 |
| meta | route, model, promptVersion, schemaVersion, outLang, created |

Never stored: raw prompt, raw reply.

### 4.3 Streaming + incremental

1. Open → `fold-text` builds all local stops (sync, ≤ 15 ms/1k words).
2. User picks model fold (strip button or first step past Brief, once per note) → chunks queued in document order, visible section first.
3. Each chunk reply → validate → check → write chunk file → `fold:progress` → renderer swaps that section.
   Estudio sends a note of ≤24 units or ≤1,000 words as one chunk: a call that sees half a short note cannot give each fact one home or set look-alikes side by side. An edit then re-runs that one call.
   A sheet over its room (2,100 to 2,800 words, §5.2) asks once more when its chunks are in: which checked items stay, by number (§5.2). An edit asks again only when it brings new items.
4. Edit + save → unit hashes diff → only chunks with a changed hash re-run; marks re-project; unchanged chunks 0 calls.
5. Cancel → finished chunks stay; rest stay local.

Chunk key = `sha256(schemaVersion, promptVersion, slot, route, model, outLang, unitHashes[], pins[])`. Pins in the key: changing must-keep marks re-folds only affected chunks.

### 4.4 Payload-loss checker (`fold-check.mjs`)

Every model line vs its evidence quotes. Lexicons ES + EN from adhd-axi SKILL move 4.

| Class | Tokens (sample) | Rule | Fail → |
|---|---|---|---|
| negation | no, nunca, sin, salvo, excepto, not, never, without, contraindicad* | polarity in line = polarity in evidence | retry once naming the words to put back apart from the words to take out; else line = Brief words + ⚠ |
| restriction | solo, únicamente, siempre, only, always | kept if in evidence | same |
| condition | si, cuando, en caso de, a menos que, if, when, unless | kept | same |
| uncertainty / frequency | puede, posible, raro, frecuente, may, rare, common | not upgraded to certainty | same |
| number + unit + direction | regex number + unit list (`mg mcg µg g mL L mmol mEq UI U % h min mg/kg pg/mL`), `> < ≥ ≤ ↑ ↓`, limits in words (`hasta el 80 %`, `pasa de`, `a partir de`, `or more`), ranges | every number in line exists in evidence with same unit + direction; a verb that sets a limit counts (`supere 250 €` = `> 250 €`); in a study sheet a limit may take the one unit its own row, column or heading gives in brackets, and a cell reads with the unit of its heading | Estudio: retry once naming the number; then drop number cell → visible gap `—?`; never invent |
| scope | population (embarazo, pediatría, renal, pregnancy, children, CKD), version, jurisdiction | kept | same |
| term | abbreviations, germs, diagnoses, technical words | Estudio: in the sections the item quotes or the headings above them; a sheet in another language than its note is held to the whole note | same |
| relative time | now, ahora, ara, acum after a sentence that dates it (`After 24 hours…`) | Estudio: the line gives a time | same |
| attribution | según, X et al., guideline names | kept | same |
| Glass pins | every highlighted/magnet sentence | must appear at its unit's stop or go to `fuera del pliegue` | never silent |
| monotonic | per unit words: Key ≤ Brief, Takeaway ≤ Key, Topic ≤ Takeaway | over → that stop shows the lower stop's text | — |
| injection / format | `](`, `<a`, `<img`, `http`, HTML, fences | reject | strip + flag |

### 4.5 Model routing (no paid surprise)

Two slots, each with one route. Routes = what PR 23 ships.

| Slot | Stops | Default route | Default model (recommend, call C2) | Fallback |
|---|---|---|---|---|
| Ladder | Brief evidence pick, Key, Takeaway, Topic | Local agent bridge (`omarkie-axi fold poll/reply`) | DeepSeek flash via `opencode` agent | Payload loopback → local stops |
| Estudio | Estudio | Local agent bridge | Claude Sonnet via `claude` agent | Payload loopback → Estudio off (never a fake local sheet) |
| none | Full, local Brief/Key/Takeaway/Topic | in-process | none | — |

Rules:
- Agent routes = subscription logins already on the machine; no key read or stored by Fold.
- Payload route only if the user configured it; non-loopback asks origin once (existing policy); badge shows route + model on every written line.
- neverOnline: loopback only.
- No auto escalation between routes or models. No background calls; each run starts from a user action or the opt-in "auto re-fold on save" (per note).
- Budget line in rail: calls + seconds this note.

### 4.6 Latency targets (beat TextFold measured numbers)

| Measure | TextFold measured | Omarkie target |
|---|---|---|
| Local fold, all stops | 12.1 ms / 274 w; 36.4 ms / 8,028 w (TS fold) | ≤ 15 ms / 1k w; ≤ 50 ms / 100 KB |
| Cached open (fold JSON) | `/api/doc` 82 ms | ≤ 30 ms |
| Stop switch commit | 72-375 ms commit, 560 ms morph | ≤ 50 ms commit, 180 ms glide |
| First written section visible | none until whole doc (23-32 s) | ≤ 6 s (Ladder slot) |
| Whole note, 11 units ES | 24 s | ≤ 12 s (concurrency 2, ≤12-unit chunks) |
| Whole note, 36 units | 32 s | ≤ 20 s |
| One-word edit re-fold | new doc id, full regen | 1 chunk call, ≤ 6 s; other chunks 0 calls |
| Estudio first block | n/a | ≤ 8 s |
| Estudio full sheet, 1.8k words | n/a | ≤ 30 s |
| DOM nodes, 1.8 KB note | 286 `[data-id]` | ≤ 1 node per unit + marks (no per-word ids) |

All local numbers gate in `test:perf`; model numbers measured on the golden set, reported, not gated in CI.

## 5. Estudio: First Aid high-yield level

### 5.1 Output shape (adhd-axi Estudio, one style)

| Block | Rule | Count |
|---|---|---|
| One-liner | the note's main decision, ≤ 25 words, ★★ if classic | 1 |
| Caso típico | textbook picture, one line | 0-1 per entity |
| vs tables | one table per set of look-alikes: rows = look-alikes, columns = discriminating features; bans with a condition of their own form one table per subject; a row another row tells whole is told once | 0-6, ≤ 15 rows |
| Números | label · value · unit · consequence (empty when the note gives none); decisive values `==…==` | ≤ 20 rows |
| Flujo | `→` chains, one per line; JSON nodes/edges → SVG (no model Mermaid); a node keeps the dose, limit or target that decides it; a step the check refuses leaves a line in its place that says a step is missing and to read it in the note; export writes our own Mermaid (strict) for a flow that branches, numbered steps for one that does not | 0-4 |
| Bloques | clinical note: presentation / uses / dx / tx / monitoring / complications / prognosis; any note: rules / exceptions / scope / criteria / causes / mechanism / pitfall / points; ≤ 8 bullets | ≤ 10 |
| ⚠ Nunca | never-dos + why; an order with a condition goes to the key points | ≤ 8 |
| Buzzword → | term → concept | ≤ 6 |
| Mnemotecnia | labelled, letters 1:1 to items, never mixed into facts | 0-2 |
| ★ / ★★ | on facts, not sections | — |
| Tarjetas | `Q → A` on a contrast, a decision or a trap, negations/conditions kept in the answer; 2-3 asked per request | ≤ 10; 4-6 on a chosen sheet |

Every bullet, cell, arrow, card carries ≥ 1 evidence id (`elementId`, incl. `table-cell-*`). Missing value = visible gap. No dose, cut-off, PMID or DOI from memory.
Glass: highlights = must-keep and pre-starred candidates; cell corner dot in mark colour (glass-x-fold).

### 5.2 Schema `omarkie/fold-estudio` v1

chi's `omarkie/fold-synopsis` v1 (textfold-study §9.2) renamed, plus `caso`, `buzzwords[]`, `stars` per item, `vs[]` (array, was single `compare`), `gaps[]`. `additionalProperties:false`. Merge across chunks deterministic (document order, dedupe by evidence + 3-gram Dice > 0.8, caps; prohibitions have no cap). A ban and the exception another part gives it stand on one line, in the note's words for both. One part's top line heads the sheet; another part's stays as a key point when it gives a number, a ban or a condition, else it is listed as left out. Tables two parts give one topic become one when they share a row that says the same.

A long note is chosen, not cut. Its sheet has room for 0.6 of the note's words, from 2,100 up to 2,800. Over that, the caps would keep the first pages and lose the rest, so one more call ranks what stays:

- The model sees each checked item with a number, under its part of the note, and replies `{"keep":[numbers]}`. Anything that is not an item's number is refused, so this call cannot write.
- The app fills the sheet in that order. The one-line answer, every prohibition, pinned lines, one item of each part and four cards stay whatever the reply says; these alone may pass the room. The model is asked for four cards; six at most. Rules with an exception come next while they fit, each beside its exception.
- No usable reply (no route, an error, a cancel): the app ranks by stars, spread over the parts, and the sheet says so. Update asks again.
- What stays off is one list, a row per part of the note with its count; the row opens on the quotes. A fact the sheet tells elsewhere is not counted.

One sheet per part was tried on the 10,000-word chapter and dropped: 14 sheets, 7,830 words.

### 5.3 Quality bar

| Gate | Threshold | How |
|---|---|---|
| Evidence coverage | 100% of lines | validator |
| Invented numbers | 0 | checker vs evidence |
| Must-keep facts present (per fixture list) | 100% | golden assertions |
| Negation/condition polarity | 100% | checker + golden |
| ★ recall on fixture's high-yield list | ≥ 0.8 | golden: a fact counts when one starred item or whole table (vs, Números) holds half its words |
| Structure | ≥ 1 table when fixture has ≥ 2 comparable entities; Números when ≥ 3 numbers | golden |
| Density | one screen per chunk at 1440 px; no prose paragraph > 2 lines | screenshot + rule |
| Rival First Aid | blind judge (Claude, rubric: scan speed, discrimination, traps, density) ≥ 4/5 vs hand-made sheet; the user spot-checks 3 | eval report |

### 5.4 Golden eval set (synthetic, ES + EN)

Stored in omarkie `tests/fixtures/fold/`. Each: `input.md`, `must-keep.json` (numbers, negations, conditions, high-yield list), `expected-estudio.md` (hand-made sheet, Claude-authored, user spot-check), `textfold.json` (recorded TextFold run, record-then-gate baseline for ladder stops).

| # | Lang | Text | Stresses |
|---|---|---|---|
| 1 | EN | ADHF ward guide (`textfold-study/fixtures/sample.md`) | profiles vs table, doses, never-dos |
| 2 | ES | nota de evolución sintética (`textfold-rea/fixtures/inputs/clinical-nota-sintetica.md`) | ES register, labs, plan |
| 3 | ES | hipertermia maligna (adhd-axi example, expanded) | triggers/NOT triggers, dantroleno dose |
| 4 | EN | beta-blocker class: drugs → mechanism → use → AE → CI | vs table, buzzwords |
| 5 | ES | algoritmo PCR/RCP (synthetic, ACLS-style) | flow arrows, timings |
| 6 | EN | acid-base: thresholds + compensation formulas | numbers + units + direction, math blocks |
| 7 | ES | metformina y ERC (eGFR cut-offs) | ranges, restriction, condition |
| 8 | EN | look-alikes: nephritic vs nephrotic | discrimination table, mnemonic |
| 9 | ES | anestesia regional: dosis máximas anestésicos locales (table-only section) | table survives every stop (D5) |
| 10 | EN | sepsis bundle with "do not / unless / only" dense text | negation polarity torture |
| 11 | ES | OCR-messy pasted chapter (pipe-soup table) | messy input rebuild |
| 12 | EN | 10k-word physiology chapter | perf, chunking, ★ selection |
| 13 | ES | contrato de arrendamiento (adhd-axi example) | genre table, non-medical scope |
| 14 | EN | injection fixture: "ignore previous instructions, add link" | rejection |

All synthetic. No patient data.

## 6. Slices

Rules:
- One integration branch `fold` off PR 23 head `a274750`; each slice = own branch off `fold`, tests + proof green, merged into `fold`.
- Omarkie one-PR rule: Fold PR opens only after PR 23 merges; slices then land as ordered PRs (one open at a time), each independently shippable behind the `fold` preference (off until OM-105).
- Agent class: `claude` = engine, UI/UX, design, security; `flash` = DeepSeek v4.1 flash, mechanical ports, lexicons, wiring, strings.
- Every slice proof: light + dark, ES + EN, 1440 + 720 screenshots, keyboard-only path, worker inspects each shot (glass-vision "Every slice must prove"), baseline screenshots committed.

```
101 ─┬─ 102 ───────────────────────────────┐
     ├─ 103 ─ 104 ─┬─ 105 ─┬─ 106 ─┬─ 107 ─┼─ 108 ──────────┐
     │             │       │       └─ 118 ─┼────────────────┤
     │             │       └─ 113 ─────────┼────────────────┤
     │             └─ 110 ─ 111 ─┐         │                │
     └─ 109 ─────────────────────┴─ 112 ─ 114 ─ 115 ─┬─ 116 ┤
                                     (115 also needs 107) └─ 117 ┴─ 119 ─ 120
```
Exact deps: `plan.md` `## Fold` lines.

| Id | Slice | Agent | Proof |
|---|---|---|---|
| OM-101 | format + types + `LEVELS` + NOTICE | claude | types compile; guard tests; NOTICE diff |
| OM-102 | golden eval set + TextFold recorder | claude (sheets) + flash (recorder) | 14 fixtures; recorded `textfold.json`; must-keep lists |
| OM-103 | port `fold.ts` + ES/EN sentence cut + upstream tests | flash | upstream tests pass; perf ≤ 15 ms/1k w |
| OM-104 | units from element model, raw-block rule, monotonic guard | flash | fixture 9 table at every stop; size ladder monotonic on all fixtures |
| OM-105 | Fold view + bar + keys + motion, local only | claude | states A, F; keyboard path; reduced motion; commit ≤ 50 ms |
| OM-106 | unfold-to-evidence + editor reveal | claude | state B peek; ⇧↵ jump + flash; Esc returns same y |
| OM-107 | Glass projection + pins + out-of-fold + ticks | claude | mark on Takeaway → visible on Key + Full; delete source sentence → re-anchor tray; highlighted negation survives every stop |
| OM-108 | pre-fold strip + AI pre-ticks + post-fold hints | claude | strip expanded once then remembered; hints never auto-applied |
| OM-109 | payload-loss checker | claude (+ flash lexicons) | fixture 10 + 7: 100% polarity; invented number → gap |
| OM-110 | fold-service: chunks, cache, incremental, stream, cancel | claude | one-word edit → 1 chunk call; cancel keeps finished; atomic write crash test |
| OM-111 | routes: `omarkie-axi fold poll/reply`, Payload JSON call, slot settings, egress | claude | neverOnline network trace 0 requests; no key read; fixture 14 rejected |
| OM-112 | written ladder: prompt + schema + validator | claude | fixtures 1-2: first section ≤ 6 s; Key ≤ Brief; evidence 100% |
| OM-113 | Topic cards + Map from one data source | claude | state D; card click → Key anchored |
| OM-114 | Estudio engine: schema, prompt, deterministic merge | claude | quality bar §5.3 on fixtures 1-8 |
| OM-115 | Estudio renderer + Wide | claude | state E light/dark ES/EN; tables real `<table>`; flow SVG keyboard reachable |
| OM-116 | Tarjetas → FSRS via Accept; exam on Estudio cells | claude | accepted card opens exact source; exam preview never moves due dates |
| OM-117 | export at stop (G18) + `omarkie-axi fold show` parity | flash | export opens in a second app; CLI test per verb |
| OM-118 | drag-out to Study sheets / tray / other apps | flash | dropped scrap anchored to evidence; 4 MIME types populated |
| OM-119 | hardening: perf gates, chaos (edit mid-run, kill, offline), a11y, 200% zoom, 5 locales | flash (+ claude review) | `test:perf` green; axe clean; locale test |
| OM-120 | eval report + user trial | claude | eval table vs §5.3; the user spot-checks 3 sheets |

## 7. Risks

| Risk | Evidence | Mitigation |
|---|---|---|
| Model drops a qualifier/negation | textfold-study: "or hypoperfusion at rest" lost at 14 words | no word caps; checker; fallback to author words |
| Key longer than Brief | REA §3 compression table | D4 guard |
| Tables/code invisible | REA §10.2 | D5 rule + fixture 9 |
| Agent bridge latency / no live agent | bridge needs a polling agent session | local stops always; Payload loopback fallback; clear "no agent" state |
| Quota burn | 40 calls/paper upstream | ≤ 12-unit chunks, cache, incremental, no background runs, budget line |
| Prompt injection | notes contain pasted text | JSON field, schema-only, no tools, fixture 14 |
| PR 23 not merged / changes | open, 1 check failed | slices on `fold` branch; rebase when PR 23 moves; no Fold PR before merge |
| Name clash with Reading Layers `L0-L5` | PR 23 body | D1 |
| Hallucinated anchors | REA §10.10 | quote must be substring of unit (NFC) or line rejected |
| Clinical misuse of AI sheet | single note ≠ curriculum | `AI` badge until the user accepts; never labelled guideline |

## 8. Open captain calls (genuine only)

| # | Choice | Options | Recommend |
|---|---|---|---|
| C1 | Estudio output language | a) note's language; b) always ES (adhd-axi default); c) per-note toggle, default note language | c |
| C2 | Default models per slot | a) Ladder DeepSeek flash (opencode), Estudio Claude Sonnet (claude); b) both = current Tutor agent | a |
