import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { shardPlan, shardSelection, summarizeShards, visualOnly } from "../scripts/verify-steps.mjs";
import { changedPlan, derivations, touchedPlan } from "../scripts/verify-touched.mjs";

const core = ["node scripts/locales.mjs", "tsc -b", "unit"];
const suites = ["node tests/glass-sticky-desktop.mjs", "node tests/fold-view-desktop.mjs", "node tests/menu-file-desktop.mjs", "node tests/canvas-desktop.mjs"];
const steps = [...core, ...suites];
const seconds = Object.fromEntries(steps.map((step, index) => [step, 100 - index]));
const plan = files => touchedPlan({ steps, core, files, read: () => undefined, closure: list => list }).steps;

test("docs-only changes select only the core steps", () => {
  assert.deepEqual(plan(["README.md", "docs/testing.md", ".github/workflows/release.yml"]), core);
});

test("files that change how every shard sets up or runs select the full plan, but only the core steps for the local gate", () => {
  for (const file of [".github/workflows/ci.yml", ".github/actions/packages/action.yml", "scripts/verify.mjs", "scripts/verify-steps.mjs", "scripts/install-pandoc.sh", ".nvmrc", ".npmrc"]) {
    assert.deepEqual(plan([file]), steps, file);
    assert.deepEqual(touchedPlan({ steps, core, files: [file], read: () => undefined, closure: list => list, fallback: false }).steps, core, `${file} locally`);
  }
});

// The user's request: the check before a push covers the change and no more. A real repository, since the plan reads git.
test("the local check builds, runs the unit files and suites covering the change, and nothing for a docs-only one", t => {
  const root = mkdtempSync(path.join(tmpdir(), "local-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root });
  const write = files => {
    for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); }
    git("add", "-A");
    git("commit", "-q", "-m", "change");
  };
  const scripts = { build: "tsc -b && vite build", test: "node --test tests/*.test.mjs", "verify:steps": "npm run build && npm test" };
  const suites = ["node tests/glass-ink-desktop.mjs", "node tests/menu-file-desktop.mjs"];
  const local = () => changedPlan(root, scripts, ["tsc -b", "vite build", "node --test tests/*.test.mjs", ...suites], "base", { targetedOnly: true, alone: command => command.includes("ink-speed") });
  git("init", "-q");
  write({
    "package.json": JSON.stringify({ scripts }), "docs/testing.md": "Tests", "shared/ink.mjs": "export const ink = 1;",
    "tests/ink-model.test.mjs": 'import { ink } from "../shared/ink.mjs";', "tests/ink-speed.test.mjs": 'import { ink } from "../shared/ink.mjs";', "tests/menu-model.test.mjs": "",
    "tests/glass-ink-desktop.mjs": 'import "../shared/ink.mjs";', "tests/menu-file-desktop.mjs": "",
  });
  git("branch", "base");
  write({ "docs/testing.md": "Tests and checks" });
  assert.deepEqual(local().steps, []);
  write({ "shared/ink.mjs": "export const ink = 2;" });
  assert.deepEqual(local().steps, ["tsc -b", "vite build", "node --test tests/ink-model.test.mjs", "node --test tests/ink-speed.test.mjs", suites[0]]);
});

test("a source change selects the suites of its area", () => {
  assert.deepEqual(plan(["src/components/GlassSticky.tsx"]), [...core, "node tests/glass-sticky-desktop.mjs"]);
});

test("an unmapped runtime file or a dependency change selects the full plan", () => {
  assert.deepEqual(plan(["src/App.tsx"]), steps);
  assert.deepEqual(plan(["package-lock.json"]), steps);
});

test("each shard keeps its full-plan assignment and runs only selected steps", () => {
  const full = shardPlan(steps, 6, seconds);
  const selected = plan(["src/components/GlassSticky.tsx"]);
  const shards = shardSelection(steps, 6, seconds, selected);
  assert.deepEqual(shards.flatMap(shard => shard.steps).sort(), [...selected].sort(), "every selected step runs exactly once");
  for (const [index, shard] of shards.entries()) {
    assert.ok(shard.steps.every(step => full[index].steps.includes(step)), "no step moves to another shard");
    assert.equal(shard.run, shard.steps.length > 0);
    assert.equal(shard.skipped, full[index].steps.length - shard.steps.length);
  }
  assert.ok(shards.some(shard => !shard.run), "an unaffected shard skips its setup");
});

test("no selection (main, schedule) runs the full shard plan", () => {
  assert.deepEqual(shardSelection(steps, 3, seconds).map(shard => shard.steps), shardPlan(steps, 3, seconds).map(shard => shard.steps));
});

const drift = { command: "node tests/fold-lecture-desktop.mjs", code: 1, signal: null, notes: ["DRIFT lecture-top: drifted from baseline (mean 9.10, changed 12.0%); actual image at /x.png", "FAIL: 1 screenshot drift(s): lecture-top"] };
const glassDrift = { command: "node tests/glass-sticky-desktop.mjs", code: 1, signal: null, notes: ["AssertionError [ERR_ASSERTION]: sticky-edit: drifted from baseline (mean 8.00, changed 9.1%)", "at capture (file:///w/tests/glass-sticky-desktop.mjs:59:3)"] };
const functional = { command: "node tests/menu-file-desktop.mjs", code: 1, signal: null, notes: ["AssertionError [ERR_ASSERTION]: Save As stays disabled"] };
const mixed = { ...glassDrift, notes: [...glassDrift.notes, "TypeError: cannot read properties of undefined"] };

