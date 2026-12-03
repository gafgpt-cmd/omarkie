# Omarkie: next features

**Goal:** Reuse course material across notes, build live study registers, then arrange notes and clippings on a board. Keep plain files and offline use.

**Baseline:** `ce278f8`, inspected. Linux/Windows use Electron; shipping macOS uses Swift + WKWebView with the same React/TS editor (`docs/architecture.md:3`). Shared features need both host contracts, not Electron-only IPC.

**Branch gate:** Rebase Learning integration on the landed [Learning-mode change](https://github.com/gafgpt-cmd/omarkie/pull/23). Observed open at `b6c9652`; Sheets/Tutor/Payload exist there. Papercut is a separate proposed surface, not part of that merge.

**Capacity:** S = one existing seam; M = cross-layer feature; L = file format, platform or trust boundary. Sizes are scope, not estimates.

## Index and build order

| Order | Slice | Size | Why here |
|---|---|---|---|
| 0 | [Speed guardrails](#0-speed-guardrails) | M | Capture baseline first; gate every slice. Fix confirmed misses before adding startup work. |
| 1 | [Section embeds](#1-section-embeds) | M | Highest study value; establishes source identity and live rendering for Canvas. |
| 2 | [Database views](#2-database-views) | L | Course/evidence registers; delivers value without executing plugins. |
| 3a | [Visual tables](#3a-visual-tables) | S | Polish commands already ship; add the missing direct manipulation. |
| 3b | [Smart punctuation](#3b-smart-punctuation) | S | Render-only, opt-in; no note migration. |
| 3c | [Image export](#3c-image-export) | M | Reuse print pipeline; independent of vault features. |
| 4a | [JSON Canvas](#4a-json-canvas) | L | Portable board and note/heading cards before study-specific actions. |
| 4b | [Papercut board](#4b-papercut-board) | M | Canvas + landed Learning mode; one board engine. |
| 5 | [Plugin compatibility](#5-plugin-compatibility) | L | Curated source ports first; only grow the API around a named plugin. |
| 6 | [Mobile and sync](#6-mobile-and-sync) | L | Test desktop folder sync earlier; wait for mobile round-trip and conflict proof before owning transport. |

[Reuse and license evidence](#reuse-and-license-evidence) · [Adoption gate](#adoption-gate-for-every-upstream) · [Decision inventory](#decision-inventory)

### Shared rules

- Vault boundary = explicitly opened root. Resolve canonical file identity in the host; renderer cannot request arbitrary host paths.
- Notes are source of truth. Rebuild indexes, previews and caches; do not append app-only markers to Markdown to make the index work.
- Fixtures: synthetic ACPRO modules, public literature notes, synthetic protocols. No patient data, vault telemetry or cloud by default.
- Test save/reopen, undo, ordinary Markdown handoff and second-host parity where behavior changes. Do not advertise unsupported formats as compatible.

## 0. Speed guardrails

| Field | Plan |
|---|---|
| Value | Launch into a course note without waiting for indexes; show the first anatomy image on scroll. |
| Reference | [Electron performance](https://www.electronjs.org/docs/latest/tutorial/performance): profile before optimizing; defer expensive imports; don't block main/renderer. No verified competitor timing. |
| Existing | `tests/perf-budgets.json`: median launch ≤1,000 ms, large note ≤1,500 ms, scroll-to-end ≤300 ms, first photo ≤150 ms. `tests/perf-desktop.mjs:66–95`: first photo begins once the heading is attached, ends when a visible `<img>` reports loaded; not process start or GPU presentation. |
| Evidence gap | ~180 ms cold photo is from the brief, not a measurement in this scout. Actual launch result not supplied. Test uses fresh app profile/cache, not a flushed OS page cache. |
| Route | Run `npm run test:perf` with packaged runtime, isolated X display and fixed runner. Record all samples, medians, runtime/CPU/DPI. Trace launch (`electron/main.mjs:273–279`) and first photo (auth → queue → read → decode → visible). Compare cold app cache vs warm separately. |
| Cold photo | Keep authorized originals, Chromium preview worker and cache (`electron/photo-previews.mjs`, `docs/photo-previews.md`). Determine whether queue, file IO or decode dominates. If still over budget, A/B optional sharp/libvips worker versus shipped path using real 24–27 MP rotated JPEGs plus synthetic fixture. No native dependency in core. |
| Risk | First-preview placeholder passing as loaded, warm cache masking cold cost, on-demand features loaded at boot, native packaging regressions. No relaxed thresholds. |
| Accept | Existing four budgets pass on same benchmark host; first photo correctly oriented, original bytes retained for copy/export, viewport lazy-load intact; `node tests/photo-previews-desktop.mjs` passes. Report samples/tail separately; preserve first-paint deferral for optional features (`src/plugins/startup.ts:1–5`). |

## 1. Section embeds

| Field | Plan |
|---|---|
| Value | Include one protocol or evidence section across ACPRO modules; update its source once. |
| Reference | [Obsidian embeds](https://obsidian.md/help/embeds): file, heading and block embeds update with the source. [Typora](https://support.typora.io/Markdown-Reference/#internal-links) documents heading navigation. [Zettlr](https://www.zettlr.com/features) covers note linking/graph; no section-embed parity claim. |
| Existing | `shared/wiki-syntax.mjs:7–17` skips `![[…]]` in wiki-link rule; wiki image syntax already works. `shared/references.mjs:89–110` resolves note references; `DocumentTools.tsx:63–66` consumes it. `electron/vault.mjs` is a media lookup, not the note resolver. |
| Route | Parse a separate note-embed token in `wiki-syntax`; retain media precedence and literal source. First support `![[file]]`, `![[file#Heading]]`, `![[#Heading]]` as read-only block previews with open-source action. Document `#^block-id` separately; never guess a block target. |
| Rendering | Heading section uses parsed offsets from selected heading through next equal/higher level; ignore fenced text. Use existing heading normalization; duplicate headings require a deterministic explicit disambiguation or diagnostic. Inline previews use the existing sanitized renderer and **target note** as base for relative images and links. |
| Freshness | Choose open draft over cached disk text; use revision-keyed content and reverse dependencies so edits/rename/delete invalidate only affected embeddings. Use explicit handling for export: HTML/PDF freezes the authorized visible content with source links; raw Markdown keeps syntax. Portable export must report unresolved embeds. |
| Risk | Cycles/self-reference, unclear basename, note-root escape, render storms, exporting sections not intended for distribution. Cap depth and cumulative bytes; visible missing/ambiguous/cycle states; no automatic remote loads. |
| Accept | Synthetic source has nested headings, duplicate names, non-ASCII heading, relative asset and fenced `#`; two consumers update without save, merge or reload. `A→B→A`, same-note embed, file deletion and duplicate basename don't select the wrong text. Test HTML/PDF, raw source round-trip, wiki image dimensions, read-only cursor/copy and Electron/WKWebView parity. Extend `tests/vault-rendering.test.mjs` and the relevant host suite. |
| Reuse | Existing resolver and parser. Foam's markdown-it embed context is a targeted MIT reference; port only engine-agnostic behavior if it reduces code. |

## 2. Database views

| Field | Plan |
|---|---|
| Value | Filter studies by population/status, course modules by progress/next review; one view, no duplicate spreadsheets. |
| Reference | [Obsidian Bases](https://obsidian.md/help/bases/syntax): `.base` YAML, properties, filters, formulas and views over existing files. [Dataview](https://github.com/blacksmithgu/obsidian-dataview): DQL/JS, YAML + inline metadata. Typora has YAML authoring; Zettlr has tags/search/projects, not the interoperability target here. |
| Slice A | Open and author a documented `.base` subset: read-only table, named views, display labels, selected columns, stable sort, limit, global + view filters. Start with typed scalar comparisons, `and/or/not`, folder and tag predicates. Properties remain in note YAML; a row opens the note. |
| Slice B | Card view and selected `![[file.base#View]]` embeds after table use. Later add typed edit-back behind existing property/document transactions; do not auto-rewrite YAML on open. Do not export as `.base` if using nonportable operators. |
| Route | `shared/frontmatter.mjs:3–21` supplies parsing; share one lazy, incremental file metadata index with existing reference/search inputs, not one crawler per view. Normalize null vs missing and typed dates/booleans/numbers; stable vault-path tie breaker. Expose bounded read-only results to React through `src/host.ts` + both stores; load after first paint. |
| Compatibility | Preserve unsupported keys and original bytes; surface precise diagnostics for unsupported grammar; do not pretend a filtered subset is complete. Offer read-only import if opaque fields cannot be safely round-tripped. Add DQL `TABLE`/`LIST` subset only if a real vault needs migration; test Dataview parser/types extraction before committing to a port. No DataviewJS, inline JS, remote CSV or executable formulas. |
| Risk | Untrusted YAML, expensive expressions, case-fold collisions, accidental writes, stale results after external changes. Bound parse/evaluation, no JS, canonical paths; show indexing and invalid entries distinctly. |
| Accept | Two actual-format `.base` fixtures open in Omarkie and Obsidian with agreed row IDs/sort; rename/delete/update external files and change a draft without full reindex. Unknown formulas warn and leave file unchanged. No request to network. Suggested new-load budget: responsive first paint unchanged; warm filter/sort p95 ≤100 ms on fixed 10k-note synthetic corpus. |
| Reuse | Closed Bases engine: behavior only. Dataview MIT parser/value/query/model slices if they separate cleanly from Obsidian. Native shell for the view; do not port Dataview UI or inherit its index/remote CSV path. |

## 3a. Visual tables

| Field | Plan |
|---|---|
| Value | Rearrange evidence-comparison columns and course checklists without hand-editing pipe delimiters. |
| Reference | [Typora table controls](https://support.typora.io/Table-Editing/#move-rowcolumn): size picker, mouse row/column reorder and alignment. Zettlr has a visual [table editor](https://github.com/Zettlr/Zettlr/tree/c6ca54a9cc7a729d7af291af4f0bcb3411b36798/source/common/modules/markdown-editor/table-editor); ideas only. |
| Existing | `src/editor/RichEditor.ts:150–166,1413–1488`: toolbar, add/delete, move by commands, alignment, formatting. Paste/navigation already exist. Gap: direct drag and grid sizing UX; not a new table editor. |
| Route | Build compact grid-size picker and row/column drag handles on current toolbar. Route pointer and keyboard to the same table transaction; pointer previews do not write source, committed operations make one undo entry. Size means rows/columns, not CSS widths in pipe Markdown. |
| Risk | Header/separator damage, wrong localized shortcut and IME mutation, escaped-pipe/code corruption. Keep keyboard actions equivalent and do not trigger during composition. |
| Accept | Resize/reorder by pointer and keyboard, maintain alignments, escaped pipes and inline code, retain caret; undo/redo restores exact source; cancel drag creates no transaction; source and rendered copies match. Exercise existing table tests in desktop suite plus WKWebView. |
| Reuse | MarkText Muya TableDragBar/table grid (MIT) as interaction reference; its editor state is incompatible. Existing Typora community `resize_table.js` is an adjacent UX reference, not a reason to import the whole plugin. |

## 3b. Smart punctuation

| Field | Plan |
|---|---|
| Value | Better quotation marks, ranges and ellipses in lecture handouts without altering protocols or copied code. |
| Reference | [Typora SmartyPants](https://support.typora.io/SmartyPants/): separate input and render modes; excludes YAML/code/math/source. [markdown-it typographer](https://markdown-it.github.io/markdown-it/#MarkdownIt.new): typographic replacements and configurable quote pairs. |
| Route | Off by default; opt-in presentation only. Use already-pinned markdown-it smartquote/replacement rules as a reference. Define exactly which substitutions are supported (quotes/apostrophes, prose ellipses and dash sequences), and locale style. Preserve source offsets: borrowed rules must not collapse the rich editor's raw mappings. Start in read-only and export rendering; editable rich rendering must pass selection/IME parity before enabling it there. |
| Risk | Minus signs, exam answer keys, `10--20`, URLs, math, references and ES/CA punctuation; don't rewrite plain-text clipboard/source. No regex over raw whole documents. |
| Accept | ES/EN/CA fixture: only opted-in prose changes; numbers/units/code/URLs/math/escaped punctuation stay literal; toggling doesn't mark note dirty; HTML/PDF output matches preview; no cursor or selection drift in editable surface. |
| Reuse | Already-installed Markdown parser; do not add a new typography engine. Keep locale rules small and explicit. |

## 3c. Image export

| Field | Plan |
|---|---|
| Value | Export a diagram, comparison or short anonymized course handout as a readable PNG without screenshots. |
| Reference | [Typora image export](https://support.typora.io/Export/#image): width, font, theme, quality; long output may fail. Zettlr's Pandoc export is a separate document workflow, already covered for relevant formats. |
| Route | PNG for a note or selected section, fixed width scale choices and active/light theme. Reuse current print HTML and original image resolution. Electron: isolated hidden export window, [capturePage](https://www.electronjs.org/docs/latest/api/web-contents#contentscapturepagerect-opts); native: WKWebView snapshot under equivalent resource policy. Use `electron/main.mjs:236–259`, `electron/pdf.mjs` and `native/PDFExporter.swift` as precedents; no exporter shell scripts. |
| Risk | Clipping, blank paint, huge raster allocation, external images disclosing vault metadata. Check dimensions × scale before allocating; wait for local fonts/images and paint; no navigation, scripts, remote fetch, upload or implicit clipboard. Clear error suggests PDF if oversized. |
| Accept | PNG dimensions/pixels expected at 1×/2× from fixed fixture; long note refused before allocation; math, accented text, theme and original image visible; cancel writes nothing; source unchanged; neither host issues remote requests. |
| Reuse | Electron and WebKit snapshot APIs already present as platform capabilities; not a new rasterization dependency. |

## 4a. JSON Canvas

| Field | Plan |
|---|---|
| Value | Map course modules, concepts and cross-links on an open board; share a regular `.canvas` file. |
| Reference | [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/), official MIT sample; Obsidian Canvas behavior, no core code. Typora/Zettlr document diagrams/links, not the interchange target. |
| Route | Open/create `.canvas` outside the Markdown editor. Validate version-1 shape; maintain file/text/link/group nodes and edges, IDs, layer order, relative paths, optional labels/colors/anchors and heading subpaths. Keep unknown keys where supported; refuse editing unknown node types rather than stripping them. |
| UI | Lazy React Flow (`@xyflow/react` core, not Pro examples), pan/zoom, accessible selection, snap, move/resize, connect, group and undo. One plain JSON document is source of truth, not React Flow snapshots. File nodes share embed resolver; external URL cards are inert labels until explicit open, no remote thumbnails/iframes. |
| Persistence | Atomic whole-board save via both hosts with base revision and conflict handling; retain viewport separately, never inject private app state in exports. `.canvas` disabled is no startup impact. |
| Risk | Lost node order, dangling edges, stale anchors, unbounded canvas JSON, repeated writes during drag. Validate imported and exported graph; commit one model transaction per gesture. |
| Accept | Official `sample.canvas` and mixed fixture round-trip Omarkie ↔ Obsidian. Compare IDs/order/geometry/subpath/colors/edges/unknown fields, not indentation. Test cancellation, keyboard movement/undo, root containment, invalid/dangling references, external edit during dirty board; no network for link cards. |
| Reuse | JSON Canvas spec/sample and React Flow. Advanced Canvas's portals/alignment are ideas only. Excalidraw MIT component is a separate sketching option; the Excalidraw Obsidian plugin is AGPL, not its source supplier. |

## 4b. Papercut board

| Field | Plan |
|---|---|
| Value | Drag a selected excerpt from course notes into a board, group with evidence or questions, return to the source fast. |
| Reference | Obsidian Canvas groups and file cards; Advanced Canvas alignment/portals as behavior. Learning design asked for paper-like clipping, grid alignment and a tutor alongside. |
| Route | Learning rail command opens a JSON Canvas board. Start with explicit clip selection as copied text + source link and live heading-as-card; label which is a snapshot. Drag/snap/group/connect, keyboard equivalent. Use existing Learning anchor/link conventions and board model; no second editor or board file type. Open source in note pane. |
| Tutor | Keep user-triggered existing Tutor actions and status. Authorize selected clip(s) only; preview intended context; neither board loading nor grouping invokes Tutor. Do not embed Tutor state in exchanged `.canvas`. |
| Risk | Selection drift, accidental quote modifications or sending notes to a configured provider. Keep snapshot immutable unless explicitly edited; if anchor no longer resolves show source-moved state. |
| Accept | Clip ES/CA synthetic module passage, move across grid and group, connect evidence card, reopen board, jump to source, undo move; snapshot remains unchanged after note edit while live heading card updates. Restored board opens in Obsidian and automatic egress is zero. |
| Reuse | Same React Flow and Canvas seam. Spaced Repetition MIT card syntax/scheduler is optional Learning interchange only after comparing `src/flashcard-schedule.ts`; don't duplicate schedules or silently rewrite review state. |

## 5. Plugin compatibility

| Field | Plan |
|---|---|
| Feasibility | Some plugins can be ported from source. Arbitrary unmodified `.obsidian/plugins/*/main.js` is not supported; identical API names don't reproduce the Obsidian host. |
| Value | Pick concrete study affordances such as importing flashcards or a DQL view without installing a second note app. |
| Reference | [Obsidian API declarations](https://github.com/obsidianmd/obsidian-api) and [sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin). Omarkie already ships curated Typora ports plus **trusted**, not sandboxed, locals (`docs/plugins.md:29–47`); don't reuse that permission model for foreign plugins. |
| Route A | Port audited pure Dataview/Spaced Repetition slices as first-party modules. Use existing editor transactions and renderer. Ports are bundled disabled/on-demand when optional. No marketplace, auto-discovery, dynamic downloaded code or imported vault plugin settings. |
| Route B | Only with two real port consumers: explicit narrow `Plugin`/`Component` lifecycle (`onload`, `onunload`, `registerEvent`, `registerDomEvent`, cleanup), `addCommand`, per-plugin `loadData`/`saveData`, vault `getMarkdownFiles`/`cachedRead`, minimal `TFile` and `metadataCache.getFileCache`, file-change events, safe declarative Markdown block rendering. Use opaque vault-scoped handles, typed request/reply and a separate execution boundary for anything not reviewed as first-party. |
| Exclusions | No `requestUrl`, `Vault.adapter`, Node/shell, private workspace internals, global `App`, arbitrary `WorkspaceLeaf`/DOM access, CSS injection, Obsidian prototype helpers or CodeMirror extensions in initial contract. Deny unsupported calls clearly. Scoped write commands, settings UI and editor integrations need separate evidence/capability design. |
| Trials | Official sample as a declaration/behavior fixture, not an arbitrary binary loader. Select one small local-only plugin feature per port; keep Templater's JS/shell and Excalidraw's host internals out; native templates can be plain snippets. |
| Risk | Users infer marketplace/security parity; plugins retain timers/listeners or write after unload. Untrusted isolation, network denial and consent cannot be retrofitted by a compatibility shim. |
| Accept | Port imports synthetic files and runs a visible command; capabilities reject out-of-scope read/write/network, events stop on disable, removing plugin leaves notes intact, and plugin code doesn't run before first paint. Confirm no Obsidian installed/required. |

## 6. Mobile and sync

| Option | Scope | Verdict |
|---|---|---|
| Existing folder sync | Omarkie edits ordinary folder; one external transport. Syncthing for Linux/desktop peers; Android requires a separate maintained client. [No official iOS client](https://docs.syncthing.net/users/faq.html#is-there-an-ios-client). | First: document and prove with synthetic desktop vaults. Explicit peers, versioning/backups; no sync of app caches, private settings or plugin execution. |
| Existing Obsidian mobile | Optional companion on formats it supports; [Obsidian Sync/iCloud limitations](https://obsidian.md/help/sync-notes) and platform providers apply. | Practical interim for non-sensitive study data. Never assume Omarkie can sign into Obsidian Sync or that iCloud Drive gives dependable Linux+iOS round-trip. No paid service required by Omarkie. |
| PWA companion | Reuse TS renderer and browser host in `src/host.ts`; offline read/search and deliberate import/export, then scoped local editing if platform supports it. | Cheap touch UX and offline proof. No durable arbitrary iOS vault access assumption; do not label as full vault sync. |
| Capacitor shell | Existing React editor + native file picker on supplied URI/security-scoped roots, first Android/Linux companion then iOS feasibility. [FS docs](https://capacitorjs.com/docs/apis/filesystem): Android Documents restrictions, iOS file-sharing and privacy manifest. | After PWA/file-access spike. Prove picker persistence, scoped filesystem and suspend/resume before app store or service plans. |
| Self-hosted replication | LiveSync uses CouchDB/object storage or WebRTC + signaling. Source portable in principle; deployed backend and host changes are large. | Defer. Only if external folder sync and native access fail real user workflows; no hosted account or anonymous discovery by default. |

| Field | Plan |
|---|---|
| Value | Read lecture notes offline on a phone; resume desktop work without losing edits. |
| Route | Separate transport from editor. First ship interoperable directory semantics; handle changes via existing Electron/Swift workspace/store boundary. Watch external revisions, preserve dirty drafts and conflict copies, surface a 2-version compare; no timestamp-only last-writer-wins. |
| Risk | Background suspension, partial sync, provider duplicates, case/path mismatch, file-provider eviction, attachment arrival order, cloud duplication/deletion. Never sync an active patient vault. No second sync engine on same folder. |
| Accept | Two isolated clients edit Markdown concurrently offline, rename one note, update one `.base`, move `.canvas` and copy a photo; reconnect and resolve without silent loss. Delete propagation is recoverable; hashes converge; app never uploads by itself. Mobile fixture reopens offline after suspend, no lost draft or phantom mount. Restore from a versioned copy; sync ≠ backup. |

## Reuse and license evidence

Actual license text read via `gh-axi api /repos/<owner>/<repo>/license` (base64 decoded). **Activity** = latest default-branch commit date from `/commits?per_page=1`, not push or release. **Size** = GitHub repo `size` in KiB, includes history, not installed bundle. Source/README spot checks below: **not** an egress audit and absence in inspected files is not proof. Links pin the license to the observed head except libvips (transitive license reference). Research snapshot 2026-11-24.

### Select to prototype

| Repo | Actual license | Activity · KiB | Egress evidence and verdict |
|---|---|---:|---|
| [Foam](https://github.com/foambubble/foam) | [MIT text + third-party notices](https://github.com/foambubble/foam/blob/f517abedfbd16af42166c7ade758e05566d530e0/LICENSE); GitHub label `NOASSERTION` | 2026-11-24 · 64,495 | [Embed rule](https://github.com/foambubble/foam/blob/f517abedfbd16af42166c7ade758e05566d530e0/packages/foam-vscode/src/vscode/features/preview/wikilink-embed.ts) injects renderer/context. [Usage telemetry](https://github.com/foambubble/foam/blob/f517abedfbd16af42166c7ade758e05566d530e0/docs/user/tools/telemetry.md) in CLI/MCP/VS Code. MIT excerpt possible with notices; no CLI/host or telemetry. Prefer existing parser/resolver. |
| [Dataview](https://github.com/blacksmithgu/obsidian-dataview) | [MIT](https://github.com/blacksmithgu/obsidian-dataview/blob/5ad0994ff384cbb797de382e7edff2388141b73a/LICENSE.txt) | 2025-04-08 · 3,583 | [Data index](https://github.com/blacksmithgu/obsidian-dataview/blob/5ad0994ff384cbb797de382e7edff2388141b73a/src/data-index/index.ts#L349) fetches remote/file CSV; JS and Obsidian APIs in `src/main.ts`. No telemetry found in inspected entry points. Vendoring MIT query/parser/types allowed with notice; remove fetch branch and JS, don't vendor host/index. Older activity increases maintenance risk. |
| [JSON Canvas](https://github.com/obsidianmd/jsoncanvas) | [MIT](https://github.com/obsidianmd/jsoncanvas/blob/456f843cb293df4f4ab1763e22ccb46a80b307c8/LICENSE) | 2026-07-24 · 101 | Static [spec/sample](https://github.com/obsidianmd/jsoncanvas/tree/456f843cb293df4f4ab1763e22ccb46a80b307c8); no runtime. Link spec; copy sample fixture with notice. Link-node URLs are data, not automatic fetch. |
| [xyflow](https://github.com/xyflow/xyflow) | [MIT](https://github.com/xyflow/xyflow/blob/9635a064f9d44cc10c460e3a0c9ca20ad0852450/LICENSE) | 2026-11-23 · 47,442 | No transport in inspected core exports; docs badges/website are not runtime. Adopt only `@xyflow/react` after package/lockfile and offline smoke; exclude Pro-only examples/assets. |
| [MarkText](https://github.com/marktext/marktext) | [MIT](https://github.com/marktext/marktext/blob/95a14e5c9b3049c465eeb8b01ac94bb7678cc845/LICENSE) | 2026-11-23 · 94,957 | Desktop contains update surface; [Muya drag bar](https://github.com/marktext/marktext/blob/95a14e5c9b3049c465eeb8b01ac94bb7678cc845/packages/muya/src/ui/tableDragBar/index.ts) is local UI in sampled source. Port no whole editor; MIT reuse limited to standalone code if warranted. |
| [Typora community plugins](https://github.com/obgnail/typora_plugin) | [MIT](https://github.com/obgnail/typora_plugin/blob/36e8c2d934d996af5dd4b722228af706702f882c/LICENSE) | 2026-11-24 · 62,249 | [Updater](https://github.com/obgnail/typora_plugin/blob/36e8c2d934d996af5dd4b722228af706702f882c/plugin/updater.js) calls GitHub; sampled resize plugin has no egress hit. Reuse only isolated interaction logic with notice; keep existing pinned ports intact. |

### Reuse existing dependencies or isolate an optional port

| Repo | Actual license | Activity · KiB | Egress evidence and verdict |
|---|---|---:|---|
| [markdown-it](https://github.com/markdown-it/markdown-it) | [MIT](https://github.com/markdown-it/markdown-it/blob/a8c00d474ec9b304fad9b71c16d6fa8b4909279e/LICENSE) | 2026-10-16 · 4,426 | Local smartquotes/replacements; no network in inspected rule. Use pinned `15.0.3`; no vendoring/upgrade required. |
| [Electron](https://github.com/electron/electron) | [MIT](https://github.com/electron/electron/blob/383640f65bab2ff5ae8e7d1efbe28dd333cc17d9/LICENSE) | 2026-11-24 · 237,739 | `capturePage` snapshots pixels, not a network operation; page itself can fetch unless isolated. Use existing runtime/version, not a new dependency. Electron's third-party notices still apply to its distribution. |
| [sharp](https://github.com/lovell/sharp) | [Apache-2.0](https://github.com/lovell/sharp/blob/eb94f150f494ee931aa9d301470952e20ffb5d99/LICENSE); binary includes [libvips LGPL 2.1 text](https://github.com/libvips/libvips/blob/master/LICENSE) | 2026-11-24 · 60,631 | Local decode API; npm optional platform binaries/install fetches, distinct from runtime. No core port; benchmark existing dev dep before an optional packaged worker. Review notices, redistribution and exact transitive binary licenses first. |
| [Obsidian Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition) | [MIT](https://github.com/st3v3nmw/obsidian-spaced-repetition/blob/298c19f699db4f66eb38c1775bfc7752d7c5963e/LICENSE) | 2026-11-16 · 12,557 | Main loads local plugin data; README support badge is remote, not evidence of runtime egress. No egress hit in sampled main. MIT pure parsing/scheduling import possible; separate state semantics, no UI clone. |
| [Obsidian API](https://github.com/obsidianmd/obsidian-api) + [sample](https://github.com/obsidianmd/obsidian-sample-plugin) | [MIT declarations](https://github.com/obsidianmd/obsidian-api/blob/737629a51f6b4d30f8336fa3d38f3df006e322d4/LICENSE.md) / [0BSD permission text](https://github.com/obsidianmd/obsidian-sample-plugin/blob/07ceb81d1fb3384af611ebf665a1ec42a7e5926d/LICENSE) | 2026-11-19 · 468 / 2026-08-02 · 224 | API declarations aren't host runtime; `requestUrl` is an API capability, not telemetry. Use types/fixture, exclude sample release tooling and network capability. |
| [Excalidraw upstream](https://github.com/excalidraw/excalidraw) | [MIT](https://github.com/excalidraw/excalidraw/blob/eaa7fa32a6645ae9da57eda548e838d0e2a024a1/LICENSE) | 2026-11-24 · 108,413 | [Package tracking](https://github.com/excalidraw/excalidraw/blob/eaa7fa32a6645ae9da57eda548e838d0e2a024a1/packages/excalidraw/analytics.ts) gated by env; demo has Sentry/collab, external assets need review. Defer drawing; if needed adopt stripped package with self-hosted fonts, no analytics/cloud embeds. Not a `.canvas` editor. |

### Transport candidates and no-copy boundaries

| Repo | Actual license | Activity · KiB | Egress evidence and verdict |
|---|---|---:|---|
| [Syncthing](https://github.com/syncthing/syncthing) | [MPL-2.0](https://github.com/syncthing/syncthing/blob/992ae894a44d8831bc92e002f68b4f20e5735117/LICENSE) | 2026-11-23 · 127,958 | [TLS peers, public discovery/relays, opt-in usage reports, update checks](https://docs.syncthing.net/users/security.html). Use separately; explicit peers, telemetry off, discovery/relay off for controlled network, keep normal updates. No copying MPL-covered files as MIT-only; MPL compatibility is file-level, not GPL. |
| [Capacitor](https://github.com/ionic-team/capacitor) | [MIT](https://github.com/ionic-team/capacitor/blob/82b01fddf3e04417c1e2ad2ca1312c736ed3fc8f/LICENSE) | 2026-11-24 · 76,761 | [CLI telemetry implementation](https://github.com/ionic-team/capacitor/blob/82b01fddf3e04417c1e2ad2ca1312c736ed3fc8f/cli/src/telemetry.ts); build/dependency traffic is separate. Runtime shell may be reused with native plugin audit; omit CLI from runtime and disable usage reporting in installed build CLI. |
| [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync) | [MIT](https://github.com/vrtmrz/obsidian-livesync/blob/70899e2fd44277e564173d2c45ee7fde6f499185/LICENSE) | 2026-11-22 · 22,508 | README documents CouchDB, S3 and WebRTC signaling. Intended egress; telemetry not cleared. Port protocol/storage portions only after dependency/host review, encrypted sync and two-device conflict proof. Don't vendor whole plugin. |
| [Advanced Canvas](https://github.com/Developer-Mike/obsidian-advanced-canvas) | [GPL-3.0](https://github.com/Developer-Mike/obsidian-advanced-canvas/blob/54c914d5fd76fadc98179373f03b174326cac4de/LICENSE) | 2026-11-20 · 137,322 | Patches private Obsidian Canvas; README has external images/download links, no egress hit in sampled entry. Ideas only (grouping, alignment, portals). |
| [Obsidian Excalidraw plugin](https://github.com/zsviczian/obsidian-excalidraw-plugin) | [AGPL-3.0](https://github.com/zsviczian/obsidian-excalidraw-plugin/blob/198b85d53a2af0df63380cbda070adac14fdc4ec/LICENSE) | 2026-11-22 · 96,023 | README discloses opt-in OCR, Ko-fi asset and on-demand GitHub CJK fonts. Ideas only. Separate MIT Excalidraw project above. |
| [Templater](https://github.com/SilentVoid13/Templater) | [AGPL-3.0](https://github.com/SilentVoid13/Templater/blob/006dc61f64902dc9c72cad15c26b988576339719/LICENSE.TXT) | 2026-11-09 · 10,892 | README explicitly supports arbitrary JS and OS commands: runtime behavior depends on template. Ideas only; plain snippet substitution, no JS/shell bridge. |
| [Zettlr](https://github.com/Zettlr/Zettlr) | [GPL-3.0](https://github.com/Zettlr/Zettlr/blob/c6ca54a9cc7a729d7af291af4f0bcb3411b36798/LICENSE) | 2026-11-22 · 157,033 | [Update provider](https://github.com/Zettlr/Zettlr/blob/c6ca54a9cc7a729d7af291af4f0bcb3411b36798/source/app/service-providers/updates/index.ts) calls releases API/download; [publisher says no app analytics collection](https://www.zettlr.com/privacy). Behavior only, including visual table editor. |
| [Obsidian core](https://obsidian.md/) · [Typora](https://typora.io/) | Closed application code | n/a | Core Canvas, Bases, embeds, and Typora UI: behavior/docs only. No copying bundles or assets. Obsidian Sync is a separate service, not a reusable transport. |

## Adoption gate for every upstream

1. Pin reviewed revision/package and inventory adopted files, assets, transitive dependencies and per-file licenses. Keep copyright and notices; Apache `NOTICE` if present, mark modified files as required. Document any binary redistribution terms.
2. Fleet security review before copying. Inspect install scripts, dynamic loading, external URLs, sync/cloud data flow, credentials/path boundary, update behavior, runtime and transitive dependencies.
3. Remove telemetry, analytics, crash senders and nonfunctional phone-home **from adopted code**, not a default-off switch. For separately installed tools, set and check telemetry opt-out; preserve authorized functional transport and normal self-updates.
4. Observe DNS/HTTP/socket egress in clean isolated profile: cold launch, default use, feature activation, disabled states and export. Fail unexpected destinations; record approved functional endpoints. Test synthetic data only.
5. Record provenance, port deltas, test evidence and update owner. No adoption, install or telemetry audit performed by this scout.

## Logo decision

**Margin selected.** Firstmate relayed the captain's “whatever logo u prefer”; choose Margin for its read at 16 px. Native icon: Tokyo Night. Browser favicon: Tokyo Night or Flexoki by OS preference.

Planning defaults, not separate holds: embeds first; `.base` table before DQL; curated ports over a marketplace; external sync before first-party transport. Revisit only if a specific vault/phone workflow changes the order.
