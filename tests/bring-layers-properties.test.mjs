// Formal verification property tests for cross-folder Bring invariants:
// 1. Non-destructive copy: bringing never modifies/deletes any source file or destination Markdown bytes.
// 2. No overwrite: bringing never overwrites existing marks, boards, or study memory at the destination.
// 3. No unconfirmed guess: moved/renamed+edited notes are never attached without explicit confirmation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import fc from "fast-check";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { readingStore } from "../electron/reading-store.mjs";
import { storeHomesIn } from "../electron/store-home.mjs";
import { copyNoteMemory } from "../shared/note-memory.mjs";

const scratch = [];
after(async () => {
  for (const root of scratch) await rm(root, { recursive: true, force: true });
});

const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(index) { return [...map.keys()][index] ?? null; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

function fakeDocStore(folder, relPath) {
  const full = path.join(folder, ...relPath.split("/"));
  return {
    folder,
    records: new Map([["doc-1", { id: "doc-1", path: full }]]),
    require(id) { return this.records.get(id); },
  };
}

async function snapshotFiles(root) {
  const result = {};
  async function walk(dir, prefix) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === "journal.lock" || entry.name === "writer.lock") continue;
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, name);
      else if (entry.isFile()) result[name] = sha(await readFile(full));
    }
  }
  await walk(root, "");
  return result;
}

const SEED = 20261230;

test("Property: bringing any subset of layers never alters source folder, destination Markdown bytes, or existing destination marks", async () => {
  const cases = fc.sample(
    fc.record({
      hasHighlight: fc.boolean(),
      hasGlass: fc.boolean(),
      hasBoard: fc.boolean(),
      destHasHighlight: fc.boolean(),
      destHasBoard: fc.boolean(),
      edited: fc.boolean(),
      bodyWord: fc.stringMatching(/^[A-Za-z]{6,14}$/),
    }).filter(c => c.hasHighlight || c.hasGlass),
    { numRuns: 12, seed: SEED },
  );

  for (const [index, spec] of cases.entries()) {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), `omarkie-fv-bring-${index}-`)));
    scratch.push(root);
    const data = path.join(root, "data"), cache = path.join(root, "cache");
    const srcVault = path.join(root, "src"), dstVault = path.join(root, "dst");
    await Promise.all([data, cache, srcVault, dstVault].map(dir => mkdir(dir, { recursive: true })));

    const para = `Paragraph about ${spec.bodyWord} pathways and energy metabolism.`;
    const md = `# Topic ${spec.bodyWord}\n\n${para}\n`;
    const anchor = { block: para, headings: [`Topic ${spec.bodyWord}`], line: 3, quote: spec.bodyWord };
    const dstMd = spec.edited ? `${md}\nExtra edited sentence for ${spec.bodyWord}.\n` : md;
    await writeFile(path.join(srcVault, "note.md"), md, "utf8");
    await writeFile(path.join(dstVault, "note.md"), dstMd, "utf8");

    storeHomesIn(data);
    const srcService = await new GlassService({ root: srcVault, appData: data, device: "fv-device" }).open();
    const srcSync = new GlassSync({ service: srcService, cacheDir: cache, appData: data, watcherFactory: async () => ({ close() {} }) });
    srcService.sync = srcSync;
    await srcSync.start();
    await srcSync.whenIdle();
    try {
      if (spec.hasHighlight) {
        await readingStore(fakeDocStore(srcVault, "note.md"), "doc-1", {
          action: "put",
          item: { id: "hl-shared", type: "mark", sheet: "default", colour: "yellow", start: 16, end: 16 + spec.bodyWord.length, anchor },
        });
        await srcSync.trackReadingNote("note.md");
      }
      if (spec.hasGlass) {
        await srcService.request({ action: "add", note: "note.md", kind: "note", text: `sticky-${spec.bodyWord}` });
      }
      if (spec.hasBoard) {
        await writeFile(path.join(srcVault, "note.canvas"), JSON.stringify({
          nodes: [{ id: "src-n", type: "file", file: "note.md", x: 0, y: 0, width: 200, height: 100 }],
          edges: [],
        }), "utf8");
      }
      await srcSync.whenIdle();
    } finally {
      await srcSync.close();
      await srcService.close();
    }

    const srcSnapshotBefore = await snapshotFiles(srcVault);
    const dstMdBefore = await readFile(path.join(dstVault, "note.md"));

    const existingCanvas = JSON.stringify({ nodes: [{ id: "dst-keep", type: "text", text: "dest-owned", x: 0, y: 0, width: 200, height: 100 }], edges: [] });
    if (spec.destHasBoard) await writeFile(path.join(dstVault, "note.canvas"), existingCanvas, "utf8");

    storeHomesIn(data);
    const dstService = await new GlassService({ root: dstVault, appData: data, device: "fv-device" }).open();
    const dstSync = new GlassSync({ service: dstService, cacheDir: cache, appData: data, watcherFactory: async () => ({ close() {} }) });
    dstService.sync = dstSync;
    await dstSync.start();
    await dstSync.whenIdle();
    try {
      if (spec.destHasHighlight) {
        await readingStore(fakeDocStore(dstVault, "note.md"), "doc-1", {
          action: "put",
          item: { id: "hl-shared", type: "mark", sheet: "default", colour: "pink", start: 16, end: 16 + spec.bodyWord.length, anchor },
        });
      }

      // Rule 3: edited notes must NEVER be brought without explicit confirmation.
      const unconfirmed = await dstSync.bring();
      if (spec.edited) {
        assert.equal(unconfirmed.brought.length, 0, `case ${index}: edited note must not attach without confirmation`);
        const offerItem = dstSync.offer?.notes?.[0];
        if (offerItem) {
          assert.equal(offerItem.fuzzy, true);
          await dstSync.bring({
            note: offerItem.path,
            confirm: { sourceVaultId: offerItem.from, sourcePath: offerItem.sourcePath, sourceNoteId: offerItem.id },
          });
        }
      }

      // Rule 1: source folder bytes and destination Markdown bytes are completely unchanged.
      assert.deepEqual(await snapshotFiles(srcVault), srcSnapshotBefore, `case ${index}: source vault modified`);
      assert.deepEqual(await readFile(path.join(dstVault, "note.md")), dstMdBefore, `case ${index}: destination Markdown bytes changed`);

      // Rule 2: existing destination highlight and .canvas board are never overwritten.
      if (spec.destHasHighlight) {
        const marks = await readingStore(fakeDocStore(dstVault, "note.md"), "doc-1", { action: "list", types: ["mark"] });
        assert.equal(marks.find(m => m.id === "hl-shared")?.colour, "pink", `case ${index}: destination highlight overwritten`);
      }
      if (spec.destHasBoard) {
        assert.equal(await readFile(path.join(dstVault, "note.canvas"), "utf8"), existingCanvas, `case ${index}: destination board overwritten`);
      }
    } finally {
      await dstSync.close();
      await dstService.close();
    }
  }
});

