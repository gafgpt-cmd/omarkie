// Intent: permanent real-pointer and keyboard regression test for study-folder note lists —
// 1. Opening a study folder with many notes while many notes from other folders (including colliding
//    folder basenames, dirty edits, and an unsaved draft) are open shows the opened folder's notes
//    first and alone in both Files and File tree views, without closing any open note on its own.
// 2. Notes still open from elsewhere sit below in one closed group showing the count, visible signs
//    for the active note and unsaved notes, and each note's folder name when expanded (by keyboard or pointer).
// 3. One-click Close saved closes only cleanly saved notes from other folders, preserves unsaved text
//    and drafts, and never touches any file on disk.
// 4. After Open folder (including from Outline or Recent), a person sees how to start annotating
//    without knowing Draw or Layers must be switched on, and picking any note in the list leads to
//    one that can be read, highlighted, and drawn on with real pointer actions.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { openView, viewWord } from "./shell-views.mjs";

if (process.platform === "win32") process.exit(0);

const expect = playwrightExpect.configure({ timeout: ceiling });
const sha = text => createHash("sha256").update(text).digest("hex");

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-folder-list-")));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));

const dataDir = path.join(home, "data");
const priorOne = path.join(home, "prior-one", "shared");
const priorTwo = path.join(home, "prior-two", "shared");
const studyPack = path.join(home, "study-pack");
const unitA = path.join(studyPack, "unit-a");
const unitB = path.join(studyPack, "unit-b");
const secondPack = path.join(home, "second-pack");

for (const dir of [dataDir, priorOne, priorTwo, studyPack, unitA, unitB, secondPack]) {
  await mkdir(dir, { recursive: true });
}

const makeSaved = async (id, dir, name, body) => {
  const file = path.join(dir, name);
  await writeFile(file, body, "utf8");
  return { id, path: file, name, content: body, savedContent: body, diskHash: sha(body), lineEnding: "\n" };
};

const docs = [];
const savedOutsideFiles = [];
for (let i = 1; i <= 5; i++) {
  const n = String(i).padStart(2, "0");
  const doc = await makeSaved(`p1-${n}`, priorOne, `p1-${n}.md`, `# Prior One ${n}\n\nUnrelated prior note ${n}.\n`);
  docs.push(doc);
  savedOutsideFiles.push({ file: doc.path, body: doc.content });
}
const dirtyDiskBody = "# Prior Dirty\n\nSaved baseline text on disk.\n";
const dirtyFile = path.join(priorOne, "p1-dirty.md");
await writeFile(dirtyFile, dirtyDiskBody, "utf8");
docs.push({
  id: "p1-dirty",
  path: dirtyFile,
  name: "p1-dirty.md",
  content: `${dirtyDiskBody}\nUNSAVED-KEEP-TEXT\n`,
  savedContent: dirtyDiskBody,
  diskHash: sha(dirtyDiskBody),
  lineEnding: "\n",
});
for (let i = 1; i <= 5; i++) {
  const n = String(i).padStart(2, "0");
  const doc = await makeSaved(`p2-${n}`, priorTwo, `p2-${n}.md`, `# Prior Two ${n}\n\nSecond unrelated folder note ${n}.\n`);
  docs.push(doc);
  savedOutsideFiles.push({ file: doc.path, body: doc.content });
}
docs.push({
  id: "draft-unsaved",
  path: null,
  name: "Untitled.md",
  content: "# Scratch Draft\n\nUNSAVED-DRAFT-TEXT\n",
  savedContent: "",
  diskHash: null,
  lineEnding: "\n",
});

// Record disk fingerprints before opening/closing anything.
const diskBefore = new Map();
for (const entry of [...savedOutsideFiles, { file: dirtyFile, body: dirtyDiskBody }]) {
  const info = await stat(entry.file);
  diskBefore.set(entry.file, { mtimeMs: info.mtimeMs, size: info.size, body: entry.body });
}

