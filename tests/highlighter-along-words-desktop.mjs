import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { closeView, openView } from "./shell-views.mjs";

// A highlight shows as kept only once its file is synced, so these waits follow the disk; the ceiling ends a wait whose result never comes.
const expect = playwrightExpect.configure({ timeout: ceiling });
// Intent: the ask that the Highlighter can colour the words themselves, so the highlight moves with the text, and that
// it saves the very highlight the menu for selected words saves. Real mouse and keyboard, a fresh profile, every cell run.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-along-words-")));
const vault = path.join(home, "vault"), file = path.join(vault, "study.md"), journal = path.join(vault, ".omarkie", "store.jsonl");
const long = "Alpha recalls the answer before looking it up, then checks it against the source, writes down what was missed, comes back tomorrow, and tests the same idea again without the book open on the desk or in the hand, so that the next session starts from what is still weak.";
const source = `# Study notes\n\n${long}\n\nHard wrapped lines keep\ntheir words apart.\n\n- Bravo item in a list\n- Charlie item in **bold** list\n- Delta last item\n\nEcho **strong words** and [a link](https://example.com) here.\n\n![A chart](chart.png)\n\nGolf leaves the page as it was.\n`;
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, "chart.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const record = { id: "fixture", path: file, name: "study.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

let app, page, checks = 0;
const errors = [], problems = [], shots = process.env.OMARKIE_QA_DIR;
async function check(name, run) {
  checks++;
  try { await run(); console.log(`PASS ${name}`); } catch (error) { problems.push(name); console.log(`FAIL ${name} :: ${error.message.slice(0, 900)}`); }
  if (shots) await page.screenshot({ path: path.join(shots, `${String(checks).padStart(2, "0")}-${name.split(":")[0]}.png`) });
}
const button = name => page.locator(`.glass-tray [data-glass-tool="${name}"]`);
const hold = async name => {
  if (await button(name).getAttribute("aria-pressed") !== "true") await button(name).click();
  await expect(button(name)).toHaveAttribute("aria-pressed", "true");
};
const choose = async selector => { await page.locator(`button${selector}`).click(); await expect(page.locator(`button${selector}`)).toHaveAttribute("aria-pressed", "true"); };
const words = async colour => { await hold("highlighter"); await choose('[data-ink-way="words"]'); if (colour) await choose(`[data-word-colour="${colour}"]`); };
const said = () => page.locator("[data-ink-line]").textContent().then(text => text.replace(/\s+/g, " ").trim());
const undo = () => page.locator(".glass-tray [data-glass-undo]").click(), redo = () => page.locator(".glass-tray [data-glass-redo]").click();

// Client box of one character of a phrase that lies in one text node.
const charBox = (phrase, index) => page.evaluate(({ phrase, index }) => {
  const walker = document.createTreeWalker(document.querySelector(".document-editor:not([hidden]) .rich-document"), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf(phrase);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at + index); range.setEnd(node, at + index + 1);
    const rect = range.getClientRects()[0];
    return { left: rect.left, right: rect.right, y: (rect.top + rect.bottom) / 2 };
  }
  throw new Error(`phrase not on the page: ${phrase}`);
}, { phrase, index });
// From inside the first word to inside the last one; `edge` presses and lets go at the outer edges, as the menu's selection needs.
async function drag(first, last, edge = false) {
  const from = await charBox(first, 0), to = await charBox(last, last.length - 1);
  await page.mouse.move(edge ? from.left + 0.5 : (from.left + from.right) / 2 + 3, from.y);
  await page.mouse.down();
  await page.mouse.move(edge ? to.right - 0.5 : (to.left + to.right) / 2 - 3, to.y, { steps: 8 });
  await page.mouse.up();
}
// The painted words as a person reads them: the note's own ** and [ stay in the page, hidden.
const painted = () => page.evaluate(() => [...CSS.highlights].filter(([name]) => name.startsWith("study-"))
  .map(([name, ranges]) => `${name.slice(6)}: ${[...ranges].map(range => range.toString()).join(" ").replace(/\*\*|\[/g, "").replace(/\s+/g, " ").trim()}`).sort());
