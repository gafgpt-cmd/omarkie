import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { closeElectron, isolatedEnvironment } from "./desktop-window.mjs";
import { fold, launch, learning, openFold, resize, settle, shooter, stop, theme } from "./fold-desktop.mjs";
import { readWork, stableHost, watchWork } from "./frame-cadence.mjs";

// OM-126 Cómo creció: scrub the fold through the weeks its marks, cards and ⚡ weak spots were born.
// Synthetic history: journal lines and study records with past clocks, written beside the app's own store.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion"), PITFALLS_HEAD = lineOf("## Pitfalls");
const TREATMENT = lineOf("Intravenous furosemide"), PITFALLS = lineOf("Do not give fluids");
const DAY = 86_400_000, T0 = Math.floor((Date.now() - 30 * DAY) / 60_000) * 60_000, at = days => T0 + days * DAY;
const FRONT = "First loop diuretic dose in ADHF?";
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-fold-growth-shots-"));
await mkdir(evidence, { recursive: true });
const capture = shooter(evidence, evidence);

const unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
const headings = line => {
  const trail = [];
  for (const text of lines.slice(0, line - 1)) {
    const match = /^(#+)\s+(.*)$/.exec(text);
    if (match) { trail.length = match[1].length - 1; trail.push(match[2]); }
  }
  return trail.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
const hlc = (t, counter) => `${t.toString(16)}-${counter}`;
const magnet = (id, t, fields) => Object.entries(fields).map(([field, value], counter) =>
  JSON.stringify({ op: "set", magnetId: id, field, value, hlc: hlc(t, counter), device: "device-seed" }));
const tomb = (id, t) => JSON.stringify({ op: "delete", magnetId: id, hlc: hlc(t, 0), device: "device-seed" });
const iso = t => new Date(t).toISOString();

// Weeks of reading: two magnets, then ink, a second clip and a sticky that is later deleted, two cards, one lapse.
async function seed(app, page, t) {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const reply = await page.evaluate(anchor => window.desktop.glass({ note: "ward.md", action: "add", magnet: "sticky-now",
    fields: { kind: "sticky", text: "Today", color: "yellow", x: 8, y: 12, w: 160, h: 100, anchor } }), anchor(DEFINITION));
  assert.ok(reply?.ok, reply?.error);
  const { journal, location, id } = reply.value, vault = path.join(await app.evaluate(() => process.env.OMARKIE_DATA_DIR), "vault");
  const store = location === ".omarkie" ? path.join(vault, ".omarkie") : location;
  await appendFile(path.join(store, journal), [
    ...magnet("sticky-1", at(0), { kind: "sticky", text: "Weigh before the ward round", color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(ASSESSMENT) }),
    ...magnet("clip-1", at(0), { kind: "clip", title: "Loop diuretic doses", text: "", anchor: anchor(PITFALLS) }),
    ...magnet("ink-1", at(3), { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] }),
    ...magnet("clip-2", at(7), { kind: "clip", title: "Diuretic titration card", text: "", anchor: anchor(PITFALLS) }),
    ...magnet("sticky-2", at(7), { kind: "sticky", text: "Ask about home scales", color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(TREATMENT) }),
    tomb("sticky-2", at(10)),
  ].join("\n") + "\n");
  const card = (magnetId, t, front) => JSON.stringify({ op: "card", id: `s-${id}-${magnetId}`, noteId: id, note: "ward.md", magnet: magnetId, front, back: "", created: iso(t) });
  const review = (magnetId, rating, t) => JSON.stringify({ op: "review", id: `s-${id}-${magnetId}`, rating, at: iso(t) });
  await appendFile(path.join(store, "study.jsonl"), [
    card("clip-1", at(8), FRONT), review("clip-1", "good", at(9)), review("clip-1", "good", at(10)), review("clip-1", "good", at(14)), review("clip-1", "again", at(23)),
    card("sticky-1", at(12), "Why weigh daily?"), review("sticky-1", "good", at(13)),
  ].join("\n") + "\n");
}

const strip = (page, t) => page.getByRole("group", { name: t("How it grew"), exact: true });
const range = (page, t) => page.getByRole("slider", { name: t("Fold history"), exact: true });
const counts = (t, marks, cards, weak) => [t("Marks · {{n}}", { n: marks }), t("Cards · {{n}}", { n: cards }), t("Weak spots · {{n}}", { n: weak })].join(", ");
async function moment(page, t, index, [marks, cards, weak]) {
  await expect(range(page, t)).toHaveValue(String(index));
  await expect(range(page, t)).toHaveAttribute("aria-valuetext", new RegExp(`${counts(t, marks, cards, weak).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
}
const riders = (page, line, selector) => unit(page, line).locator(selector);

async function shots(app, page, t, language) {
  for (const width of [1440, 720]) {
    await resize(app, page, width);
    for (const scheme of width === 1440 ? ["light", "dark"] : ["light"]) {
      await page.locator(".fold-document").focus();
      await theme(page, t, `omarchy-${scheme}`);
      await expect(fold(page, t)).toBeVisible();
      await range(page, t).focus();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await page.evaluate(line => { const root = document.querySelector(`.fold-unit[data-line="${line}"]`), scroller = document.querySelector(".fold-scroller");
        scroller.scrollTop += root.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24; }, ASSESSMENT);
      await capture(page, `growth-${language}-${scheme}-${width}`, { reset: false, baseline: false });
      const bar = await page.locator(".fold-bar").boundingBox(), view = await page.locator(".fold-view").boundingBox();
      assert.ok(bar.x >= view.x && bar.x + bar.width <= view.x + view.width + 0.5, `${language} ${width}: the growth bar fits the page`);
    }
  }
  await resize(app, page, 1440);
}

async function run(language) {
  const { app, page, errors, t } = await launch(language, { "ward.md": ward });
  const external = [];
  page.on("request", request => { if (/^https?:/.test(request.url()) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(request.url())) external.push(request.url()); });
  try {
    await learning(page, t);
    await seed(app, page, t);
    const home = await app.evaluate(() => process.env.OMARKIE_DATA_DIR), file = path.join(home, "vault", "ward.md");
    // Agents read the same history: lives per magnet, cards with birth and first lapse.
    if (language === "en") {
      const env = { ...await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language }), ELECTRON_RUN_AS_NODE: "1" };
      delete env.OMARKIE_DEV_URL;
      const { stdout } = await promisify(execFile)(electron, [fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url)), "glass", "growth", "--note", "ward.md"],
        { cwd: path.join(home, "vault"), env, timeout: 30_000 });
      const growth = decode(stdout), lives = Object.fromEntries(growth.magnets.map(magnet => [magnet.id, magnet.lives]));
      assert.deepEqual(lives["sticky-2"], [[at(7), at(10)]]);
      assert.deepEqual(lives["clip-1"], [[at(0), null]]);
      const cards = Object.fromEntries(growth.cards.map(card => [card.magnet, card]));
      assert.deepEqual([cards["clip-1"].born, cards["clip-1"].weak, cards["sticky-1"].weak], [at(8), at(23), null]);
    }
    await openFold(page, t);
    await stop(page, "4", "takeaway");
    // Today's highlight: the newest moment.
    await unit(page, ASSESSMENT).focus();
    await page.keyboard.press("h");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: t("Highlight added") })).toBeVisible();
    await stop(page, "1", "full");
    const toggle = page.locator(".fold-extras .fold-growth-toggle");
    await expect(toggle.locator("span")).toHaveText(t("Growth"));

    // No renderer task spends over 250 ms of CPU (CI ceiling; target 50 ms) while it opens, steps or plays; a shared dev host relaxes it like the other budgets.
    // Stop changes are the fold's own work, measured in fold-view-desktop.
    const cpu = [];
    await watchWork(page);
    await page.locator(".fold-document").focus();
    await page.keyboard.press("t");
    await expect(strip(page, t)).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    assert.equal(await page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible), true, "T leaves the Glass overlay (bare G) alone");
    await expect(range(page, t)).toBeFocused();
    await expect(range(page, t)).toHaveAttribute("max", "8");
    await moment(page, t, 8, [6, 2, 1]);

    // Week one: a sticky and one clip; no ink, no cards. Stop ticks count the marks standing then.
    await page.keyboard.press("Home");
    await moment(page, t, 0, [2, 0, 0]);
    await expect(riders(page, ASSESSMENT, ".fold-words")).toHaveCount(1);
    await expect(unit(page, PITFALLS_HEAD).getByRole("button", { name: t("Magnets in this section · {{n}}", { n: 1 }), exact: true })).toBeVisible();
    await expect(page.locator(".fold-ink, .fold-glyph, .fold-rail-cards")).toHaveCount(0);
    await expect(page.locator(".fold-document .fold-w[data-mark]")).toHaveCount(0);
    // The card ⚡ makes this reader's weak spots, so Estudio opens too and its tick counts the same moment.
    await expect.poll(async () => (await page.locator(".fold-ticks").allTextContents()).map(tick => tick.split("/")[1])).toEqual(["2", "2", "2", "2", "2", "2"]);
    await page.keyboard.press("ArrowDown");
    await expect(range(page, t)).toBeFocused();
    await moment(page, t, 0, [2, 0, 0]);

    await page.keyboard.press("ArrowRight");
    await moment(page, t, 1, [3, 0, 0]);
    await expect(riders(page, DEFINITION, ".fold-ink")).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await moment(page, t, 2, [5, 0, 0]);
    await expect(riders(page, TREATMENT, ".fold-words")).toHaveCount(1);
    await expect(unit(page, PITFALLS_HEAD).getByRole("button", { name: t("Magnets in this section · {{n}}", { n: 2 }), exact: true })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await moment(page, t, 3, [5, 1, 0]);
    await expect(riders(page, PITFALLS, ".fold-rail-cards")).toHaveAttribute("aria-label", t("Cards · {{n}}", { n: 1 }));
    await page.keyboard.press("ArrowRight");
    await moment(page, t, 4, [4, 1, 0]);
    await expect(riders(page, TREATMENT, ".fold-words")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await moment(page, t, 5, [4, 2, 0]);
    await expect(riders(page, ASSESSMENT, ".fold-rail-cards")).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await moment(page, t, 6, [4, 2, 1]);
    const weak = riders(page, PITFALLS, ".fold-rail-cards[data-weak]");
    await expect(weak.locator(".fold-rail-cards-weak")).toHaveText("1");
    await expect(weak.locator(".fold-rail-cards-weak svg path")).toHaveCount(1);
    await page.keyboard.press("End");
    await moment(page, t, 8, [6, 2, 1]);
    await expect(riders(page, ASSESSMENT, ".fold-w[data-mark]").first()).toBeVisible();

    // Out of fold follows the moment: at Topic the week-one marks ride the absorbing line.
    await page.keyboard.press("Home");
    cpu.push(...(await readWork(page)).longTasks.map(task => task.cpu));
    await stop(page, "5", "topic");
    await expect(page.locator(".fold-out")).not.toHaveCount(0);
    await expect.poll(async () => (await page.locator(".fold-ticks").allTextContents()).map(tick => tick.split("/")[1])).toEqual(["2", "2", "2", "2", "2", "2"]);
    await stop(page, "1", "full");
    await settle(page);
    await watchWork(page);

    // Play steps to now and stops there.
    await range(page, t).focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+Tab");
    const play = strip(page, t).getByRole("button", { name: t("Play"), exact: true });
    await expect(play).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(strip(page, t).getByRole("button", { name: t("Pause"), exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(range(page, t)).toHaveValue("8", { timeout: 10_000 });
    await expect(play).toHaveAttribute("aria-pressed", "false");
    cpu.push(...(await readWork(page)).longTasks.map(task => task.cpu));
    const longest = Math.max(...cpu), budget = stableHost() ? 250 : 500;
    console.log(`fold growth ${language}: longest task ${longest.toFixed(1)} ms CPU over ${cpu.length} tasks (budget ${budget} ms)`);
    assert.ok(longest <= budget, `a growth task took ${longest.toFixed(1)} ms CPU`);

    // Read-only: no highlight from the keyboard; the weak card lists its front.
    await range(page, t).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await moment(page, t, 6, [4, 2, 1]);
    await unit(page, ASSESSMENT).focus();
    await page.keyboard.press("h");
    await expect(page.locator(".fold-pick")).toHaveCount(0);
    await weak.click();
    const pop = page.getByRole("dialog", { name: `${t("Cards · {{n}}", { n: 1 })}, ${t("Weak spots · {{n}}", { n: 1 })}`, exact: true });
    await expect(pop).toContainText(t("Weak spot"));
    await expect(pop).toContainText(FRONT);
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);

    await shots(app, page, t, language);

    // Esc: back to now, the live fold; no cards ride it, the deleted sticky is gone.
    await range(page, t).focus();
    await page.keyboard.press("Escape");
    await expect(strip(page, t)).toHaveCount(0);
    await expect(page.locator(".fold-view")).not.toHaveAttribute("data-growth", "");
    await expect(page.locator(".fold-document")).toBeFocused();
    await expect(page.locator(".fold-rail-cards")).toHaveCount(0);
    await expect(riders(page, TREATMENT, ".fold-words")).toHaveCount(0);
    await expect(fold(page, t)).toBeVisible();

    // Corte and Cómo creció take turns.
    await stop(page, "3", "key");
    await page.keyboard.press("t");
    await expect(range(page, t)).toBeFocused();
    await page.keyboard.press("c");
    await expect(strip(page, t)).toHaveCount(0);
    await expect(page.locator(".fold-view")).toHaveAttribute("data-cut", "true");
    await expect(page.locator("[data-compare-handle]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".fold-view")).not.toHaveAttribute("data-cut", "true");

    // Back to now from the strip button, and nothing written anywhere a reader keeps notes.
    await page.locator(".fold-document").focus();
    await page.keyboard.press("t");
    await strip(page, t).getByRole("button", { name: t("Back to now"), exact: true }).click();
    await expect(strip(page, t)).toHaveCount(0);
    assert.equal(await readFile(file, "utf8"), ward);
    assert.deepEqual(external, [], "offline: no request leaves the machine");
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

await run("en");
await run("es");
console.log(`fold growth desktop: ok · evidence in ${evidence}`);
