// Intent: permanent human-like desktop regression test for OMAR-201 faults 3-9:
// - Fault 3: in a folder of >1000 entries, Global Search, Quick Open and embeds reach note #1050,
//   and search / Quick Open show a partial notice when the folder exceeds the whole-scan cap.
// - Fault 4: dragging a note onto another note in the File Tree leaves it in place instead of
//   moving it to the folder's top.
// - Fault 5: deleting one separately opened note in a pinned folder keeps the pinned short list
//   and persists `pinned` in session.json.
// - Fault 6: a note with ':' in its name embeds and is found by folder search on Linux/macOS.
// - Faults 7, 8, 9: Ctrl+N avoids duplicate draft names after closing an earlier draft, Ctrl+S
//   offers the open folder in the Save dialog, and saving updates front-matter `title` to match.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { properties } from "../shared/frontmatter.mjs";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { openView } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const sha = text => createHash("sha256").update(text).digest("hex");

const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-big-new-desktop-")));
process.once("exit", () => rmSync(root, { recursive: true, force: true }));

const dataDir = path.join(root, "data");
const bigVault = path.join(root, "big-curso");
const studyVault = path.join(root, "study-curso");
const pinnedFolder = path.join(root, "pinned-downloads");
for (const dir of [dataDir, bigVault, path.join(studyVault, "Bio"), pinnedFolder]) await mkdir(dir, { recursive: true });

// Fault 3 fixture: 15 subjects x 70 notes = 1050 notes; unique term only in A15_Asignatura/T70_tema.md.
const firstNotePath = path.join(bigVault, "A01_Asignatura", "T01_tema.md");
for (let subject = 1; subject <= 15; subject++) {
  const subDir = path.join(bigVault, `A${String(subject).padStart(2, "0")}_Asignatura`);
  await mkdir(subDir, { recursive: true });
  await Promise.all(Array.from({ length: 70 }, (_, idx) => {
    const topic = idx + 1;
    let body = `# Tema ${topic}\n\nContenido sintetico.\n`;
    if (subject === 1 && topic === 1) body = "# Tema 1\n\n![[A15_Asignatura/T70_tema]]\n";
    if (subject === 15 && topic === 70) body = "# Tema 70\n\nPalabra unica: zarzaparrilla.\n";
    return writeFile(path.join(subDir, `T${String(topic).padStart(2, "0")}_tema.md`), body, "utf8");
  }));
}

// Faults 4, 6, 7, 8, 9 fixture: Bio/cell.md, Bio/dna.md, Indice.md, and a colon-named note on POSIX.
const cellPath = path.join(studyVault, "Bio", "cell.md");
const dnaPath = path.join(studyVault, "Bio", "dna.md");
const indicePath = path.join(studyVault, "Indice.md");
const cellText = "# Cell\n\nMembrane transport.\n";
const dnaText = "# DNA\n\nDouble helix.\n";
const colonName = "Smith 2020: Dolor cronico.md";
const colonPath = path.join(studyVault, colonName);
const indiceText = "# Indice\n\n![[Smith 2020: Dolor cronico]]\n";
await writeFile(cellPath, cellText, "utf8");
await writeFile(dnaPath, dnaText, "utf8");
await writeFile(indicePath, indiceText, "utf8");
if (process.platform !== "win32") {
  await writeFile(colonPath, "# Smith 2020\n\nHallazgo clinico: nocicepcion.\n", "utf8");
}

// Fault 5 fixture: broad folder with 30 notes, only a.md and b.md pinned.
const pinA = path.join(pinnedFolder, "a.md");
const pinB = path.join(pinnedFolder, "b.md");
const pinAText = "# Pin A\n\nFirst pinned note.\n";
const pinBText = "# Pin B\n\nSecond pinned note.\n";
await writeFile(pinA, pinAText, "utf8");
await writeFile(pinB, pinBText, "utf8");
await Promise.all(Array.from({ length: 28 }, (_, i) => writeFile(path.join(pinnedFolder, `other-${i}.md`), `# Other ${i}\n`, "utf8")));

const makeDoc = (id, file, content) => ({
  id, path: file, name: path.basename(file), content, savedContent: content, diskHash: sha(content), lineEnding: "\n",
});

const env = await isolatedEnvironment({
  ...process.env,
  OMARKIE_DATA_DIR: dataDir,
  OMARKIE_LANGUAGE: "en",
  OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
});
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