test("visualOnly accepts drift-only failures and rejects functional, mixed and perf ones", () => {
  assert.equal(visualOnly(drift), true);
  assert.equal(visualOnly(glassDrift), true);
  assert.equal(visualOnly(functional), false);
  assert.equal(visualOnly(mixed), false);
  assert.equal(visualOnly({ ...drift, kind: "performance" }), false);
  assert.equal(visualOnly({ ...drift, notes: [] }), false);
});

const result = (shard, failed = [], extra = {}) => ({ shard, of: 3, attempt: 1, steps: 5, seconds: {}, failed, ...extra });

test("soft visual mode passes visual-only shard failures and still fails functional ones", () => {
  const visual = [result(1), result(2, [drift, glassDrift]), result(3)];
  assert.equal(summarizeShards(visual).ok, false, "blocking by default");
  assert.equal(summarizeShards(visual, { softVisual: true }).ok, true);
  assert.equal(summarizeShards(visual, { softVisual: true }).shards[1].state, "visual");
  assert.equal(summarizeShards([result(1), result(2, [drift, functional]), result(3)], { softVisual: true }).ok, false);
  assert.equal(summarizeShards([result(1), result(3)], { softVisual: true }).ok, false, "a missing shard still fails");
});

test("a shard whose only failures are quarantined steps is held, a mixed shard still fails", () => {
  const quarantine = new Set([functional.command]);
  const held = summarizeShards([result(1), result(2, [functional]), result(3)], { quarantine });
  assert.equal(held.ok, true);
  assert.equal(held.shards[1].state, "quarantined");
  assert.deepEqual(held.shards[1].quarantined, [functional.command]);
  assert.equal(summarizeShards([result(1), result(2, [functional, { ...functional, command: "node tests/other.mjs" }]), result(3)], { quarantine }).ok, false);
  assert.equal(summarizeShards([result(1), result(2, [functional]), result(3)]).ok, false, "unlisted: blocking");
});

// Rule: editing TypeScript declaration files, macOS-only native files, or TypeScript include and exclude lists
// never drops any verify step reached by a runtime source, compiler-option, or dependency change.
test("bounded check: declaration, macOS native, and tsconfig scope edits never drop reached runtime checks across all 255 file-kind combinations", () => {
  const baseTsconfig = JSON.stringify({ compilerOptions: { target: "ES2022", strict: true }, include: ["src"] });
  const scopeTsconfig = JSON.stringify({ compilerOptions: { target: "ES2022", strict: true }, include: ["src", "shared/fold.d.mts"], exclude: ["release"] });
  const compilerTsconfig = JSON.stringify({ compilerOptions: { target: "ES2020", strict: false }, include: ["src"] });
  const imports = { "tests/fold-view-desktop.mjs": ["shared/fold.mjs"] };
  const closure = list => list.flatMap(file => [file, ...(imports[file] ?? [])]);
  const kinds = [
    { file: "src/components/GlassSticky.tsx", head: "export {};", expected: ["node tests/glass-sticky-desktop.mjs"], full: false },
    { file: "shared/fold.mjs", head: "export const fold = 1;", expected: ["node tests/fold-view-desktop.mjs"], full: false },
    { file: "src/App.tsx", head: "export default function App() {}", expected: suites, full: true },
    { file: "shared/fold.d.mts", head: "export const fold: number;", runtime: ["shared/fold.mjs", "export const fold = 1;"], expected: ["node tests/fold-view-desktop.mjs"], full: false },
    { file: "src/vendor.d.ts", head: "declare module 'x';", expected: [], full: false },
    { file: "native/Interchange.swift", head: "import Foundation", expected: [], full: false },
    { file: "tsconfig.json", head: scopeTsconfig, expected: [], full: false },
    { file: "tsconfig.json", head: compilerTsconfig, expected: suites, full: true },
  ];
  let cases = 0;
  for (let mask = 1; mask < (1 << kinds.length); mask++) {
    const picked = kinds.filter((_, index) => (mask & (1 << index)) !== 0);
    // When both tsconfig variants are picked in one mask, compilerOptions wins over scope-only.
    const headFiles = Object.create(null);
    for (const item of picked) {
      headFiles[item.file] = item.head;
      if (item.runtime) headFiles[item.runtime[0]] = item.runtime[1];
    }
    const touched = [...new Set(picked.map(item => item.file))];
    const read = file => headFiles[file];
    const derive = derivations({ read, readBase: file => file === "tsconfig.json" ? baseTsconfig : undefined, sources: () => [] });
    const actual = touchedPlan({ steps, core, files: touched, read, closure, derive });
    const expectsFull = picked.some(item => item.full);
    const expectedSet = expectsFull ? new Set(steps) : new Set([...core, ...picked.flatMap(item => item.expected)]);
    assert.deepEqual(actual.steps, steps.filter(step => expectedSet.has(step)), `mask ${mask}: ${touched.join(", ")}`);
    assert.equal(actual.unmapped.length > 0, expectsFull, `mask ${mask} unmapped`);
    cases++;
  }
  assert.equal(cases, 255);
});
