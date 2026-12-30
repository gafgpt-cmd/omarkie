// Intent: user-driven desktop regression suite for OMAR-201 faults 1, 2, 10 and 11 —
// 1. Fault 1: highlights and drawings stay with a note when renamed or moved outside Omarkie.
// 2. Fault 2: layers stay with a note whether opened on its own or through a parent folder (both directions).
// 3. Fault 10: Fold read progress, exam misses, strip choice, board-layer toggle and Live Preview
//    survive renaming/moving a note inside Omarkie.
// 4. Fault 11: moving an annotated note to the Trash and restoring it from the Trash keeps its highlights.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { openView } from "./shell-views.mjs";

if (process.platform === "win32") process.exit(0);

const expect = playwrightExpect.configure({ timeout: ceiling });
const sha = text => createHash("sha256").update(text).digest("hex");

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-layer-persist-")));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));

const dataDir = path.join(home, "data");
const curso = path.join(home, "Curso");
const bio = path.join(curso, "Bio");
const otherCurso = path.join(home, "Anatomia");
const subAnat = path.join(otherCurso, "Torax");

for (const dir of [dataDir, bio, subAnat]) {
  await mkdir(dir, { recursive: true });
}

const cellText = "# Cell Biology\n\nMitochondria generate ATP through oxidative phosphorylation.\n\n## Transport\n\nIon channels control membrane potential across the lipid bilayer.\n";
const dnaText = "# DNA Replication\n\nHelicase unwinds the double helix at the replication fork.\n";
const heartText = "# Cardiac Anatomy\n\nCoronary arteries perfuse the myocardium during diastole.\n";

const cellFile = path.join(bio, "cell.md");
const dnaFile = path.join(bio, "dna.md");
const heartFile = path.join(subAnat, "heart.md");

await Promise.all([
  writeFile(cellFile, cellText, "utf8"),
  writeFile(dnaFile, dnaText, "utf8"),
  writeFile(heartFile, heartText, "utf8"),
]);

const makeDoc = (id, file, content) => ({
  id,
  path: file,
  name: path.basename(file),
  content,
  savedContent: content,
  diskHash: sha(content),
  lineEnding: "\n",
});

const env = await isolatedEnvironment({
  ...process.env,
  OMARKIE_DATA_DIR: dataDir,
  OMARKIE_LANGUAGE: "en",
  OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
});
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const studyHighlights = page => page.evaluate(() =>
  [...CSS.highlights].filter(([name]) => name.startsWith("study-")).flatMap(([, ranges]) => [...ranges].map(range => range.toString().trim())));

async function waitHeading(page, title) {
  await expect(richOf(page).getByRole("heading", { name: title, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}

async function highlightWord(page, word) {
  await openView(page, "layers");
  await expect(page.getByRole("region", { name: "Layers", exact: true })).toBeVisible();
  const para = richOf(page).locator("p").filter({ hasText: word }).first();
  await para.dblclick({ position: { x: 24, y: 10 } });
  const swatch = page.locator(".layers-selection .layers-highlights button").first();
  await expect(swatch).toBeVisible();
  await swatch.click();
  await expect.poll(() => studyHighlights(page)).not.toEqual([]);
}

async function writeSession(folder, documents, activeId = documents[0].id) {
  await writeFile(path.join(dataDir, "session.json"), JSON.stringify({ version: 1, activeId, folder, documents }), "utf8");
}

async function launchApp() {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 120_000 });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 900));
  return { app, page, errors };
}

// --- Fault 1 + Fault 10 + Fault 11 inside Curso ---
await writeSession(curso, [
  makeDoc("cell", cellFile, cellText),
  makeDoc("dna", dnaFile, dnaText),
], "cell");

