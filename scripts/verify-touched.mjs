#!/usr/bin/env node
// Targeted local verify (`npm run verify -- --changed <ref>`): the `verify:steps` chain (locales, tsc, vite build, unit)
// plus every verify step the diff against the merge base reaches. Broad regression stays on CI (`npm run verify` shards).
// A step is reached when a touched file is named in its command, sits in its suite's local import closure,
// is mentioned by a file of that closure (fixtures), or shares the suite's area (`glass-sticky-desktop` -> `glass`);
// an app module no step reaches climbs its importers to the nearest ones that map.
// A touched runtime file still unreached (App.tsx, electron/main.mjs) or a dependency change cannot be mapped: the whole plan runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifySteps } from "./verify-steps.mjs";

// Tooling, docs and unit tests: the core steps (and lint) own them; they never force the full plan.
const CORE_OWNED = [/^(docs|design|skills|\.github|scripts|tests)\//, /\.md$/i, /^\.[^/]+$/];
// Script chains and dependencies reach every step.
const UNMAPPABLE = /^package(?:-lock)?\.json$/;

const IMPORT = /\b(?:import|export)\b[^'"]*?\bfrom\s+['"](\.[^'"]+\.m?js)['"]|\bimport\s*\(?\s*['"](\.[^'"]+\.m?js)['"]/g;

function stepFiles(command) {
  return [...new Set(command.match(/\btests\/[^\s'"]+\.m?js\b/g) ?? [])].filter(file => file !== "tests/setup-language.mjs");
}

// Repo-relative local import closure of `files`, kept inside `within` (repo-relative directory prefixes).
function importClosure(files, root, within = [""]) {
  const seen = new Set(), queue = [];
  const add = file => {
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (!seen.has(relative) && within.some(prefix => relative.startsWith(prefix)) && existsSync(file)) { seen.add(relative); queue.push(file); }
  };
  for (const file of files) add(path.resolve(root, file));
  while (queue.length) {
    const file = queue.pop();
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) add(path.resolve(path.dirname(file), match[1] ?? match[2]));
  }
  return [...seen];
}

// Singular lowercase words: `GlassBubbles.tsx` -> glass, bubble, tsx.
const tokens = file => file.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(word => word.replace(/(?<=..)s$/, ""));
const area = file => tokens(path.basename(file).replace(/\.m?js$/, ""))[0];

// App source dirs whose relative imports form the reverse graph a touched module climbs to reach a mapped importer.
const SOURCE_DIRS = ["src", "electron", "shared", "web"];
const SOURCE_FILE = /\.(?:[cm]?js|tsx?)$/;
const SPECIFIER = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const RESOLVE = ["", ".ts", ".tsx", ".mjs", ".js", ".cjs", "/index.ts", "/index.tsx"];

// Repo-relative importer lists keyed by the imported repo-relative file.
function sourceImporters(root) {
  const importers = new Map();
  for (const dir of SOURCE_DIRS.filter(dir => existsSync(path.join(root, dir)))) {
    for (const entry of readdirSync(path.join(root, dir), { recursive: true }).map(String).filter(entry => SOURCE_FILE.test(entry))) {
      const file = path.posix.join(dir, entry.split(path.sep).join("/"));
      for (const match of readFileSync(path.join(root, file), "utf8").matchAll(SPECIFIER)) {
        const target = path.posix.join(path.posix.dirname(file), match[1]);
        const resolved = RESOLVE.map(suffix => target + suffix).find(candidate => existsSync(path.join(root, candidate)) && statSync(path.join(root, candidate)).isFile());
        if (resolved) importers.set(resolved, [...(importers.get(resolved) ?? []), file]);
      }
    }
  }
  return importers;
}

// `steps`: the full verify plan; `core`: steps that always run; `files`: touched repo-relative paths;
// `read(file)`: file text or undefined; `closure(files)`: repo-relative import closure;
// `importers(file)`: repo-relative app files importing `file`.
function touchedPlan({ steps, core, files, read, closure, importers = () => [] }) {
  const selected = new Set(core), unmapped = [];
  const suites = steps.filter(step => !core.includes(step)).map(step => {
    const owned = stepFiles(step);
    const reached = closure(owned);
    return { step, areas: new Set(owned.map(area)), reached: new Set(reached), texts: reached.map(file => read(file) ?? "") };
  });
  const coreOwned = file => CORE_OWNED.some(pattern => pattern.test(file));
  const direct = file => {
    const manifest = /^scripts\/verify-durations\/[^/]+\.json$/.test(file) ? read(file) : undefined;
    const manifestCommand = manifest === undefined ? undefined : JSON.parse(manifest).command;
    const fileTokens = new Set(tokens(file)), base = path.basename(file);
    return suites.filter(({ step, areas, reached, texts }) => step === manifestCommand || step.split(/\s+/).includes(file) || reached.has(file)
      || (file.startsWith("tests/") && texts.some(text => text.includes(base)))
      || (!coreOwned(file) && [...areas].some(name => fileTokens.has(name))));
  };
  for (const file of files) {
    if (UNMAPPABLE.test(file)) { unmapped.push(file); continue; }
    // Breadth-first up the importers; a mapped importer ends its branch.
    const hits = [], seen = new Set([file]);
    for (let level = [file]; level.length && !coreOwned(file);) {
      const next = [];
      for (const current of level) {
        const found = direct(current);
        if (found.length) hits.push(...found);
        else for (const parent of importers(current)) if (!seen.has(parent)) { seen.add(parent); next.push(parent); }
      }
      level = next;
    }
    if (coreOwned(file)) hits.push(...direct(file));
    for (const { step } of hits) selected.add(step);
    if (!hits.length && !coreOwned(file)) unmapped.push(file);
  }
  return { steps: unmapped.length ? steps : steps.filter(step => selected.has(step)), unmapped };
}

export function touchedFiles(root, ref) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const base = git("merge-base", ref, "HEAD").trim();
  const listed = git("diff", "--name-only", "--no-renames", "-z", base) + git("ls-files", "--others", "--exclude-standard", "-z");
  return { base, files: [...new Set(listed.split("\0").filter(Boolean))].sort() };
}

// Plan for `verify.mjs --changed <ref>`; an unknown ref or a git failure runs the full plan.
export function changedPlan(root, scripts, steps, ref) {
  let touched;
  try { touched = touchedFiles(root, ref); } catch (error) {
    return { steps, note: `verify --changed ${ref}: no merge base (${String(error.message).split("\n")[0]}); running the full plan` };
  }
  const read = file => { const absolute = path.join(root, file); return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined; };
  const graph = sourceImporters(root);
  const plan = touchedPlan({ steps, core: verifySteps(scripts), files: touched.files, read, closure: files => importClosure(files, root), importers: file => graph.get(file) ?? [] });
  const head = `verify --changed ${ref} (base ${touched.base.slice(0, 12)}): ${touched.files.length} touched files`;
  return {
    steps: plan.steps,
    note: plan.unmapped.length
      ? `${head}; unmapped ${plan.unmapped.slice(0, 5).join(", ")}${plan.unmapped.length > 5 ? ", ..." : ""}: running the full plan`
      : `${head}; ${plan.steps.length} of ${steps.length} steps`,
  };
}

function selfTest() {
  const core = ["node scripts/locales.mjs", "tsc -b", "unit"];
  const steps = [...core, "node tests/glass-sticky-desktop.mjs", "node tests/fold-view-desktop.mjs", "node tests/menu-file-desktop.mjs", "node --import ./tests/setup-language.mjs --test tests/fold-perf.mjs"];
  const sources = {
    "tests/fold-view-desktop.mjs": 'const doc = "fixtures/lecture.md";',
    "scripts/verify-durations/menu-file-desktop.json": '{ "command": "node tests/menu-file-desktop.mjs" }',
  };
  const imports = { "tests/glass-sticky-desktop.mjs": ["tests/electron-shell.mjs"], "tests/fold-perf.mjs": ["shared/fold.mjs"] };
  const closure = files => files.flatMap(file => [file, ...(imports[file] ?? [])]);
  const parents = { "src/components/Arrow.tsx": ["src/components/StickyLayer.tsx", "src/App.tsx"], "src/components/StickyLayer.tsx": ["src/components/GlassLayer.tsx"], "src/components/GlassLayer.tsx": ["src/App.tsx"], "package.json": ["electron/glass-service.mjs"] };
  const plan = files => touchedPlan({ steps, core, files, read: file => sources[file], closure, importers: file => parents[file] ?? [] });
  assert.deepEqual(plan(["src/components/Arrow.tsx"]), { steps: [...core, "node tests/glass-sticky-desktop.mjs"], unmapped: [] }, "an unnamed module climbs to its nearest mapped importers");
  assert.deepEqual(plan(["README.md", "docs/testing.md", "tests/core.test.mjs", ".no-mistakes.yaml"]), { steps: core, unmapped: [] }, "docs and unit tests run only the core");
  assert.deepEqual(plan(["src/components/GlassSticky.tsx"]).steps, [...core, "node tests/glass-sticky-desktop.mjs"], "area token maps a component");
  assert.deepEqual(plan(["src/components/fold/morph.ts"]).steps, [...core, "node tests/fold-view-desktop.mjs", steps[6]], "directory token maps every suite of the area");
  assert.deepEqual(plan(["shared/fold.mjs"]).steps, [...core, "node tests/fold-view-desktop.mjs", steps[6]], "import closure and area both reach");
  assert.deepEqual(plan(["tests/electron-shell.mjs"]).steps, [...core, "node tests/glass-sticky-desktop.mjs"], "a shared helper maps to its importers");
  assert.deepEqual(plan(["tests/fixtures/lecture.md"]).steps, [...core, "node tests/fold-view-desktop.mjs"], "a fixture maps to the suite naming it");
  assert.deepEqual(plan(["scripts/verify-durations/menu-file-desktop.json"]).steps, [...core, "node tests/menu-file-desktop.mjs"], "a suite manifest maps to its command");
  assert.deepEqual(plan(["tests/menu-file-desktop.mjs"]).steps, [...core, "node tests/menu-file-desktop.mjs"], "an edited suite runs itself");
  assert.deepEqual(plan(["src/App.tsx", "src/glass/ink.ts"]), { steps, unmapped: ["src/App.tsx"] }, "an unmapped runtime file runs the full plan");
  assert.deepEqual(plan(["package.json"]).steps, steps, "dependency or chain changes run the full plan");
  assert.deepEqual(stepFiles(steps[6]), ["tests/fold-perf.mjs"], "setup-language is not a suite file");
  console.log("verify-touched self-test passed");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--self-test")) selfTest();
