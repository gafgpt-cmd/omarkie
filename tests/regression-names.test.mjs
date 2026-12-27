import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { copiedNames, missingNames, registeredNames } from "../scripts/regression-names.mjs";
import { options } from "../scripts/regression-proof.mjs";

const scratch = await mkdtemp(path.join(tmpdir(), "regression-names-"));
after(() => rm(scratch, { recursive: true, force: true }));

const file = "tests/sample.test.mjs";
const entry = (id, name, runner = "node") => ({ id, name, runner, file, fix: "old" });
const reader = files => async name => files[name] ?? null;
const ids = async (cases, source, registered) => (await missingNames(cases, typeof source === "string" ? reader({ [file]: source }) : reader(source), registered)).map(found => found.id);

test("a renamed or removed test is reported with its case, file and name", async () => {
  const cases = [entry("kept", "ink stays"), entry("renamed", "ink is erased")];
  assert.deepEqual(await missingNames(cases, reader({ [file]: `test("ink stays", () => {});\ntest("ink is wiped", () => {});` })),
    [{ id: "renamed", file, name: "ink is erased", problem: undefined }]);
  assert.deepEqual(await ids(cases, `test("ink stays", () => {});`), ["renamed"]);
});

test("a name left in a comment, a list or a lone argument is not a test", async () => {
  assert.deepEqual(await ids([entry("gone", "ink is erased")],
    `// test("ink is erased", () => {});\nconst held = ["ink is erased"];\nlaunches("ink is erased");\ntest("other", () => {});`), ["gone"]);
});

test("names built at run time are read from the loaded file, without running its tests", async () => {
  const ran = path.join(scratch, "ran"), sample = path.join(scratch, "built.test.mjs");
  await writeFile(sample, `import { writeFileSync } from "node:fs";
import test, { before, describe } from "node:test";
before(() => writeFileSync(${JSON.stringify(ran)}, ""));
for (const platform of ["Windows", "POSIX"]) test(\`\${platform}: opens \${JSON.stringify("a\\nb")}\`, () => writeFileSync(${JSON.stringify(ran)}, ""));
describe("group", async () => { await null; test("nested", () => {}); });
test.skip("skipped by method", () => {});
test("skipped by option", { skip: "not here" }, () => {});
setInterval(() => {}, 1000);
`);
  const names = await registeredNames(sample);
  assert.deepEqual(names, ['Windows: opens "a\\nb"', 'POSIX: opens "a\\nb"', "nested"]);
  assert.equal(existsSync(ran), false, "a test or hook body ran");
  const source = "for (const platform of platforms) test(`${platform}: opens`, () => {});";
  assert.deepEqual(await ids([entry("same", "Windows: opens"), entry("label", "Mac: opens")], source, async () => ["Windows: opens"]), ["label"]);
});

test("a file that cannot load fails its cases with the reason", async () => {
  const broken = path.join(scratch, "broken.test.mjs");
  await writeFile(broken, `import "./absent.mjs";\n`);
  await assert.rejects(registeredNames(broken), /Error.*Cannot find module.*absent\.mjs/);
  const [found] = await missingNames([entry("unloadable", "ink 1")], reader({ [file]: "test(`ink ${n}`, () => {});" }), () => Promise.reject(new Error("no window")));
  assert.deepEqual([found.id, found.problem], ["unloadable", "no window"]);
});

test("a desktop or measured name built at run time is matched by its fixed parts", async () => {
  const desktop = "const name = `monkey ${mode}`;\nconsole.log(`${name}: ${detail}`, 1);";
  assert.deepEqual(await ids([entry("focus", "monkey focus", "desktop"), entry("other", "ape focus", "desktop")], desktop), ["other"]);
  const gates = { [file]: 'import "./helper.mjs";\ngate(ok, `F01 ${language}/before: gap ${gap}`);\ngate(ok, `${any}: ${text}`);', "tests/helper.mjs": 'record("bar-centred", ok);' };
  assert.deepEqual(await ids([entry("gate", "F01 en/before#2", "gates"), entry("helper", "bar-centred", "gates"),
    entry("moved", "F01 en/after#1", "gates"), entry("lost", "bar-inset", "gates")], gates), ["moved", "lost"]);
});

