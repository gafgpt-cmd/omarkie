// Intent: unit and formal property verification for note layer persistence across external moves
// (fault 1), single-file vs parent-folder stores (fault 2), per-note localStorage re-keying on
// rename/move (fault 10), and Trash/restore without leaking to unrelated replacements (fault 11).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import fc from "fast-check";
import { MISS_STORE, READ_STORE } from "../shared/fold-personal.mjs";
import { BOARD_LAYER_STORE, LIVE_PREVIEW_STORE, STRIP_STORE, migrateVaultMemory, moveNoteMemory } from "../shared/note-memory.mjs";
import { studyMemory } from "../shared/study-sections.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { followRename } from "../electron/canvas-store.mjs";
import { findExistingAncestorStore, resolveNoteScope } from "../electron/note-scope.mjs";
import { findStrandedReadingMoves, followReadingMove, moveReadingEntries, readingStore, recoverReadingVault, trackedReadingDocuments } from "../electron/reading-store.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { keepStoresAway, storeHomesIn } from "../electron/store-home.mjs";
import { Workspace } from "../electron/workspace.mjs";
import { planMoves } from "../shared/glass-moves.mjs";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(index) { return [...map.keys()][index] ?? null; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
    entries() { return Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b))); },
  };
}

// Formal Rule 1 (property test): for any vault, moved file or subfolder path, and destination
// inside the vault, moveNoteMemory re-keys every Fold read-progress, exam-miss, strip-choice,
// board-layer and Live Preview entry under the moved path to the new path without touching
// unrelated entries or overwriting existing destination entries; and migrateVaultMemory merges
// child-vault entries into a parent vault with its relative prefix without losing parent progress.
test("property: per-note localStorage re-keying preserves moved and migrated entries without clobbering siblings or existing destinations", () => {
  const numRuns = Number(process.env.OMARKIE_FV_RUNS) || 80;
  const seed = 0x5eed1010;
  const segmentArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/);
  const specArb = fc.record({
    windows: fc.boolean(),
    folderMove: fc.boolean(),
    dirA: segmentArb,
    dirB: segmentArb,
    noteA: segmentArb,
    noteB: segmentArb,
    sibling: segmentArb,
    destOccupied: fc.boolean(),
    readKeys: fc.uniqueArray(segmentArb, { minLength: 1, maxLength: 3 }),
    parentReadKeys: fc.uniqueArray(segmentArb, { minLength: 1, maxLength: 2 }),
  }).filter(s => s.dirA !== s.dirB && s.noteA !== s.noteB && s.sibling !== s.noteA && s.sibling !== s.noteB);

  fc.assert(fc.property(specArb, spec => {
    const sep = spec.windows ? "\\" : "/";
    const vault = spec.windows ? "C:\\Course" : "/course";
    const fromRel = spec.folderMove ? `${spec.dirA}/${spec.noteA}.md` : `${spec.dirA}/${spec.noteA}.md`;
    const toRel = spec.folderMove ? `${spec.dirB}/${spec.noteA}.md` : `${spec.dirA}/${spec.noteB}.md`;
    const siblingRel = `${spec.dirA}/${spec.sibling}.md`;
    const fromPath = spec.folderMove ? `${vault}${sep}${spec.dirA}` : `${vault}${sep}${spec.dirA}${sep}${spec.noteA}.md`;
    const toPath = spec.folderMove ? `${vault}${sep}${spec.dirB}` : `${vault}${sep}${spec.dirA}${sep}${spec.noteB}.md`;
    const fromAbs = `${vault}${sep}${fromRel.split("/").join(sep)}`;
    const toAbs = `${vault}${sep}${toRel.split("/").join(sep)}`;
    const siblingAbs = `${vault}${sep}${siblingRel.split("/").join(sep)}`;

    const readVal = JSON.stringify(spec.readKeys);
    const missVal = JSON.stringify([{ id: "m1", cue: "Q", answer: "A", count: 1, evidence: [] }]);
    const stripVal = JSON.stringify({ seen: true, keep: { navigation: true } });
    const boardVal = JSON.stringify({ visible: true, opacity: 75 });
    const siblingRead = JSON.stringify(["sibling#0"]);

    const seedMap = {
      [READ_STORE + studyMemory(vault, fromRel)]: readVal,
      [MISS_STORE + studyMemory(vault, fromRel)]: missVal,
      [STRIP_STORE + studyMemory(vault, fromRel)]: stripVal,
      [`${BOARD_LAYER_STORE}${vault}\0${fromRel}`]: boardVal,
      [`${LIVE_PREVIEW_STORE}${fromAbs}`]: "1",
      [READ_STORE + studyMemory(vault, siblingRel)]: siblingRead,
      [`${LIVE_PREVIEW_STORE}${siblingAbs}`]: "0",
    };
    if (spec.destOccupied) {
      seedMap[READ_STORE + studyMemory(vault, toRel)] = JSON.stringify(["existing#0"]);
    }

    const storage = memoryStorage(seedMap);
    const moved = moveNoteMemory(fromPath, toPath, storage);
    assert.equal(moved, true);

    if (spec.destOccupied) {
      // Existing destination entry is never overwritten; source key stays intact.
      assert.equal(storage.getItem(READ_STORE + studyMemory(vault, toRel)), JSON.stringify(["existing#0"]));
      assert.equal(storage.getItem(READ_STORE + studyMemory(vault, fromRel)), readVal);
    } else {
      assert.equal(storage.getItem(READ_STORE + studyMemory(vault, toRel)), readVal);
      assert.equal(storage.getItem(READ_STORE + studyMemory(vault, fromRel)), null);
    }
    assert.equal(storage.getItem(MISS_STORE + studyMemory(vault, toRel)), missVal);
    assert.equal(storage.getItem(STRIP_STORE + studyMemory(vault, toRel)), stripVal);
    assert.equal(storage.getItem(`${BOARD_LAYER_STORE}${vault}\0${toRel}`), boardVal);
    assert.equal(storage.getItem(`${LIVE_PREVIEW_STORE}${toAbs}`), "1");
    assert.equal(storage.getItem(`${LIVE_PREVIEW_STORE}${fromAbs}`), null);

    // Sibling under a moved folder moves with the folder; sibling outside a single-file rename stays put.
    const expectedSiblingRel = spec.folderMove ? `${spec.dirB}/${spec.sibling}.md` : siblingRel;
    const expectedSiblingAbs = `${vault}${sep}${expectedSiblingRel.split("/").join(sep)}`;
    assert.equal(storage.getItem(READ_STORE + studyMemory(vault, expectedSiblingRel)), siblingRead);
    assert.equal(storage.getItem(`${LIVE_PREVIEW_STORE}${expectedSiblingAbs}`), "0");

    // Child-to-parent vault migration merges read progress without losing existing parent keys.
    const childVault = `${vault}${sep}${spec.dirA}`;
    const migrateStorage = memoryStorage({
      [READ_STORE + studyMemory(childVault, `${spec.noteA}.md`)]: readVal,
      [READ_STORE + studyMemory(vault, `${spec.dirA}/${spec.noteA}.md`)]: JSON.stringify(spec.parentReadKeys),
      [MISS_STORE + studyMemory(childVault, `${spec.noteA}.md`)]: missVal,
      [`${BOARD_LAYER_STORE}${childVault}\0${spec.noteA}.md`]: boardVal,
    });
    assert.equal(migrateVaultMemory(childVault, vault, spec.dirA, migrateStorage), true);
    const mergedReads = new Set(JSON.parse(migrateStorage.getItem(READ_STORE + studyMemory(vault, `${spec.dirA}/${spec.noteA}.md`))));
    for (const k of [...spec.readKeys, ...spec.parentReadKeys]) assert.ok(mergedReads.has(k));
    assert.equal(migrateStorage.getItem(MISS_STORE + studyMemory(vault, `${spec.dirA}/${spec.noteA}.md`)), missVal);
    assert.equal(migrateStorage.getItem(`${BOARD_LAYER_STORE}${vault}\0${spec.dirA}/${spec.noteA}.md`), boardVal);
    assert.equal(migrateStorage.getItem(READ_STORE + studyMemory(childVault, `${spec.noteA}.md`)), null);
  }), { seed, numRuns, endOnFailure: true });
});