const live = () => page.evaluate(() => [...CSS.highlights.keys()].filter(name => name.startsWith("words-")));
// What the store holds now: the last line written for each highlight, and none that was taken away.
async function marks() {
  const last = new Map();
  for (const line of (await readFile(journal, "utf8").catch(() => "")).split("\n").filter(Boolean)) {
    const { entry } = JSON.parse(line);
    if (entry.type === "mark") last.set(entry.id, entry);
  }
  return [...last.values()].filter(entry => !entry.deleted);
}
const strokes = () => page.locator(".glass-ink path[data-ink]").evaluateAll(items => items.map(item => ({ id: item.dataset.ink, tool: item.dataset.inkTool, height: item.getBoundingClientRect().height })));
async function vaultBytes(folder = vault, found = {}) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await vaultBytes(full, found);
    else found[path.relative(vault, full)] = createHash("sha256").update(await readFile(full)).digest("hex");
  }
  return found;
}
async function open() {
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(page.getByRole("heading", { name: "Study notes", exact: true })).toBeVisible();
}
const ready = async () => {
  await expect(button("highlighter")).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
};

try {
  await open();
  await page.getByTestId("draw-toggle").click();
  await ready();

  await check("three-ways: the Highlighter starts on Straight, and Along words shows only its colours and says what it does", async () => {
    await hold("highlighter");
    await expect(page.locator('[data-ink-way="straight"]')).toHaveAttribute("aria-pressed", "true");
    assert.deepEqual(await page.locator("[data-ink-way]").allTextContents(), ["Straight", "Freehand", "Along words"]);
    await choose('[data-ink-way="words"]');
    assert.equal(await said(), "Highlighter marks words in yellow as you drag.");
    await expect(page.locator("[data-ink-palette] [data-word-colour]")).toHaveCount(8);
    for (const other of ["button[data-ink-colour]", "[data-ink-width]", "[data-smart-ink]"]) await expect(page.locator(`[data-ink-palette] ${other}`)).toHaveCount(0);
  });

  await check("no-word: a click on a word, a drag beside the text and a drag over a picture change nothing", async () => {
    const before = await vaultBytes(), word = await charBox("Golf", 1), chart = await page.locator('.rich-document img[alt="A chart"]').boundingBox();
    const title = await charBox("Study notes", 10);
    await page.mouse.click(word.left, word.y);
    for (const [x, y] of [[title.right + 120, title.y], [chart.x + chart.width / 2, chart.y + chart.height / 2]]) {
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y, { steps: 3 }); await page.mouse.up();
    }
    // The next drag's write queues behind anything those left, so its arrival shows they left nothing.
    await drag("Golf", "Golf");
    await expect.poll(painted).toEqual(["yellow: Golf"]);
    assert.deepEqual((await marks()).map(entry => entry.anchor.quote), ["Golf"]);
    await undo();
    await expect.poll(painted).toEqual([]);
    const after = await vaultBytes();
    for (const name of Object.keys(before)) assert.equal(after[name], before[name], name);
    assert.deepEqual(await strokes(), []);
  });

  // [what is dragged, first word, last word, colour, the words it colours]
  for (const [name, first, last, colour, wanted] of [
    ["one line", "answer", "looking", "yellow", "answer before looking"],
    ["two lines", "tomorrow", "session", "green", long.slice(long.indexOf("tomorrow"), long.indexOf("session") + 7)],
    ["wrapped source", "wrapped", "words", "blue", "wrapped lines keep their words"],
    ["a list", "Bravo", "bold", "pink", "Bravo item in a list Charlie item in bold"],
    ["bold and a link", "Echo", "link", "purple", "Echo strong words and a link"],
  ]) await check(`same-record ${name}: Along words saves the highlight the menu saves`, async () => {
    if (name === "two lines") assert.ok((await charBox("tomorrow", 0)).y + 10 < (await charBox("session", 0)).y, "the words lie on two lines");
    await hold("select");
    await drag(first, last, true);
    await page.locator(`.layers-selection [data-colour="${colour}"]`).click();
    await expect.poll(painted).toEqual([`${colour}: ${wanted}`]);
    const [menu, ...others] = await marks();
    assert.equal(others.length, 0);
    await undo();
    await expect.poll(painted).toEqual([]);
    await words(colour);
    await drag(first, last);
    await expect.poll(painted).toEqual([`${colour}: ${wanted}`]);
    const [mine, ...more] = await marks();
    assert.equal(more.length, 0);
    assert.notEqual(mine.id, menu.id);
    assert.deepEqual({ ...mine, id: "", at: "" }, { ...menu, id: "", at: "" });
    await undo();
    await expect.poll(painted).toEqual([]);
  });

  await check("no-blink: from the drag to the kept highlight the words are never without colour, and the drag's own paint goes", async () => {
    await words("red");
    const from = await charBox("checks", 0), to = await charBox("source", 5);
    await page.mouse.move(from.left + 3, from.y); await page.mouse.down(); await page.mouse.move(to.left, to.y, { steps: 5 });
    await expect.poll(live).toEqual(["words-red"]);
    await page.evaluate(() => {
      window.bare = 0; window.kept = false;
      const look = () => {
        const names = [...CSS.highlights.keys()];
        if (!names.includes("words-red") && !names.includes("study-red")) window.bare++;
        window.kept ||= names.includes("study-red");
        if (!window.kept || names.includes("words-red")) requestAnimationFrame(look); else window.looked = true;
      };
      look();
    });
    await page.mouse.up();
    await page.waitForFunction(() => window.looked);
    assert.equal(await page.evaluate(() => window.bare), 0);
    assert.deepEqual(await live(), []);
  });

  await check("undo-redo: Undo takes the highlight away and Redo brings it back, by button and by key", async () => {
    const wanted = ["red: checks it against the source"];
    assert.deepEqual(await painted(), wanted);
    await undo(); await expect.poll(painted).toEqual([]);
    await redo(); await expect.poll(painted).toEqual(wanted);
    await page.keyboard.press("Control+z"); await expect.poll(painted).toEqual([]);
    await page.keyboard.press("Control+Shift+z"); await expect.poll(painted).toEqual(wanted);
    assert.deepEqual((await marks()).map(entry => entry.colour), ["red"]);
  });

  await check("backwards: a drag from the last word to the first colours the same words", async () => {
    await words("orange");
    const from = await charBox("page", 2), to = await charBox("Golf", 1);
    await page.mouse.move(from.left, from.y); await page.mouse.down(); await page.mouse.move(to.right, to.y, { steps: 6 }); await page.mouse.up();
    await expect.poll(painted).toEqual(["orange: Golf leaves the page", "red: checks it against the source"]);
    await undo();
    await expect.poll(painted).toEqual(["red: checks it against the source"]);
  });

  await check("ink-as-before: Straight and Freehand still leave ink, and Undo takes back whichever came last", async () => {
    await choose('[data-ink-way="straight"]');
    const from = await charBox("Golf", 0), before = (await marks()).length;
    const across = async (wave = 0) => {
      await page.mouse.move(from.left, from.y); await page.mouse.down();
      for (let step = 1; step <= 24; step++) await page.mouse.move(from.left + step * 7, from.y + Math.sin(step / 2) * wave);
      await page.mouse.up();
    };
    await across(12);
    await expect.poll(async () => (await strokes()).map(item => item.tool)).toEqual(["highlighter"]);
    const [flat] = await strokes();
    await choose('[data-ink-way="freehand"]');
    await across(12);
    await expect.poll(async () => (await strokes()).length).toBe(2);
    const curve = (await strokes()).find(item => item.id !== flat.id);
    assert.ok(curve.height - flat.height >= 10, `Freehand keeps the curve, Straight does not: ${curve.height} and ${flat.height}`);
    assert.equal((await marks()).length, before, "ink adds no highlight to the words");
    await words("gray");
    await drag("Delta", "Delta last");
    await expect.poll(async () => (await marks()).length).toBe(before + 1);
    assert.equal((await strokes()).length, 2, "a highlight on the words adds no ink");
    await undo(); await expect.poll(async () => (await marks()).length).toBe(before);
    assert.equal((await strokes()).length, 2);
    await undo(); await expect.poll(async () => (await strokes()).map(item => item.id)).toEqual([flat.id]);
  });

  // Intent: each Undo takes back the newest step, so a run of highlights never costs the person older work.
  await check("run: after an ink stroke and two drags, Undo takes the highlights back newest first and leaves the stroke, and Redo mirrors it", async () => {
    const red = "red: checks it against the source", before = (await strokes()).length, from = await charBox("Echo", 0);
    await choose('[data-ink-way="straight"]');
    await page.mouse.move(from.left, from.y); await page.mouse.down(); await page.mouse.move(from.left + 150, from.y, { steps: 12 }); await page.mouse.up();
    await expect.poll(async () => (await strokes()).length).toBe(before + 1);
    await words("blue"); await drag("Delta", "last");
    await words("pink"); await drag("Golf", "page");
    const both = ["blue: Delta last", "pink: Golf leaves the page", red];
    await expect.poll(painted).toEqual(both);
    await undo(); await expect.poll(painted).toEqual(["blue: Delta last", red]);
    await undo(); await expect.poll(painted).toEqual([red]);
    assert.equal((await strokes()).length, before + 1, "the older ink stroke stays");
    await redo(); await expect.poll(painted).toEqual(["blue: Delta last", red]);
    await redo(); await expect.poll(painted).toEqual(both);
    // Two presses in a row, the second before the first is drawn, still take back two different highlights.
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    await expect.poll(painted).toEqual([red]);
    assert.equal((await strokes()).length, before + 1, "the older ink stroke stays");
    await undo(); await expect.poll(async () => (await strokes()).length).toBe(before);
  });

  await check("hidden-sheet: a highlight made while its sheet is hidden brings the sheet back, and Undo and Redo take each step back and on again", async () => {
    const inks = (await strokes()).length;
    await words("pink");
    await drag("Golf", "page");
    await expect.poll(painted).toEqual(["pink: Golf leaves the page", "red: checks it against the source"]);
    await openView(page, "layers");
    const eye = page.locator('.study-sheet-row[data-sheet="highlights"] .study-sheet-eye');
    await eye.click();
    await expect(eye).toHaveAttribute("aria-pressed", "false");
    await expect.poll(painted).toEqual([]);
    await words("green");
    await drag("Delta", "last");
    await expect.poll(painted).toEqual(["green: Delta last", "pink: Golf leaves the page", "red: checks it against the source"]);
    await expect(eye).toHaveAttribute("aria-pressed", "true");
    // Newest first: the green highlight with the sheet it brought back, the person's own hiding of the sheet, the pink highlight.
    const both = ["pink: Golf leaves the page", "red: checks it against the source"];
    const stands = async (colours, shown) => {
      await expect(eye).toHaveAttribute("aria-pressed", shown);
      await expect.poll(painted).toEqual(colours);
    };
    const back = async () => {
      await undo(); await stands([], "false");
      await undo(); await stands(both, "true");
      await undo(); await stands(["red: checks it against the source"], "true");
    };
    await back();
    await redo(); await stands(both, "true");
    await redo(); await stands([], "false");
    await redo(); await stands(["green: Delta last", ...both], "true");
    await back();
    assert.equal((await strokes()).length, inks, "no ink was taken back instead");
  });

  await check("quick-drags: of two drags made before the hidden sheet is back, only the first one's Undo hides it again", async () => {
    const eye = page.locator('.study-sheet-row[data-sheet="highlights"] .study-sheet-eye'), red = "red: checks it against the source";
    await eye.click();
    await expect.poll(painted).toEqual([]);
    await words("green");
    // The first write waits, as on a slow disk, so the second drag is made while the page still shows the sheet as hidden.
    await app.evaluate(({ ipcMain }) => {
      const channel = "document:readingStore", original = ipcMain._invokeHandlers.get(channel);
      const held = new Promise(resolve => { globalThis.omarkieTestRelease = () => { ipcMain._invokeHandlers.set(channel, original); resolve(); }; });
      ipcMain._invokeHandlers.set(channel, async (event, ...args) => { if (args[1]?.action === "put") await held; return original(event, ...args); });
    });
    await drag("Delta", "last");
    await drag("Golf", "page");
    await app.evaluate(() => globalThis.omarkieTestRelease());
    await expect.poll(painted).toEqual(["green: Delta last Golf leaves the page", red]);
    await undo();
    await expect.poll(painted).toEqual(["green: Delta last", red]);
    await expect(eye).toHaveAttribute("aria-pressed", "true");
    await undo();
    await expect.poll(painted).toEqual([]);
    await expect(eye).toHaveAttribute("aria-pressed", "false");
    await undo();
    await expect.poll(painted).toEqual([red]);
  });

  await check("flatten: the highlight goes into the note's text as the menu's do", async () => {
    await page.locator("[data-glass-flatten-open]").filter({ visible: true }).first().click();
    const panel = page.locator("[data-glass-flatten]");
    await expect(panel.locator("[data-glass-flatten-hunk]").filter({ hasText: "==checks it against the source==" })).toHaveCount(1);
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await readFile(file, "utf8"), source, "highlighting never writes the note");
  });

  await check("kept: the way is still there after Draw closes and after a restart, and opening the note writes nothing", async () => {
    await words();
    await closeView(page, "draw");
    await openView(page, "draw");
    await hold("highlighter");
    await expect(page.locator('[data-ink-way="words"]')).toHaveAttribute("aria-pressed", "true");
    await closeElectron(app);
    const before = await vaultBytes();
    await open(); await ready();
    await expect.poll(painted).toEqual(["red: checks it against the source"]);
    await hold("highlighter");
    await expect(page.locator('[data-ink-way="words"]')).toHaveAttribute("aria-pressed", "true");
    const after = await vaultBytes();
    for (const name of ["study.md", path.relative(vault, journal)]) assert.equal(after[name], before[name], name);
  });

  await check("follows: the highlight stays on its words after a paragraph is typed above them, in Layers and in Study", async () => {
    await closeView(page, "draw");
    await closeView(page, "layers");
    const end = await charBox("Study notes", 10), was = (await charBox("checks", 0)).y;
    await page.mouse.click(end.right - 0.5, end.y);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("A paragraph typed above the words.");
    await page.keyboard.press("Control+s");
    await expect.poll(() => readFile(file, "utf8")).toBe(source.replace("# Study notes\n\n", "# Study notes\n\nA paragraph typed above the words.\n\n"));
    for (const view of ["layers", "study"]) {
      await openView(page, view);
      await expect.poll(painted).toEqual(["red: checks it against the source"]);
      await closeView(page, view);
    }
    await openView(page, "layers");
    assert.ok((await charBox("checks", 0)).y > was + 20, "the words moved down");
  });

  assert.deepEqual(errors, []);
  assert.deepEqual(problems, []);
  console.log(`highlighter-along-words: ${checks} checks passed`);
} finally { await closeElectron(app); }
