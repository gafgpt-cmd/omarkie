import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { openLayerMore, openView, viewWord } from "./shell-views.mjs";
import sharp from "sharp";
import { closeElectron, headlessArguments, assertSameRawSize, isolatedEnvironment, packagedScreenshotArguments } from "./desktop-window.mjs";
import { toolSelector, useTool } from "./glass-tray.mjs";

// G12: five shared glass layers in the left rail. Nothing here makes a layer per element.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-layers-")));
const vault = path.join(home, "vault"), doc = "practice.md", file = path.join(vault, doc);
const first = "Recall the answer before looking it up.";
const second = "Leave a day before your next review.";
const source = `# Retrieval practice\r\n\r\n${first}\r\n\r\n${second}\r\n`;
const anchor = { version: 1, landmarks: [{ kind: "block", block: first, headings: ["Retrieval practice"], line: 3 }] };
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\r\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const png = await sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 47, g: 111, b: 185, alpha: 1 } } }).png().toBuffer();
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const evidence = process.env.OMARKIE_QA_DIR ?? path.join(home, "shots");
await mkdir(evidence, { recursive: true });
const fixtures = fileURLToPath(new URL("./fixtures/glass", import.meta.url));

async function grade(pngPath) {
  return sharp(pngPath).resize({ width: 320, kernel: "mitchell" }).grayscale().raw().toBuffer({ resolveWithObject: true });
}
async function capture(page, name) {
  const shot = path.join(evidence, `${name}.png`);
  await page.screenshot({ path: shot });
  const baseline = path.join(fixtures, `${name}.png`);
  if (process.env.OMARKIE_UPDATE_BASELINES === "1") { await copyFile(shot, baseline); return; }
  await assertSameRawSize(shot, baseline, name);
  const [fresh, expected] = await Promise.all([grade(shot), grade(baseline)]);
  assert.equal(fresh.info.width, expected.info.width, `${name}: baseline width differs`);
  assert.equal(fresh.info.height, expected.info.height, `${name}: baseline height differs`);
  const a = fresh.data, b = expected.data, size = a.length;
  let sum = 0, changed = 0;
  for (let index = 0; index < size; index++) { const delta = Math.abs(a[index] - b[index]); sum += delta; if (delta > 32) changed += 1; }
  const mean = sum / size, fraction = changed / size;
  console.log(`${name}: mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%`);
  assert.ok(mean <= 6 && fraction <= 0.08, `${name}: drifted from baseline (mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%)`);
}

