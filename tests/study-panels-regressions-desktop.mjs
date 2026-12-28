import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { learning } from "./fold-desktop.mjs";
import { closeView, openView } from "./shell-views.mjs";

// Study panels (SRS sheet, leech rescue, exam, flashcards, canvas board): keys, focus, fit, copy. Synthetic notes only.
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
const name = "study.md";
const content = "# Gases\n\nNoble gas one: ==helium==. Noble gas two: ==neon==.\n\nKerma is the kinetic energy released per unit mass.\n";
const fronts = { plain: "What does kerma measure?", leech: "How do the upper and lower gates move when the keeper opens the lock at the start of the watch, and which way does each one turn after a storm has left branches against them?" };
const leechBack = "Upper gate turns clockwise; lower gate turns counterclockwise. After a storm the keeper clears the branches before either gate turns.";

async function boot(language) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-study-panels-")), vault = path.join(home, "vault"), file = path.join(vault, name);
  await mkdir(vault);
  await writeFile(file, content, "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault,
    documents: [{ id: "fixture", path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  let now = Date.parse("2026-01-01T09:00:00Z");
  const service = await new GlassService({ root: vault, appData: home, device: "fixture", now: () => now }).open({ passive: false });
  const ids = {};
  try {
    ids.plain = (await service.request({ action: "srs-card", note: name, magnet: "kerma", front: fronts.plain, back: "Energy per unit mass" })).card.id;
    ids.leech = (await service.request({ action: "srs-card", note: name, magnet: "gates", front: fronts.leech, back: leechBack })).card.id;
    // Three lapses make the second card a leech that offers a rescue.
    for (let lapse = 0; lapse < 3; lapse++) for (const grade of ["easy", "again"]) {
      const result = await service.request({ action: "srs-review", id: ids.leech, grade });
      now = Date.parse(result.card.due);
    }
  } finally { await service.close(); }
  // The hold hook lets the cockpit check make the index query fail.
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language, OMARKIE_TEST_GLASS_HOLD: "1" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  return { app, page, errors, home, vault, file, ids, journal: path.join(vault, ".omarkie", "study.jsonl") };
}

const focusIn = (page, selector) => page.evaluate(selector => !!document.activeElement?.closest(selector), selector);
const focused = (page, selector) => page.evaluate(selector => !!document.activeElement?.matches(selector), selector);
const shot = async (page, label) => { if (shots) await page.screenshot({ path: path.join(shots, `${label}.png`) }); };
let app, page, errors, home, vault, file, ids, journal, t, open, panel, front;
const check = (ok, message) => assert.ok(ok, message);
const soft = async (run, message) => { try { await run(); } catch (error) { error.message = message + "\n" + error.message; throw error; } };

beforeEach(async context => {
  const language = context.name.startsWith("ES ") ? "es" : "en"; t = createTranslator(language);
  ({ app, page, errors, home, vault, file, ids, journal } = await boot(language));
  await learning(page, t);
  await openView(page, "study");
  open = page.locator("[data-srs-open]").first(); panel = page.locator("[data-srs-panel]"); front = panel.locator("[data-srs-front]");
  await expect(open).toHaveAttribute("data-srs-count", "2");
});
afterEach(async () => {
  try { assert.equal(await readFile(file, "utf8"), content); assert.deepEqual(errors, []); }
  finally { if (app) await closeElectron(app); if (home) await rm(home, { recursive: true, force: true }); app = undefined; home = undefined; }
});
async function openLeech() {
  await open.click(); await expect(front).toBeVisible();
  for (let step = 0; step < 2 && await front.innerText() !== fronts.leech; step++) await panel.locator("[data-srs-next]").click();
  await expect(front).toHaveText(fronts.leech);
}

test("GS24 cockpit errors use the error colour", async () => {
    // GS-24: a cockpit error shows in the error colour, not in the cockpit's ink colour.
    const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
    await app.evaluate(() => { globalThis.omarkieTestGlassHold = request => request?.action === "study-sections" ? Promise.reject(new Error("Test: index query unavailable")) : undefined; });
    await page.getByRole("button", { name: t("Study cockpit"), exact: true }).click();
    const alert = cockpit.getByRole("alert");
    await expect(alert).toContainText(t("Could not load the study cockpit."));
    const colours = await alert.evaluate(element => [getComputedStyle(element).color, getComputedStyle(element.closest("aside")).color]);
    check(colours[0] !== colours[1], `GS-24: the cockpit error renders in the ink colour ${colours[0]}`);
    await app.evaluate(() => { delete globalThis.omarkieTestGlassHold; });
    await page.keyboard.press("Escape");
    await expect(cockpit).toHaveCount(0);
});

test("GS12 GS11 SRS sheet takes and restores focus", async () => {
    // GS-12 / GS-11: the sheet takes focus on open and gives it back to its opener on Escape.
    await open.click();
    await expect(panel.locator("[data-srs-front]")).toBeVisible();
    check(await focusIn(page, "[data-srs-panel]"), "GS-12: focus moves into the SRS sheet on open");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    check(await focused(page, "[data-srs-open]"), "GS-11: Escape returns focus to the Review button");
});

test("GS03 Enter grades the focused card and leaves unrelated buttons alone", async () => {
    // GS-03: Enter on the focused "1 Again" stores again; Enter on a button outside the sheet acts on that button.
    await open.click();

    await expect(front).toBeVisible();
    for (let step = 0; step < 2 && (await front.innerText()) !== fronts.plain; step++) await panel.locator("[data-srs-next]").click();
    await expect(front).toHaveText(fronts.plain);
    // A click on a grade before the answer shows reveals it.
    await panel.locator('[data-srs-grade="again"]').click();
    await expect(panel.locator("[data-srs-back]")).toBeVisible();
    const reviewsBefore = parseStudyText(await readFile(journal, "utf8")).reviews.length;
    await panel.locator('[data-srs-grade="again"]').focus();
    await page.keyboard.press("Enter");
    await expect.poll(async () => parseStudyText(await readFile(journal, "utf8")).reviews.length).toBe(reviewsBefore + 1);
    const stored = parseStudyText(await readFile(journal, "utf8")).reviews.at(-1);
    assert.equal(stored.id, ids.plain);
    check(stored.rating === "again", `GS-03: Enter on 1 Again stored ${stored.rating}`);
    await expect(front).toHaveText(fronts.leech);
    const display = page.getByRole("button", { name: t("显示"), exact: true });
    await display.focus();
    await page.keyboard.press("Enter");
    await soft(() => expect(page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true })).toBeVisible({ timeout: 3000 }), "GS-03: Enter on the Display button did not open its menu");
    check(await panel.locator("[data-srs-back]").count() === 0, "GS-03: Enter on another button revealed the card");
    await page.keyboard.press("Escape");
    for (let tries = 0; tries < 3 && await panel.count(); tries++) await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
});

