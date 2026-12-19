#!/usr/bin/env node
// Targeted local verify (`npm run verify -- --changed <ref>`): the `verify:steps` chain (locales, tsc, vite build, unit)
// plus every verify step the diff against the merge base reaches. Broad regression stays on CI (`npm run verify` shards).
// A step is reached when a touched file is named in its command, sits in its suite's local import closure,
// is mentioned by a file of that closure (fixtures), or shares the suite's area (`glass-sticky-desktop` -> `glass`);
// an app module no step reaches climbs its importers to the nearest ones that map.
// A locale fragment maps through the keys it changes: app files using a key climb as above, suites naming a key or value run.
// package.json and the lockfile map through the packages they change: the app files and suites importing one
// (a lockfile entry counts for every direct dependency pulling it in). `scripts` outside the `build` chain
// only feed the core chain: suite commands live in scripts/verify-durations. A `build` chain script, any other package.json
// field, a package the root build entry points (vite*.config, index.html) import, or a dynamically looked-up locale key
// is unmapped; what did map still runs. So are the files that change how every CI shard sets up or runs
// (SHARD_PLUMBING: ci.yml, scripts/verify*.mjs, scripts/install-*.sh, .nvmrc, .npmrc).
// A touched runtime file still unreached (App.tsx, electron/main.mjs) cannot be mapped: the whole plan runs,
// or with `--targeted-only` (the local gate) only the reached steps: the CI shards run the whole plan.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifySteps } from "./verify-steps.mjs";

