import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { expect } from "playwright/test";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { parseCanvas } from "../shared/json-canvas.mjs";
import { studySource } from "../src/components/study-canvas.ts";
import { fold, launch, learning, openFold, slider, theme } from "./fold-desktop.mjs";
import { assertWorkBudget, readWork, watchWork } from "./frame-cadence.mjs";

const examples = {
  en: [["Canal lock", "Close the upstream gate before opening the downstream gate."], ["Harbor beacon", "Check the tide before relighting the beacon."]],
  es: [["Esclusa del canal", "Cierra la compuerta superior antes de abrir la inferior."], ["Faro del puerto", "Revisa la marea antes de volver a encender el faro."]],
};
const background = "The keeper logs the water level at the start of watch. The chart by the door shows the normal range through the year. After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. Check the walkway for loose timber and ask the crew to clear it before a boat enters. Record the time and direction of each crossing in the shift log. The next keeper reads the notes before taking the post.";
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
const capture = (page, name) => shots && page.screenshot({ path: path.join(shots, `om142-${name}.png`), animations: "disabled" });
const foreign = '{"nodes":[{"id":"other","type":"not-supported","x":0,"y":0,"width":160,"height":80}]}';
let calls = 0;
const replyErrors = [];
const server = createServer(async (request, response) => {
  try {
    calls++;
    let body = "";
    for await (const part of request) body += part;
    const { messages } = JSON.parse(body), { units, slot, outLang } = JSON.parse(messages[1].content);
    assert.equal(slot, "estudio");
    const sheet = { oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) };
    for (const [, quote] of examples[outLang]) {
      const unit = units.find(unit => unit.text.includes(quote));
      if (unit) sheet.oneLiner = { text: quote, stars: 2, evidence: [{ elementId: unit.elementId, quote }] };
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(sheet) } }] }));
  } catch (error) { replyErrors.push(error.message); response.writeHead(500).end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");

try {
  for (const [lang, notes] of Object.entries(examples)) {
    const sources = Object.fromEntries(notes.map(([title, lead]) => [`${title}.md`, `---\nlang: ${lang}\n---\n\n# ${title}\n\n${lead}\n\n${background}\n`]));
    const [[first, lead], [second, otherLead]] = notes;
    const { app, page, folder, t, errors } = await launch(lang, sources);
    try {
      const palace = t("Memory palace"), name = `${palace}.canvas`, boardPath = path.join(folder, name);
      const study = fold(page, t).getByRole("region", { name: t("Estudio"), exact: true });
      const add = study.getByRole("button", { name: t("Add to memory palace"), exact: true });
      const picker = page.getByRole("dialog", { name: palace, exact: true });
      const board = page.getByRole("dialog", { name, exact: true });
      const close = board.getByRole("button", { name: t("Close board"), exact: true });
      const saved = () => expect(board.locator(".board-status")).toHaveText(t("Saved"));
      const disk = async () => {
        const parsed = parseCanvas(await readFile(boardPath, "utf8"));
        assert.deepEqual(parsed.issues, []);
        return parsed.canvas;
      };
      const node = id => board.locator(`.react-flow__node[data-id="${id}"]`);
      const choosePalace = () => picker.getByRole("button").filter({ hasText: name }).press("Enter");
      const network = [];
      await page.emulateMedia({ reducedMotion: "reduce" });
      await learning(page, t);
      await page.keyboard.press("ControlOrMeta+,");
      const prefs = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
      await prefs.getByLabel(t("Enable Payload"), { exact: true }).check();
      await prefs.getByLabel(t("Payload model"), { exact: true }).fill("fixture");
      await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(`http://127.0.0.1:${server.address().port}/v1`);
      await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
      await prefs.getByRole("button", { name: t("完成"), exact: true }).click();
      await theme(page, t, "omarchy-light");
      await openFold(page, t);
      await slider(page, t).press("6");
      await expect(add).toBeDisabled();
      await capture(page, `${lang}-light-unwritten`);
      const write = () => study.getByRole("button", { name: t("Write study sheet"), exact: true }).press("Enter");
      await write();
      await expect(add).toBeEnabled();
      const generated = calls;
      await page.context().setOffline(true);
      page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
      await capture(page, `${lang}-light-entry`);
      await add.press("Enter");
      await expect(picker.getByRole("button", { name: t("Close"), exact: true })).toBeFocused();
      await expect(picker.getByText(t("No .canvas boards in this folder yet."), { exact: true })).toBeVisible();
      await capture(page, `${lang}-light-picker-empty`);
      await page.keyboard.press("Escape");
      await expect(add).toBeFocused();
      await add.press("Enter");
      await page.keyboard.press("Tab");
      const field = picker.getByRole("textbox", { name: t("New board name"), exact: true });
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(palace);
      await page.keyboard.press("Enter");
      await expect(close).toBeFocused();
      await saved();
      const [snapshot] = (await disk()).nodes;
      assert.equal(studySource(snapshot), `${first}.md`);
      assert.match(snapshot.text, /fixture/);
      assert.ok(snapshot.text.includes(`[^e1]: ${lead}`));
      await expect(node(snapshot.id)).toContainText(lead);
      await capture(page, `${lang}-light-board`);
      await node(snapshot.id).press("Enter");
      await expect(node(snapshot.id)).toHaveClass(/selected/);
      await page.keyboard.press("ArrowRight");
      await saved();
      const [moved] = (await disk()).nodes;
      assert.equal(moved.x, snapshot.x + 20);
      await close.press("Enter");
      await expect(add).toBeFocused();
      await add.press("Enter");
      await choosePalace();
      await saved();
      assert.deepEqual((await disk()).nodes, [moved], "re-adding never resets the layout or duplicates the sheet");
      await close.press("Enter");
      assert.equal(calls, generated, "the memory palace never calls the model");

      await writeFile(path.join(folder, "Foreign.canvas"), foreign);
      await add.press("Enter");
      await picker.getByRole("button").filter({ hasText: "Foreign.canvas" }).press("Enter");
      const readonly = page.getByRole("dialog", { name: "Foreign.canvas", exact: true });
      await expect(readonly.getByText(t("This board is read-only; the study sheet was not added."), { exact: true })).toBeVisible();
      await capture(page, `${lang}-light-read-only`);
      await readonly.getByRole("button", { name: t("Close board"), exact: true }).press("Enter");
      assert.equal(await readFile(path.join(folder, "Foreign.canvas"), "utf8"), foreign);

      await theme(page, t, "omarchy-dark");
      await add.press("Enter");
      await expect(picker.getByRole("button").filter({ hasText: name })).toBeVisible();
      await capture(page, `${lang}-dark-picker`);
      await picker.getByRole("button").filter({ hasText: "Foreign.canvas" }).press("Enter");
      await expect(readonly.getByText(t("This board is read-only; the study sheet was not added."), { exact: true })).toBeVisible();
      await capture(page, `${lang}-dark-read-only`);
      await readonly.getByRole("button", { name: t("Close board"), exact: true }).press("Enter");
      await expect(add).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(study).toBeHidden();
      await page.getByRole("button", { name: t("切换侧栏内容"), exact: true }).click();
      await page.getByRole("menuitemradio", { name: t("文件", { context: "sidebar" }), exact: true }).click();
      await page.getByRole("button", { name: `${second}.md`, exact: true }).click();
      await openFold(page, t);
      await slider(page, t).press("6");
      await expect(add).toBeDisabled();
      await capture(page, `${lang}-dark-unwritten`);
      await page.context().setOffline(false);
      await write();
      await expect(add).toBeEnabled();
      const secondGenerated = calls;
      assert.ok(secondGenerated > generated);
      await page.context().setOffline(true);
      await capture(page, `${lang}-dark-entry`);
      await add.press("Enter");
      await watchWork(page);
      await choosePalace();
      await saved();
      const { longTasks } = await readWork(page);
      assertWorkBudget({ work: [], longTasks, minimum: 0, gesture: `${lang} add sheet to memory palace` });
      const [old, added] = (await disk()).nodes;
      assert.deepEqual(old, moved);
      assert.equal(studySource(added), `${second}.md`);
      await expect(node(added.id)).toContainText(otherLead);
      const fit = board.getByRole("button", { name: t("Fit board to view"), exact: true });
      await fit.press("Enter");
      await expect(node(old.id)).toBeVisible();
      await capture(page, `${lang}-dark-board`);
      await board.getByRole("button", { name: t("Undo"), exact: true }).press("Enter");
      await saved();
      assert.deepEqual((await disk()).nodes, [old]);
      await board.getByRole("button", { name: t("Redo"), exact: true }).press("Enter");
      await saved();
      assert.deepEqual((await disk()).nodes, [old, added]);
      await expect(node(added.id).getByRole("region", { name: t("Estudio"), exact: true })).toBeVisible();
      await node(added.id).getByRole("button", { name: t("Open note"), exact: true }).press("Enter");
      await expect(board).toBeHidden();
      await expect(page.locator(".document-editor:not([hidden]) .rich-document").getByRole("heading", { name: second, exact: true })).toBeVisible();
      assert.equal(calls, secondGenerated);
      for (const [file, markdown] of Object.entries(sources)) assert.equal(await readFile(path.join(folder, file), "utf8"), markdown);
      assert.deepEqual(network, []);
      assert.deepEqual(errors, []);
    } finally { await app.close(); }
  }
  assert.deepEqual(replyErrors, []);
} finally { server.close(); await once(server, "close"); }
console.log("PASS: Memory palace in EN/ES, keyboard, offline, two snapshots, move, reopen, undo/redo, source and read-only board.");
