import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import axe from "axe-core";
import { expect } from "playwright/test";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { fold, launch, learning, openFold, resize, theme } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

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
      await expect(care).toHaveValue(scheme === "light" ? fixture.care : fixture.edit);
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
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log("PASS: EN/ES keyboard draft, review gate, printable HTML export, note unchanged, light/dark screenshots.");
