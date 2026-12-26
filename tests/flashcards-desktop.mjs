import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { deckMagnet } from "../shared/deck-magnet.mjs";
import { cardId, cockpitCards, parseStudyText, studySummary } from "../shared/srs-core.mjs";
import { openCards as pressCards, openView, studyBar } from "./shell-views.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-flashcards-"));
const vault = path.join(home, "vault"), file = path.join(vault, "facts.md"), sidecar = path.join(vault, ".omarkie");
const source = "# Facts\r\n\r\n" + ["helium", "neon", "argon", "krypton", "xenon", "radon"]
  .map((element, index) => `Noble gas ${index + 1}: ==${element}==.\r\n\r\n`).join("")
  + "Select this passage to make one more card.\r\n\r\nThe first canary was yellow.\r\n";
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
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    await expect(rail).toBeVisible();
  }
  async function openCards() {
    await pressCards(page);
    await expect(cards.getByText(/Cards in this note:/)).toBeVisible();
  }
  await expect(rich.getByRole("heading", { name: "Facts" })).toBeVisible();
  requests.length = 0;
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
  await openView(page, "study");
  await expect(page.locator("[data-srs-open]:visible")).toHaveAttribute("data-srs-count", "6");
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

  // Edit a saved card: the new question and answer show in the list and land in the journal under the same id.
  const helium = saved[1], editForm = cards.locator("form.flashcard-edit-form");
  await cards.locator(`[data-card-edit="${helium.id}"]`).evaluate(button => button.closest("details").open = true);
  await cards.locator(`[data-card-edit="${helium.id}"]`).click();
  await expect(editForm.getByRole("textbox", { name: "Answer", exact: true })).toHaveValue(helium.back);
  await editForm.getByRole("textbox", { name: "Question", exact: true }).fill("Which noble gas comes first?");
  await editForm.getByRole("textbox", { name: "Answer", exact: true }).fill("helium (He)");
  await editForm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editForm).toHaveCount(0);
  await expect(cards.locator(".flashcard-list summary").filter({ hasText: "Which noble gas comes first?" })).toHaveCount(1);
  await expect.poll(async () => (await journal()).findLast(entry => entry.id === helium.id)).toMatchObject({ front: "Which noble gas comes first?", back: "helium (He)" });
  saved[1] = (await journal()).findLast(entry => entry.id === helium.id);

  // An older app already rated the last card 5 on the SM-2 deck: the one queue keeps that answer as an FSRS review.
  const legacy = { id: "legacy-answer", type: "answer", cardId: saved.at(-1).id, rating: 5, document: "facts.md", at: new Date(Date.now() - 60_000).toISOString() };
  await appendFile(path.join(sidecar, "store.jsonl"), JSON.stringify({ v: 1, entry: legacy }) + "\n");

  // Q8: an open Repaso popover gives way to Test me. Q4: the page under the card neither keeps the selection nor shows the answer.
  const repaso = page.locator(".srs-panel");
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
  await page.keyboard.press("4");
  await expect(reveal).toBeFocused();
  await expect(study).toContainText("Rated: 0 ·");
  const goodGrade = study.getByRole("button", { name: "3 · Good", exact: true });
  await page.keyboard.press("Enter");
  await expect(study).toContainText(saved[0].back);
  await expect.poll(veil).toBe("none");
  // One queue: Test me grades the deck in FSRS, the queue Repaso and the cockpit count. Keys 1-4 grade; 0 and 5 do nothing.
  // Space twice must not record "Again": after the reveal it lands on Good, as in the Review queue.
  await expect(goodGrade).toBeFocused();
  for (const key of ["0", "5"]) await page.keyboard.press(key);
  await expect(study).toContainText("Rated: 0 ·");
  await page.keyboard.press("1");
  await expect(study).toContainText(/Rated: 1 · Remaining: 5 · Next: \d+ min/);
  for (let n = 0; n < saved.length - 1; n++) {
    await reveal.click();
    await study.getByRole("button", { name: "4 · Easy", exact: true }).click();
  }
  await expect(study).toContainText("Review complete.");
  await expect(study).toContainText(/Next: \d+ (h|d)/);
  assert.equal((await journal()).filter(entry => entry.type === "answer").length, 1, "grades go to the FSRS queue, not the deck journal");
  const queue = parseStudyText(await readFile(path.join(sidecar, "study.jsonl"), "utf8"));
  assert.equal(queue.cards.size, saved.length);
  assert.deepEqual(queue.reviews.map(review => review.rating), ["easy", "again", ...Array(saved.length - 1).fill("easy")]);
  assert.equal(queue.reviews[0].id, cardId(queue.cards.values().next().value.noteId, deckMagnet(saved.at(-1).id)));
  assert.equal(queue.reviews.at(-1).id, queue.reviews[1].id);
  assert.equal(studySummary(queue, Date.now()).due, 0);
  assert.equal(cockpitCards(queue, Date.now()).due.length, 0);
  assert.equal(await readFile(file, "utf8"), source);
  await study.getByRole("button", { name: "Back to cards", exact: true }).click();
  await closeCards.click();
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Facts" })).toBeVisible();
  await expect(rail).toBeVisible();
  await openCards();
  await cards.getByRole("button", { name: "Test me", exact: true }).click();
  await expect(study).toContainText("No new or due cards in this vault.");
  await study.getByRole("button", { name: "Back to cards", exact: true }).click();
  const readingBefore = await journal();
  const block = "The first canary was yellow.";
  const stickyAnswers = ["Canaries are finches.", "Not all canaries are yellow.", "This exceeds the note's card limit."];
  await page.evaluate(async ({ block, stickyAnswers }) => {
    const put = async (item, request) => {
      const reply = await request;
      if (!reply.ok) throw new Error(`${item}: ${reply.error}`);
    };
    for (const [quote, text, line, deleted] of [
      ["canary", block, 17, false],
      ["radon", "Noble gas 6: ==radon==.", 13, false],
      ["yellow", block, 17, true],
    ]) {
      await put(quote, window.desktop.readingStore("fixture", { action: "put", item: {
        id: `mark-${quote}`, type: "mark", sheet: "highlights", anchor: { quote, block: text, headings: ["Facts"], line },
        start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, colour: "amber", deleted,
      } }));
    }
    for (const [index, text] of ["  ", ...stickyAnswers].entries()) {
      await put(text, window.desktop.glass({ action: "add", note: "facts.md", magnet: `m-card-sticky-${index}`,
        fields: { kind: "sticky", text, anchor: { landmarks: [{ kind: "block", block, headings: ["Facts"], line: 17 }] } },
      }));
    }
  }, { block, stickyAnswers });
  await closeCards.click();
  await openCards();
  const makeCards = cards.getByRole("button", { name: "Make cards from highlights and notes", exact: true });
  const answerBoxes = cards.getByRole("textbox", { name: "Answer", exact: true });
  const draftAnswers = () => answerBoxes.evaluateAll(boxes => boxes.map(box => box.value));
  await makeCards.click();
  await expect(answerBoxes).toHaveCount(4);
  assert.deepEqual(await draftAnswers(), ["radon", "canary", ...stickyAnswers.slice(0, 2)]);
  await expect(cards.getByRole("textbox", { name: "Question", exact: true }).nth(2)).toHaveValue(block);
  assert.deepEqual((await journal()).filter(entry => entry.type !== "mark"), readingBefore);
  for (const number of [1, 4]) await cards.getByRole("checkbox", { name: `Card ${number}`, exact: true }).uncheck();
  await cards.getByRole("button", { name: "Save selected cards", exact: true }).click();
  await expect(cards).toContainText("Cards in this note: 8 / 10");
  await makeCards.click();
  await expect(answerBoxes).toHaveCount(2);
  assert.deepEqual(await draftAnswers(), ["radon", stickyAnswers[1]]);
  // Typed text survives Escape, the panel's x and a tab switch; only Cancel or Save clears it.
  await cards.getByRole("button", { name: "Cancel", exact: true }).click();
  const typedQuestion = cards.getByRole("textbox", { name: "Question", exact: true });
  await cards.getByRole("button", { name: "New card", exact: true }).click();
  await typedQuestion.fill("A half-written question");
  await page.keyboard.press("Escape");
  await expect(cards).toHaveCount(0);
  await pressCards(page);
  await expect(typedQuestion).toHaveValue("A half-written question");
  await closeCards.click();
  await pressCards(page);
  await expect(typedQuestion).toHaveValue("A half-written question");
  await cards.getByRole("button", { name: "Cancel", exact: true }).click();
  const first = cards.locator("[data-card-edit]").first();
  await first.evaluate(button => button.closest("details").open = true);
  await first.click();
  await editForm.getByRole("textbox", { name: "Question", exact: true }).fill("A half-finished edit");
  await cards.getByRole("button", { name: "Mimic exam", exact: true }).click();
  const exam = cards.getByRole("textbox", { name: "Paste past exam questions", exact: true });
  await exam.fill("1. A pasted exam question");
  await exam.press("Escape");
  await expect(cards).toHaveCount(0);
  await openCards();
  await expect(editForm.getByRole("textbox", { name: "Question", exact: true })).toHaveValue("A half-finished edit");
  await expect(exam).toHaveValue("1. A pasted exam question");
  await cards.locator(".mimic-exam-form").getByRole("button", { name: "Cancel", exact: true }).click();
  await editForm.getByRole("button", { name: "Cancel", exact: true }).click();

  const newCard = cards.getByRole("button", { name: "New card", exact: true });
  const saveDrafts = cards.getByRole("button", { name: "Save selected cards", exact: true });
  async function addCard(text) {
    await newCard.click();
    await typedQuestion.fill(text);
    await cards.getByRole("textbox", { name: "Answer", exact: true }).fill(text);
  }

  // A slow disk: the save's reply is held, so Escape lands while the card is still being saved. Neither the panel nor the
  // Study bar behind it closes, from where pressing Save left the focus or from the panel itself.
  await app.evaluate(({ ipcMain }) => {
    const channel = "document:readingStore", original = ipcMain._invokeHandlers.get(channel);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.releaseCardSave = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, original); release(); };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, id, request) => {
      const value = await original(event, id, request);
      if (request?.action === "put") await gate;
      return value;
    });
  });
  const saving = cards.locator('[aria-busy="true"]');
  await addCard("Saved on a slow disk");
  await saveDrafts.focus();
  await page.keyboard.press("Enter");
  await expect(saving).toBeVisible();
  for (const escape of [() => page.keyboard.press("Escape"), () => cards.press("Escape")]) {
    await escape();
    await expect(studyBar(page)).toBeVisible();
    await expect(saving).toBeVisible();
  }
  await app.evaluate(() => globalThis.releaseCardSave());
  await expect(cards).toContainText("Cards in this note: 9 / 10");
  await expect(saving).toHaveCount(0);
  // The save is over: the same key, with no click in between, closes the panel alone.
  await page.keyboard.press("Escape");
  await expect(cards).toHaveCount(0);
  await expect(studyBar(page)).toBeVisible();
  await openCards();

  // Delete and Delete all can be undone, and the same cards come back.
  const ids = () => cards.locator("[data-card-remove]").evaluateAll(buttons => buttons.map(button => button.dataset.cardRemove));
  const before = await ids(), deleted = cards.locator("[data-study-removed]"), undo = cards.locator("[data-study-restore]");
  const remove = cards.locator(`[data-card-remove="${before[0]}"]`);
  await remove.evaluate(button => button.closest("details").open = true);
  await remove.click();
  await expect(deleted).toContainText("1 card deleted.");
  await undo.click();
  await expect(deleted).toHaveCount(0);
  assert.deepEqual(await ids(), before);
  const removeAll = cards.locator("[data-delete-all-cards]");
  await removeAll.click();
  await removeAll.click();
  await expect(deleted).toContainText(`${before.length} cards deleted.`);
  await expect(cards.locator("[data-card-remove]")).toHaveCount(0);
  await undo.click();
  await expect(cards.locator("[data-card-remove]")).toHaveCount(before.length);
  assert.deepEqual(await ids(), before);

  // Undo always gives the card back, even past the limit; the next card is then refused, with the reason.
  const count = () => cards.locator("[data-card-remove]").count();
  async function deleteOne() {
    const button = cards.locator("[data-card-remove]").first();
    await button.evaluate(button => button.closest("details").open = true);
    await button.click();
    await expect(deleted).toBeVisible();
  }
  for (let next = before.length + 1; next <= 10; next++) {
    await addCard(`Filler ${next}`);
    await saveDrafts.click();
    await expect.poll(count).toBe(next);
  }
  await deleteOne();
  await addCard("One too many");
  await undo.click();
  await saveDrafts.click();
  await expect(cards.getByRole("alert")).toHaveText("A note holds at most 10 cards; this one has 10. Untick or delete some first.");
  await expect(typedQuestion).toHaveValue("One too many");
  await cards.getByRole("button", { name: "Cancel", exact: true }).click();
  await deleteOne();
  await addCard("Takes the free place");
  await saveDrafts.click();
  await expect.poll(count).toBe(10);
  await undo.click();
  await expect.poll(count).toBe(11);
  await expect(cards.getByText("A note holds at most 10 cards; this one has 11. Untick or delete some first.", { exact: true })).toBeVisible();
  await expect(newCard).toBeDisabled();

  // A card scheduled by Recall is counted here, with the way to it.
  await page.evaluate(async () => {
    const reply = await window.desktop.glass({ action: "srs-card", note: "facts.md", magnet: "recall-fixture", front: "Which gas?", back: "helium", source: "estudio:recall" });
    if (!reply.ok) throw new Error(reply.error);
    window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  });
  await expect(cards.locator("[data-study-scheduled]")).toContainText("Plus 1 scheduled card from Incremental reading or Recall.");
  await cards.getByRole("button", { name: "Open Review", exact: true }).click();
  await expect(repaso).toBeVisible();
  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(errors, []);
  console.log("PASS: lazy flashcards, Study and Glass drafts, one FSRS queue, durable grades, unchanged Markdown");
} finally { await closeElectron(app); }

