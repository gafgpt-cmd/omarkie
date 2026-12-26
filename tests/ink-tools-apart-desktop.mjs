import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { pickGrid, useTool } from "./glass-tray.mjs";

// A mark shows its result only once its file is synced, so these waits follow the disk; the ceiling ends a wait whose result never comes.
const expect = playwrightExpect.configure({ timeout: ceiling });
// Intent: the ask behind the ink row, "no ink tool changes another, and the person sees what the next stroke will do",
// and the irregularities reported when a pen and the freehand highlighter were selected together.
// Real mouse and keyboard, a fresh profile, every cell run even after one fails.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-ink-apart-")));
const vault = path.join(home, "vault"), file = path.join(vault, "study.md");
const source = `# Study notes\n\n${["Alpha recalls the answer before looking it up.", "Bravo checks it against the source.", "Charlie writes down what was missed.",
  "Delta explains the idea to a friend.", "Echo comes back to it the next day.", "Foxtrot draws the whole thing from memory.", "Golf leaves the page as it was."].join("\n\n")}\n`;
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: "study.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

let app, page;
const errors = [], problems = [];
let checks = 0;
const shots = process.env.OMARKIE_QA_DIR;
async function check(name, run) {
  checks++;
  try { await run(); console.log(`PASS ${name}`); } catch (error) { problems.push(name); console.log(`FAIL ${name} :: ${error.message.slice(0, 700)}`); }
  if (shots) await page.screenshot({ path: path.join(shots, `${String(checks).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60).toLowerCase()}.png`) });
  await rest();
}
const button = name => page.locator(`.glass-tray [data-glass-tool="${name}"]`);
const row = () => page.locator("[data-ink-palette]"), ink = () => page.locator(".glass-ink path[data-ink]"), offer = () => page.locator("[data-glass-gesture]");
const said = () => page.locator("[data-ink-line]").textContent().then(text => text.replace(/\s+/g, " ").trim());
const hold = async name => {
  if (await button(name).getAttribute("aria-pressed") !== "true") await button(name).click();
  await expect(button(name)).toHaveAttribute("aria-pressed", "true");
  if (["ink", "highlighter", "eraser"].includes(name)) await expect(page.locator("[data-ink-surface]")).toBeVisible();
};
const choose = async selector => { await page.locator(`button${selector}`).click(); await expect(page.locator(`button${selector}`)).toHaveAttribute("aria-pressed", "true"); };
const lineBox = text => page.locator(".document-editor:not([hidden]) .rich-document p", { hasText: text }).boundingBox();
async function rest() {
  if (await page.locator("[data-gesture-dismiss]").count()) await page.locator("[data-gesture-dismiss]").dispatchEvent("click");
  if (await page.locator("[data-bubble-panel]:not([hidden])").count()) { await page.mouse.click(4, 880); await page.keyboard.press("Escape"); }
  if (await button("select").getAttribute("aria-pressed") !== "true") await button("select").click();
}
// Every tool of the pencil case that looks on, a page's own pen included.
const pressed = () => page.evaluate(() => [...document.querySelectorAll('.glass-tray [data-glass-tool][aria-pressed="true"], [data-ink-drawn] [aria-pressed="true"], [data-sheet-ink-toggle][aria-pressed="true"]')]
  .map(item => item.dataset.glassTool ?? (item.hasAttribute("data-sheet-ink-toggle") ? "page-pen" : item.hasAttribute("data-glass-ocr") ? "read" : "board")));
async function drag(points, { midway, shift } = {}) {
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const [index, point] of points.slice(1).entries()) {
    await page.mouse.move(...point);
    if (midway && index === 6) await page.keyboard.press(midway);
  }
  await page.mouse.up();
  if (shift) await page.keyboard.up("Shift");
}
const strokes = () => ink().evaluateAll(items => items.map(item => ({ id: item.dataset.ink, tool: item.dataset.inkTool, colour: item.dataset.inkColour, ...(({ width, height }) => ({ width, height }))(item.getBoundingClientRect()) })));
// Draws, then returns the one stroke that is new on the page once it has been kept.
async function stroke(points, options) {
  const before = (await strokes()).map(item => item.id);
  await drag(points, options);
  let made = [];
  await expect.poll(async () => (made = (await strokes()).filter(item => !before.includes(item.id))).length, { message: "the drag leaves one stroke" }).toBe(1);
  return made[0];
}
const across = (box, level, length = 200) => Array.from({ length: 13 }, (_, index) => [box.x + 4 + index * length / 12, box.y + box.height * level]);
const wave = box => Array.from({ length: 25 }, (_, index) => [box.x + 4 + index * 8, box.y + box.height / 2 + Math.sin(index / 2) * 12]);

