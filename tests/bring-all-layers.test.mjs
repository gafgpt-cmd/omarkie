// Intent: permanent regression tests for OMAR-209 cases 4a, 4b, 5b, 5c, highlights-only cross-folder
// bring, and non-destructive / no-overwrite invariants.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { readingStore } from "../electron/reading-store.mjs";
import { canvasRequest } from "../electron/canvas-store.mjs";
import { settleHome, storeHomesIn } from "../electron/store-home.mjs";
import { copyNoteMemory, hasNoteMemory } from "../shared/note-memory.mjs";
import { inkColors, inkWidths } from "../shared/ink-core.mjs";

const scratch = [];
after(async () => {
  for (const root of scratch) await rm(root, { recursive: true, force: true });
});

const sha = bytes => createHash("sha256").update(bytes).digest("hex");

// Minimal 1x1 valid PNG bytes for synthetic scrap image and board picture fixtures.
const tinyPng = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
  + "0000000d49444154789c6360f8cf000000020101e221bc330000000049454e44ae426082",
  "hex",
);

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
    require(id) {
      const record = this.records.get(id);
      if (!record) throw new Error("Missing doc");
      return record;
    },
  };
}

async function snapshotDir(root) {
  const files = {};
  async function walk(dir, prefix) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, name);
      else if (entry.isFile()) {
        if (entry.name === "journal.lock" || entry.name === "writer.lock") continue;
        files[name] = sha(await readFile(full));
      }
    }
  }
  await walk(root, "");
  return files;
}

