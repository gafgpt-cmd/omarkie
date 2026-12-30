// Intent: permanent desktop regression coverage for saved-note annotation, symlinked folders, and new-note focus —
// 1. Saved notes outside the open folder can be highlighted, drawn on (Pen/Highlighter), and given
//    stickers without changing the open Files folder, keeping prior layers attached and never
//    creating `.omarkie/` inside plain outside folders.
// 2. Folders built from symbolic links list linked folders and Markdown/Base notes, open them with
//    full annotation support, and skip broken links, non-Markdown targets, and symlink loops.
// 3. Unsaved notes show "Save this note to add layers." in Layers, keep Draw disabled with
//    "Save the note first.", and never open an inert Pencil case on click or shortcut.
// 4. Clicking Files from Layers leaves Learning mode off so the note is editable; pressing New
//    (Ctrl+N, File > New, sidebar +) from Files after Layers, Layers, Study, Draw, Reader (clean
//    and over Layers), Fold (borrowed and over Layers), and Read-only (Ctrl+Alt+R) leaves blocking
//    modes and focuses the new note so typing "abcgx" inserts text immediately.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, realpath, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { GlassService } from "../electron/glass-service.mjs";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { openView, viewWord } from "./shell-views.mjs";

if (process.platform === "win32") process.exit(0);

const expect = playwrightExpect.configure({ timeout: ceiling });
const sha = text => createHash("sha256").update(text).digest("hex");

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-saved-layers-new-")));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));

const dataDir = path.join(home, "data");
const vaultA = path.join(home, "vault-a");
const vaultPrior = path.join(home, "vault-prior");
const vaultPriorSub = path.join(vaultPrior, "sub");
const looseDir = path.join(home, "loose-outside");
const linkHub = path.join(home, "link-hub");
const linkTargetDir = path.join(home, "link-target-dir");
const linkNestedDir = path.join(home, "link-nested-dir");

for (const dir of [dataDir, vaultA, vaultPriorSub, looseDir, linkHub, linkTargetDir, linkNestedDir]) {
  await mkdir(dir, { recursive: true });
}

const alphaText = "# Open Vault Note\n\nPrimary vault paragraph with enough detail for fold and study views.\n\nSecond paragraph keeps structure clear across modes and shortcuts.\n\nThird paragraph ensures the note is long enough to fold cleanly without being too short.\n";
const priorText = "# Prior Vault Note\n\nThis note already had a sticky in its own vault before another folder was opened.\n";
const outsideText = "# Outside Saved Note\n\nBeta blockers reduce heart rate during exercise.\n\nSecond paragraph receives real ink, word highlights, and stickers.\n";
const hubIndexText = "# Hub Index\n\nThis folder collects notes through symbolic links.\n";
const linkedSingleText = "# Linked Single Note\n\nPotassium channels repolarize the membrane after depolarization.\n\nSecond linked paragraph supports Pen, Highlighter, and stickers.\n";
const linkedNestedText = "# Linked Folder Note\n\nNested linked note reached through a folder symlink.\n";

const alphaFile = path.join(vaultA, "alpha.md");
const priorFile = path.join(vaultPriorSub, "prior.md");
const outsideFile = path.join(looseDir, "outside.md");
const hubIndexFile = path.join(linkHub, "index.md");
const linkedSingleReal = path.join(linkTargetDir, "single.md");
const linkedNestedReal = path.join(linkNestedDir, "nested.md");

await Promise.all([
  writeFile(alphaFile, alphaText, "utf8"),
  writeFile(priorFile, priorText, "utf8"),
  writeFile(outsideFile, outsideText, "utf8"),
  writeFile(hubIndexFile, hubIndexText, "utf8"),
  writeFile(linkedSingleReal, linkedSingleText, "utf8"),
  writeFile(path.join(linkTargetDir, "secret.txt"), "not markdown\n", "utf8"),
  writeFile(linkedNestedReal, linkedNestedText, "utf8"),
]);

