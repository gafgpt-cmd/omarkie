import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { studyHistory } from "./shell-views.mjs";

// Highlighting with a real mouse: the text Highlight follows text rows; the pen highlighter is freehand,
// Shift draws it straight (45° steps); the shared modifier map shows in the tooltip and in Help.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-highlight-")));
const vault = path.join(home, "vault"), doc = "marks.md", file = path.join(vault, doc);
const heading = "Highlight study";
const long = "Recall the answer before looking it up, then check it against the source, write down what you missed, and come back tomorrow to test the same idea again without the book open in front of you.";
const source = `# ${heading}\n\n${long}\n\nHard wrapped lines keep\ntheir words apart when\nthe note is read.\n\n- Alpha item in a list\n- Beta item in a list\n\n| Drug | Dose |\n| --- | --- |\n| Ketamine | 0.5 mg/kg |\n`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const trayOf = page => page.locator(".glass-tray");
const rows = [];
function verdict(cell, ok, detail) {
  rows.push({ cell, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${cell}${detail ? ` :: ${detail}` : ""}`);
}

async function learning(page, on) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click();
  else await page.keyboard.press("Escape");
  await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
}

// Client box of one character of a phrase on the page.
const charBox = (page, phrase, index) => page.evaluate(({ phrase, index }) => {
  const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf(phrase);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at + index); range.setEnd(node, at + index + 1);
    const rect = range.getClientRects()[0];
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  }
  throw new Error(`phrase not on the page: ${phrase}`);
}, { phrase, index });

// Every study highlight on the page: its text and the rows it paints.
const studyMarks = page => page.evaluate(() => {
  const marks = [];
  for (const [name, highlight] of CSS.highlights) {
    if (!name.startsWith("study-")) continue;
    for (const range of highlight) marks.push({ text: range.toString().replace(/\s+/g, " ").trim(), rects: [...range.getClientRects()].filter(rect => rect.width > 1).map(rect => ({ top: rect.top, left: rect.left, bottom: rect.bottom, height: rect.height })) });
  }
  return marks;
});

// Highlighter strokes on the page (a stroke paints one path per block it crosses): ids, and the box of one stroke.
const inkBox = (page, id) => page.evaluate(id => {
  const paths = [...document.querySelectorAll('.glass-ink path[data-ink-tool="highlighter"]')];
  const ids = [...new Set(paths.map(path => path.dataset.ink))];
  const rects = paths.filter(path => path.dataset.ink === (id ?? ids.at(-1))).map(path => path.getBoundingClientRect());
  if (!rects.length) return { ids, width: 0, height: 0 };
  const left = Math.min(...rects.map(rect => rect.left)), right = Math.max(...rects.map(rect => rect.right));
  const top = Math.min(...rects.map(rect => rect.top)), bottom = Math.max(...rects.map(rect => rect.bottom));
  return { ids, width: right - left, height: bottom - top };
}, id);

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 900));
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await learning(page, true);
  await expect(trayOf(page)).toBeVisible();

  // The text Highlight: select with the mouse, pick a colour; the mark is exactly the selected text, row by row.
  // [case, start phrase, its first char, end phrase, its last char, expected text]
  const cases = [
    ["one row", "answer before looking", 0, "answer before looking", 20, "answer before looking"],
    ["several rows", "write down", 0, "again without", 12, "write down what you missed, and come back tomorrow to test the same idea again without"],
    ["part of a word", "tomorrow", 2, "tomorrow", 5, "morr"],
    ["hard-wrapped lines", "keep", 0, "their words apart", 16, "keep their words apart"],
    ["list item", "Beta item", 0, "Beta item", 8, "Beta item"],
    ["table cell", "Ketamine", 0, "Ketamine", 7, "Ketamine"],
  ];
  await trayOf(page).getByRole("button", { name: "Select", exact: true }).click();
  for (const [name, first, from, last, to, wanted] of cases) {
    const start = await charBox(page, first, from), end = await charBox(page, last, to);
    const before = await studyMarks(page);
    await page.mouse.move(start.left + 0.5, (start.top + start.bottom) / 2);
    await page.mouse.down();
    await page.mouse.move(end.right - 0.5, (end.top + end.bottom) / 2, { steps: 6 });
    await page.mouse.up();
    const swatch = page.locator(".layers-selection [data-colour]").first();
    let shown = true;
    try { await expect(swatch).toBeVisible({ timeout: 15_000 }); } catch { shown = false; }
    if (!shown) { verdict(`text highlight ${name}: colours offered`, false); await page.keyboard.press("Escape"); continue; }
    await swatch.click();
    // One mark may paint one range per text node it crosses (a soft break splits the text).
    let made;
    try {
      await expect.poll(async () => (await studyMarks(page)).length, { timeout: 15_000 }).toBeGreaterThan(before.length);
      const fresh = (await studyMarks(page)).filter(mark => !before.some(old => old.text === mark.text && old.rects[0]?.top === mark.rects[0]?.top));
      fresh.sort((a, b) => (a.rects[0]?.top ?? 0) - (b.rects[0]?.top ?? 0) || (a.rects[0]?.left ?? 0) - (b.rects[0]?.left ?? 0));
      made = { text: fresh.map(mark => mark.text).join(" ").replace(/\s+/g, " ").trim(), rects: fresh.flatMap(mark => mark.rects) };
    } catch { made = undefined; }
    const lineRows = made ? new Set(made.rects.map(rect => Math.round(rect.top))).size : 0;
    const tall = made?.rects.some(rect => rect.height > 40);
    verdict(`text highlight ${name}: marks "${wanted}" on its text rows`, made?.text === wanted.replace(/\s+/g, " ") && lineRows >= 1 && !tall,
      made ? `text "${made.text}", rows ${lineRows}` : "no mark");
    await studyHistory(page, "Undo");
    try {
      await expect.poll(async () => (await studyMarks(page)).length, { timeout: 15_000 }).toBe(before.length);
      verdict(`text highlight ${name}: Undo takes it back`, true);
    } catch { verdict(`text highlight ${name}: Undo takes it back`, false); }
    await page.mouse.click(4, 450);
  }

  // The pen highlighter starts on Straight; on Freehand, Shift = straight line in 45° steps, and only then the tooltip says so.
  // Intent: "the Highlighter starts on Straight; Freehand is one click away and Shift still draws straight there".
  const tool = trayOf(page).locator('[data-glass-tool="highlighter"]');
  await tool.click();
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", "highlighter");
  const row = await charBox(page, "Hard wrapped", 0);
  const wave = (x, y, dy = 0) => Array.from({ length: 13 }, (_, index) => [x + index * 14, y + dy * index * 14 + (index % 2 ? 9 : -9)]);
  async function draw(points, shift) {
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.move(points[0][0], points[0][1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) await page.mouse.move(x, y);
    await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
  }
  // Draw, then measure only the new stroke.
  async function stroke(points, shift) {
    const { ids } = await inkBox(page);
    await draw(points, shift);
    let id;
    await expect.poll(async () => (id = (await inkBox(page)).ids.find(each => !ids.includes(each))), { timeout: 15_000 }).toBeTruthy();
    return inkBox(page, id);
  }
  let box = await stroke(wave(row.left, row.bottom + 120), false);
  verdict("pen highlighter on its first use: a wavy stroke lands straight and level", box.height <= 22 && box.width >= 150, `box ${box.width.toFixed(0)}x${box.height.toFixed(0)}`);
  verdict("pen highlighter on Straight: no Shift in the tooltip", !/Shift/.test(await tool.getAttribute("title")), `title ${await tool.getAttribute("title")}`);
  await page.locator('[data-ink-way="freehand"]').click();
  const title = await tool.getAttribute("title");
  verdict("pen highlighter tooltip names Shift", title === "Highlighter (H) · Shift: straight line", `title ${title}`);
  const free = await stroke(wave(row.left, row.bottom), false);
  verdict("pen highlighter freehand: a wavy stroke stays wavy", free.height >= 20, `box ${free.width.toFixed(0)}x${free.height.toFixed(0)}`);
  box = await stroke(wave(row.left, row.bottom + 40), true);
  const flat = free.height - box.height;
  verdict("pen highlighter + Shift: a wavy stroke lands straight and level", flat >= 6 && box.height <= 22 && box.width >= 150, `box ${box.width.toFixed(0)}x${box.height.toFixed(0)}`);
  box = await stroke(wave(row.left, row.bottom + 80, 0.85), true);
  verdict("pen highlighter + Shift: a steep stroke snaps to 45°", Math.abs(box.width - box.height) <= 12, `box ${box.width.toFixed(0)}x${box.height.toFixed(0)}`);

  // Help > Keyboard & modifiers: the map, only rules a tool honours.
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  const help = page.locator(".menu-bar").getByRole("button", { name: "Help", exact: true });
  await help.press("Enter");
  await expect(help).toHaveAttribute("aria-expanded", "true");
  await page.locator(".menu-bar-panel").getByRole("menuitem", { name: "Keyboard & modifiers", exact: true }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Keyboard & modifiers" });
  await expect(sheet).toBeVisible();
  const constrain = sheet.locator('[data-modifier="constrain"]');
  verdict("Help > Keyboard & modifiers lists Shift = straight line", (await constrain.count()) === 1 && /Shift/.test(await constrain.textContent()) && /Highlighter/.test(await constrain.textContent()));
  verdict("Help sheet hides rules no tool honours yet", (await sheet.locator('[data-modifier="pan"]').count()) === 0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
const failed = rows.filter(row => !row.ok);
if (process.env.OMARKIE_QA_DIR) await writeFile(path.join(process.env.OMARKIE_QA_DIR, "highlight-matrix.json"), `${JSON.stringify(rows, null, 2)}\n`);
console.log(`highlight matrix: ${rows.length - failed.length}/${rows.length} pass`);
assert.equal(failed.length, 0, `${failed.length} highlight cell(s) failed`);
