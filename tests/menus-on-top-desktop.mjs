import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

if (process.platform !== "linux") process.exit(0);
// Menus opened under Explode, the Glass tray and the boards: every item of every menu has to be the thing under the pointer.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-menus-on-top-"));
const vault = path.join(home, "vault"), file = path.join(vault, "Menus.md"), boardFile = path.join(vault, "Plan.canvas");
const source = "# Menus\n\nOne two.\n\n- a\n- b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nLast words.\n";
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
await writeFile(boardFile, JSON.stringify({ nodes: [{ id: "one", type: "text", x: 0, y: 0, width: 240, height: 100, text: "Card one" }], edges: [] }), "utf8");

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: path.join(home, "data"), OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments, file], env });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible({ timeout: 30_000 });
  const menus = ["Omarkie", "File", "Edit", "Paragraph", "Table", "Format", "Display", "Help"];
  const panel = page.locator(".menu-bar-panel"), word = id => page.locator(`[data-view="${id}"]`);
  const trigger = name => page.locator(".menu-bar").getByRole("button", { name, exact: true });
  const item = async (menu, name) => { await trigger(menu).click(); await panel.getByRole("menuitem", { name, exact: true }).click(); };
  const covered = () => panel.evaluate(menu => {
    const box = menu.getBoundingClientRect();
    return [...menu.querySelectorAll("button")].flatMap(button => {
      const row = button.getBoundingClientRect(), x = row.x + row.width / 2, y = row.y + row.height / 2;
      if (y < box.top || y > Math.min(box.bottom, innerHeight)) return [];
      const top = document.elementFromPoint(x, y);
      return menu.contains(top) ? [] : [`${button.getAttribute("aria-label")} under ${top?.className || top?.tagName}`];
    });
  });
  const pressEvery = async (where, still) => {
    for (const name of menus) {
      await trigger(name).click();
      await expect(panel, `${where}: ${name} opens`).toBeVisible();
      assert.deepEqual(await covered(), [], `${where}: every item of ${name} is on top`);
      if (process.env.OMARKIE_QA_DIR && name === "Format") await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `menus-${where}.png`) });
      await page.keyboard.press("Escape");
      await expect(panel, `${where}: Escape closes ${name}`).toHaveCount(0);
      if (still) await expect(still, `${where}: Escape in ${name} leaves the view open`).toBeVisible();
    }
  };
  const explode = page.locator(".explode-view"), board = page.locator(".canvas-shell"), card = page.locator('.react-flow__node[data-id="one"]');

  await pressEvery("page");
  for (const id of ["layers", "study", "draw", "tutor", "outline"]) {
    const before = await word(id).getAttribute("aria-pressed");
    if (before !== "true") await word(id).click();
    await expect(word(id)).toHaveAttribute("aria-pressed", "true");
    await pressEvery(id);
    if (id === "draw") { await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on"); await word(id).click(); }
    else if (before !== "true" && await word(id).getAttribute("aria-pressed") === "true") await word(id).click();
  }

  await word("board").click();
  await expect(explode).toBeVisible();
  await pressEvery("explode", explode);
  await trigger("Display").click();
  await page.keyboard.press("ArrowDown");
  await expect(panel.locator("button:focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(explode).toBeVisible();
  await word("board").click();
  await expect(explode).toHaveCount(0);

  const openBoard = async () => {
    await item("Display", "Canvas…");
    const choice = page.locator(".canvas-picker li button", { hasText: "Plan" });
    await expect(choice.or(board).first()).toBeVisible();
    if (await choice.isVisible()) await choice.click();
    await expect(card).toBeVisible();
  };
  // A sketch is a board of its own: the same menus on top, and Undo and Redo work on the drawing.
  await word("draw").click();
  await useTool(page, "[data-glass-board]");
  const sketch = page.locator(".board-shell"), paper = sketch.locator(".excalidraw__canvas.interactive").first();
  await expect(paper).toBeVisible({ timeout: 30_000 });
  const undo = sketch.getByTestId("button-undo"), redo = sketch.getByTestId("button-redo");
  await paper.click({ position: { x: 600, y: 300 } });
  await page.keyboard.press("r");
  const area = await paper.boundingBox();
  await page.mouse.move(area.x + 500, area.y + 300);
  await page.mouse.down();
  await page.mouse.move(area.x + 640, area.y + 380, { steps: 4 });
  await page.mouse.up();
  await expect(undo).toBeEnabled();
  await pressEvery("sketch", sketch);
  await item("Edit", "Undo");
  await expect(redo).toBeEnabled();
  await item("Edit", "Redo");
  await expect(redo).toBeDisabled();
  await expect(sketch).toBeVisible();
  await sketch.locator(".board-close").click();
  await expect(sketch).toHaveCount(0);
  await word("draw").click();

  await openBoard();
  await pressEvery("canvas", board);

  // The Edit menu works on the board; the note behind it is never touched.
  await card.click();
  await page.keyboard.press("Delete");
  await expect(card).toHaveCount(0);
  await item("Edit", "Undo");
  await expect(card).toBeVisible();
  await trigger("Format").click();
  await expect(panel.getByRole("menuitem", { name: "Bold", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");

  // Something that works on the page writes the board, puts it away and then happens.
  await word("study").click();
  await expect(board).toHaveCount(0);
  await expect(page.locator("[data-study-bar]")).toBeVisible();
  await word("study").click();
  // Board puts away the board it opened; with the note showing, it opens Read.
  await openBoard();
  await word("board").click();
  await expect(board).toHaveCount(0);
  await word("board").click();
  await expect(explode).toBeVisible();
  await word("board").click();
  await expect(explode).toHaveCount(0);
  await openBoard();
  await item("File", "Properties…").catch(async () => { throw new Error(`File menu: ${await panel.innerText()}`); });
  await expect(board).toHaveCount(0);
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await openBoard();
  await word("board").click();
  await expect(board).toHaveCount(0);

  assert.equal(await readFile(file, "utf8"), source);
  assert.equal(JSON.parse(await readFile(boardFile, "utf8")).nodes.length, 1);
  assert.deepEqual(errors, []);
  console.log("PASS every menu stays on top of the page, Draw, Explode and a board, and Escape closes only the menu");
} finally { await closeElectron(app); }
