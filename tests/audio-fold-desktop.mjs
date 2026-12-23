import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { closeFold, fold, launch, learning, openFold, settle, slider, stop, theme } from "./fold-desktop.mjs";
import { openCards, openView } from "./shell-views.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const folder = await mkdtemp(path.join(os.tmpdir(), "omarkie-audio-fold-"));
const hook = path.join(folder, "speech.cjs"), shots = process.env.OMARKIE_AUDIO_FOLD_SHOTS;
await writeFile(hook, `const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const log = process.argv[2];
const text = readFileSync(0, "utf8");
appendFileSync(log, JSON.stringify({ pid: process.pid, text }) + "\\n");
if (existsSync(log + ".fail")) process.exit(1);
const timer = setInterval(() => {
  if (existsSync(log + "." + process.pid + ".finish")) clearInterval(timer);
}, 20);
`);
if (shots) await mkdir(shots, { recursive: true });

const note = "lamps.md", notes = {
  en: ["Lamp workshop", "First steps", "Focus on **one lamp** and keep [the label](https://example.invalid).", "A decorative pebble sits on the windowsill.", "Repeat the first step with a new lamp on a second workbench.", "Take a note next to the ==amber== lamp.\n\nReturn the ==indigo== lamp to its shelf.", "Never touch a hot bulb."],
  es: ["Taller de lámparas", "Primeros pasos", "Concéntrate en **una lámpara** y guarda [la etiqueta](https://example.invalid).", "Hay una piedra decorativa en el alféizar.", "Repite el primer paso con una lámpara nueva en otro banco.", "Escribe una nota junto a la lámpara ==ámbar==.\n\nDevuelve la lámpara ==índigo== a su estante.", "Nunca toques una bombilla caliente."],
};
const remote = /^https?:/i;
async function logRows(log) {
  try { return (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).map(row => JSON.parse(row)); }
  catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return []; throw error; }
}
async function spoken(log, number) {
  await expect.poll(async () => (await logRows(log)).length).toBe(number);
  return (await logRows(log)).at(-1);
}
async function stopped(pid) {
  await expect.poll(() => {
    try { process.kill(pid, 0); return false; }
    catch (error) { if (error.code === "ESRCH") return true; throw error; }
  }).toBe(true);
}