test("GS11 leech rescue Escape restores Rescue card focus", async () => {
    // GS-11: closing the leech rescue gives focus back to the Rescue card button.
    await openLeech();
    await panel.locator("[data-srs-rescue]").click();
    const rescue = page.locator("[data-leech-rescue]");
    await expect(rescue).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(rescue).toHaveCount(0);
    await soft(() => expect.poll(() => focused(page, "[data-srs-rescue]"), { timeout: 3000 }).toBe(true), "GS-11: closing the leech rescue did not return focus to Rescue card");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
});

test("GT03 SRS interval hints use the theme interface font at readable size", async () => {
  await openLeech();
  await panel.locator('[data-srs-grade="again"]').click();
  const interval = panel.locator(".srs-grades button small").first();
  await expect(interval).toBeVisible();
  await expect(interval).toHaveCSS("font-family", await page.locator("html").evaluate(root => getComputedStyle(root).fontFamily));
  assert.ok(await interval.evaluate(label => parseFloat(getComputedStyle(label).fontSize)) >= 11, "SRS interval hint is smaller than 11 px");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("GT11 cockpit review is a primary action sized to its label", async () => {
  const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
  await page.getByRole("button", { name: t("Study cockpit"), exact: true }).click();
  const review = cockpit.getByRole("button", { name: t("Review due cards"), exact: true });
  await expect(review).toBeVisible();
  assert.deepEqual(await review.evaluate(button => {
    const colour = getComputedStyle(button).backgroundColor;
    return [colour === getComputedStyle(button).borderTopColor, button.offsetWidth < button.parentElement.clientWidth];
  }), [true, true]);
  await review.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  if (await cockpit.count()) await page.keyboard.press("Escape");
  await expect(cockpit).toHaveCount(0);
});

test("GS07 SRS sheet fits at 200 percent zoom", async () => {
    // GS-07: at 200% zoom (720x450 CSS) the whole sheet stays on screen, its head reachable. The rail hides at 720 px, so zoom with the sheet open.
    await openLeech();
    // A click on a grade before the answer shows reveals it: the tallest state of the sheet.
    await panel.locator('[data-srs-grade="again"]').click();
    await expect(panel.locator("[data-srs-back]")).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([720, 450]);
    const fit = await page.evaluate(() => {
      const box = element => element.getBoundingClientRect();
      const sheet = box(document.querySelector("[data-srs-panel]")), close = box(document.querySelector("[data-srs-close]")), budget = box(document.querySelector("[data-srs-budget]"));
      return { top: sheet.top, bottom: sheet.bottom, left: sheet.left, right: sheet.right, closeTop: close.top, budgetTop: budget.top, budgetBottom: budget.bottom, width: innerWidth, height: innerHeight };
    });
    // Playwright's screenshot crops a zoomed page; the window's own capture shows what the reader sees.
    if (shots) await writeFile(path.join(shots, "gs07-srs-200.png"), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64")), "base64"));
    if (shots) console.log("GS-07 sheet at 200%:", JSON.stringify(fit));
    check(fit.top >= 0 && fit.bottom <= fit.height && fit.left >= 0 && fit.right <= fit.width, `GS-07: sheet leaves the 720x450 viewport ${JSON.stringify(fit)}`);
    check(fit.closeTop >= Math.max(0, fit.top) && fit.budgetTop >= Math.max(0, fit.top) && fit.budgetBottom <= Math.min(fit.bottom, fit.height), `GS-07: close or minutes off screen ${JSON.stringify(fit)}`);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
});

test("GS11 flashcards restore focus to Study cards", async () => {
    // GS-11: flashcards hand focus back to Study cards on Escape. GS-27: no raw == marks on the card.
    const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
    const studyCards = page.locator("[data-open-cards]");
    await openView(page, "study");
    await expect(studyCards).toBeVisible();
    await studyCards.click();
    await expect(cards.getByText(/Cards in this note:/)).toBeVisible();
    assert.equal(await focusIn(page, ".layers-cards"), true, "flashcards panel takes focus");
    await page.keyboard.press("Escape");
    await expect(cards).toHaveCount(0);
    await expect(studyCards).toBeFocused();

});

test("GS27 flashcards render highlights as words and preserve source marks", async () => {
    // GS-11: flashcards hand focus back to Study cards on Escape. GS-27: no raw == marks on the card.
    const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
    const studyCards = page.locator("[data-open-cards]");
    await openView(page, "study");
    await expect(studyCards).toBeVisible();
    await studyCards.click();
    await cards.getByRole("button", { name: "Make cards from highlights and notes", exact: true }).click();
    await expect(cards.getByRole("textbox", { name: "Answer", exact: true })).toHaveCount(2);
    await cards.getByRole("button", { name: "Save selected cards", exact: true }).click();
    await expect(cards).toContainText("Cards in this note: 2 / 10");
    // Desktop Test me reviews Glass FSRS cards; the saved highlight cards are read back from the Study cards list.
    const fronts = cards.locator(".flashcard-list summary");
    await expect(fronts).toHaveCount(2);
    await shot(page, "gs27-flashcard");
    for (const shown of await fronts.allInnerTexts()) {
      check(!shown.includes("=="), `GS-27: card front shows raw highlight marks: ${shown}`);
      assert.match(shown, /helium|neon/);
    }
    await cards.getByRole("button", { name: "Test me", exact: true }).click();
    const study = page.getByRole("complementary", { name: "Test me", exact: true });
    const recall = study.locator(".recall-card > p");
    await expect(recall).toBeVisible();
    check(!(await recall.innerText()).includes("=="), "GS-27: Test me card front shows raw highlight marks");
    const entries = (await readFile(path.join(vault, ".omarkie", "store.jsonl"), "utf8")).trim().split("\n").map(row => JSON.parse(row).entry);
    assert.ok(entries.filter(entry => entry.type === "card").every(entry => entry.front.includes("==")), "stored card text keeps its highlight marks");
    await study.getByRole("button", { name: "Back to cards", exact: true }).click();
    await cards.getByRole("button", { name: "Close Study cards", exact: true }).click();
    await expect(cards).toHaveCount(0);
});

test("GS12 GS11 exam takes and restores focus", async () => {
    // GS-12 / GS-11: the exam panel takes focus and gives it back to the exam toggle.
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await rich.click({ position: { x: 4, y: 4 } });
    await openGlassFromSaved(page);
    await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
    const toggle = page.locator("[data-exam-toggle]"), exam = page.locator("[data-exam-panel]");
    await toggle.click();
    await expect(exam).toBeVisible();
    check(await focusIn(page, "[data-exam-panel]"), "GS-12: focus did not move into the exam panel");
    await page.keyboard.press("Escape");
    await expect(exam).toHaveCount(0);
    check(await focused(page, "[data-exam-toggle]"), "GS-11: Escape from the exam did not return focus to its toggle");
    await page.keyboard.press("g");
    await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(0);
});

test("GS21 GS11 board picker traps Tab and restores focus", async () => {
    // GS-21: the picker keeps Tab inside and gives focus back on Escape.
    const board = page.locator("[data-all-boards]");
    const picker = page.getByRole("dialog", { name: "All boards", exact: true });
    await openView(page, "board");
    await board.click();
    await expect(picker).toBeVisible();
    await picker.locator(".canvas-new").click();
    await expect(picker.getByRole("textbox", { name: "New board name", exact: true })).toBeVisible();
    const inside = [];
    for (let step = 0; step < 8; step++) { await page.keyboard.press("Tab"); inside.push(await focusIn(page, ".canvas-picker")); }
    check(inside.every(Boolean), `GS-21: Tab left the board picker at stop ${inside.indexOf(false) + 1}`);
    await page.keyboard.press("Escape");
    await soft(() => expect(picker).toHaveCount(0, { timeout: 3000 }), "GS-21: Escape after Tab did not close the picker");
    if (await picker.count()) await picker.getByRole("button", { name: "Close", exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(board).toBeFocused();
    await closeView(page, "board");
});

test("S1 GS21 board traps Tab and closes to its opener", async () => {
    const board = page.locator("[data-all-boards]");
    const picker = page.getByRole("dialog", { name: "All boards", exact: true });
    // GS-21 / S1: a board just opened has focus, keeps Tab inside, and Escape (nothing selected) closes it to the opener.
    await openView(page, "board");
    await board.click();
    await picker.locator(".canvas-new").click();
    const boardName = picker.getByRole("textbox", { name: "New board name", exact: true });
    await expect(boardName).toBeVisible();
    await boardName.fill("Alpha");
    await page.keyboard.press("Enter");
    const alpha = page.getByRole("dialog", { name: "Alpha.canvas", exact: true });
    await expect(alpha).toBeVisible();
    await expect(alpha.locator(".board-status")).toBeVisible();
    check(await focusIn(page, ".canvas-backdrop"), "S1/GS-21: focus is not inside the board just opened");
    await page.keyboard.press("Escape");
    await soft(() => expect(alpha).toHaveCount(0, { timeout: 3000 }), "S1: Escape on the board just opened (nothing selected) did not close it");
    if (await alpha.count()) await alpha.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(alpha).toHaveCount(0);
    await expect(board).toBeFocused();
    // All boards opens it again: Tab stays inside it.
    await board.click();
    await picker.getByRole("button", { name: /^Alpha/ }).click();
    await expect(alpha).toBeVisible();
    const kept = [];
    for (let step = 0; step < 20; step++) { await page.keyboard.press("Tab"); kept.push(await focusIn(page, ".canvas-backdrop")); }
    check(kept.every(Boolean), `S1/GS-21: Tab left the board at stop ${kept.indexOf(false) + 1}`);
    await alpha.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(alpha).toHaveCount(0);
    await closeView(page, "board");
});

test("GS20 first board card fits at natural size", async () => {
    const picker = page.getByRole("dialog", { name: "All boards", exact: true });
    // GS-20: the first Text card on an empty board fits at 100%, not 400%.
    await page.getByRole("button", { name: t("显示"), exact: true }).click();
    const boardMenuItem = page.getByRole("menuitem", { name: "Canvas…", exact: true });
    await expect(boardMenuItem).toBeVisible();
    await boardMenuItem.click();
    await picker.locator(".canvas-new").click();
    const betaName = picker.getByRole("textbox", { name: "New board name", exact: true });
    await expect(betaName).toBeVisible();
    await betaName.fill("Beta");
    await page.keyboard.press("Enter");
    const beta = page.getByRole("dialog", { name: "Beta.canvas", exact: true });
    await expect(beta).toBeVisible();
    await beta.getByRole("button", { name: "Text card", exact: true }).click();
    const node = beta.locator(".react-flow__node").first();
    await expect(node).toBeVisible();
    // Wait for the fit: the new card sits centred in the canvas.
    await expect.poll(() => page.evaluate(() => {
      const card = document.querySelector(".canvas-backdrop .react-flow__node").getBoundingClientRect(), pane = document.querySelector(".canvas-backdrop .react-flow").getBoundingClientRect();
      return Math.abs(card.left + card.width / 2 - (pane.left + pane.width / 2)) < 24 && Math.abs(card.top + card.height / 2 - (pane.top + pane.height / 2)) < 24;
    })).toBe(true);
    await shot(page, "gs20-board-card");
    const scale = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".canvas-backdrop .react-flow__viewport")).transform).a);
    check(scale <= 1.001, `GS-20: first card renders at scale ${scale}`);
    await beta.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(beta).toHaveCount(0);
});

test("ES GS25 rail count uses the correct Spanish verb", async () => {
    const text = await open.getAttribute("title");
    check(/\b2 vencen\b/.test(text), `GS-25: Review reads "${text}"`);
    await expect(open.locator(".study-due-count")).toHaveText("2");
});