async function launchApp() {
  // OMARKIE_EXECUTABLE = an installed launcher, so the same flow runs against a built package.
  const installed = process.env.OMARKIE_EXECUTABLE;
  const app = await launch.launch({ executablePath: installed || undefined, args: installed ? packagedScreenshotArguments : [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { app, page, errors };
}
async function resize(app, page, width) {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
}
const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const railOf = page => page.getByRole("region", { name: "Layers", exact: true });
async function ready(page) {
  await expect(richOf(page).getByRole("heading", { name: "Retrieval practice", exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}
async function learning(page) {
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const button = page.getByRole("button", { name: "Layers", exact: true });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
  }
  await expect(richOf(page)).toHaveAttribute("contenteditable", "false");
}
async function theme(page, value) {
  await page.keyboard.press("ControlOrMeta+,");
  const options = page.getByRole("dialog", { name: "Preferences", exact: true });
  await options.getByRole("combobox", { name: "Theme", exact: true }).selectOption(value);
  await options.getByRole("button", { name: "Done", exact: true }).click();
}

// Five kinds make five shared layers; the layer ids are the contract agents read too.
async function seed(page) {
  const reply = await page.evaluate(async ({ anchor, base64 }) => {
    const api = window.desktop.glass;
    const ink = { kind: "ink", layer: "ink", tool: "pen", color: "#24292f", size: 4,
      parts: [{ box: { kind: "block" }, anchor, points: [[0.1, 0.1, 0.4], [0.2, 0.15, 0.8]] }] };
    const adds = [
      { magnet: "m-ink", fields: ink },
      { magnet: "m-sticky", kind: "sticky", text: "Active recall", color: "yellow", anchor, x: 360, y: 40 },
      { magnet: "m-photo", anchor, fields: { kind: "image", name: "photo.png", anchor, wrap: "right", x: 0, y: 0, w: 180, h: 120 }, image: { name: "photo.png", base64 } },
      { magnet: "m-comment", fields: { kind: "comment", text: "Why does spacing work?", element: "fixture", elementKind: "paragraph",
        line: 3, headings: ["Retrieval practice"], thread: [], anchor } },
      { magnet: "m-card", anchor, fields: { kind: "card", card: "ai", question: "Why recall first?", title: "Recall", anchor, x: 0, y: 0, folded: true } },
    ];
    const failures = [];
    for (const add of adds) {
      const result = await api({ action: "add", note: "practice.md", ...add });
      if (!result?.ok) failures.push(`${add.magnet}: ${result?.error}`);
    }
    return failures;
  }, { anchor, base64: png.toString("base64") });
  assert.deepEqual(reply, []);
}

const firstRun = await launchApp();
let { app, page, errors } = firstRun;
try {
  await resize(app, page, 1440);
  await page.reload();
  await ready(page);
  await learning(page);
  const rail = railOf(page);
  await expect(rail.getByText("Layers appear when you first add ink, a note, a photo, a card or a comment.")).toBeVisible();
  await seed(page);
  await page.reload();
  await ready(page);
  await learning(page);
  await expect.poll(() => rail.locator("[data-glass-layer-row]").evaluateAll(rows => rows.map(row => row.dataset.glassLayerRow))).toEqual([
    "ink", "notes", "media", "cards", "comments",
  ]);
  for (const [id, name, count] of [["ink", "Ink", "1"], ["notes", "Notes & stickers", "1"], ["media", "Media", "1"], ["cards", "AI cards", "1"], ["comments", "Comments", "1"]]) {
    const row = rail.locator(`[data-glass-layer-row="${id}"]`);
    await expect(row).toContainText(name);
    await expect(row.locator("small")).toHaveText(count);
  }
  await rail.locator("[data-empty-sheets]").click();
  await expect(rail.locator("[data-sheet]").first()).toBeVisible();

  // Eye: the notes layer disappears, then comes back.
  const note = page.locator(".glass-note").first();
  await expect(note).toBeVisible();
  await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Hide Notes & stickers layer", exact: true }).click();
  await expect(note).toBeHidden();
  await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Show Notes & stickers layer", exact: true }).click();
  await expect(note).toBeVisible();

  // Opacity: 40% reaches the magnet without re-rendering it.
  await openLayerMore(rail.locator('[data-glass-layer-row="notes"]'));
  const slider = rail.locator('[data-glass-layer-row="notes"]').getByRole("slider", { name: "Notes & stickers opacity", exact: true });
  await slider.focus();
  // One input change, not forty keystrokes: a dropped keypress under load would skew the value.
  await slider.fill("40");
  await slider.dispatchEvent("pointerup");
  await expect(slider).toHaveValue("40");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".glass-note")).opacity)).toBe("0.4");

  // Lock: drag and double-click are refused, focus cannot land inside the layer.
  await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Lock Notes & stickers layer", exact: true }).click();
  await expect(rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Unlock Notes & stickers layer", exact: true })).toHaveAttribute("aria-pressed", "true");
  const before = await note.boundingBox();
  await page.mouse.move(before.x + 40, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(before.x + 140, before.y + 80, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const after = await note.boundingBox();
  assert.ok(Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, "a locked layer refused the drag");
  await page.mouse.dblclick(before.x + 6, before.y + 6);
  await expect(note).not.toHaveAttribute("data-editing", "true");
  assert.equal(await page.evaluate(() => { const element = document.querySelector(".glass-note"); element.focus(); return document.activeElement === element; }), false);

  // An empty shelf looks empty without a hover: its name differs from a shelf that holds marks.
  const shelves = await page.evaluate(() => [...document.querySelectorAll(".layers-rail .glass-layer-row")].map(row => {
    const name = row.querySelector(".glass-layer-name"), words = getComputedStyle(name);
    return { id: row.dataset.glassLayerRow, empty: row.hasAttribute("data-empty"), ink: words.color, slant: words.fontStyle };
  }));
  const used = shelves.find(shelf => !shelf.empty), empty = shelves.find(shelf => shelf.empty);
  assert.ok(used && empty, `the rail shows a used and an empty shelf (${JSON.stringify(shelves)})`);
  for (const shelf of shelves.filter(item => item.empty))
    assert.ok(shelf.ink !== used.ink && shelf.slant !== used.slant, `${shelf.id}: an empty shelf looks empty (${JSON.stringify({ shelf, used })})`);
  await capture(page, "layers-light-1440");
  await theme(page, "omarchy-dark");
  await capture(page, "layers-dark-1440");

  // Sheets data and toggles moved into the new panel without loss.
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  await richOf(page).getByText(second, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  await expect(actions).toBeVisible();
  await actions.getByRole("button", { name: "Note", exact: true }).click();
  await actions.getByRole("textbox", { name: "Note", exact: true }).fill("Spacing beats cramming.");
  await actions.getByRole("button", { name: "Pin note", exact: true }).click();
  const sheetRow = rail.locator('[data-sheet="notes"]'), sheet = sheetRow.locator(".study-sheet-eye");
  await expect(sheetRow).toContainText("1");
  await expect(rail.locator('[data-glass-layer-row="notes"]').locator("small")).toHaveText("2");
  await sheet.click();
  await expect(sheet).toHaveAttribute("aria-pressed", "false");
  await sheet.click();
  await expect(sheet).toHaveAttribute("aria-pressed", "true");
  // A sheet name too long for its row wraps: no row cuts its name.
  const sheetRows = await page.evaluate(() => [...document.querySelectorAll(".layers-rail .study-sheet")].map(button => ({
    text: button.textContent, cut: [button, ...button.querySelectorAll(".study-sheet-name")].some(element => element.scrollWidth > element.clientWidth + 1) })));
  assert.ok(sheetRows.length && sheetRows.every(row => !row.cut), `every sheet name is whole (${JSON.stringify(sheetRows)})`);

  await theme(page, "omarchy-light");
  await resize(app, page, 720);
  // A narrow window keeps the same list, in the same place. Crossing into it closes the list, after the new size reads:
  // opening before then finds the list still open and presses nothing.
  await expect(viewWord(page, "layers")).toHaveAttribute("aria-pressed", "false");
  await openView(page, "layers");
  await expect(rail.locator("[data-glass-layer-row]")).toHaveCount(5);
  await expect(rail.getByRole("button", { name: "Hide Notes & stickers layer", exact: true })).toBeVisible();
  await capture(page, "layers-light-720");
  await theme(page, "omarchy-dark");
  await capture(page, "layers-dark-720");
  await theme(page, "omarchy-light");
  await rail.getByRole("button", { name: "Hide Notes & stickers layer", exact: true }).click();
  await expect(page.locator(".glass-note").first()).toBeHidden();
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Restart: layer state is in the note journal, not in memory.
let relaunch = await launchApp();
({ app, page, errors } = relaunch);
try {
  await resize(app, page, 1440);
  await page.reload();
  await ready(page);
  await learning(page);
  const rail = railOf(page);
  const notes = rail.locator('[data-glass-layer-row="notes"]');
  await expect(notes.locator("small")).toHaveText("2");
  await openLayerMore(notes);
  await expect(notes.getByRole("button", { name: "Unlock Notes & stickers layer", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(notes.getByRole("slider", { name: "Notes & stickers opacity", exact: true })).toHaveValue("40");
  await expect(notes.getByRole("button", { name: "Show Notes & stickers layer", exact: true })).toBeVisible();
  await expect(page.locator(".glass-note").first()).toBeHidden();
  await notes.getByRole("button", { name: "Show Notes & stickers layer", exact: true }).click();
  await expect(page.locator(".glass-note").first()).toBeVisible();
  await notes.getByRole("button", { name: "Unlock Notes & stickers layer", exact: true }).click();
  await expect(notes.getByRole("button", { name: "Lock Notes & stickers layer", exact: true })).toBeVisible();

  // Manual layer: create, rename, move a sticky onto it, reorder, hide and lock; all of it rides the journal.
  await rail.getByRole("button", { name: "New layer", exact: true }).click();
  await rail.getByRole("textbox", { name: "Name of the new layer", exact: true }).fill("Exam");
  await page.keyboard.press("Enter");
  const mine = rail.locator(".glass-layer-row[data-manual]");
  await expect(mine).toHaveCount(1);
  await expect(mine.locator(".glass-layer-name")).toHaveText("Exam");
  await openLayerMore(mine);
  await expect(mine.getByRole("button", { name: "Draw on Exam", exact: true })).toHaveAttribute("aria-pressed", "true");
  await mine.locator(".glass-layer-name").dblclick();
  await rail.getByRole("textbox", { name: "New name for this layer", exact: true }).fill("Exam prep");
  await page.keyboard.press("Enter");
  await expect(mine.locator(".glass-layer-name")).toHaveText("Exam prep");
  const sticky = page.locator(".glass-note").first();
  await sticky.hover();
  await page.locator('[data-move-layer="m-sticky"]').selectOption({ label: "Exam prep" });
  await expect(mine.locator("small")).toHaveText("1");
  await expect(notes.locator("small")).toHaveText("1");
  const rowIds = () => rail.locator("[data-glass-layer-row]").evaluateAll(rows => rows.map(row => row.dataset.manual ? "mine" : row.dataset.glassLayerRow));
  await expect.poll(rowIds).toEqual(["mine", "ink", "notes", "media", "cards", "comments"]);
  await mine.getByRole("button", { name: "Hide Exam prep layer", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(rowIds).toEqual(["ink", "mine", "notes", "media", "cards", "comments"]);
  await mine.getByRole("button", { name: "Hide Exam prep layer", exact: true }).click();
  await expect(sticky).toBeHidden();
  await mine.getByRole("button", { name: "Lock Exam prep layer", exact: true }).click();
  await expect(mine.getByRole("button", { name: "Delete Exam prep layer", exact: true })).toBeDisabled();
  // Eye and lock in the same breath, then quit at once: the lock write is still queued and must be stored.
  const eyeAndLock = () => mine.evaluate(row => { for (const control of [".glass-layer-eye", ".glass-layer-lock"]) row.querySelector(control).click(); });
  await eyeAndLock();
  await expect(sticky).toBeVisible();
  await expect(mine.getByRole("button", { name: "Delete Exam prep layer", exact: true })).toBeEnabled();
  await eyeAndLock();
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Restart: the manual layer keeps its name, place, eye, lock and member; deleting it sends the sticky home.
relaunch = await launchApp();
({ app, page, errors } = relaunch);
try {
  await resize(app, page, 1440);
  await page.reload();
  await ready(page);
  await learning(page);
  const rail = railOf(page);
  const mine = rail.locator(".glass-layer-row[data-manual]");
  await expect(mine.locator(".glass-layer-name")).toHaveText("Exam prep");
  await expect.poll(() => rail.locator("[data-glass-layer-row]").evaluateAll(rows => rows.map(row => row.dataset.manual ? "mine" : row.dataset.glassLayerRow)))
    .toEqual(["ink", "mine", "notes", "media", "cards", "comments"]);
  await expect(mine.locator("small")).toHaveText("1");
  await expect(mine.getByRole("button", { name: "Show Exam prep layer", exact: true })).toBeVisible();
  await openLayerMore(mine);
  await expect(mine.getByRole("button", { name: "Unlock Exam prep layer", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".glass-note").first()).toBeHidden();
  await mine.getByRole("button", { name: "Unlock Exam prep layer", exact: true }).click();
  await mine.getByRole("button", { name: "Delete Exam prep layer", exact: true }).click();
  await mine.getByRole("button", { name: "Confirm delete Exam prep layer", exact: true }).click();
  await expect(mine).toHaveCount(0);
  await expect(page.locator(".glass-note").first()).toBeVisible();
  const notes = rail.locator('[data-glass-layer-row="notes"]');
  await expect(notes.locator("small")).toHaveText("2");

  // Budget: 500 magnets on one layer, then the eye toggle must land under 250 ms.
  const bulk = await page.evaluate(async ({ anchor }) => {
    const api = window.desktop.glass;
    for (let index = 0; index < 500; index++) {
      const result = await api({ action: "add", note: "practice.md", magnet: `m-bulk-${index}`, kind: "sticky",
        text: `Bulk ${index}`, anchor, x: 20 + (index % 20) * 30, y: 20 + Math.floor(index / 20) * 24 });
      if (!result?.ok) return result?.error ?? "bulk add failed";
    }
    return null;
  }, { anchor });
  assert.equal(bulk, null);
  await expect(rail.locator('[data-glass-layer-row="notes"]').locator("small")).toHaveText("502");
  const hide = rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Hide Notes & stickers layer", exact: true });
  await expect(hide).toBeVisible();
  const budget = await page.evaluate(async () => {
    const button = document.querySelector('[data-glass-layer-row="notes"] button[aria-label="Hide Notes & stickers layer"]');
    const start = performance.now();
    button.click();
    const ms = performance.now() - start;
    const hidden = [...document.querySelectorAll(".glass-note")].every(note => getComputedStyle(note).visibility === "hidden");
    return { ms, hidden, count: document.querySelectorAll(".glass-note").length };
  });
  console.log(`layer toggle over ${budget.count} magnets: ${budget.ms.toFixed(1)} ms`);
  assert.equal(budget.hidden, true);
  assert.ok(budget.ms < 250, `layer toggle took ${budget.ms.toFixed(1)} ms`);
  await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Show Notes & stickers layer", exact: true }).click();

  // A second press puts the tool in hand down.
  const tray = page.locator("[data-glass-tray]"), toolOf = id => tray.locator(`[data-glass-tool="${id}"]`);
  for (const id of ["sticky", "label", "sticker", "arrow", "clip", "extra-page", "cutout", "ink", "highlighter", "eraser", "trace", "measure"]) {
    await useTool(page, toolSelector(id));
    await expect(toolOf(id)).toHaveAttribute("aria-pressed", "true");
    await toolOf(id).click();
    await expect(toolOf(id)).toHaveAttribute("aria-pressed", "false");
  }

  // A locked picture survives the Delete key.
  const photo = page.locator('[data-magnet="m-photo"][data-glass-image]');
  await photo.locator("[data-glass-image-body]").click();
  await photo.locator("[data-glass-lock]").click();
  await expect(photo.locator("[data-glass-lock]")).toHaveAttribute("aria-pressed", "true");
  await photo.focus();
  await page.keyboard.press("Delete");
  await expect(page.locator(".glass-notice")).toHaveText("That picture is locked. Unlock it to delete it.");
  await expect(photo).toHaveCount(1);

  // Adding to a hidden layer shows it again. The 500 notes go first: they would take the pen's press.
  await notes.locator("[aria-label='Hide Notes & stickers layer']").click();
  const inkRow = rail.locator('[data-glass-layer-row="ink"]');
  await inkRow.getByRole("button", { name: "Hide Ink layer", exact: true }).click();
  await toolOf("ink").click();
  await page.mouse.move(600, 430);
  // Recorded as it appears: on this page the notice can time out before the slow drag returns.
  await page.evaluate(() => { window.__notices = []; new MutationObserver(() => window.__notices.push(document.querySelector(".glass-notice")?.textContent)).observe(document.body, { subtree: true, childList: true, characterData: true }); });
  await page.mouse.down();
  await page.mouse.move(700, 450, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__notices)).toContain("Ink layer shown again.");
  await expect(inkRow.getByRole("button", { name: "Hide Ink layer", exact: true })).toBeVisible();
  await expect(inkRow.locator("small")).toHaveText("2");
  // The row counts what the page shows; the store must hold it too, or the stroke is lost with the window.
  await expect.poll(async () => (await page.evaluate(note => window.desktop.glass({ note, action: "layers" }), doc)).value?.counts.ink, { timeout: 30_000 }).toBe(2);
  await toolOf("ink").click();
  await useTool(page, toolSelector("sticky"));
  await page.mouse.click(900, 600);
  await expect(notes.getByRole("button", { name: "Hide Notes & stickers layer", exact: true })).toBeVisible();
  await expect(notes.locator("small")).toHaveText("503");
  // Showing the layer and the note on it are one step.
  await tray.locator("[data-glass-undo]").click();
  await expect(notes.locator("small")).toHaveText("502");
  await expect(notes.getByRole("button", { name: "Show Notes & stickers layer", exact: true })).toBeVisible();

  // Clear layer is one Undo, however many marks it held.
  const clear = inkRow.locator('[data-glass-layer-clear="ink"]');
  await openLayerMore(inkRow);
  await clear.click();
  await clear.click();
  await expect(clear).toHaveCount(0);
  await tray.locator("[data-glass-undo]").click();
  await expect(inkRow.locator("small")).toHaveText("2");
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log("PASS: five auto layers, eye, lock, opacity, Sheets migration, restart persistence, a manual layer (create, rename, move, reorder, hide, lock, restart, delete), and a 500-magnet toggle under 250 ms.");
