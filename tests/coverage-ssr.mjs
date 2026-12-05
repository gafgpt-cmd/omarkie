import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ESModulesEvaluator, ssrDynamicImportKey, ssrExportAllKey, ssrExportNameKey, ssrImportKey, ssrImportMetaKey, ssrModuleExportsKey } from "vite/module-runner";

// Vite's SSR runner evaluates a transformed copy of each module through the AsyncFunction constructor, which V8
// reports under the module's bare path. Keep the exact script text V8 compiled so coverage can remap it through the
// source map Vite inlines into that text.
const directory = process.env.OMARKIE_SSR_SOURCES;
if (!directory) throw new Error("Run through scripts/coverage.mjs to capture SSR module sources");
mkdirSync(directory, { recursive: true });
const parameters = [ssrModuleExportsKey, ssrImportMetaKey, ssrImportKey, ssrDynamicImportKey, ssrExportAllKey, ssrExportNameKey].join(",");
const run = ESModulesEvaluator.prototype.runInlinedModule;
ESModulesEvaluator.prototype.runInlinedModule = function (context, code) {
  const source = `(async function anonymous(${parameters}\n) {\n"use strict";\n${code}\n})`;
  writeFileSync(path.join(directory, `${createHash("sha256").update(source).digest("hex")}.js`), source);
  return run.call(this, context, code);
};
