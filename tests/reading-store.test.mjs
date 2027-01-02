import assert from "node:assert/strict";
import { appendFile, chmod, link, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import readingCore from "../shared/reading-core.cjs";
import { moveReadingEntries, readingMarkdown, readingStore, recoverReadingVault } from "../electron/reading-store.mjs";
import { digest, DocumentStore } from "../electron/store.mjs";
import { learningSearchTerms, matchLearningScraps } from "../shared/learning-search.mjs";
import { searchLearning } from "../electron/learning-index.mjs";
import { Workspace } from "../electron/workspace.mjs";
import { t as translate } from "../electron/i18n.mjs";
import { deckQueueRecords } from "../shared/deck-queue.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";

const { readingAnchor, resolveReadingAnchors, readJournal, hasTrash } = readingCore(digest);

const body = "This long paragraph has enough distinct words to keep its identity after a minor spelling edit.";
const block = (text = body, line = 4, headings = ["Title", "Topic"]) => ({ block: text, headings, line });
const note = (id, target = block()) => ({ id, type: "note", body: `Text from ${id}`, anchor: { ...target, quote: "distinct words" } });

async function fixture(t) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-reading-store-"))), vault = path.join(home, "vault");
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(vault);
  const store = new DocumentStore(home);
  const file = path.join(vault, "source.md"), second = path.join(vault, "other.md"), outside = path.join(home, "outside.md");
  await Promise.all([file, second, outside].map(file => writeFile(file, body, "utf8")));
  store.folder = vault;
  const [source, other, external] = await Promise.all([file, second, outside].map(file => store.open(file)));
  const sidecar = path.join(vault, ".omarkie");
  return { store, source, other, external, sidecar, log: path.join(sidecar, "store.jsonl"), index: path.join(sidecar, "index.json"), outside };
}

test("vault search sees current journal text without leaving a profile index", async t => {
  const { store, source, other } = await fixture(t);
  assert.deepEqual(await searchLearning(store, source.id, "meander"), []);
  const scrap = { id: "river", type: "scrap", kind: "answer", sheet: "tutor-answers", body: "Méander near a triangle", question: "Geometry?", anchor: { ...block(), quote: "distinct words" }, folded: false, stackOf: null };
  await readingStore(store, other.id, { action: "put", item: scrap });
  const entries = await readingStore(store, source.id, { action: "list", scope: "vault", types: ["note", "scrap"], studyNotes: true });
  for (const [phrase, expected] of [["meander geom distinct", ["other.md"]], ["angle", []]]) {
    assert.deepEqual((await searchLearning(store, source.id, phrase)).map(hit => hit.document), expected);
    assert.deepEqual(matchLearningScraps(entries, learningSearchTerms(phrase)).map(hit => hit.document), expected);
  }
  await assert.rejects(stat(path.join(store.dataDir, "learning-index")), { code: "ENOENT" });
  await readingStore(store, other.id, { action: "put", item: { ...scrap, body: "River bend" } });
  assert.deepEqual(await searchLearning(store, source.id, "meander"), []);
});