{
  const { app, page, errors } = await launchApp();
  try {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    });
    await waitHeading(page, "Cell Biology");

    // Highlight "Mitochondria" with real pointer double-click + swatch click.
    await highlightWord(page, "Mitochondria");
    // Dwell > 1.2s so Fold records read progress for Bio/cell.md.
    await page.waitForTimeout(1400);

    // Seed exam miss, strip choice, board-layer, and Live Preview for Bio/cell.md.
    const seeded = await page.evaluate(({ vaultPath, filePath }) => {
      const mem = JSON.stringify([vaultPath, "Bio/cell.md"]);
      localStorage.setItem("omarkie-fold-misses:" + mem, JSON.stringify([{ id: "m1", cue: "ATP", answer: "Mitochondria", count: 1, evidence: [] }]));
      localStorage.setItem("omarkie-fold-strip:" + mem, JSON.stringify({ seen: true, keep: { navigation: true } }));
      localStorage.setItem(`omarkie:board-layer:${vaultPath}\0Bio/cell.md`, JSON.stringify({ visible: true, opacity: 85 }));
      localStorage.setItem(`omarkie:live-preview:${filePath}`, "1");
      return localStorage.getItem("omarkie-fold-read:" + mem);
    }, { vaultPath: curso, filePath: cellFile });
    assert.ok(seeded, "Fold read progress must be recorded before rename");

    // FAULT 1: Rename Bio/cell.md -> Bio/celula.md OUTSIDE Omarkie on disk.
    const celulaFile = path.join(bio, "celula.md");
    await rename(cellFile, celulaFile);

    // Wait for Omarkie's 1.8 s disk check to follow the external rename.
    await expect(page.getByRole("tab", { name: /celula\.md/ })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);

    // Switch to dna.md and back to celula.md to confirm highlights stay persisted after reload.
    await page.getByRole("tab", { name: /dna\.md/ }).click();
    await waitHeading(page, "DNA Replication");
    await page.getByRole("tab", { name: /celula\.md/ }).click();
    await waitHeading(page, "Cell Biology");
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);

    // Verify per-note localStorage keys followed the external rename too.
    const afterExternal = await page.evaluate(({ vaultPath, filePath }) => {
      const mem = JSON.stringify([vaultPath, "Bio/celula.md"]);
      return {
        read: localStorage.getItem("omarkie-fold-read:" + mem),
        misses: localStorage.getItem("omarkie-fold-misses:" + mem),
        strip: localStorage.getItem("omarkie-fold-strip:" + mem),
        board: localStorage.getItem(`omarkie:board-layer:${vaultPath}\0Bio/celula.md`),
        preview: localStorage.getItem(`omarkie:live-preview:${filePath}`),
      };
    }, { vaultPath: curso, filePath: celulaFile });
    assert.equal(afterExternal.read, seeded, "Fault 1/10: Fold read progress follows external rename");
    assert.ok(afterExternal.misses, "Fault 1/10: exam misses follow external rename");
    assert.ok(afterExternal.strip, "Fault 1/10: strip choice follows external rename");
    assert.ok(afterExternal.board, "Fault 1/10: board layer follows external rename");
    assert.equal(afterExternal.preview, "1", "Fault 1/10: Live Preview follows external rename");

    // FAULT 10: Rename Bio/celula.md -> Bio/mitocondria.md INSIDE Omarkie via fileOperation.
    const mitoFile = path.join(bio, "mitocondria.md");
    await page.evaluate(async filePath => {
      await window.desktop.fileOperation({ action: "rename", path: filePath, name: "mitocondria.md" });
    }, celulaFile);
    await expect(page.getByRole("tab", { name: /mitocondria\.md/ })).toBeVisible();

    const afterInternal = await page.evaluate(({ vaultPath, oldFile, newFile }) => {
      const oldMem = JSON.stringify([vaultPath, "Bio/celula.md"]);
      const newMem = JSON.stringify([vaultPath, "Bio/mitocondria.md"]);
      return {
        oldRead: localStorage.getItem("omarkie-fold-read:" + oldMem),
        newRead: localStorage.getItem("omarkie-fold-read:" + newMem),
        newMisses: localStorage.getItem("omarkie-fold-misses:" + newMem),
        newStrip: localStorage.getItem("omarkie-fold-strip:" + newMem),
        newBoard: localStorage.getItem(`omarkie:board-layer:${vaultPath}\0Bio/mitocondria.md`),
        oldPreview: localStorage.getItem(`omarkie:live-preview:${oldFile}`),
        newPreview: localStorage.getItem(`omarkie:live-preview:${newFile}`),
      };
    }, { vaultPath: curso, oldFile: celulaFile, newFile: mitoFile });
    assert.equal(afterInternal.oldRead, null, "Fault 10: old read key cleaned up");
    assert.equal(afterInternal.newRead, seeded, "Fault 10: Fold read progress survives sidebar rename");
    assert.ok(afterInternal.newMisses, "Fault 10: exam misses survive sidebar rename");
    assert.ok(afterInternal.newStrip, "Fault 10: strip choice survives sidebar rename");
    assert.ok(afterInternal.newBoard, "Fault 10: board layer survives sidebar rename");
    assert.equal(afterInternal.oldPreview, null, "Fault 10: old Live Preview key cleaned up");
    assert.equal(afterInternal.newPreview, "1", "Fault 10: Live Preview survives sidebar rename");

    // FAULT 11: Move Bio/mitocondria.md to the Trash, then restore it from the Trash.
    await page.evaluate(async filePath => {
      await window.desktop.fileOperation({ action: "trash", path: filePath });
    }, mitoFile);
    await expect(page.getByRole("tab", { name: /mitocondria\.md/ })).toHaveCount(0);

    const trashDir = path.join(dataDir, "share", "Trash", "files");
    const trashedFiles = await readdir(trashDir);
    const trashedName = trashedFiles.find(name => name.startsWith("mitocondria"));
    assert.ok(trashedName, "Fault 11: trashed file must land in isolated XDG Trash");
    await rename(path.join(trashDir, trashedName), mitoFile);

    // Switch to Files so the restored note appears in the sidebar list, then open it like a user.
    await openView(page, "files");
    const restoredButton = page.getByRole("navigation", { name: "Files" }).getByRole("button", { name: /mitocondria\.md/ });
    await expect(restoredButton).toBeVisible({ timeout: 10_000 });
    await restoredButton.click();
    await waitHeading(page, "Cell Biology");
    await openView(page, "layers");
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);

    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

