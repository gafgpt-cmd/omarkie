import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";
import { createTranslator } from "../shared/i18n.mjs";

if (process.platform === "win32") process.exit(0);

// Handwriting under and beside a two-line note, far from any text: kept, editable, and in the same place after a restart.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-far-ink-"));
const vault = path.join(home, "vault"), doc = "short.md", file = path.join(vault, doc);
const heading = "Lecture notes", line = "The heart has four chambers.";
const source = `# ${heading}\n\n${line}\n`;
await mkdir(vault);
await writeFile(file, source);
await writeFile(path.join(home, "session.json"), JSON.stringify({
  version: 1, activeId: "fixture", folder: vault,
  documents: [{ id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" }],
}));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function listInk() {
  const { stdout } = await promisify(execFile)(electron, [entry, "glass", "ink", "list", "--note", doc, "--full"], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  return decode(stdout).ink;
}

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const lineOf = page => richOf(page).locator("p[data-cid]").first();
const ink = page => page.locator(".glass-ink path");
async function flip(page, label, on, settled) {
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole("button", { name: "Display", exact: true }).click();
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click(); else await page.keyboard.press("Escape");
  await expect.poll(settled, { message: `the ${label} switch settles` }).toBe(true);
}
const reading = (page, on) => flip(page, "Layers", on, async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
const drawing = (page, on) => flip(page, "Draw", on, async () => (await page.locator('.glass-layer[data-glass="on"]').count() > 0) === on);
const sourceMode = (page, on) => flip(page, createTranslator("en")("源码模式"), on, async () => (await page.locator(".document-editor:not([hidden]) .cm-content").isVisible().catch(() => false)) === on);
async function resize(app, page, height) {
  await app.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows()[0].setContentSize(1440, height), height);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, height]);
}
async function open() {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow();
  await resize(app, page, 900);
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await reading(page, true);
  await openGlassFromSaved(page);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  return { app, page };
}
async function draw(page, stops) {
  await page.mouse.move(...stops[0]);
  await page.mouse.down();
  for (const [index, to] of stops.slice(1).entries())
    for (let step = 1; step <= 10; step++) await page.mouse.move(stops[index][0] + (to[0] - stops[index][0]) * step / 10, stops[index][1] + (to[1] - stops[index][1]) * step / 10);
  await page.mouse.up();
}
const bounds = stops => { const xs = stops.map(stop => stop[0]), ys = stops.map(stop => stop[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const paths = page => ink(page).evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return [box.left, box.top, box.right, box.bottom]; }));
// Pen strokes are 4 px wide, so an outline reaches a little past the pointer's own path.
async function expectInk(page, wanted, message, within = 5) {
  await expect.poll(async () => {
    const seen = await paths(page);
    return seen.length === wanted.length && wanted.every(box => seen.some(at => at.every((side, index) => Math.abs(side - box[index]) <= within))) ? "in place" : JSON.stringify({ seen, wanted });
  }, { message }).toBe("in place");
}

let app, page;
try {
  ({ app, page } = await open());
  const text = await lineOf(page).boundingBox();
  const bottom = text.y + text.height, right = text.x + text.width;
  const below = [[text.x + 100, bottom + 260], [text.x + 180, bottom + 420], [text.x + 260, bottom + 240], [text.x + 340, bottom + 430]];
  const left = [[text.x - 60, bottom + 150], [text.x - 60, bottom + 450]];
  const side = [[right + 60, bottom + 420], [right + 90, bottom + 200]];

  await useTool(page, '[data-glass-tool="ink"]');
  await page.locator('[data-ink-width="4"]').click();
  await page.locator('[data-glass-magic="off"]').click();
  for (const stroke of [below, left, side]) await draw(page, stroke);
  await expectInk(page, [below, left, side].map(bounds), "each stroke stays where the pen drew it");
  await expect(page.getByText(/Ink parts need/)).toHaveCount(0);

  await page.locator(".glass-tray [data-glass-undo]").click();
  await expect(ink(page)).toHaveCount(2);
  await page.locator(".glass-tray [data-glass-redo]").click();
  await expectInk(page, [below, left, side].map(bounds), "undo and redo bring the far stroke back in place");

  await useTool(page, '[data-glass-tool="eraser"]');
  await page.locator('[data-ink-eraser="bite"]').click();
  const cut = bottom + 300;
  await page.mouse.click(text.x - 60, cut);
  await expect(ink(page)).toHaveCount(4);
  const pieces = (await paths(page)).filter(box => box[2] < text.x);
  assert.equal(pieces.length, 2, "the eraser leaves two pieces of the line in the margin");
  const [upper, lower] = pieces.sort((a, b) => a[1] - b[1]);
  assert.ok(Math.abs(upper[1] - left[0][1]) <= 5 && Math.abs(lower[3] - left[1][1]) <= 5, `the ends stay put: ${JSON.stringify(pieces)}`);
  assert.ok(upper[3] < cut && lower[1] > cut, "only the touched part is gone");
  await expect(page.locator(".glass-ink")).toHaveAttribute("data-ink-saved", "saved");
  const kept = await paths(page);
  // An agent needs the box's size to turn far percentages back into a distance.
  const parts = (await listInk()).flatMap(stroke => stroke.parts);
  assert.equal(parts.length, 4);
  for (const part of parts) assert.ok(Math.abs(part.drawn[0] - text.width) < 1 && Math.abs(part.drawn[1] - text.height) < 1, `the listed ink names the size of the line it hangs from: ${JSON.stringify(part.drawn)}`);
  await closeElectron(app);

  ({ app, page } = await open());
  await expectInk(page, kept, "all far ink is back in the same place after a restart", 1);

  // A shorter window must be able to scroll to ink that lies below the text, clear of the tool menu.
  await resize(app, page, 520);
  const shortText = await lineOf(page).boundingBox();
  await page.mouse.move(shortText.x + 100, shortText.y + 60);
  await page.mouse.wheel(0, 3000);
  await expect.poll(async () => {
    const tray = await page.locator(".glass-tray").boundingBox();
    return Math.max(...(await paths(page)).map(box => box[3])) <= tray.y;
  }, { message: "the lowest ink scrolls into view above the tool menu" }).toBe(true);
  await resize(app, page, 900);
  await expectInk(page, kept, "the ink is back in place in the taller window", 1);

  // The last line grows to several: the ink moves down with the end of the text and keeps its shape.
  const before = await lineOf(page).boundingBox();
  await drawing(page, false);
  await reading(page, false);
  await sourceMode(page, true);
  await page.locator(".document-editor:not([hidden]) .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  const more = " Blood enters the right atrium, passes to the right ventricle, crosses the lungs and returns to the left side before the body receives it.";
  await page.keyboard.insertText(more);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(file, "utf8")).toContain(more.trim());
  await sourceMode(page, false);
  await reading(page, true);
  await drawing(page, true);
  const after = await lineOf(page).boundingBox();
  const grown = after.height - before.height;
  assert.ok(grown > 20, `the last line wraps (${before.height} to ${after.height})`);
  await expectInk(page, kept.map(([x0, y0, x1, y1]) => [x0, y0 + grown, x1, y1 + grown]), "the ink follows the end of the text without stretching", 1.5);

  assert.equal(await readFile(file, "utf8"), `# ${heading}\n\n${line}${more}\n`, "ink never writes to the note");
  console.log("PASS: ink far below and beside a short note is kept, undone, erased, reopened, scrolled to and moved with the text");
} finally {
  if (app) await closeElectron(app);
  await rm(home, { recursive: true, force: true });
}
