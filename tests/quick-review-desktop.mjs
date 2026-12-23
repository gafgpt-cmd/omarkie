import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { fold, launch, learning, openFold, slider } from "./fold-desktop.mjs";
import { openView } from "./shell-views.mjs";

// Quick review: one press lists every question with its answer; normal recall keeps its no-peek backdrop and nothing is graded.
const exact = name => ({ name, exact: true });
const notes = {
  en: { pump: "Pump", gate: "Gate", body: "Inspect the pump casing before starting the motor. Record the reading on the maintenance sheet. If the impeller rattles, shut down the pump. Check the bolts and the intake for debris before restarting the motor. The maintenance team keeps the replacement parts beside the service bench in the equipment room. Pass the log to the next operator and explain any changes you made during the shift.",
    key: "Wait **5 min** before opening the gate.", hidden: "The ==spare hinge== is in the cupboard.", plainHidden: "The spare hinge is in the cupboard.", rest: "Never cross the marked line.\n\nInspect the seal." },
  es: { pump: "Bomba", gate: "Compuerta", body: "Inspecciona la carcasa de la bomba antes de arrancar el motor. Anota la lectura en la hoja de mantenimiento. Si el rodete vibra, para la bomba. Revisa los pernos y retira los residuos de la toma antes de volver a arrancar el motor. El equipo guarda los repuestos junto al banco del taller. Entrega el registro al siguiente operario y explícale los cambios que hayas hecho durante el turno.",
    key: "Espera **5 min** antes de abrir la compuerta.", hidden: "La ==bisagra de repuesto== está en el armario.", plainHidden: "La bisagra de repuesto está en el armario.", rest: "Nunca cruces la línea marcada.\n\nInspecciona el sello." },
};

