import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import axe from "axe-core";
import { expect } from "playwright/test";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { fold, foldReady, launch, learning, openFold, resize, rich, theme } from "./fold-desktop.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { createTranslator } from "../shared/i18n.mjs";

const output = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-patient-fold-"));
await mkdir(output, { recursive: true });
const cases = {
  en: {
    text: "# INTERNAL TEST RECORD\n\n## Diagnosis\n\nThis visit was about a skin irritation.\n\n## Home care\n\nUtilize the written care plan prior to the next visit.\n\n## Medicines\n\nDo not take 5 mg by mouth unless the team asks you to.\n\n## Warning signs\n\nAsk for help if the redness spreads rapidly.\n",
    care: "Use the written care plan before the next visit.", edit: "Keep the care plan nearby.", warning: "Ask for help if the redness spreads rapidly.",
  },
  es: {
    text: "# INTERNAL TEST RECORD\n\n## Diagnóstico\n\nEsta visita fue por una irritación de la piel.\n\n## Cuidados en casa\n\nUtilizar la hoja con anterioridad a la próxima visita.\n\n## Medicación\n\nNo tomar 2,5 mg por vía oral salvo si se lo indica el equipo.\n\n## Señales de alarma\n\nPida ayuda si el enrojecimiento se extiende rápidamente.\n",
    care: "Usar la hoja antes de la próxima visita.", edit: "Guarde la hoja cerca.", warning: "Pida ayuda si el enrojecimiento se extiende rápidamente.",
  },
};

async function checkWork(page, gesture) {
  const { longTasks } = await readWork(page);
  const max = longTasks.reduce((longest, task) => Math.max(longest, task.cpu), 0);
  console.log(`${gesture}: slowest renderer task ${max.toFixed(1)} ms CPU`);
  assert.ok(max <= 250, `${gesture} took ${max.toFixed(1)} ms CPU`);
}

