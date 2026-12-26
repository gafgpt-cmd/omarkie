import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Smart ink with a real mouse on the built app: every freehand tool x Automatic/Ask first/Off x gesture.
// Intent: "Ask first leaves the stroke as drawn and offers the change", "off stays off", and "a line across words stays ink, with no offer".
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-smart-matrix-")));
const vault = path.join(home, "vault"), doc = "smart.md", file = path.join(vault, doc);
const heading = "Smart notes";
const long = "Recall the answer before looking it up, then check it against the source, write down what you missed, and come back tomorrow to test the same idea again without the book open in front of you.";
const second = "Review the missed cards tomorrow.";
const source = `# ${heading}\n\n${long}\n\n${second}\n`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const trayOf = page => page.locator(".glass-tray");

async function learning(page, on) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click();
  else await page.keyboard.press("Escape");
  await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
}

// Client rects of a phrase on the page, one per text row it covers.
const rowsOf = (page, phrase) => page.evaluate(phrase => {
  const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf(phrase);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at); range.setEnd(node, at + phrase.length);
    const rows = [];
    for (const rect of range.getClientRects()) {
      const row = rows.find(item => Math.abs(item.top - rect.top) < 4);
      if (row) { row.left = Math.min(row.left, rect.left); row.right = Math.max(row.right, rect.right); }
      else rows.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
    return rows;
  }
  throw new Error(`phrase not on the page: ${phrase}`);
}, phrase);

// A human hand: small deterministic wobble on every sample.
let seed = 7;
const wobble = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2.4; };
async function draw(page, points) {
  await page.mouse.move(points[0][0], points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(x + wobble(), y + wobble());
  await page.mouse.up();
}
const line = (from, to, steps = 10) => Array.from({ length: steps + 1 }, (_, index) => [from[0] + (to[0] - from[0]) * index / steps, from[1] + (to[1] - from[1]) * index / steps]);
const underlineOf = row => line([row.left + 2, row.bottom - 2], [row.right - 2, row.bottom - 2]);
const acrossOf = row => line([row.left + 2, (row.top + row.bottom) / 2], [row.right - 2, (row.top + row.bottom) / 2]);
const circleOf = row => {
  const cx = (row.left + row.right) / 2, cy = (row.top + row.bottom) / 2, rx = (row.right - row.left) / 2 + 14, ry = (row.bottom - row.top) / 2 + 8;
  return Array.from({ length: 25 }, (_, index) => [cx + Math.cos(index / 24 * Math.PI * 2) * rx, cy + Math.sin(index / 24 * Math.PI * 2) * ry]);
};
const arrowOf = (from, to) => {
  const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy);
  const back = [-dx / length * 12, -dy / length * 12], side = [-dy / length * 10, dx / length * 10];
  const left = [to[0] + back[0] + side[0], to[1] + back[1] + side[1]], right = [to[0] + back[0] - side[0], to[1] + back[1] - side[1]];
  return [...line(from, to, 10), left, to, right, to, left, to, right, to];
};
const scribbleOf = row => Array.from({ length: 13 }, (_, index) => [row.left + index * 12, index % 2 ? row.top - 4 : row.bottom + 4]).concat(
  Array.from({ length: 13 }, (_, index) => [row.left + 150 - index * 12, index % 2 ? row.bottom + 2 : row.top - 2]));

const screen = page => page.evaluate(() => {
  const ink = {};
  for (const path of document.querySelectorAll(".glass-ink path[data-ink]")) ink[path.dataset.ink] = path.dataset.inkTool;
  const tools = Object.values(ink);
  return {
    pen: tools.filter(tool => tool === "pen").length,
    highlighter: tools.filter(tool => tool === "highlighter").length,
    arrows: document.querySelectorAll("[data-arrow]").length,
    chip: document.querySelector("[data-glass-gesture]")?.getAttribute("data-glass-gesture") ?? null,
    bubble: document.querySelectorAll("[data-bubble-panel]:not([hidden])").length > 0,
  };
});

