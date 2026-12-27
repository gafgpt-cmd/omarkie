// Finds manifest cases whose test was renamed or removed. The proof runs each case by its test's exact name, and only after a merge.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// Stands for a part of a template that only a run can fill in.
const unknown = "\0";

// The names the test runner itself would see: the file loads, its tests register and none of them runs.
export async function registeredNames(file, directory = root) {
  const scratch = await mkdtemp(path.join(tmpdir(), "test-names-"));
  try {
    return await new Promise((resolve, reject) => {
      let names, stderr = "";
      const child = fork(fileURLToPath(new URL("test-names.mjs", import.meta.url)), [file], { cwd: directory, silent: true, timeout: 60_000,
        execArgv: ["--import", new URL("../tests/setup-language.mjs", import.meta.url).href], env: { ...process.env, TMPDIR: scratch } });
      child.stdout.resume();
      child.stderr.on("data", data => { stderr += data; });
      child.on("message", message => { names = message; });
      child.on("error", reject);
      child.on("close", (code, signal) => names ? resolve(names)
        : reject(new Error(/^\w*Error\b.*$/m.exec(stderr)?.[0] ?? `loading it ended with ${signal ?? `exit ${code}`}`)));
    });
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

function writtenNames(ts, file, source, measured) {
  const names = [];
  const add = node => {
    if (ts.isStringLiteralLike(node)) names.push(node.text);
    else if (ts.isTemplateExpression(node)) names.push(node.head.text + node.templateSpans.map(span => unknown + span.literal.text).join(""));
  };
  const visit = node => {
    // A test names its body, `test("name", () => {})`; a measurement passes its name in any argument. Text elsewhere is not a test.
    if (ts.isCallExpression(node)) (measured ? node.arguments : node.arguments.slice(0, node.arguments.length > 1 ? 1 : 0)).forEach(add);
    else if (ts.isVariableDeclaration(node) && node.initializer) add(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
  return names;
}

function fits(written, name) {
  // Without a word of its own, a template such as `${label}: ${message}` would fit every name.
  return written.includes(unknown) && /[\p{L}\p{N}]{2}/u.test(written)
    && new RegExp(`^${written.split(unknown).map(part => RegExp.escape(part)).join(".*")}$`, "s").test(name);
}

// `read` returns a file's source, or null for a file its tree lacks. Without `registered`, a name built at run time is matched by
// its fixed parts: an old copy cannot load beside today's modules, and a desktop suite cannot load without its window.
export async function missingNames(cases, read, registered) {
  // Loaded on use: the deep checks run the proof script's --check-refs before any package is installed.
  const ts = (await import("typescript")).default;
  const missing = new Map(), waiting = [...Map.groupBy(cases, entry => JSON.stringify([entry.file, entry.runner])).values()];
  async function sourcesOf(file, followed) {
    const files = new Map([[file, await read(file)]]);
    // Measured names also live in the helpers a suite imports. The loop also visits the helpers it adds.
    if (followed) for (const [name, source] of files) for (const { fileName } of source === null ? [] : ts.preProcessFile(source, true, true).importedFiles) {
      const helper = path.posix.join(path.posix.dirname(name), fileName);
      if (/^\.\.?\/.*\.mjs$/.test(fileName) && helper.startsWith("tests/") && !files.has(helper)) files.set(helper, await read(helper));
    }
    return [...files].filter(([, source]) => source !== null);
  }
  async function check(entries) {
    const [{ file, runner }] = entries, measured = runner === "gates";
    // A gate reports its message up to the first ": ", numbered when it repeats.
    const target = entry => measured ? entry.name.replace(/#\d+$/, "") : entry.name;
    const written = (await sourcesOf(file, measured)).flatMap(([name, source]) => writtenNames(ts, name, source, measured))
      .map(name => measured ? name.split(": ", 1)[0] : name);
    const absent = entries.filter(entry => !written.includes(target(entry)));
    if (!absent.length) return;
    let found = name => written.some(text => fits(text, name)), problem;
    if (registered && runner === "node") {
      try { const names = await registered(file); found = name => names.includes(name); }
      catch (error) { found = () => false; problem = error.message; }
    }
    for (const entry of absent) if (!found(target(entry))) missing.set(entry, { id: entry.id, file, name: entry.name, problem });
  }
  await Promise.all(Array.from({ length: 4 }, async () => { while (waiting.length) await check(waiting.shift()); }));
  return cases.flatMap(entry => missing.get(entry) ?? []);
}

export const currentNames = cases => missingNames(cases, file => readFile(path.join(root, file), "utf8").catch(error => {
  if (error.code === "ENOENT") return null;
  throw error;
}), registeredNames);

// A fix with casesFrom runs its parent on that commit's copy of a case file, so a rename in today's file and the manifest still breaks it.
export async function copiedNames(manifest, query) {
  const missing = [], unverified = [];
  const copied = manifest.cases.filter(entry => entry.kind !== "contract" && manifest.fixes[entry.fix].casesFrom);
  for (const [sha, entries] of Map.groupBy(copied, entry => manifest.fixes[entry.fix].casesFrom)) {
    try {
      const show = async (...args) => { const result = await query(...args); assert.ok(result.ok, result.stderr); return result.stdout; };
      const held = new Set((await show("ls-tree", "-r", "--name-only", sha, "tests/")).split("\n"));
      const read = async file => held.has(file) ? show("show", `${sha}:${file}`) : null;
      // A file the copy lacks comes from today's tree, which currentNames checks.
      for (const entry of await missingNames(entries.filter(entry => held.has(entry.file)), read)) missing.push({ ...entry, file: `${entry.file} at ${sha.slice(0, 8)}` });
    } catch (error) { unverified.push(`${sha}: ${error.message.split("\n")[0]}`); }
  }
  return { missing, unverified, cases: copied.length };
}
