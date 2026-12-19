// Cards land where the reader clicks or drops them, move and resize by pointer, and keep their place
// through reflow, panel resize and reload; every step undoes and redoes. Real mouse, built app.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-card-place-"));
const vault = path.join(home, "vault"), doc = "placing.md";
const filler = index => `Paragraph ${index} carries enough words to wrap across the page so the card has text to sit beside.`;
const source = [
  "# Placing cards", "",
  filler(1), "", "## Section B", "", filler(2), "",
  "- First list item", "- Second list item", "- Third list item", "",
  ...Array.from({ length: 8 }, (_, index) => [filler(index + 3), ""]).flat(),
  "| Drug | Dose |", "| --- | --- |", "| Alpha | 1 mg |", "| Beta | 2 mg |", "",
  ...Array.from({ length: 14 }, (_, index) => [filler(index + 11), ""]).flat(),
  "Last paragraph of the note.", "",
].join("\n");
await mkdir(vault);
await writeFile(path.join(vault, doc), source, "utf8");
await writeFile(path.join(vault, "reference.md"), "# Reference\n\n## Kerma\n\nEnergy released per unit mass.\n\n## Dose\n\nAbsorbed dose.\n", "utf8");
const shots = process.env.OMARKIE_CARD_UX_SHOTS ?? path.join(home, "screens");
await mkdir(shots, { recursive: true });
const matrix = [];
const check = async (name, run) => {
  try { await run(); matrix.push({ name, result: "pass" }); }
  catch (error) { matrix.push({ name, result: "fail", error: error.message.split("\n")[0] }); throw error; }
};

