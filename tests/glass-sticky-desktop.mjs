import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { assertWorkBudget, readWork, stableHost, watchWork } from "./frame-cadence.mjs";
import { decode } from "@toon-format/toon";
import sharp from "sharp";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, assertSameRawSize, isolatedEnvironment } from "./desktop-window.mjs";
import { closeView, openView } from "./shell-views.mjs";
import { useTool } from "./glass-tray.mjs";
const sourceModeLabel = createTranslator("en")("源码模式");

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-sticky-"));
const vault = path.join(home, "vault"), doc = "practice.md", file = path.join(vault, doc);
const heading = "Retrieval practice", first = "Recall the answer before looking it up.", second = "Leave a day before your next review.";
const source = `# ${heading}\r\n\r\n${first}\r\n\r\n${second}\r\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\r\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const evidence = process.env.OMARKIE_QA_DIR ?? path.join(home, "shots");
await mkdir(evidence, { recursive: true });
const fullEvidence = process.env.OMARKIE_GLASS_FULL_EVIDENCE === "1";
const shot = (page, name) => page.screenshot({ path: path.join(evidence, `${name}.png`) });
const fixtures = fileURLToPath(new URL("./fixtures/glass", import.meta.url));
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  return decode(stdout);
}
const fieldsOf = state => state.magnet?.fields ?? {};

// Coarse, machine-tolerant baseline: the note is present, roughly in place, same paper colours.
async function grade(png) {
  return sharp(png).resize({ width: 320, kernel: "mitchell" }).grayscale().raw().toBuffer({ resolveWithObject: true });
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
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { app, page, errors };
}

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const glassOf = page => page.locator(".glass-layer[data-glass='on']");
const noteOf = (page, id) => page.locator(`.glass-note[data-magnet="${id}"]`);
async function ready(page) {
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}
// Menu checkboxes can report a stale aria-checked right after opening, so flip and verify instead of trusting it.
async function flip(page, label, settled) {
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await settled()) return;
    if (!(await item.isVisible().catch(() => false))) await page.getByRole("button", { name: "Display", exact: true }).click();
    await item.click();
    await page.waitForTimeout(150);
  }
  throw new Error(`The ${label} switch would not settle`);
}
async function learning(page, on) {
  if (process.platform !== "linux") {
    const button = page.getByRole("button", { name: "Layers" });
    if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
    await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
    return;
  }
  if (!on) await closeView(page, "draw"); // drawing keeps the page read-only
  await flip(page, "Layers", async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
}
async function glassMenu(page, on) {
  if (process.platform !== "linux") {
    if (((await glassOf(page).count()) > 0) !== on) await page.locator(".rich-document").click({ position: { x: 4, y: 4 } }), await page.keyboard.press("g");
    await expect(glassOf(page)).toHaveCount(on ? 1 : 0);
    return;
  }
  await flip(page, "Draw", async () => ((await glassOf(page).count()) > 0) === on);
}
async function sourceMode(page, on) {
  if (process.platform !== "linux") return;
  await flip(page, sourceModeLabel, async () => (await page.locator(".document-editor:not([hidden]) .cm-content").isVisible().catch(() => false)) === on);
}
async function resize(app, page, width) {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
}
async function blockBox(page, text) {
  return page.evaluate(text => {
    const block = [...document.querySelectorAll(".rich-document > [data-cid]")].find(node => node.textContent?.trim() === text);
    if (!block) return null;
    const rect = block.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }, text);
}
async function magnetId(page, index = 0) {
  return page.locator(".glass-note").nth(index).getAttribute("data-magnet");
}
async function center(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box, "element has a box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page, locator, dx, dy, { lift = false, alt = false } = {}) {
  const grab = await center(page, locator);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.move(grab.x + dx / 2, grab.y + dy / 2, { steps: 5 });
  if (lift) await expect(page.locator(".glass-note.is-lifting")).toHaveCount(1);
  await page.mouse.move(grab.x + dx, grab.y + dy, { steps: 5 });
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
}

const firstRun = await launchApp();
let { app, page, errors } = firstRun;
let notes = page.locator(".glass-note");
let caseTray = page.locator(".glass-tray");
try {
  await resize(app, page, 1440);
  await ready(page);
  await learning(page, true);
  await expect(richOf(page)).toHaveAttribute("contenteditable", "false");
  await glassMenu(page, true);
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  await expect(caseTray).toBeVisible();

  // Plain baseline for the open budget: the glass with no magnets on screen.
  // "g" is the hand's own toggle; the Display menu costs seconds under headless ozone and would hide the mount.
  const toggleBudget = async () => {
    // A late write from the previous off-toggle can flip the state under the next press, so a
    // cycle whose toggle mark never landed is retried instead of measured.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if ((await glassOf(page).count()) > 0) {
        await richOf(page).click({ position: { x: 4, y: 4 } });
        await page.keyboard.press("g");
        await expect(glassOf(page)).toHaveCount(0);
      }
      await richOf(page).click({ position: { x: 4, y: 4 } });
      await page.evaluate(() => {
        performance.clearMarks("omarkie:glass-toggle");
        performance.clearMarks("omarkie:glass-ready");
      });
      await page.keyboard.press("g");
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
      await expect.poll(() => page.evaluate(() => performance.getEntriesByName("omarkie:glass-ready").length), { timeout: 20_000 }).toBe(1);
      const marked = await page.evaluate(() => performance.getEntriesByName("omarkie:glass-toggle").length);
      if (marked) return page.evaluate(() => performance.measure("glass-open", "omarkie:glass-toggle", "omarkie:glass-ready").duration);
      await page.waitForTimeout(150);
    }
    throw new Error("the glass toggle mark never landed");
  };
  const plain = [];
  for (let run = 0; run < 3; run++) plain.push(await toggleBudget());
  const plainBest = Math.min(...plain);

  await expect(caseTray.locator('[data-glass-tool="select"]')).toHaveAttribute("aria-pressed", "true");
  await useTool(page, '[data-glass-tool="sticky"]');
  await expect(caseTray.locator('[data-glass-tool="sticky"]')).toHaveAttribute("aria-pressed", "true");

  // Create by clicking the glass, then type straight into the note.
  const secondBox = await blockBox(page, second);
  assert.ok(secondBox, "the anchored paragraph is on screen");
  await page.mouse.click(secondBox.x + 60, secondBox.y + 8);
  await expect(notes).toHaveCount(1);
  const firstNote = notes.first();
  const firstId = await firstNote.getAttribute("data-magnet");
  assert.match(firstId, /^m-/);
  await expect(firstNote.locator(".glass-note-text")).toBeFocused();
  await page.keyboard.type("Peel me");
  await expect(firstNote.locator("textarea")).toHaveValue("Peel me");
  await expect.poll(async () => (await axi("glass", "list", "--note", doc)).magnets[0]?.fields.text, { timeout: 15_000 }).toBe("Peel me");
  const journal = await axi("glass", "list", "--note", doc);
  assert.equal(journal.magnets.length, 1);
  assert.equal(journal.magnets[0].fields.kind, "sticky");
  assert.equal(journal.magnets[0].fields.anchor.landmarks[0].block, second);
  assert.equal(await readFile(file, "utf8"), source, "glass never writes the page");

  // N makes the next note at the middle of the page without touching the pencil case.
  await caseTray.locator('[data-glass-tool="select"]').click();
  await page.keyboard.press("n");
  await expect(notes).toHaveCount(2);
  const secondId = await magnetId(page, 1);
  await page.keyboard.type("Keyboard note");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await axi("glass", "list", "--note", doc)).magnets.length).toBe(2);
  // Park the second note clear of the first, so both papers stay readable on the glass.
  await drag(page, noteOf(page, secondId).locator(".glass-note-head"), 40, 240);

  // Colour, fold to a dot, unfold back.
  const paper = noteOf(page, firstId);
  for (const colour of ["yellow", "blue", "green", "violet", "slate", "rose"]) {
    const swatch = paper.getByRole("button", { name: `${colour} note`, exact: true });
    await swatch.click();
    await expect(swatch).toHaveAttribute("aria-pressed", "true");
    await expect(paper).toHaveAttribute("data-colour", colour);
    await expect.poll(async () => fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).color).toBe(colour);
  }
  await paper.getByRole("button", { name: "Fold note", exact: true }).click();
  await expect(paper).toHaveAttribute("data-folded", "true");
  const folded = await paper.boundingBox();
  assert.ok(folded && folded.width <= 50 && folded.height <= 50, `folded note is a dot (${JSON.stringify(folded)})`);
  await expect.poll(async () => fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).folded).toBe(true);
  await paper.getByRole("button", { name: "Unfold note", exact: true }).click();
  await expect(paper).not.toHaveAttribute("data-folded", "true");

  // Peel: the paper lifts while it is dragged and lands where it was dropped.
  const start = await paper.boundingBox();
  await drag(page, paper.locator(".glass-note-head"), 80, 40, { lift: true, alt: true });
  await expect(paper).not.toHaveClass(/is-lifting/);
  await expect.poll(async () => {
    const box = await paper.boundingBox();
    return box ? [Math.round(box.x - start.x), Math.round(box.y - start.y)] : null;
  }).toEqual([80, 40]);
  // The paper lands on screen before the journal write finishes, so the journal is polled too.
  let moved;
  await expect.poll(async () => {
    moved = fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId));
    return [moved.x, moved.y];
  }).toEqual([journal.magnets[0].fields.x + 80, journal.magnets[0].fields.y + 40]);

  // Stretch: the right grip resizes the paper and the journal keeps the size. The journal stores whole
  // pixels while the painted box can be subpixel, so the journal is compared with its own earlier width.
  const before = await paper.boundingBox();
  await drag(page, paper.locator(".glass-note-grip-right"), 64, 0);
  await expect.poll(async () => Math.round((await paper.boundingBox()).width - before.width)).toBe(64);
  await expect.poll(async () => fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).w).toBe(moved.w + 64);

  // Delete goes to the glass trash; undo brings it back.
  await paper.getByRole("button", { name: "Move note to trash", exact: true }).click();
  await expect(notes).toHaveCount(1);
  await expect(caseTray.locator("[data-glass-trash-count]")).toHaveText("1");
  await caseTray.locator("[data-glass-trash]").click();
  const trashPanel = page.locator(".glass-trash");
  await expect(trashPanel).toBeVisible();
  // The trash names the action Restore, has its own close button, and a press elsewhere closes it.
  await expect(trashPanel.locator(`[data-glass-restore="${firstId}"]`)).toHaveText("Restore");
  await page.locator("body").dispatchEvent("pointerdown");
  await expect(trashPanel).toBeHidden();
  await caseTray.locator("[data-glass-trash]").click();
  await trashPanel.locator("[data-glass-trash-close]").click();
  await expect(trashPanel).toBeHidden();
  await caseTray.locator("[data-glass-trash]").click();
  await trashPanel.locator(`[data-glass-restore="${firstId}"]`).click();
  await expect(notes).toHaveCount(2);
  await expect(caseTray.locator("[data-glass-trash-count]")).toHaveText("0");

  // Keyboard: Enter edits, Delete trashes, undo restores.
  const keyboardNote = noteOf(page, secondId);
  await keyboardNote.locator(".glass-note-head").click();
  await expect(keyboardNote).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("Enter");
  await expect(keyboardNote.locator(".glass-note-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await keyboardNote.locator(".glass-note-head").click();
  await page.keyboard.press("Delete");
  await expect(notes).toHaveCount(1);
  await caseTray.locator("[data-glass-trash]").click();
  await page.locator(`.glass-trash [data-glass-restore="${secondId}"]`).click();
  await expect(notes).toHaveCount(2);

  // Screenshots: light and dark, wide and narrow, one note folded to its dot.
  await keyboardNote.getByRole("button", { name: "Fold note", exact: true }).click();
  await expect(keyboardNote).toHaveAttribute("data-folded", "true");
  await paper.locator(".glass-note-head").click();
  await page.keyboard.press("Escape");
  await expect(caseTray.locator("[data-glass-saved]")).toHaveText("Saved", { timeout: 15_000 });
  await page.mouse.move(700, 320);
  await capture(page, "sticky-light-1440");
  await resize(app, page, 720);
  await capture(page, "sticky-light-720");
  await resize(app, page, 1440);
  await page.evaluate(() => localStorage.setItem("omarkie-theme", "omarchy-dark"));
  await page.reload();
  await ready(page);
  await learning(page, true);
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  notes = page.locator(".glass-note");
  caseTray = page.locator(".glass-tray");
  await expect(notes).toHaveCount(2);
  await expect(noteOf(page, firstId)).toHaveAttribute("data-colour", "rose");
  await capture(page, "sticky-dark-1440");
  await resize(app, page, 720);
  await capture(page, "sticky-dark-720");
  await resize(app, page, 1440);

  if (fullEvidence) {
    for (const theme of ["dark", "light"]) {
      if (theme === "light") {
        await page.evaluate(() => localStorage.setItem("omarkie-theme", "light"));
        await page.reload();
        await ready(page);
        await learning(page, true);
        await expect(notes).toHaveCount(2);
      }
      for (const width of [1440, 720]) {
        await resize(app, page, width);
        const pin = noteOf(page, firstId), foldedPin = noteOf(page, secondId);
        const suffix = `${theme}-${width}`;
        await caseTray.getByRole("button", { name: "Sticky note", exact: true }).click();
        await expect(glassOf(page).locator("[data-glass-surface]")).toBeVisible();
        await shot(page, `tool-place-${suffix}`);
        await caseTray.getByRole("button", { name: "Select", exact: true }).click();
        await pin.locator("textarea").focus();
        await shot(page, `edit-palette-folded-${suffix}`);
        await page.keyboard.press("Escape");
        await pin.locator('[data-grip="right"]').hover();
        assert.equal(await pin.locator('[data-grip="right"]').evaluate(element => getComputedStyle(element).cursor), "ew-resize");
        await shot(page, `resize-grip-${suffix}`);
        const idleShadow = await pin.evaluate(element => getComputedStyle(element).boxShadow);
        const grab = await center(page, pin.locator(".glass-note-head"));
        await page.mouse.move(grab.x, grab.y);
        await page.mouse.down();
        await page.mouse.move(grab.x + 8, grab.y + 8);
        await expect(pin).toHaveClass(/is-lifting/);
        await expect.poll(() => pin.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe(idleShadow);
        await shot(page, `peel-${suffix}`);
        await page.mouse.move(grab.x, grab.y);
        await page.mouse.up();
        await expect(pin).not.toHaveClass(/is-lifting/);
        await caseTray.locator("[data-glass-trash]").click();
        await expect(page.getByRole("dialog", { name: "Glass trash" })).toHaveText(/Nothing deleted/);
        await shot(page, `trash-empty-${suffix}`);
        await foldedPin.focus();
        await page.keyboard.press("Delete");
        await expect(page.locator(`[data-glass-restore="${secondId}"]`)).toBeVisible();
        await shot(page, `trash-undo-${suffix}`);
        await page.locator(`[data-glass-restore="${secondId}"]`).click();
        await expect(foldedPin).toHaveAttribute("data-folded", "true");
        await expect(page.getByRole("dialog", { name: "Glass trash" })).toBeHidden();
        await caseTray.locator('[data-glass-tool="sticker"]').click();
        await expect(caseTray.locator('[data-glass-tool="sticker"]')).toHaveAttribute("aria-pressed", "true");
        await shot(page, `sticker-tool-${suffix}`);
        await caseTray.locator('[data-glass-tool="select"]').click();
      }
    }
    await resize(app, page, 1440);
  }

  // Agent parity: the CLI creates, moves, edits, trashes and restores; the open glass follows.
  const holdGlassReply = (action, color = "blue", beforeWrite = false) => app.evaluate(({ ipcMain }, { action, id, color, beforeWrite }) => {
    const channel = "document:glass";
    const original = ipcMain._invokeHandlers.get(channel);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let returned;
    const returning = new Promise(resolve => { returned = resolve; });
    globalThis.stickyWriteHeld = false;
    globalThis.glassRequests = [];
    globalThis.releaseStickyWrite = async () => {
      release();
      if (globalThis.stickyWriteHeld) await returning;
    };
    globalThis.restoreGlassHandler = () => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, original);
      return globalThis.glassRequests;
    };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, request) => {
      globalThis.glassRequests.push({ action: request.action, note: request.note, color: request.fields?.color });
      const held = request.action === action && (action !== "set" || request.magnet === id && request.fields?.color === color);
      const wait = async () => {
        globalThis.stickyWriteHeld = true;
        await gate;
      };
      try {
        if (held && beforeWrite) await wait();
        const result = await original(event, request);
        if (held && !beforeWrite) await wait();
        return result;
      } finally {
        if (held) {
          globalThis.glassRequests.push({ action: "held-completed" });
          returned();
        }
      }
    });
  }, { action, id: firstId, color, beforeWrite });
  await holdGlassReply("set");
  await page.evaluate(() => {
    globalThis.agentStickyAdded = false;
    const stop = window.desktop.onGlassChanged(event => {
      if (event?.action !== "add") return;
      globalThis.agentStickyAdded = true;
      stop();
    });
  });
  let added;
  try {
    await paper.getByRole("button", { name: "blue note", exact: true }).click();
    await expect.poll(() => app.evaluate(() => globalThis.stickyWriteHeld)).toBe(true);
    added = await axi("glass", "add", "--note", doc, "--kind", "sticky", "--near", "Leave a day", "--text", "Agent note", "--color", "blue", "--magnet", "m-agent");
    await page.waitForFunction(() => globalThis.agentStickyAdded);
    await paper.getByRole("button", { name: "rose note", exact: true }).click();
    await expect(paper).toHaveAttribute("data-colour", "rose");
  } finally {
    await app.evaluate(async () => { await globalThis.releaseStickyWrite(); globalThis.restoreGlassHandler(); });
  }
  assert.equal(added.magnet.fields.kind, "sticky");
  const agentNote = noteOf(page, "m-agent");
  await expect(agentNote).toHaveCount(1, { timeout: 15_000 });
  await expect(agentNote).toHaveAttribute("data-colour", "blue");
  await expect(agentNote.locator(".glass-note-text")).toHaveValue("Agent note");
  await expect(paper).toHaveAttribute("data-colour", "rose");
  assert.equal(fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).color, "rose");

  await holdGlassReply("set", "green", true);
  try {
    await paper.getByRole("button", { name: "green note", exact: true }).click();
    await expect.poll(() => app.evaluate(() => globalThis.stickyWriteHeld)).toBe(true);
    await expect(paper).toHaveAttribute("data-colour", "green");
    assert.equal(fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).color, "rose");
    await richOf(page).click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("g");
    await expect(glassOf(page)).toHaveCount(0);
    await page.keyboard.press("g");
    await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    // Draw does not depend on the Layers list: closing and opening the list leaves it on.
    await closeView(page, "layers");
    await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    await openView(page, "layers");
    await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    await page.evaluate(() => window.desktop.glass({ action: "status" }));
    const whileHeld = await app.evaluate(() => globalThis.glassRequests);
    const greenWrite = whileHeld.findIndex(request => request.action === "set" && request.color === "green");
    assert.ok(greenWrite >= 0 && !whileHeld.slice(greenWrite + 1).some(request =>
      request.action === "list" || request.action === "layers"), JSON.stringify(whileHeld));
  } finally {
    await app.evaluate(() => globalThis.releaseStickyWrite());
  }
  await expect(paper).toHaveAttribute("data-colour", "green");
  await expect.poll(() => app.evaluate(() => {
    const requests = globalThis.glassRequests;
    const completed = requests.findIndex(request => request.action === "held-completed");
    return completed >= 0 && requests.slice(completed + 1).some(request => request.action === "layers");
  })).toBe(true);
  const remountRequests = await app.evaluate(() => globalThis.restoreGlassHandler());
  const greenWrite = remountRequests.findIndex(request => request.action === "set" && request.color === "green");
  const completed = remountRequests.findIndex(request => request.action === "held-completed");
  assert.ok(greenWrite >= 0 && completed > greenWrite && ["list", "layers"].every(action =>
    remountRequests.findIndex((request, index) => index > greenWrite && request.action === action) > completed), JSON.stringify(remountRequests));
  assert.equal(fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).color, "green");
  await paper.getByRole("button", { name: "rose note", exact: true }).click();
  await expect.poll(async () => fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).color).toBe("rose");
  await expect(notes).toHaveCount(3);
  await axi("glass", "move", "--note", doc, "--magnet", "m-agent", "--x", "144", "--y", "72", "--w", "264", "--h", "176");
  await expect.poll(async () => {
    const fields = fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", "m-agent"));
    return [fields.x, fields.y, fields.w, fields.h];
  }).toEqual([144, 72, 264, 176]);
  await axi("glass", "edit", "--note", doc, "--magnet", "m-agent", "--text", "Edited by agent", "--color", "green", "--folded");
  await expect(agentNote).toHaveAttribute("data-colour", "green");
  await expect(agentNote).toHaveAttribute("data-folded", "true");
  await axi("glass", "edit", "--note", doc, "--magnet", "m-agent", "--unfold");
  await expect(agentNote).not.toHaveAttribute("data-folded", "true");
  await expect(agentNote.locator(".glass-note-text")).toHaveValue("Edited by agent");
  await axi("glass", "delete", "--note", doc, "--magnet", "m-agent");
  await expect(agentNote).toHaveCount(0);
  await expect(caseTray.locator("[data-glass-trash-count]")).toHaveText("1");
  await axi("glass", "restore", "--note", doc, "--magnet", "m-agent");
  await expect(agentNote).toHaveCount(1);
  const listed = await axi("glass", "list", "--note", doc);
  assert.deepEqual(listed.magnets.map(item => item.id).sort(), [firstId, secondId, "m-agent"].sort());

  // The note follows its paragraph when the page reflows above it.
  const pinned = () => page.evaluate(([id, text]) => {
    const note = document.querySelector(`.glass-note[data-magnet="${id}"]`);
    const block = [...document.querySelectorAll(".rich-document > [data-cid]")].find(node => node.textContent?.trim() === text);
    return note && block ? note.getBoundingClientRect().top - block.getBoundingClientRect().top : null;
  }, [firstId, second]);
  const pinnedBefore = await pinned();
  await learning(page, false);
  await sourceMode(page, true);
  const surface = page.locator(".document-editor:not([hidden]) .cm-content");
  await expect(surface).toBeVisible();
  await surface.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Glass guard text.\n\n");
  await expect.poll(() => page.evaluate(() => document.querySelector(".cm-content")?.textContent?.startsWith("Glass guard text."))).toBe(true);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(file, "utf8")).toMatch(/Glass guard text\./);
  await sourceMode(page, false);
  await learning(page, true);
  await openView(page, "draw");
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  await expect.poll(() => pinned()).not.toBeNull();
  const pinnedAfter = await pinned();
  assert.ok(Math.abs(pinnedAfter - pinnedBefore) <= 2, `the sticky note followed its paragraph (${pinnedBefore} → ${pinnedAfter})`);
  assert.equal(fieldsOf(await axi("glass", "show", "--note", doc, "--magnet", firstId)).anchor.landmarks[0].block, second);

  // Restart: everything is still there, in the same place.
  const placeBefore = await noteOf(page, firstId).boundingBox();
  const countBefore = (await axi("glass", "list", "--note", doc)).magnets.length;
  assert.deepEqual(errors, []);
  await closeElectron(app);
  ({ app, page, errors } = await launchApp());
  await resize(app, page, 1440);
  await ready(page);
  await learning(page, true);
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  await expect(page.locator(".glass-note")).toHaveCount(countBefore);
  const placeAfter = await noteOf(page, firstId).boundingBox();
  assert.ok(placeBefore && placeAfter && Math.abs(placeAfter.y - placeBefore.y) <= 2, `note survives restart at its spot (${placeBefore?.y} → ${placeAfter?.y})`);
  await expect(noteOf(page, firstId)).toHaveAttribute("data-colour", "rose");
  await expect(noteOf(page, firstId).locator(".glass-note-text")).toHaveValue("Peel me");

  // Measure from the real shortcut to the first committed layout.
  await glassMenu(page, false);
  await expect(glassOf(page)).toHaveCount(0);
  const bulk = await page.evaluate(async ([text, heading]) => {
    for (let index = 0; index < 200; index++) {
      const result = await window.desktop.glass({ action: "add", note: "practice.md", magnet: `m-bulk-${index}`,
        fields: { kind: "sticky", text: `bulk ${index}`, color: "yellow", folded: index % 5 === 0,
          anchor: { landmarks: [{ kind: "block", block: text, headings: [heading] }] },
          x: 600 + (index % 6) * 40, y: 8 + Math.floor(index / 6) * 24, w: 232, h: 168 } });
      if ((result?.value ?? result)?.magnet?.id !== `m-bulk-${index}`) return { index, result };
    }
    return { index: 200 };
  }, [first, heading]);
  assert.equal(bulk.index, 200, `bulk magnets written: ${JSON.stringify(bulk).slice(0, 400)}`);
  const many = [];
  for (let run = 0; run < 3; run++) many.push(await toggleBudget());
  const manyBest = Math.min(...many);
  // Absolute budget on a quiet machine; under host contention both numbers inflate, so the check
  // compares the 203-magnet open against the plain one (a real regression still lands past 4x).
  // The budget scales only against this run's plain open on this host; a stable CI host keeps the
  // absolute number, so a real regression there still fails.
  const budget = stableHost() ? 500 : Math.max(500, plainBest * 4);
  assert.ok(manyBest < budget, `203 magnets opened in ${manyBest.toFixed(1)}ms vs ${plainBest.toFixed(1)}ms plain; budget is ${budget.toFixed(0)}ms`);
  await expect(page.locator(".glass-note")).toHaveCount(203, { timeout: 30_000 });
  await expect(page.locator('.glass-note[data-magnet="m-bulk-199"]')).toHaveCount(1);

  // Capture real renderer frames while trusted pointer input moves a sticky.
  const sample = noteOf(page, firstId);
  await expect(sample).toHaveCount(1, { timeout: 20_000 });
  const grip = await center(page, sample.locator(".glass-note-head"));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 5, grip.y + 5);
  await expect(sample).toHaveClass(/is-lifting/);
  // One nudge first: the 203-node style flush belongs to the pickup, not to the drag's steady state.
  await page.mouse.move(grip.x + 9, grip.y + 7);
  await page.waitForTimeout(250);
  await watchWork(page);
  const captureFrames = page.evaluate(async id => {
    const note = document.querySelector(`.glass-note[data-magnet="${id}"]`);
    const frames = [];
    const start = performance.now();
    let position = note.style.transform;
    while (performance.now() - start < 1200) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (note.style.transform === position) continue;
      position = note.style.transform;
      frames.push(performance.now());
    }
    return frames.slice(1).map((time, index) => time - frames[index]);
  }, firstId);
  const gesture = app.evaluate(async ({ BrowserWindow }, grip) => {
    const view = BrowserWindow.getAllWindows()[0].webContents;
    const start = performance.now();
    for (let step = 0; performance.now() - start < 1300; step++) {
      view.sendInputEvent({ type: "mouseMove", x: Math.round(grip.x + 8 + step % 70), y: Math.round(grip.y + 12), modifiers: ["leftButtonDown"] });
      await new Promise(resolve => setTimeout(resolve, 8));
    }
  }, grip);
  const dragSamples = [];
  const sampleDrag = (async () => {
    while (dragSamples.length < 40) { dragSamples.push(Number(await glassOf(page).getAttribute("data-drag-ms"))); await page.waitForTimeout(8); }
  })();
  const [frames] = await Promise.all([captureFrames, gesture, sampleDrag]);
  const stickyWork = await readWork(page);
  await page.mouse.up();
  const sorted = frames.sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length / 2)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  console.log(`budget: plain ${plain.map(value => value.toFixed(1)).join("/")}ms; 203 magnets ${many.map(value => value.toFixed(1)).join("/")}ms; drag ${frames.length} moving frames in 1.2s, p50 ${p50?.toFixed(1)}ms, p95 ${p95?.toFixed(1)}ms`);
  if (fullEvidence) assert.ok(frames.length > 0, "Trusted drag must move the paper across multiple renderer frames.");
  assertWorkBudget({ work: dragSamples.filter(Number.isFinite), longTasks: stickyWork.longTasks, gesture: "Dragging a sticky over 203 magnets", longest: stableHost() ? 250 : 500 });

  // A deleted paragraph leaves its magnets in the orphan tray, not lost.
  await learning(page, false);
  await expect(richOf(page)).toHaveAttribute("contenteditable", "true");
  const paragraph = richOf(page).locator("[data-cid]").filter({ hasText: second }).first();
  await expect(paragraph).toBeVisible();
  await paragraph.click({ position: { x: 4, y: 6 } });
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Delete");
  await expect.poll(async () => blockBox(page, second)).toBeNull();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(file, "utf8")).not.toContain(second);
  await learning(page, true);
  await openView(page, "draw");
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  // Emptying the paragraph leaves the anchors without their words: both notes ask where they belong,
  // with the old quote beside the new paragraph instead of silently moving.
  await expect(page.locator(".glass-check")).toBeVisible({ timeout: 15_000 });
  const peelRow = page.locator(`[data-glass-check="${firstId}"]`);
  await expect(peelRow).toContainText("Peel me");
  await expect(peelRow).toContainText("Old");
  await expect(page.locator('[data-glass-check="m-agent"]')).toContainText("Edited by agent");
  await page.locator(`[data-glass-check="${firstId}"] [data-glass-keep]`).click();
  await expect(page.locator(`[data-glass-check="${firstId}"]`)).toHaveCount(0);
  await page.locator('[data-glass-check="m-agent"] [data-glass-place]').first().click();
  await expect(page.locator('[data-glass-check="m-agent"]')).toHaveCount(0);
  if (fullEvidence) {
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.evaluate(() => localStorage.setItem("omarkie-theme", "omarchy-dark"));
        await page.reload();
        await ready(page);
        await learning(page, true);
        await expect(page.locator(".glass-check")).toBeVisible();
      }
      for (const width of [1440, 720]) {
        await resize(app, page, width);
        await shot(page, `anchor-lost-${theme}-${width}`);
      }
    }
  }

  const other = "other.md";
  await writeFile(path.join(vault, other), "# Other note\n", "utf8");
  await axi("glass", "layers", "hide", "--note", other, "notes");
  const { elements } = await axi("element", "list", "--note", doc, "--kind", "paragraph");
  assert.ok(elements[0]?.id);
  await holdGlassReply("lift-up");
  try {
    await page.evaluate(id => {
      performance.clearMarks("omarkie:glass-lift-settled");
      window.dispatchEvent(new CustomEvent("omarkie:element-action", { detail: { action: "lift", id } }));
    }, elements[0].id);
    await expect.poll(() => app.evaluate(() => globalThis.stickyWriteHeld)).toBe(true);
    await app.evaluate(({ BrowserWindow, dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "open" });
    }, path.join(vault, other));
    await expect(richOf(page).getByRole("heading", { name: "Other note", exact: true })).toBeVisible();
    await learning(page, true);
    await glassMenu(page, true);
    await expect(page.locator("html")).toHaveCSS("--glass-layer-notes-visibility", "hidden");
    await app.evaluate(() => { globalThis.glassRequests.length = 0; });
  } finally {
    await app.evaluate(() => globalThis.releaseStickyWrite());
  }
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-lift-settled").length === 1);
  const disposedRequests = await app.evaluate(() => globalThis.restoreGlassHandler());
  assert.ok(!disposedRequests.some(request => request.note === doc && request.action === "list"), JSON.stringify(disposedRequests));
  const stale = await page.evaluate(({ note, vault }) => window.desktop.glass({
    action: "layer", note, vault, layer: "notes", visible: true,
  }), { note: other, vault: home });
  assert.equal(stale.ok, false);
  assert.match(stale.error, /workspace changed/);
  await expect(page.locator("html")).toHaveCSS("--glass-layer-notes-visibility", "hidden");
  assert.deepEqual(errors, []);
  console.log("PASS: sticky controls, paragraph reflow, restart, CLI parity and a 203-magnet layout");
} finally { await closeElectron(app); }
const remaining = await readFile(file, "utf8");
assert.match(remaining, /Glass guard text\./);
await rm(home, { recursive: true, force: true });