// Typed study text survives a killed app and follows a rename, until Cancel.
const fresh = await mkdtemp(path.join(os.tmpdir(), "omarkie-flashcards-kept-")), notes = path.join(fresh, "vault"), kept = path.join(notes, "kept.md");
await mkdir(notes);
await writeFile(kept, "# Kept\n\nSome text.\n");
await writeFile(path.join(fresh, "session.json"), JSON.stringify({ version: 1, activeId: "kept", folder: notes, documents: [{ id: "kept", path: kept, name: "kept.md", content: "# Kept\n\nSome text.\n", savedContent: "# Kept\n\nSome text.\n", diskHash: createHash("sha256").update("# Kept\n\nSome text.\n").digest("hex"), lineEnding: "\n" }] }));
const freshEnv = { ...env, OMARKIE_DATA_DIR: fresh };
let second, page;
async function start() {
  second = await electron.launch({ args: [process.cwd(), ...headlessArguments], env: freshEnv });
  page = await second.firstWindow();
  await second.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  const panel = page.getByRole("complementary", { name: "Study cards", exact: true });
  await openView(page, "layers");
  const layers = page.getByRole("region", { name: "Layers", exact: true }).or(page.getByRole("group", { name: "Layers", exact: true }));
  await expect(layers).toBeVisible();
  await pressCards(page);
  await expect(panel).toBeVisible();
  return panel;
}
const onDisk = () => readFile(path.join(fresh, "kept-drafts.json"), "utf8").catch(() => "");
async function kill(text) {
  await expect.poll(onDisk).toContain(text);
  const exited = new Promise(resolve => second.process().once("exit", resolve));
  second.process().kill("SIGKILL");
  await exited;
}
try {
  let panel = await start();
  const typed = () => panel.getByRole("textbox", { name: "Question", exact: true });
  await panel.getByRole("button", { name: "New card", exact: true }).click();
  await typed().fill("Typed before the app died");
  await kill("Typed before the app died");
  panel = await start();
  await expect(typed()).toHaveValue("Typed before the app died");
  await page.evaluate(async file => {
    const reply = await window.desktop.fileOperation({ action: "rename", path: file, name: "renamed.md" });
    if (!reply.ok) throw new Error(reply.error);
  }, kept);
  await expect.poll(onDisk).toContain("renamed.md");
  // A rename closes the panel: open it again.
  if (!await panel.isVisible()) await pressCards(page);
  await expect(typed()).toHaveValue("Typed before the app died");
  await closeElectron(second);
  panel = await start();
  await expect(typed()).toHaveValue("Typed before the app died");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(onDisk).not.toContain("Typed before the app died");
  await closeElectron(second);
  panel = await start();
  await expect(panel.getByText(/Cards in this note:/)).toBeVisible();
  await expect(typed()).toHaveCount(0);
  console.log("PASS: typed study text survives a killed app and a rename; Cancel drops it");
} finally { await closeElectron(second).catch(() => {}); }