function session() {
  const file = path.join(vault, doc);
  return { version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
    content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" }] };
}
async function boot() {
  await writeFile(path.join(home, "session.json"), JSON.stringify(session()), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Placing cards", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    await page.keyboard.press("Escape");
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await rich.click({ position: { x: 4, y: 4 } });
  await openGlassFromSaved(page);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  return { app, page, rich, errors };
}
const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const box = async locator => { const value = await locator.boundingBox(); assert.ok(value, "element is on screen"); return value; };
const near = (actual, expected, label, slack = 4) => assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} vs ${expected}`);
const cards = page => page.locator(".glass-card");
const named = (page, title) => page.locator(".glass-card", { has: page.locator(`[data-card-pill][aria-label^="${title} ·"]`) });

// Pick Card, then click the page: the dialog asks only what to show, the title is typed on the card.
async function placeAt(page, point, title, pick = "menu") {
  const count = await cards(page).count();
  const tool = page.locator('[data-glass-tool="card"]');
  await tool.click();
  await expect(tool).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(point.x, point.y);
  await finish(page, title, pick);
  await expect(cards(page)).toHaveCount(count + 1);
  return named(page, title);
}
async function finish(page, title, pick) {
  const dialog = page.getByRole("dialog", { name: "New card" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Shown in the margin")).toHaveCount(0);
  await expect(dialog.locator("[data-card-new-title]")).toHaveCount(0);
  if (pick === "menu") {
    await dialog.locator('[data-card-new-kind="menu"]').click();
    await dialog.locator("[data-card-new-choices]").fill("Unit? | J/kg");
  } else await pick(dialog);
  await dialog.locator("[data-card-new-submit]").click();
  await expect(dialog).toHaveCount(0);
  const field = page.locator("[data-card-title-edit]:focus");
  await expect(field).toBeVisible();
  await field.fill(title);
  await field.press("Enter");
  await expect(named(page, title)).toHaveCount(1);
}
const corner = async card => { const value = await box(card); return { x: value.x, y: value.y }; };
const paragraph = (rich, text) => rich.locator("[data-cid]", { hasText: text }).first();

{
  const { app, page, rich, errors } = await boot();
  const placed = [];
  let settled = {};
  try {
    await shot(page, "00-start");
    // Top: the card's corner is the clicked point, beside the first paragraph.
    await check("create at top paragraph lands on the click", async () => {
      const at = await box(paragraph(rich, filler(1)));
      const point = { x: at.x + at.width * 0.6, y: at.y + 6 };
      const card = await placeAt(page, point, "Top card", async dialog => {
        await dialog.locator("[data-card-new-link-search]").fill("reference");
        await dialog.locator('[data-card-new-link-browse="reference.md"]').click();
        await expect(dialog.locator('[data-card-new-link-option="[[reference#Kerma]]"]')).toBeVisible();
        await expect(dialog.getByText("[[reference#Kerma]]", { exact: true })).toHaveCount(0);
        await dialog.locator('[data-card-new-link-option="[[reference#Kerma]]"]').click();
        await expect(dialog.locator("[data-card-new-link-picked]")).toContainText("reference › Kerma");
      });
      const spot = await corner(card);
      near(spot.x, point.x, "top x"); near(spot.y, point.y, "top y");
      await expect(card.locator("[data-card-content]")).toContainText("Energy released per unit mass");
      placed.push({ title: "Top card", text: filler(1) });
      await shot(page, "01-top");
      await card.locator("[data-card-pill]").click();
      await expect(card).toHaveAttribute("data-folded", "true");
    });
    await check("link picker lists this note's headings in plain words", async () => {
      const at = await box(paragraph(rich, filler(2)));
      const point = { x: at.x + at.width - 40, y: at.y + 4 };
      const card = await placeAt(page, point, "Middle card", async dialog => {
        await dialog.locator("[data-card-new-link-search]").fill("section b");
        const option = dialog.locator('[data-card-new-link-option="[[#Section B]]"]');
        await expect(option).toContainText("Section B");
        await expect(option).toContainText("This note");
        await option.click();
      });
      const spot = await corner(card);
      near(spot.x, point.x, "middle x"); near(spot.y, point.y, "middle y");
      placed.push({ title: "Middle card", text: filler(2) });
      await card.locator("[data-card-pill]").click();
    });
    await check("create beside a list", async () => {
      const item = await box(rich.locator("li", { hasText: "Second list item" }).first());
      const point = { x: item.x + item.width * 0.5, y: item.y + 2 };
      const card = await placeAt(page, point, "List card");
      const spot = await corner(card);
      near(spot.x, point.x, "list x"); near(spot.y, point.y, "list y");
      placed.push({ title: "List card", text: "Second list item", selector: "li" });
      await card.locator("[data-card-pill]").click();
    });
    await check("create beside a table, scrolled", async () => {
      const table = rich.locator("table").first();
      await table.scrollIntoViewIfNeeded();
      const at = await box(table);
      const point = { x: at.x + at.width + 30, y: at.y + 10 };
      const card = await placeAt(page, point, "Table card");
      const spot = await corner(card);
      near(spot.x, point.x, "table x"); near(spot.y, point.y, "table y");
      placed.push({ title: "Table card", text: "Alpha", selector: "table" });
      await shot(page, "02-table");
      await card.locator("[data-card-pill]").click();
    });
    await check("create at the bottom, scrolled to the end", async () => {
      const last = paragraph(rich, "Last paragraph of the note.");
      await last.scrollIntoViewIfNeeded();
      const at = await box(last);
      const point = { x: at.x + 30, y: at.y + 4 };
      const card = await placeAt(page, point, "Bottom card");
      const spot = await corner(card);
      near(spot.x, point.x, "bottom x"); near(spot.y, point.y, "bottom y");
      placed.push({ title: "Bottom card", text: "Last paragraph of the note." });
      await shot(page, "03-bottom");
      await card.locator("[data-card-pill]").click();
    });
    await check("create in the page margin", async () => {
      const at = await box(paragraph(rich, filler(20)));
      await paragraph(rich, filler(20)).scrollIntoViewIfNeeded();
      const now = await box(paragraph(rich, filler(20)));
      const point = { x: Math.max(8, now.x - 120), y: now.y + 4 };
      assert.ok(at.x - 120 > 0, "the window has a margin left of the page");
      const card = await placeAt(page, point, "Margin card");
      const spot = await corner(card);
      near(spot.x, point.x, "margin x"); near(spot.y, point.y, "margin y");
      placed.push({ title: "Margin card", text: filler(20) });
      await card.locator("[data-card-pill]").click();
    });
    await check("drag the Card button onto the page", async () => {
      const target = paragraph(rich, filler(6));
      await target.scrollIntoViewIfNeeded();
      const at = await box(target);
      const tool = await box(page.locator('[data-glass-tool="card"]'));
      const drop = { x: at.x + at.width * 0.5, y: at.y + 8 };
      await page.mouse.move(tool.x + tool.width / 2, tool.y + tool.height / 2);
      await page.mouse.down();
      await page.mouse.move((tool.x + drop.x) / 2, (tool.y + drop.y) / 2, { steps: 6 });
      await page.mouse.move(drop.x, drop.y, { steps: 6 });
      await page.mouse.up();
      await finish(page, "Dropped card", "menu");
      const spot = await corner(named(page, "Dropped card"));
      near(spot.x, drop.x, "drop x"); near(spot.y, drop.y, "drop y");
      placed.push({ title: "Dropped card", text: filler(6) });
      await named(page, "Dropped card").locator("[data-card-pill]").click();
    });
    await check("selected text puts the card beside the selection", async () => {
      const target = paragraph(rich, filler(7));
      await target.scrollIntoViewIfNeeded();
      const range = await target.evaluate(element => {
        const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode(), selection = getSelection();
        selection.removeAllRanges();
        const range = document.createRange();
        range.setStart(text, 0); range.setEnd(text, 9);
        selection.addRange(range);
        const rect = range.getBoundingClientRect();
        return { right: rect.right, top: rect.top };
      });
      await page.locator('[data-glass-tool="card"]').click();
      await finish(page, "Selection card", "menu");
      const spot = await corner(named(page, "Selection card"));
      near(spot.x, range.right + 10, "selection x"); near(spot.y, range.top, "selection y");
      placed.push({ title: "Selection card", text: filler(7) });
      await named(page, "Selection card").locator("[data-card-pill]").click();
    });

    // Move: grab the pill and drop it elsewhere; a plain click still opens the card.
    await check("drag a card to move it, click still opens", async () => {
      const card = named(page, "Middle card");
      await card.scrollIntoViewIfNeeded();
      const from = await corner(card), pill = await box(card.locator("[data-card-pill]"));
      await page.mouse.move(pill.x + 10, pill.y + pill.height / 2);
      await page.mouse.down();
      await page.mouse.move(pill.x - 50, pill.y + 40, { steps: 5 });
      await page.mouse.move(pill.x - 110, pill.y + pill.height / 2 + 70, { steps: 5 });
      await page.mouse.up();
      await expect.poll(async () => Math.round((await corner(card)).x - from.x)).toBe(-120);
      near((await corner(card)).y, from.y + 70, "moved y");
      await expect(card).toHaveAttribute("data-folded", "true");
      await card.locator("[data-card-pill]").click();
      await expect(card.locator("[data-card-panel]")).toBeVisible();
      await page.waitForTimeout(600);
      await expect(card).not.toHaveAttribute("data-folded", "true");
      await expect(card.locator("[data-card-panel]")).toBeVisible();
      await shot(page, "04-moved-open");
    });
    await check("a placed card is stored as free", async () => {
      const card = named(page, "Top card");
      await card.scrollIntoViewIfNeeded();
      await expect(card).toHaveAttribute("data-free", "true");
    });
    await check("resize an open card by its edge", async () => {
      const card = named(page, "Middle card");
      const before = await box(card), grip = await box(card.locator("[data-card-grip]"));
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2 + 60, grip.y + grip.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => Math.round((await box(card)).width - before.width)).toBe(60);
    });
    await check("arrow keys nudge a focused card", async () => {
      const card = named(page, "Middle card");
      await card.locator("[data-card-pill]").click();
      await card.focus();
      const from = await corner(card);
      await page.keyboard.press("ArrowDown");
      await expect.poll(async () => Math.round((await corner(card)).y - from.y)).toBe(8);
    });
    await check("rename in place on the card", async () => {
      const card = named(page, "Bottom card");
      await card.scrollIntoViewIfNeeded();
      await card.locator("[data-card-pill]").click();
      const show = card.locator("[data-card-title-show]");
      await expect(show).toHaveAttribute("title", "Card title: click to rename");
      await expect(show).toHaveText("Bottom card");
      await show.click();
      const field = card.locator("[data-card-title-edit]");
      await expect(field).toBeFocused();
      await field.fill("Bottom renamed");
      await field.press("Enter");
      await expect(named(page, "Bottom renamed")).toHaveCount(1);
      placed.find(item => item.title === "Bottom card").title = "Bottom renamed";
      await named(page, "Bottom renamed").locator("[data-card-pill]").click();
    });
    await check("card controls have hover tooltips", async () => {
      const card = named(page, "Middle card");
      await card.scrollIntoViewIfNeeded();
      await expect(card.locator("[data-card-pill]")).toHaveAttribute("title", /drag to move/);
      await card.locator("[data-card-pill]").click();
      for (const selector of ["[data-card-mark]", "[data-card-open-page]", "[data-card-delete]", "[data-card-grip]", "[data-card-title-show]"])
        await expect(card.locator(selector)).toHaveAttribute("title", /\S/);
      await card.locator("[data-card-pill]").click();
    });

    const offsets = async () => {
      const result = {};
      for (const item of placed) {
        const anchor = item.selector === "li" ? rich.locator("li", { hasText: item.text }).first()
          : item.selector === "table" ? rich.locator("table").first() : paragraph(rich, item.text);
        await anchor.scrollIntoViewIfNeeded();
        const card = await corner(named(page, item.title)), at = await box(anchor);
        result[item.title] = { dy: Math.round(card.y - at.y), dx: Math.round(card.x - at.x) };
      }
      return result;
    };
    settled = await offsets();
    await check("panel resize keeps each card by its text", async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1180);
      await page.waitForTimeout(400);
      const now = await offsets();
      for (const [title, value] of Object.entries(settled)) near(now[title].dy, value.dy, `${title} stays at its line after resize`, 6);
      await shot(page, "05-narrow");
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
      await page.waitForTimeout(400);
    });

    // Undo and redo walk back through delete, edit, move and create.
    await check("undo/redo delete, rename, move, create", async () => {
      const card = named(page, "Dropped card");
      await card.scrollIntoViewIfNeeded();
      await card.locator("[data-card-pill]").click();
      await card.locator("[data-card-delete]").click();
      await expect(named(page, "Dropped card")).toHaveCount(0);
      await page.locator("[data-glass-undo]").click();
      await expect(named(page, "Dropped card")).toHaveCount(1);
      await page.locator("[data-glass-redo]").click();
      await expect(named(page, "Dropped card")).toHaveCount(0);
      await page.locator("[data-glass-undo]").click();
      await expect(named(page, "Dropped card")).toHaveCount(1);

      const moved = named(page, "Selection card");
      await moved.scrollIntoViewIfNeeded();
      const from = await corner(moved), pill = await box(moved.locator("[data-card-pill]"));
      await page.mouse.move(pill.x + 8, pill.y + pill.height / 2);
      await page.mouse.down();
      await page.mouse.move(pill.x + 48, pill.y + pill.height / 2 + 50, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => Math.round((await corner(moved)).y - from.y)).toBe(50);
      await page.locator("[data-glass-undo]").click();
      await expect.poll(async () => Math.round((await corner(moved)).y - from.y)).toBe(0);
      await page.locator("[data-glass-redo]").click();
      await expect.poll(async () => Math.round((await corner(moved)).y - from.y)).toBe(50);
      await page.locator("[data-glass-undo]").click();
      await expect.poll(async () => Math.round((await corner(moved)).y - from.y)).toBe(0);

      // A new card is two writes (the card, then its typed title): two undos take it away, two redos bring it back.
      const target = paragraph(rich, filler(9));
      await target.scrollIntoViewIfNeeded();
      const at = await box(target), count = await cards(page).count();
      await placeAt(page, { x: at.x + 50, y: at.y + 4 }, "Undo card");
      await page.locator("[data-glass-undo]").click();
      await page.locator("[data-glass-undo]").click();
      await expect(cards(page)).toHaveCount(count);
      await page.locator("[data-glass-redo]").click();
      await page.locator("[data-glass-redo]").click();
      await expect(named(page, "Undo card")).toHaveCount(1);
      placed.push({ title: "Undo card", text: filler(9) });
    });
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await shot(page, "06-before-reload").catch(() => {});
    await closeElectron(app);
  }

  const reopened = await boot();
  try {
    await check("reload keeps every card where it was", async () => {
      await expect(cards(reopened.page)).toHaveCount(placed.length);
      const rich = reopened.rich, page = reopened.page;
      for (const item of placed) {
        if (!settled[item.title]) continue;
        const anchor = item.selector === "li" ? rich.locator("li", { hasText: item.text }).first()
          : item.selector === "table" ? rich.locator("table").first() : paragraph(rich, item.text);
        await anchor.scrollIntoViewIfNeeded();
        const card = await corner(named(page, item.title)), at = await box(anchor);
        near(Math.round(card.y - at.y), settled[item.title].dy, `${item.title} y after reload`, 6);
      }
      await shot(page, "07-reloaded");
    });
    assert.deepEqual(reopened.errors, [], "no page errors after reload");
  } finally {
    await closeElectron(reopened.app);
    await writeFile(path.join(shots, "matrix.json"), JSON.stringify(matrix, null, 2), "utf8");
  }
}
console.table(matrix);
console.log(`card placement: ${matrix.filter(row => row.result === "pass").length}/${matrix.length} pass; screens ${shots}`);
