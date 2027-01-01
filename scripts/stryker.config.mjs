import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
const mutate = [
  "shared/*.{mjs,cjs,ts}",
  "!shared/i18n.mjs",
  "!shared/plugin-module.mjs",
  "!shared/tutor-bridge.cjs",
  "!shared/tts.mjs",
  "src/{characters,clean-converted,commands,flashcard-schedule,flashcards,speech-playback}.ts",
  "src/glass/{arrow-model,review-plan,timeline-model,voice-model}.ts",
  "src/components/fold/{drag,estudio-study,recall}.ts",
];
// A mutant's tests run in this order until one fails, so the files that catch nearly every fold-check mutant come first.
const testFiles = [
  "tests/{fold-check-words,fold-check,fold-check-ca,fold-check-temporal,fold-check-format-nesting}.test.mjs",
  "tests/{core-properties,background,base-edit,bases,bubble-context,bubble-image-names,calc-input-key-mcg,canvas-subpath-nesting,characters,clean-converted,commands,commons-licence-version,concepts,document-workflows,element-model,element-swap,embeds,estudio-study,flashcards,folder-sync-conflicts,grammar,leech-rescue,papercut,parser-context,payload,project-export,reading-store,source-lines,study-canvas,study-panels-regressions,table-backslash-pipe-cells,tutor-citations}.test.mjs",
  "tests/{fold-ask,fold-cache,fold-choice,fold-course,fold-edition,fold-estudio,fold-export,fold-format,fold-glass-marks,fold-growth,fold-ladder,fold-morph,fold-morph-extra,fold-patient,fold-personal,fold-project,fold-route,fold-row,fold-slides,fold-strip,fold-text,fold-topic,fold-units,fold-verify,fold-recall,fold-recall-gradable,fold-drag,fold-view-regressions}.test.mjs",
  "tests/{fold-check-limits,fold-density-regressions,fold-edition-never-clause,fold-estudio-dropped-bullet,fold-estudio-never-separator,fold-estudio-regressions,fold-export-language,fold-export-never-without-reason,fold-project-comparison-signs,fold-study-text,fold-verify-retrieval-date}.test.mjs",
  "tests/{glass-cards,glass-clips,glass-core-notes,glass-export,glass-export-callout-text,glass-export-percent-link,glass-gestures,glass-image-type-sniff,glass-images,glass-ink,glass-labels,glass-layers,glass-live-cards,glass-marks,glass-merge,glass-merge-links,glass-moves,glass-moves-partial-folder,glass-scrub,glass-snap,glass-sticky,glass-timeline,glass-timeline-clock-tenths,glass-visual,incremental-reading,json-canvas,reading-collector,reference-boundaries,reference-consumers,reference-invariants,reference-style,review-plan,speech-playback,srs-core,study-sections,voice}.test.mjs",
  "tests/{element-table-ragged-rows,element-table-in-container,element-image-destination,glass-image-display-size,glass-timeline-layer-count,frontmatter-empty-property,srs-cloze-large-number}.test.mjs",
  "tests/{anki,asset-url-malformed-escape,board-hatch,bughunt-core,clear-format-nested-marks,conversion,deck-queue,explode,fold-estudio-renderer,fold-fixtures,fold-service,generate-b3,git-sync,glass-anchor,glass-bubble-thread-keeps,glass-history,glass-import-keeps-note-record,glass-journal-names-stay-in-store,glass-journal,glass-note-writes,glass-offline-merge,glass-scale,glass-storage,glass-swap-egress,glass-sync}.test.mjs",
  "tests/{image-destinations,image-sizes,ink-links,kernel,languages,local-media,locale-leaks,one-capture,photo-previews,plugin-sections,plugin-window,plugins,privacy,smart-punctuation,vault-rendering,workflow-boundaries}.test.mjs",
];

export function outsideCheckout(directory) {
  const resolved = path.resolve(directory);
  const relative = path.relative(root, resolved);
  assert(relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative), "Mutation artifacts and sandboxes must be outside the checkout");
  const checkout = path.relative(resolved, root);
  assert(checkout.startsWith(`..${path.sep}`) || checkout === ".." || path.isAbsolute(checkout), "Mutation directory must not contain the checkout");
  return resolved;
}

const checkoutId = createHash("sha256").update(root).digest("hex").slice(0, 12);
export const artifacts = outsideCheckout(process.env.OM_MUTATION_ARTIFACT_DIR || path.join(tmpdir(), "omarkie-mutation", checkoutId));
// The Stryker parent holds every mutated file; 256 MB ran out on an 89-file PR scan.
export const heapMB = 2048;

const cpus = availableParallelism();
const defaultConcurrency = cpus <= 2 ? cpus : Math.min(4, cpus - 1);
const concurrency = Math.max(1, Math.min(4, Number(process.env.OM_MUTATION_CONCURRENCY) || defaultConcurrency));

export default {
  $schema: "../node_modules/@stryker-mutator/core/schema/stryker-schema.json",
  mutate,
  testRunner: "tap",
  plugins: ["@stryker-mutator/tap-runner"],
  tap: {
    testFiles,
    nodeArgs: ["--max-old-space-size=256", "--test-reporter=tap", "--import", "./tests/setup-language.mjs", "-r", "{{hookFile}}", "{{testFile}}"],
    forceBail: true,
  },
  coverageAnalysis: "perTest",
  // Minutes. The initial run takes about 2-3 min on an idle machine; on a loaded one it passed Stryker's
  // 5-minute default and failed the whole run with "Initial test run timed out!". 30 leaves 10x headroom.
  dryRunTimeoutMinutes: 30,
  concurrency,
  testRunnerNodeArgs: ["--max-old-space-size=256"],
  cleanTempDir: false,
  tempDirName: path.join(artifacts, "sandboxes"),
  incremental: true,
  incrementalFile: path.join(artifacts, "cache", "incremental.json"),
  reporters: ["clear-text", "json"],
  jsonReporter: { fileName: path.join(artifacts, "mutation.json") },
  clearTextReporter: { allowColor: false, allowEmojis: false, reportMutants: true, reportScoreTable: true, skipFull: false },
  fileLogLevel: "off",
  ignorePatterns: ["dist/**", "release/**", "coverage/**", "tests/visual-baselines/**"],
};
