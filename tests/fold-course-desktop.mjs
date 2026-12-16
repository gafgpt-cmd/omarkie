import assert from "node:assert/strict";
import { mkdir, readFile, stat, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import axe from "axe-core";
import { expect } from "playwright/test";
import { launch, rich, theme } from "./fold-desktop.mjs";
import { assertWorkBudget, readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const INDEX = "Index.md", LOCK = "Course/Locks/Interlocks.md", OUTSIDE = "Course Extra/Outside.md";
const INTRO = "# Course overview\n\nA lock connects different water levels.\n";
const warning = "Never move both gates together. Check the interlock before opening either gate.";
const interlock = `# Interlocks\n\nThe attendant checks the gauge.\n\n## Safety\n\n${warning}\n`;
const fsrsCue = "Which gates can move together?", readingCue = "What does a lock connect?";
const qa = process.env.OMARKIE_QA_DIR;
if (qa) await mkdir(qa, { recursive: true });

for (const language of ["en", "es"]) {
  const { app, page, errors, t, folder } = await launch(language, { [INDEX]: INTRO });
  const requests = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  const opener = page.getByRole("button", { name: t("文件夹操作"), exact: true });
  const sheet = page.getByRole("dialog", { name: language === "en" ? "Fold a whole course" : "Plegar un curso entero", exact: true });
  const select = sheet.getByRole("combobox", { name: t("Course folder"), exact: true });
  const weak = sheet.getByRole("region", { name: t("Weak spots"), exact: true });
  const table = sheet.getByRole("table");
  const choose = async folder => select.selectOption(folder);
  const loaded = async count => expect(sheet.getByRole("status").filter({ hasText: t("Notes folded: {{done}} / {{count}}", { done: count, count }) })).toBeVisible();
  const capture = async (state, scheme) => { if (qa) await sheet.screenshot({ path: path.join(qa, `om127-${state}-${language}-${scheme}.png`) }); };
  async function open() {
    await opener.focus();
    await page.keyboard.press("Enter");
    const command = page.getByRole("menuitem", { name: t("Fold a whole course"), exact: true });
    await expect(command).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(select).toBeFocused();
  }
  try {
    await open();
    await loaded(1);
    await expect(weak.getByText(t("No missed card reviews in this folder."), { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await assert.rejects(stat(path.join(folder, ".omarkie")), { code: "ENOENT" });
    for (const directory of ["Course/Locks", "Course Extra", "Empty", "Unreadable"]) await mkdir(path.join(folder, directory), { recursive: true });
    await writeFile(path.join(folder, LOCK), interlock);
    await writeFile(path.join(folder, OUTSIDE), "# Outside\n\nA separate route.\n");
    const large = path.join(folder, "Unreadable", "Large.md");
    await writeFile(large, "");
    await truncate(large, 8 * 1024 ** 2 + 1);
    for (let n = 1; n <= 17; n++) await writeFile(path.join(folder, "Course", `${n}.md`), `# Chapter ${n}\n\nA gate separates two pools.\n`);
    await page.getByRole("button", { name: t("刷新文件夹"), exact: true }).click();
    await expect(page.getByRole("button", { name: OUTSIDE, exact: true })).toBeVisible();
    const seeded = await page.evaluate(async ({ index, lock, outside, fsrsCue, readingCue, warning }) => {
      localStorage.setItem("omarkie-autosave", "false");
      const link = { action: "srs-answer", magnet: "card", front: fsrsCue, back: "Never both.", grade: "again" };
      const prepared = await window.desktop.glass({ action: "add", note: lock, magnet: "course-seed", fields: {
        kind: "sticker", sticker: "question", x: 4, y: 4, w: 32, h: 32,
        anchor: { version: 2, landmarks: [{ kind: "block", block: warning, headings: ["Interlocks", "Safety"], line: 7 }] },
      } });
      if (!prepared.ok) return [prepared];
      return Promise.all([
        window.desktop.glass({ ...link, note: lock }),
        window.desktop.glass({ ...link, note: outside, front: "Outside question" }),
        (async () => {
          const card = await window.desktop.readingStore(index, { action: "put", item: { id: "reading-card", type: "card", front: readingCue, back: "Different water levels." } });
          const answer = await window.desktop.readingStore(index, { action: "put", owner: index, item: { id: "reading-answer", type: "answer", cardId: "reading-card", rating: 1 } });
          return { ok: card.ok && answer.ok, error: card.error ?? answer.error };
        })(),
      ]);
    }, { index: INDEX, lock: LOCK, outside: OUTSIDE, fsrsCue, readingCue, warning });
    for (const [index, reply] of seeded.entries()) assert.ok(reply.ok, `fixture ${index + 1}: ${reply.error}`);
    await page.reload();
    await expect(rich(page).getByRole("heading", { name: "Course overview" })).toBeVisible();
    await expect(page.getByRole("button", { name: OUTSIDE, exact: true })).toBeVisible();
    await rich(page).press("ControlOrMeta+End");
    await page.keyboard.insertText(" The keeper logs rings.");
    await expect(rich(page)).toContainText("The keeper logs rings.");
    const reviewLog = path.join(folder, ".omarkie", "store.jsonl");
    const reviewsBefore = await readFile(reviewLog, "utf8");
    const fsrsBefore = await page.evaluate(note => window.desktop.glass({ action: "srs-note", note }), LOCK);

    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      if (scheme === "light") await watchWork(page);
      await open();
      await expect(sheet.getByText(t("Notes folded: {{done}} / {{count}}", { done: 20, count: 21 }), { exact: true })).toBeVisible();
      await expect(weak.getByRole("link", { name: new RegExp(readingCue.replace("?", "\\?")) })).toBeVisible();
      await expect(weak.getByRole("link")).toHaveCount(3);
      if (scheme === "light") assertWorkBudget({ work: [], minimum: 0, longTasks: (await readWork(page)).longTasks, gesture: "course sheet open" });
      const draft = table.getByRole("link", { name: /keeper logs rings/ });
      for (let n = 0; n < 2 && !await draft.count(); n++) await sheet.getByRole("button", { name: t("Next"), exact: true }).first().press("Enter");
      await expect(draft).toBeVisible();
      await choose("Course");
      await loaded(18);
      await expect(weak.getByRole("link")).toHaveCount(1);
      await expect(weak.getByRole("link")).toContainText(fsrsCue);
      await expect(table.getByRole("cell").filter({ hasNot: page.getByRole("link") })).toHaveCount(0);
      if (language === "es" && scheme === "light") {
        await page.evaluate(axe.source);
        const rules = await sheet.evaluate(async node => (await axe.run(node, { runOnly: ["color-contrast"] })).violations.map(
          ({ nodes }) => nodes.flatMap(({ target }) => target)).flat());
        assert.deepEqual(rules, [], "UiFoldStudy:D11 light Course metadata, cells and pager pass AA");
      }
      const nextPage = sheet.getByRole("region", { name: t("High yield"), exact: true })
        .getByRole("button", { name: t("Next"), exact: true });
      await expect(nextPage).toBeEnabled();
      await nextPage.focus();
      await expect(nextPage).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(sheet.getByText(t("Page {{page}} of {{pages}}", { page: 2, pages: 2 }), { exact: true })).toBeVisible();
      const excerpt = table.getByRole("link", { name: new RegExp(warning.replaceAll(".", "\\.")) });
      await expect(excerpt).toHaveAttribute("href", `omarkie://open?${new URLSearchParams({ note: LOCK, line: "7" })}`);
      await choose("Course/Locks");
      await loaded(1);
      await expect(weak.getByRole("link")).toContainText(fsrsCue);
      await capture("sheet", scheme);
      await choose("Course Extra");
      await loaded(1);
      await expect(weak.getByRole("link")).toContainText("Outside question");
      await choose("Unreadable");
      await expect(table.getByRole("link", { name: t("Note unavailable"), exact: true })).toBeVisible();
      await expect(weak.getByText(t("No missed card reviews in this folder."), { exact: true })).toBeVisible();
      await capture("partial", scheme);
      await choose("Empty");
      await expect(sheet.getByText(t("No Markdown notes in this folder."), { exact: true })).toBeVisible();
      await capture("empty", scheme);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    await open();
    await choose("Course/Locks");
    await loaded(1);
    const target = table.getByRole("link").filter({ hasText: warning });
    await target.focus();
    await expect(target).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveCount(0);
    await expect(rich(page).getByRole("heading", { name: "Interlocks", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("[data-cid]")?.textContent)).toContain(warning);
    assert.equal(await readFile(path.join(folder, INDEX), "utf8"), INTRO);
    assert.equal(await readFile(path.join(folder, LOCK), "utf8"), interlock);
    assert.equal(await readFile(reviewLog, "utf8"), reviewsBefore);
    assert.deepEqual(await page.evaluate(note => window.desktop.glass({ action: "srs-note", note }), LOCK), fsrsBefore);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log("PASS: course folder, keyboard source jumps, both review stores, read-only offline sheet and EN/ES light/dark states.");
