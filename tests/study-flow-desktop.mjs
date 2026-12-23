import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { closeElectron, openGlassFromSaved } from "./desktop-window.mjs";
import { openView } from "./shell-views.mjs";
import { launch, learning, rich } from "./fold-desktop.mjs";

// OM-203: one Study flow, Make → Quiz → Grade → Review, on every face: the Study panel, Exam on the page, the cockpit.
const facts = "# Facts\n\n## Cells\n\nThe ==mitochondria== is the powerhouse of the cell.\n\nThe ==ribosome== builds proteins from amino acids.\n";
const requests = [];
const steps = scope => scope.locator("[data-study-steps]").first();

{
  const { app, page, t, errors } = await launch("en", { "facts.md": facts });
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  try {
    await expect(rich(page).getByRole("heading", { name: "Facts", exact: true })).toBeVisible();
    await learning(page, t);
    await openView(page, "study");
    const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
    const study = page.getByRole("complementary", { name: "Test me", exact: true });
    const door = page.locator("[data-study-open]:visible").first();
    assert.match(await door.getAttribute("title") ?? "", /Make → Quiz → Grade → Review/);
    await door.focus();
    await page.keyboard.press("Enter");

    // Empty note: one plain empty state, one primary button, and the flow sits on Make.
    const empty = cards.locator("[data-study-empty]");
    await expect(empty).toContainText("Nothing to quiz yet.");
    await expect(steps(cards)).toHaveAttribute("data-study-steps", "make");
    for (const [step, tip] of [["make", /^Make: /], ["quiz", /^Quiz: /], ["grade", /^Grade: /], ["review", /^Review: /]])
      assert.match(await cards.locator(`[data-study-step="${step}"]`).getAttribute("title") ?? "", tip);
    await expect(cards.locator('[data-study-step="make"]')).toHaveAttribute("aria-current", "step");

    // The "?" says what Study does, what it needs and who does the work; Escape closes it.
    const help = cards.getByRole("button", { name: "How Study works", exact: true });
    await help.click();
    const note = cards.getByRole("note");
    await expect(note).toContainText("Needs questions or cards on this note.");
    await expect(note.locator("[data-help-who]")).toContainText("offline");
    await help.focus();
    await page.keyboard.press("Escape");
    await expect(note).toHaveCount(0);
    await expect(cards).toBeVisible();

    const generate = cards.locator("[data-study-generate]");
    assert.match(await generate.getAttribute("title") ?? "", /Undo removes them/);

    // One click: offline questions saved as cards, the Quiz opens on them.
    async function quizAll() {
      const reveal = study.getByRole("button", { name: "Show answer", exact: true });
      for (let turn = 0; turn < 12 && await reveal.isVisible().catch(() => false); turn++) {
        await expect(steps(study)).toHaveAttribute("data-study-steps", "quiz");
        await reveal.focus();
        await page.keyboard.press("Space");
        await expect(steps(study)).toHaveAttribute("data-study-steps", "grade");
        await page.keyboard.press("4");
        await expect(study.getByRole("button", { name: "4 · Easy", exact: true })).toHaveCount(0);
      }
      await expect(steps(study)).toHaveAttribute("data-study-steps", "review");
    }
    await generate.click();
    await expect(study).toBeVisible();
    await expect(study.locator("[data-study-made]")).toHaveAttribute("data-study-made", "2");
    await quizAll();

    // Review: what was just graded, each with its next date from the one review queue.
    const graded = study.getByRole("list", { name: "Graded just now", exact: true });
    await expect(graded.getByRole("listitem")).toHaveCount(2);
    for (const item of await graded.getByRole("listitem").all()) await expect(item).toContainText("Next:");

    // Undo removes the batch: back to the empty state, no cards left on the note.
    const undo = study.locator("[data-study-undo]");
    assert.match(await undo.getAttribute("title") ?? "", /^Undo: /);
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(cards.locator("[data-study-empty]")).toBeVisible();
    await expect(cards).toContainText("Cards in this note: 0 / 10");

    // Make again, then the cockpit counts them from the one queue and every number opens where it is made.
    await cards.locator("[data-study-generate]").click();
    await expect(study.locator("[data-study-made]")).toHaveAttribute("data-study-made", "2");
    await study.getByRole("button", { name: "Close Test me", exact: true }).click();
    await expect(study).toHaveCount(0);
    const toggle = page.getByRole("button", { name: t("Study cockpit"), exact: true });
    const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
    await toggle.focus();
    await page.keyboard.press("Enter");
    const flow = cockpit.locator("[data-cockpit-flow]");
    await expect(flow.locator('[data-study-step="make"]')).toHaveAttribute("aria-label", "Make: 2");
    await expect(flow.locator('[data-study-step="quiz"]')).toHaveAttribute("aria-label", "Quiz: 2");
    assert.match(await flow.locator('[data-study-step="make"]').getAttribute("title") ?? "", /2 cards in the review queue/);
    await expect(cockpit.getByRole("button", { name: t("How {{feature}} works", { feature: t("Study cockpit") }), exact: true })).toBeVisible();
    const strip = cockpit.locator("[data-cockpit-note]");
    for (const key of ["layers", "fold", "drafts", "media", "board"]) {
      const count = strip.locator(`[data-cockpit-count="${key}"]`);
      await expect(count).toBeEnabled();
      assert.ok((await count.getAttribute("title"))?.length, `${key} count has a tooltip`);
    }
    await expect(strip.locator('[data-cockpit-count="fold"]')).toHaveAttribute("aria-label", /^Unread in Fold: \d+$/);

    // Quiz with cards due starts the inline review; Make opens the Study panel.
    await flow.locator('[data-study-step="quiz"]').click();
    const inline = cockpit.locator("[data-srs-panel]");
    await expect(inline).toBeVisible();
    await expect(inline.locator("[data-study-steps]")).toHaveAttribute("data-study-steps", "quiz");
    await inline.locator("[data-srs-close]").first().click();
    await expect(flow).toBeVisible();
    await flow.locator('[data-study-step="make"]').click();
    await expect(cockpit).toHaveCount(0);
    await expect(cards).toBeVisible();

    // Fold count opens Fold.
    await toggle.focus();
    await page.keyboard.press("Enter");
    await strip.locator('[data-cockpit-count="fold"]').click();
    await expect(cockpit).toHaveCount(0);
    await expect(page.locator(".fold-view")).toBeAttached();
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

// An ordinary note with nothing marked: Make, Quiz, Grade and Review all work, in the note's own words.
{
  const { app, page, t, errors } = await launch("en", { "plain.md": "# Cells\n\nCells are the smallest living units.\n\n## Division\n\nOne cell splits into two equal cells.\n\n## Written\n\nQ: What splits?\nA: A cell.\n" });
  try {
    await expect(rich(page).getByRole("heading", { name: "Cells", exact: true })).toBeVisible();
    await learning(page, t);
    await openView(page, "study");
    await page.locator("[data-study-open]:visible").first().press("Enter");
    const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
    const quiz = page.getByRole("complementary", { name: "Test me", exact: true });
    // The one main button reads as a button, and each "?" stays a small circle.
    const look = await cards.locator("[data-study-generate]").evaluate(button => {
      const style = getComputedStyle(button);
      return { filled: style.backgroundColor !== getComputedStyle(button.parentElement).backgroundColor, border: style.borderTopStyle, cursor: style.cursor };
    });
    assert.deepEqual(look, { filled: true, border: "solid", cursor: "pointer" });
    const circles = await cards.locator(".dialog-actions .help-button").evaluateAll(buttons => buttons.map(button => [button.offsetWidth, button.offsetHeight]));
    assert.deepEqual(circles, [[18, 18], [18, 18]]);
    await cards.locator("[data-study-generate]").click();
    await expect(quiz.locator("[data-study-made]")).toHaveAttribute("data-study-made", "3");
    const answers = [];
    for (let at = 0; at < 3; at++) {
      await quiz.getByRole("button", { name: t("显示答案"), exact: true }).click();
      answers.push(await quiz.locator(".recall-back p").innerText());
      await quiz.locator(".recall-grades button").nth(2).click();
    }
    assert.deepEqual(answers.sort(), ["A cell.", "Cells are the smallest living units.", "One cell splits into two equal cells."]);
    await expect(quiz.locator(".study-graded li")).toHaveCount(3);
    await quiz.getByRole("button", { name: t("返回卡片"), exact: true }).click();
    await cards.locator("[data-generate-questions]").click();
    await expect(cards.getByRole("alert")).toHaveText("No new questions: this note's questions are already cards.");
    // Nothing left to make: the page says so and offers no Save.
    await cards.getByRole("button", { name: t("从高亮和笔记生成卡片"), exact: true }).click();
    await expect(cards.getByText(t("没有可用的新高亮或页边笔记。"), { exact: true })).toBeVisible();
    await expect(cards.locator(".flashcard-draft-actions button")).toHaveCount(1);
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

// Exam on an empty page says what it needs and makes it in one click: the Study panel opens and Make runs.
{
  const { app, page, t, errors } = await launch("en", { "blank.md": "# Blank\n" });
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  try {
    await expect(rich(page).getByRole("heading", { name: "Blank", exact: true })).toBeVisible();
    await learning(page, t);
    await openView(page, "study");
    await expect.poll(() => page.evaluate(() => window.desktop.glass({ action: "concepts" }).then(() => true, () => false)), { timeout: 20_000 }).toBe(true);
    await rich(page).click({ position: { x: 4, y: 4 } });
    await openGlassFromSaved(page);
    await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
    await page.locator("[data-exam-toggle]").click();
    const exam = page.locator('[data-exam-panel="empty"]');
    await expect(exam.locator("[data-study-steps]")).toHaveAttribute("data-study-steps", "make");
    // A wrapped steps strip never starts a line with a lone "→": the arrow trails its step.
    const wrap = await exam.locator("[data-study-steps]").evaluate(strip => {
      strip.style.maxWidth = "220px";
      const items = [...strip.querySelectorAll(":scope > li")];
      const arrow = (li, side) => getComputedStyle(li, side).content.includes("→");
      const lines = items.filter((li, index) => index && li.offsetTop > items[index - 1].offsetTop);
      const result = { lines: lines.length, arrows: items.filter(li => arrow(li, "::before") || arrow(li, "::after")).length,
        leading: lines.filter(li => arrow(li, "::before")).length, trailing: items.at(-1) && arrow(items.at(-1), "::after") };
      strip.style.maxWidth = "";
      return result;
    });
    assert.ok(wrap.lines > 0, `the narrow strip wraps (${JSON.stringify(wrap)})`);
    assert.deepEqual({ leading: wrap.leading, trailing: wrap.trailing, arrows: wrap.arrows }, { leading: 0, trailing: false, arrows: 3 }, "arrows sit between steps, never at a line start");
    const generate = exam.locator("[data-exam-generate]");
    assert.match(await generate.getAttribute("title") ?? "", /offline/);
    await generate.click();
    const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
    await expect(cards.getByRole("alert")).toHaveText("No questions found in this note. Add some text, a highlight or a Q:/A: line first.");
    await expect(cards.locator("[data-study-empty]")).toBeVisible();
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}

assert.deepEqual(requests, [], "Study flow makes no HTTP requests");
console.log("PASS: one Study flow (Make → Quiz → Grade → Review): empty state, offline Make, keyboard Quiz/Grade, graded dates, Undo, Exam door, cockpit counts open where made, no HTTP");
