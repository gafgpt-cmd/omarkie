import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { selectionCard, sendCard } from "../shared/board-links.mjs";
import { emptyCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { holdBoard } from "./board-gate.mjs";
import { checkShot, launch, learning, rich } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { openLayerMore } from "./shell-views.mjs";

// OM-157 / OM-159: the Note board eye always shows something, the row count is a number (0 included),
// showing the layer never writes a .canvas, Open board makes it; the three boards have one name each.
const quote = "Intravenous furosemide relieves pulmonary congestion rapidly.";
const note = name => `# ${name}\n\n${quote}\n\nMonitor serum potassium every six hours.\n`;
const { app, page, errors, t, folder } = await launch("en", { "empty.md": note("Empty"), "free.md": note("Free"), "cards.md": note("Cards") });
const home = path.dirname(folder), evidence = process.env.OMARKIE_QA_DIR ?? home;
const boards = async () => (await readdir(home, { recursive: true })).filter(file => file.endsWith(".canvas")).sort();
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

// free.canvas: one card made on the board itself; cards.canvas: one card sent from cards.md.
let free = emptyCanvas();
free = { ...free, nodes: [...free.nodes, { id: "free1", type: "text", text: "Loose idea", x: 0, y: 0, width: 200, height: 80 }] };
await writeFile(path.join(folder, "free.canvas"), serializeCanvas(free), "utf8");
const sent = sendCard(emptyCanvas(), selectionCard({ file: "cards.md", quote, line: 3, headings: ["Cards"] }));
await writeFile(path.join(folder, "cards.canvas"), serializeCanvas(sent.canvas), "utf8");

const row = page.locator("[data-board-layer-row]");
const eye = row.locator(".glass-layer-eye");
const count = row.locator("[data-board-count]");
const ghost = page.locator("[data-board-empty]");
async function openNote(file, heading) {
  await page.keyboard.press("Control+P");
  const quick = page.getByRole("dialog", { name: t("快速打开"), exact: true });
  await quick.getByRole("combobox").fill(file);
  await expect(quick.getByRole("option", { selected: true })).toContainText(file);
  await quick.getByRole("combobox").press("Enter");
  await expect(quick).toHaveCount(0);
  await expect(rich(page).getByRole("heading", { level: 1 })).toHaveText(heading);
}

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(row).toBeVisible();
  const before = await boards();
  assert.deepEqual(before, ["vault/cards.canvas", "vault/free.canvas"]);

  // 0 cards, no board file: count reads 0 before the eye is on; every control has a tooltip.
  await expect(count).toHaveText("0");
  await expect(row).toHaveAttribute("aria-label", "Note board layer, 0 cards");
  await expect(row.locator(".glass-layer-name")).toHaveText("Note board");
  await openLayerMore(row);
  for (const control of [eye, count, row.locator(".glass-layer-opacity"), row.locator("[data-board-spread]")])
    assert.ok((await control.getAttribute("title"))?.trim(), "every Note board control has a hover tooltip");
  assert.match(await eye.getAttribute("title"), /No cards yet/);
  // The count is readable: nothing (the Spread button) is drawn over it.
  const [countBox, spreadBox] = [await count.boundingBox(), await row.locator("[data-board-spread]").boundingBox()];
  assert.ok(countBox && spreadBox && (countBox.x + countBox.width <= spreadBox.x || spreadBox.x + spreadBox.width <= countBox.x),
    `count and Spread do not overlap: ${JSON.stringify({ countBox, spreadBox })}`);

  // Pointer: eye on shows the ghost card at the reading line; nothing is written.
  await expect(ghost).toHaveCount(0);
  await eye.click();
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  await expect(ghost).toBeVisible();
  await expect(ghost).toContainText("No cards yet. Select text, then Send to, Note board.");
  await expect(ghost.locator("[data-board-free]")).toHaveCount(0);
  assert.ok((await ghost.getAttribute("title"))?.trim());
  assert.ok((await ghost.locator("[data-board-open]").getAttribute("title"))?.trim());
  // The ghost sits beside the page, inside the window, and follows the reading line on scroll.
  const box = await ghost.boundingBox(), page_ = await rich(page).boundingBox();
  assert.ok(box && page_ && box.x >= page_.x + page_.width - 1 && box.x + box.width <= 1440, `ghost beside the page: ${JSON.stringify({ box, page_ })}`);
  await expect(count).toHaveText("0");
  assert.deepEqual(await boards(), before, "showing the Note board layer never makes a .canvas");

  // Keyboard: Alt+0 hides and shows the layer again.
  await rich(page).focus();
  await page.keyboard.press("Alt+0");
  await expect(eye).toHaveAttribute("aria-pressed", "false");
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press("Alt+0");
  await expect(ghost).toBeVisible();
  assert.deepEqual(await boards(), before, "the keyboard path writes nothing either");

  // Ghost Open board: the board opens and the file is made now.
  await ghost.locator("[data-board-open]").click();
  const shell = page.locator(".canvas-shell");
  await expect(shell).toBeVisible();
  await expect(shell).toContainText("empty.canvas");
  await expect(shell.locator(".react-flow__node")).not.toHaveCount(0);
  await expect.poll(boards).toEqual(["vault/cards.canvas", "vault/empty.canvas", "vault/free.canvas"]);
  await page.keyboard.press("Escape");
  await expect(shell).toBeHidden();

  // 0 linked cards, 1 free card on the board: same ghost, plus how many cards the board holds.
  await openNote("free.md", "Free");
  await expect(count).toHaveText("0");
  if (await eye.getAttribute("aria-pressed") !== "true") await eye.click();
  await expect(ghost).toBeVisible();
  await expect(ghost.locator("[data-board-free]")).toHaveText("Cards on the board: 1");

  // 1 linked card: the card beside its source, the count, no ghost.
  await openNote("cards.md", "Cards");
  await expect(count).toHaveText("1");
  if (await eye.getAttribute("aria-pressed") !== "true") await eye.click();
  const card = page.locator(`[data-board-card="${sent.id}"]`);
  await expect(card).toBeVisible();
  await expect(card).toContainText(quote.slice(0, 30));
  await expect(ghost).toHaveCount(0);
  // Same pixels as 0.4.0 (baseline taken from the 0.4.0 build with the same note and card).
  await page.mouse.move(0, 899);
  const shot = path.join(evidence, "cards-layer.png");
  await page.locator(".document-editor:not([hidden])").screenshot({ path: shot, animations: "disabled" });
  await checkShot(shot, fileURLToPath(new URL("./fixtures/note-board", import.meta.url)), "cards-layer");

  // A slow disk: the row and the page each reread the board on focus, a card is sent, then those older answers arrive.
  const older = await holdBoard(app, page, "peek", { times: 2 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await older.held();
  await rich(page).getByText("Monitor serum potassium every six hours.", { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  const actions = page.getByRole("group", { name: t("选区操作"), exact: true });
  await actions.locator("[data-send-to-menu]").click();
  await actions.getByRole("menuitem", { name: "Note board", exact: true }).click();
  await expect(count).toHaveText("2");
  await expect(page.locator("[data-board-card]")).toHaveCount(2);
  await older.release();
  assert.equal(await count.textContent(), "2", "an older reread does not take the sent card off the count");
  assert.equal(await page.locator("[data-board-card]").count(), 2, "an older reread does not take the sent card off the page");

  // OM-159: one name per board in the menus, the old names still found in the guide search.
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Canvas…", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Note board", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("F1");
  const guide = page.getByRole("dialog", { name: t("使用指南"), exact: true });
  await expect(guide).toBeVisible();
  const search = guide.getByRole("searchbox", { name: t("Filter guide"), exact: true });
  for (const [query, found] of [["board", ["Note board", "Canvas", "Sketch"]], ["canvas board", ["Canvas"]], ["boards", ["Sketch"]], ["board layer", ["Note board"]]]) {
    await search.fill(query);
    // The feature row (it lists the old names); the Commands section can list a command of the same name.
    for (const name of found) await expect(guide.locator("dt:has([data-guide-was]) strong", { hasText: new RegExp(`^${name}$`) })).toBeVisible();
  }
  await page.keyboard.press("Escape");

  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-157/OM-159 Note board eye shows an empty state, count 0, no file until Open board; names Note board / Canvas / Sketch.");