// Formal Rule 2 (property test): for any reading-store entries on a note, externally moving the
// file inside the vault and running followReadingMove preserves every entry under the new path
// with zero left at the old path; and trashing the note hides entries from any unrelated
// replacement while restoring the exact original bytes restores every entry.
test("property: external move and trash-restore preserve reading-store entries and isolate unrelated replacements", async () => {
  const numRuns = Number(process.env.OMARKIE_FV_RUNS) || 30;
  const seed = 0x5eed1011;
  const nameArb = fc.stringMatching(/^[a-z][a-z0-9-]{1,7}$/);
  const specArb = fc.record({
    subA: nameArb,
    subB: nameArb,
    fileA: nameArb,
    fileB: nameArb,
    entryCount: fc.integer({ min: 1, max: 3 }),
    replacement: fc.stringMatching(/^Replacement [a-z0-9 ]{3,20}$/),
  }).filter(s => s.subA !== s.subB && s.fileA !== s.fileB);

  await fc.assert(fc.asyncProperty(specArb, async spec => {
    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-fv-persist-")));
    try {
      const vault = path.join(base, "vault");
      const dirA = path.join(vault, spec.subA);
      const dirB = path.join(vault, spec.subB);
      await mkdir(dirA, { recursive: true });
      await mkdir(dirB, { recursive: true });

      const body = `Paragraph about ${spec.fileA} with distinct medical concepts for persistence checks.`;
      const fromFile = path.join(dirA, `${spec.fileA}.md`);
      const toFile = path.join(dirB, `${spec.fileB}.md`);
      await writeFile(fromFile, body, "utf8");

      const store = new DocumentStore(path.join(base, "data"));
      await store.scan(vault);
      const doc = await store.open(fromFile);
      const expectedIds = [];
      for (let i = 0; i < spec.entryCount; i++) {
        const id = `mark-${i}`;
        expectedIds.push(id);
        await readingStore(store, doc.id, {
          action: "put",
          item: {
            id,
            type: "mark",
            sheet: "highlights",
            colour: "yellow",
            start: i,
            end: i + 5,
            anchor: { block: body, headings: ["Topic"], line: 1, quote: body.slice(i, i + 5) },
          },
        });
      }

      // External rename/move on disk followed by store.check() + followReadingMove().
      await rename(fromFile, toFile);
      const checkResult = await store.check(doc.id, doc.diskHash);
      assert.equal(checkResult?.moved, true);
      assert.equal(checkResult.path, toFile);
      assert.equal(await followReadingMove(vault, fromFile, checkResult.path), true);

      const afterMove = await readingStore(store, doc.id, { action: "list" });
      assert.deepEqual(afterMove.map(item => item.id).sort(), expectedIds.sort());
      const expectedRel = `${spec.subB}/${spec.fileB}.md`;
      assert.ok(afterMove.every(item => item.document === expectedRel));

      // Trash the note, verify an unrelated replacement sees zero entries, then restore exact bytes.
      const workspace = new Workspace(vault);
      const trashBackup = path.join(base, "trashed.md");
      const trashChange = await moveReadingEntries(
        vault,
        () => workspace.execute({ action: "trash", path: toFile }, store, file => rename(file, trashBackup)),
        toFile,
      );
      workspace.apply(trashChange, store);

      await writeFile(toFile, spec.replacement, "utf8");
      const replaced = await store.open(toFile);
      assert.deepEqual(await readingStore(store, replaced.id, { action: "list" }), []);

      await rename(trashBackup, toFile);
      const restored = await store.open(toFile);
      const afterRestore = await readingStore(store, restored.id, { action: "list" });
      assert.deepEqual(afterRestore.map(item => item.id).sort(), expectedIds.sort());
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  }), { seed, numRuns, endOnFailure: true });
});

test("single-file store imports into parent vault on open and parent store is reused when opening subfolder alone", async t => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-parent-child-store-")));
  t.after(() => rm(base, { recursive: true, force: true }));

  const appData = path.join(base, "app-data");
  const parent = path.join(base, "Curso");
  const child = path.join(parent, "Bio");
  await mkdir(appData, { recursive: true });
  await mkdir(child, { recursive: true });
  storeHomesIn(appData);

  const body = "Mitochondria produce ATP for cellular respiration.";
  const noteFile = path.join(child, "cell.md");
  await writeFile(noteFile, `# Cell\n\n${body}\n`, "utf8");

  // 1. Open Curso/Bio/cell.md on its own -> child app-data store holds a highlight and a Glass sticky.
  await keepStoresAway(child);
  const storeA = new DocumentStore(path.join(base, "store-a"));
  await storeA.scan(child);
  const docA = await storeA.open(noteFile);
  await readingStore(storeA, docA.id, {
    action: "put",
    item: {
      id: "mark-bio-1",
      type: "mark",
      sheet: "highlights",
      colour: "yellow",
      start: 0,
      end: 12,
      anchor: { block: body, headings: ["Cell"], line: 3, quote: "Mitochondria" },
    },
  }, { appData });

  const childGlass = await new GlassService({ root: child, appData, preferOutside: true }).open({ passive: true });
  try {
    await childGlass.request({
      action: "add",
      note: "cell.md",
      magnet: "sticky-bio-1",
      fields: {
        kind: "sticky",
        text: "Single-file sticky",
        anchor: { version: 1, landmarks: [{ kind: "block", block: body, line: 3, headings: ["Cell"] }] },
      },
    });
  } finally {
    await childGlass.close();
  }

  // 2. Open parent folder Curso -> imports child highlight + Glass sticky under Bio/cell.md.
  const storeB = new DocumentStore(path.join(base, "store-b"));
  const scannedParent = await storeB.scan(parent);
  assert.deepEqual(scannedParent.importedVaults, [{ fromVault: child, toVault: parent, prefix: "Bio" }]);

  const docB = await storeB.open(noteFile);
  const parentMarks = await readingStore(storeB, docB.id, { action: "list" }, { appData });
  assert.deepEqual(parentMarks.map(m => [m.id, m.document]), [["mark-bio-1", "Bio/cell.md"]]);

  const parentGlass = await new GlassService({ root: parent, appData }).open({ passive: true });
  try {
    const listed = await parentGlass.request({ action: "list", note: "Bio/cell.md" });
    assert.equal(listed.magnets.length, 1);
    assert.equal(listed.magnets[0].fields.text, "Single-file sticky");
  } finally {
    await parentGlass.close();
  }

  // 3. Re-open Curso/Bio on its own -> ancestor store Curso is found and reused, seeing the unified layers.
  assert.equal(await findExistingAncestorStore(child, { appData }), parent);
  const storeC = new DocumentStore(path.join(base, "store-c"));
  await storeC.scan(child);
  const docC = await storeC.open(noteFile);
  const scopeC = await resolveNoteScope(storeC, docC.id, { appData });
  assert.deepEqual({ root: scopeC.root, note: scopeC.note }, { root: parent, note: "Bio/cell.md" });
  const marksFromChild = await readingStore(storeC, docC.id, { action: "list" }, { appData });
  assert.deepEqual(marksFromChild.map(m => m.id), ["mark-bio-1"]);
  // Child folder never gained a `.omarkie/` directory.
  await assert.rejects(stat(path.join(child, ".omarkie")), { code: "ENOENT" });
  // Recovering parent vault leaves restored state clean.
  assert.equal(await recoverReadingVault(parent), false);
  // Original roots.json entry is kept with mergedInto, never deleted.
  const rootsJson = JSON.parse(await readFile(path.join(appData, "glass-vaults", "roots.json"), "utf8"));
  assert.equal(rootsJson[child].mergedInto, parent);
});

