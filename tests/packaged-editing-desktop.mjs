// Packaged-app editing smoke: what a user does on the installed app, on the Electron it really runs on.
// OMARKIE_EXECUTABLE = installed launcher or Electron binary (default: repository Electron); OMARKIE_APP = app path for a bare Electron.
// OMARKIE_SHOTS = optional folder for one screenshot per profile and stage.
// Profiles: "folder" opens a folder; "loose" opens one note on its own; "home" and "downloads" open a note sitting directly in Home or Downloads.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, stat, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";

// Packaged runs skip the Electron download, so the repository binary loads only when it is the target.
const executablePath = process.env.OMARKIE_EXECUTABLE || (await import("electron")).default;
const app = process.env.OMARKIE_APP || (process.env.OMARKIE_EXECUTABLE ? undefined : ".");
const args = [...(app ? [app] : []), ...headlessArguments, "--enable-features=CDPScreenshotNewSurface", ...(process.env.OMARKIE_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])];
const shots = process.env.OMARKIE_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const source = "# Editing\n\nBeta blockers reduce heart rate.\n\nSecond paragraph keeps the highlight.\n";
const sha = text => createHash("sha256").update(text).digest("hex");
let application, page, env, profile;
const pass = (name, detail) => console.log(`ok ${profile} ${name}: ${detail}`);
const shot = name => shots ? page.screenshot({ path: path.join(shots, `${profile}-${name}.png`) }) : undefined;
const rich = () => page.locator(".rich-document:visible").first();
const learning = () => page.getByTestId("learning-mode-toggle");
const livePreview = () => page.locator(".study-rail .rail-source-row").getByRole("button", { name: "Live Preview", exact: true });
const paragraph = index => rich().locator("p").nth(index);
async function launch() {
  application = await electron.launch({ executablePath, args, env, timeout: 60000 });
  page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  await rich().waitFor({ timeout: 60000 });
}
const wide = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1400, height: 900 }));
async function more(label) {
  await menuCommand(page, new RegExp(`^${label}`));
}
// Every file under a folder with its bytes: a loose note's folder must gain nothing.
async function tree(folder) {
  const out = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) out[path.relative(folder, path.join(entry.parentPath, entry.name))] = sha(await readFile(path.join(entry.parentPath, entry.name)));
  return out;
}
const broad = kind => kind === "home" || kind === "downloads";
async function setUp(kind, folderOf) {
  profile = kind;
  const home = await mkdtemp(path.join(os.tmpdir(), `omarkie-packaged-${kind}-`));
  const folder = folderOf(home), file = path.join(folder, "note.md");
  await mkdir(folder, { recursive: true });
  await writeFile(file, source);
  await writeFile(path.join(folder, "sibling.md"), "# Sibling\n");
  if (broad(kind)) { await mkdir(path.join(folder, "sub")); await writeFile(path.join(folder, "sub", "deep.md"), "# Deep\n"); }
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "n", folder: kind === "folder" ? folder : null,
    documents: [{ id: "n", path: file, name: "note.md", content: source, savedContent: source, diskHash: sha(source), lineEnding: "\n" }] }));
  env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0", ...(kind === "home" ? { HOME: folder } : kind === "downloads" ? { HOME: path.dirname(folder) } : {}) });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  return { folder, file };
}

