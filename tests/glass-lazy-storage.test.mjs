import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { readGlassSettings, writeGlass, writeShared } from "../electron/glass-state.mjs";
import { lockDirectory, unlockDirectory } from "./readonly-dir.mjs";

const anchor = { version: 2, landmarks: [{ kind: "block", block: "A paragraph.", headings: ["Note"] }] };
const sticky = { kind: "sticky", text: "Remember", anchor };
const ink = { kind: "ink", tool: "pen", color: "#24292f", size: 4,
  parts: [{ box: { kind: "block" }, anchor, points: [[0.1, 0.1, 0.5], [0.3, 0.2, 0.6]] }] };

async function vault(t) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-lazy-glass-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data"), cacheDir = path.join(home, "cache");
  await mkdir(root);
  await mkdir(appData);
  await writeFile(path.join(root, "note.md"), "# Note\n\nA paragraph.\n");
  return { root, appData, cacheDir };
}
const open = environment => new GlassService({ ...environment, device: "lazy-device" }).open();
const absent = root => assert.rejects(stat(path.join(root, ".omarkie")), error => error.code === "ENOENT");

async function readAll(service) {
  for (const action of ["list", "show", "layers", "study-state", "reading-state", "timeline", "growth", "swap-state", "srs-note"])
    await service.request({ action, note: "note.md" });
  await service.request({ action: "srs-due" });
  await service.request({ action: "flush" });
  await assert.rejects(service.request({ action: "board", mode: "load", note: "note.md", magnet: "missing" }), /Board not found/);
}

async function snapshot(root) {
  const files = new Map();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const metadata = await stat(file);
    files.set(path.relative(root, file), { mtime: metadata.mtimeMs, bytes: entry.isFile() ? await readFile(file, "utf8") : null });
  }
  return files;
}

for (const readonly of [false, true]) test(`opening, switches and real index reads leave a fresh ${readonly ? "read-only" : "writable"} vault untouched`, { skip: readonly && process.getuid?.() === 0 && "root ignores read-only file modes" }, async t => {
  const environment = await vault(t), { root, appData, cacheDir } = environment;
  if (readonly) await lockDirectory(root);
  let service, sync;
  try {
    service = await open(environment);
    sync = new GlassSync({ service, appData, cacheDir });
    service.sync = sync;
    await sync.start();
    await sync.whenIdle();
    await readAll(service);
    await writeGlass(root, true, { appData });
    await writeShared(root, true, { appData });
    await readAll(service);
    await sync.map();
    assert.ok((await sync.find({ query: "paragraph" })).count > 0);
    await sync.focus();
    await absent(root);
    assert.equal(service.status().initialized, false);
    const registry = JSON.parse(await readFile(path.join(appData, "glass-vaults", "roots.json"), "utf8"));
    await assert.rejects(stat(path.join(appData, "glass-vaults", registry[root].vaultId, "settings.json")), error => error.code === "ENOENT");
    const changed = await Promise.all([
      service.request({ action: "add", note: "note.md", magnet: "sticky-first", fields: sticky }),
      service.request({ action: "add", note: "note.md", magnet: "ink-first", fields: ink }),
    ]);
    assert.ok(changed.every(reply => reply.saved));
    assert.equal(new Set(changed.map(reply => reply.id)).size, 1, "concurrent first edits share one note identity");
    assert.equal(new Set(changed.map(reply => reply.vaultId)).size, 1, "concurrent first edits initialize one store");
    const records = (await readFile(path.join(service.storeDir, "notes.jsonl"), "utf8")).trim().split("\n");
    assert.equal(records.length, 1);
    if (readonly) await absent(root);
    else assert.ok((await stat(path.join(root, ".omarkie", "settings.json"))).isFile());
    await sync.close(); sync = null;
    await service.close(); service = null;
    service = await open(environment);
    await readAll(service);
    assert.deepEqual((await service.request({ action: "list", note: "note.md" })).magnets.map(mark => mark.id).sort(), ["ink-first", "sticky-first"]);
    assert.deepEqual(await readGlassSettings(root, { appData }), { version: 1, visible: true, neverOnline: false, shared: true });
  } finally {
    await sync?.close();
    await service?.close();
    if (readonly) await unlockDirectory(root);
  }
});

test("an existing store is byte-for-byte and timestamp-for-timestamp unchanged by passive open and reads", async t => {
  const environment = await vault(t);
  let service = await open(environment);
  await service.request({ action: "add", note: "note.md", fields: sticky });
  const store = service.storeDir;
  await service.close();
  const before = await snapshot(store);
  service = await open(environment);
  const sync = new GlassSync({ service, appData: environment.appData, cacheDir: environment.cacheDir });
  service.sync = sync;
  try {
    await sync.start();
    await sync.whenIdle();
    await readAll(service);
  } finally { await sync.close(); await service.close(); }
  assert.deepEqual(await snapshot(store), before);
});

test("read-only vault reads work, while unavailable mutation storage reports the actual filesystem error", { skip: process.getuid?.() === 0 && "root ignores read-only file modes" }, async t => {
  const environment = await vault(t);
  await lockDirectory(environment.root);
  await lockDirectory(environment.appData);
  let service;
  try {
    service = await open(environment);
    await readAll(service);
    await absent(environment.root);
    await assert.rejects(service.request({ action: "add", note: "note.md", fields: sticky }), error => ["EACCES", "EPERM", "EROFS"].includes(error.code));
    assert.equal(service.status().initialized, false);
    await absent(environment.root);
  } finally {
    await service?.close();
    await unlockDirectory(environment.appData);
    await unlockDirectory(environment.root);
  }
});

test("an existing read-only store remains readable and refuses mutations without replacing its data", { skip: process.getuid?.() === 0 && "root ignores read-only file modes" }, async t => {
  const environment = await vault(t);
  let service = await open(environment);
  await service.request({ action: "add", note: "note.md", magnet: "kept", fields: sticky });
  const store = service.storeDir, vaultId = service.vaultId;
  await service.close();
  await lockDirectory(store);
  try {
    service = await open(environment);
    assert.equal((await service.request({ action: "list", note: "note.md" })).magnets[0].id, "kept");
    await assert.rejects(service.request({ action: "add", note: "note.md", fields: ink }),
      error => ["EACCES", "EPERM", "EROFS"].includes(error.code));
    assert.equal((await service.request({ action: "list", note: "note.md" })).magnets[0].id, "kept");
    await assert.rejects(stat(path.join(environment.appData, "glass-vaults", vaultId, "settings.json")), error => error.code === "ENOENT");
  } finally {
    await service?.close();
    await unlockDirectory(store);
  }
});

test("a pre-existing non-Glass .omarkie folder does not acquire Glass storage from a switch", async t => {
  const { root, appData } = await vault(t);
  await mkdir(path.join(root, ".omarkie"));
  await writeFile(path.join(root, ".omarkie", "unrelated.json"), "{}");
  await writeGlass(root, true, { appData });
  await writeShared(root, true, { appData });
  assert.deepEqual(await readdir(path.join(root, ".omarkie")), ["unrelated.json"]);
});

test("a switch saved while the first edit creates the store survives a fresh read", async t => {
  const environment = await vault(t), { root, appData } = environment;
  const service = await open(environment);
  t.after(() => service.close());
  await Promise.all([service.request({ action: "add", note: "note.md", ...sticky }), writeGlass(root, true, { appData })]);
  assert.equal((await readGlassSettings(root, { appData })).visible, true);
});