async function open(again = true) {
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 900));
  if (again) await shown(); else await titled();
}
const titled = () => expect(page.getByRole("heading", { name: "Study notes", exact: true })).toBeVisible();
// The tools are off on the first start; from then on the app brings them back by itself.
async function shown() {
  await titled();
  await expect(button("highlighter")).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
}
// Reloads the page with its read of whether the tools were open held back; the returned call lets it end and waits until the page has taken it in.
async function reloadBeforeRead() {
  await app.evaluate(({ ipcMain }) => {
    const channel = "document:glassState", original = ipcMain._invokeHandlers.get(channel);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.drawReads = 0;
    globalThis.answerDrawRead = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, original); release(); };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, request, ...rest) => {
      const value = await original(event, request, ...rest);
      if (request?.action === "read") { globalThis.drawReads++; await gate; }
      return value;
    });
  });
  await page.reload();
  await titled();
  // The window asks once as it opens and once more when it knows the folder; the press has to follow the second.
  await expect.poll(() => app.evaluate(() => globalThis.drawReads)).toBe(2);
  return async () => {
    await app.evaluate(() => globalThis.answerDrawRead());
    await page.evaluate(async () => {
      await window.desktop.glassState({ action: "read" });
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
    });
  };
}
const saved = () => expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved");
async function vaultBytes(folder = vault, found = {}) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await vaultBytes(full, found);
    else found[path.relative(vault, full)] = createHash("sha256").update(await readFile(full)).digest("hex");
  }
  return found;
}