test("Property: copyNoteMemory preserves every source key and never overwrites existing destination keys", () => {
  fc.assert(
    fc.property(
      fc.record({
        srcRead: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        dstRead: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        srcMiss: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        dstMiss: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        srcBoard: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        dstBoard: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        srcLive: fc.option(fc.constant("1"), { nil: null }),
        dstLive: fc.option(fc.constant("0"), { nil: null }),
      }),
      spec => {
        const srcVault = "/vault-a", dstVault = "/vault-b";
        const srcRel = "Sub/note.md", dstRel = "note.md";
        const srcMem = JSON.stringify([srcVault, srcRel]);
        const dstMem = JSON.stringify([dstVault, dstRel]);
        const init = {};
        if (spec.srcRead !== null) init[`omarkie-fold-read:${srcMem}`] = spec.srcRead;
        if (spec.dstRead !== null) init[`omarkie-fold-read:${dstMem}`] = spec.dstRead;
        if (spec.srcMiss !== null) init[`omarkie-fold-misses:${srcMem}`] = spec.srcMiss;
        if (spec.dstMiss !== null) init[`omarkie-fold-misses:${dstMem}`] = spec.dstMiss;
        if (spec.srcBoard !== null) init[`omarkie:board-layer:${srcVault}\0${srcRel}`] = spec.srcBoard;
        if (spec.dstBoard !== null) init[`omarkie:board-layer:${dstVault}\0${dstRel}`] = spec.dstBoard;
        if (spec.srcLive !== null) init[`omarkie:live-preview:${srcVault}/${srcRel}`] = spec.srcLive;
        if (spec.dstLive !== null) init[`omarkie:live-preview:${dstVault}/${dstRel}`] = spec.dstLive;

        const storage = fakeStorage(init);
        copyNoteMemory(srcVault, srcRel, dstVault, dstRel, storage);

        // Source keys must all remain untouched.
        assert.equal(storage.getItem(`omarkie-fold-read:${srcMem}`), spec.srcRead);
        assert.equal(storage.getItem(`omarkie-fold-misses:${srcMem}`), spec.srcMiss);
        assert.equal(storage.getItem(`omarkie:board-layer:${srcVault}\0${srcRel}`), spec.srcBoard);
        assert.equal(storage.getItem(`omarkie:live-preview:${srcVault}/${srcRel}`), spec.srcLive);

        // Destination keys keep existing values (merging read/miss lists) and never drop destination data.
        assert.equal(storage.getItem(`omarkie-fold-read:${dstMem}`), spec.dstRead ?? spec.srcRead);
        assert.equal(storage.getItem(`omarkie-fold-misses:${dstMem}`), spec.dstMiss ?? spec.srcMiss);
        assert.equal(storage.getItem(`omarkie:board-layer:${dstVault}\0${dstRel}`), spec.dstBoard ?? spec.srcBoard);
        assert.equal(storage.getItem(`omarkie:live-preview:${dstVault}/${dstRel}`), spec.dstLive ?? spec.srcLive);
      },
    ),
    { numRuns: 200, seed: SEED },
  );
});