// --- Fault 2: Single-file open -> parent folder open -> single-file open again ---
await writeSession(null, [makeDoc("heart", heartFile, heartText)], "heart");
{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Cardiac Anatomy");
    // Wait for single-file open to finish adopting Torax in the renderer before highlighting.
    await openView(page, "files");
    await expect(page.getByRole("navigation", { name: "Files" }).getByText(/heart\.md/)).toBeVisible();
    // Single-file open adopts Torax into app-data store; highlight "Coronary" with real pointer.
    await highlightWord(page, "Coronary");

    // Open parent folder Anatomia via File > Open Folder dialog.
    await app.evaluate(({ dialog }, folderPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folderPath] });
    }, otherCurso);
    await page.getByRole("button", { name: "Open folder" }).click();

    // Wait for parent folder Anatomia to load and confirm highlight on Torax/heart.md is still visible!
    await expect.poll(() => page.evaluate(async () => (await window.desktop.scan()).value?.folder)).toBe(otherCurso);
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);
    await openView(page, "files");
    await expect(page.getByRole("navigation", { name: "Files" }).getByText(/heart\.md/)).toBeVisible();

    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

// Reverse direction of Fault 2: open Anatomia/Torax/heart.md on its own again with no folder open.
await writeSession(null, [makeDoc("heart-solo", heartFile, heartText)], "heart-solo");
{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Cardiac Anatomy");
    await openView(page, "layers");
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

// --- OMAR-209 Cases 1, 2a, 2b, 3a, 3b, 5a + already-stranded marks reattachment ---
{
  const moveVault = path.join(home, "MoveVault");
  const subDir = path.join(moveVault, "Sub");
  const movedDir = path.join(moveVault, "Moved");
  const unit1 = path.join(moveVault, "Unit1");
  const unit2 = path.join(moveVault, "Unit2");
  const archiveDir = path.join(moveVault, "Archive");
  const legacyDir = path.join(moveVault, "Legacy");
  for (const dir of [subDir, movedDir, unit1, unit2, archiveDir, legacyDir]) {
    await mkdir(dir, { recursive: true });
  }

  const keepFile = path.join(moveVault, "keep.md");
  const closedLiveFile = path.join(subDir, "closed-live.md");
  const openClosedAppFile = path.join(subDir, "open-closed-app.md");
  const closedClosedAppFile = path.join(subDir, "closed-closed-app.md");
  const unit1Open = path.join(unit1, "u1-open.md");
  const unit1Closed = path.join(unit1, "u1-closed.md");
  const unit2Open = path.join(unit2, "u2-open.md");
  const unit2Closed = path.join(unit2, "u2-closed.md");
  const editedLiveFile = path.join(subDir, "edited-live.md");
  const legacyRelocated = path.join(legacyDir, "relocated.md");

  const keepText = "# Keep\n\nAnchor note kept open during closed-note moves.\n";
  const closedLiveText = "# Hematology\n\nHemoglobin binds oxygen reversibly in erythrocytes.\n";
  const openClosedAppText = "# Nephrology\n\nNephrons filter blood plasma in the renal cortex.\n";
  const closedClosedAppText = "# Neurology\n\nMyelin insulates axons for saltatory conduction.\n";
  const unit1OpenText = "# Endocrinology\n\nInsulin lowers blood glucose by promoting uptake.\n";
  const unit1ClosedText = "# Pulmonology\n\nSurfactant reduces alveolar surface tension.\n";
  const unit2OpenText = "# Immunology\n\nAntibodies neutralize extracellular pathogens.\n";
  const unit2ClosedText = "# Pharmacology\n\nReceptor antagonists block endogenous ligands.\n";
  const editedLiveText = "# Metabolism\n\nGlycolysis converts glucose into pyruvate in the cytosol.\n";
  const legacyText = "# Genetics\n\nRibosomes translate messenger RNA into polypeptides.\n";

  await Promise.all([
    writeFile(keepFile, keepText, "utf8"),
    writeFile(closedLiveFile, closedLiveText, "utf8"),
    writeFile(openClosedAppFile, openClosedAppText, "utf8"),
    writeFile(closedClosedAppFile, closedClosedAppText, "utf8"),
    writeFile(unit1Open, unit1OpenText, "utf8"),
    writeFile(unit1Closed, unit1ClosedText, "utf8"),
    writeFile(unit2Open, unit2OpenText, "utf8"),
    writeFile(unit2Closed, unit2ClosedText, "utf8"),
    writeFile(editedLiveFile, editedLiveText, "utf8"),
    writeFile(legacyRelocated, legacyText, "utf8"),
  ]);

  const boardJson = noteRel => JSON.stringify({
    nodes: [
      { id: "file-card", type: "file", file: noteRel, x: 0, y: 0, width: 240, height: 120 },
      { id: "link-card", type: "text", text: "Linked", x: 260, y: 0, width: 200, height: 100, "x-omarkie-link": { file: noteRel, line: 3 } },
    ],
    edges: [],
  });
  await Promise.all([
    writeFile(path.join(subDir, "closed-live.canvas"), boardJson("Sub/closed-live.md"), "utf8"),
    writeFile(path.join(subDir, "open-closed-app.canvas"), boardJson("Sub/open-closed-app.md"), "utf8"),
    writeFile(path.join(subDir, "closed-closed-app.canvas"), boardJson("Sub/closed-closed-app.md"), "utf8"),
    writeFile(path.join(unit1, "u1-open.canvas"), boardJson("Unit1/u1-open.md"), "utf8"),
    writeFile(path.join(unit1, "u1-closed.canvas"), boardJson("Unit1/u1-closed.md"), "utf8"),
    writeFile(path.join(unit2, "u2-open.canvas"), boardJson("Unit2/u2-open.md"), "utf8"),
    writeFile(path.join(unit2, "u2-closed.canvas"), boardJson("Unit2/u2-closed.md"), "utf8"),
    writeFile(path.join(subDir, "edited-live.canvas"), boardJson("Sub/edited-live.md"), "utf8"),
    writeFile(path.join(moveVault, "Overview.canvas"), JSON.stringify({
      nodes: [
        { id: "o-c1", type: "file", file: "Sub/closed-live.md", x: 0, y: 0, width: 200, height: 80 },
        { id: "o-2a", type: "file", file: "Sub/open-closed-app.md", x: 0, y: 100, width: 200, height: 80 },
        { id: "o-2b", type: "file", file: "Sub/closed-closed-app.md", x: 0, y: 200, width: 200, height: 80 },
        { id: "o-3a1", type: "file", file: "Unit1/u1-open.md", x: 0, y: 300, width: 200, height: 80 },
        { id: "o-3a2", type: "file", file: "Unit1/u1-closed.md", x: 0, y: 400, width: 200, height: 80 },
        { id: "o-3b1", type: "file", file: "Unit2/u2-open.md", x: 0, y: 500, width: 200, height: 80 },
        { id: "o-3b2", type: "file", file: "Unit2/u2-closed.md", x: 0, y: 600, width: 200, height: 80 },
        { id: "o-5a", type: "file", file: "Sub/edited-live.md", x: 0, y: 700, width: 200, height: 80 },
      ],
      edges: [],
    }), "utf8"),
  ]);

  // Seed store.jsonl with reading marks for every case, including a pre-stranded entry at Legacy/old.md.
  const nowIso = new Date().toISOString();
  const markRow = (id, docRel, heading, block, quote) => JSON.stringify({
    v: 1,
    entry: {
      id,
      type: "mark",
      sheet: "highlights",
      colour: "yellow",
      start: 0,
      end: quote.length,
      deleted: false,
      anchor: {
        block,
        headings: [heading],
        line: 3,
        quote,
        hash: sha(JSON.stringify([block, JSON.stringify([heading])])),
      },
      document: docRel,
      at: nowIso,
    },
  });
  await mkdir(path.join(moveVault, ".omarkie"), { recursive: true });
  await writeFile(path.join(moveVault, ".omarkie", "store.jsonl"), [
    markRow("m-c1", "Sub/closed-live.md", "Hematology", "Hemoglobin binds oxygen reversibly in erythrocytes.", "Hemoglobin"),
    markRow("m-2a", "Sub/open-closed-app.md", "Nephrology", "Nephrons filter blood plasma in the renal cortex.", "Nephrons"),
    markRow("m-2b", "Sub/closed-closed-app.md", "Neurology", "Myelin insulates axons for saltatory conduction.", "Myelin"),
    markRow("m-3a1", "Unit1/u1-open.md", "Endocrinology", "Insulin lowers blood glucose by promoting uptake.", "Insulin"),
    markRow("m-3a2", "Unit1/u1-closed.md", "Pulmonology", "Surfactant reduces alveolar surface tension.", "Surfactant"),
    markRow("m-3b1", "Unit2/u2-open.md", "Immunology", "Antibodies neutralize extracellular pathogens.", "Antibodies"),
    markRow("m-3b2", "Unit2/u2-closed.md", "Pharmacology", "Receptor antagonists block endogenous ligands.", "Receptor"),
    markRow("m-5a", "Sub/edited-live.md", "Metabolism", "Glycolysis converts glucose into pyruvate in the cytosol.", "Glycolysis"),
    markRow("m-legacy", "Legacy/old.md", "Genetics", "Ribosomes translate messenger RNA into polypeptides.", "Ribosomes"),
  ].join("\n") + "\n", "utf8");

  const seedMemory = (page, rel, absPath, sentinel) => page.evaluate(({ vaultPath, noteRel, filePath, tag }) => {
    const mem = JSON.stringify([vaultPath, noteRel]);
    localStorage.setItem("omarkie-fold-read:" + mem, JSON.stringify([tag]));
    localStorage.setItem("omarkie-fold-misses:" + mem, JSON.stringify([{ id: "m-" + tag, cue: tag, answer: tag, count: 1, evidence: [] }]));
    localStorage.setItem("omarkie-fold-strip:" + mem, JSON.stringify({ seen: true, keep: { navigation: true } }));
    localStorage.setItem(`omarkie:board-layer:${vaultPath}\0${noteRel}`, JSON.stringify({ visible: true, opacity: 80 }));
    localStorage.setItem(`omarkie:live-preview:${filePath}`, "1");
  }, { vaultPath: moveVault, noteRel: rel, filePath: absPath, tag: sentinel });

  const readMemory = (page, rel, absPath) => page.evaluate(({ vaultPath, noteRel, filePath }) => {
    const mem = JSON.stringify([vaultPath, noteRel]);
    return {
      read: localStorage.getItem("omarkie-fold-read:" + mem),
      misses: localStorage.getItem("omarkie-fold-misses:" + mem),
      strip: localStorage.getItem("omarkie-fold-strip:" + mem),
      board: localStorage.getItem(`omarkie:board-layer:${vaultPath}\0${noteRel}`),
      preview: localStorage.getItem(`omarkie:live-preview:${filePath}`),
    };
  }, { vaultPath: moveVault, noteRel: rel, filePath: absPath });

  // Session 1 (app OPEN): test Case 1 (closed note), Case 3a (whole folder), Case 5a (moved + edited), and stranded Legacy/old.md.
  await writeSession(moveVault, [
    makeDoc("keep", keepFile, keepText),
    makeDoc("u1-open", unit1Open, unit1OpenText),
    makeDoc("edited-live", editedLiveFile, editedLiveText),
  ], "keep");

  {
    const { app, page, errors } = await launchApp();
    try {
      await waitHeading(page, "Keep");

      // Seed localStorage for all notes in MoveVault before moving.
      await seedMemory(page, "Sub/closed-live.md", closedLiveFile, "SENTINEL-C1");
      await seedMemory(page, "Sub/open-closed-app.md", openClosedAppFile, "SENTINEL-2A");
      await seedMemory(page, "Sub/closed-closed-app.md", closedClosedAppFile, "SENTINEL-2B");
      await seedMemory(page, "Unit1/u1-open.md", unit1Open, "SENTINEL-3A1");
      await seedMemory(page, "Unit1/u1-closed.md", unit1Closed, "SENTINEL-3A2");
      await seedMemory(page, "Unit2/u2-open.md", unit2Open, "SENTINEL-3B1");
      await seedMemory(page, "Unit2/u2-closed.md", unit2Closed, "SENTINEL-3B2");
      await seedMemory(page, "Sub/edited-live.md", editedLiveFile, "SENTINEL-5A");

      // Wait for GlassSync startup scan to register reading-store notes and reattach Legacy/old.md -> Legacy/relocated.md.
      await expect.poll(async () => {
        const journal = await readFile(path.join(moveVault, ".omarkie", "store.jsonl"), "utf8");
        return journal.includes('"to":"Legacy/relocated.md"');
      }, { timeout: 15_000 }).toBe(true);

      // Case 1: Move closed note Sub/closed-live.md -> Moved/closed-live-moved.md while app is OPEN.
      const closedLiveMoved = path.join(movedDir, "closed-live-moved.md");
      await rename(closedLiveFile, closedLiveMoved);
      await expect.poll(async () => {
        const mem = await readMemory(page, "Moved/closed-live-moved.md", closedLiveMoved);
        return mem.read;
      }, { timeout: 15_000 }).toBe(JSON.stringify(["SENTINEL-C1"]));

      // Open Moved/closed-live-moved.md and confirm highlight renders.
      await openView(page, "files");
      await page.getByRole("navigation", { name: "Files" }).getByRole("button", { name: /closed-live-moved\.md/ }).click();
      await waitHeading(page, "Hematology");
      await openView(page, "layers");
      await expect.poll(() => studyHighlights(page)).toContain("Hemoglobin");
      const c1Board = JSON.parse(await readFile(path.join(movedDir, "closed-live-moved.canvas"), "utf8"));
      assert.equal(c1Board.nodes[0].file, "Moved/closed-live-moved.md");
      assert.equal(c1Board.nodes[1]["x-omarkie-link"].file, "Moved/closed-live-moved.md");

      // Case 3a: Move whole folder Unit1/ -> Archive/Unit1-moved/ while app is OPEN.
      const unit1Moved = path.join(archiveDir, "Unit1-moved");
      await rename(unit1, unit1Moved);
      await expect.poll(async () => {
        const mem = await readMemory(page, "Archive/Unit1-moved/u1-closed.md", path.join(unit1Moved, "u1-closed.md"));
        return mem.read;
      }, { timeout: 15_000 }).toBe(JSON.stringify(["SENTINEL-3A2"]));
      const u1OpenMem = await readMemory(page, "Archive/Unit1-moved/u1-open.md", path.join(unit1Moved, "u1-open.md"));
      assert.equal(u1OpenMem.read, JSON.stringify(["SENTINEL-3A1"]));
      await expect.poll(async () => {
        const b1 = JSON.parse(await readFile(path.join(unit1Moved, "u1-open.canvas"), "utf8"));
        const b2 = JSON.parse(await readFile(path.join(unit1Moved, "u1-closed.canvas"), "utf8"));
        return [b1.nodes[0].file, b2.nodes[0].file];
      }, { timeout: 10_000 }).toEqual(["Archive/Unit1-moved/u1-open.md", "Archive/Unit1-moved/u1-closed.md"]);

      // Case 5a (open): Move Sub/edited-live.md -> Moved/edited-live.md AND append a line while app is OPEN.
      const editedLiveMoved = path.join(movedDir, "edited-live.md");
      await rename(editedLiveFile, editedLiveMoved);
      await writeFile(editedLiveMoved, editedLiveText + "\nExtra metabolic note.\n", "utf8");
      await expect.poll(async () => {
        const mem = await readMemory(page, "Moved/edited-live.md", editedLiveMoved);
        return mem.read;
      }, { timeout: 15_000 }).toBe(JSON.stringify(["SENTINEL-5A"]));
      await page.getByRole("tab", { name: /edited-live\.md/ }).click();
      await waitHeading(page, "Metabolism");
      await openView(page, "layers");
      await expect.poll(() => studyHighlights(page)).toContain("Glycolysis");
      const c5aBoard = JSON.parse(await readFile(path.join(movedDir, "edited-live.canvas"), "utf8"));
      assert.equal(c5aBoard.nodes[0].file, "Moved/edited-live.md");

      assert.deepEqual(errors, []);
    } finally {
      await closeElectron(app);
    }
  }

  // Session 2 (app CLOSED during moves): Case 2a (open tab), Case 2b (closed note), Case 3b (whole folder).
  const openClosedAppMoved = path.join(movedDir, "open-closed-app-moved.md");
  const closedClosedAppMoved = path.join(movedDir, "closed-closed-app-moved.md");
  const unit2Moved = path.join(archiveDir, "Unit2-moved");
  await rename(openClosedAppFile, openClosedAppMoved);
  await rename(closedClosedAppFile, closedClosedAppMoved);
  await rename(unit2, unit2Moved);

  await writeSession(moveVault, [
    makeDoc("open-2a", openClosedAppFile, openClosedAppText),
    makeDoc("u2-open", unit2Open, unit2OpenText),
  ], "open-2a");

  {
    const { app, page, errors } = await launchApp();
    try {
      await waitHeading(page, "Nephrology");

      // Case 2a: open tab followed on restore; highlight and sentinel localStorage preserved.
      await expect(page.getByRole("tab", { name: /open-closed-app-moved\.md/ })).toBeVisible({ timeout: 10_000 });
      await openView(page, "layers");
      await expect.poll(() => studyHighlights(page)).toContain("Nephrons");
      const mem2a = await readMemory(page, "Moved/open-closed-app-moved.md", openClosedAppMoved);
      assert.ok(mem2a.read && JSON.parse(mem2a.read).includes("SENTINEL-2A"), "Case 2a: sentinel Fold read key must survive closed-app move");
      assert.ok(mem2a.misses && mem2a.strip && mem2a.board && mem2a.preview === "1", "Case 2a: all localStorage keys follow");
      const b2a = JSON.parse(await readFile(path.join(movedDir, "open-closed-app-moved.canvas"), "utf8"));
      assert.equal(b2a.nodes[0].file, "Moved/open-closed-app-moved.md");

      // Case 2b: closed note moved while app closed -> GlassSync startup scan migrates all layers.
      await expect.poll(async () => {
        const mem = await readMemory(page, "Moved/closed-closed-app-moved.md", closedClosedAppMoved);
        return mem.read;
      }, { timeout: 15_000 }).toBe(JSON.stringify(["SENTINEL-2B"]));
      await openView(page, "files");
      await page.getByRole("navigation", { name: "Files" }).getByRole("button", { name: /closed-closed-app-moved\.md/ }).click();
      await waitHeading(page, "Neurology");
      await openView(page, "layers");
      await expect.poll(() => studyHighlights(page)).toContain("Myelin");
      const b2b = JSON.parse(await readFile(path.join(movedDir, "closed-closed-app-moved.canvas"), "utf8"));
      assert.equal(b2b.nodes[0].file, "Moved/closed-closed-app-moved.md");

      // Case 3b: whole folder Unit2 -> Archive/Unit2-moved while app closed.
      await expect.poll(async () => {
        const mem = await readMemory(page, "Archive/Unit2-moved/u2-closed.md", path.join(unit2Moved, "u2-closed.md"));
        return mem.read;
      }, { timeout: 15_000 }).toBe(JSON.stringify(["SENTINEL-3B2"]));
      const mem3b1 = await readMemory(page, "Archive/Unit2-moved/u2-open.md", path.join(unit2Moved, "u2-open.md"));
      assert.ok(mem3b1.read && JSON.parse(mem3b1.read).includes("SENTINEL-3B1"), "Case 3b: open note localStorage follows");
      const b3b1 = JSON.parse(await readFile(path.join(unit2Moved, "u2-open.canvas"), "utf8"));
      const b3b2 = JSON.parse(await readFile(path.join(unit2Moved, "u2-closed.canvas"), "utf8"));
      assert.equal(b3b1.nodes[0].file, "Archive/Unit2-moved/u2-open.md");
      assert.equal(b3b2.nodes[0].file, "Archive/Unit2-moved/u2-closed.md");

      // Verify Overview.canvas repointed every moved note across all cases.
      const overview = JSON.parse(await readFile(path.join(moveVault, "Overview.canvas"), "utf8"));
      const byId = Object.fromEntries(overview.nodes.map(n => [n.id, n.file]));
      assert.equal(byId["o-c1"], "Moved/closed-live-moved.md");
      assert.equal(byId["o-2a"], "Moved/open-closed-app-moved.md");
      assert.equal(byId["o-2b"], "Moved/closed-closed-app-moved.md");
      assert.equal(byId["o-3a1"], "Archive/Unit1-moved/u1-open.md");
      assert.equal(byId["o-3a2"], "Archive/Unit1-moved/u1-closed.md");
      assert.equal(byId["o-3b1"], "Archive/Unit2-moved/u2-open.md");
      assert.equal(byId["o-3b2"], "Archive/Unit2-moved/u2-closed.md");
      assert.equal(byId["o-5a"], "Moved/edited-live.md");

      // Verify Legacy/relocated.md shows its reattached highlight in UI.
      await openView(page, "files");
      await page.getByRole("navigation", { name: "Files" }).getByRole("button", { name: /relocated\.md/ }).click();
      await waitHeading(page, "Genetics");
      await openView(page, "layers");
      await expect.poll(() => studyHighlights(page)).toContain("Ribosomes");

      assert.deepEqual(errors, []);
    } finally {
      await closeElectron(app);
    }
  }
}

// --- Cross-folder Bring offer (OMAR-209 Cases 4a highlights-only + 5c moved-out & edited) ---
{
  const srcVault = path.join(home, "BringSource");
  const dstVault = path.join(home, "BringDest");
  await Promise.all([mkdir(srcVault, { recursive: true }), mkdir(dstVault, { recursive: true })]);

  const hlOnlyText = "# Hematology\n\nHemoglobin binds oxygen cooperatively across its four subunits.\n";
  const editedSrcText = "# Endocrinology\n\nInsulin lowers blood glucose by promoting GLUT4 translocation.\n\n## Regulation\n\nBeta cells sense rising glucose levels.\n";
  const editedDstText = `${editedSrcText}\nAdded clinical note on incretin effect.\n`;

  const hlSrcFile = path.join(srcVault, "heme.md");
  const edSrcFile = path.join(srcVault, "endo.md");
  await Promise.all([
    writeFile(hlSrcFile, hlOnlyText, "utf8"),
    writeFile(edSrcFile, editedSrcText, "utf8"),
  ]);

  // Session A: highlight both notes in BringSource (highlights-only, no Glass) and seed localStorage study memory.
  await writeSession(srcVault, [
    makeDoc("hl-src", hlSrcFile, hlOnlyText),
    makeDoc("ed-src", edSrcFile, editedSrcText),
  ], "hl-src");
  {
    const { app, page, errors } = await launchApp();
    try {
      await waitHeading(page, "Hematology");
      await highlightWord(page, "Hemoglobin");
      await page.getByRole("tab", { name: /endo\.md/ }).click();
      await waitHeading(page, "Endocrinology");
      await highlightWord(page, "Insulin");
      await page.evaluate(({ vaultPath, hlPath, edPath }) => {
        const m1 = JSON.stringify([vaultPath, "heme.md"]);
        const m2 = JSON.stringify([vaultPath, "endo.md"]);
        localStorage.setItem("omarkie-fold-read:" + m1, JSON.stringify(["SENTINEL-4A"]));
        localStorage.setItem(`omarkie:live-preview:${hlPath}`, "1");
        localStorage.setItem("omarkie-fold-read:" + m2, JSON.stringify(["SENTINEL-5C"]));
        localStorage.setItem(`omarkie:live-preview:${edPath}`, "1");
      }, { vaultPath: srcVault, hlPath: hlSrcFile, edPath: edSrcFile });
      await page.waitForTimeout(400);
      assert.deepEqual(errors, []);
    } finally {
      await closeElectron(app);
    }
  }

  // Copy heme.md unmodified (highlights-only Case 4a) and endo.md with edits (Case 5c) to BringDest.
  const hlDstFile = path.join(dstVault, "heme.md");
  const edDstFile = path.join(dstVault, "endo.md");
  await Promise.all([
    writeFile(hlDstFile, hlOnlyText, "utf8"),
    writeFile(edDstFile, editedDstText, "utf8"),
  ]);

  await writeSession(dstVault, [
    makeDoc("hl-dst", hlDstFile, hlOnlyText),
    makeDoc("ed-dst", edDstFile, editedDstText),
  ], "hl-dst");
  {
    const { app, page, errors } = await launchApp();
    try {
      await waitHeading(page, "Hematology");
      await openView(page, "layers");
      const banner = page.locator(".glass-banner");
      await expect(banner).toBeVisible({ timeout: 20_000 });
      // Banner describes what will be brought in plain everyday words.
      await expect(banner).toContainText(/highlights/i);
      await expect(banner).toContainText(/study memory/i);
      await expect(banner).toContainText(/looks like/i);

      // Click "Bring" for the exact highlights-only match -> highlight paints live & study memory copies.
      await banner.getByRole("button", { name: "Bring", exact: true }).click();
      await expect.poll(() => studyHighlights(page)).toContain("Hemoglobin");
      const mem4a = await page.evaluate(({ srcV, dstV, dstFile }) => ({
        srcRead: localStorage.getItem("omarkie-fold-read:" + JSON.stringify([srcV, "heme.md"])),
        dstRead: localStorage.getItem("omarkie-fold-read:" + JSON.stringify([dstV, "heme.md"])),
        dstPreview: localStorage.getItem(`omarkie:live-preview:${dstFile}`),
      }), { srcV: srcVault, dstV: dstVault, dstFile: hlDstFile });
      assert.ok(mem4a.srcRead && JSON.parse(mem4a.srcRead).includes("SENTINEL-4A"), "source localStorage kept intact");
      assert.ok(mem4a.dstRead && JSON.parse(mem4a.dstRead).includes("SENTINEL-4A"), "destination localStorage copied");
      assert.equal(mem4a.dstPreview, "1");

      // Switch to edited endo.md (Case 5c): must NOT be attached yet before clicking Confirm and bring.
      await page.getByRole("tab", { name: /endo\.md/ }).click();
      await waitHeading(page, "Endocrinology");
      await expect.poll(() => studyHighlights(page)).toEqual([]);

      // One-click confirm brings highlight and study memory for the moved+edited note.
      await banner.getByRole("button", { name: "Confirm and bring", exact: true }).click();
      await expect.poll(() => studyHighlights(page)).toContain("Insulin");
      await expect(banner).toBeHidden();
      const mem5c = await page.evaluate(({ srcV, dstV }) => ({
        srcRead: localStorage.getItem("omarkie-fold-read:" + JSON.stringify([srcV, "endo.md"])),
        dstRead: localStorage.getItem("omarkie-fold-read:" + JSON.stringify([dstV, "endo.md"])),
      }), { srcV: srcVault, dstV: dstVault });
      assert.ok(mem5c.srcRead && JSON.parse(mem5c.srcRead).includes("SENTINEL-5C"));
      assert.ok(mem5c.dstRead && JSON.parse(mem5c.dstRead).includes("SENTINEL-5C"));
      assert.equal(await readFile(edDstFile, "utf8"), editedDstText, "edited Markdown bytes untouched");
      assert.deepEqual(errors, []);
    } finally {
      await closeElectron(app);
    }
  }
}

console.log("PASS: note-layer-persistence-desktop");
