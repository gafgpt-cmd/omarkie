import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { expect } from "playwright/test";
import { fold, launch, learning, openFold, rich, shooter, slider, theme } from "./fold-desktop.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const examples = {
  en: {
    title: "Monitor signal drill", setup: "The monitor loses its signal during a training drill.",
    choices: ["Signal returns", "Signal stays absent"],
    outcomes: ["If the signal returns, keep watching the display.", "If the signal stays absent, check the training cable."],
    ending: "Log the drill and finish the exercise.",
    background: "The training display replays a recorded pattern. The instructor sits at the desk and marks each response in the workbook. A second group reviews the recording after the session. The practice monitor is disconnected from the live equipment. The instructor can repeat the session with the same recording for everyone.",
    start: "Start case", player: "Interactive case", choose: "Choose the next step", consequence: "Consequence", complete: "Case complete",
  },
  es: {
    title: "Simulacro de señal del monitor", setup: "El monitor pierde la señal durante un simulacro.",
    choices: ["Si vuelve la señal", "Si no vuelve la señal"],
    outcomes: ["Si vuelve la señal, sigue observando la pantalla.", "Si no vuelve la señal, revisa el cable de entrenamiento."],
    ending: "Registra el simulacro y termina el ejercicio.",
    background: "La pantalla de entrenamiento reproduce una grabación. El instructor se sienta en la mesa y anota cada respuesta en el cuaderno. Otro grupo revisa la grabación después de la sesión. El monitor de prácticas está desconectado del equipo clínico. El instructor puede repetir el ejercicio con la misma grabación para todos.",
    start: "Iniciar caso", player: "Caso interactivo", choose: "Elige el siguiente paso", consequence: "Consecuencia", complete: "Caso completado",
  },
};
const calls = [], errors = [];
const server = createServer(async (request, response) => {
  try {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const { units, slot, outLang } = JSON.parse(JSON.parse(raw).messages[1].content), d = examples[outLang];
    calls.push({ slot, outLang });
    const node = (id, text) => {
      const unit = units.find(unit => unit.text === text);
      assert.ok(unit, `Missing fixture sentence: ${text}`);
      return { id, text, evidence: [{ elementId: unit.elementId, quote: text }] };
    };
    const sheet = {
      oneLiner: null, caso: [], vs: [], numeros: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], cards: [], gaps: [],
      flujo: [{ title: d.title, nodes: [node("monitor", d.outcomes[0]), node("entry", d.setup), node("cable", d.outcomes[1]), node("done", d.ending)],
        edges: [{ from: "entry", to: "monitor", label: d.choices[0] }, { from: "entry", to: "cable", label: d.choices[1] },
          { from: "monitor", to: "done" }, { from: "cable", to: "done" }] }],
    };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(sheet) } }] }));
  } catch (error) { errors.push(error.message); response.writeHead(500).end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}/v1`;
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
const capture = shots && shooter(shots, shots);
const exact = name => ({ name, exact: true });

try {
  for (const [language, d] of Object.entries(examples)) {
    const file = "monitor-drill.md", source = [`---\nlang: ${language}\n---`, `# ${d.title}`, d.setup, ...d.outcomes, d.ending, d.background].join("\n\n") + "\n";
    const { app, page, t, folder, errors: pageErrors } = await launch(language, { [file]: source });
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await learning(page, t);
      await page.keyboard.press("ControlOrMeta+,");
      const prefs = page.getByRole("dialog", exact(t("偏好设置")));
      await prefs.getByLabel(t("Payload model"), { exact: true }).fill("fixture");
      await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(origin);
      await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
      await prefs.getByRole("button", exact(t("完成"))).click();
      await openFold(page, t);
      const view = fold(page, t), level = slider(page, t);
      await expect(level).toHaveAttribute("aria-valuemax", "6");
      await level.press("6");
      const study = view.getByRole("region", exact(t("Estudio"))), start = study.getByRole("button", exact(d.start));
      const play = study.getByRole("region", exact(d.player));
      const button = name => play.getByRole("button", exact(name));
      const heading = name => play.getByRole("heading", exact(name));
      const quotes = play.getByRole("group", exact(t("Evidence"))).locator("q");
      const before = calls.length;
      await expect(start).toHaveCount(0);
      await study.getByRole("button", exact(t("Write study sheet"))).press("Enter");
      await expect(start).toBeVisible();
      assert.deepEqual(calls.slice(before), [{ slot: "estudio", outLang: language }], errors.join("; "));
      await page.context().setOffline(true);

      for (const [shade, setting] of [["light", "omarchy-light"], ["dark", "omarchy-dark"]]) {
        const shot = phase => capture && capture(page, `${language}-${shade}-${phase}`, { reset: false, baseline: false });
        await theme(page, t, setting);
        await start.focus();
        await shot("ready");
        await page.keyboard.press("Enter");
        await expect(heading(d.choose)).toBeFocused();
        await expect(study.getByText(d.outcomes[0], { exact: true })).toHaveCount(0);
        await expect(study.getByText(d.outcomes[1], { exact: true })).toHaveCount(0);
        await page.keyboard.press("Tab");
        await expect(button(d.setup)).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(quotes).toHaveText([d.setup]);
        await page.keyboard.press("Escape");
        await expect(quotes).toHaveCount(0);
        await page.keyboard.press("Tab");
        await expect(button(d.choices[0])).toBeFocused();
        await shot("decision");
        const timed = language === "en" && shade === "light";
        if (timed) await watchWork(page);
        await page.keyboard.press("Enter");
        await expect(heading(d.consequence)).toBeFocused();
        await expect(quotes).toHaveText([d.outcomes[0]]);
        if (timed) {
          const cpu = Math.max(...(await readWork(page)).longTasks.map(task => task.cpu));
          assert.ok(cpu <= 250, `A case choice blocked the renderer for ${cpu.toFixed(1)} ms CPU`);
          console.log(`Estudio case choice: ${cpu.toFixed(1)} ms max renderer task CPU`);
        }
        await expect(play.getByText(t("Your choice: {{choice}}", { choice: d.choices[0] }), { exact: true })).toBeVisible();
        await expect(play.getByText(d.outcomes[1], { exact: true })).toHaveCount(0);
        await shot("feedback");

        const line = source.split("\n").indexOf(d.outcomes[0]) + 1;
        await page.keyboard.press("Tab");
        await expect(button(t("Source · line {{line}}", { line }))).toBeFocused();
        await page.evaluate(() => {
          const flashed = window.__flashed = [];
          new MutationObserver(records => {
            for (const record of records) if (record.target.classList?.contains("fold-reveal-flash")) flashed.push(record.target.textContent.trim());
          }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
        });
        await page.keyboard.press("Enter");
        await expect(view).toHaveCount(0);
        await expect(rich(page).locator("[data-cid]:focus")).toHaveText(d.outcomes[0]);
        await expect.poll(() => page.evaluate(() => window.__flashed)).toContain(d.outcomes[0]);
        await page.getByRole("button", exact(t("Back to fold · Esc"))).press("Enter");
        await expect(heading(d.consequence)).toBeFocused();
        await expect(quotes).toHaveText([d.outcomes[0]]);

        await button(t("Continue case")).press("Enter");
        await expect(heading(d.choose)).toBeFocused();
        await expect(button(d.outcomes[0])).toBeVisible();
        await button(t("Reveal next step")).press("Enter");
        await expect(heading(d.complete)).toBeFocused();
        await expect(quotes).toHaveText([d.ending]);
        await expect(button(t("Continue case"))).toHaveCount(0);
        await shot("complete");
        await button(t("Restart case")).press("Enter");
        await expect(heading(d.choose)).toBeFocused();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(button(d.choices[1])).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(quotes).toHaveText([d.outcomes[1]]);
        await page.keyboard.press("Escape");
        await expect(play).toHaveCount(0);
        await expect(start).toBeFocused();
        await start.press("[");
        await expect(level).toHaveAttribute("aria-valuenow", "5");
        await level.press("6");
        await expect(start).toBeVisible();
        await expect(play).toHaveCount(0);
      }
      assert.equal(calls.length, before + 1, "offline play and source navigation never regenerated Estudio");
      assert.equal(await readFile(path.join(folder, file), "utf8"), source);
      assert.deepEqual(pageErrors, []);
    } finally { await closeElectron(app); }
  }
  assert.deepEqual(errors, []);
} finally { server.close(); await once(server, "close"); }
console.log("PASS: Estudio case branches, feedback, source round-trip and restart offline, by keyboard in EN and ES.");