// Populate study-pack with 18 notes (root + two subfolders + odd filename).
const rootStudyNames = [
  "01-overview.md",
  "02-details.md",
  "03-summary.md",
  "04-review.md",
  "05-practice.md",
  "06-checklist.md",
  "07-figures.md",
  "08-glossary.md",
  "09-cases.md",
  "Topic 01 — Notes (draft).md",
];
for (const name of rootStudyNames) {
  await writeFile(
    path.join(studyPack, name),
    `# ${name.replace(/\.md$/, "")}\n\nCalcium channels regulate neurotransmitter release at the synapse.\n\nSecond paragraph ready for pen strokes and word highlights.\n`,
    "utf8",
  );
}
for (let i = 1; i <= 4; i++) {
  await writeFile(path.join(unitA, `a${i}-module.md`), `# Unit A ${i}\n\nStudy text for unit A ${i}.\n`, "utf8");
  await writeFile(path.join(unitB, `b${i}-module.md`), `# Unit B ${i}\n\nStudy text for unit B ${i}.\n`, "utf8");
}
for (let i = 1; i <= 3; i++) {
  await writeFile(path.join(secondPack, `s${i}-note.md`), `# Second Pack ${i}\n\nNotes in the second study folder.\n`, "utf8");
}

await writeFile(path.join(dataDir, "session.json"), JSON.stringify({
  version: 1,
  activeId: "p1-01",
  folder: priorOne,
  documents: docs,
}), "utf8");
// Autosave off keeps the dirty file deterministically unsaved across interactions so Close saved is proven never to flush or close it.
await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({
  sequence: 1,
  values: { "omarkie-files-column": "shown", "omarkie-autosave": "false" },
}), "utf8");

const env = await isolatedEnvironment({
  ...process.env,
  OMARKIE_DATA_DIR: dataDir,
  OMARKIE_LANGUAGE: "en",
  OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
});
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 120_000 });
const page = await app.firstWindow();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

const rich = () => page.locator(".document-editor:not([hidden]) .rich-document");
const studyHighlights = () => page.evaluate(() =>
  [...CSS.highlights].filter(([name]) => name.startsWith("study-")).flatMap(([, ranges]) => [...ranges].map(range => range.toString().trim())));

