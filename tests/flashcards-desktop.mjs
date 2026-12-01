import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect } from "playwright/test";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-flashcards-"));
const vault = path.join(home, "vault"), file = path.join(vault, "facts.md"), sidecar = path.join(vault, ".omarkie");
const source = "# Facts\r\n\r\n" + ["helium", "neon", "argon", "krypton", "xenon", "radon"]
  .map((element, index) => `Noble gas ${index + 1}: ==${element}==.\r\n\r\n`).join("") + "Select this passage to make one more card.\r\n";
await mkdir(vault);
await writeFile(file, source);
const record = { id: "fixture", path: file, name: "facts.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\r\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), requests = [], errors = [];
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  page.on("request", request => requests.push(request.url()));
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const rail = page.getByRole("region", { name: "Layers", exact: true })
    .or(page.getByRole("group", { name: "Layers", exact: true }));
  const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
  const study = page.getByRole("complementary", { name: "Test me", exact: true });
  const reveal = study.getByRole("button", { name: "Show answer", exact: true });
  const closeCards = cards.getByRole("button", { name: "Close Study cards", exact: true });
  const journal = () => readFile(path.join(sidecar, "store.jsonl"), "utf8").then(text => text.trim().split("\n").map(row => JSON.parse(row).entry));
  async function openRail() {
    await page.getByRole("button", { name: "Learning mode", exact: true }).click();
    await expect(rail).toBeVisible();
  }
  async function openCards() {
    const compact = rail.getByRole("button", { name: "Layers", exact: true }).and(page.locator('[aria-expanded="false"]'));
    if (await compact.isVisible()) await compact.click();
    await rail.getByRole("button", { name: "Study cards", exact: true }).click();
    await expect(cards.getByText(/Cards in this note:/)).toBeVisible();
  }
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Facts" })).toBeVisible();
  await openRail();
  assert.ok(!requests.some(url => /\/Flashcards-/.test(url)), "Learning mode must not load the flashcard implementation until requested");
  const excerpt = "Select this passage to make one more card.";
  await rich.getByText(excerpt, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  await page.getByRole("group", { name: "Selection actions", exact: true }).getByRole("button", { name: "Make it a card", exact: true }).click();
  await expect(cards.getByRole("textbox", { name: "Answer", exact: true })).toHaveValue(excerpt);
  // Q16: a lone draft has no pick box, and a long question grows its box instead of clipping behind its own scrollbar.
  await expect(cards.getByRole("checkbox")).toHaveCount(0);
  const question = cards.getByRole("textbox", { name: "Question", exact: true });
  await question.fill("Which passage, read slowly and aloud, makes one more card for the noble gases? ".repeat(5).trim());
  assert.ok(await question.evaluate(box => box.scrollHeight <= box.clientHeight + 1 && box.clientHeight > 80), "question box clips its text");
  assert.ok(requests.some(url => /\/Flashcards-/.test(url)));
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  await cards.getByRole("button", { name: "Save selected cards", exact: true }).click();
  await expect(cards).toContainText("Cards in this note: 1 / 10");
  await cards.getByRole("button", { name: "Make cards from highlights and notes", exact: true }).click();
  await expect(cards.getByRole("textbox", { name: "Answer", exact: true })).toHaveCount(6);
  await expect(cards.getByRole("textbox", { name: "Answer", exact: true }).first()).toHaveValue("helium");
  await cards.getByRole("checkbox", { name: "Card 6", exact: true }).uncheck();
  await cards.getByRole("button", { name: "Save selected cards", exact: true }).click();
  await expect(cards).toContainText("Cards in this note: 6 / 10");
  const saved = await journal();
  assert.deepEqual(saved.map(entry => entry.back), [excerpt, "helium", "neon", "argon", "krypton", "xenon"]);
  assert.ok(saved.every(entry => entry.document === "facts.md" && entry.anchor.hash));

  // Quick review: every saved card with its answer, keyboard-walkable, nothing written.
  const quick = cards.getByRole("button", { name: "Quick review", exact: true });
  await quick.click();
  await expect(quick).toHaveAttribute("aria-pressed", "true");
  const quickItems = cards.locator("[data-quick-review-item]");
  await expect(quickItems).toHaveCount(6);
  assert.deepEqual(await quickItems.locator(".quick-review-answer").allTextContents(), saved.map(entry => entry.back));
  await expect(quickItems.first()).toBeFocused();
  await page.keyboard.press("j");
  await expect(quickItems.nth(1)).toBeFocused();
  await quick.click();
  await expect(quickItems).toHaveCount(0);
  assert.deepEqual(await journal(), saved);

  // Q8: an open Repaso popover gives way to Test me. Q4: the page under the card neither keeps the selection nor shows the answer.
  const repaso = page.locator("aside.srs-panel");
  await page.locator("[data-srs-open]:visible").click();
  await expect(repaso).toBeVisible();
  await rich.getByText("Noble gas 1:", { exact: false }).selectText();
  assert.notEqual(await page.evaluate(() => getSelection().toString()), "");
  await cards.getByRole("button", { name: "Test me", exact: true }).click();
  await expect(reveal).toBeFocused();
  await expect(repaso).toHaveCount(0);
  await expect(study).not.toContainText(saved[0].back);
  assert.equal(await page.evaluate(() => getSelection().toString()), "");
  const veil = () => page.evaluate(() => getComputedStyle(document.querySelector(".writing-area > .document-editor:not([hidden])")).filter);
  await expect.poll(veil).toMatch(/blur/);
  await page.keyboard.press("5");
  await expect(reveal).toBeFocused();
  await expect(study).toContainText("Rated: 0 · Remaining: 6");
  const firstGrade = study.getByRole("button", { name: /No recall/ });
  await page.keyboard.press("Enter");
  await expect(study).toContainText(saved[0].back);
  await expect.poll(veil).toBe("none");
  for (let grade = 0; grade <= 5; grade++) {
    if (grade !== 0) await reveal.click();
    await expect(firstGrade).toBeFocused();
    await page.keyboard.press(String(grade));
    await expect(study).toContainText(`Rated: ${grade + 1} · Remaining: ${6 - Math.max(0, grade - 3)}`);
    if (grade === 0) await expect(study).toContainText("Next: 24 h");
  }
  for (let n = 0; n < 4; n++) {
    await reveal.click();
    await study.getByRole("button", { name: /Perfect recall/ }).click();
  }
  await expect(study).toContainText("Review complete.");
  await expect(study).toContainText("Next: 24 h");
  const answers = (await journal()).filter(entry => entry.type === "answer");
  assert.deepEqual(answers.map(entry => entry.rating), [0, 1, 2, 3, 4, 5, 5, 5, 5, 5]);
  assert.deepEqual(answers.slice(6).map(entry => entry.cardId), answers.slice(0, 4).map(entry => entry.cardId));
  assert.equal(await readFile(file, "utf8"), source);
  await study.getByRole("button", { name: "Back to cards", exact: true }).click();
  await closeCards.click();
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Facts" })).toBeVisible();
  await expect(rail).toBeVisible();
  await openCards();
  await cards.getByRole("button", { name: "Test me", exact: true }).click();
  await expect(study).toContainText("No new or due cards in this vault.");
  assert.deepEqual(errors, []);
  console.log("PASS: lazy flashcards, selection and highlight drafts, 0–5 keyboard grading, durable ratings, unchanged Markdown");
} finally { await app.close(); }