const rows = [];
function verdict(cell, ok, detail) {
  rows.push({ cell, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${cell}${detail ? ` :: ${detail}` : ""}`);
}
async function settle(page) {
  const dismiss = page.locator("[data-glass-gesture] [data-gesture-dismiss]");
  // The chip sits at the stroke end, which may be under the toolbar: a click event, not a hit-tested click.
  if (await dismiss.count()) await dismiss.dispatchEvent("click");
  if (await page.locator("[data-bubble-panel]:not([hidden])").count()) {
    await page.mouse.click(4, 4);
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("[data-glass-gesture]")).toHaveCount(0);
}
async function pick(page, tool) {
  await trayOf(page).locator(`[data-glass-tool="${tool === "pen" ? "ink" : "highlighter"}"]`).click();
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", tool);
  if (tool === "highlighter") await page.locator('[data-ink-way="freehand"]').click();
}
async function setSmart(page, mode) {
  const way = page.locator(`[data-glass-magic="${mode}"]`);
  await way.click();
  await expect(way).toHaveAttribute("aria-pressed", "true");
}
async function cell(page, name, gesture, expected) {
  const before = await screen(page);
  await gesture();
  let after = await screen(page);
  const want = { ...before, ...expected(before) };
  try {
    await expect.poll(async () => { after = await screen(page); return after; }, { timeout: 30_000 }).toEqual(want);
    verdict(name, true);
  } catch {
    verdict(name, false, `want ${JSON.stringify(want)} got ${JSON.stringify(after)}`);
  }
  await settle(page);
}

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 900));
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await learning(page, true);
  await expect(trayOf(page)).toBeVisible();

  const word = (await rowsOf(page, "answer"))[0];
  const phrase = (await rowsOf(page, "Recall the"))[0];
  const wrapped = await rowsOf(page, "write down what you missed, and come back tomorrow to test the same idea again without");
  assert.ok(wrapped.length >= 2, `the multi-row phrase must wrap, got ${wrapped.length} row(s)`);
  const target = (await rowsOf(page, "missed cards"))[0];
  const head = (await rowsOf(page, heading))[0];
  const from = [(target.left + target.right) / 2, (target.top + target.bottom) / 2];
  const to = [(head.left + head.right) / 2, (head.top + head.bottom) / 2];

  for (const tool of ["pen", "highlighter"]) {
    await pick(page, tool);
    for (const mode of ["auto", "ask", "off"]) {
      await setSmart(page, mode);
      const tag = `${tool} smart ink ${mode}`, drawn = before => ({ [tool]: before[tool] + 1 });
      // Ask leaves the stroke as drawn and only offers; a highlighter underline already is a highlight, so nothing is left to offer.
      const by = (auto, offer) => before => mode === "auto" ? auto(before) : mode === "ask" ? { ...drawn(before), chip: offer } : drawn(before);
      const highlight = tool === "pen" ? "highlight" : null;
      await cell(page, `${tag}: circle a word`, () => draw(page, circleOf(word)), by(before => ({ ...drawn(before), chip: "bubble", bubble: true }), "bubble"));
      await cell(page, `${tag}: underline one row`, () => draw(page, underlineOf(phrase)), by(before => ({ highlighter: before.highlighter + 1, chip: highlight }), highlight));
      await cell(page, `${tag}: underline two rows`, async () => { await draw(page, underlineOf(wrapped[0])); await draw(page, underlineOf(wrapped[1])); },
        before => ({ ...by(() => ({ highlighter: before.highlighter + 2, chip: highlight }), highlight)(before), ...(mode === "auto" ? {} : { [tool]: before[tool] + 2 }) }));
      await cell(page, `${tag}: arrow between phrases`, () => draw(page, arrowOf(from, to)), by(before => ({ arrows: before.arrows + 1, chip: "connector" }), "connector"));
      await cell(page, `${tag}: a line across words stays ink`, () => draw(page, acrossOf(phrase)), drawn);
      await cell(page, `${tag}: scribble stays ink`, () => draw(page, scribbleOf(phrase)), drawn);
    }
  }

  // The text highlight is a selection, not ink: Smart ink never acts on it, whichever way it is set.
  for (const mode of ["auto", "off"]) {
    await pick(page, "pen");
    await setSmart(page, mode);
    await trayOf(page).getByRole("button", { name: "Select", exact: true }).click();
    const tag = `text highlight, smart ink ${mode}`;
    const before = await screen(page);
    const row = (await rowsOf(page, mode === "auto" ? "Review the" : "cards tomorrow"))[0];
    await page.mouse.move(row.left + 1, (row.top + row.bottom) / 2);
    await page.mouse.down();
    await page.mouse.move(row.right - 1, (row.top + row.bottom) / 2, { steps: 8 });
    await page.mouse.up();
    const swatch = page.locator(".layers-selection [data-colour]").first();
    let shown = true;
    try { await expect(swatch).toBeVisible({ timeout: 15_000 }); } catch { shown = false; }
    verdict(`${tag}: selection offers the highlight colours`, shown);
    if (shown) {
      await swatch.click();
      const after = await screen(page);
      verdict(`${tag}: highlight made, no smart-ink gesture`, after.chip === null && after.pen === before.pen && after.highlighter === before.highlighter, JSON.stringify(after));
    }
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
const failed = rows.filter(row => !row.ok);
if (process.env.OMARKIE_QA_DIR) await writeFile(path.join(process.env.OMARKIE_QA_DIR, "smart-ink-matrix.json"), `${JSON.stringify(rows, null, 2)}\n`);
console.log(`smart ink matrix: ${rows.length - failed.length}/${rows.length} pass`);
assert.equal(failed.length, 0, `${failed.length} smart ink cell(s) failed`);
