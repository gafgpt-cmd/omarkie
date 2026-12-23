import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { openView } from "./shell-views.mjs";

const shots = process.env.OMARKIE_INCREMENTAL_SHOTS;
const excerpt = "A compass points north.", front = "A compass points […].";
const name = "bearings.md";
const source = "---\r\ntags: [compass]\r\n---\r\n" + ["# A book of bearings", excerpt, ...Array.from({ length: 75 }, (_, index) =>
  `Trail ${index + 1} begins at the observation point. Compare the map with a visible landmark before choosing a route.`)].join("\r\n\r\n") + "\r\n";
if (shots) await mkdir(shots, { recursive: true });

async function journey(locale, theme, full) {
  const t = createTranslator(locale);
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-incremental-"));
  const folder = path.join(home, "vault"), file = path.join(folder, name);
  const started = performance.now();
  await mkdir(folder);
  await writeFile(file, source);
  const document = { id: "book", name, path: file, content: source, savedContent: source,
    lineEnding: "\r\n", diskHash: createHash("sha256").update(source).digest("hex") };
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, folder, activeId: document.id, documents: [document] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: locale });
  delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  try {
    const page = await app.firstWindow(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const button = (root, key) => root.getByRole("button", { name: t(key), exact: true });
    const dialog = page.getByRole("dialog", { name: t("Incremental reading"), exact: true });
    const today = dialog.getByRole("textbox", { name: t("Today's passage") });
    const answer = dialog.getByRole("textbox", { name: t("Select the answer to hide") });
    const trigger = button(page, "Incremental reading").filter({ visible: true });
    await openView(page, "study");
    const due = page.locator("[data-srs-open]:visible");
    const todayDone = dialog.getByText(t("Today's passage is complete. Come back tomorrow."));
    const scheduled = dialog.getByRole("list", { name: t("Scheduled clozes") });
    const snap = async (stage, within) => {
      if (!shots || full) return;
      await within?.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(shots, `${locale}-${theme}-${stage}.png`) });
    };
    const press = (root, key) => button(root, key).press("Enter");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1360, 920));
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await expect(rich.getByText(excerpt, { exact: true })).toBeVisible();
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    if (await page.locator("html").getAttribute("data-appearance") !== theme) await page.locator(".quick-actions .theme-toggle").press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-appearance", theme);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await press(page, "Layers");
    await openView(page, "study");
    await page.locator("[data-study-more]").press("Enter");
    await expect(trigger).toBeVisible();
    await trigger.press("Enter");
    await expect(today).toBeFocused();
    const first = await today.inputValue();
    assert.ok(first.startsWith(`A book of bearings\n\n${excerpt}`) && !/tags|#/u.test(first), first.slice(0, 80));
    assert.ok(first.length < source.length / 2 && first.length <= 2400);
    await snap("today");
    const highlighted = () => today.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd));
    await today.press("Home");
    if (full) {
      await today.press("Shift+ArrowDown");
      await expect.poll(highlighted).toBe(`A book of bearings\n\n${excerpt}`);
      await today.press("Home");
    }
    await today.press("ArrowDown");
    await expect.poll(highlighted).toBe(excerpt);
    await snap("selection");
    await expect(button(dialog, "Extract to Glass")).toBeEnabled();
    if (full) await watchWork(page);
    await today.press("Enter");
    await expect(answer).toHaveValue(excerpt);
    await expect(button(dialog, "Extract to Glass")).toBeEnabled();
    await expect(today).toBeFocused();
    await today.press("c");
    await expect(answer).toHaveValue(excerpt);
    await expect(answer).toBeFocused();
    if (full) {
      const { longTasks } = await readWork(page);
      const cpu = Math.max(...longTasks.map(task => task.cpu));
      assert.ok(cpu <= 250, `extract CPU task ${cpu.toFixed(2)} ms exceeds 250 ms`);
      console.log(`Incremental reading interaction: ${cpu.toFixed(2)} ms max renderer task CPU`);
    }
    await snap("extract");
    async function chooseAnswer() {
      await answer.press("End");
      await expect(dialog.getByText(t("Cloze preview"), { exact: true })).toBeVisible();
      await expect(dialog.getByText(front, { exact: true })).toBeVisible();
    }
    await chooseAnswer();
    await snap("cloze", dialog.getByText(front, { exact: true }));
    await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
    await expect(button(dialog, "Schedule cloze")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(scheduled).toContainText(front);
    await expect(due).toHaveAttribute("data-srs-count", "1");
    await snap("scheduled", scheduled);
    if (full) {
      await press(dialog, "Unschedule");
      await expect(due).toHaveAttribute("data-srs-count", "0");
      await press(dialog, "Remove extract");
      await expect(answer).toHaveCount(0);
      await press(dialog, "Undo extract removal");
      await expect(answer).toHaveValue(excerpt);
      await chooseAnswer(); await press(dialog, "Schedule cloze");
      await expect(due).toHaveAttribute("data-srs-count", "1");
    }
    await press(dialog, "Finish today's passage");
    await expect(todayDone).toBeVisible();
    await snap("tomorrow");
    await page.keyboard.press("Escape");
    // The list it was opened from has closed: focus is back on More, which opens it again.
    await expect(page.locator("[data-study-more]")).toBeFocused();
    await page.keyboard.press("Enter");
    await trigger.press("Enter");
    await expect(todayDone).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: t("Glass extracts") }).locator("option")).toHaveCount(2);
    if (full) {
      await press(dialog, "Undo reading progress");
      await expect(today).toHaveValue(first);
    }
    await page.keyboard.press("Escape");
    await due.press("Enter");
    const review = page.locator("[data-srs-panel]");
    await expect(review.locator("[data-srs-front]")).toHaveText(front);
    await page.keyboard.press("Space");
    await expect(review.locator("[data-srs-back]")).toHaveText("north");
    await snap("review");
    if (full) {
      await review.locator("[data-srs-source]").press("Enter");
      await expect(review).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(excerpt);
      await due.press("Enter");
      await expect(review.locator("[data-srs-front]")).toHaveText(front);
      await page.keyboard.press("Space"); await page.keyboard.press("3");
      await expect(due).toHaveAttribute("data-srs-count", "0");
      await expect(due).toHaveAttribute("data-srs-total", "1");
    }
    assert.equal(await readFile(file, "utf8"), source);
    assert.deepEqual(errors, []);
    console.log(`PASS incremental reading ${locale}/${theme}: passage → Glass extract → cloze → Review (${((performance.now() - started) / 1000).toFixed(1)} s)`);
  } finally { await closeElectron(app); }
}

await journey("en", "light", true);
if (shots) for (const [locale, theme] of [["en", "light"], ["en", "dark"], ["es", "light"], ["es", "dark"]]) await journey(locale, theme, false);