const variants = [["en", "light"], ...(shots ? [["en", "dark"], ["es", "dark"]] : []), ["es", "light"]];
for (const [language, mode] of variants) {
  const [title, section, first, hidden, detail, samples, warning] = notes[language];
  const practice = Array.from({ length: 8 }, () => `${detail} ${hidden}`).join("\n\n");
  const source = `# ${title}\n\n## ${section}\n\n${first} ${hidden} ${warning} ${detail}\n\n${samples}\n\n## ${title}\n\n${practice}\n`;
  const log = path.join(folder, `${language}-${mode}.jsonl`);
  process.env.OMARKIE_TTS = JSON.stringify([process.execPath, hook, log]);
  const { app, page, errors, t, folder: vault } = await launch(language, { [note]: source });
  const requests = [];
  page.on("request", request => { if (remote.test(request.url())) requests.push(request.url()); });
  const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${language}-${mode}-${name}.png`) }); };
  try {
    await theme(page, t, `omarchy-${mode}`);
    await learning(page, t);
    await openFold(page, t);
    await expect(fold(page, t)).toHaveAttribute("data-stop", "key");
    const listen = fold(page, t).getByRole("button", { name: language === "es" ? "Escuchar Clave" : "Listen to Key", exact: true });
    const stopReading = fold(page, t).getByRole("button", { name: t("停止朗读"), exact: true });
    await listen.waitFor();
    await settle(page);
    await shot("key-idle");
    assert.deepEqual(await logRows(log), [], "opening Fold does not speak");

    await slider(page, t).focus();
    await page.keyboard.press("Tab");
    await expect(listen).toBeFocused();
    await watchWork(page);
    await page.keyboard.press("Enter");
    const key = await spoken(log, 1);
    const { longTasks } = await readWork(page);
    assert.ok(longTasks.length > 0, "recorded renderer task timings");
    const slowest = Math.max(...longTasks.map(task => task.cpu));
    console.log(`Speak Key (${language}/${mode}): slowest renderer task ${slowest.toFixed(1)} ms CPU`);
    assert.ok(slowest <= 250, `Speak Key exceeded 250 ms per task: ${slowest.toFixed(1)} ms CPU`);
    assert.ok(key.text.includes(first.replaceAll("**", "").replace(/\[([^\]]+)\]\([^)]+\)/, "$1")));
    assert.ok(key.text.includes(title) && key.text.includes(section));
    assert.ok(key.text.includes(warning), "spoken Key keeps the pinned warning");
    assert.ok(!key.text.includes(hidden) && !key.text.includes("https:") && !key.text.includes("**"), key.text);
    await expect(stopReading).toBeFocused();
    await shot("key-speaking");
    await page.keyboard.press("Space");
    await stopped(key.pid);
    await expect(listen).toBeFocused();

    await page.keyboard.press("Enter");
    const finished = await spoken(log, 2);
    await writeFile(`${log}.${finished.pid}.finish`, "");
    await expect(listen).toBeFocused();
    await stopped(finished.pid);
    await page.keyboard.press("Enter");
    const leaving = await spoken(log, 3);
    await stop(page, "2", "brief");
    await stopped(leaving.pid);
    await expect(listen).toHaveCount(0);
    await slider(page, t).focus();
    await stop(page, "3", "key");

    await closeFold(page);
    await openView(page, "study");
    const dueEntry = page.locator("[data-study-bar] [data-srs-open]");
    const prompts = language === "en" ? ["Which lamp is first?", "Where is the label?"] : ["¿Qué lámpara va primero?", "¿Dónde está la etiqueta?"];
    const answers = ["Back only A", "Back only B"];
    await page.evaluate(async ({ note, prompts, answers }) => {
      const setup = await window.desktop.glass({ action: "add", note, text: "Lamp review fixture" });
      if (!setup.ok) throw new Error(setup.error);
      for (const [index, front] of prompts.entries()) {
        const reply = await window.desktop.glass({ action: "srs-card", note, magnet: `audio-${index}`, source: "audio-test", front, back: answers[index] });
        if (!reply.ok) throw new Error(reply.error);
      }
    }, { note, prompts, answers });
    await dueEntry.press("Enter");
    const due = page.locator("[data-srs-panel]"), enable = due.getByRole("button", { name: t("Speak questions"), exact: true });
    const front = due.locator("[data-srs-front]"), back = due.locator("[data-srs-back]");
    await expect(enable).toHaveAttribute("aria-pressed", "false");
    assert.equal((await logRows(log)).length, 3, "opening review does not speak");
    const firstFront = await front.textContent();
    await shot("due-idle");
    await enable.press("Enter");
    const firstQuestion = await spoken(log, 4);
    assert.equal(firstQuestion.text, firstFront);
    await expect(back).toHaveCount(0);
    await expect(enable).toHaveAttribute("aria-pressed", "true");
    await shot("due-speaking");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Space");
    await expect(back).toHaveText(answers[prompts.indexOf(firstFront)]);
    await stopped(firstQuestion.pid);
    await shot("due-revealed");
    await page.keyboard.press("3");
    const nextQuestion = await spoken(log, 5);
    const nextFront = prompts.find(prompt => prompt !== firstFront);
    await expect(front).toHaveText(nextFront);
    assert.equal(nextQuestion.text, nextFront);
    await page.keyboard.press("Escape");
    await expect(due).toHaveCount(0);
    await stopped(nextQuestion.pid);

    const cards = page.locator(".layers-cards");
    await openCards(page);
    await cards.getByRole("button", { name: t("从高亮和笔记生成卡片"), exact: true }).press("Enter");
    const questions = cards.getByRole("textbox", { name: t("问题"), exact: true });
    await expect(questions).toHaveCount(2);
    await questions.nth(0).fill(prompts[0]);
    await questions.nth(1).fill(prompts[1]);
    await cards.getByRole("button", { name: t("保存选中卡片"), exact: true }).press("Enter");
    await cards.getByRole("button", { name: t("考考我"), exact: true }).press("Enter");
    const speak = cards.getByRole("button", { name: t("Speak questions"), exact: true });
    const reveal = cards.getByRole("button", { name: t("显示答案"), exact: true });
    await expect(speak).toHaveAttribute("aria-pressed", "false");
    await shot("cards-idle");
    await speak.press("Space");
    const shown = cards.locator(".recall-card > p");
    const cardQuestion = await spoken(log, 6);
    assert.equal(cardQuestion.text, await shown.textContent());
    assert.ok(prompts.includes(cardQuestion.text));
    await shot("cards-speaking");
    await reveal.press("Enter");
    await stopped(cardQuestion.pid);
    await shot("cards-revealed");
    await cards.getByRole("button", { name: `4 · ${t("Easy")}`, exact: true }).press("Enter");
    const nextCard = await spoken(log, 7);
    assert.equal(nextCard.text, await shown.textContent());
    assert.ok(prompts.includes(nextCard.text));
    await speak.press("Enter");
    await stopped(nextCard.pid);
    await expect(speak).toHaveAttribute("aria-pressed", "false");
    await writeFile(`${log}.fail`, "");
    await speak.press("Enter");
    await expect(cards.getByRole("alert")).toContainText(t("朗读程序未能完成播放。"));
    await expect(speak).toHaveAttribute("aria-pressed", "false");
    await shot("cards-error");
    await speak.press("Escape");
    await expect(cards).toHaveCount(0);

    await openFold(page, t);
    await slider(page, t).focus();
    await stop(page, "3", "key");
    await listen.press("Enter");
    await expect(fold(page, t).getByRole("alert")).toContainText(t("朗读程序未能完成播放。"));
    await expect(listen).toBeFocused();
    await shot("key-error");
    assert.equal((await logRows(log)).length, 9, "answers and closed views never start speech");
    assert.equal(await readFile(path.join(vault, note), "utf8"), source);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log(`PASS: offline Key and card speech, keyboard, process cleanup and errors (${variants.length} locale/theme variants)`);