for (const [language, fixture] of Object.entries(cases)) {
  const { app, page, errors, t, folder } = await launch(language, { "visit.md": fixture.text });
  const target = path.join(output, `patient-${language}.html`);
  const name = t("Patient handout"), modal = page.getByRole("dialog", { name, exact: true });
  const actions = fold(page, t).locator(".fold-patient-open");
  const preview = modal.getByRole("button", { name: t("Preview handout"), exact: true });
  const save = modal.getByRole("button", { name: t("Save printable handout"), exact: true });
  const review = modal.getByRole("checkbox", { name: t("I checked the wording, instructions, and private details."), exact: true });
  try {
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, target);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await learning(page, t);
    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      await resize(app, page, scheme === "light" ? 1440 : 720);
      if (!await fold(page, t).isVisible()) await openFold(page, t);
      await watchWork(page);
      await page.locator(".fold-document").focus();
      await page.keyboard.press("p");
      await expect(modal).toBeVisible();
      const top = (await modal.boundingBox()).y;
      const care = modal.getByRole("textbox", { name: t("Home care"), exact: true });
      // The second pass reopens what the first one typed: closing the handout keeps it.
      if (scheme === "light") await expect(care).toHaveValue(fixture.care);
      else await expect(care).toHaveValue(fixture.edit);
      await checkWork(page, `${language} ${scheme} handout draft`);
      if (language === "en" && scheme === "dark") {
        await page.evaluate(axe.source);
        const rules = await modal.evaluate(async node => (await axe.run(node, { runOnly: ["color-contrast"] })).violations.map(
          ({ nodes }) => nodes.flatMap(({ target }) => target)).flat());
        assert.ok(!rules.includes(".fold-patient-intro"), `UiFoldStudy:D11 dark patient intro passes AA: ${rules.join(", ")}`);
      }
      await modal.screenshot({ path: path.join(output, `patient-${language}-${scheme}-draft.png`) });
      if (scheme === "light") {
        await modal.locator("summary").press("Enter");
        await expect(modal.getByText("INTERNAL TEST RECORD", { exact: false })).toBeVisible();
        await modal.locator("summary").press("Enter");
      }
      await watchWork(page);
      await care.fill(fixture.edit);
      await preview.press("Enter");
      const sheet = modal.getByRole("article", { name, exact: true });
      await checkWork(page, `${language} ${scheme} handout preview`);
      await expect(sheet).toContainText(fixture.edit);
      assert.ok(Math.abs((await modal.boundingBox()).y - top) <= 1, "UiFoldStudy:T7 the preview stays at the draft's top");
      await expect(sheet).toContainText(fixture.warning);
      await expect(sheet).not.toContainText("INTERNAL TEST RECORD");
      await expect(save).toBeDisabled();
      await modal.screenshot({ path: path.join(output, `patient-${language}-${scheme}-preview.png`) });
      await review.press("Space");
      await expect(save).toBeEnabled();
      assert.ok(Math.abs((await modal.boundingBox()).y - top) <= 1, "UiFoldStudy:T7 checking review does not move the handout");
      if (scheme === "dark") {
        await modal.getByRole("button", { name: t("Edit handout"), exact: true }).press("Enter");
        await expect(care).toHaveValue(fixture.edit);
        await preview.press("Enter");
        await expect(save).toBeDisabled();
        await review.press("Space");
        await save.press("Enter");
        await expect(modal.getByRole("status")).toHaveText(t("Handout saved as printable HTML."));
        const html = await readFile(target, "utf8");
        assert.ok(html.includes(fixture.warning) && html.includes(fixture.edit));
        assert.ok(!html.includes("INTERNAL TEST RECORD") && !html.includes(fixture.care));
        assert.match(html, /@page\{size:A4/);
      }
      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(actions).toBeFocused();
    }
    assert.equal(await readFile(path.join(folder, "visit.md"), "utf8"), fixture.text);
    if (language === "en") {
      // The note changes under a typed draft: keeping it overwrites nothing and says so; replacing still takes a press.
      const care = modal.getByRole("textbox", { name: t("Home care"), exact: true });
      const keep = modal.getByRole("button", { name: t("Keep my draft"), exact: true });
      await resize(app, page, 1440);
      await page.locator(".fold-document").focus();
      await page.keyboard.press("ControlOrMeta+Shift+H");
      await page.getByRole("button", { name: t("显示"), exact: true }).click();
      await page.getByRole("menuitemcheckbox", { name: t("Learning mode"), exact: true }).click();
      await expect(rich(page)).toHaveAttribute("contenteditable", "true");
      await rich(page).locator("p").filter({ hasText: "Utilize the written care plan" }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" Bring it with you.");
      await expect(rich(page)).toContainText("Bring it with you.");
      await learning(page, t);
      if (!await fold(page, t).isVisible()) await openFold(page, t);
      await foldReady(page);
      await page.locator(".fold-document").focus();
      await page.keyboard.press("p");
      await expect(keep).toBeVisible();
      await keep.click();
      await expect(care).toHaveValue(fixture.edit);
      await expect(modal.getByRole("status")).toHaveText(t("The note changed after this draft was written. Check it against the original."));
      await modal.getByRole("button", { name: t("Replace draft from note"), exact: true }).click();
      await expect(care).toHaveValue(/Bring it with you/);
    }
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
// A note never saved: what is typed about it survives a killed app and follows it through its first save.
{
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-patient-fresh-")), target = path.join(home, "new.md"), t = createTranslator("en");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fresh", documents: [{ id: "fresh", name: "Untitled.md", content: cases.en.text, savedContent: "", lineEnding: "\n" }] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  let app, page, care;
  const start = async () => {
    app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
    page = await app.firstWindow();
    await resize(app, page, 1440);
    await expect(rich(page)).toBeVisible();
    care = page.getByRole("dialog", { name: t("Patient handout"), exact: true }).getByRole("textbox", { name: t("Home care"), exact: true });
    await learning(page, t);
  };
  const handout = async () => {
    if (!await fold(page, t).isVisible()) await openFold(page, t);
    await foldReady(page);
    await page.locator(".fold-document").focus();
    await page.keyboard.press("p");
  };
  try {
    await start();
    await handout();
    await care.fill("Typed before any save.");
    await expect.poll(() => readFile(path.join(home, "kept-drafts.json"), "utf8").catch(() => "")).toContain("Typed before any save.");
    const exited = new Promise(resolve => app.process().once("exit", resolve));
    app.process().kill("SIGKILL"); await exited;
    await start();
    await handout();
    await expect(care).toHaveValue("Typed before any save.");
    await page.keyboard.press("Escape");
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, target);
    const before = await page.locator(".fold-view").elementHandle();
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => readFile(target, "utf8").catch(() => "")).toContain("Home care");
    // The first save gives the note a folder, and with it the Fold view is rebuilt once, a moment after the file is written.
    await expect.poll(() => before.evaluate(view => view.isConnected)).toBe(false);
    await handout();
    await expect(care).toHaveValue("Typed before any save.");
  } finally { await closeElectron(app).catch(() => {}); }
}
console.log("PASS: EN/ES keyboard draft, review gate, printable HTML export, note unchanged, light/dark screenshots.");
