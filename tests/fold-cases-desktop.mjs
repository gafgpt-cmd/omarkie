import assert from "node:assert/strict";
import { mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import axe from "axe-core";
import { expect } from "playwright/test";
import { FoldService } from "../electron/fold-service.mjs";
import { foldVersions } from "../shared/fold-prompt.mjs";
import { fold, launch, learning, openFold, slider, theme } from "./fold-desktop.mjs";
import { auditFold } from "./fold-hardening-desktop.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const note = "Canal.md";
const english = ["Gate directions", "Action", "Upstream", "Downstream", "Turn clockwise.", "Turn counterclockwise.",
  "A vessel waits in the lock chamber.", "A vessel approaches from the lower reach."];
const spanish = ["Sentidos de giro", "Acción", "Superior", "Inferior", "Gira a la derecha.", "Gira a la izquierda.",
  "Una barca espera en la cámara.", "Una barca se acerca desde el tramo bajo."];
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });

for (const language of ["en", "es", "ca", "ro", "zh"]) {
  const [title, feature, left, right, leftAction, rightAction, firstCase, secondCase] = language === "es" ? spanish : english;
  const background = "A canal lock connects stretches of water at different levels. The chamber is long enough to hold a vessel between two gates. Operators check the water level on each side before moving a gate. They also give passengers and crew clear signals from the bank. The same sequence applies to barges and smaller boats. During an ordinary passage the vessel remains inside the chamber while the levels equalize. Rushing a passage can increase the current near the gates and damage the boat.";
  const source = `# Canal\n\n${firstCase}\n\n${secondCase}\n\n${background}\n\n| ${title} | ${feature} |\n| --- | --- |\n| ${left} | ${leftAction} |\n| ${right} | ${rightAction} |\n`;
  const { app, page, t, errors, folder } = await launch(language, { [note]: source });
  const outbound = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) outbound.push(request.url()); });
  try {
    await page.context().setOffline(true);
    async function glass(request) {
      const response = await page.evaluate(request => window.desktop.glass(request), request);
      assert.ok(response?.ok, response?.error);
      return response.value;
    }
    await glass({ action: "add", note, text: "Study fixture" });
    await glass({ action: "srs-card", note, expectedVault: await realpath(folder), magnet: "canal-review", front: "Where does the vessel wait?", back: "In the chamber." });
    const schedule = async () => (await glass({ action: "srs-due" })).due.map(({ id, due, reps }) => ({ id, due, reps }));
    const scheduled = await schedule();
    assert.equal(scheduled.length, 1);

    const cached = await page.evaluate(note => window.desktop.foldGet({ note, slot: "estudio" }), note);
    assert.ok(cached.ok, cached.error);
    const { noteId } = cached.value;
    assert.match(noteId, /^[a-z0-9]{4,32}$/);
    const service = new FoldService({ storeDir: path.join(folder, ".omarkie"), runner: { versions: foldVersions, async run({ chunk }) {
      const sources = chunk.units.flatMap(unit => unit.cells ?? [unit]);
      const evidence = (...quotes) => quotes.map(quote => {
        const unit = sources.find(entry => entry.text === quote);
        assert.ok(unit, quote);
        return { elementId: unit.elementId, quote };
      });
      return {
        caso: [[left, firstCase], [right, secondCase]].map(([entity, text]) => ({ entity, text, stars: 0, evidence: evidence(text, entity) })),
        vs: [{ title, columns: [feature], rows: [[left, leftAction], [right, rightAction]].map(([label, text]) => ({
          label, stars: 0, cells: [{ text, evidence: evidence(text, label, feature, title) }],
        })) }],
      };
    } } });
    const seeded = await service.run({ noteId, title, markdown: source, slot: "estudio", route: "payload", model: "fixture", outLang: language }).done;
    assert.equal(seeded.errors, 0);
    assert.equal(seeded.written, 1);
    await service.close();

    await learning(page, t);
    await openFold(page, t);
    await expect(slider(page, t)).toHaveAttribute("aria-valuemax", "6");
    await slider(page, t).press("6");
    const study = fold(page, t).getByRole("region", { name: t("Estudio"), exact: true });
    const trigger = study.getByRole("button", { name: t("Practice cases"), exact: true });
    const exam = page.getByRole("dialog", { name: t("Practice cases"), exact: true });
    const answer = exam.locator("[data-exam-answer]"), cue = exam.locator("[data-exam-cue]");
    const choices = exam.getByRole("group", { name: t("Answer choices") }).getByRole("button");
    const miss = study.locator(".fold-estudio-weak-list").getByText(`${firstCase} · ${feature}: ${leftAction}`, { exact: true });
    const themes = shots && ["en", "es"].includes(language) ? ["light", "dark"] : [null];
    if (language === "en") await page.evaluate(axe.source);
    for (const shade of themes) {
      if (shade) await theme(page, t, `omarchy-${shade}`);
      const shot = async state => {
        if (shade) await page.screenshot({ path: path.join(shots, `om128-${language}-${shade}-${state}.png`) });
      };
      await trigger.press("Enter");
      await expect(exam).toBeFocused();
      await expect(cue).toHaveText(firstCase);
      await expect(exam.getByText(t("Comparison clue: {{clue}}", { clue: `${feature}: ${leftAction}` }), { exact: true })).toBeVisible();
      await page.keyboard.press("Space");
      await expect(answer).toHaveCount(0);
      await expect(exam.locator("q")).toHaveCount(0);
      await expect(choices).toHaveText([`1. ${left}`, `2. ${right}`]);
      await shot("question");

      const trace = language === "en" && shade !== "dark";
      if (trace) {
        await auditFold(page, "Offline case practice", "dialog.estudio-exam");
        await watchWork(page);
      }
      await page.keyboard.press("2");
      await expect(answer).toContainText(t("You chose {{choice}}.", { choice: right }));
      await expect(answer).toContainText(t("Correct answer: {{answer}}", { answer: left }));
      if (trace) {
        const longest = Math.max(...(await readWork(page)).longTasks.map(task => task.cpu));
        console.log(`OM-128 answer: ${longest.toFixed(1)} ms peak renderer CPU`);
        assert.ok(longest <= 250, `case answer blocks the renderer for ${longest.toFixed(1)} ms CPU`);
      }
      await expect(answer.locator("q").first()).toHaveText(firstCase);
      await expect(answer.locator("q").filter({ hasText: leftAction })).toHaveCount(1);
      await page.keyboard.press("1");
      await expect(choices.nth(1)).toHaveAttribute("aria-pressed", "true");
      await shot("wrong");
      await page.keyboard.press("Enter");
      await expect(cue).toHaveText(secondCase);
      await exam.getByRole("button", { name: `2. ${right}`, exact: true }).press("Enter");
      await expect(answer).toContainText(t("✓ Correct"));
      await shot("correct");
      await page.keyboard.press("ArrowLeft");
      await expect(answer).toContainText(t("You chose {{choice}}.", { choice: right }));
      await exam.getByLabel(t("Only marked cases"), { exact: true }).press("Space");
      await expect(exam.getByText(t("No marked cases."), { exact: true })).toBeVisible();
      await shot("no-marked");
      await exam.getByRole("button", { name: t("Show all cases"), exact: true }).press("Enter");
      await expect(answer).toContainText(t("You chose {{choice}}.", { choice: right }));
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(miss).toBeVisible();

      await trigger.press("Enter");
      await expect(answer).toHaveCount(0);
      await page.keyboard.press("1");
      await expect(answer).toContainText(t("✓ Correct"));
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(miss).toHaveCount(0);
    }
    const quiz = study.getByRole("button", { name: t("Quiz cells"), exact: true });
    await quiz.press("Enter");
    const cell = page.getByRole("dialog", { name: t("Estudio exam"), exact: true });
    await expect(cell.locator("[data-exam-cue]")).toHaveText(`${title} · ${left} · ${feature}`);
    await page.keyboard.press("Space");
    await expect(cell.locator("[data-exam-answer]")).toHaveText(leftAction);
    await page.keyboard.press("Escape");
    await expect(quiz).toBeFocused();
    assert.deepEqual(await schedule(), scheduled, "neither exam changes the review schedule");
    assert.equal(await readFile(path.join(folder, note), "utf8"), source);
    assert.deepEqual(outbound, []);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log("PASS: offline Estudio case and cell exams, keyboard, evidence and review safety in five locales.");
