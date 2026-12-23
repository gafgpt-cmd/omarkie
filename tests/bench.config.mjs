import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "playwright/test";
import { builtInThemes } from "../src/themes.ts";
import approval from "./visual-baselines/approval.json" with { type: "json" };

export const repository = fileURLToPath(new URL("../", import.meta.url));
export const references = fileURLToPath(new URL("./visual-baselines/", import.meta.url));
export const evidence = path.resolve(process.env.OMARKIE_BENCH_DIR ?? path.join(os.tmpdir(), "omarkie-visual-bench"));
export const updating = process.env.OMARKIE_VISUAL_UPDATE === "1";
export const proofOnly = process.env.OMARKIE_VISUAL_PROOF_ONLY === "1";
assert.ok(!(proofOnly && updating), "Measurement-only proof mode cannot update visual references");
export function outsideCheckout(directory) {
  const relative = path.relative(repository, directory);
  assert.ok(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "Visual artifacts must be outside the checkout: set OMARKIE_BENCH_DIR");
  return directory;
}
outsideCheckout(evidence);
let ancestor = evidence;
while (!existsSync(ancestor)) ancestor = path.dirname(ancestor);
outsideCheckout(realpathSync(ancestor));
export const variants = ["en", "es"].flatMap(language => builtInThemes.flatMap(theme =>
  [1440, 720].flatMap(width => [1, 2].map(zoom => ({
    name: `${language}-${theme.id}-${width}-${zoom * 100}`,
    metadata: { language, theme: theme.id, dark: theme.dark, width, height: 900, zoom },
  })))));
// Comparison runs only variants holding a captain-approved reference; capture and proof modes keep the full matrix.
const approvedVariants = new Set(Object.keys(approval.approved).map(key => key.split("/")[0]));

export default defineConfig({
  testDir: fileURLToPath(new URL("./", import.meta.url)),
  testMatch: "visual-bench.spec.mjs",
  outputDir: path.join(evidence, "results"),
  metadata: { purpose: proofOnly ? "measurement-only; no visual-regression pass" : "visual-regression", canonicalRuntime: "tests/visual-runtime.json" },
  snapshotPathTemplate: `${references}/{projectName}/{arg}{ext}`,
  updateSnapshots: updating ? "all" : "none",
  // Playwright shards whole serial groups; with one approved variant that is one group, so shard 1 ran every flow. Flows are independent launches, and workers: 1 keeps them sequential inside a shard.
  fullyParallel: true,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 240_000,
  expect: { timeout: 10_000, toMatchSnapshot: { threshold: 0, maxDiffPixels: 0 } },
  reporter: [["line"], ["json", { outputFile: path.join(evidence, "report.json") }],
    ["html", { outputFolder: path.join(evidence, "report"), open: "never" }]],
  projects: updating || proofOnly ? variants : variants.filter(variant => approvedVariants.has(variant.name)),
});
