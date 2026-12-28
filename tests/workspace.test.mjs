import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, symlink, stat, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentStore } from "../electron/store.mjs";
import { Workspace } from "../electron/workspace.mjs";
import { textMatches, replaceTextMatches } from "../src/editor/search.ts";
const options = { regex: true, caseSensitive: false, wholeWord: false };
test("regex find/replace handles captures, unicode words, zero-width, and exact undo input", () => {
  const text = "A12 a34 中国词 中国\n";
  const matches = textMatches(text, "a(\\d+)", "$1:$&:$$", options);
  assert.equal(replaceTextMatches(text, matches), "12:A12:$ 34:a34:$ 中国词 中国\n");
  assert.deepEqual(textMatches(text, "中国", "x", { ...options, regex: false, wholeWord: true }).map(match => match.from), [12]);
  assert.equal(replaceTextMatches("ab", textMatches("ab", "(?=.)", "-", options)), "-a-b");
  assert.throws(() => textMatches(text, "[", "", options), SyntaxError);
});
test("workspace rename/move/undo preserves a dirty BOM draft and refuses overwrite/traversal", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-workspace-"))), file = path.join(directory, "original.md");
  await writeFile(file, "\uFEFF# original\r\n"); await mkdir(path.join(directory, "child"));
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir);
  const doc = await store.open(file); await store.scan(directory); store.records.get(doc.id).content = "# unsaved\r\n";
  let change = await workspace.execute({ action: "rename", path: file, name: "renamed.md" }, store); workspace.apply(change, store);
  assert.equal(store.require(doc.id).content, "# unsaved\r\n"); assert.equal(await readFile(change.toPath, "utf8"), "\uFEFF# original\r\n");
  change = await workspace.execute({ action: "undo" }, store); workspace.apply(change, store); assert.equal(store.require(doc.id).path, file);
  const duplicate = await workspace.execute({ action: "duplicate", path: file, name: "copy.md" }, store);
  assert.equal(await readFile(duplicate.newPath, "utf8"), "\uFEFF# unsaved\r\n");
  await assert.rejects(workspace.execute({ action: "rename", path: file, name: "copy.md" }, store), /已存在/);
  await assert.rejects(workspace.execute({ action: "new-file", path: directory, name: "../escape.md" }, store), /无效/);
  const outside = await mkdtemp(path.join(os.tmpdir(), "omarkie-outside-")); await symlink(outside, path.join(directory, "link"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(workspace.execute({ action: "new-file", path: path.join(directory, "link"), name: "escape.md" }, store), /符号链接/);
  change = await workspace.execute({ action: "move", path: file, target: path.join(directory, "child") }, store); workspace.apply(change, store);
  assert.equal(store.require(doc.id).path, path.join(directory, "child/original.md"));
  await workspace.execute({ action: "new-folder", path: directory, name: "empty" }, store); assert.ok((await stat(path.join(directory, "empty"))).isDirectory());
  const first = await store.scan(), second = await store.scan(); assert.deepEqual(first.files.map(file => file.token), second.files.map(file => file.token));
  assert.ok(first.files.some(file => file.relative === "empty" && file.isDirectory === "true"));
});
test("after a trash, undo says where the file is instead of undoing an older move", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-trash-undo-")));
  await writeFile(path.join(directory, "a.md"), "a"); await writeFile(path.join(directory, "b.md"), "b");
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir); await store.scan(directory);
  await workspace.execute({ action: "rename", path: path.join(directory, "a.md"), name: "c.md" }, store);
  await workspace.execute({ action: "trash", path: path.join(directory, "b.md") }, store, async () => {});
  await assert.rejects(workspace.execute({ action: "undo" }, store), /系统废纸篓|system trash/);
  assert.equal(await readFile(path.join(directory, "c.md"), "utf8"), "a");
});
test("a new, renamed or copied note never loses the extension that keeps it listed", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-names-"))), file = path.join(directory, "b.markdown");
  await writeFile(file, "body"); await writeFile(path.join(directory, "photo.png"), "x"); await mkdir(path.join(directory, "folder.md"));
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir); await store.scan(directory);
  const run = async (action, source, name) => { const change = await workspace.execute({ action, path: source, name }, store); return path.basename(change.newPath || change.toPath); };
  assert.equal(await run("new-file", directory, "plain"), "plain.md");
  assert.equal(await run("new-file", directory, "dose v1.2"), "dose v1.2.md");
  assert.equal(await run("duplicate", file, "copy"), "copy.markdown");
  assert.equal(await run("rename", file, "bee2"), "bee2.markdown");
  assert.equal(await run("rename", path.join(directory, "bee2.markdown"), "bee3.md"), "bee3.md");
  assert.equal(await run("rename", path.join(directory, "photo.png"), "picture"), "picture");
  assert.equal(await run("rename", path.join(directory, "folder.md"), "folder"), "folder");
  const listed = (await store.scan()).files.map(entry => entry.relative);
  for (const name of ["plain.md", "dose v1.2.md", "copy.markdown", "bee3.md"]) assert.ok(listed.includes(name), name);
});
test("recent pins persist and global search returns real line positions", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-search-"))), file = path.join(directory, "search.md"); await writeFile(file, "Title\nNeedle 12\nneedle 34\n"); await writeFile(path.join(directory, "second.md"), "needle 56\n");
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir);
  await workspace.remember(directory, true); await workspace.remember(file); await workspace.recentAction("pin", directory); await workspace.recentAction("clear");
  assert.deepEqual((await new Workspace(store.dataDir).recent()).map(item => item.path), [directory]);
  const inventory = await store.scan(directory), result = await workspace.search(inventory.files, "needle (\\d+)", { regex: true, caseSensitive: false });
  assert.deepEqual(result.matches.map(match => [match.name, match.line, match.column, match.length]).sort(), [["search.md", 2, 1, 9], ["search.md", 3, 1, 9], ["second.md", 1, 1, 9]]);
  assert.equal((await workspace.search(inventory.files, "Needle", { regex: false, caseSensitive: true })).matches.length, 1);
});
test("opening an already owned path cannot silently accept an external edit", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-owned-"))), file = path.join(directory, "owned.md");
  await writeFile(file, "original"); const store = new DocumentStore(path.join(directory, "data")); const original = await store.open(file);
  store.records.get(original.id).content = "dirty draft"; await writeFile(file, "external edit");
  const openedAgain = await store.open(file); assert.equal(openedAgain.content, "dirty draft"); assert.equal(openedAgain.diskHash, original.diskHash);
  await assert.rejects(store.save(original.id, "dirty draft"), { code: "EXTERNAL_CHANGE" }); assert.equal(await readFile(file, "utf8"), "external edit");
  assert.equal((await store.reload(original.id)).content, "external edit");
});
test("vault search includes large notes and more than 30 MiB without blocking timers", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-large-search-")), workspace = new Workspace(directory), files = [];
  const body = ("ordinary text ".repeat(256) + "\n").repeat(1000);
  for (let index = 0; index < 11; index++) {
    const file = path.join(directory, `${index}.md`); await writeFile(file, body + `vault-needle-${index}\n`);
    files.push({ path: file, relative: `${index}.md`, token: `${index}` });
  }
  const oversized = path.join(directory, "oversized.md"); await writeFile(oversized, "x".repeat(8 * 1024 * 1024 + 1));
  let ticks = 0; const timer = setInterval(() => ticks++, 1);
  try {
    const result = await workspace.search([...files, { path: oversized }], "vault-needle", { regex: false });
    assert.equal(result.matches.length, 11); assert.equal(result.skipped, 1); assert.equal(result.truncated, false); assert.ok(ticks > 0);
    assert.equal((await workspace.search(files, "ordinary", { regex: false })).matches.length, 500);
    const expired = await workspace.search(files, "absent", { timeout: 0 }); assert.equal(expired.timedOut, true);
  } finally { clearInterval(timer); }
});
test("a new Base lists the folder it is made in and never replaces a file", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-new-base-"))), folder = path.join(directory, "Unit 1", "Drugs");
  await mkdir(folder, { recursive: true });
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir); await store.scan(directory);
  const { newPath } = await workspace.execute({ action: "new-base", path: folder, name: "Half-lives" }, store);
  assert.equal(newPath, path.join(folder, "Half-lives.base"));
  assert.match(await readFile(newPath, "utf8"), /^filters:\n {2}and:\n {4}- file\.inFolder\("Unit 1\/Drugs"\)\nviews:\n/);
  await writeFile(newPath, "views: []\n");
  await assert.rejects(workspace.execute({ action: "new-base", path: folder, name: "Half-lives.base" }, store), /已存在/);
  assert.equal(await readFile(newPath, "utf8"), "views: []\n");
  await assert.rejects(workspace.execute({ action: "new-base", path: directory, name: "../escape" }, store), /无效/);
});