// Seed an existing `.omarkie` store with a sticky on vaultPrior/sub/prior.md so we verify prior layers stay attached.
const priorGlass = await new GlassService({ root: vaultPrior, appData: dataDir }).open();
try {
  await priorGlass.request({
    action: "add",
    note: "sub/prior.md",
    magnet: "prior-sticky",
    fields: {
      kind: "sticky",
      text: "Existing vault sticky",
      anchor: { version: 1, landmarks: [{ kind: "block", block: "This note already had a sticky in its own vault before another folder was opened.", line: 3, headings: ["Prior Vault Note"] }] },
    },
  });
} finally {
  await priorGlass.close();
}

// Build symlink hub with linked note, linked folder, broken link, non-Markdown link, self-loop, and mutual loop.
await symlink(linkedSingleReal, path.join(linkHub, "linked-single.md"));
await symlink(linkNestedDir, path.join(linkHub, "linked-folder"), "dir");
await symlink(path.join(linkTargetDir, "secret.txt"), path.join(linkHub, "disguised.md"));
await symlink(path.join(home, "does-not-exist.md"), path.join(linkHub, "broken.md"));
await symlink(linkHub, path.join(linkHub, "self-loop"), "dir");
await symlink(linkHub, path.join(linkNestedDir, "mutual-loop"), "dir");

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

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const studyHighlights = page => page.evaluate(() =>
  [...CSS.highlights].filter(([name]) => name.startsWith("study-")).flatMap(([, ranges]) => [...ranges].map(range => range.toString().trim())));