// Tooling, docs and unit tests: the core steps (and lint) own them; they never force the full plan.
const CORE_OWNED = [/^(docs|design|skills|\.github|scripts|tests)\//, /\.md$/i, /^\.[^/]+$/];
// Files that change how every CI shard sets up or runs: with `fallback` (CI shards and plain `--changed`) they select the
// whole plan, since no one suite owns them. `targetedOnly` (the local gate) keeps them with the core steps.
const SHARD_PLUMBING = /^(?:\.github\/workflows\/ci\.yml|scripts\/verify[^/]*\.mjs|scripts\/install-[^/]+\.sh|\.nvmrc|\.npmrc)$/;
const LOCALE_FRAGMENT = /^shared\/locales\/([^/]+)\/[^/]+\.json$/;
// i18next plural keys (`{{count}} cards_one`) are looked up by their base key.
const PLURAL = /_(?:zero|one|two|few|many|other)$/;
// Root build entry points: every desktop suite loads the bundle they produce.
const BUILD_ENTRY = /^(?:vite[^/]*\.config\.[cm]?[jt]s|index\.html)$/;
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"];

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

const quoted = text => [JSON.stringify(text), `'${text}'`, `\`${text}\``];
const specifiers = name => [`"${name}"`, `'${name}'`, `"${name}/`, `'${name}/`];
const changedKeys = (head, base) => [...new Set([...Object.keys(head), ...Object.keys(base)])]
  .filter(key => JSON.stringify(head[key]) !== JSON.stringify(base[key]));

// Names of the npm scripts the `name` chain runs, `name` included.
function scriptChain(scripts, name, seen = new Set()) {
  if (seen.has(name) || typeof scripts[name] !== "string") return seen;
  seen.add(name);
  for (const part of scripts[name].split("&&")) {
    const nested = part.trim().match(/^npm (?:run )?([\w:.-]+)$/);
    if (nested) scriptChain(scripts, nested[1], seen);
  }
  return seen;
}

// What a locale fragment or dependency manifest change reaches, from its content: `{ files, needles, unmapped? }`
// (app files to map, strings a suite's closure must contain, why part of it cannot be mapped);
// undefined for other paths. `read`/`readBase(file)`: text at HEAD / the merge base or undefined;
// `sources()`: [file, text] of app files.
function derivations({ read, readBase, sources, build = () => [] }) {
  const parse = file => [JSON.parse(read(file) ?? "{}"), JSON.parse(readBase(file) ?? "{}")];
  const reasons = list => list.length ? { unmapped: list.join("; ") } : {};
  const locale = file => {
    const [head, base] = parse(file);
    const files = new Set(), needles = [`locales/${LOCALE_FRAGMENT.exec(file)[1]}/${path.basename(file)}`], unmapped = [];
    for (const key of changedKeys(head, base)) {
      const forms = quoted(key.replace(PLURAL, ""));
      const users = sources().filter(([, text]) => forms.some(form => text.includes(form))).map(([source]) => source);
      // A live key no file names is looked up dynamically: nothing says which suite shows it.
      if (!users.length && Object.hasOwn(head, key)) unmapped.push(`no literal use of "${key}"`);
      for (const user of users) files.add(user);
      needles.push(...forms, ...[head[key], base[key]].filter(value => typeof value === "string" && value).flatMap(quoted));
    }
    return { files: [...files], needles, ...reasons(unmapped) };
  };
  const packages = names => {
    const forms = names.flatMap(specifiers);
    const bundlers = build().filter(([, text]) => forms.some(form => text.includes(form))).map(([file]) => `${file} builds with it`);
    const files = sources().filter(([, text]) => forms.some(form => text.includes(form))).map(([source]) => source);
    return { files, needles: forms, ...reasons(bundlers) };
  };
  const manifest = () => {
    const [head, base] = parse("package.json");
    const other = changedKeys(head, base).filter(field => field !== "scripts" && !DEPENDENCY_FIELDS.includes(field));
    // The `build` chain produces the bundle every desktop suite loads.
    const chain = new Set([...scriptChain(head.scripts ?? {}, "build"), ...scriptChain(base.scripts ?? {}, "build")]);
    const building = changedKeys(head.scripts ?? {}, base.scripts ?? {}).filter(name => chain.has(name)).map(name => `scripts.${name}`);
    const names = DEPENDENCY_FIELDS.flatMap(field => changedKeys(head[field] ?? {}, base[field] ?? {}));
    const reached = packages([...new Set(names)]);
    const unmapped = [...other, ...building].map(field => `${field} changed`);
    if (reached.unmapped) unmapped.push(reached.unmapped);
    return { ...reached, ...reasons(unmapped) };
  };
  const lockfile = () => {
    const [head, base] = parse("package-lock.json").map(lock => lock.packages ?? {});
    const name = key => key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const changed = new Set(changedKeys(head, base).filter(Boolean).map(name));
    const needs = new Map();
    for (const [key, entry] of Object.entries(head)) {
      if (key) needs.set(name(key), new Set([...needs.get(name(key)) ?? [], ...Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })]));
    }
    const root = head[""] ?? {};
    // A changed entry counts for every direct dependency whose tree pulls it in.
    const direct = Object.keys({ ...root.dependencies, ...root.devDependencies, ...root.optionalDependencies }).filter(dependency => {
      const seen = new Set([dependency]);
      for (const queue = [dependency]; queue.length;) {
        const current = queue.pop();
        if (changed.has(current)) return true;
        for (const next of needs.get(current) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
      }
      return false;
    });
    return packages(direct);
  };
  return file => {
    try {
      if (LOCALE_FRAGMENT.test(file)) return locale(file);
      if (file.startsWith("shared/locales/")) return { files: [], needles: [] };
      if (file === "package.json") return manifest();
      if (file === "package-lock.json") return lockfile();
    } catch (error) {
      return { files: [], needles: [], unmapped: String(error.message).split("\n")[0] };
    }
    return undefined;
  };
}

// `steps`: the full verify plan; `core`: steps that always run; `files`: touched repo-relative paths;
// `read(file)`: file text or undefined; `closure(files)`: repo-relative import closure;
// `importers(file)`: repo-relative app files importing `file`; `derive(file)`: see `derivations`;
// `fallback`: an unmapped file runs the whole plan (false: only the reached steps).
export function touchedPlan({ steps, core, files, read, closure, importers = () => [], derive = () => undefined, fallback = true }) {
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
  const map = (file, via) => {
    if (SHARD_PLUMBING.test(file)) unmapped.push(file);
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
    if (!hits.length && !coreOwned(file)) unmapped.push(via ? `${file} (via ${via})` : file);
  };
  for (const file of files) {
    const derived = derive(file);
    if (!derived) { map(file); continue; }
    if (derived.unmapped) unmapped.push(`${file} (${derived.unmapped})`);
    for (const { step, texts } of suites) if (texts.some(text => derived.needles.some(needle => text.includes(needle)))) selected.add(step);
    for (const user of derived.files) map(user, file);
  }
  return { steps: unmapped.length && fallback ? steps : steps.filter(step => selected.has(step)), unmapped };
}