async function setNextFolderDialog(folder) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
  }, folder);
}

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await expect(rich().getByRole("heading", { name: "Prior One 01", exact: true })).toBeVisible();

  // Ensure Files sidebar is open, then Open folder on study-pack via real menu click.
  await openView(page, "files");
  await setNextFolderDialog(studyPack);
  await menuCommand(page, /^Open folder/, app);
  await expect(page.locator(".sidebar .sidebar-section-label > span")).toHaveText("study-pack");

  // 1. Opening a folder closes no note by itself (all 12 preexistent tabs remain open).
  await expect(page.locator(".note-tabs [data-note-tab]")).toHaveCount(12);

  // 2. Files view shows ONLY study-pack's 18 notes first and alone (no unrelated notes at the top).
  const topFiles = await page.locator(".sidebar-body .file-select").evaluateAll(list => list.map(el => el.textContent.trim()));
  assert.equal(topFiles.length, 18, "all 18 study-pack notes are listed first");
  assert.ok(topFiles.includes("01-overview.md"), "root study note appears in folder list");
  assert.ok(topFiles.includes("Topic 01 — Notes (draft).md"), "odd-named study note appears in folder list");
  assert.ok(topFiles.every(name => !name.startsWith("p1-") && !name.startsWith("p2-") && name !== "Untitled.md"),
    `no unrelated outside notes appear in the opened folder list: ${topFiles.join(", ")}`);
  await expect(page.locator('.sidebar-body [data-file-group="open"]')).toHaveCount(0);

  // 3. One closed elsewhere group sits below, visible in viewport without scrolling, with count + active & unsaved signs.
  const elsewhere = page.locator('[data-file-group="elsewhere"]');
  const toggle = elsewhere.locator(".sidebar-elsewhere-toggle");
  await expect(elsewhere).toBeVisible();
  await expect(elsewhere).toBeInViewport();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(elsewhere.locator(".sidebar-elsewhere-count")).toHaveText("12");
  await expect(elsewhere).toHaveAttribute("data-has-active", "true");
  await expect(elsewhere).toHaveAttribute("data-has-unsaved", "true");
  await expect(elsewhere.locator("[data-elsewhere-active]")).toHaveText("Reading p1-01.md");
  await expect(elsewhere.locator("[data-elsewhere-unsaved]")).toHaveText("2 unsaved");
  await expect(page.locator("#sidebar-elsewhere-list")).toHaveCount(0);

  // 4. Toggle elsewhere group via real keyboard (Space), verify disambiguated folder labels, then close via Space.
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const folderLabels = await page.locator("#sidebar-elsewhere-list [data-elsewhere-folder]").evaluateAll(list => list.map(el => el.textContent.trim()));
  assert.equal(folderLabels.length, 12);
  assert.equal(folderLabels.filter(label => label === "prior-one/shared").length, 6);
  assert.equal(folderLabels.filter(label => label === "prior-two/shared").length, 5);
  assert.equal(folderLabels.filter(label => label === "Local draft").length, 1);
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // 5. Switch to File tree view with real clicks: study-pack's tree comes first, elsewhere stays closed below.
  await page.locator(".sidebar-switcher").click();
  await page.locator(".sidebar-switcher-menu").getByRole("menuitemradio", { name: "File tree", exact: true }).click();
  await expect(page.getByRole("tree")).toBeVisible();
  const treeItems = await page.locator(".sidebar-body button.tree-entry").evaluateAll(list => list.map(el => el.textContent.trim()));
  assert.ok(treeItems.includes("unit-a") && treeItems.includes("unit-b") && treeItems.includes("01-overview.md"),
    "study-pack folders and root notes appear in the tree");
  assert.ok(treeItems.every(name => !name.startsWith("p1-") && !name.startsWith("p2-") && name !== "Untitled.md"),
    "no unrelated outside notes appear in the tree");
  await expect(elsewhere).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // Expand and collapse in tree view via pointer and Enter key.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#sidebar-elsewhere-list .elsewhere-row")).toHaveCount(12);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // 6. One-click Close saved: closes all 10 saved outside notes, keeps the 2 unsaved notes intact, never touches disk.
  await elsewhere.locator(".sidebar-elsewhere-clear").click();
  await expect(elsewhere.locator(".sidebar-elsewhere-count")).toHaveText("2");
  await expect(elsewhere.locator(".sidebar-elsewhere-clear")).toHaveCount(0);
  await expect(page.locator(".note-tabs [data-note-tab]")).toHaveCount(2);

  // Verify the 2 unsaved notes kept their unsaved text in memory.
  await toggle.click();
  await expect(page.locator("#sidebar-elsewhere-list .elsewhere-row")).toHaveCount(2);
  await page.locator("#sidebar-elsewhere-list .elsewhere-select").filter({ hasText: "p1-dirty.md" }).click();
  await expect(rich()).toContainText("UNSAVED-KEEP-TEXT");
  await page.locator("#sidebar-elsewhere-list .elsewhere-select").filter({ hasText: "Untitled.md" }).click();
  await expect(rich()).toContainText("UNSAVED-DRAFT-TEXT");

  // Verify no saved file on disk was modified, rewritten, or deleted.
  for (const [file, before] of diskBefore.entries()) {
    const info = await stat(file);
    const actual = await readFile(file, "utf8");
    assert.equal(actual, before.body, `disk contents unchanged for ${path.basename(file)}`);
    assert.equal(info.mtimeMs, before.mtimeMs, `disk mtime untouched for ${path.basename(file)}`);
  }

  // 7. Study-entry flow: while Untitled.md is active, banner prompts to pick a note from study-pack;
  //    picking any study-pack note enables Draw and Layers right in the banner and real annotation works.
  const banner = page.locator("[data-study-entry-banner]");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Pick a note from study-pack to read and annotate.");
  await expect(banner.getByRole("button", { name: "Draw", exact: true })).toHaveCount(0);

  await page.locator(".sidebar-body button.tree-entry", { hasText: "01-overview.md" }).click();
  await expect(rich().getByRole("heading", { name: "01-overview", exact: true })).toBeVisible();
  await expect(banner).toContainText("Start annotating with Draw");
  await banner.getByRole("button", { name: "Draw", exact: true }).click();
  await expect(banner).toHaveCount(0);
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "true");
  const tray = page.locator("[data-glass-tray]");
  await expect(tray).toBeVisible();

  // Real pointer Pen stroke + word-selection highlight on the picked study note.
  await tray.getByRole("button", { name: "Pen", exact: true }).click();
  const para = rich().locator("p").nth(1);
  const box = await para.boundingBox();
  assert.ok(box, "paragraph visible for real pointer drawing");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 170, box.y + 16, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.glass-ink path[data-ink-tool="pen"]')).toHaveCount(1);

  // Put the Pen down with Escape so pointer text selection works, then highlight a word in Layers.
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ink-surface]")).toHaveCount(0);
  await openView(page, "layers");
  await rich().locator("p").first().getByText("neurotransmitter", { exact: false }).dblclick();
  await page.locator(".layers-selection .layers-highlights button").first().click();
  await expect.poll(studyHighlights).not.toEqual([]);

  // Pick a fresh note, turn Draw off, and verify the empty Layers rail offers a one-click Draw button.
  await openView(page, "files");
  await page.locator(".sidebar-body button.tree-entry", { hasText: "02-details.md" }).click();
  await expect(rich().getByRole("heading", { name: "02-details", exact: true })).toBeVisible();
  if (await viewWord(page, "draw").getAttribute("aria-pressed") === "true") await viewWord(page, "draw").click();
  await openView(page, "layers");
  const railDraw = page.locator(".layers-rail .glass-layers-draw");
  await expect(railDraw).toBeVisible();
  await railDraw.click();
  await expect(page.locator("[data-glass-tray]")).toBeVisible();
  await viewWord(page, "draw").click();

  // 8. Opening another folder from Outline switches to Files, resets elsewhere to closed, and shows the new folder alone.
  await openView(page, "files");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.locator(".sidebar-switcher").click();
  await page.locator(".sidebar-switcher-menu").getByRole("menuitemradio", { name: "Outline", exact: true }).click();
  await expect(page.locator(".sidebar .outline")).toBeVisible();
  await setNextFolderDialog(secondPack);
  await menuCommand(page, /^Open folder/, app);
  await expect(page.locator(".sidebar .sidebar-section-label > span")).toHaveText("second-pack");
  await expect(page.locator(".sidebar-body .file-select")).toHaveText(["s1-note.md", "s2-note.md", "s3-note.md"]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(banner).toBeVisible();

  // 9. Opening a folder from Recent while sidebar is hidden reveals Files and shows the folder's notes.
  await viewWord(page, "files").click();
  await expect(page.locator("aside.sidebar")).toBeHidden();
  await menuCommand(page, /^Recent files and folders/, app);
  const recentDialog = page.getByRole("dialog", { name: "Recent Files and Folders", exact: true });
  await recentDialog.locator(".recent-open").filter({ hasText: "▸ study-pack" }).first().click();
  await expect(page.locator("aside.sidebar")).toBeVisible();
  await expect(page.locator(".sidebar .sidebar-section-label > span")).toHaveText("study-pack");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(banner).toBeVisible();

  assert.deepEqual(errors, [], "no page errors");
  console.log("PASS: study-folder-note-list-desktop");
} finally {
  await closeElectron(app);
}
