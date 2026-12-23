import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { closeFold, fold, foldReady, launch as launchWith, learning, openFold, resize, rich, settle, shooter, slider, stop, theme, watchMotion } from "./fold-desktop.mjs";
import { assertFrameCadence, assertWorkBudget, readWork, stableHost, watchWork } from "./frame-cadence.mjs";
import { extractUnits } from "../shared/fold-units.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { escapeHandOff } from "./focus-hand-off.mjs";
import { closeView, openView } from "./shell-views.mjs";

// OM-105: Fold view, level bar, keys, motion and scrub on local stops. Words keep their identity.
const corpus = fileURLToPath(new URL("./fixtures/fold/", import.meta.url));
const baselines = fileURLToPath(new URL("./fixtures/fold-view/", import.meta.url));
const notes = {
  "ward.md": await readFile(path.join(corpus, "01-adhf-ward-guide", "input.md"), "utf8"),
  "chapter.md": await readFile(path.join(corpus, "12-physiology-chapter-10k", "input.md"), "utf8"),
  "short.md": "# Short note\n\nOne line is not worth folding.\n",
};
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-fold-shots-"));
await mkdir(evidence, { recursive: true });
const COMMIT_BUDGET = 250;
const launch = language => launchWith(language, notes);
const capture = shooter(evidence, baselines);
async function quickOpen(page, t, name) {
  await page.keyboard.press("Control+P");
  const quick = page.getByRole("dialog", { name: t("快速打开"), exact: true });
  await quick.getByRole("combobox").fill(name);
  await expect(quick.getByRole("option", { selected: true })).toContainText(name);
  await quick.getByRole("combobox").press("Enter");
  await expect(quick).toHaveCount(0);
}
const commits = page => page.evaluate(() => performance.getEntriesByName("omarkie:fold-commit").map(entry => entry.duration));
async function shots(app, page, t, language) {
  await theme(page, t, "omarchy-light");
  for (const width of [1440, 720]) {
    await resize(app, page, width);
    await page.mouse.move(0, 0);
    await capture(page, `fold-${language}-light-${width}`);
    await theme(page, t, "omarchy-dark");
    await expect(fold(page, t)).toBeVisible();
    await capture(page, `fold-${language}-dark-${width}`);
    await theme(page, t, "omarchy-light");
  }
  await resize(app, page, 1440);
}

