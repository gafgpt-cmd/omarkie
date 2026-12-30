// Intent: user-driven desktop regression suite for OMAR-201 faults 1, 2, 10 and 11 —
// 1. Fault 1: highlights and drawings stay with a note when renamed or moved outside Omarkie.
// 2. Fault 2: layers stay with a note whether opened on its own or through a parent folder (both directions).
// 3. Fault 10: Fold read progress, exam misses, strip choice, board-layer toggle and Live Preview
//    survive renaming/moving a note inside Omarkie.
// 4. Fault 11: moving an annotated note to the Trash and restoring it from the Trash keeps its highlights.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rename, writeFile } from "node:fs/promises";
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

console.log("PASS: note-layer-persistence-desktop");
