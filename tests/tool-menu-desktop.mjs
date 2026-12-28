// The tool menu in a window, with a real mouse and real keys, on this checkout or on an installed build
// (OMARKIE_EXECUTABLE and OMARKIE_APP, see desktop-launch.mjs). OMARKIE_SHOTS names a folder for one picture per check.
// OMARKIE_ONLY names the checks to run by how their names start, with commas between.
// Intent, from the ask to put tools that belong together behind one button: 17 buttons at rest instead of 36, every one of the
// 41 functions and every shortcut keeps a way in, only the tool in hand looks picked, a switch for the page never changes that
// tool, every list fits the window, and looking at an old note leaves its files alone.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import sharp from "sharp";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { closeList, findTool, openerOf, toolList } from "./glass-tray.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const shots = process.env.OMARKIE_SHOTS;
if (shots) await mkdir(shots, { recursive: true });

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-tool-menu-")));
const vault = path.join(home, "vault"), file = path.join(vault, "study.md"), lecture = path.join(home, "lecture.wav");
const lines = ["# Beta blockers", "", "**Beta blockers** are drugs that block beta-1 receptors in the heart.", "",
  "Metoprolol is a **cardioselective** agent: it acts mostly on beta-1 receptors.", "", "They are used for angina and for rate control in atrial fibrillation.", "",
  "Stopping them abruptly causes rebound tachycardia.", "", "Propranolol also blocks beta-2 receptors, so it can tighten the bronchi.", "",
  "Bradycardia and fatigue are common early effects.", "", "Start low and go slow in heart failure.", "", "![Heart](heart.png)", ""];
const source = lines.join("\n"), floated = lines.indexOf("Stopping them abruptly causes rebound tachycardia.") + 1;
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, "heart.png"), await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#f6e9e4"/><path d="M120 100 70 50a26 26 0 0 1 50-14 26 26 0 0 1 50 14z" fill="#b5483a"/></svg>')).png().toBuffer());
const record = { id: "fixture", path: file, name: "study.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

// One second of a 440 Hz tone, for the Timeline to follow.
const sound = Buffer.alloc(44 + 16_000);
sound.write("RIFF", 0); sound.writeUInt32LE(36 + 16_000, 4); sound.write("WAVEfmt ", 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
sound.writeUInt32LE(8_000, 24); sound.writeUInt32LE(16_000, 28); sound.writeUInt16LE(2, 32); sound.writeUInt16LE(16, 34); sound.write("data", 36); sound.writeUInt32LE(16_000, 40);
for (let index = 0; index < 8_000; index++) sound.writeInt16LE(Math.round(9_000 * Math.sin(2 * Math.PI * 440 * index / 8_000)), 44 + index * 2);
await writeFile(lecture, sound);

let app, page, checks = 0;
const errors = [], problems = [];
const tray = () => page.locator(".glass-tray"), button = name => tray().locator(`[data-glass-tool="${name}"]`);
const notice = () => page.locator(".glass-notice"), strokes = () => page.locator(".glass-ink path[data-ink]"), pageButton = () => tray().locator("[data-glass-page]");
// A long stroke is drawn in parts, one path for each paragraph it is beside.
const inkCount = () => strokes().evaluateAll(items => new Set(items.map(item => item.dataset.ink)).size);
async function check(name, run) {
  checks++;
  try { await run(); console.log(`PASS ${name}`); } catch (error) { problems.push(name); console.log(`FAIL ${name} :: ${error.message.slice(0, 900)}`); }
  if (shots) await page.screenshot({ path: path.join(shots, `${String(checks).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60).toLowerCase()}.png`) });
  await rest();
}
// Back to Select with nothing open and nothing on for the page.
async function rest() {
  await closeList(page);
  for (const close of ["[data-glass-scrub-close]", "[data-exam-close]", "[data-glass-trash-close]", ".board-close"]) {
    if (await page.locator(close).count()) await page.locator(close).first().click();
  }
  for (let turn = 0; turn < 4 && await page.locator('[role="dialog"]:visible').count(); turn++) await page.keyboard.press("Escape");
  await expect(page.locator('[role="dialog"]:visible')).toHaveCount(0);
  if (await button("select").getAttribute("aria-pressed") !== "true") await button("select").click();
  await expect(button("select")).toHaveAttribute("aria-pressed", "true");
  // Lets go of a picked thing.
  await page.keyboard.press("Escape");
}
const size = async (width, height) => {
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
};
async function open(first) {
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000 });
  page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  await size(1440, 900);
  await expect(page.getByRole("heading", { name: "Beta blockers", exact: true })).toBeVisible();
  if (first) {
    // A block set aside in an earlier session, so that Gather has something to bring home.
    await page.evaluate(async ([line, block]) => {
      const reply = await window.desktop.glass({ note: "study.md", action: "add", magnet: "t-old", fields: { kind: "tile", dx: 60, dy: 60, dw: 0, dh: 0, rotate: 0, fuse: false,
        anchor: { version: 2, landmarks: [{ kind: "block", block, headings: ["Beta blockers"], line }] } } });
      if (!reply?.ok) throw new Error(reply?.error ?? "the floating block was not added");
    }, [floated, lines[floated - 1]]);
    await page.reload();
  }
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  // The Draw button reads off until the saved state arrives, so ask for that state: a press on top of it would put the tools away.
  if (!await page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible === true)) await page.getByTestId("draw-toggle").click();
  await expect(tray()).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  if (first) {
    // A label on the picture, so that Hide labels has something to hide.
    const heart = page.locator('.rich-document img[alt="Heart"]');
    await heart.scrollIntoViewIfNeeded();
    await button("select").click();
    await (await findTool(page, '[data-glass-tool="label"]')).click();
    const box = await heart.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator("[data-label-input]").fill("Heart muscle");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-label] .glass-label-name")).toHaveText("Heart muscle");
    // The page shows a name before it is stored, and a reload drops a write still waiting its turn.
    await expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved");
    await page.locator(".rich-scroller").evaluate(node => { node.scrollTop = 0; });
    // The first check reads the menu as it stands before any tool is picked from a list.
    await page.evaluate(() => localStorage.removeItem("omarkie-glass-families"));
    await page.reload();
    await expect(tray()).toBeVisible();
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  }
}
async function vaultBytes(folder = vault, found = {}) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await vaultBytes(full, found);
    else found[path.relative(vault, full)] = createHash("sha256").update(await readFile(full)).digest("hex");
  }
  return found;
}