let { app, page, errors, t } = await launch("en");
try {
  await expect(rich(page).getByRole("heading").first()).toBeVisible();
  await learning(page, t);
  await openView(page, "study");
  const toggle = page.locator('[data-study-bar]').getByRole("button", { name: `${t("Fold view")}: ${t("Key")}`, exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await openFold(page, t);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const view = fold(page, t), bar = slider(page, t);
  await expect(view).toHaveAttribute("data-stop", "key");
  await expect(bar).toHaveAttribute("aria-valuenow", "3");
  await expect(bar).toHaveAttribute("aria-valuetext", /^Key, \d+% of words$/);
  await expect(page.locator(".fold-bar-note")).toHaveText(t("Local fold · model lines when you choose"));
  await expect(bar).toHaveAttribute("aria-valuemax", "5");
  await page.keyboard.press("6");
  await expect(view).toHaveAttribute("data-stop", "key");
  const percents = await page.locator(".fold-stop[data-stop]:not(.fold-estudio) small").allTextContents();
  assert.equal(percents[0], "100%");
  assert.ok(percents.map(value => parseInt(value, 10)).every((value, index, all) => index === 0 || value <= all[index - 1]), `percent per stop falls: ${percents}`);
  await settle(page);

  // Source ink (D5): calm at rest, author words underline on hover/focus; the fold marker never underlines.
  const restInk = await page.evaluate(() => {
    const shown = element => element.getClientRects().length > 0;
    const author = [...document.querySelectorAll(".fold-document .fold-w:not(.fold-added, .fold-atom)")].find(shown);
    const added = [...document.querySelectorAll(".fold-document .fold-added")].find(shown);
    return { author: author && getComputedStyle(author).textDecorationLine, added: added && getComputedStyle(added).textDecorationLine, marker: added?.textContent };
  });
  assert.equal(restInk.author, "none");
  assert.equal(restInk.added, "none");
  assert.match(restInk.marker ?? "", /…/);
  await page.locator(".fold-document .fold-unit:has(.fold-w:not(.fold-added, .fold-atom))").first().hover();
  const hoverInk = await page.evaluate(() => {
    const unit = document.querySelector(".fold-document .fold-unit:hover");
    const author = unit && [...unit.querySelectorAll(".fold-w:not(.fold-added, .fold-atom)")].find(el => el.getClientRects().length > 0);
    const added = unit && [...unit.querySelectorAll(".fold-added")].find(el => el.getClientRects().length > 0);
    return { author: author && getComputedStyle(author).textDecorationLine, added: added && getComputedStyle(added).textDecorationLine };
  });
  assert.equal(hoverInk.author, "underline");
  if (hoverInk.added) assert.equal(hoverInk.added, "none");
  await page.mouse.move(0, 0);

  // Identity: a word seen at Key is the same node at Full, and the page never re-renders.
  const before = await page.evaluate(() => {
    const word = [...document.querySelectorAll(".fold-document .fold-w:not(.fold-added)")].find(element => element.getClientRects().length > 0);
    window.__foldWord = word;
    return { count: document.querySelectorAll(".fold-w").length, text: word.textContent };
  });
  const motion = watchMotion(page);
  await stop(page, "1", "full", 1);
  const glide = await motion;
  assert.ok(glide.words > 0 && glide.glide === 180, `expected a 180 ms word glide, got ${glide.glide} ms`);
  const after = await page.evaluate(() => ({ count: document.querySelectorAll(".fold-w").length, same: window.__foldWord.isConnected && window.__foldWord.getClientRects().length > 0, text: window.__foldWord.textContent }));
  assert.deepEqual(after, { count: before.count, same: true, text: before.text });
  const anchors = await view.locator(".fold-document").evaluate(article => {
    const nodes = [...article.querySelectorAll("[data-unit], [data-id], .fold-w[id]")];
    return {
      units: nodes.filter(node => node.matches(".fold-unit[data-unit]")).map(node => node.dataset.unit),
      extra: nodes.filter(node => !node.matches(".fold-unit[data-unit]")).map(node => node.outerHTML.slice(0, 120)),
    };
  });
  assert.deepEqual(anchors.units, extractUnits(notes["ward.md"]).map(unit => unit.elementId));
  assert.deepEqual(anchors.extra, [], "the unmarked 1.8 KB fixture has no additional anchored nodes");
  await expect(page.locator(".fold-bar-note")).toHaveCount(0);

  await stop(page, "]", "brief", 2);
  await stop(page, "[", "full", 1);
  await stop(page, "5", "topic", 5);
  await stop(page, "4", "takeaway", 4);
  await stop(page, "3", "key", 3);
  await stop(page, "6", "key", 3);
  await expect(bar).toHaveAttribute("aria-description", "Estudio needs a model");
  await expect(view.getByRole("status").filter({ hasText: t("Estudio needs a model") })).toBeVisible();
  await bar.focus();
  await stop(page, "ArrowRight", "takeaway", 4);
  await stop(page, "Home", "full", 1);
  await stop(page, "End", "topic", 5);
  await stop(page, "ArrowLeft", "takeaway", 4);
  await page.locator(".fold-stop[data-stop='key']").click();
  await expect(view).toHaveAttribute("data-stop", "key");
  await settle(page);
  await expect(page.locator(".fold-sent")).toHaveCount(0);
  await page.locator(".fold-document").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains("fold-unit"))).toBe(true);
  const wardCommits = await commits(page);
  console.log(`fold commit, fixture 1: max ${Math.max(...wardCommits).toFixed(1)} ms over ${wardCommits.length}`);
  assert.ok(Math.max(...wardCommits) <= COMMIT_BUDGET, `a stop change took ${Math.max(...wardCommits).toFixed(1)} ms`);

  await shots(app, page, t, "en");

  // Esc gives the page back at the fold's top line; focus returns to the toggle; the stop is remembered.
  await page.locator(".fold-scroller").evaluate(element => { element.scrollTop = element.scrollHeight / 2; });
  const topLine = await page.evaluate(() => {
    const top = document.querySelector(".fold-scroller").getBoundingClientRect().top;
    return Number([...document.querySelectorAll(".fold-unit:not(.fold-off)")].find(unit => unit.getBoundingClientRect().bottom > top).dataset.line);
  });
  await closeFold(page);
  await expect(view).toBeHidden();
  await expect(rich(page)).toBeVisible();
  await expect(toggle).toBeFocused();
  assert.ok(topLine > 1);
  await expect.poll(() => page.locator(".document-editor:not([hidden]) .rich-scroller").evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  // The toggle takes focus in the commit that leaves the fold: a frame-late hand-off took it from the next key's target.
  await openFold(page, t);
  assert.deepEqual(await escapeHandOff(page.locator(".fold-document"), ".fold-toggle"), { handed: true, kept: true });
  await expect(view).toBeHidden();
  await openFold(page, t);
  await expect(view).toHaveAttribute("data-stop", "key");
  // Opening paints its rails and glides them in; let that land so only the next stop's motion is watched.
  await settle(page);

  // Reduced motion: no word travels; the page only fades.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const calm = watchMotion(page);
  await stop(page, "2", "brief", 2);
  assert.deepEqual(await calm, { words: 0, page: 1, glide: 0 });
  await settle(page);
  await stop(page, "3", "key", 3);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await closeFold(page);
  await expect(view).toBeHidden();

  // Lifecycle: the fold stays while the Layers list comes and goes, closes with Study and with focus mode, and leaving never touches another note.
  await openFold(page, t);
  for (let pass = 0; pass < 2; pass++) {
    await page.getByRole("button", { name: t("显示"), exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true }).click();
    await expect(view).toBeVisible();
  }
  await closeView(page, "study");
  await expect(rich(page)).toHaveAttribute("contenteditable", "false");
  await expect(view).toBeHidden();
  await expect(rich(page)).toBeVisible();
  await rich(page).focus();
  await page.keyboard.press("F8");
  await expect(page.locator(".app-shell.focus-mode")).toHaveCount(1);
  await page.keyboard.press("Control+Shift+H");
  await expect(page.locator(".app-shell.focus-mode")).toHaveCount(0);
  await expect(view).toBeVisible();
  await foldReady(page);
  await page.locator(".fold-scroller").evaluate(element => { element.scrollTop = element.scrollHeight / 2; });
  await page.locator(".fold-document").focus();
  await quickOpen(page, t, "chapter.md");
  await expect(rich(page).getByRole("heading", { name: "Integrative Cardiopulmonary and Renal Physiology", exact: true })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(view).toBeHidden();
  assert.equal(await page.locator(".document-editor:not([hidden]) .rich-scroller").evaluate(element => element.scrollTop), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("fold-toggle")), false);
  await quickOpen(page, t, "ward.md");
  await expect(view).toBeHidden();
  await expect(rich(page)).toBeVisible();

  // Too short: the bar says so and stays at Full.
  await quickOpen(page, t, "short.md");
  await expect(rich(page).getByRole("heading", { name: "Short note", exact: true })).toBeVisible();
  await openFold(page, t);
  await expect(page.getByRole("status").filter({ hasText: t("Too short to fold") })).toBeVisible();
  await expect(bar).toHaveAttribute("aria-disabled", "true");
  await stop(page, "5", "full", 1);
  await closeFold(page);
  await expect(view).toBeHidden();

  // Scrub: a 10k-word chapter folds under the pointer; survivors move part way, dropped words fade.
  await quickOpen(page, t, "chapter.md");
  await expect(rich(page).getByRole("heading", { name: "Integrative Cardiopulmonary and Renal Physiology", exact: true })).toBeVisible();
  await openFold(page, t);
  await settle(page);
  await page.evaluate(() => performance.clearMeasures("omarkie:fold-commit"));
  const centre = async stop => { const box = await page.locator(`.fold-stop[data-stop='${stop}']`).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  const [x0, y] = await centre("key"), [xm] = await centre("takeaway"), [x1] = await centre("topic");
  // Role queries and failed expect polls (an aria snapshot of the page) walk every token: the gate times the page's
  // tasks, so the region resolves before the trace and the release waits with waitForFunction.
  const region = await view.elementHandle();
  await watchWork(page);
  await page.evaluate(() => {
    window.__gaps = []; window.__frames = true;
    let last = performance.now();
    const frame = now => { window.__gaps.push(now - last); last = now; if (window.__frames) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  });
  await page.mouse.move(x0, y);
  await page.mouse.down();
  const scrubCosts = [], cost = async () => scrubCosts.push(Number(await page.locator(".fold-document").getAttribute("data-scrub-ms")));
  for (let step = 1; step <= 20; step++) { await page.mouse.move(x0 + (xm - x0) * step / 40, y); await cost(); }
  const mid = await page.evaluate(() => ({
    moved: document.querySelectorAll(".fold-document .fold-w[style*='translate']").length,
    faded: [...document.querySelectorAll(".fold-document .fold-w")].filter(element => element.style.opacity && Number(element.style.opacity) < 1).length,
  }));
  assert.ok(mid.moved > 0 && mid.faded > 0, `mid-scrub survivors move and dropped words fade: ${JSON.stringify(mid)}`);
  for (let step = 1; step <= 30; step++) { await page.mouse.move((x0 + xm) / 2 + (x1 - (x0 + xm) / 2) * step / 30, y); await cost(); }
  await page.mouse.up();
  await page.waitForFunction(element => element.dataset.stop === "topic", region);
  const gaps = await page.evaluate(() => { window.__frames = false; return window.__gaps.slice(1); });
  const work = await readWork(page);
  assertFrameCadence(gaps, "fold scrub");
  assertWorkBudget({ work: scrubCosts.filter(Number.isFinite), longTasks: work.longTasks, gesture: "fold scrub on 10k words", longest: stableHost() ? 250 : 500 });
  await settle(page);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".fold-document .fold-w[style*='translate'], .fold-document .fold-w[style*='opacity']").length), 0);
  await stop(page, "1", "full", 1);
  await stop(page, "3", "key", 3);
  const chapterCommits = await commits(page);
  console.log(`fold commit, fixture 12: max ${Math.max(...chapterCommits).toFixed(1)} ms over ${chapterCommits.length}`);
  assert.ok(Math.max(...chapterCommits) <= COMMIT_BUDGET, `a stop change took ${Math.max(...chapterCommits).toFixed(1)} ms`);
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Spanish: labels and the same page at both widths and themes.
({ app, page, errors, t } = await launch("es"));
try {
  await learning(page, t);
  await openFold(page, t);
  await expect(slider(page, t)).toHaveAttribute("aria-valuetext", /^Clave, \d+ % de las palabras$/);
  await stop(page, "3", "key", 3);
  await expect(page.locator(".fold-bar-note")).toHaveCount(0);
  await shots(app, page, t, "es");
  await stop(page, "6", "key", 3);
  await expect(fold(page, t).getByRole("status").filter({ hasText: t("Estudio needs a model") })).toBeVisible();
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log("PASS: fold view opens at Key, keys and slider move stops, words keep identity, motion and reduced motion, too-short state, scrub, commit under 250 ms, EN/ES baselines.");