export function touchedFiles(root, ref) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const base = git("merge-base", ref, "HEAD").trim();
  // A CI checkout is clean: its untracked files are build output, which must not change the plan between steps.
  const untracked = process.env.CI === "true" ? "" : git("ls-files", "--others", "--exclude-standard", "-z");
  const listed = git("diff", "--name-only", "--no-renames", "-z", base) + untracked;
  return { base, files: [...new Set(listed.split("\0").filter(Boolean))].sort() };
}

// App files (any text a package or locale key can appear in), locale fragments excluded.
function sourceTexts(root) {
  return SOURCE_DIRS.filter(dir => existsSync(path.join(root, dir))).flatMap(dir => readdirSync(path.join(root, dir), { recursive: true }).map(String)
    .map(entry => path.posix.join(dir, entry.split(path.sep).join("/")))
    .filter(file => /\.(?:[cm]?js|tsx?|css|html)$/.test(file) && !file.startsWith("shared/locales/") && statSync(path.join(root, file)).isFile())
    .map(file => [file, readFileSync(path.join(root, file), "utf8")]));
}

// Plan for `verify.mjs --changed <ref>`; an unknown ref or a git failure runs the full plan,
// or with `targetedOnly` the core steps alone.
export function changedPlan(root, scripts, steps, ref, { targetedOnly = false } = {}) {
  const core = verifySteps(scripts);
  let touched;
  try { touched = touchedFiles(root, ref); } catch (error) {
    const reason = `no merge base (${String(error.message).split("\n")[0]})`;
    return targetedOnly
      ? { steps: steps.filter(step => core.includes(step)), note: `verify --changed ${ref}: ${reason}; core steps only (CI shards run the full plan)` }
      : { steps, note: `verify --changed ${ref}: ${reason}; running the full plan` };
  }
  const read = file => { const absolute = path.join(root, file); return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined; };
  const readBase = file => { try { return execFileSync("git", ["show", `${touched.base}:${file}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 2 ** 20 }); } catch { return undefined; } };
  let texts;
  const build = () => readdirSync(root).filter(file => BUILD_ENTRY.test(file)).map(file => [file, read(file)]);
  const derive = derivations({ read, readBase, sources: () => texts ??= sourceTexts(root), build });
  const graph = sourceImporters(root);
  const plan = touchedPlan({ steps, core, files: touched.files, read, closure: files => importClosure(files, root), importers: file => graph.get(file) ?? [], derive, fallback: !targetedOnly });
  const head = `verify --changed ${ref} (base ${touched.base.slice(0, 12)}): ${touched.files.length} touched files`;
  const listed = `unmapped ${plan.unmapped.slice(0, 5).join(", ")}${plan.unmapped.length > 5 ? ", ..." : ""}`;
  return {
    steps: plan.steps,
    note: !plan.unmapped.length ? `${head}; ${plan.steps.length} of ${steps.length} steps`
      : targetedOnly ? `${head}; ${listed}: ${plan.steps.length} of ${steps.length} reached steps only (CI shards run the full plan)`
        : `${head}; ${listed}: running the full plan`,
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
  assert.deepEqual(touchedPlan({ steps, core, files: ["src/App.tsx", "src/glass/ink.ts"], read: file => sources[file], closure, fallback: false }),
    { steps: [...core, "node tests/glass-sticky-desktop.mjs"], unmapped: ["src/App.tsx"] }, "targeted-only keeps the reached steps when a file is unmapped");
  assert.deepEqual(stepFiles(steps[6]), ["tests/fold-perf.mjs"], "setup-language is not a suite file");

  // Locale fragments and dependency manifests, at HEAD and at the merge base.
  const json = value => JSON.stringify(value);
  const lock = (playwright, ws) => json({ packages: { "": { devDependencies: { playwright: "1", eslint: "9" } },
    "node_modules/playwright": { version: playwright, dependencies: { ws: "8" } }, "node_modules/ws": { version: ws }, "node_modules/eslint": { version: "9.0.0" } } });
  const manifest = (fields = {}) => json({ name: "app", version: "1.0.0", scripts: { "verify:steps": "tsc -b" }, devDependencies: { playwright: "1", eslint: "9" }, ...fields });
  const heads = {
    ...sources,
    "tests/electron-shell.mjs": 'import { _electron } from "playwright/test";',
    "tests/menu-file-desktop.mjs": 'await menu.click("Calcular");',
    "shared/locales/es/glass-calc.json": json({ Calculate: "Calcular", "{{count}} cells_one": "{{count}} celda", Removed: undefined }),
    "shared/locales/es/dynamic.json": json({ "Mode_estudio": "Estudio" }),
  };
  const bases = {
    "shared/locales/es/glass-calc.json": json({ Calculate: "Calcula", "{{count}} cells_one": "{{count}} celdas", Removed: "Quitado" }),
    "shared/locales/es/dynamic.json": json({ "Mode_estudio": "Estudios" }),
    "package.json": manifest(), "package-lock.json": lock("1.0.0", "8.0.0"),
  };
  const app = [["src/glass/Calc.tsx", 't("Calculate"); t("{{count}} cells", { count })'], ["src/menu/Menu.tsx", 'import "@fontsource/inter";']];
  const derived = (files, changed, fallback = true) => {
    const read = file => ({ ...heads, ...changed })[file];
    const derive = derivations({ read, readBase: file => bases[file], sources: () => app, build: () => [["vite.config.ts", 'import react from "@vitejs/plugin-react";']] });
    return touchedPlan({ steps, core, files, read, closure, derive, fallback });
  };
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ scripts: { "verify:steps": "tsc -b", build: "npm run locales && vite build", locales: "node scripts/locales.mjs", lint: "eslint ." } }) },
    false), { steps: core, unmapped: ["package.json (scripts.build changed; scripts.locales changed)"] }, "a script the build chain runs is unmapped");
  assert.deepEqual(derived(["shared/locales/es/glass-calc.json"], { "shared/locales/es/glass-calc.json": json({ Calculate: "Calcular", "{{count}} cells_one": "{{count}} celdas", Mode_estudio: "Estudio" }) }, false),
    { steps: [...core, "node tests/glass-sticky-desktop.mjs", "node tests/menu-file-desktop.mjs"], unmapped: ['shared/locales/es/glass-calc.json (no literal use of "Mode_estudio")'] },
    "targeted-only keeps the suites of the mapped keys when another key is dynamic");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ version: "1.1.0", devDependencies: { playwright: "2", eslint: "9", "@vitejs/plugin-react": "5" } }) }, false),
    { steps: [...core, "node tests/glass-sticky-desktop.mjs"], unmapped: ["package.json (version changed; vite.config.ts builds with it)"] },
    "targeted-only keeps the suites of the mapped dependencies when another change is unmapped");
  assert.deepEqual(derived(["shared/locales/es/glass-calc.json"]).steps, [...core, "node tests/glass-sticky-desktop.mjs", "node tests/menu-file-desktop.mjs"],
    "a locale change reaches the app files using its keys and the suites naming its values");
  assert.deepEqual(derived(["shared/locales/es/dynamic.json"]), { steps, unmapped: ['shared/locales/es/dynamic.json (no literal use of "Mode_estudio")'] }, "a key no file names runs the full plan");
  assert.deepEqual(derived(["shared/locales/.gitignore"]).steps, core, "locale tooling runs only the core");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ scripts: { "verify:steps": "tsc -b && vite build" } }) }).steps, core, "a script change runs only the core");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ devDependencies: { playwright: "2", eslint: "9" } }) }).steps, [...core, "node tests/glass-sticky-desktop.mjs"],
    "a dependency change reaches the suites importing it");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ devDependencies: { playwright: "1", eslint: "10" } }) }).steps, core, "a tooling dependency runs only the core");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ devDependencies: { playwright: "1", eslint: "9", "@vitejs/plugin-react": "5" } }) }),
    { steps, unmapped: ["package.json (vite.config.ts builds with it)"] }, "a dependency of the bundle build runs the full plan");
  assert.deepEqual(derived(["package.json"], { "package.json": manifest({ version: "1.1.0" }) }).unmapped, ["package.json (version changed)"], "other package.json fields run the full plan");
  assert.deepEqual(derived(["package-lock.json"], { "package-lock.json": lock("1.0.0", "8.1.0") }).steps, [...core, "node tests/glass-sticky-desktop.mjs"],
    "a transitive lockfile change reaches the suites of the direct dependency pulling it in");
  assert.deepEqual(derived(["package-lock.json"], { "package-lock.json": lock("1.0.0", "8.0.0").replace("9.0.0", "9.1.0") }).steps, core, "a tooling lockfile change runs only the core");
  console.log("verify-touched self-test passed");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--self-test")) selfTest();