// Along the menu and into a list with the arrow keys, as a person without a mouse goes.
async function walkTo(target) {
  await tray().locator('button[tabindex="0"]').first().focus();
  for (let step = 0; step < 24; step++) {
    if (await target.evaluate(node => node === document.activeElement)) return;
    await page.keyboard.press("ArrowRight");
  }
  throw new Error("the arrow keys do not reach the button");
}
// The buttons under Pen: outside the tool menu, so the Tab key reaches them.
const inkRow = selector => /^\[data-glass-(?:magic|ocr|send-ink|merge-ink)/.test(selector) ? page.locator(`[data-ink-palette] ${selector}`) : null;
const way = selector => /^\[data-grid-size/.test(selector) ? pageButton() : openerOf(page, selector);
const presses = {
  mouse: async selector => {
    const target = inkRow(selector) ?? (/^\[data-grid-size/.test(selector) ? (await findTool(page, "[data-glass-grid]")).locator(selector) : await findTool(page, selector));
    // A tool without the program it needs is marked unavailable and still answers a click with how to set one up.
    await target.click({ force: await target.getAttribute("aria-disabled") === "true" });
  },
  keys: async selector => {
    const below = inkRow(selector);
    if (below) {
      await walkTo(button("ink"));
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press("Tab");
        if (await below.evaluate(node => node === document.activeElement)) { await page.keyboard.press("Enter"); return; }
      }
      throw new Error("the Tab key does not reach the button under Pen");
    }
    const opener = way(selector), face = tray().locator(selector);
    if (!opener || await face.count()) { await walkTo(face); await page.keyboard.press("Enter"); return; }
    // A switch leaves its list open with the focus in it.
    if (!await toolList(page).locator(selector).count()) { await walkTo(opener); await page.keyboard.press("Enter"); }
    const row = toolList(page).locator(selector);
    for (let step = 0; step < 14; step++) {
      await expect(toolList(page).locator(":focus")).toHaveCount(1);
      if (await row.evaluate(node => node === document.activeElement || node.contains(document.activeElement))) { await page.keyboard.press("Enter"); return; }
      await page.keyboard.press("ArrowDown");
    }
    throw new Error("the arrow keys do not reach the tool in its list");
  },
};
const inHand = name => () => expect(button(name)).toHaveAttribute("aria-pressed", "true");
const shows = selector => () => expect(page.locator(selector).first()).toBeVisible();
const says = text => () => expect(notice()).toContainText(text);
// A switch is pressed twice, so that the page is as it was: on, then off.
const switches = (selector, effect) => async press => {
  await press(selector);
  await expect(toolList(page).locator(selector)).toHaveAttribute("aria-checked", "true");
  await effect(true);
  await press(selector);
  await expect(toolList(page).locator(selector)).toHaveAttribute("aria-checked", "false");
  await effect(false);
};
// In the margin left of the text, where nothing a check adds to the page covers it.
async function draw(level = 0) {
  await button("ink").click();
  await page.locator('[data-glass-magic="off"]').click();
  const before = await inkCount();
  await page.mouse.move(300, 140 + level);
  await page.mouse.down();
  for (let step = 1; step < 14; step++) await page.mouse.move(300 + step * 14, 140 + level + Math.sin(step / 2) * 8);
  await page.mouse.up();
  await expect.poll(inkCount).toBe(before + 1);
  return before;
}
const gridIs = size => async press => {
  await press(`[data-grid-size="${size}"]`);
  await expect(page.locator(`[data-grid-size="${size}"]`)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".glass-grid")).toHaveCount(size === "off" ? 0 : 1);
};
const gridSizes = async press => { for (const size of ["8", "16", "24", "off"]) await gridIs(size)(press); };

// Each function of the menu: its name, its control, and what a person sees once it is used. A function that needs more than one
// press, or something on the page first, brings its own steps as the only entry after the name.
const functions = [
  ["Select", async press => { await button("ink").click(); await press('[data-glass-tool="select"]'); await inHand("select")(); }],
  ["Pen", '[data-glass-tool="ink"]', shows('[data-ink-palette="pen"]')],
  ["Highlighter", '[data-glass-tool="highlighter"]', shows('[data-ink-palette="highlighter"]')],
  ["Eraser", '[data-glass-tool="eraser"]', shows('[data-ink-palette="eraser"]')],
  ["Arrow", '[data-glass-tool="arrow"]', shows('[data-glass-palette="arrow"]')],
  ["Sticker", '[data-glass-tool="sticker"]', shows('[data-glass-palette="sticker"]')],
  ["Media", "[data-glass-media]", shows("[data-glass-media-menu]")],
  ["Card", '[data-glass-tool="card"]', () => expect(tray().locator('[data-glass-tool="card"][aria-pressed="true"]').or(page.getByRole("dialog", { name: "New card" }))).toBeVisible()],
  ["Exam mode", "[data-exam-toggle]", shows("[data-exam-close]")],
  ["Trash", "[data-glass-trash]", shows(".glass-trash")],
  ["Help", ".help-button", shows(".help-pop")],
  ["Undo", async press => { const before = await draw(); await press("[data-glass-undo]"); await expect.poll(inkCount).toBe(before); }],
  ["Redo", async press => {
    const before = await draw();
    await tray().locator("[data-glass-undo]").click();
    await expect.poll(inkCount).toBe(before);
    await press("[data-glass-redo]");
    await expect.poll(inkCount).toBe(before + 1);
  }],
  ["Smart ink", async press => { await button("ink").click(); await press('[data-glass-magic="auto"]'); await expect(page.locator("[data-ink-line]")).toContainText("Smart ink can change it by itself"); }],
  ["Read ink", async press => {
    await button("ink").click();
    const read = page.locator("[data-glass-ocr]"), missing = await read.getAttribute("aria-disabled") === "true";
    await press("[data-glass-ocr]");
    if (missing) await expect(notice()).toHaveText(await read.getAttribute("aria-description")); else await expect(read).toHaveAttribute("aria-pressed", "true");
  }],
  ["Send ink to board", async press => { await draw(10); await press("[data-glass-send-ink]"); await expect(page.locator("[data-ink-line]")).toContainText("copies the line you click to the board"); }],
  ["Merge ink down", async press => { await draw(25); await press("[data-glass-merge-ink]"); await expect(page.locator("[data-glass-merge-dialog]")).toContainText("Ink → SVG picture"); }],
  ["Sticky note", '[data-glass-tool="sticky"]', inHand("sticky")],
  ["Paper clip", '[data-glass-tool="clip"]', inHand("clip")],
  ["Extra page", '[data-glass-tool="extra-page"]', shows('[data-glass-palette="extra-page"]')],
  ["Scissors", '[data-glass-tool="cutout"]', shows('[data-glass-palette="cutout"]')],
  ["Image", async press => { const chooser = page.waitForEvent("filechooser", { timeout: ceiling }); await press('[data-glass-tool="image"]'); assert.match(await (await chooser).element().getAttribute("accept"), /image/); }],
  ["Sketch", "[data-glass-board]", shows(".board-close, .board-picker")],
  ["Label", '[data-glass-tool="label"]', inHand("label")],
  ["Tracing sheet", '[data-glass-tool="trace"]', shows('[data-glass-palette="trace"]')],
  ["Ruler and angle", '[data-glass-tool="measure"]', shows("[data-measure-hint]")],
  ["Compare images", "[data-glass-compare]", () => expect(page.getByRole("dialog", { name: "Compare two images" })).toBeVisible()],
  ["Ask here", "[data-glass-ask-here]", shows("[data-bubble-panel]:not([hidden])")],
  // No AI agent is set up here, so asking leads to where one is set up.
  ["Ask AI", "[data-glass-ask]", shows("[data-agent-settings]")],
  ["Study it up", "[data-glass-study-up]", says("Study it up added")],
  ["Find videos and pictures online", "[data-glass-study-find]", shows("[data-study-find-queries]")],
  ["Grid", gridSizes],
  ["Glass tiles", switches("[data-glass-tiles]", on => expect(page.locator(".glass-tile").first()).toBeVisible({ visible: on }))],
  ["Hide labels", switches("[data-labels-hide]", async on => {
    const label = page.locator("[data-label]");
    if (on) {
      await expect(pageButton()).toHaveAttribute("data-dot", "true");
      await expect(label).toHaveAttribute("data-hidden", "true");
      await expect(label.locator(".glass-label-name")).toHaveCount(0);
    } else {
      await expect(pageButton()).not.toHaveAttribute("data-dot");
      await expect(label.locator(".glass-label-name")).toHaveText("Heart muscle");
    }
  })],
  ["Move tiles", async press => {
    await press("[data-glass-tiles]");
    await press('[data-glass-tool="tile"]');
    await expect(pageButton()).toHaveAttribute("aria-pressed", "true");
    await press("[data-glass-tiles]");
    await expect(pageButton()).not.toHaveAttribute("aria-pressed", "true");
  }],
  ["Gather", async press => {
    await expect(page.locator(".floating-block")).toHaveCount(1);
    await press("[data-glass-gather]");
    await expect(page.locator(".floating-block")).toHaveCount(0);
    await tray().locator("[data-glass-undo]").click();
    await expect(page.locator(".floating-block")).toHaveCount(1);
  }],
  ["Time scrub", "[data-glass-scrub-open]", shows("[data-glass-scrub-range]")],
  ["Voice to sticky", '[data-glass-tool="voice"]', says("Set up voice")],
  ["Voice memo", '[data-glass-tool="memo"]', says("Set up voice")],
  ["Record lecture", '[data-glass-tool="lecture"]', says("Set up voice")],
  ["Timeline", async press => {
    const before = await page.locator(".glass-timeline").count();
    await press('[data-glass-tool="timeline"]');
    await expect(page.locator(".glass-timeline")).toHaveCount(before + 1);
  }],
];
assert.equal(functions.length, 41);

const wanted = process.env.OMARKIE_ONLY?.split(",");
const runs = name => !wanted || wanted.some(part => name.startsWith(part));
const checkIf = (name, run) => runs(name) ? check(name, run) : undefined;

try {
  await open(true);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, lecture);

  await checkIf("count: 17 buttons at rest at 1440 pixels, in the agreed order, with words on all but Undo, Redo and Help", async () => {
    const buttons = await tray().locator("button:not(.glass-tray-more)").evaluateAll(items => items.map(item => item.innerText.trim()));
    assert.deepEqual(buttons, ["Select", "Sticky", "Image", "Media", "Pen", "Highlight", "Eraser", "Arrow", "Sticker", "Card", "Exam", "Ask", "Page", "", "", "Trash", "?"]);
    // Only the three families whose button keeps the last tool have a small arrow beside it.
    assert.deepEqual(await tray().locator(".glass-tray-more").evaluateAll(items => items.map(item => item.dataset.glassMore)), ["sticky", "picture", "ask"]);
  });

  for (const [hand, press] of Object.entries(presses)) {
    for (const [name, control, effect] of functions) {
      await checkIf(`${hand}: ${name}`, async () => {
        if (typeof control === "function") await control(press);
        else { await press(control); await effect(); }
      });
    }
  }

  // The keys of the old menu, each with what it did there. Shift for a straight highlight has its owner in ink-tools-apart-desktop.
  const key = (name, run) => checkIf(`shortcut: ${name}`, run);
  for (const [letter, name] of [["p", "ink"], ["h", "highlighter"], ["e", "eraser"]]) await key(letter.toUpperCase(), async () => { await page.keyboard.press(letter); await inHand(name)(); });
  await key("Escape", async () => { await button("arrow").click(); await inHand("arrow")(); await page.keyboard.press("Escape"); await inHand("select")(); });
  await key("Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y", async () => {
    const before = await draw(40);
    for (const [press, count] of [["Control+z", before], ["Control+Shift+z", before + 1], ["Control+z", before], ["Control+y", before + 1]]) {
      await page.keyboard.press(press);
      await expect.poll(inkCount).toBe(count);
    }
  });
  await key("?", async () => { await page.keyboard.press("?"); await shows(".help-pop, .help-window, [role='dialog']")(); });
  await key("Alt+?", async () => { await page.keyboard.press("Alt+Shift+Slash"); await shows("[data-bubble-panel]:not([hidden])")(); });
  await key("N", async () => {
    const before = await page.locator(".glass-note").count();
    await page.keyboard.press("n");
    await expect(page.locator(".glass-note")).toHaveCount(before + 1);
    await expect(tray().locator('[data-glass-family="sticky"] [data-glass-tool="sticky"]')).toBeVisible();
    await page.keyboard.press("Escape");
  });
  // Code block has the same key in the text; with the tools on, the page is read-only and the key is the clip's.
  await key("Ctrl+Shift+K", async () => {
    const before = await page.locator(".glass-clip").count();
    await page.keyboard.press("Control+Shift+K");
    await expect(page.locator(".glass-clip")).toHaveCount(before + 1);
    await expect(tray().locator('[data-glass-family="sticky"] [data-glass-tool="clip"]')).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await key("Delete on a picked sticker", async () => {
    await button("sticker").click();
    const before = await page.locator(".glass-sticker").count();
    await page.mouse.click(420, 640);
    await expect(page.locator(".glass-sticker")).toHaveCount(before + 1);
    await button("select").click();
    await page.locator(".glass-sticker").last().click();
    await expect(page.locator(".glass-sticker[data-selected]")).toHaveCount(1);
    await page.keyboard.press("Delete");
    await expect(page.locator(".glass-sticker")).toHaveCount(before);
  });
  await key("Card still drags onto the page", async () => {
    const from = await button("card").boundingBox();
    await page.mouse.move(from.x + 20, from.y + 14);
    await page.mouse.down();
    await page.mouse.move(700, 600, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole("dialog", { name: "New card" })).toBeVisible();
  });

  // The picked look, read from the drawn colours, so that a style alone cannot make a second button look picked.
  const looksPicked = () => tray().locator("button:not(.glass-tray-more)").evaluateAll(items => {
    const shades = items.map(item => { const style = getComputedStyle(item); return `${style.backgroundColor} ${style.borderTopColor}`; });
    const plain = shades.toSorted((one, two) => shades.filter(shade => shade === two).length - shades.filter(shade => shade === one).length)[0];
    return items.filter((_, index) => shades[index] !== plain).map(item => item.innerText.trim());
  });
  await checkIf("one-picked: only the tool in hand looks picked, with everything on for the page and Exam on", async () => {
    await presses.mouse('[data-grid-size="16"]');
    for (const selector of ["[data-glass-tiles]", "[data-labels-hide]"]) await presses.mouse(selector);
    await closeList(page);
    await tray().locator("[data-exam-toggle]").click();
    await expect(tray().locator("[data-dot]")).toHaveCount(2);
    for (const [selector, word] of [["select", "Select"], ["ink", "Pen"], ["highlighter", "Highlight"], ["eraser", "Eraser"], ["arrow", "Arrow"], ["sticker", "Sticker"], ["sticky", "Sticky"], ["clip", "Clip"], ["extra-page", "Extra"], ["cutout", "Cut"], ["label", "Label"], ["trace", "Trace"], ["measure", "Ruler"]]) {
      await presses.mouse(`[data-glass-tool="${selector}"]`);
      await page.mouse.move(420, 760);
      await expect.poll(looksPicked, { message: `with ${word} in hand` }).toEqual([word]);
    }
    await tray().locator("[data-exam-toggle]").click();
    for (const selector of ["[data-glass-tiles]", "[data-labels-hide]", '[data-grid-size="off"]']) await presses.mouse(selector);
    await closeList(page);
    await expect(tray().locator("[data-dot]")).toHaveCount(0);
  });

  await checkIf("page-switches: Grid, Glass tiles and Hide labels leave the tool in hand and the ink as they were, with the list open", async () => {
    await draw(0);
    await button("select").click();
    const drawn = () => strokes().evaluateAll(items => items.map(item => [item.dataset.ink, item.getAttribute("d"), item.dataset.inkColour, item.getAttribute("stroke-width")].join(" ")));
    for (const tool of ["ink", "highlighter", "eraser", "arrow"]) {
      await button(tool).click();
      const before = await drawn(), settings = await page.locator("[data-ink-palette] [aria-pressed]").evaluateAll(items => items.map(item => item.getAttribute("aria-pressed")).join());
      assert.ok(before.length > 0, "there is ink on the page to compare");
      for (const selector of ['[data-grid-size="24"]', "[data-glass-tiles]", "[data-labels-hide]", '[data-grid-size="off"]', "[data-glass-tiles]", "[data-labels-hide]"]) {
        await presses.mouse(selector);
        await expect(toolList(page)).toBeVisible();
        await inHand(tool)();
        assert.deepEqual(await drawn(), before, `${selector} with ${tool} in hand`);
      }
      await closeList(page);
      assert.equal(await page.locator("[data-ink-palette] [aria-pressed]").evaluateAll(items => items.map(item => item.getAttribute("aria-pressed")).join()), settings);
    }
  });

  const openers = [["[data-glass-more='sticky']", 4], ["[data-glass-more='picture']", 6], ["[data-glass-more='ask']", 4], ["[data-glass-media]", 8], ["[data-glass-page]", 7]];
  await checkIf("keyboard-lists: arrows, Home and End move in a list, Escape closes only the list and gives the focus back", async () => {
    await button("ink").click();
    for (const [selector] of openers) {
      const opener = tray().locator(selector), focused = place => toolList(page).locator("[role^='menuitem']").evaluateAll((items, place) => items.at(place) === document.activeElement, place);
      await walkTo(opener);
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => focused(0), { message: `${selector} opens on its first row` }).toBe(true);
      await page.keyboard.press("End");
      await expect.poll(() => focused(-1)).toBe(true);
      for (const side of ["ArrowLeft", "ArrowRight"]) {
        await page.keyboard.press(side);
        assert.ok(await focused(-1), `${side} on a row of ${selector} leaves the focus on it`);
      }
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => focused(0)).toBe(true);
      await page.keyboard.press("ArrowUp");
      await expect.poll(() => focused(-1)).toBe(true);
      await page.keyboard.press("Home");
      await expect.poll(() => focused(0)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(toolList(page)).toHaveCount(0);
      await expect(opener).toBeFocused();
      await inHand("ink")();
    }
    const more = tray().locator("[data-glass-more='ask']");
    await presses.keys("[data-glass-ask-here]");
    await rest();
    await presses.keys("[data-glass-ask]");
    await expect(page.locator("[data-agent-settings]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-agent-settings]")).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  await checkIf("narrow: at the narrowest window every list stays inside it and every row can be reached", async () => {
    await size(660, 500);
    for (const [selector, rows] of openers) {
      const opener = tray().locator(selector);
      await opener.scrollIntoViewIfNeeded();
      await opener.click();
      const list = toolList(page), box = await list.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 660 && box.y + box.height <= 500, `${selector}: ${JSON.stringify(box)}`);
      const items = await list.locator("[role^='menuitem']").all();
      assert.ok(items.length >= rows, `${selector} has ${items.length} rows`);
      for (const item of items) {
        await item.scrollIntoViewIfNeeded();
        const row = await item.boundingBox();
        assert.ok(row.x >= box.x && row.x + row.width <= box.x + box.width + 1 && row.y >= box.y - 1 && row.y + row.height <= box.y + box.height + 1, `${selector}: a row is cut off`);
      }
      if (shots) await page.screenshot({ path: path.join(shots, `narrow-${selector.replace(/[^a-z]+/g, "-")}.png`) });
      await closeList(page);
    }
    await expect(tray().locator(".glass-tray-label").first()).toBeHidden();
    await size(1440, 900);
  });

  await checkIf("restart: the grid, Glass tiles, Smart ink and the last tool of Sticky, Picture and Ask are as they were left", async () => {
    await presses.mouse('[data-grid-size="24"]');
    await presses.mouse("[data-glass-tiles]");
    await closeList(page);
    await button("ink").click();
    await presses.mouse('[data-glass-magic="auto"]');
    for (const selector of ['[data-glass-tool="clip"]', '[data-glass-tool="label"]', "[data-glass-ask-here]"]) { await presses.mouse(selector); await rest(); }
    await expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved");
    await closeElectron(app);
    await open(false);
    for (const [family, selector] of [["sticky", '[data-glass-tool="clip"]'], ["picture", '[data-glass-tool="label"]'], ["ask", "[data-glass-ask-here]"]]) await expect(tray().locator(`[data-glass-family="${family}"] ${selector}`)).toBeVisible();
    await expect(page.locator(".glass-grid")).toHaveCount(1);
    await expect(page.locator(".glass-tile").first()).toBeVisible();
    await pageButton().click();
    await expect(toolList(page).locator('[data-grid-size="24"]')).toHaveAttribute("aria-checked", "true");
    await expect(toolList(page).locator("[data-glass-tiles]")).toHaveAttribute("aria-checked", "true");
    await closeList(page);
    await button("ink").click();
    await expect(page.locator('[data-glass-magic="auto"]')).toHaveAttribute("aria-pressed", "true");
    await presses.mouse("[data-glass-tiles]");
    await presses.mouse('[data-grid-size="off"]');
  });

  await checkIf("old-note: opening an old note and looking in every list leaves its files as they were", async () => {
    await expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved");
    await closeElectron(app);
    const before = await vaultBytes();
    assert.ok(Object.keys(before).length > 1, "the note has saved marks beside it");
    await open(false);
    await button("select").click();
    for (const [selector] of openers) { await tray().locator(selector).click(); await expect(toolList(page)).toBeVisible(); await closeList(page); }
    await closeElectron(app);
    assert.deepEqual(await vaultBytes(), before);
    await open(false);
  });
} finally {
  await closeElectron(app).catch(error => problems.push(`close: ${error.message}`));
}
console.log(`tool menu: ${checks - problems.length}/${checks} pass`);
assert.deepEqual(errors, []);
assert.deepEqual(problems, []);
