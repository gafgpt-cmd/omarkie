import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electronPath from "electron";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { fold, learning, openFold, resize, slider, theme } from "./fold-desktop.mjs";
import { focusRing } from "./fold-hardening-desktop.mjs";
import { assertWorkBudget, readWork, watchWork } from "./frame-cadence.mjs";

const examples = {
  en: {
    sections: ["Pump", "Gate"],
    pump: "Inspect the pump casing before starting the motor. Record the reading on the maintenance sheet. If the impeller rattles, shut down the pump. Check the bolts and the intake for debris before restarting the motor. The maintenance team keeps the replacement parts beside the service bench in the equipment room. Pass the log to the next operator and explain any changes you made during the shift.",
    key: ["Wait 5 min before opening the gate.", "Never cross the marked line.", "Inspect the seal."],
    hidden: "The spare hinge is in the cupboard.",
    spoken: "Wait ten minutes before opening the gate. Inspect the seal.",
    wrong: "ten minutes",
    points: [
      { line: 1, verdict: "wrong", note: "You said ten minutes; the wait is 5 min.", question: "How long do you wait before opening the gate?" },
      { line: 2, verdict: "missed", note: "You left out the marked line.", question: "What must you never cross?" },
    ],
  },
  es: {
    sections: ["Bomba", "Compuerta"],
    pump: "Inspecciona la carcasa de la bomba antes de arrancar el motor. Anota la lectura en la hoja de mantenimiento. Si el rodete vibra, para la bomba. Revisa los pernos y retira los residuos de la toma antes de volver a arrancar el motor. El equipo guarda los repuestos junto al banco del taller. Entrega el registro al siguiente operario y explícale los cambios que hayas hecho durante el turno.",
    key: ["Espera 5 min antes de abrir la compuerta.", "Nunca cruces la línea marcada.", "Inspecciona el sello."],
    hidden: "La bisagra de repuesto está en el armario.",
    spoken: "Espera diez minutos antes de abrir la compuerta. Inspecciona el sello.",
    wrong: "diez minutos",
    points: [
      { line: 1, verdict: "wrong", note: "Dijiste diez minutos; la espera es de 5 min.", question: "¿Cuánto esperas antes de abrir la compuerta?" },
      { line: 2, verdict: "missed", note: "Omitiste la línea marcada.", question: "¿Qué no debes cruzar nunca?" },
    ],
  },
};
const evidence = process.env.OMARKIE_QA_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const exact = name => ({ name, exact: true });