test("image scraps keep binary data outside the journal and reject unsafe blob reads", async t => {
  const { source, external, store, sidecar, log } = await fixture(t);
  const image = { action: "putImage", id: "clip", name: "Clip", anchor: { ...block(), quote: "distinct words" }, side: "left", width: 180,
    bytes: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVrcAAAAASUVORK5CYII=" };
  const send = request => readingStore(store, source.id, request);
  await assert.rejects(() => send({ ...image, bytes: Buffer.from("<svg>not a raster image</svg>").toString("base64") }));
  await assert.rejects(() => stat(sidecar), { code: "ENOENT" });
  const row = await send(image), hash = digest(Buffer.from(image.bytes, "base64"));
  const request = { action: "readImage", hash };
  assert.equal(row.image.hash, hash);
  assert.equal(await send(request), `data:image/png;base64,${image.bytes}`);
  assert.ok(!(await readFile(log, "utf8")).includes(image.bytes));
  await assert.rejects(() => send({ ...request, hash: "../store.jsonl" }));
  await assert.rejects(() => readingStore(store, external.id, request));
  await writeFile(path.join(sidecar, "scraps", hash), Buffer.from(image.bytes, "base64").fill(1, 14, 20));
  await assert.rejects(() => send(request));
});

test("proposal scraps preserve the exact before text on journal replay and refuse retargeting", async t => {
  const { store, source } = await fixture(t);
  const before = "This text stays  exactly as written.\nAnd this line stays with it.";
  const proposal = { type: "scrap", id: "proposal", kind: "proposal", sheet: "proposals", before, body: "A tighter paragraph.",
    anchor: { ...block(before), quote: "exactly as written" }, stackOf: null, folded: true };
  const send = request => readingStore(store, source.id, request);
  await assert.rejects(() => send({ action: "put", item: { ...proposal, anchor: note("other").anchor } }));
  await assert.rejects(() => send({ action: "put", item: { ...proposal, stackOf: "other" } }));
  await send({ action: "put", item: proposal });
  const study = await send({ action: "study", blocks: [block(before)] });
  assert.equal(study.entries[0].before, before);
  assert.equal(study.entries[0].body, proposal.body);
  assert.deepEqual(study.locations, [{ id: "proposal", line: 4 }]);
});

test("rename, folder move and undo transfer reading history without sharing it with replacements", async t => {
  const { source, store } = await fixture(t);
  const workspace = new Workspace(store.folder);
  const change = async operation => {
    const root = operation.action === "undo" ? workspace.undo?.folder : store.folder;
    const result = await moveReadingEntries(root, move => workspace.execute(operation, store, undefined, move));
    workspace.apply(result, store);
    return result;
  };
  const list = (id, scope) => readingStore(store, id, { action: "list", scope });
  const original = source.path;
  await readingStore(store, source.id, { action: "put", item: note("margin") });
  await readingStore(store, source.id, { action: "put", item: { id: "card", type: "card", front: "Q", back: "A" } });
  await change({ action: "rename", path: original, name: "renamed.md" });
  assert.deepEqual((await list(source.id)).map(item => item.document), ["renamed.md", "renamed.md"]);
  const firstVault = store.folder;
  store.folder = path.join(path.dirname(firstVault), "second-vault");
  await mkdir(store.folder);
  await change({ action: "undo" });
  store.folder = firstVault;
  assert.deepEqual((await list(source.id)).map(item => item.document), ["source.md", "source.md"]);
  const folder = path.join(store.folder, "chapter"), destination = path.join(store.folder, "parts");
  await mkdir(folder); await mkdir(destination);
  await change({ action: "move", path: original, target: folder });
  await change({ action: "move", path: folder, target: destination });
  await writeFile(original, "Unrelated replacement");
  const replacement = await store.open(original);
  assert.deepEqual(await list(replacement.id), []);
  assert.deepEqual((await list(replacement.id, "vault")).map(item => item.document), ["parts/chapter/source.md", "parts/chapter/source.md"]);
  await change({ action: "undo" });
  assert.deepEqual((await list(source.id)).map(item => item.document), ["chapter/source.md", "chapter/source.md"]);
});

test("study sheets stay vault-wide while scraps follow moved notes and unresolved anchors survive in the tray", async t => {
  const { source, other, store, log, sidecar } = await fixture(t);
  const study = (id, blocks) => readingStore(store, id, { action: "study", blocks });
  const put = item => readingStore(store, source.id, { action: "put", item });
  assert.deepEqual(await study(source.id, [block()]), { entries: [], locations: [] });
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  const legacy = note("legacy");
  await put(legacy);
  const before = await readFile(log, "utf8");
  const migrated = (await study(source.id, [block()])).entries[0];
  assert.equal(migrated.kind, "note");
  assert.equal(migrated.body, legacy.body);
  assert.equal(await readFile(log, "utf8"), before);
  const scrap = { type: "scrap", id: "scrap", sheet: "notes", kind: "note", body: "A separate scrap", anchor: legacy.anchor, stackOf: null, folded: true };
  await put(scrap);
  await put({ type: "sheet", id: "notes", name: "Notes", colour: "blue", order: 0, visible: false });
  await put({ type: "mark", id: "mark", sheet: "highlights", colour: "amber", anchor: legacy.anchor, start: 31, end: 45 });
  await put({ type: "ink", id: "ink", sheet: "notes", anchor: legacy.anchor, from: "words", to: "terms" });
  const workspace = new Workspace(store.folder);
  const apply = async operation => {
    const change = await moveReadingEntries(store.folder, move => workspace.execute(operation, store, undefined, move));
    workspace.apply(change, store);
  };
  await apply({ action: "rename", path: source.path, name: "renamed.md" });
  const subfolder = path.join(store.folder, "chapter");
  await mkdir(subfolder);
  const edited = body.replace("distinct", "distnct");
  await writeFile(path.join(store.folder, "renamed.md"), edited, "utf8");
  await apply({ action: "move", path: path.join(store.folder, "renamed.md"), target: subfolder });
  const reanchored = await study(source.id, [block("new paragraph", 4), block(edited, 7)]);
  assert.deepEqual(reanchored.locations.map(location => location.line), [7, 7, 7, 7]);
  assert.ok(reanchored.entries.filter(entry => entry.type !== "sheet").every(entry => entry.document === "chapter/renamed.md"));
  assert.deepEqual((await study(other.id, [])).entries.map(({ type, visible }) => [type, visible]), [["sheet", false]]);
  const orphaned = await study(source.id, [block("No similar paragraph.")]);
  assert.deepEqual(orphaned.locations.map(location => location.line), [null, null, null, null]);
  assert.equal(orphaned.entries.find(entry => entry.id === "scrap").body, scrap.body);
  await put({ ...migrated, deleted: true });
  const notes = await readingStore(store, source.id, { action: "list", types: ["note"], studyNotes: true });
  assert.deepEqual(notes.map(note => note.body), [scrap.body]);
  assert.equal(await readFile(path.join(subfolder, "renamed.md"), "utf8"), edited);
});

// A guard against a hang, never a speed limit: a computer running many tests at once takes long to start a worker.
const WORKER_HANG_MS = 120_000;

function startWorker(t, root, file, code) {
  const worker = `
    import { once } from "node:events";
    import { open } from "node:fs/promises";
    import path from "node:path";
    import { moveReadingEntries, readingStore } from ${JSON.stringify(new URL("../electron/reading-store.mjs", import.meta.url).href)};
    import { DocumentStore } from ${JSON.stringify(new URL("../electron/store.mjs", import.meta.url).href)};
    const [root, file] = process.argv.slice(1);
    const store = new DocumentStore(root);
    store.folder = root;
    const note = await store.open(file);
    const list = () => readingStore(store, note.id, {action:"list"});
    ${code}
  `;
  const env = { ...process.env, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || "child-v8" };
  const child = spawn(process.execPath, ["--input-type=module", "-e", worker, root, file], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  return child;
}

// A worker that ends before its message fails the test at once instead of waiting for the guard.
function workerMessage(child, wanted = () => true) {
  return new Promise((resolve, reject) => {
    const stop = () => { child.off("message", receive); child.off("disconnect", ended); };
    const receive = message => { if (wanted(message)) { stop(); resolve(message); } };
    const ended = () => { stop(); reject(new Error("The worker ended before its message")); };
    if (!child.connected) return ended();
    child.on("message", receive);
    child.on("disconnect", ended);
  });
}

const readWorkerEntries = child => workerMessage(child, Array.isArray);

test("first journal writers wait for an in-flight move in a never-used vault", { timeout: WORKER_HANG_MS }, async t => {
  const { store, source, other, sidecar, log } = await fixture(t);
  const workspace = new Workspace(store.folder);
  const original = source.path, renamed = path.join(store.folder, "renamed.md");
  const workers = ["first", "second"].map(id => startWorker(t, store.folder, other.path, `
    const go = once(process, "message");
    process.send(await list());
    await go;
    await readingStore(store, note.id, {action:"put", item:{type:"card", id:${JSON.stringify(id)}, front:"Q", back:"A"}});
    process.disconnect();
  `));
  assert.deepEqual(await Promise.all(workers.map(readWorkerEntries)), [[], []]);
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  const exits = Promise.all(workers.map(child => once(child, "exit")));
  const change = await moveReadingEntries(store.folder, move => workspace.execute({ action: "rename", path: original, name: "renamed.md" }, store, undefined, async (from, to) => {
    const attempting = Promise.all(workers.map(child => workerMessage(child)));
    workers.forEach(child => child.send("go"));
    assert.deepEqual(await attempting, ["journal-lock-contended", "journal-lock-contended"]);
    await assert.rejects(stat(log), { code: "ENOENT" });
    await move(from, to);
  }));
  workspace.apply(change, store);
  assert.deepEqual(await exits, [[0, null], [0, null]]);
  await assert.rejects(stat(original), { code: "ENOENT" });
  assert.equal(await readFile(renamed, "utf8"), body);
  await readingStore(store, source.id, { action: "put", item: note("renamed") });
  const items = await readingStore(store, source.id, { action: "list", scope: "vault" });
  assert.deepEqual(items.map(item => [item.id, item.document]).sort(), [["first", "other.md"], ["renamed", "renamed.md"], ["second", "other.md"]]);
});

for (const existingSidecar of [false, true]) test(`file operations need no journal with a read-only ${existingSidecar ? "empty sidecar" : "unused vault root"}`, {
  skip: process.platform === "win32" || process.getuid() === 0,
}, async t => {
  const { store, sidecar } = await fixture(t);
  const root = store.folder, chapter = path.join(root, "chapter"), target = path.join(root, "target");
  await mkdir(chapter); await mkdir(target);
  const original = path.join(chapter, "note.md"), renamed = path.join(chapter, "renamed.md");
  const trashed = path.join(target, "trashed.md");
  await writeFile(original, body);
  const noteRecord = await store.open(original);
  const workspace = new Workspace(root);
  const change = async operation => {
    const trash = operation.action === "trash" ? operation.path : undefined;
    const result = await moveReadingEntries(root, move => workspace.execute(operation, store, file => rename(file, trashed), move), trash);
    workspace.apply(result, store);
  };
  if (existingSidecar) await mkdir(sidecar);
  const protectedDirectory = existingSidecar ? sidecar : root;
  await chmod(protectedDirectory, 0o500);
  try {
    await assert.rejects(readingStore(store, noteRecord.id, { action: "put", item: note("blocked") }), { code: "EACCES" });
    await change({ action: "rename", path: original, name: "renamed.md" });
    assert.equal(await readFile(renamed, "utf8"), body);
    await change({ action: "move", path: renamed, target });
    assert.equal(await readFile(path.join(target, "renamed.md"), "utf8"), body);
    await change({ action: "undo" });
    assert.equal(await readFile(renamed, "utf8"), body);
    await change({ action: "trash", path: renamed });
    await assert.rejects(stat(renamed), { code: "ENOENT" });
    assert.equal(await readFile(trashed, "utf8"), body);
    await assert.rejects(stat(path.join(sidecar, "store.jsonl")), { code: "ENOENT" });
    await assert.rejects(stat(path.join(sidecar, "journal.lock")), { code: "ENOENT" });
  } finally { await chmod(protectedDirectory, 0o700); }
});

test("two warmed processes contend, repair a torn tail and see both commits", { timeout: WORKER_HANG_MS }, async t => {
  const { store, source, log, index } = await fixture(t);
  await readingStore(store, source.id, { action: "put", item: note("seed") });
  const workers = ["first", "second"].map(id => startWorker(t, store.folder, source.path, `
    const go = once(process, "message");
    process.send((await list()).map(item => item.id));
    await go;
    await readingStore(store, note.id, {action:"put", item:{type:"card", id:${JSON.stringify(id)}, front:"Q", back:"A"}});
    const read = once(process, "message");
    process.send("committed");
    await read;
    process.send((await list()).map(item => item.id).sort());
    process.disconnect();
  `));
  for (const ids of await Promise.all(workers.map(readWorkerEntries))) assert.deepEqual(ids, ["seed"]);
  const finished = [];
  const committedMessages = workers.map(child => workerMessage(child, message => message === "committed").then(() => finished.push(child)));
  await moveReadingEntries(store.folder, async () => {
    await appendFile(log, '{"torn":');
    const before = await readFile(log);
    const starting = Promise.all(workers.map(child => workerMessage(child)));
    workers.forEach(child => child.send("go"));
    assert.deepEqual(await starting, ["journal-lock-contended", "journal-lock-contended"]);
    assert.deepEqual(await readFile(log), before);
    assert.equal(finished.length, 0);
  });
  await Promise.all(committedMessages);
  const committed = (await readFile(log, "utf8")).trimEnd().split("\n").map(line => JSON.parse(line).entry.id).sort();
  assert.deepEqual(committed, ["first", "second", "seed"].sort());
  await assert.rejects(stat(index), { code: "ENOENT" });
  assert.deepEqual((await readingStore(store, source.id, { action: "list" })).map(item => item.id).sort(), committed);
  const messages = Promise.all(workers.map(readWorkerEntries));
  const exits = Promise.all(workers.map(child => once(child, "exit")));
  workers.forEach(child => child.send("read"));
  assert.deepEqual(await messages, [committed, committed]);
  assert.deepEqual(await exits, [[0, null], [0, null]]);
});

for (const collisionOnly of [false, true]) test(`reopening recovers an interrupted ${collisionOnly ? "collision-only" : "tracked"} rename`, { timeout: WORKER_HANG_MS }, async t => {
  const { store, source, log } = await fixture(t);
  if (!collisionOnly) {
    await readingStore(store, source.id, { action: "put", item: note("seed") });
    await readingStore(store, source.id, { action: "put", item: { id: "card", type: "card", front: "Q", back: "A" } });
  } else {
    const destination = path.join(store.folder, "renamed.md");
    await writeFile(destination, "Old destination");
    const record = await store.open(destination);
    await readingStore(store, record.id, { action: "put", item: note("stale-destination") });
    await rm(destination);
  }
  const staleFolder = path.join(store.folder, "renamed.md");
  const staleFile = path.join(staleFolder, "child.md");
  await mkdir(staleFolder);
  await writeFile(staleFile, "Old destination child");
  const stale = await store.open(staleFile);
  await readingStore(store, stale.id, { action: "put", item: note("stale-child") });
  await rm(staleFolder, { recursive: true });
  for (const moved of [false, true]) {
    const child = startWorker(t, store.folder, source.path, `
      const handle = await open(file, "r");
      const prototype = Object.getPrototypeOf(handle), write = prototype.writeFile;
      await handle.close();
      const pause = async () => { process.send("interrupted"); await once(process, "message"); };
      prototype.writeFile = async function(bytes, ...args) {
        const row = typeof bytes === "string" ? JSON.parse(bytes) : {};
        if (${moved} && row.move) await pause();
        await write.call(this, bytes, ...args);
        if (!${moved} && row.intent) { await this.sync(); await pause(); }
      };
      await moveReadingEntries(root, move => move(file, path.join(root, "renamed.md")));
    `);
    assert.equal(await workerMessage(child), "interrupted");
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    assert.deepEqual(await exit, [null, "SIGKILL"]);
    if (moved) await writeFile(source.path, "Replacement original path");
    else await writeFile(path.join(store.folder, "renamed.md"), "Unrelated destination");
    const reopened = new DocumentStore(store.folder);
    const scan = await reopened.scan(store.folder);
    assert.equal(scan.readingRecoveryWarning, false);
    const resolution = JSON.parse((await readFile(log, "utf8")).trimEnd().split("\n").at(-1));
    assert.deepEqual(resolution, moved ? { v: 1, move: { from: "source.md", to: "renamed.md" } } : { v: 1, cancel: true });
    const name = moved ? "renamed.md" : "source.md";
    const record = await reopened.open(path.join(store.folder, name));
    await reopened.save(record.id, "Saved before opening Reading Layers");
    assert.deepEqual((await readingStore(reopened, record.id, { action: "list" })).map(item => [item.id, item.document]), collisionOnly ? [] : [["seed", name], ["card", name]]);
    if (collisionOnly) {
      const vault = await readingStore(reopened, record.id, { action: "list", scope: "vault" });
      assert.deepEqual(vault.map(item => item.id).filter(id => id === "stale-destination"), moved ? [] : ["stale-destination"]);
      const other = await reopened.open(path.join(store.folder, "other.md"));
      assert.equal((await readingStore(reopened, moved ? record.id : other.id, { action: "put", item: note("unblocked") })).id, "unblocked");
    }
    if (moved) {
      const replacement = await reopened.open(source.path);
      assert.deepEqual(await readingStore(reopened, replacement.id, { action: "list" }), []);
    } else await rm(path.join(store.folder, "renamed.md"));
  }
});

test("folder moves transfer present history and clear stale destination history", async t => {
  const { store, source, log } = await fixture(t);
  const chapter = path.join(store.folder, "chapter");
  await mkdir(chapter);
  for (const name of ["stays.md", "gone.md"]) {
    const file = path.join(chapter, name);
    await writeFile(file, body);
    const record = await store.open(file);
    await readingStore(store, record.id, { action: "put", item: note(name) });
  }
  await rm(path.join(chapter, "gone.md"));
  await writeFile(path.join(chapter, "incoming.md"), "Incoming without history");
  for (const name of ["renamed", "empty"]) {
    const dir = path.join(store.folder, name), file = path.join(dir, "incoming.md");
    await mkdir(dir);
    await writeFile(file, "Deleted destination note");
    const record = await store.open(file);
    await readingStore(store, record.id, { action: "put", item: note(`stale-${name}`) });
    store.records.delete(record.id);
    await rm(dir, { recursive: true });
  }
  if (process.platform !== "win32") {
    const dir = path.join(store.folder, "renamed"), staleLink = path.join(dir, "link.md");
    await mkdir(dir);
    await writeFile(staleLink, "Old regular file");
    const stale = await store.open(staleLink);
    await readingStore(store, stale.id, { action: "put", item: note("stale-link") });
    store.records.delete(stale.id);
    await rm(dir, { recursive: true });
    await symlink("incoming.md", path.join(chapter, "link.md"));
  }
  const workspace = new Workspace(store.folder);
  const run = async operation => workspace.apply(await moveReadingEntries(store.folder,
    move => workspace.execute(operation, store, undefined, move)), store);
  const owners = async () => Object.fromEntries((await readingStore(store, source.id, { action: "list", scope: "vault" })).filter(item => item.id !== "stale-link").map(item => [item.id, item.document]));
  await run({ action: "rename", path: chapter, name: "renamed" });
  await assert.rejects(stat(chapter), { code: "ENOENT" });
  if (process.platform !== "win32") assert.equal(await readFile(path.join(store.folder, "renamed", "link.md"), "utf8"), "Incoming without history");
  assert.equal(await readFile(path.join(store.folder, "renamed", "stays.md"), "utf8"), body);
  assert.deepEqual(await owners(), { "gone.md": "chapter/gone.md", "stays.md": "renamed/stays.md", "stale-empty": "empty/incoming.md" });
  const incoming = await store.open(path.join(store.folder, "renamed", "incoming.md"));
  assert.deepEqual(await readingStore(store, incoming.id, { action: "list" }), []);
  await run({ action: "undo" });
  assert.deepEqual(await owners(), { "gone.md": "chapter/gone.md", "stays.md": "chapter/stays.md", "stale-empty": "empty/incoming.md" });
  await rm(path.join(chapter, "stays.md"));
  await run({ action: "rename", path: chapter, name: "empty" });
  assert.ok((await stat(path.join(store.folder, "empty"))).isDirectory());
  assert.deepEqual(await owners(), { "gone.md": "chapter/gone.md", "stays.md": "chapter/stays.md" });
  assert.deepEqual(await readingStore(store, incoming.id, { action: "list" }), []);
  const commits = (await readFile(log, "utf8")).trimEnd().split("\n").map(JSON.parse);
  assert.equal(commits.some(row => row.trash), false);
  assert.deepEqual(commits.at(-2).intent.files, []);
  assert.deepEqual(commits.at(-2).intent.collisions, ["incoming.md"]);
  assert.deepEqual(commits.at(-1).move, { from: "chapter", to: "empty" });
});

test("folder rename refuses to strand history for an unreadable tracked note", {
  skip: process.platform === "win32" || process.getuid() === 0,
}, async t => {
  const { store, source } = await fixture(t);
  const chapter = path.join(store.folder, "chapter"), file = path.join(chapter, "protected.md");
  await mkdir(chapter);
  await writeFile(file, body);
  const record = await store.open(file);
  await readingStore(store, record.id, { action: "put", item: note("protected") });
  await chmod(file, 0);
  const workspace = new Workspace(store.folder);
  const rename = { action: "rename", path: chapter, name: "renamed" };
  await assert.rejects(moveReadingEntries(store.folder, move => workspace.execute(rename, store, undefined, move)), {
    message: translate("Cannot move a tracked note that is unreadable."),
  });
  await assert.rejects(stat(path.join(store.folder, "renamed")), { code: "ENOENT" });
  await chmod(file, 0o600);
  assert.equal(await readFile(file, "utf8"), body);
  assert.deepEqual((await readingStore(store, source.id, { action: "list", scope: "vault" })).map(item => item.document), ["chapter/protected.md"]);
});

test("rating belongs to the reviewed card and survives unrelated path reuse", async t => {
  const { store, source, other } = await fixture(t);
  for (const record of [source, other]) await readingStore(store, record.id, { action: "put", item: { type: "card", id: "same", front: "Q", back: "A" } });
  const put = owner => readingStore(store, source.id, { action: "put", owner, item: { type: "answer", id: "rating", cardId: "same", rating: 5 } });
  await assert.rejects(put("missing.md"));
  assert.equal((await put("other.md")).document, "other.md");
  assert.deepEqual((await readingStore(store, source.id, { action: "list", types: ["answer"] })), []);
  const workspace = new Workspace(store.folder), reused = path.join(store.folder, "reused.md");
  await writeFile(reused, "Other content");
  await moveReadingEntries(store.folder, move => workspace.execute({ action: "rename", path: source.path, name: "moved.md" }, store, undefined, move));
  await moveReadingEntries(store.folder, move => workspace.execute({ action: "rename", path: reused, name: "source.md" }, store, undefined, move));
  assert.deepEqual((await readingStore(store, other.id, { action: "list", types: ["answer"] })).map(item => item.rating), [5]);
});

test("ambiguous fingerprints remain pending until one path matches", async t => {
  const { store, source, other, log } = await fixture(t);
  await readingStore(store, source.id, { action: "put", item: note("original") });
  const intent = { from: "source.md", to: "other.md", fingerprint: `${Buffer.byteLength(body)}:${digest(body)}` };
  const awaiting = JSON.stringify({ v: 1, intent }) + "\n";
  await appendFile(log, awaiting);
  for (const content of [body, "Neither file matches"]) {
    await writeFile(source.path, content);
    await writeFile(other.path, content);
    assert.equal((await new DocumentStore(store.folder).scan(store.folder)).readingRecoveryWarning, true);
    assert.ok((await readFile(log, "utf8")).endsWith(awaiting));
    for (const record of [source, other]) {
      await assert.rejects(readingStore(store, record.id, { action: "put", item: note("blocked") }), {
        code: "LEARNING_ERROR", message: translate("Resolve the pending reading move before editing reading history."),
      });
    }
  }
  await writeFile(other.path, body);
  assert.equal((await new DocumentStore(store.folder).scan(store.folder)).readingRecoveryWarning, false);
  assert.deepEqual((await readingStore(store, other.id, { action: "list" })).map(item => item.id), ["original"]);
  await readingStore(store, other.id, { action: "put", item: note("unblocked") });
});

test("Trash hides history from unrelated replacements and restores it when the original file returns", async t => {
  const { store, source, other, log } = await fixture(t);
  const workspace = new Workspace(store.folder);
  const original = source.path;
  await readingStore(store, source.id, { action: "put", item: note("trashed") });
  const trash = handler => moveReadingEntries(store.folder, () => workspace.execute({ action: "trash", path: original }, store, handler), original);
  await assert.rejects(trash(async () => {
    const journal = await readFile(log, "utf8");
    assert.equal(JSON.parse(journal.trimEnd().split("\n").at(-1)).trash.path, "source.md");
    throw new Error("Trash refused");
  }), /Trash refused/);
  assert.deepEqual((await readingStore(store, source.id, { action: "list" })).map(item => item.id), ["trashed"]);
  const change = await trash(file => rm(file));
  workspace.apply(change, store);
  await writeFile(original, "Replacement");
  const replacement = await store.open(original);
  assert.deepEqual(await readingStore(store, replacement.id, { action: "list" }), []);
  assert.deepEqual(await readingStore(store, other.id, { action: "list", scope: "vault" }), []);
  const journal = await readFile(log, "utf8");
  const { trash: { id } } = journal.trimEnd().split("\n").map(JSON.parse).filter(row => row.trash).at(-1);
  assert.equal(hasTrash(readJournal(journal), id), true, "fingerprinted trash snapshot waits for exact restore");
  // Restoring the exact original bytes brings the trashed layers back.
  await writeFile(original, body, "utf8");
  const restored = await store.open(original);
  assert.deepEqual((await readingStore(store, restored.id, { action: "list" })).map(item => item.id), ["trashed"]);
  assert.equal(hasTrash(readJournal(await readFile(log, "utf8")), id), false);
});

test("vault recovery completes a pending purge marker after a crash", async t => {
  const { store, source, sidecar, log } = await fixture(t);
  await readingStore(store, source.id, { action: "put", item: note("trashed") });
  const workspace = new Workspace(store.folder), original = source.path;
  const change = await moveReadingEntries(store.folder, () => workspace.execute({ action: "trash", path: original }, store, async file => {
    await rename(file, path.join(path.dirname(store.folder), "trashed.md"));
    await appendFile(log, "torn");
  }), original);
  workspace.apply(change, store);
  const before = await readFile(log, "utf8");
  const { trash: { id } } = before.split("\n").filter(row => row.endsWith("}")).map(JSON.parse).find(row => row.trash);
  assert.equal(hasTrash(readJournal(before), id), true);
  await writeFile(path.join(sidecar, `purge-${id}`), "");
  assert.equal(await recoverReadingVault(store.folder), false);
  assert.equal(hasTrash(readJournal(await readFile(log, "utf8")), id), false);
  await assert.rejects(stat(original), { code: "ENOENT" });
});

test("an invalid rating timestamp cannot stop valid cards from being reviewed", async t => {
  const { store, source, log } = await fixture(t);
  await readingStore(store, source.id, { action: "put", item: { id: "valid-card", type: "card", front: "Q", back: "A" } });
  await appendFile(log, JSON.stringify({ v: 1, entry: { id: "bad-answer", type: "answer", cardId: "valid-card", rating: 5, document: "source.md", at: "not a date" } }) + "\n");
  const entries = await readingStore(store, source.id, { action: "list" });
  const { records } = deckQueueRecords(entries, parseStudyText(""), () => "n-source", () => "rev");
  assert.deepEqual(records.map(record => [record.op, record.front]), [["card", "Q"]]);
});

test("bad journal rows are reported and do not hide committed history", async t => {
  const { store, source, log } = await fixture(t);
  await readingStore(store, source.id, { action: "put", item: note("original") });
  await appendFile(log, JSON.stringify({ v: 1, intent: { from: "source.md", to: "../other.md" } }) + "\n");
  await appendFile(log, Buffer.from([0xff, 10]));
  const reopened = new DocumentStore(store.folder);
  assert.equal((await reopened.scan(store.folder)).readingRecoveryWarning, true);
  const record = await reopened.open(source.path);
  await readingStore(reopened, record.id, { action: "put", item: note("next") });
  assert.deepEqual((await readingStore(reopened, record.id, { action: "list" })).map(item => item.id), ["original", "next"]);
  await appendFile(log, JSON.stringify({ v: 1, move: { from: "source.md", to: "other.md" } }) + "\n");
  assert.deepEqual((await readingStore(reopened, record.id, { action: "list" })).map(item => item.id), ["original", "next"]);
  if (process.platform !== "win32") {
    const literal = path.join(store.folder, "literal\\slash.md");
    await writeFile(literal, body);
    const original = await store.open(literal);
    await readingStore(store, original.id, { action: "put", item: { id: "literal-card", type: "card", front: "Q", back: "A" } });
    await readingStore(store, source.id, { action: "put", owner: "literal\\slash.md", item: { id: "literal-rating", type: "answer", cardId: "literal-card", rating: 5 } });
    const workspace = new Workspace(store.folder);
    const change = await moveReadingEntries(store.folder, move => workspace.execute({ action: "rename", path: literal, name: "clean.md" }, store, undefined, move));
    workspace.apply(change, store);
    assert.deepEqual((await readingStore(store, original.id, { action: "list" })).map(item => [item.id, item.document]), [["literal-card", "clean.md"], ["literal-rating", "clean.md"]]);
  }
});

test("the last card slot is exclusive and existing cards remain editable", async t => {
  const { store, source } = await fixture(t);
  const put = id => readingStore(store, source.id, { action: "put", item: { id, type: "card", front: "Q", back: "A" } });
  for (let i = 0; i < 9; i++) await put(`card-${i}`);
  assert.deepEqual((await Promise.allSettled([put("first"), put("second")])).map(result => result.status).sort(), ["fulfilled", "rejected"]);
  await put("card-0");
  assert.equal((await readingStore(store, source.id, { action: "list" })).length, 10);
});

test("anchors follow normalization, movement and minor edits without guessing unrelated text", () => {
  const anchor = readingAnchor(note("n").anchor), notes = [{ id: "n", anchor }];
  assert.equal(anchor.hash, readingAnchor({ ...anchor, block: `  ${body.replaceAll(" ", " \n \t")}  ` }).hash);
  assert.notEqual(anchor.hash, readingAnchor({ ...anchor, headings: ["Another title", "Topic"] }).hash);
  const resolve = blocks => resolveReadingAnchors(notes, blocks)[0].line;
  assert.equal(resolve([block("Other text", 2), block(body, 9)]), 9);
  assert.equal(resolve([block(body.replace("spelling", "speling"), 14)]), 14);
  assert.equal(resolve([block(body, 9, ["Moved"])]), 9);
  assert.equal(resolve([block("No original material here.", 4)]), null);
  assert.equal(resolve([block(body, 7), block(body, 9)]), null);
  assert.equal(resolve([block(body, 4), block(body, 5)]), null);
  assert.equal(resolve([block(body, 4, ["Renamed"]), block(body, 5, ["Renamed"])]), null);
  assert.equal(resolve([block(body, 4, ["Elsewhere"]), block(body, 5)]), 5);
  const almost = body.replace("spelling", "speling");
  assert.equal(resolve([block(almost, 8), block(almost, 9), block(almost, 10)]), null);
});

test("vault journal serializes writers, compacts updates and rebuilds after a torn append", async t => {
  const { store, source, other, sidecar, log, index } = await fixture(t);
  const get = (id = source.id, scope) => readingStore(store, id, { action: "list", scope });
  const put = (item, id = source.id) => readingStore(store, id, { action: "put", item });
  assert.deepEqual(await get(), []);
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  await Promise.all([put(note("first")), put(note("other"), other.id), put({ id: "card", type: "card", front: "Question?", back: "Answer" })]);
  const journal = await readFile(log, "utf8");
  assert.equal(journal.trimEnd().split("\n").length, 3);
  await appendFile(log, '{"v":1,"entry":{"body":"torn', "utf8");
  await mkdir(index);
  assert.deepEqual((await get()).map(item => item.id).sort(), ["card", "first"]);
  assert.ok((await stat(index)).isDirectory());
  await put({ ...note("first"), body: "Updated" });
  const recovered = await readFile(log, "utf8");
  assert.ok(recovered.startsWith(journal));
  assert.equal(recovered.trimEnd().split("\n").map(JSON.parse).length, 4);
  const items = await get(source.id, "vault");
  assert.equal(items.length, 3);
  assert.equal(items.find(item => item.id === "first").body, "Updated");
  assert.match(readingMarkdown(items), /Updated/);
  assert.match(readingMarkdown(items), /Question\?[\s\S]*Answer/);
  assert.equal(await readFile(source.path, "utf8"), body);
  await appendFile(log, "damaged\n", "utf8");
  assert.deepEqual(await get(source.id, "vault"), items);
  assert.equal(await readFile(log, "utf8"), recovered + "damaged\n");
  await put(note("after-damage"));
  assert.deepEqual((await get(source.id, "vault")).map(item => item.id).sort(), [...items.map(item => item.id), "after-damage"].sort());
  assert.ok((await readFile(log, "utf8")).startsWith(recovered + "damaged\n"));
});

test("sidecar isolates outside open documents and refuses unsafe links and malformed writes", async t => {
  const { store, source, external, sidecar, log, outside } = await fixture(t);
  const put = (item, id = source.id) => readingStore(store, id, { action: "put", item });
  // An open saved document outside the open folder uses its own store and never touches the open folder's sidecar.
  const outsideSaved = await put(note("external"), external.id);
  assert.equal(outsideSaved.id, "external");
  assert.deepEqual((await readingStore(store, external.id, { action: "list" })).map(item => item.id), ["external"]);
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  const draft = store.registerDraft({ id: "unsaved-draft", name: "Untitled.md", content: "# Draft\n" });
  await assert.rejects(put(note("draft"), draft.id), /save|保存/i);
  await assert.rejects(put({ ...note("invalid"), body: " " }), /Invalid|无效/);
  for (const item of [
    { id: "old", type: "highlight", text: "Unsupported" },
    { id: "old", type: "schedule", cardId: "card", dueAt: "2026-11-22", intervalDays: 1, repetitions: 1, easeFactor: 2.5 },
    { id: "old", type: "payload", markdown: "Unsupported" },
  ]) {
    await assert.rejects(put(item), /Invalid|无效/);
    await assert.rejects(readingStore(store, source.id, { action: "list", types: [item.type] }), /Invalid|无效/);
  }
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  const otherDirectory = path.dirname(outside);
  await symlink(otherDirectory, sidecar, "junction");
  await assert.rejects(put(note("unsafe-parent")), /unsafe|不安全/);
  await assert.rejects(stat(path.join(otherDirectory, "store.jsonl")), { code: "ENOENT" });
  await rm(sidecar);
  await mkdir(sidecar);
  await link(outside, log);
  await assert.rejects(put(note("unsafe-file")), /unsafe|不安全/);
  assert.equal(await readFile(outside, "utf8"), body);
});