async function editing(kind, folderOf) {
  const { folder, file } = await setUp(kind, folderOf);
  const before = await tree(folder);
  // Tiling window managers map the window small, then grow it: the sidebar must show once it fits.
  await launch();
  assert.ok(await page.evaluate(() => innerWidth <= 760), "the window starts narrow, like a tiling compositor's first map");
  await wide();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
  await expect(page.locator("aside.sidebar")).toBeVisible();
  pass("sidebar", "visible after the window grows past the drawer width");
  if (broad(kind)) {
    // Home and Downloads are never scanned: it lists only the note opened on its own, and its layers live in app data.
    await expect.poll(() => page.evaluate(async () => (await window.desktop.scan()).value?.files.map(entry => entry.name))).toEqual(["note.md"]);
    pass(`${kind} pinned`, "the folder lists only the note; siblings and subfolders are never scanned");
  }

  // A launch opens a clean reader: Learning mode off, no Learning rail, the page writable.
  await expect(learning()).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".study-rail")).toHaveCount(0);
  await expect(rich()).toHaveAttribute("contenteditable", "true");
  await shot("launch");
  pass("launch", "clean reader: Learning mode off, page writable");

  // Every bottom-bar button reacts.
  await page.locator(".quick-actions").getByRole("button", { name: "Show/hide sidebar", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-hidden/);
  await page.locator(".quick-actions").getByRole("button", { name: "Show/hide sidebar", exact: true }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
  for (const name of ["Study plan", "Sync"]) {
    const button = page.locator(".quick-actions").getByRole("button", { name, exact: true });
    if (!await button.count()) continue;
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    // The study plan docks beside the page; Sync is a dialog.
    await expect(name === "Study plan" ? page.getByRole("complementary", { name, exact: true }) : page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }
  await expect(page.locator('.quick-actions [aria-haspopup="menu"]')).toHaveCount(0);
  pass("bottom bar", "sidebar toggles, every panel button opens and closes");

  // Learning mode on: the note gets its layers however it was opened, and an edit command acts.
  await learning().click();
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".study-rail .rail-learning-open")).toBeVisible();
  await expect(page.getByText(/open a folder/i)).toHaveCount(0);
  pass("layers", "Learning rail shows the study sheets; no folder prompt anywhere");
  await paragraph(0).getByText("heart", { exact: false }).dblclick();
  await more("Bold");
  await expect(learning()).toHaveAttribute("aria-pressed", "false");
  await expect(rich().locator("strong")).toHaveCount(1);
  await page.keyboard.press("Control+s");
  await expect.poll(() => readFile(file, "utf8")).toMatch(/\*\*[^*]+\*\*/u);
  pass("learning edit", "More > Bold leaves Learning mode, bolds the selection and saves");

  // Glass from its own rail button; the highlighter inks and the selection menu clears the tray.
  await learning().click();
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  const glass = page.locator("[data-glass-toggle]:visible").first();
  await glass.click();
  await expect(glass).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-glass-tray]")).toBeVisible();
  await page.locator('[data-glass-tool="highlighter"]').click();
  const box = await paragraph(1).boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2); await page.mouse.down();
  for (let step = 1; step <= 10; step++) await page.mouse.move(box.x + 5 + step * 25, box.y + box.height / 2);
  await page.mouse.up();
  await expect(page.locator(".glass-ink path")).toHaveCount(1);
  pass("glass", "rail Glass button opens the tray and the highlighter inks");
  await page.locator('[data-glass-tool="select"]').click().catch(() => {});
  await paragraph(1).getByText("keeps", { exact: false }).dblclick();
  const menu = page.locator(".layers-selection");
  await expect(menu).toBeVisible();
  const [menuBox, trayBox] = [await menu.boundingBox(), await page.locator("[data-glass-tray]").boundingBox()];
  assert.ok(menuBox.y + menuBox.height <= trayBox.y + 1, `selection menu ${JSON.stringify(menuBox)} overlaps the Glass tray ${JSON.stringify(trayBox)}`);
  pass("highlight menu", "the selection menu sits above the Glass tray");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(async () => (await window.desktop.glass({ action: "status" })).value?.pending)).toBe(0);
  // Live Preview is a per-note layer, stored for this note; on again before the restart.
  await livePreview().click();
  await expect(livePreview()).toHaveAttribute("aria-pressed", "false");
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("omarkie:live-preview:")).map(key => [key.endsWith("note.md"), localStorage.getItem(key)])), [[true, "0"]]);
  await livePreview().click();
  await expect(livePreview()).toHaveAttribute("aria-pressed", "true");
  await closeElectron(application);

  // Glass survives a restart, even when the rebuildable index is torn; Learning mode comes back as it was left.
  const cache = path.join(env.XDG_CACHE_HOME, "omarkie");
  const [vaultCache] = await readdir(cache);
  const index = path.join(cache, vaultCache, "index.db");
  await truncate(index, Math.floor((await stat(index)).size / 2));
  await writeFile(`${index}-wal`, "torn write-ahead log");
  await launch();
  await wide();
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-glass-toggle]:visible").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".glass-ink path")).toHaveCount(1, { timeout: 30000 });
  await expect.poll(() => page.evaluate(async () => (await window.desktop.glass({ action: "status" })).value?.index?.scanComplete), { timeout: 30000 }).toBe(true);
  pass("restart", "Glass and the highlight persist; a torn index rebuilds");
  if (broad(kind)) assert.deepEqual((await page.evaluate(async () => (await window.desktop.scan()).value?.files.map(entry => entry.name))), ["note.md"], "Home and Downloads stay pinned to the note after a restart");

  // Layer rows: the Ink row's Alt+digit hides and shows the highlight; Alt+Shift+digit shows only it;
  // Exam blanks and Landmarks are rows with an eye and a count.
  const rail = page.locator(".study-rail");
  const inkEye = rail.locator('[data-glass-layer-row="ink"] .glass-layer-eye');
  const inkKey = await inkEye.getAttribute("data-layer-key");
  assert.match(inkKey ?? "", /^[1-9]$/, "the Ink row has an Alt+digit shortcut");
  await expect(inkEye).toHaveAttribute("aria-keyshortcuts", `Alt+${inkKey}`);
  await page.keyboard.press(`Alt+${inkKey}`);
  await expect(inkEye).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".glass-ink path:visible")).toHaveCount(0);
  await page.keyboard.press(`Alt+${inkKey}`);
  await expect(inkEye).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".glass-ink path:visible")).toHaveCount(1);
  await page.keyboard.press(`Alt+Shift+${inkKey}`);
  await expect(inkEye).toHaveAttribute("data-solo", "true");
  await page.keyboard.press(`Alt+Shift+${inkKey}`);
  await expect(inkEye).not.toHaveAttribute("data-solo", "true");
  const examEye = rail.locator('[data-layer-row="exam"] .glass-layer-eye');
  await expect(examEye).toHaveAttribute("aria-pressed", "false");
  await examEye.click();
  await expect(page.locator("[data-exam-toggle]")).toHaveAttribute("aria-pressed", "true");
  await examEye.click();
  await expect(page.locator("[data-exam-toggle]")).toHaveAttribute("aria-pressed", "false");
  const landmarkEye = rail.locator('[data-layer-row="landmarks"] .glass-layer-eye');
  await expect(landmarkEye).toHaveAttribute("aria-pressed", "true");
  await landmarkEye.click();
  await expect(landmarkEye).toHaveAttribute("aria-pressed", "false");
  await landmarkEye.click();
  await expect(landmarkEye).toHaveAttribute("aria-pressed", "true");
  pass("layer rows", "Alt+digit toggles and solos a row; Exam blanks and Landmarks rows switch their overlays");

  // Presets: one click sets Fold, study sheets and Glass together; each changes the page.
  const preset = name => rail.locator(`[data-preset="${name}"]`);
  await preset("clean").click();
  await expect(page.locator(".app-shell.page-only")).toHaveCount(1);
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(page.locator("[data-glass-tray]")).toHaveCount(0);
  await expect(page.locator(".fold-document")).toHaveCount(0);
  await expect(page.locator(".toolbar .toolbar-fold")).toHaveCount(0);
  await shot("preset-clean");
  await page.getByTestId("page-only-toggle").click();
  await expect(page.locator(".app-shell.page-only")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toBeVisible();
  await preset("study").click();
  await expect(page.locator(".toolbar .toolbar-fold")).toBeVisible();
  await expect(preset("clean")).toHaveAttribute("aria-pressed", "false");
  await shot("preset-study");
  await preset("annotate").click();
  await expect(preset("annotate")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".toolbar .toolbar-fold")).toHaveCount(0);
  await expect(page.locator("[data-glass-tray]")).toBeVisible();
  await expect(page.locator(".glass-ink path:visible")).toHaveCount(1);
  await shot("preset-annotate");
  pass("presets", "Page only hides both bars, Fold and Glass, Study folds the note, Annotate brings the Glass tray and ink back");

  // Alt-held lenses: the menu bar or the compositor can swallow Alt's keyup, so a circle must not outlive the held key.
  const lostAltKeyup = async (at, ring) => {
    await page.mouse.move(at.x + 20, at.y + at.height / 2);
    await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", code: "AltLeft", altKey: true, bubbles: true })));
    await expect(page.locator(ring)).toHaveCount(1);
    await page.mouse.move(at.x + 60, at.y + at.height / 2);
    await expect(page.locator(ring)).toHaveCount(0);
  };
  await lostAltKeyup(await paragraph(1).boundingBox(), ".glass-lens");
  // The Fold line is aimed at where it is the moment it first exists: it must not move out from under the pointer after that.
  const firstSeen = page.evaluate(() => new Promise(resolve => new MutationObserver((_, observer) => {
    const line = [...document.querySelectorAll(".fold-document .fold-unit")].find(unit => unit.textContent.includes("keeps"));
    if (!line) return;
    observer.disconnect();
    resolve(line.getBoundingClientRect().toJSON());
  }).observe(document.body, { childList: true, subtree: true })));
  await page.locator(".rail-fold-row .fold-toggle:visible").first().click();
  await lostAltKeyup(await firstSeen, ".fold-lens-ring");
  pass("lenses", "no Glass or Fold circle follows the pointer once Alt is no longer held");

  // Fold is a layer: while it is on, the rail says where editing and the Glass toolbar went, and one click brings them back.
  const foldNote = page.locator(".rail-fold-note:visible");
  await expect(foldNote).toContainText("Glass toolbar");
  const foldStatus = page.locator(".rail-fold-row:visible .rail-fold-status");
  await expect(foldStatus).toHaveAttribute("data-fold-stop", /^(full|brief|key|takeaway|topic|none)$/);
  await expect(foldStatus).toHaveAttribute("data-fold-route", "local");
  await expect(foldStatus).toHaveAttribute("data-fold-age", "fresh");
  await expect(foldStatus.locator(".rail-fold-state")).toHaveText("local");
  const foldTools = page.getByRole("group", { name: "Fold tools", exact: true });
  for (const name of ["Corte", "Growth", "Edition"]) await expect(foldTools.getByRole("button", { name: `Fold view: ${name}`, exact: true })).toBeVisible();
  await expect(foldTools.getByRole("button", { name: /^Fold view: Export .+ as Markdown$/ })).toBeVisible();
  for (const name of ["Marks", "Hits"]) await expect(foldTools.getByRole("button", { name: `Fold view: ${name}`, exact: true })).toBeVisible();
  await expect(page.locator(".toolbar .toolbar-fold")).toContainText("Fold on · ");
  await shot("fold");
  await foldNote.getByRole("button", { name: "Show full page" }).click();
  await expect(page.locator(".fold-document")).toHaveCount(0);
  await expect(page.locator("[data-glass-tray]")).toBeVisible();
  pass("fold layer", "Fold on names the paused toolbars; Show full page brings the Glass toolbar back");

  // The right panel: Study cards open beside the page.
  await page.locator(".study-rail").getByRole("button", { name: "Study cards", exact: true }).click();
  await expect(page.locator(".layers-right .layers-cards h2")).toHaveText("Study cards");
  await shot("right-panel");
  pass("right panel", "Study cards open in the right panel");
  await closeElectron(application);

  if (kind !== "folder") {
    // Chromium keeps its own dot-folders in Home (.pki); the note's neighbours and an .omarkie store are what matter.
    const visible = files => Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith(".") || name.startsWith(".omarkie")));
    const after = visible(await tree(folder));
    assert.deepEqual(Object.keys(after).sort(), Object.keys(visible(before)).sort(), "a loose note's folder gains no files");
    for (const name of Object.keys(after)) if (name !== "note.md") assert.equal(after[name], before[name], `${name} is untouched`);
    pass("folder untouched", "Glass, sheets and cards live in app data; the note's folder gains no file");
  }
}

try {
  await editing("folder", home => path.join(home, "vault"));
  await editing("loose", home => path.join(home, "loose"));
  await editing("home", home => path.join(home, "home"));
  await editing("downloads", home => path.join(home, "home", "Downloads"));
} finally {
  if (application) await closeElectron(application).catch(() => {});
}
