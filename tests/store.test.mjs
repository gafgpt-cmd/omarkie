import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  writeFile,
  readdir,
  mkdir,
  symlink,
  stat,
  chmod,
  rm,
  realpath,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentStore, atomicWrite } from "../electron/store.mjs";
async function setup(text = "# 原文\n\n中文内容\n") {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-test-"));
  const file = path.join(directory, "note.md");
  await writeFile(file, text);
  const store = new DocumentStore(path.join(directory, "recovery"));
  return { store, directory, file, record: await store.open(file) };
}
test("atomic save preserves BOM, CRLF, original text and file permissions", async () => {
  const text =
    "\uFEFF---\r\ntitle: 测试\r\n---\r\n\r\n# 标题  \r\n\r\n<!-- 原始注释 -->\r\n";
  const { store, file, record } = await setup(text);
  const before = (await stat(file)).mode;
  assert.equal(record.lineEnding, "\r\n");
  await store.save(record.id, record.content);
  assert.equal(await readFile(file, "utf-8"), text);
  assert.equal((await stat(file)).mode, before);
});
test("recovery preserves every draft and active document beyond 100 open documents", async () => {
  const { store, directory } = await setup();
  const documents = Array.from({ length: 125 }, (_, index) => store.registerDraft({ id: `draft-${index}`, name: `draft-${index}.md`, content: `Unsaved draft ${index}` }));
  const activeId = documents.at(-1).id;
  await store.persist({ documents, activeId });
  const restored = await new DocumentStore(path.join(directory, "recovery")).restore();
  assert.equal(restored.documents.length, documents.length);
  assert.equal(restored.activeId, activeId);
  assert.deepEqual(restored.documents.map(document => [document.id, document.content]), documents.map(document => [document.id, document.content]));
});
test("external edits and deletion are never overwritten by ordinary save", async () => {
  const { store, file, record } = await setup();
  await writeFile(file, "外部修改");
  await assert.rejects(store.save(record.id, "我的草稿"), {
    code: "EXTERNAL_CHANGE",
  });
  assert.equal(await readFile(file, "utf-8"), "外部修改");
});
test("Save a Copy through another path to a file changed outside is refused", async () => {
  const { store, directory, file, record } = await setup();
  await writeFile(file, "外部修改");
  const alias = path.join(directory, "alias.md");
  await symlink(file, alias);
  await assert.rejects(store.save(record.id, "我的草稿", alias), { code: "EXTERNAL_CHANGE" });
  assert.equal(await readFile(file, "utf-8"), "外部修改");
});
test("a host reload cannot authorize a live or recovered draft based on older Markdown", async () => {
  const { store, directory, file, record } = await setup("# Original\n");
  const merged = "# Original\n\nMerged from Glass\n";
  await writeFile(file, merged);
  const reloaded = await store.reload(record.id);
  const stale = { expectedHash: record.diskHash };
  const draft = "# Draft based on original\n";
  await assert.rejects(store.save(record.id, draft, undefined, false, stale), {
    code: "EXTERNAL_CHANGE",
  });
  assert.equal(await readFile(file, "utf8"), merged);
  assert.equal((await store.check(record.id, record.diskHash)).content, merged);
  assert.equal(await store.check(record.id, reloaded.diskHash), null);
  await store.persist({ documents: [{ ...record, content: draft }], activeId: record.id });
  const recovery = new DocumentStore(path.join(directory, "recovery"));
  const { documents: [restored] } = await recovery.restore();
  assert.equal(restored.content, draft);
  assert.equal(restored.savedContent, record.content);
  assert.equal(restored.diskHash, record.diskHash);
  assert.equal(restored.conflict, true);
  await assert.rejects(recovery.save(record.id, restored.content), { code: "EXTERNAL_CHANGE" });
  assert.equal(await readFile(file, "utf8"), merged);
  const edited = merged + "\nDraft based on merged text\n";
  await store.save(record.id, edited, undefined, false, { expectedHash: reloaded.diskHash });
  assert.equal(await readFile(file, "utf8"), edited);
});
test("accepting an external encoding change updates BOM and line-ending metadata", async () => {
  const { store, file, record } = await setup();
  await writeFile(file, "\uFEFF# 外部内容\r\n");
  const change = await store.check(record.id);
  const accepted = store.acceptDisk(
    record.id,
    change.content,
    change.diskHash,
    change.bom,
  );
  assert.equal(accepted.bom, true);
  assert.equal(accepted.lineEnding, "\r\n");
  await store.save(record.id, accepted.content + "保留编码\r\n");
  assert.equal(
    await readFile(file, "utf-8"),
    "\uFEFF# 外部内容\r\n保留编码\r\n",
  );
});
test("a precommit failure leaves the original and no temporary file", async () => {
  const { file, directory } = await setup();
  const original = await readFile(file, "utf-8");
  await assert.rejects(
    atomicWrite(file, "new", () => {
      throw new Error("conflict");
    }),
    /conflict/,
  );
  assert.equal(await readFile(file, "utf-8"), original);
  assert.deepEqual(
    (await readdir(directory)).filter((name) => name.endsWith(".tmp")),
    [],
  );
});
test("concurrent saves have predictable ordering and the last content persists", async () => {
  const { store, file, record } = await setup();
  await Promise.all([
    store.save(record.id, "第一版"),
    store.save(record.id, "第二版"),
    store.save(record.id, "最后一版"),
  ]);
  assert.equal(await readFile(file, "utf-8"), "最后一版");
});
test("recovery preserves dirty content and reports conflicting disk changes", async () => {
  const { store, file, record, directory } = await setup();
  await store.persist({
    documents: [{ ...record, content: "未保存的草稿" }],
    activeId: record.id,
  });
  await writeFile(file, "外部新版本");
  const restored = await new DocumentStore(
    path.join(directory, "recovery"),
  ).restore();
  assert.equal(restored.documents[0].content, "未保存的草稿");
  assert.equal(restored.documents[0].conflict, true);
});
test("recovery treats a draft already saved to disk as clean", async () => {
  const { store, file, record, directory } = await setup();
  await store.persist({
    documents: [{ ...record, content: "已保存的草稿" }],
    activeId: record.id,
  });
  // The save landed but the app exited before the next session write.
  await writeFile(file, "已保存的草稿");
  const restored = await new DocumentStore(
    path.join(directory, "recovery"),
  ).restore();
  assert.equal(restored.documents[0].content, "已保存的草稿");
  assert.equal(restored.documents[0].savedContent, "已保存的草稿");
  assert.ok(!restored.documents[0].conflict);
});
test("untitled documents survive session recovery", async () => {
  const { store, directory } = await setup();
  const record = store.registerDraft({
    id: "draft",
    name: "未命名.md",
    content: "草稿",
  });
  await store.persist({ documents: [record], activeId: "draft" });
  const result = await new DocumentStore(
    path.join(directory, "recovery"),
  ).restore();
  assert.equal(result.documents[0].content, "草稿");
  assert.equal(result.documents[0].path, null);
});
// Bug: a window reload while the disk was still writing the last save (a language switch on a busy computer) brought
// back the note open before it and dropped the newest draft text.
test("restoring in a running app gives back the last session handed over, whichever saves are still being written", async () => {
  for (const landed of [0, 1, 2]) for (const waiting of [1, 2, 3]) {
    const { store, record } = await setup();
    const draft = store.registerDraft({ id: "draft", name: "未命名.md", content: "" });
    const save = version => store.persist({
      documents: [record, { ...draft, content: `草稿 ${version}` }],
      activeId: version % 2 ? draft.id : record.id,
    });
    for (let version = 1; version <= landed; version++) await save(version);
    const last = landed + waiting, writing = [];
    for (let version = landed + 1; version <= last; version++) writing.push(save(version));
    const restored = await store.restore();
    await Promise.all(writing);
    assert.deepEqual(
      { active: restored?.activeId, draft: restored?.documents[1].content },
      { active: last % 2 ? "draft" : record.id, draft: `草稿 ${last}` },
      `${landed} saves on disk, ${waiting} still being written`,
    );
  }
});
test("folder inventory lists symlinked notes and folders, skips loops and non-Markdown files", async () => {
  const { store, directory } = await setup();
  const linked = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-linked-")));
  await writeFile(path.join(directory, "private.txt"), "not markdown");
  await writeFile(path.join(linked, "linked-note.md"), "# Linked\n");
  await writeFile(path.join(linked, "secret.txt"), "not markdown");
  const kind = process.platform === "win32" ? "junction" : "dir";
  await symlink(linked, path.join(directory, "outside"), kind);
  await symlink(path.join(linked, "secret.txt"), path.join(directory, "disguised.md"));
  await symlink(path.join(linked, "missing.md"), path.join(directory, "broken.md"));
  await symlink(directory, path.join(linked, "loop-back"), kind);
  const result = await store.scan(directory);
  const files = result.files.filter(entry => entry.isDirectory !== "true");
  assert.deepEqual(files.map(entry => entry.name).sort(), ["linked-note.md", "note.md"]);
  const linkedEntry = files.find(entry => entry.name === "linked-note.md");
  assert.equal(linkedEntry.target, path.join(linked, "linked-note.md"));
  assert.equal((await store.openToken(linkedEntry.token)).path, path.join(linked, "linked-note.md"));
  await assert.rejects(store.openToken("ungranted"));
});
test("a draft finds the pictures its text names in the open vault", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-draft-vault-"))), vault = path.join(directory, "vault");
  for (const folder of [path.join(vault, "images"), path.join(directory, "data")]) await mkdir(folder, { recursive: true });
  await writeFile(path.join(vault, "images", "photo space.png"), "synthetic image");
  const store = new DocumentStore(path.join(directory, "data"));
  const draft = store.registerDraft({ id: "from-template", name: "Reusable note.md", content: "![[images/photo space.png|120x80]]\n" });
  // The host hands store.asset the Markdown-normalized reference, which it decodes once more.
  await assert.rejects(store.asset(draft.id, "images/photo%20space.png"), { code: "ENOENT" }, "with no folder open there is no vault to look in");
  await store.scan(vault);
  assert.equal(await store.asset(draft.id, "images/photo%20space.png"), path.join(vault, "images", "photo space.png"));
  assert.equal(await store.asset(draft.id, "photo%20space.png"), path.join(vault, "images", "photo space.png"), "a bare name is found like Obsidian finds it");
  await assert.rejects(store.asset(draft.id, "images/missing.png"), { code: "ENOENT" });
});
test("image reads reject directory traversal and external symlinks", async () => {
  const { store, directory, record } = await setup();
  const outside = await mkdtemp(path.join(os.tmpdir(), "omarkie-outside-"));
  await writeFile(path.join(outside, "image.png"), "outside");
  await symlink(outside, path.join(directory, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.asset(record.id, "linked/image.png"), /之外/);
  await symlink(outside, path.join(directory, ".assets"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(
    store.importImage(
      record.id,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
      "test.png",
    ),
    /之外/,
  );
});
test("corrupt recovery is backed up before a new session is written", async () => {
  const { store, directory } = await setup();
  const data = path.join(directory, "recovery");
  await mkdir(data);
  await writeFile(path.join(data, "session.json"), "{bad");
  const result = await store.restore();
  assert.ok(result.restoreError);
  const backup = (await readdir(data)).find((name) =>
    name.startsWith("session-backup-"),
  );
  assert.equal(await readFile(path.join(data, backup), "utf-8"), "{bad");
});

test("failed folder scans preserve the previous root and file tokens", async t => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-scan-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "note.md"); await writeFile(file, "# retained");
  const store = new DocumentStore(path.join(directory, "data")), inventory = await store.scan(directory);
  for (const invalid of [file, path.join(directory, "missing")]) {
    await assert.rejects(store.scan(invalid));
    assert.equal(store.folder, directory);
    assert.deepEqual([...store.fileTokens.keys()], inventory.files.map(file => file.token));
    assert.equal((await store.openToken(inventory.files[0].token)).content, "# retained");
  }
  assert.equal((await store.scan()).folder, directory, "a rejected scan does not poison the scan queue");
});
test("concurrent folder switches and refreshes commit in request order", async t => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-scan-order-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const a = path.join(directory, "a"), b = path.join(directory, "b");
  await mkdir(a); await mkdir(b); await writeFile(path.join(a, "a.md"), "A"); await writeFile(path.join(b, "b.md"), "B");
  const store = new DocumentStore(path.join(directory, "data"));
  const [first, second, refreshed] = await Promise.all([store.scan(a), store.scan(b), store.scan()]);
  assert.deepEqual([first.folder, second.folder, refreshed.folder, store.folder], [a, b, b, b]);
  assert.deepEqual([...store.fileTokens.keys()], second.files.map(file => file.token));
  assert.equal((await store.openToken(refreshed.files[0].token)).content, "B");
});
test("unreadable subfolders retain readable siblings and recover on refresh", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async t => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-scan-permissions-")));
  const locked = path.join(directory, "a-locked"), readable = path.join(directory, "b-readable");
  t.after(async () => { await chmod(locked, 0o700); await rm(directory, { recursive: true, force: true }); });
  await mkdir(locked); await mkdir(readable);
  await writeFile(path.join(locked, "private.md"), "hidden"); await writeFile(path.join(readable, "note.md"), "# readable");
  await chmod(locked, 0);
  const store = new DocumentStore(path.join(directory, "data")), inventory = await store.scan(directory);
  assert.equal(inventory.skipped, 1); assert.equal(inventory.truncated, false);
  assert.ok(inventory.files.some(file => file.relative === path.join("b-readable", "note.md")));
  assert.ok(!inventory.files.some(file => file.name === "private.md"));
  const note = inventory.files.find(file => file.name === "note.md");
  assert.equal((await store.openToken(note.token)).content, "# readable");
  await chmod(locked, 0o700);
  const refreshed = await store.scan();
  assert.equal(refreshed.skipped, 0); assert.ok(refreshed.files.some(file => file.name === "private.md"));
});
test("ignored files beyond the inventory limit do not falsely report truncation", async t => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-scan-limit-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (let start = 0; start < 1000; start += 100)
    await Promise.all(Array.from({length: 100}, (_, i) => writeFile(path.join(directory, `note-${start + i}.md`), "")));
  await writeFile(path.join(directory, "z-ignored.txt"), "ignored");
  const store = new DocumentStore(path.join(directory, "data")), inventory = await store.scan(directory);
  assert.equal(inventory.files.length, 1000); assert.equal(inventory.truncated, false);
  await writeFile(path.join(directory, "z-extra.md"), "extra");
  assert.equal((await store.scan()).truncated, true);
});