async function launchWithSession(session) {
  await writeFile(path.join(dataDir, "session.json"), JSON.stringify(session), "utf8");
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 120_000 });
  const page = await app.firstWindow();
  await fullSize(app, page);
  await page.waitForSelector(".document-editor:not([hidden]) .rich-document", { timeout: ceiling });
  return { app, page };
}

// --- Phase 1: Fault 3 (1050 notes: embed, Global Search, Quick Open, and partial notice) ---
{
  const firstText = await readFile(firstNotePath, "utf8");
  const { app, page } = await launchWithSession({
    version: 1, folder: bigVault, activeId: "t01", documents: [makeDoc("t01", firstNotePath, firstText)],
  });
  try {
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await expect(rich.locator(".note-embed .note-embed-body")).toContainText("zarzaparrilla");

    // Global Search reaches note #1050.
    await page.keyboard.press("ControlOrMeta+Shift+f");
    const searchDialog = page.getByRole("dialog", { name: "Search Folder Contents", exact: true });
    await searchDialog.getByRole("textbox", { name: "Search Folder Contents", exact: true }).fill("zarzaparrilla");
    await expect(searchDialog.getByRole("status")).toContainText("1 match");
    await expect(searchDialog.locator(".global-search-results button").first()).toContainText("T70_tema.md");
    await page.keyboard.press("Escape");

    // Quick Open reaches note #1050 and opens it.
    await page.keyboard.press("ControlOrMeta+p");
    const quickDialog = page.getByRole("dialog", { name: "Quick Open", exact: true });
    await quickDialog.getByLabel("Search documents").fill("A15_Asignatura/T70_tema");
    await expect(quickDialog.locator("#quick-open-results button").first()).toContainText("T70_tema.md");
    await page.keyboard.press("Enter");
    await expect(rich).toContainText("zarzaparrilla");

    // Add a 33-level deep folder so scanWhole() truncates; both Global Search and Quick Open say partial.
    let deep = bigVault;
    for (let d = 0; d <= 33; d++) deep = path.join(deep, `d${d}`);
    await mkdir(deep, { recursive: true });
    await writeFile(path.join(deep, "deep.md"), "# Deep\n", "utf8");

    await page.keyboard.press("ControlOrMeta+Shift+f");
    await searchDialog.getByRole("textbox", { name: "Search Folder Contents", exact: true }).fill("zarzaparrilla");
    await expect(searchDialog.getByRole("status")).toContainText("partial result: not all files were searched");
    await page.keyboard.press("Escape");

    await page.keyboard.press("ControlOrMeta+p");
    await expect(quickDialog.getByRole("status")).toContainText("Showing a partial file list for this folder.");
    await page.keyboard.press("Escape");
  } finally {
    await closeElectron(app);
  }
}

