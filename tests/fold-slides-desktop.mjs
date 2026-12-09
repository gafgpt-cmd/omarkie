import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { fold, launch, learning, openFold, shooter, slider, theme } from "./fold-desktop.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";

const examples = {
  en: ["Canal lock", "Inspection", "Close the upstream gate before inspecting the lock.", "The keeper logs the water level at the start of watch. The chart by the door shows the normal range through the year. After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. Check the walkway for loose timber and clear it before any boat enters. Record the time and direction of each crossing in the shift log."],
  es: ["Esclusa del canal", "Inspección", "Cierra la compuerta superior antes de inspeccionar la esclusa.", "El guardián anota el nivel del agua al comenzar el turno. El gráfico junto a la puerta muestra el intervalo habitual durante el año. Después de una tormenta, la marca de la marea puede quedar por encima del intervalo. Revisa la pasarela y retira la madera suelta antes de que entre una barca. Registra la hora y el sentido de cada cruce en el cuaderno de turno."],
};
const evidence = process.env.OMARKIE_QA_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const capture = evidence && shooter(evidence, evidence);

for (const [language, [title, heading, lead, prose]] of Object.entries(examples)) {
  const note = `${title}.md`, source = `# ${title}\n\n## ${heading}\n\n${lead} ${prose}\n`;
  const { app, page, t, errors, folder } = await launch(language, { [note]: source });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await learning(page, t);
    await openFold(page, t);
    const view = fold(page, t), level = slider(page, t);
    const actions = view.locator(".fold-actions-toggle");
    const action = t("Export {{level}} as Marp slides", { level: t("Key") });
    const key = view.getByRole("button", { name: action, exact: true });
    const notice = view.getByRole("status").filter({ hasText: t("Marp slides exported.") });
    await level.press("2");
    await actions.press("Enter");
    await expect(key).toHaveCount(0);
    await level.press("3");
    await level.focus();
    for (let tab = 0; tab < 3 && !await actions.evaluate(button => button === document.activeElement); tab++) {
      await page.keyboard.press("Tab");
    }
    await expect(actions).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(key).toBeEnabled();
    for (let tab = 0; tab < 8 && !await key.evaluate(button => button === document.activeElement); tab++) {
      await page.keyboard.press("Tab");
    }
    await expect(key).toBeFocused();
    await page.context().setOffline(true);
    const canceled = await app.evaluate(({ dialog }) => {
      globalThis.slidesDialogs = [];
      dialog.showSaveDialog = async (_, options) => { globalThis.slidesDialogs.push(options); return { canceled: true }; };
      return globalThis.slidesDialogs.length;
    });
    await page.keyboard.press("Enter");
    await expect.poll(() => app.evaluate(() => globalThis.slidesDialogs.length)).toBe(canceled + 1);
    await expect(actions).toBeFocused();
    await actions.press("Enter");
    await expect(key).toBeEnabled();
    await expect(notice).toHaveCount(0);
    await actions.press("Escape");

    for (const [shade, preset] of [["light", "omarchy-light"], ["dark", "omarchy-dark"]]) {
      await theme(page, t, preset);
      await actions.press("Enter");
      await key.focus();
      await capture?.(page, `om140-${language}-${shade}-key-ready`, { reset: false, baseline: false });
      const out = path.resolve(folder, "..", `${shade}.marp.md`);
      const measure = language === "en" && shade === "light";
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async (_, options) => { globalThis.slidesDialogs.push(options); return { canceled: false, filePath }; };
      }, out);
      if (measure) await watchWork(page);
      await key.press("Enter");
      await expect(notice).toBeVisible();
      if (measure) {
        const { longTasks } = await readWork(page);
        const slowest = Math.max(...longTasks.map(task => task.cpu));
        assert.ok(slowest <= 250, `Key slides export: ${slowest.toFixed(1)} ms CPU exceeds 250 ms`);
        console.log(`Key slides export: ${slowest.toFixed(1)} ms longest renderer task`);
      }
      const options = await app.evaluate(() => globalThis.slidesDialogs.at(-1));
      assert.equal(options.title, action);
      assert.equal(options.defaultPath, `${title} (${language === "es" ? "Clave" : "Key"}).marp.md`, "UiFoldStudy:T14 the default filename uses the localized stop label");
      const deck = await readFile(out, "utf8");
      assert.match(deck, /^---\nmarp: true\n/);
      assert.ok(deck.includes(`---\n\n## ${heading}\n\n${lead}`));
      assert.equal(await readFile(path.join(folder, note), "utf8"), source);
      await capture?.(page, `om140-${language}-${shade}-key-saved`, { reset: false, baseline: false });
      await actions.press("Enter");
      await key.press("Enter");
      await expect(view.getByRole("alert")).toContainText(t("That export file already exists; choose a new name."));
      assert.equal(await readFile(out, "utf8"), deck);
      await capture?.(page, `om140-${language}-${shade}-key-collision`, { reset: false, baseline: false });
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
}
console.log("PASS: Key slides in EN/ES offline by keyboard, cancel, save, source unchanged and collision refused.");
