import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, rich, theme } from "./fold-desktop.mjs";
import { closeElectron, openGlassFromSaved } from "./desktop-window.mjs";
import { readWork, watchWork } from "./frame-cadence.mjs";

const shots = process.env.OMARKIE_GLASS_PROMPT_SHOTS ?? await mkdtemp(path.join(tmpdir(), "omarkie-prompt-shots-"));
await mkdir(shots, { recursive: true });
for (const [language, title, paragraph, next, question, answer] of [
  ["en", "Reading a contour map", "Close contour lines show a steep slope.", "Wide spacing shows a gentle slope.", "How can you spot a steep slope?", "Look for closely spaced contour lines."],
  ["es", "Leer un mapa topográfico", "Las curvas de nivel juntas indican una pendiente pronunciada.", "Una separación amplia indica una pendiente suave.", "¿Cómo se reconoce una pendiente pronunciada?", "Busca curvas de nivel muy juntas."],
]) {
  const source = `# ${title}\n\nFirst, find the contour lines.\n\n${paragraph}\n\n${next}\n`;
  const { app, page, t, errors, folder } = await launch(language, { "review.md": source });
  const requests = [];
  page.on("request", request => { if (/^https?:/i.test(request.url())) requests.push(request.url()); });
  try {
    await learning(page, t);
    await rich(page).getByText(paragraph, { exact: true }).click();
    await openGlassFromSaved(page);
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
    const prompt = page.getByRole("region", { name: question, exact: true });
    const show = prompt.getByRole("button", { name: t("显示答案"), exact: true });
    const hide = prompt.getByRole("button", { name: t("Hide answer"), exact: true });
    const grade = prompt.getByRole("group", { name: t("Grade recall"), exact: true });
    const answerText = prompt.getByText(answer, { exact: true });
    const toolbar = page.locator('[data-glass-tool="card"]');
    const create = page.getByRole("dialog", { name: t("New card"), exact: true });
    for (const appearance of ["light", "dark"]) {
      await theme(page, t, appearance);
      await expect(page.locator("html")).toHaveAttribute("data-appearance", appearance);
      await rich(page).getByText(paragraph, { exact: true }).click();
      await toolbar.press("Enter");
      await create.getByRole("button", { name: t("Review prompt"), exact: true }).press("Enter");
      const submit = create.getByRole("button", { name: t("Add card"), exact: true });
      await create.getByRole("textbox", { name: t("Question"), exact: true }).fill(question);
      await expect(submit).toBeDisabled();
      const answerBox = create.getByRole("textbox", { name: t("Answer"), exact: true });
      await answerBox.fill(answer);
      await page.screenshot({ path: path.join(shots, `${language}-${appearance}-author.png`) });
      await answerBox.press("Tab"); // Cancel
      await page.keyboard.press("Tab");
      await expect(submit).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(create).toHaveCount(0);
      await expect(show).toBeVisible();
      await expect(prompt.getByRole("status")).toHaveText(t("Review due"));
      await expect(answerText).toHaveCount(0);
      await expect.poll(async () => {
        const box = await prompt.boundingBox(), after = await rich(page).getByText(next, { exact: true }).boundingBox();
        const bottom = await rich(page).getByText(paragraph, { exact: true }).evaluate(element => {
          const range = document.createRange(); range.selectNodeContents(element);
          return range.getBoundingClientRect().bottom;
        });
        return !!(box && after && box.y >= bottom && box.y + box.height <= after.y);
      }).toBe(true);
      await show.focus();
      await page.screenshot({ path: path.join(shots, `${language}-${appearance}-question.png`) });
      await watchWork(page);
      await page.keyboard.press("Space");
      await expect(answerText).toBeVisible();
      await expect(grade).toBeVisible();
      const { longTasks } = await readWork(page);
      const cpu = Math.max(...longTasks.map(task => task.cpu));
      console.log(`${language}/${appearance} reveal: ${cpu.toFixed(1)} ms max CPU (${longTasks.length} tasks)`);
      assert.ok(cpu <= 250, `reveal exceeds 250 ms CPU: ${cpu}`);
      await page.screenshot({ path: path.join(shots, `${language}-${appearance}-answer.png`) });
      await hide.press("Escape");
      await expect(show).toBeFocused();
      await expect(answerText).toHaveCount(0);
      await page.keyboard.press("Enter");
      await expect(hide).toBeFocused();
      for (const name of ["Again", "Hard", "Good"]) {
        await page.keyboard.press("Tab");
        await expect(grade.getByRole("button", { name: t(name), exact: true })).toBeFocused();
      }
      await page.keyboard.press("Enter");
      const when = prompt.locator("time");
      await expect(when).toBeVisible();
      await expect(show).toBeFocused();
      await expect(answerText).toHaveCount(0);
      await page.screenshot({ path: path.join(shots, `${language}-${appearance}-scheduled.png`) });
      const due = await when.getAttribute("datetime");
      assert.ok(Date.parse(due) > Date.now());
      await show.press("Enter");
      await expect(answerText).toBeVisible();
      await expect(grade).toHaveCount(0);
      await page.reload();
      await learning(page, t);
      await rich(page).focus();
      await openGlassFromSaved(page);
      await expect(when).toHaveAttribute("datetime", due);
      await expect(answerText).toHaveCount(0);
      await prompt.getByRole("button", { name: t("Move card to trash"), exact: true }).press("Enter");
      await expect(prompt).toHaveCount(0);
      assert.equal(await readFile(path.join(folder, "review.md"), "utf8"), source);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [], "authoring and review need no network");
  } finally {
    await closeElectron(app);
  }
}
console.log(`Inline review desktop: 4 keyboard paths and 16 screenshots · ${shots}`);
