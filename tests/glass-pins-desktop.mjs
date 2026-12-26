// OM-202 Phase K: pieces stay home. Real pointer and keys on the built app.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, resize, rich, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { closeView } from "./shell-views.mjs";

const top = "Intravenous furosemide relieves pulmonary congestion within thirty minutes of the first dose.";
const listed = "Check potassium before the second dose";
const late = "Avoid hypotonic fluids during acute hyponatremia correction because the brain swells quickly.";
const note = ["# Ward Guide", "", top, "", `- ${listed}`, "- Weigh the patient daily", "",
  ...Array.from({ length: 14 }, (_, index) => [`Filler paragraph ${index + 1} keeps the page long enough to scroll.`, ""]).flat(),
  late, ""].join("\n");

const { app, page, errors, t, folder } = await launch("en", { "ward.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
const files = async () => (await readdir(folder, { recursive: true })).filter(name => !name.startsWith(".omarkie")).sort();

// The words' own rectangle, from the live page.
const wordsRect = phrase => page.evaluate(phrase => {
  const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(phrase);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + phrase.length);
    const rect = range.getBoundingClientRect();
    return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
  }
  return null;
}, phrase);
const pinRect = locator => locator.evaluate(node => {
  const rows = [...node.querySelectorAll(".glass-pin-row")].map(row => row.getBoundingClientRect());
  const left = Math.min(...rows.map(row => row.left)), topEdge = Math.min(...rows.map(row => row.top));
  return { x: left, y: topEdge, w: Math.max(...rows.map(row => row.right)) - left, h: Math.max(...rows.map(row => row.bottom)) - topEdge };
});
const near = (actual, wanted, label) => {
  for (const key of ["x", "y", "w", "h"]) assert.ok(Math.abs(actual[key] - wanted[key]) <= 2, `${label}: ${key} ${actual[key]} vs ${wanted[key]}`);
};
const actions = page.getByRole("group", { name: t("Selection actions"), exact: true });
async function selectWords(phrase) {
  await expect(async () => {
    await page.evaluate(phrase => {
      const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(phrase);
        if (at < 0) continue;
        node.parentElement.scrollIntoView({ block: "center" });
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + phrase.length);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return;
      }
      throw new Error(`no ${phrase}`);
    }, phrase);
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible({ timeout: 500 });
  }).toPass();
}
// The pencil case sits at the bottom: a piece is dragged from mid-screen.
const centre = async locator => { await locator.evaluate(node => node.scrollIntoView({ block: "center" })); await settle(page); };
// Glass re-places its marks in a frame after the reflow, and a loaded runner can hold that frame past settle's
// fallback timer: wait for Glass's own measure pass, then for the glide.
async function reflow(change) {
  const measures = () => page.evaluate(() => Number(document.querySelector(".glass-layer")?.dataset.glassMeasures ?? 0));
  const before = await measures();
  await change();
  await expect.poll(measures).toBeGreaterThan(before);
  await settle(page);
}
async function pinOf(phrase, skin) {
  const pin = page.locator(`.glass-pin[data-pin="${skin}"]`).filter({ hasText: phrase.split(" ")[0] });
  await expect(pin.first()).toBeVisible();
  await settle(page);
  return pin;
}

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  // An excerpt made before pins (0.4.0: no pin field) opens pinned at its block.
  const old = await page.evaluate(late => window.desktop.glass({ note: "ward.md", action: "add", magnet: "excerpt-old04000", fields: {
    kind: "clip", title: "", text: "hypotonic fluids",
    anchor: { version: 2, landmarks: [{ kind: "block", block: late, headings: ["Ward Guide"], line: 36 }] } } }), late);
  assert.ok(old?.ok, old?.error);
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const before = await files();
  const legacy = page.locator('.glass-clip[data-magnet="excerpt-old04000"]');
  await legacy.evaluate(node => node.scrollIntoView({ block: "center" }));
  await expect(legacy).toBeVisible();
  await expect(legacy).not.toHaveAttribute("data-pin", /./);
  const block = await rich(page).getByText(late, { exact: true }).boundingBox();
  const legacyBox = await legacy.boundingBox();
  assert.ok(Math.abs(legacyBox.y - block.y) <= 4, `the old excerpt sits at its block: ${legacyBox.y} vs ${block.y}`);

  // 1. Send to, Excerpt: the mark stays on its words; Explode is not opened.
  await selectWords("pulmonary congestion");
  await actions.locator("[data-send-to-menu]").click();
  await expect(actions.locator("[data-pull-excerpt]")).toHaveAttribute("title", /.+/);
  await actions.locator("[data-pull-excerpt]").click();
  const excerpt = await pinOf("pulmonary congestion", "excerpt");
  await expect(page.locator(".explode-view")).toHaveCount(0);
  near(await pinRect(excerpt), await wordsRect("pulmonary congestion"), "excerpt on its words");

  // 2. Send to, Sticker at several positions: list item, a phrase that wraps, a scrolled paragraph.
  for (const phrase of ["potassium before", "Weigh the patient", "hyponatremia correction"]) {
    await selectWords(phrase);
    await actions.locator("[data-send-to-menu]").click();
    await expect(actions.locator("[data-send-sticker]")).toHaveAttribute("title", /.+/);
    await actions.locator("[data-send-sticker]").click();
    const sticker = (await pinOf(phrase, "sticker")).last();
    near(await pinRect(sticker), await wordsRect(phrase), `sticker over "${phrase}"`);
  }
  // A phrase across a line break keeps the same breaks: one row per visual line.
  await resize(app, page, 760);
  await selectWords(top);
  await actions.locator("[data-send-to-menu]").click();
  await actions.locator("[data-send-sticker]").click();
  const wide = (await pinOf(top, "sticker")).last();
  const rows = await wide.locator(".glass-pin-row").count();
  assert.ok(rows >= 2, `a wrapped phrase keeps its line breaks, got ${rows} rows`);
  near(await pinRect(wide), await wordsRect(top), "wrapped sticker");
  await reflow(() => resize(app, page, 1440));
  near(await pinRect(wide), await wordsRect(top), "wrapped sticker after reflow");

  // 3. Drag off: hole + tether; reflow and zoom keep it; Snap home lands on the words.
  const target = page.locator('.glass-pin[data-pin="sticker"]').filter({ hasText: "hyponatremia" }).first();
  await centre(target);
  let box = await target.boundingBox();
  await page.mouse.move(box.x + 6, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y - 90, { steps: 8 });
  await page.mouse.move(box.x + 120, box.y - 140, { steps: 8 });
  await page.mouse.up();
  await expect(target).toHaveAttribute("data-pin-moved", "true");
  const id = await target.getAttribute("data-magnet");
  await expect(page.locator(`[data-pin-tether="${id}"]`)).toBeVisible();
  await expect(page.locator(`[data-pin-home="${id}"] .glass-pin-hole`).first()).toBeAttached();
  await reflow(() => resize(app, page, 900));
  await expect(page.locator(`[data-pin-tether="${id}"]`)).toBeVisible();
  near((await page.locator(`[data-pin-home="${id}"]`).evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })),
    await wordsRect("hyponatremia correction"), "home follows the words after reflow");
  await reflow(() => page.keyboard.press("Control+="));
  await expect(page.locator(`[data-pin-tether="${id}"]`)).toBeVisible();
  await target.click();
  await page.locator(`[data-pin-snap="${id}"]`).click();
  await expect(target).not.toHaveAttribute("data-pin-moved", "true");
  await settle(page);
  near(await pinRect(target), await wordsRect("hyponatremia correction"), "snap home at 110 %");
  await reflow(() => page.keyboard.press("Control+0"));
  await reflow(() => resize(app, page, 1440));

  // Double-click flies home too; arrows nudge 1, Shift+arrows 10.
  await target.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(target).toHaveAttribute("data-pin-moved", "true");
  await expect.poll(async () => (await pinRect(target)).x - (await wordsRect("hyponatremia correction")).x).toBeCloseTo(10, 0);
  await target.dblclick({ position: { x: 4, y: 4 } });
  await expect(target).not.toHaveAttribute("data-pin-moved", "true");

  // Undo walks back the fly home, then the nudge.
  await page.locator("[data-glass-undo]").click();
  await expect(target).toHaveAttribute("data-pin-moved", "true");
  await target.dblclick({ position: { x: 4, y: 4 } });
  await expect(target).not.toHaveAttribute("data-pin-moved", "true");

  // 4. Alt-drag: a second sticker on the same tether; the first stays home.
  const copies = page.locator('.glass-pin[data-pin="sticker"]').filter({ hasText: "hyponatremia" });
  await expect(copies).toHaveCount(1);
  await centre(target);
  box = await target.boundingBox();
  await page.mouse.move(box.x + 6, box.y + box.height / 2);
  // Alt held from a free pointer is the see-through lens; Alt joined mid-drag drops a copy.
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y - 80, { steps: 8 });
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + 90, box.y - 120, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(copies).toHaveCount(2);
  await expect(target).not.toHaveAttribute("data-pin-moved", "true");
  const copy = copies.and(page.locator("[data-pin-moved]"));
  const copyId = await copy.getAttribute("data-magnet");
  await expect(page.locator(`[data-pin-tether="${copyId}"]`)).toBeVisible();
  near((await page.locator(`[data-pin-home="${copyId}"]`).evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })),
    await wordsRect("hyponatremia correction"), "copy tethers to the same words");
  // Shift-drag locks the axis.
  await centre(copy);
  const copyBox = await copy.boundingBox();
  await page.mouse.move(copyBox.x + 6, copyBox.y + copyBox.height / 2);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(copyBox.x + 60, copyBox.y + copyBox.height / 2 + 9, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await settle(page);
  assert.ok(Math.abs((await copy.boundingBox()).y - copyBox.y) <= 1, "Shift-drag keeps the row");

  // 5. Cover flip: words hidden, click reveals, click hides again.
  await target.click({ position: { x: 4, y: 4 } });
  const cover = page.locator(`[data-pin-cover-toggle="${id}"]`);
  await expect(cover).toHaveAttribute("title", /.+/);
  await cover.click();
  await expect(target).toHaveAttribute("data-pin-hidden", "true");
  const ink = await target.locator(".glass-pin-row").first().evaluate(node => { const style = getComputedStyle(node); return [style.color, style.backgroundColor]; });
  assert.equal(ink[0], "rgba(0, 0, 0, 0)", "covered: the words are hidden");
  assert.notEqual(ink[1], "rgba(0, 0, 0, 0)", "covered: a solid cover");
  await target.click({ position: { x: 4, y: 4 } });
  await expect(target).not.toHaveAttribute("data-pin-hidden", "true");
  await target.click({ position: { x: 4, y: 4 } });
  await expect(target).toHaveAttribute("data-pin-hidden", "true");

  // 6. Explode, close: pieces fly out and home; no new note, no new file.
  await page.keyboard.press("Escape");
  await page.locator("[data-view=explode]").filter({ visible: true }).first().click();
  await expect(page.locator(".explode-view")).toHaveAttribute("data-ready", "true");
  await expect(page.locator('.explode-artefact[data-explode-kind="clip"]').first()).toBeVisible();
  await page.locator("[data-view=explode]").filter({ visible: true }).first().click().catch(() => page.keyboard.press("Escape"));
  await expect(page.locator(".explode-view")).toHaveCount(0);
  near(await pinRect(excerpt), await wordsRect("pulmonary congestion"), "excerpt home after Explode");
  assert.deepEqual(await files(), before, "Explode makes no note and no file");

  // The whole-paragraph sticker lies over the excerpt: Delete moves it to the glass trash, undo brings it back.
  await wide.focus();
  await page.keyboard.press("Delete");
  await expect(wide).toHaveCount(0);
  await page.locator("[data-glass-undo]").click();
  await expect(page.locator('.glass-pin[data-pin="sticker"]').filter({ hasText: "Intravenous" })).toHaveCount(1);
  await page.locator('.glass-pin[data-pin="sticker"]').filter({ hasText: "Intravenous" }).focus();
  await page.keyboard.press("Delete");
  await expect(page.locator('.glass-pin[data-pin="sticker"]').filter({ hasText: "Intravenous" })).toHaveCount(0);

  // 7. Send to board: the card links the pin; moving it there leaves the pin; Show on page flies to it.
  const pinned = await pinRect(excerpt);
  await excerpt.click({ position: { x: 2, y: 2 } });
  const send = page.locator(`[data-glass-send-board="${await excerpt.getAttribute("data-magnet")}"]`);
  await expect(send).toHaveAttribute("title", /.+/);
  await send.click();
  await expect(page.locator("[data-glass-board-sent]")).toContainText(t("Sent to this note's board."));
  const boards = (await readdir(folder, { recursive: true })).filter(name => name.endsWith(".canvas"));
  assert.equal(boards.length, 1, "one board beside the note");
  const board = JSON.parse(await readFile(path.join(folder, boards[0]), "utf8"));
  const excerptId = await excerpt.getAttribute("data-magnet");
  assert.ok(JSON.stringify(board).includes(excerptId), "the board card stores the pin id");
  near(await pinRect(excerpt), pinned, "pin unmoved after send");
  // Moving the card on the board is the board's business: the pin stays on its words.
  const card = board.nodes.find(node => JSON.stringify(node).includes(excerptId));
  card.x += 400; card.y += 300;
  await writeFile(path.join(folder, boards[0]), JSON.stringify(board, null, 2), "utf8");
  await settle(page);
  near(await pinRect(excerpt), pinned, "pin unmoved after the card moved on the board");
  // Show on page: the board card beside the note flies back to the pin.
  await excerpt.press("Escape");
  await rich(page).evaluate(node => node.closest(".rich-scroller")?.scrollTo({ top: 99999 }));
  const boardCard = page.locator(`[data-board-card="${card.id}"]`);
  await expect(boardCard).toHaveAttribute("title", /.+/);
  await boardCard.click();
  await expect(excerpt).toHaveAttribute("data-selected", "true");
  await expect(excerpt).toBeInViewport();
  near(await pinRect(excerpt), await wordsRect("pulmonary congestion"), "Show on page lands on the pin");

  assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), note, "the note text is never touched");

  // An edit before the pinned words moves them at the same width and font: the pin follows.
  await page.keyboard.press("Escape");
  await closeView(page, "draw");
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true }).click();
  await expect(rich(page)).toHaveAttribute("contenteditable", "true");
  await rich(page).getByText(top, { exact: true }).click();
  await page.keyboard.press("Home");
  await page.keyboard.insertText("Today, ");
  await expect.poll(() => readFile(path.join(folder, "ward.md"), "utf8")).toContain(`Today, ${top}`);
  await learning(page, t);
  await excerpt.evaluate(node => node.scrollIntoView({ block: "center" }));
  await settle(page);
  near(await pinRect(excerpt), await wordsRect("pulmonary congestion"), "pin follows an edit before its words");
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-202 pinned pieces: excerpt in place, sticker over its words, tether, snap home, Alt copy, cover, Explode lens, board link.");
