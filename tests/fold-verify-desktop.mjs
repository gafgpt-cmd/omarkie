import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { fold, launch, learning, openFold, shooter, slider, theme } from "./fold-desktop.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const cli = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const evidence = process.env.OMARKIE_VERIFY_SHEET_SHOTS;
if (evidence) await mkdir(evidence, { recursive: true });
const capture = evidence && shooter(evidence, evidence);
const agent = { route: "agent", agent: "codex", agentModel: "fixture", allow: "agent:codex" };
const examples = {
  en: { title: "Canal lock", lead: "Close the upper gate before opening the lower gate.", a: "Wait 5 min to let the water settle.", b: "Record the level after 7 min.",
    background: "The keeper checks the chamber when starting a shift. The chart by the door shows the normal range through the year. A storm can leave timber on the walkway. The deck crew clears it before boats enter the chamber. The keeper writes down each crossing in the log and leaves a note about any work still to do. The next keeper reads that note before taking the post.",
    labelA: "Wait", labelB: "Record", resultA: "let the water settle", resultB: "record the level after the wait", button: "Verify this sheet", warning: "Unverified" },
  es: { title: "Esclusa del canal", lead: "Cierra la compuerta superior antes de abrir la inferior.", a: "Espera 5 min para que se asiente el agua.", b: "Anota el nivel después de 7 min.",
    background: "El guardián revisa la cámara al empezar el turno. El gráfico junto a la puerta muestra el intervalo habitual durante el año. Una tormenta puede dejar madera en la pasarela. La tripulación la retira antes de que entren las barcas. El guardián anota cada cruce en el registro y deja una nota sobre las tareas pendientes. El siguiente guardián lee esa nota antes de ocupar el puesto.",
    labelA: "Espera", labelB: "Anota", resultA: "que se asiente el agua", resultB: "anota el nivel después de la espera", button: "Verificar esta ficha", warning: "Sin verificar" },
};