test("a rename in today's file and the manifest together still fails on the older copy the fix runs", async () => {
  const repo = path.join(scratch, "repo");
  await mkdir(path.join(repo, "tests"), { recursive: true });
  // Only these variables: a GIT_DIR inherited from a Git hook would send the commit to the real repository.
  const env = { PATH: process.env.PATH, HOME: scratch, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
  const query = (...args) => new Promise(resolve => execFile("git", ["-C", repo, ...args], { env },
    (error, stdout, stderr) => resolve({ ok: !error, stdout: stdout.trimEnd(), stderr })));
  await writeFile(path.join(repo, file), `test("ink is erased", () => {});`);
  for (const args of [["init", "--quiet"], ["add", "."], ["commit", "--quiet", "-m", "old"]]) assert.ok((await query(...args)).ok, args[0]);
  const casesFrom = (await query("rev-parse", "HEAD")).stdout;
  const cases = [entry("kept", "ink is erased"), entry("renamed", "ink is wiped"), { ...entry("newer", "added later"), file: "tests/newer.test.mjs" },
    { ...entry("control", "today only"), kind: "contract" }, { ...entry("plain", "today only"), fix: "recent" }];
  const { missing, unverified } = await copiedNames({ fixes: { old: { casesFrom }, recent: {} }, cases }, query);
  assert.deepEqual([missing.map(found => found.id), unverified], [["renamed"], []]);
  assert.match(missing[0].file, new RegExp(`^${file} at ${casesFrom.slice(0, 8)}$`));
  const absent = await copiedNames({ fixes: { old: { casesFrom: "0".repeat(40) } }, cases: cases.slice(0, 1) }, query);
  assert.deepEqual([absent.missing.length, absent.unverified.length], [0, 1], "a commit the checkout lacks is not a pass");
});

test("--check-names refuses the modes it would silently skip", () => {
  assert.equal(options(["--check-names", "--case", "ink"])["check-names"], true);
  for (const other of ["--list", "--self-test", "--check-refs", "--fetch-refs"]) assert.throws(() => options(["--check-names", other]), /--check-names runs alone/, other);
  assert.throws(() => options(["--check-names"], true), /belongs to regression-proof\.mjs/);
});

test("--check-names exits 1 and names the case whose test is gone", async () => {
  const root = path.join(import.meta.dirname, "..");
  const manifest = JSON.parse(await readFile(path.join(root, "tests/regression-manifest.json"), "utf8"));
  const target = manifest.cases.find(candidate => candidate.runner === "node" && !manifest.fixes[candidate.fix].casesFrom);
  const run = async change => {
    const changed = path.join(scratch, "manifest.json");
    await writeFile(changed, JSON.stringify({ ...manifest, cases: [{ ...target, ...change }], controls: [] }));
    return spawnSync(process.execPath, ["scripts/regression-proof.mjs", "--check-names", "--manifest", changed], { cwd: root, encoding: "utf8" });
  };
  const same = await run({}), renamed = await run({ name: `${target.name} (renamed)` }), deleted = await run({ file: "tests/deleted.test.mjs" });
  assert.deepEqual([same.status, /^check_names: pass$/m.test(same.stdout)], [0, true], same.stdout);
  assert.equal(renamed.status, 1);
  assert.ok(renamed.stdout.includes(`  ${target.id}: ${target.file} has no test named ${JSON.stringify(`${target.name} (renamed)`)}`), renamed.stdout);
  assert.deepEqual([deleted.status, deleted.stdout.includes(`${target.id}: test file is missing`)], [1, true], deleted.stdout);
});