try {
  await open(false);

  await check("early-draw: Draw pressed before the app has read whether the tools were open keeps them open", async () => {
    const answer = await reloadBeforeRead();
    await page.getByTestId("draw-toggle").click();
    await expect(page.getByTestId("draw-toggle")).toHaveAttribute("aria-pressed", "true");
    await answer();
    await shown();
    await expect(page.getByTestId("draw-toggle")).toHaveAttribute("aria-pressed", "true");
  });

  // Same intent as early-draw, for Study: what the reader opened stays open, whichever way the late answer goes.
  for (const were of ["open", "closed"]) await check(`early-study: Study pressed before the app has read that the tools were ${were} stays open`, async () => {
    if (were === "closed") await page.getByTestId("draw-toggle").click();
    await expect.poll(() => page.evaluate(() => window.desktop.glassState({ action: "read" }).then(reply => reply.value.visible))).toBe(were === "open");
    const answer = await reloadBeforeRead();
    await page.getByTestId("study-toggle").click();
    await expect(page.locator("[data-study-bar]")).toBeVisible();
    await answer();
    assert.equal(await page.locator("[data-study-bar]").isVisible(), true, "the Study bar is still open");
    await page.getByTestId("draw-toggle").click();
    await shown();
  });

  await check("ask-first: a pen line under words stays a pen line, and only the offer's Highlight changes it", async () => {
    await hold("ink");
    await expect(page.locator('[data-glass-magic="ask"]')).toHaveAttribute("aria-pressed", "true");
    const box = await lineBox("Alpha");
    assert.equal((await stroke(across(box, 0.95))).tool, "pen");
    await expect(offer()).toHaveAttribute("data-glass-gesture", "highlight");
    await expect(offer()).toContainText("Highlight these words?");
    // Drawing on without an answer leaves the line as it is.
    assert.equal((await stroke(wave(await lineBox("Golf")))).tool, "pen");
    assert.deepEqual((await strokes()).map(item => item.tool), ["pen", "pen"]);
    await expect(button("ink")).toHaveAttribute("aria-pressed", "true");
    await stroke(across(await lineBox("Bravo"), 0.95));
    await page.locator("[data-gesture-use]").click();
    await expect.poll(async () => (await strokes()).map(item => item.tool).sort()).toEqual(["highlighter", "pen", "pen"]);
    await page.locator(".glass-tray [data-glass-undo]").click();
    await expect.poll(async () => (await strokes()).filter(item => item.tool === "highlighter").length).toBe(0);
  });

  await check("own-settings: blue at width 8 is still blue at width 8 after the Highlighter", async () => {
    await hold("ink");
    await choose('[data-ink-colour="#1d4ed8"]');
    await choose('[data-ink-width="8"]');
    const box = await lineBox("Delta"), first = await stroke(across(box, 0.5));
    await hold("highlighter");
    await expect(page.locator('button[data-ink-colour="#f5d547"]')).toHaveAttribute("aria-pressed", "true");
    await choose('[data-ink-colour="#f39bb8"]');
    await choose('[data-ink-width="24"]');
    await expect(button("ink").locator("[data-ink-bar]")).toHaveAttribute("data-ink-bar", "#1d4ed8");
    await expect(button("highlighter").locator("[data-ink-bar]")).toHaveAttribute("data-ink-bar", "#f39bb8");
    await hold("ink");
    await expect(page.locator('button[data-ink-colour="#1d4ed8"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-ink-width="8"]')).toHaveAttribute("aria-pressed", "true");
    const second = await stroke(across(box, 0.5).map(([x, y]) => [x + 230, y]));
    assert.deepEqual([second.tool, second.colour], ["pen", "#1d4ed8"]);
    assert.ok(Math.abs(second.height - first.height) < 1 && first.height >= 6, `the line is as wide as before: ${first.height} then ${second.height}`);
    await hold("highlighter");
    await expect(page.locator('[data-ink-width="24"]')).toHaveAttribute("aria-pressed", "true");
  });

  await check("straight-default: a Highlighter swipe there and back stays one highlight, and Freehand is one click away", async () => {
    await hold("highlighter");
    await expect(page.locator('[data-ink-way="straight"]')).toHaveAttribute("aria-pressed", "true");
    const box = await lineBox("Charlie"), there = across(box, 0.35);
    const swipe = await stroke([...there, ...there.toReversed().map(([x]) => [x, box.y + box.height * 0.6])]);
    assert.equal(swipe.tool, "highlighter");
    assert.ok(swipe.width >= 190 && swipe.height <= 34, `a band as wide as the swipe, not a dab: ${swipe.width}x${swipe.height}`);
    await expect(page.locator("[data-bubble-panel]:not([hidden])")).toHaveCount(0);
    await expect(offer()).toHaveCount(0);
    const echo = await lineBox("Echo");
    await choose('[data-ink-way="freehand"]');
    const curve = await stroke(wave(echo)), flat = await stroke(wave(await lineBox("Foxtrot")), { shift: true });
    assert.ok(curve.height - flat.height >= 10, `Freehand keeps the curve and Shift draws straight: ${curve.height} and ${flat.height}`);
    await choose('[data-ink-way="straight"]');
  });

  await check("midstroke: a stroke begun with the Pen stays a pen stroke through H, E and Escape", async () => {
    for (const key of ["h", "e", "Escape"]) {
      await hold("ink");
      const made = await stroke(wave(await lineBox("Golf")), { midway: key });
      assert.deepEqual([key, made.tool, made.colour], [key, "pen", "#1d4ed8"]);
    }
  });

  await check("cross-out: a line across words stays ink with no offer, on Ask first and on Automatic", async () => {
    for (const way of ["ask", "auto"]) {
      await hold("ink");
      await choose(`[data-glass-magic="${way}"]`);
      assert.equal((await stroke(across(await lineBox("Echo"), 0.5))).tool, "pen", way);
      await page.waitForTimeout(400);
      await expect(offer()).toHaveCount(0);
    }
    await choose('[data-glass-magic="ask"]');
  });

  await check("row-says: the first line names what each tool does and what is on for the page, with one tool on at a time", async () => {
    const says = async (tool, text) => { assert.equal(await said(), text); assert.deepEqual(await pressed(), [tool]); };
    await hold("ink");
    await says("ink", "Pen draws a thick blue line. Smart ink asks before changing it.");
    await choose('[data-glass-magic="off"]');
    await says("ink", "Pen draws a thick blue line. It stays as you draw it.");
    await choose('[data-glass-magic="auto"]');
    await says("ink", "Pen draws a thick blue line. Smart ink can change it by itself.");
    await choose('[data-glass-magic="ask"]');
    await hold("highlighter");
    await says("highlighter", "Highlighter draws a straight pink line.");
    await expect(row().locator("[data-smart-ink]")).toHaveCount(0);
    await choose('[data-ink-way="freehand"]');
    await says("highlighter", "Highlighter draws a freehand pink line. Smart ink asks before changing it.");
    await choose('[data-ink-way="straight"]');
    await hold("eraser");
    await says("eraser", "Eraser rubs out the part you touch.");
    await choose('[data-ink-eraser="stroke"]');
    await says("eraser", "Eraser takes away the whole line you touch.");
    await choose('[data-ink-eraser="bite"]');
    await hold("ink");
    await page.locator("[data-glass-send-ink]").click();
    await says("board", "To board copies the line you click to the board.");
    await pickGrid(page, "24");
    await hold("ink");
    await says("ink", "Pen draws a thick blue line. Smart ink asks before changing it. On for the page: Grid.");
    // The row and the tool in hand share one shade.
    const shade = locator => locator.evaluate(node => getComputedStyle(node).backgroundColor);
    assert.equal(await shade(button("ink")), await shade(row()));
    await pickGrid(page, "off");
  });

  await check("page-pen: an extra page's pen goes off when the Highlighter is picked, the highlight shows, and the pen keeps its width", async () => {
    await useTool(page, '[data-glass-tool="extra-page"]');
    const spot = await lineBox("Golf");
    await page.mouse.click(spot.x + 40, spot.y + 8);
    const sheet = page.locator(".glass-extra-page"), pen = sheet.locator("[data-sheet-ink-toggle]");
    await pen.click();
    assert.deepEqual(await pressed(), ["page-pen"]);
    await sheet.locator(".glass-sheet-body").scrollIntoViewIfNeeded();
    const at = async (x, y) => { const box = await sheet.locator(".glass-sheet-body").boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
    const lines = () => sheet.locator("[data-sheet-stroke]").evaluateAll(items => items.map(item => item.getAttribute("stroke-width")));
    const level = async y => drag(await Promise.all(Array.from({ length: 11 }, (_, index) => at(0.1 + index * 0.05, y))));
    await level(0.25);
    await expect.poll(async () => (await lines()).length).toBe(1);
    await hold("highlighter");
    assert.deepEqual(await pressed(), ["highlighter"]);
    const [x, y] = await at(0.1, 0.5), [right] = await at(0.6, 0.5);
    const picture = async () => { await page.mouse.move(4, 880); await page.waitForTimeout(400); return page.screenshot({ clip: { x, y: y - 14, width: right - x, height: 28 } }); };
    const before = await picture();
    await level(0.5);
    assert.ok(!before.equals(await picture()), "the highlight drawn over the page can be seen");
    const count = (await lines()).length;
    await button("select").click();
    await pen.click();
    assert.deepEqual(await pressed(), ["page-pen"]);
    await level(0.75);
    await expect.poll(async () => (await lines()).length).toBe(count + 1);
    const widths = await lines();
    assert.equal(widths.at(-1), widths[0], "the page's pen draws as wide as before the Highlighter");
    await pen.click();
    await saved();
  });

  // The row calls black ink White on a dark page, so ink on an extra page has to turn light as the note's own ink does.
  await check("page-ink: the Pen, the Highlighter and the Eraser work on an extra page, in the dark theme too", async () => {
    const theme = await page.evaluate(() => { const was = localStorage.getItem("omarkie-theme"); localStorage.setItem("omarkie-theme", "omarchy-dark"); return was; });
    await page.reload();
    await shown();
    await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
    const sheet = page.locator(".glass-extra-page");
    await sheet.locator(".glass-sheet-body").scrollIntoViewIfNeeded();
    const at = async (x, y) => { const box = await sheet.locator(".glass-sheet-body").boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
    const level = async (from, to, y) => drag(await Promise.all(Array.from({ length: 11 }, (_, index) => at(from + index * (to - from) / 10, y))));
    // The file keeps a page's ink to a tenth of a unit; the line on screen has every digit until it is read back.
    const lines = () => sheet.locator("[data-sheet-stroke]").evaluateAll(items => items.map(item => ({ colour: item.getAttribute("stroke"), shown: getComputedStyle(item).stroke,
      points: item.getAttribute("points").split(/[ ,]/).map(part => Math.round(part * 10) / 10).join(" ") })));
    const old = (await lines()).length;
    const drawn = async count => { await expect.poll(async () => (await lines()).length).toBe(old + count); return (await lines()).slice(old); };
    await hold("ink");
    for (const [index, [colour, light]] of [["#1d4ed8", "rgb(143, 178, 255)"], ["#b42318", "rgb(255, 154, 138)"], ["#24292f", "rgb(233, 231, 226)"]].entries()) {
      await choose(`[data-ink-colour="${colour}"]`);
      await level(0.1, 0.8, 0.1 + index * 0.15);
      const made = (await drawn(index + 1)).at(-1);
      assert.deepEqual([made.colour, made.shown], [colour, light]);
    }
    assert.match(await said(), /^Pen draws a thin white line\./);
    await hold("highlighter");
    await level(0.1, 0.8, 0.9);
    assert.equal((await drawn(4)).at(-1).colour, "#f5d547");

    // One eraser drag bites several times and is one step back.
    const whole = await drawn(4);
    await hold("eraser");
    await level(0.35, 0.5, 0.4);
    const bitten = await drawn(5);
    assert.deepEqual(bitten.map(item => item.colour), ["#1d4ed8", "#b42318", "#24292f", "#24292f", "#f5d547"]);
    await page.locator(".glass-tray [data-glass-undo]").click();
    assert.deepEqual(await drawn(4), whole);
    await choose('[data-ink-eraser="stroke"]');
    await level(0.35, 0.4, 0.4);
    assert.deepEqual((await drawn(3)).map(item => item.colour), ["#1d4ed8", "#b42318", "#f5d547"]);
    await page.locator(".glass-tray [data-glass-undo]").click();
    assert.deepEqual(await drawn(4), whole);
    await saved();
    await page.evaluate(was => { if (was === null) localStorage.removeItem("omarkie-theme"); else localStorage.setItem("omarkie-theme", was); }, theme);
    await page.reload();
    await shown();
    await expect(page.locator("html")).toHaveAttribute("data-appearance", "light");
  });

  await check("arrow-row: one row edits the picked arrow, else the next one, and Delete removes a clicked arrow", async () => {
    const arrows = page.locator(".glass-arrow[data-arrow]"), rows = page.locator('[data-glass-palette="arrow"]');
    const draw = async (from, to) => {
      await hold("arrow");
      const count = await arrows.count(), a = await lineBox(from), b = await lineBox(to);
      await drag(Array.from({ length: 11 }, (_, index) => [a.x + 300 + index * 12, a.y + a.height / 2 + (b.y + b.height / 2 - a.y - a.height / 2) * index / 10]));
      await expect(arrows).toHaveCount(count + 1);
      await expect(rows).toHaveCount(1);
      return rows.getAttribute("data-arrow-tools");
    };
    await hold("arrow");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Next arrow");
    const first = await draw("Alpha", "Bravo");
    assert.ok(first, "the arrow just drawn is the one the row edits");
    await rows.locator('[data-arrow-style="curved"]').click();
    await rows.locator('[data-arrow-colour="red"]').click();
    await rows.locator("[data-arrow-label]").fill("leads to");
    await rows.locator("[data-arrow-label]").press("Enter");
    await expect(page.locator(`[data-arrow-label-text="${first}"]`)).toHaveText("leads to");
    // The row sits over the tool menu, clear of every word of the note it edits.
    const [rowBox, tray] = [await rows.boundingBox(), await page.locator(".glass-tray").boundingBox()];
    assert.ok(rowBox.y + rowBox.height <= tray.y + 1, "the row is above the tool menu");
    const second = await draw("Delta", "Echo");
    assert.notEqual(second, first);
    await button("select").click();
    const middle = await page.locator(`[data-arrow-path="${first}"]`).evaluate(node => { const point = node.getPointAtLength(node.getTotalLength() * 0.3).matrixTransform(node.getScreenCTM()); return [point.x, point.y]; });
    await page.mouse.click(...middle);
    await expect(rows).toHaveAttribute("data-arrow-tools", first);
    // A press on the page puts the arrow down; the label being typed is kept, as leaving any field keeps it.
    await rows.locator("[data-arrow-label]").fill("explains");
    const blank = await lineBox("Foxtrot");
    await page.mouse.click(blank.x + blank.width - 4, blank.y + blank.height / 2);
    await expect(rows).toHaveCount(0);
    await expect(page.locator(`[data-arrow-label-text="${first}"]`)).toHaveText("explains");
    await page.mouse.click(...middle);
    await expect(rows).toHaveAttribute("data-arrow-tools", first);
    await page.keyboard.press("Delete");
    await expect(page.locator(`.glass-arrow[data-arrow="${first}"]`)).toHaveCount(0);
    await expect(page.locator(`.glass-arrow[data-arrow="${second}"]`)).toHaveCount(1);
    await page.locator(".glass-tray [data-glass-undo]").click();
    await expect(page.locator(`.glass-arrow[data-arrow="${first}"]`)).toHaveCount(1);
    await saved();
  });

  await check("smart-states: a saved off stays off, a saved on starts as Ask first, and Automatic changes the stroke until Undo", async () => {
    const key = await page.evaluate(() => Object.keys(localStorage).find(name => localStorage[name] === "ask"));
    assert.ok(key, "Smart ink's choice is kept");
    const marks = (await strokes()).length;
    for (const [old, now] of [["off", "off"], ["on", "ask"], [null, "ask"]]) {
      // The app keeps its choice when it changes, so the old value is written last, just before the restart of the page.
      await page.evaluate(([key, old]) => { if (old) localStorage.setItem(key, old); else localStorage.removeItem(key); }, [key, old]);
      await page.reload();
      await shown();
      await hold("ink");
      await expect(page.locator('[data-glass-magic][aria-pressed="true"]')).toHaveAttribute("data-glass-magic", now);
    }
    // The note's ink is read after the tools are ready.
    await expect.poll(async () => (await strokes()).length).toBe(marks);
    await choose('[data-glass-magic="auto"]');
    assert.equal((await stroke(across(await lineBox("Foxtrot"), 0.95))).tool, "highlighter");
    await expect(offer()).toHaveAttribute("data-glass-gesture", "highlight");
    await page.locator("[data-gesture-undo]").click();
    await expect.poll(async () => (await strokes()).length).toBe(marks);
    await choose('[data-glass-magic="ask"]');
    await saved();
  });

  assert.equal(await readFile(file, "utf8"), source, "drawing never writes the note");
  await closeElectron(app);
  const before = await vaultBytes();
  assert.ok(Object.keys(before).some(name => name.includes("glass")), "the note has a glass file to leave alone");
  await open();
  await check("old-note: opening a note with marks and picking every ink tool leaves its files byte for byte", async () => {
    await expect(page.locator(".glass-arrow[data-arrow]")).toHaveCount(2);
    await expect(page.locator(".glass-extra-page")).toHaveCount(1);
    await expect.poll(async () => (await strokes()).length).toBeGreaterThan(5);
    for (const name of ["ink", "highlighter", "eraser", "arrow"]) await hold(name);
  });
  assert.deepEqual(errors, []);
  await closeElectron(app);
  assert.deepEqual(await vaultBytes(), before, "opening the note changed a file");
} finally {
  await closeElectron(app).catch(() => {});
}
console.log(`ink tools apart: ${checks - problems.length}/${checks} pass`);
assert.deepEqual(problems, [], `${problems.length} ink tool check(s) failed`);