for (const [language, d] of Object.entries(examples)) {
  const hidden = "Fixture author marker that must never be included in the verification job.";
  const original = `---\nlang: ${language}\n---\n\n# ${d.title}\n\n${d.lead}\n\n${d.a}\n\n${d.b}\n\n${d.background}\n\n${hidden}\n`;
  const { app, page, errors, t, folder, env } = await launch(language, { "canal.md": original }, { preferences: { foldSlots: { estudio: agent } } });
  async function axi(...args) {
    try {
      const { stdout } = await promisify(execFile)(electron, [cli, "fold", ...args], {
        cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1", OMARKIE_LANGUAGE: "en" }, timeout: 15_000,
      });
      return decode(stdout);
    } catch (error) {
      if (typeof error.code !== "number" || !error.stdout) throw error;
      return { exit: error.code, ...decode(error.stdout) };
    }
  }
  async function claim(task) {
    let job;
    await expect.poll(async () => !!(job = await axi("poll", "--agent", "codex")).job?.id).toBe(true);
    assert.equal(job.job.task, task);
    return job;
  }
  const reply = (job, data) => axi("reply", job.job.id, "--json", JSON.stringify(data));
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await learning(page, t);
    await theme(page, t, "omarchy-light");
    await openFold(page, t);
    await slider(page, t).press("6");
    const estudio = fold(page, t).getByRole("region", { name: t("Estudio"), exact: true });
    await expect(estudio).toBeFocused();
    assert.equal((await axi()).count, 0);
    await estudio.getByRole("button", { name: t("Write study sheet"), exact: true }).press("Enter");
    const writer = await claim(undefined);
    const span = quote => {
      const unit = writer.units.find(unit => unit.text.includes(quote));
      assert.ok(unit, quote);
      return [{ elementId: unit.elementId, quote }];
    };
    const row = (label, value, consequence, decisive, quote) => ({ label, value, unit: "min", consequence, decisive, stars: 0, evidence: span(quote) });
    const written = await reply(writer, { ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])),
      oneLiner: { text: d.lead, stars: 0, evidence: span(d.lead) },
      numeros: [row(d.labelA, "5", d.resultA, true, d.a), row(d.labelB, "7", d.resultB, false, d.b)] });
    assert.equal(written.status, "done", JSON.stringify(written));
    const verify = estudio.getByRole("button", { name: d.button, exact: true });
    const status = msg => estudio.getByRole("status").filter({ hasText: msg });
    const busy = status(t("Checking numbers against published sources…"));
    const details = estudio.locator("details.fold-estudio-verify"), summary = details.locator("summary");
    const papers = estudio.locator("details.fold-estudio-sources");
    await expect(verify).toBeEnabled();
    assert.equal((await axi()).count, 0, "loading a sheet does not queue verification");

    for (const colour of ["light", "dark"]) {
      if (colour === "dark") await theme(page, t, "omarchy-dark");
      const shot = state => capture?.(page, `verify-${language}-${colour}-${state}`, { reset: false, baseline: false });
      await shot("ready");
      // Keyboard activation, cancellation, and focus reset; a late reply cannot light up old values.
      await verify.press("Enter");
      await expect(busy).toBeVisible();
      const cancelled = await claim("verify-sheet");
      await shot("checking");
      await estudio.getByRole("button", { name: t("Cancel check"), exact: true }).press("Enter");
      await expect(verify).toBeFocused();
      await expect(busy).toHaveCount(0);
      assert.equal((await reply(cancelled, { cells: [] })).code, "FOLD_JOB_GONE");
      await watchWork(page);
      await verify.press("Enter");
      const job = await claim("verify-sheet");
      assert.equal(job.job.outLang, language);
      assert.match(job.instruction, /\/vault:cheatsheet/);
      assert.doesNotMatch(JSON.stringify(job), /Fixture author marker/);
      assert.deepEqual(job.claims.map(({ text }) => text).sort(), ["5 min", "7 min"]);
      const records = [
        { pmid: "987654321", title: "Synthetic proof A", quote: "The water settled after 5 min.", retrieved: "2025-01-01" },
        { doi: "10.1234/synthetic-fixture", title: "Synthetic proof B", quote: "At 5 min the water settled.", retrieved: "2025-01-01" },
      ];
      assert.equal((await reply(job, { cells: [{ id: job.claims.find(cell => cell.text === "5 min").id, sources: records }] })).status, "done");
      await expect(summary).toContainText(t("AI source check: {{supported}} supported · {{unverified}} unverified", { supported: 1, unverified: 1 }));
      await expect(details).toHaveJSProperty("open", false);
      await expect(papers).toHaveJSProperty("open", false);
      await expect(estudio.locator(".fold-estudio-check,.fold-estudio-heading-check")).toHaveCount(0);
      await shot("results-folded");
      const { longTasks } = await readWork(page);
      const peak = Math.max(0, ...longTasks.map(task => task.cpu));
      console.log(`sheet check ${language} ${colour}: peak ${peak.toFixed(1)} ms CPU (${longTasks.length} long tasks)`);
      assert.ok(peak <= 250, `sheet verification used ${peak} ms CPU in one renderer task`);
      const unchecked = estudio.getByRole("button", { name: "7 min", exact: true });
      await expect(unchecked).toBeVisible();
      await expect(unchecked).not.toHaveAttribute("aria-description", /.+/);
      await expect(unchecked.locator(".fold-estudio-supported")).toHaveCount(0);
      const supported = estudio.getByRole("button", { name: "5 min", exact: true });
      await expect(supported).toHaveAttribute("aria-description", t("AI reports support"));
      await expect(supported.locator(".fold-estudio-supported")).toHaveText("✓");
      await supported.press("Enter");
      const source = estudio.getByRole("group", { name: t("Evidence"), exact: true });
      await expect(source).toContainText(d.a);
      await papers.locator("summary").press("Enter");
      await expect(papers.getByRole("link", { name: "PMID 987654321", exact: true })).toHaveAttribute("href", "https://pubmed.ncbi.nlm.nih.gov/987654321/");
      await expect(papers.getByRole("link", { name: "DOI 10.1234/synthetic-fixture", exact: true })).toHaveAttribute("href", "https://doi.org/10.1234/synthetic-fixture");
      await expect(papers.locator("q")).toHaveText(records.map(record => record.quote));
      await summary.press("Enter");
      await expect(details.locator("li")).toHaveCount(2);
      await expect(details).toContainText(`5 min · ${t("AI reports support")}`);
      await expect(details).toContainText(`7 min · ${d.warning}`);
      await shot("results");
      await supported.press("Escape");
      await expect(supported).toBeFocused();
      await summary.press("Enter");
      await papers.locator("summary").press("Enter");
      await expect(details).toHaveJSProperty("open", false);
      await expect(papers).toHaveJSProperty("open", false);
    }
    await page.keyboard.press("ControlOrMeta+,");
    const preferences = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
    await preferences.locator('[data-fold-slot="estudio"]').getByRole("combobox", { name: t("Model route") }).selectOption("local");
    await preferences.getByRole("button", { name: t("完成"), exact: true }).click();
    await expect(verify).toBeDisabled();
    await expect(estudio.getByText(t("Choose an allowed agent for Estudio to check published sources.") , { exact: true })).toBeVisible();
    for (const colour of ["dark", "light"]) {
      if (colour === "light") await theme(page, t, "omarchy-light");
      await capture?.(page, `verify-${language}-${colour}-unavailable`, { reset: false, baseline: false });
    }
    assert.equal((await axi()).count, 0);
    assert.equal(await readFile(path.join(folder, "canal.md"), "utf8"), original);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