async function waitHeading(page, title) {
  await expect(richOf(page).getByRole("heading", { name: title, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}

async function dragOnParagraph(page, paragraphIndex, startOffsetX, endOffsetX, yOffset = 10) {
  const box = await richOf(page).locator("p").nth(paragraphIndex).boundingBox();
  assert.ok(box, `paragraph ${paragraphIndex} must be visible`);
  const y = box.y + Math.min(yOffset, box.height / 2);
  await page.mouse.move(box.x + startOffsetX, y);
  await page.mouse.down();
  await page.mouse.move(box.x + endOffsetX, y + 6, { steps: 10 });
  await page.mouse.up();
}

async function annotateWithRealPointer(page, wordToHighlight) {
  // 1. Word-selection highlight in Layers.
  await openView(page, "layers");
  await expect(page.getByText(/Save the note in its own folder|Save this note to add layers/i)).toHaveCount(0);
  const targetPara = richOf(page).locator("p").filter({ hasText: wordToHighlight }).first();
  await targetPara.getByText(wordToHighlight, { exact: false }).dblclick();
  const swatch = page.locator(".layers-selection .layers-highlights button").first();
  await expect(swatch).toBeVisible();
  await swatch.click();
  await expect.poll(() => studyHighlights(page)).not.toEqual([]);

  // 2. Draw Pen stroke with real pointer drag.
  await openView(page, "draw");
  const tray = page.locator("[data-glass-tray]");
  await expect(tray).toBeVisible();
  await tray.getByRole("button", { name: "Pen", exact: true }).click();
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", "pen");
  await dragOnParagraph(page, 1, 20, 170, 12);
  await expect(page.locator('.glass-ink path[data-ink-tool="pen"]')).toHaveCount(1);

  // 3. Draw Highlighter freehand stroke with real pointer drag.
  await tray.getByRole("button", { name: "Highlighter", exact: true }).click();
  const freehand = page.locator('button[data-ink-way="freehand"]');
  if (await freehand.count()) await freehand.click();
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", "highlighter");
  await dragOnParagraph(page, 0, 20, 180, 12);
  await expect(page.locator('.glass-ink path[data-ink-tool="highlighter"]')).toHaveCount(1);

  // 4. Sticker placed with real pointer click.
  await tray.getByRole("button", { name: "Sticker", exact: true }).click();
  await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
  const paraBox = await richOf(page).locator("p").nth(1).boundingBox();
  assert.ok(paraBox, "second paragraph must be visible for sticker placement");
  await page.mouse.click(paraBox.x + 220, paraBox.y + paraBox.height / 2);
  await expect(page.locator('.glass-sticker[data-sticker="star"]')).toHaveCount(1);
}

// --- Part 1: Saved note outside open folder (existing layers, full annotations, persistence, clean outside dir) ---
await writeSession(vaultA, [
  makeDoc("outside", outsideFile, outsideText),
  makeDoc("prior", priorFile, priorText),
  makeDoc("alpha", alphaFile, alphaText),
], "outside");

{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Outside Saved Note");
    const openFolderFiles = () => page.evaluate(async () => (await window.desktop.scan()).value?.files.map(entry => entry.name));
    assert.deepEqual(await openFolderFiles(), ["alpha.md"], "open folder starts as vaultA");

    await annotateWithRealPointer(page, "heart");
    assert.deepEqual(await openFolderFiles(), ["alpha.md"], "annotating outside note never changes open Files folder");
    await assert.rejects(stat(path.join(looseDir, ".omarkie")), { code: "ENOENT" }, "plain outside folder gets no .omarkie/");

    // Switch to prior.md (in vaultPrior/sub/) and confirm its pre-existing `.omarkie` sticky stays attached.
    await page.getByRole("tab", { name: /prior\.md/ }).click();
    await waitHeading(page, "Prior Vault Note");
    await expect(page.getByRole("textbox", { name: "Sticky note text" })).toHaveValue("Existing vault sticky");
    assert.deepEqual(await openFolderFiles(), ["alpha.md"], "opening prior-vault note keeps vaultA in Files");

    // Switch back to outside.md before closing so restart tests persistence directly on outside.md.
    await page.getByRole("tab", { name: /outside\.md/ }).click();
    await waitHeading(page, "Outside Saved Note");
    assert.deepEqual(errors, [], "no page errors during outside-note annotation");
  } finally {
    await closeElectron(app);
  }
}

// Restart and verify every annotation on outside.md persisted without `.omarkie/` in looseDir.
{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Outside Saved Note");
    await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => studyHighlights(page)).not.toEqual([]);
    await expect(page.locator('.glass-ink path[data-ink-tool="pen"]')).toHaveCount(1);
    await expect(page.locator('.glass-ink path[data-ink-tool="highlighter"]')).toHaveCount(1);
    await expect(page.locator('.glass-sticker[data-sticker="star"]')).toHaveCount(1);
    await assert.rejects(stat(path.join(looseDir, ".omarkie")), { code: "ENOENT" }, "plain outside folder stays clean after restart");
    assert.deepEqual(errors, [], "no page errors on restart");
  } finally {
    await closeElectron(app);
  }
}

// --- Part 2: Symlink folder listing (linked note, linked folder, broken link, non-Markdown link, loops) ---
await writeSession(linkHub, [makeDoc("hub-index", hubIndexFile, hubIndexText)], "hub-index");
{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Hub Index");
    const listed = await page.evaluate(async () => (await window.desktop.scan()).value?.files.map(entry => ({ name: entry.name, isDir: entry.isDirectory === "true" })));
    const fileNames = listed.filter(entry => !entry.isDir).map(entry => entry.name).sort();
    const dirNames = listed.filter(entry => entry.isDir).map(entry => entry.name).sort();
    assert.deepEqual(fileNames, ["index.md", "linked-single.md", "nested.md"], "lists hub + linked note + linked folder note, skips broken/txt/loops");
    assert.deepEqual(dirNames, ["linked-folder"], "lists linked folder and skips self-loop and mutual-loop");

    // Open linked note from the Files sidebar with a real click and annotate it.
    await openView(page, "files");
    await page.locator("aside.sidebar").getByRole("button", { name: "linked-single.md", exact: true }).click();
    await waitHeading(page, "Linked Single Note");
    await annotateWithRealPointer(page, "repolarize");
    await assert.rejects(stat(path.join(linkTargetDir, ".omarkie")), { code: "ENOENT" }, "linked target folder gets no .omarkie/");
    const folderAfter = await page.evaluate(async () => (await window.desktop.scan()).value?.folder);
    assert.equal(folderAfter, linkHub, "Files stays on symlink hub after opening and annotating linked note");
    assert.deepEqual(errors, [], "no page errors on symlink hub");
  } finally {
    await closeElectron(app);
  }
}