async function memoryFold(language) {
  const note = notes[language];
  const source = `# Lock\n\n## ${note.pump}\n\n${note.body}\n\n## ${note.gate}\n\n${note.key} ${note.hidden}\n\n${note.rest}\n`;
  const { app, page, errors, t, folder } = await launch(language, { "Lock.md": source });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await learning(page, t);
    await openFold(page, t);
    await slider(page, t).press("5");
    const memory = fold(page, t).getByRole("button", exact(t("Memory fold")));
    await expect(memory).toBeVisible();
    await memory.press("Enter");
    const dialog = page.locator("dialog.fold-recall");
    const toggle = dialog.getByRole("button", exact(t("Quick review")));
    await expect(dialog).toHaveAttribute("aria-label", t("Memory fold"));
    // No peek: the page behind is painted over and the answer is covered.
    const backdrop = () => dialog.evaluate(element => getComputedStyle(element, "::backdrop").backgroundColor);
    const paper = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper").trim());
    assert.ok(paper, "theme paper colour");
    assert.notEqual(await backdrop(), "rgba(0, 0, 0, 0)");
    await expect(dialog.getByRole("img", exact(t("Answer covered")))).toBeVisible();
    await expect(dialog.getByRole("textbox", exact(t("Your answer")))).toBeFocused();
    const position = await dialog.locator(".exam-head span").textContent();

    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.press("Enter");
    await expect(dialog).toHaveAttribute("aria-label", t("Quick review"));
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const list = dialog.getByRole("region", exact(t("Quick review")));
    await expect(list).toContainText(t("Answers shown · nothing graded · ↑↓ move"));
    const items = list.locator("[data-quick-review-item]");
    const count = await items.count();
    assert.ok(count >= 2, `quick review lists every round, got ${count}`);
    await expect(list).toContainText(note.plainHidden);
    await expect(list).not.toContainText("==");
    await expect(list).not.toContainText("**");
    for (let at = 0; at < count; at++) {
      await expect(items.nth(at).locator(".quick-review-question")).not.toBeEmpty();
      await expect(items.nth(at).locator(".quick-review-answer")).not.toBeEmpty();
    }
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("k");
    await expect(items.nth(count - 2)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();
    await expect(dialog.locator("[data-grade]")).toHaveCount(0);
    assert.notEqual(await backdrop(), "rgba(0, 0, 0, 0)");

    // Back to recall: same question, still covered, never graded.
    await toggle.press("Enter");
    await expect(dialog).toHaveAttribute("aria-label", t("Memory fold"));
    await expect(dialog.getByRole("textbox", exact(t("Your answer")))).toBeFocused();
    await expect(dialog.getByRole("img", exact(t("Answer covered")))).toBeVisible();
    await expect(dialog.locator(".exam-head span")).toHaveText(position);
    await expect(dialog.locator("[data-grade]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(memory).toBeFocused();
    assert.equal(await readFile(path.join(folder, "Lock.md"), "utf8"), source);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}

async function cardReview(language) {
  const t = createTranslator(language);
  const home = await mkdtemp(path.join(os.tmpdir(), `omarkie-quick-review-${language}-`));
  const vault = path.join(home, "vault"), file = path.join(vault, "alpha.md"), content = "# Review fixture\n\nA quiet, unchanged source note.\n";
  await mkdir(vault, { recursive: true });
  await writeFile(file, content, "utf8");
  const service = await new GlassService({ root: vault, appData: home, device: "quick-review", now: () => Date.now() - 30 * 86_400_000 }).open();
  try {
    await service.request({ action: "add", note: "alpha.md", text: "Initialize study storage" });
    for (let index = 1; index <= 3; index++) {
      const created = await service.request({ action: "srs-card", note: "alpha.md", magnet: `card-${index}`, front: `Question ${index}`, back: `Answer ${index}` });
      await service.request({ action: "srs-review", id: created.card.id, grade: "good", durationMs: 20_000 });
    }
  } finally { await service.close(); }
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault,
    documents: [{ id: "fixture", path: file, name: "alpha.md", content, savedContent: content,
      diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  try {
    const page = await app.firstWindow(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    if (process.platform === "linux") {
      await page.getByRole("button", exact(t("显示"))).click();
      const mode = page.getByRole("menuitemcheckbox", exact(t("Layers")));
      if (await mode.getAttribute("aria-checked") !== "true") await mode.click();
      await page.keyboard.press("Escape");
    }
    await openView(page, "study");
    const open = page.locator("[data-srs-open]").first();
    await expect(open).toHaveAttribute("data-srs-count", "3");
    await page.locator(".document-editor:not([hidden]) .rich-document").click({ position: { x: 4, y: 4 } });
    // Draw puts the Study bar away; the review runs with the drawing layer saved as shown.
    await openGlassFromSaved(page);
    await openView(page, "study");
    await open.click();
    const panel = page.locator("[data-srs-panel]");
    await expect(panel.locator("[data-srs-wait]")).toBeVisible();
    const front = await panel.locator("[data-srs-front]").textContent();
    await panel.locator("[data-srs-quick]").press("Enter");
    await expect(panel.locator("[data-srs-quick]")).toHaveAttribute("aria-pressed", "true");
    const items = panel.locator("[data-quick-review-item]");
    await expect(items).toHaveCount(3);
    for (let index = 1; index <= 3; index++) {
      const item = items.filter({ hasText: `Question ${index}` });
      await expect(item.locator(".quick-review-answer")).toHaveText(`Answer ${index}`);
      await expect(item.locator("small")).toHaveText("alpha.md");
    }
    await expect(items.first()).toBeFocused();
    // Reveal and grade keys do nothing here.
    for (const key of ["Space", "Enter", "3", "4"]) await page.keyboard.press(key);
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await expect(panel.locator("[data-srs-grade]")).toHaveCount(0);
    await panel.locator("[data-srs-quick]").press("Enter");
    await expect(panel.locator("[data-srs-front]")).toHaveText(front);
    await expect(panel.locator("[data-srs-wait]")).toBeVisible();
    await expect(panel.locator("[data-srs-back]")).toHaveCount(0);
    await panel.locator("[data-srs-close]").first().click();
    await expect(open).toHaveAttribute("data-srs-count", "3");
    assert.equal(await readFile(file, "utf8"), content);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
  const check = await new GlassService({ root: vault, appData: home, device: "quick-review" }).open();
  try { assert.equal((await check.request({ action: "srs-due" })).count, 3, "quick review must not schedule a card"); }
  finally { await check.close(); }
}

for (const language of ["en", "es"]) {
  await memoryFold(language);
  await cardReview(language);
  console.log(`${language} quick review: memory fold and card review pass`);
}