async function makeEnv(files, shared = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-bring-all-")));
  scratch.push(root);
  const vault = path.join(root, "vault");
  const data = shared.data ?? path.join(root, "app-data");
  const cache = shared.cache ?? path.join(root, "cache");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await mkdir(cache, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(vault, ...name.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
  return { vault, data, cache };
}

async function openVault(env, { preferOutside = false } = {}) {
  storeHomesIn(env.data);
  const service = await new GlassService({
    root: env.vault,
    appData: env.data,
    device: "test-device",
    preferOutside,
  }).open();
  const sync = new GlassSync({
    service,
    cacheDir: env.cache,
    appData: env.data,
    watcherFactory: async () => ({ close() {} }),
  });
  service.sync = sync;
  await sync.start();
  await sync.whenIdle();
  return { service, sync };
}

const sampleBlock = "Cytochrome c transfers electrons between Complex III and Complex IV.";
const sampleAnchor = { block: sampleBlock, headings: ["Cellular Respiration"], line: 3, quote: "Cytochrome" };

async function seedAllLayers(env, { service, sync }, relPath) {
  const docStore = fakeDocStore(env.vault, relPath);
  // 1. Highlight (mark)
  await readingStore(docStore, "doc-1", {
    action: "put",
    item: {
      id: "hl-1",
      type: "mark",
      sheet: "default",
      colour: "yellow",
      start: 0,
      end: 10,
      anchor: sampleAnchor,
    },
  });
  // 2. Study mark (scrap with image)
  await readingStore(docStore, "doc-1", {
    action: "putImage",
    id: "scrap-img-1",
    name: "Electron transport diagram",
    anchor: sampleAnchor,
    side: "right",
    width: 240,
    bytes: tinyPng.toString("base64"),
  });
  // 3. Reading-store flashcard + answer
  await readingStore(docStore, "doc-1", {
    action: "put",
    item: { id: "rcard-1", type: "card", front: "Where does cytochrome c sit?", back: "Intermembrane space" },
  });
  await readingStore(docStore, "doc-1", {
    action: "put",
    owner: relPath,
    item: { id: "rans-1", type: "answer", cardId: "rcard-1", rating: 3 },
  });
  await sync.trackReadingNote(relPath);

  // 4. Glass drawing (ink), sticky note, and Excalidraw sketch board
  await service.request({
    action: "add",
    note: relPath,
    kind: "ink",
    tool: "pen",
    color: inkColors.pen[0],
    size: inkWidths.pen[0],
    parts: [{
      box: { kind: "page" },
      anchor: { version: 2, landmarks: [{ kind: "block", block: sampleBlock, headings: ["Cellular Respiration"] }] },
      points: [[0.1, 0.2, 0.5], [0.8, 0.4, 0.5]],
    }],
  });
  const sticky = await service.request({
    action: "add",
    note: relPath,
    kind: "note",
    text: "Remember Complex IV",
  });
  const sketch = await service.request({
    action: "board",
    mode: "add",
    note: relPath,
    title: "Pathway Sketch",
  });
  await service.request({
    action: "board",
    mode: "save",
    note: relPath,
    magnet: sketch.magnet.id,
    scene: {
      type: "excalidraw",
      version: 2,
      source: "omarkie",
      elements: [{ id: "rect-1", type: "rectangle", x: 0, y: 0, width: 100, height: 60 }],
      appState: { gridSize: 20 },
      files: {},
    },
  });

  // 5. FSRS study.jsonl card + review history
  const cardRes = await service.request({
    action: "srs-card",
    note: relPath,
    magnet: sticky.magnet.id,
    front: "Complex IV substrate?",
    back: "Reduced cytochrome c",
  });
  await service.request({
    action: "srs-review",
    id: cardRes.card.id,
    grade: "good",
  });

  // 6. Paired .canvas board with file card + link + picture
  const stem = relPath.replace(/\.md$/i, "");
  const canvasPath = path.join(env.vault, ...`${stem}.canvas`.split("/"));
  const filesDir = path.join(env.vault, ...`${stem} files`.split("/"));
  await mkdir(filesDir, { recursive: true });
  await writeFile(path.join(filesDir, "diagram.png"), tinyPng);
  await writeFile(canvasPath, JSON.stringify({
    nodes: [
      { id: "n1", type: "file", file: relPath, x: 0, y: 0, width: 320, height: 200 },
      { id: "n2", type: "file", file: `${stem} files/diagram.png`, x: 360, y: 0, width: 200, height: 150 },
      { id: "n3", type: "text", text: "Key link", "x-omarkie-link": { file: relPath, line: 3 }, x: 0, y: 240, width: 240, height: 100 },
    ],
    edges: [],
  }, null, 2), "utf8");

  return { sketchId: sketch.magnet.id, stickyId: sticky.magnet.id, srsCardId: cardRes.card.id };
}

const sampleMarkdown = "# Cellular Respiration\n\nCytochrome c transfers electrons between Complex III and Complex IV.\n\n## ATP Synthase\n\nChemiosmosis generates ATP across the inner mitochondrial membrane.\n";

test("Case 4a: moving a note to another folder offers and copies all layers non-destructively", async () => {
  const source = await makeEnv({ "Sub/target.md": sampleMarkdown });
  const first = await openVault(source);
  let seeded;
  try {
    seeded = await seedAllLayers(source, first, "Sub/target.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  const sourceBefore = await snapshotDir(source.vault);
  const destination = await makeEnv({ "target.md": sampleMarkdown }, { data: source.data, cache: source.cache });
  const destMdBefore = await readFile(path.join(destination.vault, "target.md"));
  const second = await openVault(destination);
  try {
    assert.equal(second.sync.offer?.count, 1, "destination offers the moved note");
    const offerNote = second.sync.offer.notes[0];
    assert.equal(offerNote.fuzzy, false);
    assert.equal(offerNote.layers.highlights, true);
    assert.equal(offerNote.layers.studyMarks, true);
    assert.equal(offerNote.layers.flashcards, true);
    assert.equal(offerNote.layers.board, true);
    assert.equal(offerNote.layers.sketches, true);
    assert.equal(offerNote.layers.drawings, true);
    assert.equal(offerNote.layers.stickers, true);

    const result = await second.sync.bring();
    await second.sync.whenIdle();
    assert.equal(result.brought.length, 1);
    assert.equal(result.brought[0].sketches, 1, "Excalidraw sketch scene copied");
    assert.equal(result.brought[0].board, true, "paired .canvas board copied");
    assert.ok(result.brought[0].reading >= 3, "reading-store highlights, scrap, card and answer copied");
    assert.equal(result.brought[0].readingImages, 1, "scrap image copied");
    assert.equal(result.brought[0].studyCards, 1, "FSRS study card copied");
    assert.equal(result.brought[0].studyReviews, 1, "FSRS review history copied");

    // Verify Glass drawings, sticky, and Excalidraw sketch scene load cleanly.
    const listed = await second.service.request({ action: "list", note: "target.md" });
    assert.ok(listed.magnets.some(m => m.kind === "ink"));
    assert.ok(listed.magnets.some(m => m.fields.text === "Remember Complex IV"));
    const loadedBoard = await second.service.request({ action: "board", mode: "load", note: "target.md", magnet: seeded.sketchId });
    assert.equal(loadedBoard.missing, false);
    assert.equal(loadedBoard.scene.elements.length, 1);
    assert.equal(loadedBoard.scene.elements[0].id, "rect-1");

    // Verify reading store highlights, scrap image, and reading flashcards arrived.
    const destDocStore = fakeDocStore(destination.vault, "target.md");
    const readingItems = await readingStore(destDocStore, "doc-1", { action: "list", types: ["mark", "scrap", "card", "answer"] });
    assert.ok(readingItems.some(i => i.type === "mark" && i.id === "hl-1"));
    const scrap = readingItems.find(i => i.type === "scrap" && i.id === "scrap-img-1");
    assert.ok(scrap?.image?.hash);
    const imgUrl = await readingStore(destDocStore, "doc-1", { action: "readImage", hash: scrap.image.hash });
    assert.ok(imgUrl.startsWith("data:image/png;base64,"));
    assert.ok(readingItems.some(i => i.type === "card" && i.id === "rcard-1"));
    assert.ok(readingItems.some(i => i.type === "answer" && i.id === "rans-1"));

    // Verify FSRS study card & review history arrived.
    const srsNote = await second.service.request({ action: "srs-note", note: "target.md" });
    assert.equal(srsNote.cards.length, 1);
    const destStudy = await second.service.readStudy();
    assert.equal(destStudy.reviews.length, 1, "review history preserved");

    // Verify paired .canvas board arrived and repointed internal paths to target.md.
    const peek = await canvasRequest(destination.vault, { action: "peek", note: "target.md" });
    assert.ok(!peek.missing && peek.text);
    const boardJson = JSON.parse(peek.text);
    assert.equal(boardJson.nodes.find(n => n.id === "n1").file, "target.md");
    assert.equal(boardJson.nodes.find(n => n.id === "n2").file, "target files/diagram.png");
    assert.equal(boardJson.nodes.find(n => n.id === "n3")["x-omarkie-link"].file, "target.md");

    // Verify per-note localStorage memory copies without deleting source.
    const memKey = JSON.stringify([source.vault, "Sub/target.md"]);
    const storage = fakeStorage({
      [`omarkie-fold-read:${memKey}`]: JSON.stringify(["s0"]),
      [`omarkie-fold-misses:${memKey}`]: JSON.stringify([{ id: "m1" }]),
      [`omarkie-fold-strip:${memKey}`]: JSON.stringify({ seen: true }),
      [`omarkie:board-layer:${source.vault}\0Sub/target.md`]: JSON.stringify({ visible: true }),
      [`omarkie:live-preview:${path.join(source.vault, "Sub", "target.md")}`]: "1",
    });
    assert.equal(hasNoteMemory(source.vault, "Sub/target.md", storage), true);
    assert.equal(copyNoteMemory(result.brought[0].sourceRoot, result.brought[0].sourcePath, destination.vault, "target.md", storage), true);
    assert.equal(hasNoteMemory(destination.vault, "target.md", storage), true);
    assert.equal(hasNoteMemory(source.vault, "Sub/target.md", storage), true, "source localStorage kept intact");

    // Verify source folder untouched and destination Markdown bytes untouched.
    assert.deepEqual(await snapshotDir(source.vault), sourceBefore, "source vault was not modified or deleted");
    assert.deepEqual(await readFile(path.join(destination.vault, "target.md")), destMdBefore, "destination Markdown bytes unchanged");
    assert.equal(second.sync.offer, null, "offer clears after bringing");
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});

test("Case 4b: standalone single-file open in outside mode copies all layers into app-data store", async () => {
  const source = await makeEnv({ "Sub/target.md": sampleMarkdown });
  const first = await openVault(source);
  let seeded;
  try {
    seeded = await seedAllLayers(source, first, "Sub/target.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  const solo = await makeEnv({ "target.md": sampleMarkdown }, { data: source.data, cache: source.cache });
  const second = await openVault(solo, { preferOutside: true });
  try {
    assert.equal(second.sync.offer?.count, 1);
    const result = await second.sync.bring();
    await second.sync.whenIdle();
    assert.equal(result.brought.length, 1);
    assert.equal(second.service.mode, "outside");

    // Loose folder must NOT get a .omarkie directory or target.canvas inside it.
    assert.equal(await lstat(path.join(solo.vault, ".omarkie")).catch(() => null), null);
    assert.equal(await lstat(path.join(solo.vault, "target.canvas")).catch(() => null), null);

    // Paired board and Excalidraw sketch live in the outside app-data store.
    const home = await settleHome(solo.vault);
    const peek = await canvasRequest(solo.vault, { action: "peek", note: "target.md" }, { home, away: true, loose: true });
    assert.ok(!peek.missing && peek.text);
    const loadedBoard = await second.service.request({ action: "board", mode: "load", note: "target.md", magnet: seeded.sketchId });
    assert.equal(loadedBoard.missing, false);
    assert.equal(loadedBoard.scene.elements.length, 1);

    const soloDocStore = fakeDocStore(solo.vault, "target.md");
    const marks = await readingStore(soloDocStore, "doc-1", { action: "list", types: ["mark"] });
    assert.equal(marks.length, 1);
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});

test("Highlights-only note moved outside folder triggers offer and copies highlights without creating notes.jsonl", async () => {
  const source = await makeEnv({ "Sub/only-hl.md": sampleMarkdown });
  const first = await openVault(source);
  try {
    const docStore = fakeDocStore(source.vault, "Sub/only-hl.md");
    await readingStore(docStore, "doc-1", {
      action: "put",
      item: {
        id: "hl-only-1",
        type: "mark",
        sheet: "default",
        colour: "green",
        start: 0,
        end: 10,
        anchor: sampleAnchor,
      },
    });
    await first.sync.trackReadingNote("Sub/only-hl.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  const destination = await makeEnv({ "only-hl.md": sampleMarkdown }, { data: source.data, cache: source.cache });
  const second = await openVault(destination);
  try {
    assert.equal(second.sync.offer?.count, 1, "highlights-only note must appear in Bring offer");
    assert.equal(second.sync.offer.notes[0].layers.highlights, true);
    assert.equal(second.sync.offer.notes[0].layers.drawings, false);

    const result = await second.sync.bring();
    await second.sync.whenIdle();
    assert.equal(result.brought.length, 1);
    assert.equal(result.brought[0].reading, 1);
    assert.equal(await lstat(path.join(destination.vault, ".omarkie", "notes.jsonl")).catch(() => null), null, "no unnecessary notes.jsonl");

    const destDocStore = fakeDocStore(destination.vault, "only-hl.md");
    const marks = await readingStore(destDocStore, "doc-1", { action: "list", types: ["mark"] });
    assert.equal(marks.length, 1);
    assert.equal(marks[0].id, "hl-only-1");
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});

test("Case 5b: renamed and edited inside vault offers likely old note and attaches only on explicit confirm", async () => {
  const env = await makeEnv({ "Sub/target.md": sampleMarkdown });
  const first = await openVault(env);
  let seeded;
  try {
    seeded = await seedAllLayers(env, first, "Sub/target.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  // Rename AND edit externally while closed.
  await mkdir(path.join(env.vault, "Moved"), { recursive: true });
  await rename(path.join(env.vault, "Sub/target.md"), path.join(env.vault, "Moved/renamed-edited.md"));
  const edited = `${sampleMarkdown}\nAdded study line on Complex IV inhibition.\n`;
  await writeFile(path.join(env.vault, "Moved/renamed-edited.md"), edited, "utf8");

  const second = await openVault(env);
  try {
    // Must NOT auto-attach!
    assert.equal((await second.service.request({ action: "list", note: "Moved/renamed-edited.md" })).magnets.length, 0);
    assert.equal(second.sync.offer?.count, 1, "likely old note offered");
    const item = second.sync.offer.notes[0];
    assert.equal(item.fuzzy, true);
    assert.equal(item.sameVault, true);
    assert.equal(item.sourcePath, "Sub/target.md");
    assert.equal(item.path, "Moved/renamed-edited.md");

    // Plain bring() without confirm MUST NOT attach a fuzzy guess.
    const unconfirmed = await second.sync.bring();
    assert.equal(unconfirmed.brought.length, 0, "never attach guess without explicit confirmation");

    // Explicit one-click confirmation copies all layers non-destructively.
    const confirmed = await second.sync.bring({
      note: item.path,
      confirm: { sourceVaultId: item.from, sourcePath: item.sourcePath, sourceNoteId: item.id },
    });
    assert.equal(confirmed.brought.length, 1);
    const loadedBoard = await second.service.request({ action: "board", mode: "load", note: "Moved/renamed-edited.md", magnet: seeded.sketchId });
    assert.equal(loadedBoard.missing, false, "Excalidraw sketch accessible on confirmed note");
    assert.equal(loadedBoard.scene.elements.length, 1);
    assert.equal(confirmed.brought[0].board, true);
    assert.ok(confirmed.brought[0].reading >= 3);

    // Old Sub/target.canvas still exists on disk (copy, never delete).
    assert.ok(await lstat(path.join(env.vault, "Sub/target.canvas")));
    // New Moved/renamed-edited.md bytes untouched.
    assert.equal(await readFile(path.join(env.vault, "Moved/renamed-edited.md"), "utf8"), edited);
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});

test("Case 5c: moved outside opened folder and edited offers likely old note and attaches only on confirm", async () => {
  const source = await makeEnv({ "target.md": sampleMarkdown });
  const first = await openVault(source);
  try {
    await seedAllLayers(source, first, "target.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  const edited = `${sampleMarkdown}\nExtra paragraph added after moving to another folder.\n`;
  const destination = await makeEnv({ "target.md": edited }, { data: source.data, cache: source.cache });
  const second = await openVault(destination);
  try {
    assert.equal(second.sync.offer?.count, 1, "moved-out+edited note offered as likely match");
    const item = second.sync.offer.notes[0];
    assert.equal(item.fuzzy, true);
    assert.equal(item.sameVault, false);
    assert.equal(item.sourcePath, "target.md");
    assert.equal(item.layers.highlights, true);
    assert.equal(item.layers.sketches, true);

    // Unconfirmed bring() must not attach.
    assert.equal((await second.sync.bring()).brought.length, 0);

    // Confirmed bring copies all layers.
    const confirmed = await second.sync.bring({
      note: item.path,
      confirm: { sourceVaultId: item.from, sourcePath: item.sourcePath, sourceNoteId: item.id },
    });
    assert.equal(confirmed.brought.length, 1);
    assert.equal(confirmed.brought[0].sketches, 1);
    assert.equal(confirmed.brought[0].board, true);
    assert.equal(confirmed.brought[0].studyCards, 1);
    assert.equal(await readFile(path.join(destination.vault, "target.md"), "utf8"), edited);
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});

test("No-overwrite guard: bringing never overwrites existing destination highlights, board, or study memory", async () => {
  const source = await makeEnv({ "target.md": sampleMarkdown });
  const first = await openVault(source);
  try {
    await seedAllLayers(source, first, "target.md");
    await first.sync.whenIdle();
  } finally {
    await first.sync.close();
    await first.service.close();
  }

  const destination = await makeEnv({ "target.md": sampleMarkdown }, { data: source.data, cache: source.cache });
  // Pre-seed destination with its own highlight (same id "hl-1" but different colour), own board, and own localStorage.
  const destCanvasBefore = JSON.stringify({ nodes: [{ id: "existing-node", type: "text", text: "Keep me", x: 0, y: 0, width: 200, height: 100 }], edges: [] });
  await writeFile(path.join(destination.vault, "target.canvas"), destCanvasBefore, "utf8");
  const second = await openVault(destination);
  try {
    const destDocStore = fakeDocStore(destination.vault, "target.md");
    await readingStore(destDocStore, "doc-1", {
      action: "put",
      item: {
        id: "hl-1",
        type: "mark",
        sheet: "default",
        colour: "pink",
        start: 0,
        end: 10,
        anchor: sampleAnchor,
      },
    });

    await second.sync.bring();
    const marks = await readingStore(destDocStore, "doc-1", { action: "list", types: ["mark"] });
    const hl = marks.find(m => m.id === "hl-1");
    assert.equal(hl?.colour, "pink", "existing destination highlight must not be overwritten");
    assert.equal(await readFile(path.join(destination.vault, "target.canvas"), "utf8"), destCanvasBefore, "existing destination .canvas board must not be overwritten");

    const srcMem = JSON.stringify([source.vault, "target.md"]);
    const dstMem = JSON.stringify([destination.vault, "target.md"]);
    const storage = fakeStorage({
      [`omarkie-fold-read:${srcMem}`]: JSON.stringify(["from-src"]),
      [`omarkie-fold-read:${dstMem}`]: JSON.stringify(["keep-dst"]),
      [`omarkie-fold-misses:${srcMem}`]: JSON.stringify([{ id: "m-src" }]),
    });
    copyNoteMemory(source.vault, "target.md", destination.vault, "target.md", storage);
    const dstRead = JSON.parse(storage.getItem(`omarkie-fold-read:${dstMem}`));
    assert.ok(dstRead.includes("keep-dst"), "existing destination study memory kept");
    assert.ok(dstRead.includes("from-src"), "missing source study memory merged in");
    assert.equal(storage.getItem(`omarkie-fold-misses:${dstMem}`), JSON.stringify([{ id: "m-src" }]), "missing destination study memory copied");
  } finally {
    await second.sync.close();
    await second.service.close();
  }
});
