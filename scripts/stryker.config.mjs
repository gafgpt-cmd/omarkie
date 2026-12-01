import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const mutate = [
  "shared/*.{mjs,cjs,ts}",
  "!shared/i18n.mjs",
  "!shared/plugin-module.mjs",
  "!shared/tutor-bridge.cjs",
  "!shared/tts.mjs",
  "src/{characters,clean-converted,commands,flashcard-schedule,flashcards,speech-playback}.ts",
  "src/glass/{arrow-model,review-plan,timeline-model,voice-model}.ts",
  "src/components/fold/{drag,estudio-study,recall}.ts",
];
export const testFiles = [
  "tests/{core-properties,bases,bubble-context,bubble-image-names,calc-input-key-mcg,canvas-subpath-nesting,clean-converted,commands,element-model,element-swap,embeds,estudio-study,flashcards}.test.mjs",
  "tests/{fold-ask,fold-cache,fold-check,fold-course,fold-edition,fold-format,fold-growth,fold-patient,fold-personal,fold-project,fold-slides,fold-strip,fold-text,fold-topic,fold-units,fold-verify,fold-recall,fold-recall-gradable,fold-drag}.test.mjs",
  "tests/{fold-check-format-nesting,fold-edition-never-clause,fold-estudio-dropped-bullet,fold-estudio-never-separator,fold-export-language,fold-export-never-without-reason,fold-project-comparison-signs,fold-study-text,fold-verify-retrieval-date}.test.mjs",
  "tests/{glass-cards,glass-clips,glass-core-notes,glass-export,glass-gestures,glass-images,glass-ink,glass-labels,glass-layers,glass-marks,glass-moves,glass-scrub,glass-snap,glass-sticky,glass-timeline,glass-timeline-clock-tenths,glass-visual,incremental-reading,json-canvas,reading-collector,review-plan,speech-playback,srs-core,study-sections,voice}.test.mjs",
  "tests/{element-table-ragged-rows,element-table-in-container,element-image-destination,glass-image-display-size,glass-timeline-layer-count,frontmatter-empty-property,srs-cloze-large-number}.test.mjs",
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
  concurrency: 1,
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