// Formal Rule 3 (property test): for any vault move or stranded-mark reattachment in planMoves,
// followReadingMove, and findStrandedReadingMoves, marks never move to an occupied destination,
// never attach by guess when two candidates tie, never move when the source file still exists as
// a separate file on disk (a copy), and never modify Markdown note bytes.
test("property: external moves and stranded-mark reattachment never overwrite occupied destinations, guess ties, or treat copies as moves", async () => {
  const numRuns = Number(process.env.OMARKIE_FV_RUNS) || 40;
  const seed = 0x5eed2090;
  const segArb = fc.stringMatching(/^[a-z][a-z0-9]{1,6}$/);
  const specArb = fc.record({
    dirA: segArb,
    dirB: segArb,
    dirC: segArb,
    noteName: segArb,
    otherName: segArb,
    scenario: fc.constantFrom("tie-added", "tie-missing", "occupied-dest", "copy-not-move", "stranded-unique", "stranded-ambiguous", "stranded-occupied"),
    heading: fc.stringMatching(/^[A-Z][a-z]{3,10}$/),
    sentence: fc.stringMatching(/^[A-Z][a-z ]{12,35}\.$/),
  }).filter(s => s.dirA !== s.dirB && s.dirB !== s.dirC && s.dirA !== s.dirC && s.noteName !== s.otherName);

  await fc.assert(fc.asyncProperty(specArb, async spec => {
    const md = `# ${spec.heading}\n\n${spec.sentence}\n`;

    if (spec.scenario === "tie-added") {
      const shape = { headings: [spec.heading], firstLines: [`# ${spec.heading}`], fileName: `${spec.noteName}.md` };
      const plan = planMoves({
        missing: [{ id: "n1", path: `${spec.dirA}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape }],
        added: [
          { path: `${spec.dirB}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape },
          { path: `${spec.dirC}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape },
        ],
      });
      assert.deepEqual(plan.moves, []);
      assert.deepEqual(plan.lost.map(item => item.id), ["n1"]);
      return;
    }

    if (spec.scenario === "tie-missing") {
      const shape = { headings: [spec.heading], firstLines: [`# ${spec.heading}`], fileName: `${spec.noteName}.md` };
      const plan = planMoves({
        missing: [
          { id: "n1", path: `${spec.dirA}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape },
          { id: "n2", path: `${spec.dirB}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape },
        ],
        added: [{ path: `${spec.dirC}/${spec.noteName}.md`, hash: "h-same", size: md.length, shape }],
      });
      assert.deepEqual(plan.moves, []);
      assert.deepEqual(plan.lost.map(item => item.id).sort(), ["n1", "n2"]);
      return;
    }

    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-fv-omar209-")));
    try {
      const vault = path.join(base, "vault");
      await mkdir(path.join(vault, spec.dirA), { recursive: true });
      await mkdir(path.join(vault, spec.dirB), { recursive: true });
      await mkdir(path.join(vault, spec.dirC), { recursive: true });

      const fromRel = `${spec.dirA}/${spec.noteName}.md`;
      const toRel = `${spec.dirB}/${spec.otherName}.md`;
      const thirdRel = `${spec.dirC}/${spec.otherName}.md`;
      const fromAbs = path.join(vault, fromRel);
      const toAbs = path.join(vault, toRel);
      const thirdAbs = path.join(vault, thirdRel);

      await writeFile(fromAbs, md, "utf8");
      const store = new DocumentStore(path.join(base, "data"));
      await store.scan(vault);
      const docFrom = await store.open(fromAbs);
      await readingStore(store, docFrom.id, {
        action: "put",
        item: {
          id: "mark-src",
          type: "mark",
          sheet: "highlights",
          colour: "yellow",
          start: 0,
          end: 6,
          anchor: { block: spec.sentence, headings: [spec.heading], line: 3, quote: spec.sentence.slice(0, 6) },
        },
      });

      if (spec.scenario === "copy-not-move") {
        await writeFile(toAbs, md, "utf8");
        const moved = await followReadingMove(vault, fromAbs, toAbs);
        assert.equal(moved, false);
        const docs = await trackedReadingDocuments(vault);
        assert.deepEqual(docs.map(d => d.document), [fromRel]);
        assert.equal(await readFile(fromAbs, "utf8"), md);
        assert.equal(await readFile(toAbs, "utf8"), md);
        return;
      }

      if (spec.scenario === "occupied-dest") {
        await writeFile(toAbs, md, "utf8");
        const docTo = await store.open(toAbs);
        await readingStore(store, docTo.id, {
          action: "put",
          item: {
            id: "mark-dst",
            type: "mark",
            sheet: "highlights",
            colour: "blue",
            start: 0,
            end: 6,
            anchor: { block: spec.sentence, headings: [spec.heading], line: 3, quote: spec.sentence.slice(0, 6) },
          },
        });
        await rm(fromAbs);
        const moved = await followReadingMove(vault, fromAbs, toAbs);
        assert.equal(moved, false);
        const dstMarks = await readingStore(store, docTo.id, { action: "list" });
        assert.deepEqual(dstMarks.map(m => m.id), ["mark-dst"]);
        const docs = await trackedReadingDocuments(vault);
        assert.deepEqual(docs.map(d => d.document).sort(), [fromRel, toRel].sort());
        assert.equal(await readFile(toAbs, "utf8"), md);
        return;
      }

      // Stranded-mark reattachment scenarios: move file on disk without updating store.jsonl.
      await rename(fromAbs, toAbs);
      if (spec.scenario === "stranded-ambiguous") {
        await writeFile(thirdAbs, md, "utf8");
      } else if (spec.scenario === "stranded-occupied") {
        const docTo = await store.open(toAbs);
        await readingStore(store, docTo.id, {
          action: "put",
          item: {
            id: "mark-existing",
            type: "mark",
            sheet: "highlights",
            colour: "green",
            start: 0,
            end: 6,
            anchor: { block: spec.sentence, headings: [spec.heading], line: 3, quote: spec.sentence.slice(0, 6) },
          },
        });
      }

      const docs = await trackedReadingDocuments(vault);
      const diskPaths = spec.scenario === "stranded-ambiguous" ? [toRel, thirdRel] : [toRel];
      const stranded = await findStrandedReadingMoves({
        documents: docs,
        diskPaths,
        readText: rel => readFile(path.join(vault, rel), "utf8"),
      });

      if (spec.scenario === "stranded-unique") {
        assert.deepEqual(stranded, [{ from: fromRel, to: toRel }]);
      } else {
        assert.deepEqual(stranded, []);
      }
      assert.equal(await readFile(toAbs, "utf8"), md);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  }), { seed, numRuns, endOnFailure: true });
});

test("OMAR-209 unit regressions: vanished-folder followRename, GlassSync watcher races, stranded reattach, and store.restore moves", async t => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-omar209-unit-")));
  t.after(() => rm(base, { recursive: true, force: true }));

  const vault = path.join(base, "vault");
  const appData = path.join(base, "app-data");
  const cacheDir = path.join(base, "cache");
  await mkdir(path.join(vault, "Unit1"), { recursive: true });
  await mkdir(path.join(vault, "Archive"), { recursive: true });
  await mkdir(appData, { recursive: true });
  await mkdir(cacheDir, { recursive: true });

  const noteText = "# Physiology\n\nHemoglobin carries oxygen in red blood cells.\n";
  const openNote = path.join(vault, "Unit1", "open-note.md");
  const closedNote = path.join(vault, "Unit1", "closed-note.md");
  await writeFile(openNote, noteText, "utf8");
  await writeFile(closedNote, "# Enzymes\n\nCatalase decomposes hydrogen peroxide rapidly.\n", "utf8");

  // 1. followRename when parent folder Unit1 was moved away to Archive/Unit1-moved (no ENOENT).
  await writeFile(
    path.join(vault, "Unit1", "open-note.canvas"),
    JSON.stringify({ nodes: [{ id: "n1", type: "file", file: "Unit1/open-note.md", x: 0, y: 0, width: 200, height: 100 }], edges: [] }),
    "utf8",
  );
  await writeFile(
    path.join(vault, "Overview.canvas"),
    JSON.stringify({ nodes: [{ id: "o1", type: "file", file: "Unit1/open-note.md", x: 0, y: 0, width: 200, height: 100 }], edges: [] }),
    "utf8",
  );
  await rename(path.join(vault, "Unit1"), path.join(vault, "Archive", "Unit1-moved"));
  await followRename(vault, openNote, path.join(vault, "Archive", "Unit1-moved", "open-note.md"));
  const movedBoard = JSON.parse(await readFile(path.join(vault, "Archive", "Unit1-moved", "open-note.canvas"), "utf8"));
  const overviewBoard = JSON.parse(await readFile(path.join(vault, "Overview.canvas"), "utf8"));
  assert.equal(movedBoard.nodes[0].file, "Archive/Unit1-moved/open-note.md");
  assert.equal(overviewBoard.nodes[0].file, "Archive/Unit1-moved/open-note.md");

  // 2. DocumentStore.restore() reports moved: [{ fromPath, toPath }] when a tab moved while closed.
  const storeDir = path.join(base, "session-data");
  await mkdir(storeDir, { recursive: true });
  const store = new DocumentStore(storeDir);
  await store.scan(vault);
  const opened = await store.open(path.join(vault, "Archive", "Unit1-moved", "open-note.md"));
  await store.persist({ documents: [opened], activeId: opened.id });
  const relocated = path.join(vault, "Archive", "Unit1-moved", "open-note-relocated.md");
  await rename(opened.path, relocated);
  const store2 = new DocumentStore(storeDir);
  const restored = await store2.restore();
  assert.deepEqual(restored?.moved, [{ fromPath: opened.path, toPath: relocated }]);

  // 3. GlassSync watcher race: non-.md delete + move+edit in same batch, and split remove/add via this.lost.
  const movedEvents = [];
  const service = await new GlassService({ root: vault, appData }).open({ passive: false });
  const targetOrig = path.join(vault, "Archive", "Unit1-moved", "closed-note.md");
  await service.identify("Archive/Unit1-moved/closed-note.md");
  let emitBatch;
  const sync = new GlassSync({
    service,
    cacheDir,
    appData,
    watcherFactory: async ({ onBatch }) => { emitBatch = onBatch; return { close: async () => {} }; },
    onMoved: (paths, details) => { movedEvents.push({ paths, details }); },
  });
  try {
    await sync.start();
    await sync.whenIdle();

    // Race A: non-.md delete (triggers full scan) in same batch as move + small edit keeping same filename.
    await mkdir(path.join(vault, "SubRace"), { recursive: true });
    const raceDest = path.join(vault, "SubRace", "closed-note.md");
    await rename(targetOrig, raceDest);
    await writeFile(raceDest, "# Enzymes\n\nCatalase decomposes hydrogen peroxide rapidly.\n\nAdded detail.\n", "utf8");
    await emitBatch([
      { path: "Archive/Unit1-moved/closed-note.md" },
      { path: "SubRace/closed-note.md" },
      { path: "Overview.canvas.tmp" },
    ]);
    await sync.whenIdle();
    assert.ok(service.notesByPath.has("SubRace/closed-note.md"), "Race A: GlassSync must pair move+edit despite non-.md delete in same batch");
    assert.ok(movedEvents.some(e => e.details?.moves?.some(m => m.from === "Archive/Unit1-moved/closed-note.md" && m.to === "SubRace/closed-note.md")));

    // Race B: split remove (enters this.lost) followed by separate add batch.
    await mkdir(path.join(vault, "SubSplit"), { recursive: true });
    const splitDest = path.join(vault, "SubSplit", "closed-note.md");
    await rename(raceDest, splitDest);
    await emitBatch([{ path: "SubRace/closed-note.md" }]);
    await sync.whenIdle();
    assert.equal(sync.lost.length, 1);
    await emitBatch([{ path: "SubSplit/closed-note.md" }]);
    await sync.whenIdle();
    assert.equal(sync.lost.length, 0);
    assert.ok(service.notesByPath.has("SubSplit/closed-note.md"), "Race B: reconcile() must pair from this.lost across batches");
  } finally {
    await sync.close();
    await service.close();
  }
});