// --- Part 3 & 4: Unsaved note gating + Files from Layers + New from all 7 blocking modes ---
await writeSession(vaultA, [makeDoc("alpha", alphaFile, alphaText)], "alpha");
{
  const { app, page, errors } = await launchApp();
  try {
    await waitHeading(page, "Open Vault Note");

    // Unsaved note: Layers says "Save this note to add layers.", Draw is disabled and refuses click + G.
    await page.keyboard.press("Control+n");
    await expect(richOf(page)).toHaveAttribute("contenteditable", "true");
    await openView(page, "layers");
    await expect(page.locator(".study-rail")).toContainText("Save this note to add layers.");
    await expect(page.locator(".study-rail")).not.toContainText("in its own folder");
    const drawWord = viewWord(page, "draw");
    await expect(drawWord).toHaveAttribute("aria-disabled", "true");
    await expect(drawWord).toHaveAttribute("aria-description", "Save the note first.");
    const drawBox = await drawWord.boundingBox();
    assert.ok(drawBox, "Draw button must be visible on screen");
    await page.mouse.click(drawBox.x + drawBox.width / 2, drawBox.y + drawBox.height / 2);
    await expect(page.locator(".toast")).toContainText("Save the note first.");
    await expect(drawWord).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("[data-glass-tray]")).toHaveCount(0);
    await page.keyboard.press("g");
    await expect(page.locator(".toast")).toContainText("Save the note first.");
    await expect(page.locator("[data-glass-tray]")).toHaveCount(0);

    // Return to alpha.md and verify clicking Files from Layers exits Learning mode so the existing note is editable.
    await openView(page, "files");
    await expect(page.locator(".app-shell")).not.toHaveClass(/learning-mode/);
    await page.locator("aside.sidebar").getByRole("button", { name: "alpha.md", exact: true }).click();
    await waitHeading(page, "Open Vault Note");
    await openView(page, "layers");
    await expect(richOf(page)).toHaveAttribute("contenteditable", "false");
    await openView(page, "files");
    await expect(page.locator(".app-shell")).not.toHaveClass(/learning-mode/);
    await expect(richOf(page)).toHaveAttribute("contenteditable", "true");
    await richOf(page).locator("p").first().click();
    await page.keyboard.type("EDITED ");
    await expect(richOf(page)).toContainText("EDITED");
    // Save so subsequent Fold/Draw checks operate on a clean saved note.
    await page.keyboard.press("Control+s");

    const openAlpha = async () => {
      if (await viewWord(page, "files").getAttribute("aria-pressed") !== "true") await openView(page, "files");
      await page.locator("aside.sidebar").getByRole("button", { name: "alpha.md", exact: true }).click();
      await waitHeading(page, "Open Vault Note");
    };

    const verifyNewAndType = async (label, triggerNew) => {
      await triggerNew();
      await expect(richOf(page).getByRole("heading", { name: "Open Vault Note", exact: true })).toHaveCount(0, `${label}: switched to new note`);
      await expect(page.locator(".app-shell")).not.toHaveClass(/learning-mode/, `${label}: Learning mode off`);
      await expect(page.locator(".app-shell")).not.toHaveClass(/page-only/, `${label}: Reader off`);
      await expect(page.locator("[data-glass-tray]")).toHaveCount(0, `${label}: Pencil case closed`);
      await expect(page.locator(".fold-view")).toHaveCount(0, `${label}: Fold closed`);
      await expect(richOf(page)).toHaveAttribute("contenteditable", "true", `${label}: editor writable`);
      // Type immediately with no extra click; 'g' (Draw) and 'x' (Board) must go into the note text.
      await page.keyboard.type("abcgx");
      await expect(richOf(page)).toContainText("abcgx", `${label}: typed characters land in new note`);
      await expect(page.locator("[data-glass-tray]")).toHaveCount(0, `${label}: 'g' did not open Draw`);
      await expect(page.locator(".explode-view")).toHaveCount(0, `${label}: 'x' did not open Board`);
      // Clean up the unsaved tab so the tab strip stays tidy.
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Control+w");
    };

    // 1. New from Files after Layers (via sidebar `+` button).
    await openAlpha();
    await openView(page, "layers");
    await openView(page, "files");
    await verifyNewAndType("Files after Layers (sidebar +)", () => page.locator("aside.sidebar").getByRole("button", { name: "New Document", exact: true }).click());

    // 2. New from Layers (via Ctrl+N).
    await openAlpha();
    await openView(page, "layers");
    await verifyNewAndType("Layers (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 3. New from Study (via File > New menu).
    await openAlpha();
    await openView(page, "study");
    await verifyNewAndType("Study (File > New)", () => menuCommand(page, /^New$/));

    // 4. New from Draw (via Ctrl+N).
    await openAlpha();
    await openView(page, "draw");
    await expect(page.locator("[data-glass-tray]")).toBeVisible();
    await verifyNewAndType("Draw (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 5a. New from Reader (clean, via Ctrl+N).
    await openAlpha();
    await openView(page, "reader");
    await expect(page.locator(".app-shell")).toHaveClass(/page-only/);
    await verifyNewAndType("Reader clean (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 5b. New from Reader over Layers (via Ctrl+N).
    await openAlpha();
    await openView(page, "layers");
    await openView(page, "reader");
    await expect(page.locator(".app-shell")).toHaveClass(/page-only/);
    await verifyNewAndType("Reader over Layers (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 6a. New from Fold (borrowed, via Ctrl+N).
    await openAlpha();
    await page.keyboard.press("Control+Shift+H");
    await expect(page.locator(".fold-view")).toBeVisible();
    await verifyNewAndType("Fold borrowed (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 6b. New from Fold over Layers (via Ctrl+N).
    await openAlpha();
    await openView(page, "layers");
    await page.keyboard.press("Control+Shift+H");
    await expect(page.locator(".fold-view")).toBeVisible();
    await verifyNewAndType("Fold over Layers (Ctrl+N)", () => page.keyboard.press("Control+n"));

    // 7. New from Read-only plugin (enabled and toggled with Ctrl+Alt+R).
    await openAlpha();
    await menuCommand(page, /^Plugin manager/i);
    const readOnlyRow = page.locator('[data-plugin-id="read_only"]');
    await readOnlyRow.locator('input[type="checkbox"]').check();
    await page.keyboard.press("Escape");
    await expect(richOf(page)).toHaveAttribute("contenteditable", "false");
    // Toggle off and back on with real Ctrl+Alt+R hotkey, then press New.
    await page.keyboard.press("Control+Alt+r");
    await expect(richOf(page)).toHaveAttribute("contenteditable", "true");
    await page.keyboard.press("Control+Alt+r");
    await expect(richOf(page)).toHaveAttribute("contenteditable", "false");
    await verifyNewAndType("Read-only (Ctrl+N)", () => page.keyboard.press("Control+n"));

    assert.deepEqual(errors, [], "no page errors during unsaved/mode-exit checks");
  } finally {
    await closeElectron(app);
  }
}

console.log("PASS: saved-note-layers-and-new-note-desktop");