async function verify(language, example, withVoice) {
  const home = await mkdtemp(path.join(os.tmpdir(), `omarkie-teach-back-${language}-`));
  const folder = path.join(home, "vault"), name = "Lock.md", file = path.join(folder, name);
  const source = `# Lock\n\n## ${example.sections[0]}\n\n${example.pump}\n\n## ${example.sections[1]}\n\n${example.key[0]} ${example.hidden}\n\n${example.key.slice(1).join("\n\n")}\n`;
  await mkdir(folder);
  await writeFile(file, source);
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, folder, activeId: name, documents: [
    { id: name, path: file, name, content: source, savedContent: source, lineEnding: "\n", diskHash: createHash("sha256").update(source).digest("hex") },
  ] }));
  const hook = path.join(home, "transcribe.mjs"), failure = path.join(home, "fail-stt");
  await writeFile(failure, "ok");
  await writeFile(hook, `import { readFileSync, statSync } from "node:fs";
if (readFileSync(${JSON.stringify(failure)}, "utf8") === "fail" || statSync(process.env.OMARKIE_STT_AUDIO).size <= 44) process.exit(4);
process.stdout.write(${JSON.stringify(example.spoken)});`);
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language,
    OMARKIE_STT: withVoice ? JSON.stringify([process.execPath, hook]) : "" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const axi = async (...args) => decode((await promisify(execFile)(electronPath, [path.resolve("electron/omarkie-axi.mjs"), ...args],
    { cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 })).stdout);
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments,
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], env });
  try {
    const page = await app.firstWindow(), t = createTranslator(language), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await resize(app, page, 1440);
    await page.reload();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await learning(page, t);
    const memory = fold(page, t).getByRole("button", exact(t("Memory fold")));
    const recallOpen = fold(page, t).locator(".fold-recall-open");
    const dialog = page.getByRole("dialog", exact(t("Teach-back")));
    const button = key => dialog.getByRole("button", exact(t(key)));
    const input = dialog.getByRole("textbox", exact(t("Your explanation")));
    const heading = dialog.getByRole("heading", exact(language === "es" ? "Comprobación local · Clave" : "Local check · Key"));
    const shot = async (appearance, state) => {
      if (evidence) await page.screenshot({ path: path.join(evidence, `${language}-${appearance}-${state}.png`) });
    };
    await openFold(page, t);
    await slider(page, t).press("5");
    await page.context().setOffline(true);

    for (const appearance of ["light", "dark"]) {
      await theme(page, t, `omarchy-${appearance}`);
      await expect(memory).toBeVisible();
      await memory.press("Enter");
      await page.getByRole("dialog", exact(t("Memory fold"))).getByRole("button", exact(t("Teach-back"))).press("Enter");
      await focusRing(input);
      await expect(dialog.locator("q")).toHaveCount(0);
      const topic = dialog.getByRole("combobox", exact(t("Topic")));
      await topic.press("End");
      await focusRing(topic);
      await expect(dialog.getByRole("option", { selected: true })).toHaveText(example.sections[1]);

      if (withVoice) {
        await expect(button("Speak your answer")).toBeEnabled();
        await shot(appearance, "ready");
        await input.press("Tab");
        await expect(button("Speak your answer")).toBeFocused();
        await page.keyboard.press("Space");
        await expect(dialog.getByRole("status")).toHaveText(t("Recording…"));
        await shot(appearance, "recording");
        await page.waitForTimeout(180);
        await button("Stop and transcribe").press("Space");
        await expect(input).toHaveValue(example.spoken);
        await expect(input).toBeFocused();
        await shot(appearance, "transcript");
      } else {
        await expect(dialog).toContainText(t("Local speech-to-text is unavailable. Type your explanation instead."));
        await expect(button("Speak your answer")).toHaveAttribute("aria-disabled", "true");
        const mic = await button("Speak your answer").boundingBox();
        await page.mouse.click(mic.x + mic.width / 2, mic.y + mic.height / 2);
        await expect(dialog.locator(".srs-error")).toHaveText(t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model."));
        await shot(appearance, "no-mic");
        await input.fill(example.spoken);
      }

      if (appearance === "light") await watchWork(page);
      await input.press("Enter");
      await focusRing(heading);
      if (appearance === "light") {
        const { longTasks } = await readWork(page);
        assertWorkBudget({ work: [], longTasks, minimum: 0, gesture: `Teach-back ${language}` });
      }
      const items = dialog.getByRole("listitem");
      await expect(items).toHaveCount(3);
      await expect(items.nth(0)).toContainText(t("Missing: {{tokens}}", { tokens: "5 min" }));
      await expect(items.nth(1)).toContainText(t("Not matched"));
      await expect(items.nth(2)).toContainText(t("Matched"));
      await expect(items.locator("q")).toHaveText(example.key);
      await expect(dialog).toContainText(t("Unexpected: {{tokens}}", { tokens: example.wrong }));
      await expect(dialog).not.toContainText(example.hidden);
      await shot(appearance, "feedback");
      if (withVoice) {
        // On request a local agent (a stub, no network) compares the explanation with the Key lines; the local check stays above it.
        const report = dialog.getByRole("region", exact(`${t("AI")} · ${t("Key")}`)), misses = report.getByRole("listitem");
        await expect(report).toHaveCount(0);
        await button("Ask AI what I missed").press("Enter");
        await expect(dialog.getByRole("status")).toHaveText(t("Waiting for Tutor…"));
        const { ask } = await axi("poll", "--owner", "Test agent", "--wait");
        const { ask: full } = await axi("ask", "view", ask.id, "--full");
        assert.equal(full.verb, "teach");
        assert.equal(full.quote, example.spoken);
        assert.equal(full.paragraph, example.key.map((line, i) => `${i + 1}. ${line}`).join("\n"));
        await axi("reply", ask.id, "--text", JSON.stringify({ points: example.points }));
        await expect(misses).toHaveCount(2);
        await focusRing(report.getByRole("heading"));
        await expect(misses.nth(1).getByRole("button", exact(t("Make card")))).toBeInViewport({ ratio: 1 });
        await expect(misses.locator("strong")).toHaveText([t("Wrong"), t("Missed")]);
        await expect(misses.locator("q")).toHaveText(example.key.slice(0, 2));
        for (const [i, { note }] of example.points.entries()) await expect(misses.nth(i)).toContainText(note);
        await expect(dialog).toContainText(t("Unexpected: {{tokens}}", { tokens: example.wrong }));
        await shot(appearance, "tutor");
        await misses.nth(0).getByRole("button", exact(t("Make card"))).press("Enter");
        const accept = misses.nth(0).getByRole("button", exact(t("Accept card: {{question}}", { question: example.points[0].question })));
        await expect(accept).toBeFocused();
        await expect(misses.nth(0)).toContainText(example.points[0].question);
        await shot(appearance, "tutor-card");
        const cards = async () => (await page.evaluate(note => window.desktop.glass({ action: "srs-note", note }), name)).value.cards;
        if (appearance === "light") {
          assert.equal((await cards()).length, 0, "a proposal saves nothing");
          await accept.press("Enter");
          await expect(misses.nth(0).getByRole("status")).toHaveText(t("Accepted"));
          await expect(misses.nth(0).getByRole("status")).toBeFocused();
          assert.deepEqual((await cards()).map(({ front, back }) => ({ front, back })), [{ front: example.points[0].question, back: example.key[0] }]);
          await shot(appearance, "tutor-accepted");
        } else await misses.nth(0).getByRole("button", exact(t("Cancel"))).press("Enter");
        if (evidence) {
          await resize(app, page, 660);
          await shot(appearance, "tutor-narrow");
          await resize(app, page, 1440);
        }
      }
      await button("Edit explanation").press("Enter");
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(example.spoken);
      await input.fill(example.key.join(" "));
      await input.press("Enter");
      await expect(dialog.locator("li[data-grade=pass]")).toHaveCount(3);
      await button("Try again").press("Enter");
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
      if (withVoice) {
        await writeFile(failure, "fail");
        await button("Speak your answer").press("Enter");
        await expect(button("Stop and transcribe")).toBeEnabled();
        await page.waitForTimeout(180);
        await button("Stop and transcribe").press("Enter");
        await expect(dialog.getByRole("alert")).toHaveText(t("Could not transcribe locally. Try again or type your explanation."));
        await shot(appearance, "voice-error");
        assert.ok(!(await readdir(home)).includes("voice-failed"));
        // Leaving during capture discards the take and returns focus to the Fold control.
        await button("Speak your answer").press("Enter");
        await expect(button("Stop and transcribe")).toBeEnabled();
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(recallOpen).toBeFocused();
      if (withVoice) await writeFile(failure, "ok");
    }
    // Typed text survives leaving: Quick review, Escape and reopening, in Teach-back and in Memory fold.
    const fold1 = page.getByRole("dialog", exact(t("Memory fold"))), answer = fold1.getByRole("textbox", exact(t("Your answer")));
    const toTeachBack = () => fold1.getByRole("button", exact(t("Teach-back"))).press("Enter");
    await memory.press("Enter");
    await answer.fill("half an answer");
    await page.keyboard.press("Escape");
    await expect(fold1).toHaveCount(0);
    await memory.press("Enter");
    await expect(answer).toHaveValue("half an answer");
    await toTeachBack();
    await input.fill("half an explanation");
    await button("Quick review").press("Enter");
    await page.getByRole("dialog", exact(t("Quick review"))).getByRole("button", exact(t("Teach-back"))).press("Enter");
    await expect(input).toHaveValue("half an explanation");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await memory.press("Enter");
    await toTeachBack();
    await expect(input).toHaveValue("half an explanation");
    // A graded one is not kept against the reader: it stays while the dialog is open, then the box comes back empty.
    await input.press("Enter");
    await expect(heading).toBeVisible();
    await button("Quick review").press("Enter");
    await page.getByRole("dialog", exact(t("Quick review"))).getByRole("button", exact(t("Teach-back"))).press("Enter");
    await expect(input).toHaveValue("half an explanation");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await memory.press("Enter");
    await toTeachBack();
    await expect(input).toHaveValue("");
    await page.keyboard.press("Escape");
    assert.equal(await readFile(file, "utf8"), source);
    assert.deepEqual(errors, []);
    console.log(`${language} Teach-back ${withVoice ? "microphone" : "keyboard without STT"}: pass`);
  } finally { await closeElectron(app); }
}

for (const [language, example] of Object.entries(examples)) await verify(language, example, true);
await verify("en", examples.en, false);