// --- Phase 2: Faults 4, 6, 7, 8, 9 (FileTree drop, colon embed/search, unique drafts, save folder + title sync) ---
{
  const { app, page } = await launchWithSession({
    version: 1, folder: studyVault, activeId: "indice", documents: [makeDoc("indice", indicePath, indiceText)],
  });
  try {
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");

    // Fault 6: colon-named note embeds and is found by Global Search on Linux/macOS.
    if (process.platform !== "win32") {
      await expect(rich.locator(".note-embed .note-embed-body")).toContainText("Hallazgo clinico: nocicepcion.");
      await page.keyboard.press("ControlOrMeta+Shift+f");
      const searchDialog = page.getByRole("dialog", { name: "Search Folder Contents", exact: true });
      await searchDialog.getByRole("textbox", { name: "Search Folder Contents", exact: true }).fill("nocicepcion");
      await expect(searchDialog.getByRole("status")).toContainText("1 match");
      await expect(searchDialog.locator(".global-search-results button").first()).toContainText(colonName);
      await page.keyboard.press("Escape");
    }

    // Fault 4: drag Bio/cell.md onto Bio/dna.md -> cell.md stays in Bio/cell.md.
    await openView(page, "files");
    if (!(await page.locator('[role="tree"]').isVisible().catch(() => false))) {
      await page.getByRole("button", { name: "Switch sidebar view" }).click();
      await page.getByRole("menuitemradio", { name: /File tree/i }).click();
    }
    await expect(page.locator('[role="tree"] button.tree-entry', { hasText: "cell.md" })).toBeVisible();
    await page.locator('[role="tree"] button.tree-entry', { hasText: "cell.md" }).dragTo(
      page.locator('[role="tree"] button.tree-entry', { hasText: "dna.md" }),
    );
    await page.waitForTimeout(300);
    await stat(cellPath);
    await assert.rejects(stat(path.join(studyVault, "cell.md")), { code: "ENOENT" });

    // Fault 8: Ctrl+N twice, close Untitled.md (Don't Save), Ctrl+N -> no duplicate draft tab names.
    await app.evaluate(({ dialog }) => {
      globalThis.__savedDefaultPaths = [];
      dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false }); // Don't Save
    });
    await page.keyboard.press("ControlOrMeta+n");
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.locator('.note-tabs [data-note-tab][title="Untitled.md"]')).toBeVisible();
    await expect(page.locator('.note-tabs [data-note-tab][title="Untitled 2.md"]')).toBeVisible();
    await page.locator('.note-tabs [data-note-tab][title="Untitled.md"]').click();
    await page.locator('.note-tab[data-active] .note-tab-close').click();
    await expect(page.locator('.note-tabs [data-note-tab][title="Untitled.md"]')).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.locator(".note-tabs [data-note-tab]")).toHaveCount(3);
    const draftNames = await page.locator(".note-tabs [data-note-tab]").evaluateAll(els => els.map(el => el.getAttribute("title") ?? ""));
    const untitledTabs = draftNames.filter(name => name.startsWith("Untitled"));
    assert.equal(untitledTabs.length, 2, `expected 2 untitled tabs, got ${JSON.stringify(untitledTabs)}`);
    assert.equal(new Set(untitledTabs).size, untitledTabs.length, `expected unique draft names, got ${JSON.stringify(untitledTabs)}`);

    // Faults 7 & 9: type in the new note, Ctrl+S -> dialog defaultPath is inside studyVault, saved file + UI have title: "Seminario".
    const savedDest = path.join(studyVault, "Seminario.md");
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async (_win, options) => {
        globalThis.__savedDefaultPaths.push(options?.defaultPath);
        return { canceled: false, filePath: target };
      };
    }, savedDest);
    await rich.click();
    await page.keyboard.type("Resumen del seminario de neurociencia.");
    await page.keyboard.press("ControlOrMeta+s");

    await expect(page.locator('.note-tabs [data-note-tab][title="Seminario.md"]')).toBeVisible();
    const askedPaths = await app.evaluate(() => globalThis.__savedDefaultPaths);
    assert.ok(askedPaths.length >= 1, "expected Save dialog to be asked");
    assert.equal(path.dirname(askedPaths[0]), studyVault, `Save dialog defaultPath should be inside open folder, got ${askedPaths[0]}`);
    const onDisk = await readFile(savedDest, "utf8");
    assert.equal(properties(onDisk).title, "Seminario");
    await expect(rich.locator(".md-property", { hasText: "title" })).toContainText("Seminario");
    await expect(rich.locator(".md-property", { hasText: "title" })).not.toContainText("Untitled");
  } finally {
    await closeElectron(app);
  }
}

// --- Phase 3: Fault 5 (Pinned folder: deleting one pinned note keeps the short list) ---
{
  const { app, page } = await launchWithSession({
    version: 1,
    folder: pinnedFolder,
    pinned: [pinA, pinB],
    activeId: "pin-a",
    documents: [makeDoc("pin-a", pinA, pinAText), makeDoc("pin-b", pinB, pinBText)],
  });
  try {
    await openView(page, "files");
    if (!(await page.locator('[role="tree"]').isVisible().catch(() => false))) {
      await page.getByRole("button", { name: "Switch sidebar view" }).click();
      await page.getByRole("menuitemradio", { name: /File tree/i }).click();
    }
    await expect(page.locator('[role="tree"] button.tree-entry')).toHaveCount(2);

    await unlink(pinB);
    // Wait for the 1.8 s disk check + 4 s tree refresh to run.
    await expect(page.locator('[role="tree"] button.tree-entry')).toHaveCount(1, { timeout: 10_000 });
    await expect(page.locator('[role="tree"] button.tree-entry').first()).toHaveText("a.md");
    const persisted = JSON.parse(await readFile(path.join(dataDir, "session.json"), "utf8"));
    assert.ok(Array.isArray(persisted.pinned) && persisted.pinned.length > 0, "session.json must keep pinned list");
  } finally {
    await closeElectron(app);
  }
}

console.log("big-folder-and-new-note-desktop ok");
