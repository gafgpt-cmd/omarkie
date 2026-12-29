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
// A touched runtime file still unreached (App.tsx, electron/main.mjs) cannot be mapped: the whole plan runs.
// `--targeted-only` (the local check before a push) never widens. It runs the build steps, the unit test files that are
// touched, import or name a touched file, every touched suite, and for each other touched file the LOCAL_SUITES suites
// nearest to it. CI runs everything the diff reaches, so a suite left out here is late, never missed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifySteps } from "./verify-steps.mjs";

// Tooling, docs, macOS native host sources and unit tests: the core steps (and lint) own them; they never force the full plan.
const CORE_OWNED = [/^(docs|design|skills|\.github|scripts|tests|native)\//, /\.md$/i, /^\.[^/]+$/];
const coreOwned = file => CORE_OWNED.some(pattern => pattern.test(file));
// Files that change how every CI shard sets up or runs: with `fallback` (CI shards and plain `--changed`) they select the
// whole plan, since no one suite owns them. `targetedOnly` (the local check) runs the unit tests naming them.
const SHARD_PLUMBING = /^(?:\.github\/workflows\/ci\.yml|\.github\/actions\/.+|scripts\/verify[^/]*\.mjs|scripts\/install-[^/]+\.sh|\.nvmrc|\.npmrc)$/;
// One area holds up to 60 suites and a shared helper reaches all of them: a local run of those takes most of an hour.
const LOCAL_SUITES = 3;
const UNIT_GLOB = /\btests\/\S*\*\S*\.test\.mjs$/;
const LOCALE_FRAGMENT = /^shared\/locales\/([^/]+)\/[^/]+\.json$/;
// i18next plural keys (`{{count}} cards_one`) are looked up by their base key.
const PLURAL = /_(?:zero|one|two|few|many|other)$/;
// Root build entry points: every desktop suite loads the bundle they produce.
const BUILD_ENTRY = /^(?:vite[^/]*\.config\.[cm]?[jt]s|index\.html)$/;
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"];
// TypeScript declarations emit no runtime JS: `tsc -b` always runs in core, and any runtime sibling maps its suites.
const DECLARATION = /\.d\.[cm]?ts$/;
const RUNTIME_SIBLINGS = [".ts", ".tsx", ".mts", ".cts", ".mjs", ".cjs", ".js"];
const TSCONFIG_SCOPE_FIELDS = new Set(["include", "exclude"]);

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

// What a locale fragment, declaration file, tsconfig or dependency manifest change reaches, from its content:
// `{ files, needles, unmapped? }` (app files to map, strings a suite's closure must contain, why part of it cannot be mapped);
// undefined for other paths. `read`/`readBase(file)`: text at HEAD / the merge base or undefined;
// `sources()`: [file, text] of app files.
export function derivations({ read, readBase, sources, build = () => [] }) {
  const parse = file => [JSON.parse(read(file) ?? "{}"), JSON.parse(readBase(file) ?? "{}")];
  const reasons = list => list.length ? { unmapped: list.join("; ") } : {};
  const declaration = file => {
    const stem = file.replace(DECLARATION, "");
    return { files: RUNTIME_SIBLINGS.map(ext => stem + ext).filter(candidate => read(candidate) !== undefined), needles: [] };
  };
  const tsconfig = () => {
    const [head, base] = parse("tsconfig.json");
    const other = changedKeys(head, base).filter(field => !TSCONFIG_SCOPE_FIELDS.has(field));
    return { files: [], needles: [], ...reasons(other.map(field => `${field} changed`)) };
  };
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
      if (DECLARATION.test(file)) return declaration(file);
      if (file === "tsconfig.json") return tsconfig();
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
// `fallback`: an unmapped file runs the whole plan; false (the local check): only the nearest reached steps, by words shared
// with the file, then by fewest `seconds`.
export function touchedPlan({ steps, core, files, read, closure, importers = () => [], derive = () => undefined, fallback = true, seconds = {} }) {
  const selected = new Set(core), unmapped = [];
  const suites = steps.filter(step => !core.includes(step)).map(step => {
    const owned = stepFiles(step);
    const reached = closure(owned);
    return { step, areas: new Set(owned.map(area)), words: new Set(owned.flatMap(file => tokens(path.basename(file)))), reached: new Set(reached), texts: reached.map(file => read(file) ?? "") };
  });
  const hit = (suite, fileTokens, own = false) => ({ step: suite.step, own, shared: [...suite.words].filter(word => fileTokens.has(word)).length });
  const direct = file => {
    const manifest = /^scripts\/verify-durations\/[^/]+\.json$/.test(file) ? read(file) : undefined;
    const manifestCommand = manifest === undefined ? undefined : JSON.parse(manifest).command;
    const fileTokens = new Set(tokens(file)), base = path.basename(file);
    const own = ({ step }) => step === manifestCommand || step.split(/\s+/).includes(file);
    return suites.filter(suite => own(suite) || suite.reached.has(file)
      || (file.startsWith("tests/") && suite.texts.some(text => text.includes(base)))
      || (!coreOwned(file) && [...suite.areas].some(name => fileTokens.has(name)))).map(suite => hit(suite, fileTokens, own(suite)));
  };
  const reach = (file, via) => {
    if (SHARD_PLUMBING.test(file)) unmapped.push(file);
    if (coreOwned(file)) return direct(file);
    // Breadth-first up the importers; a mapped importer ends its branch.
    const hits = [], seen = new Set([file]);
    for (let level = [file]; level.length;) {
      const next = [];
      for (const current of level) {
        const found = direct(current);
        if (found.length) hits.push(...found);
        else for (const parent of importers(current)) if (!seen.has(parent)) { seen.add(parent); next.push(parent); }
      }
      level = next;
    }
    if (!hits.length) unmapped.push(via ? `${file} (via ${via})` : file);
    return hits;
  };
  const select = hits => {
    const near = fallback ? hits : [...hits].sort((a, b) => b.shared - a.shared || (seconds[a.step] ?? Infinity) - (seconds[b.step] ?? Infinity));
    const others = new Set(near.filter(({ own }) => !own).map(({ step }) => step));
    for (const { step, own } of near) if (own) selected.add(step);
    for (const step of fallback ? others : [...others].slice(0, LOCAL_SUITES)) selected.add(step);
  };
  for (const file of files) {
    const derived = derive(file);
    if (!derived) { select(reach(file)); continue; }
    if (derived.unmapped) unmapped.push(`${file} (${derived.unmapped})`);
    const fileTokens = new Set(tokens(file));
    const named = suites.filter(({ texts }) => texts.some(text => derived.needles.some(needle => text.includes(needle)))).map(suite => hit(suite, fileTokens));
    select([...named, ...derived.files.flatMap(user => reach(user, file))]);
  }
  return { steps: unmapped.length && fallback ? steps : steps.filter(step => selected.has(step)), unmapped };
}

// The unit test files covering `files`: each one touched, importing a touched file, or naming one
// (tooling by its file name, since a test joins the folder itself; app files by path, since `index.ts` names many).
export function touchedUnits({ units, files, read, closure }) {
  const needles = files.map(file => coreOwned(file) || !file.includes("/") ? path.basename(file) : file);
  return units.filter(unit => {
    const reached = closure([unit]);
    const texts = reached.filter(file => file.startsWith("tests/")).map(file => read(file) ?? "");
    return files.some(file => reached.includes(file)) || texts.some(text => needles.some(needle => text.includes(needle)));
  });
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
// or with `targetedOnly` the core steps alone. `seconds`: measured seconds per step; `alone(command)`: it measures time,
// so its unit files get a command of their own and the others can run beside another run's.
export function changedPlan(root, scripts, steps, ref, { targetedOnly = false, seconds = {}, alone = () => false } = {}) {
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
  const closure = files => importClosure(files, root);
  const reach = { files: touched.files, read, closure, importers: file => graph.get(file) ?? [], derive };
  const head = `verify --changed ${ref} (base ${touched.base.slice(0, 12)}): ${touched.files.length} touched files`;
  const unmapped = list => list.length ? `; unmapped ${list.slice(0, 5).join(", ")}${list.length > 5 ? ", ..." : ""}` : "";
  if (!targetedOnly) {
    const plan = touchedPlan({ ...reach, steps, core });
    return { steps: plan.steps, note: `${head}${unmapped(plan.unmapped)}${plan.unmapped.length ? ": running the full plan" : `; ${plan.steps.length} of ${steps.length} steps`}` };
  }
  const bundle = verifySteps(scripts, "build");
  const plan = touchedPlan({ ...reach, steps: steps.filter(step => bundle.includes(step) || !core.includes(step)), core: bundle, fallback: false, seconds });
  const unitSteps = core.filter(step => UNIT_GLOB.test(step));
  const unitCommand = files => unitSteps[0].replace(UNIT_GLOB, files.join(" "));
  const units = touchedUnits({ units: unitSteps.flatMap(step => globSync(UNIT_GLOB.exec(step)[0], { cwd: root })).map(file => file.split(path.sep).join("/")).sort(), files: touched.files, read, closure });
  const groups = [units.filter(file => !alone(unitCommand([file]))), units.filter(file => alone(unitCommand([file])))].filter(group => group.length);
  const suites = plan.steps.length - bundle.length;
  // Nothing to test and no app file to compile: docs and tooling belong to lint.
  if (!suites && !units.length && touched.files.every(coreOwned)) return { steps: [], note: `${head}; no test covers them` };
  return {
    steps: [...bundle, ...groups.map(unitCommand), ...plan.steps.filter(step => !bundle.includes(step))],
    // A unit test file takes about a second.
    seconds: Object.fromEntries(groups.map(group => [unitCommand(group), group.length])),
    note: `${head}; ${units.length} unit test files and ${suites} suites after the build; CI runs everything the change reaches${unmapped(plan.unmapped)}`,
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
  assert.deepEqual(plan(["README.md", "docs/testing.md", "tests/core.test.mjs", ".no-mistakes.yaml", "native/Interchange.swift"]), { steps: core, unmapped: [] }, "docs, macOS native host and unit tests run only the core");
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

  // The user's request: the check before a push is short. A touched file runs its nearest suites; an edited suite always runs.
  const glass = ["ink", "cards", "merge", "undo-matrix", "sticky"].map(name => `node tests/glass-${name}-desktop.mjs`);
  const local = files => touchedPlan({ steps: [...core, ...glass], core, files, read: () => undefined, closure: list => list, fallback: false,
    seconds: { [glass[0]]: 40, [glass[1]]: 20, [glass[2]]: 30, [glass[3]]: 150, [glass[4]]: 90 } }).steps;
  assert.deepEqual(local(["src/components/GlassSticky.tsx"]), [...core, glass[1], glass[2], glass[4]], "the suite sharing most words, then the shortest of the area");
  assert.deepEqual(local(["src/components/GlassSticky.tsx", "tests/glass-undo-matrix-desktop.mjs", "tests/glass-ink-desktop.mjs"]), [...core, ...glass], "edited suites run beside the nearest ones");
  const unitImports = { "tests/folder-sync.test.mjs": ["shared/folder-sync.mjs"] }, unitTexts = { "tests/ci-checks.test.mjs": 'new URL("../.github/workflows/ci.yml", import.meta.url)', "tests/tutor.test.mjs": 'read("src/tutor/index.ts")' };
  const units = files => touchedUnits({ units: [...Object.keys(unitImports), ...Object.keys(unitTexts)], files, read: file => unitTexts[file], closure: list => list.flatMap(file => [file, ...(unitImports[file] ?? [])]) });
  assert.deepEqual(units(["shared/folder-sync.mjs"]), ["tests/folder-sync.test.mjs"], "a unit test runs when it imports a touched file");
  assert.deepEqual(units([".github/workflows/ci.yml", "src/glass/index.ts"]), ["tests/ci-checks.test.mjs"], "or names it: tooling by file name, an app file only by its path");
  assert.deepEqual(units(["tests/tutor.test.mjs"]), ["tests/tutor.test.mjs"], "or is touched itself");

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
  assert.deepEqual(derived(["shared/fold.d.mts"], { "shared/fold.mjs": "export const fold = 1;" }), { steps: [...core, "node tests/fold-view-desktop.mjs", steps[6]], unmapped: [] },
    "a declaration file maps through its runtime sibling without widening");
  assert.deepEqual(derived(["src/vendor.d.ts"], {}), { steps: core, unmapped: [] }, "an ambient declaration file runs only the core");
  assert.deepEqual(derived(["tsconfig.json"], { "tsconfig.json": json({ compilerOptions: { target: "ES2022" }, include: ["src", "shared/fold.d.mts"] }) }),
    // bases has no tsconfig.json, so compilerOptions differs from {}; check against a matching compilerOptions base too.
    { steps, unmapped: ["tsconfig.json (compilerOptions changed)"] }, "changing compilerOptions runs the full plan");
  {
    const tsBase = json({ compilerOptions: { target: "ES2022" }, include: ["src"] });
    const tsHead = json({ compilerOptions: { target: "ES2022" }, include: ["src", "shared/fold.d.mts"] });
    const derive = derivations({ read: f => f === "tsconfig.json" ? tsHead : undefined, readBase: f => f === "tsconfig.json" ? tsBase : undefined, sources: () => [] });
    assert.deepEqual(touchedPlan({ steps, core, files: ["tsconfig.json"], read: () => undefined, closure, derive }), { steps: core, unmapped: [] }, "tsconfig include changes run only the core");
  }
  console.log("verify-touched self-test passed");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--self-test")) selfTest();
