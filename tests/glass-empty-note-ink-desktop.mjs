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

if (process.platform === "win32") process.exit(0);

// Handwriting first, words later: ink drawn in a note with no text is kept, comes back, and does not move as text arrives and goes.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-empty-note-ink-"));
const vault = path.join(home, "vault"), doc = "new note.md", file = path.join(vault, doc);
await mkdir(vault);
await writeFile(file, "");
await writeFile(path.join(home, "session.json"), JSON.stringify({
  version: 1, activeId: "fixture", folder: vault,
  documents: [{ id: "fixture", path: file, name: doc, content: "", savedContent: "", diskHash: createHash("sha256").update("").digest("hex"), lineEnding: "\n" }],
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
const ink = page => page.locator(".glass-ink path");
async function flip(page, label, on, settled) {
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole("button", { name: "Display", exact: true }).click();
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click(); else await page.keyboard.press("Escape");
  await expect.poll(settled, { message: `the ${label} switch settles` }).toBe(true);
}
const reading = (page, on) => flip(page, "Layers", on, async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
const drawing = (page, on) => flip(page, "Draw", on, async () => (await page.locator('.glass-layer[data-glass="on"]').count() > 0) === on);
async function resize(app, page, width, height) {
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}
async function open() {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow();
  await resize(app, page, 1440, 900);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await expect(richOf(page)).toBeVisible({ timeout: 30_000 });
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
// Types in the page itself, the way a person starts a note, and saves.
async function edit(page, act, saved) {
  await drawing(page, false);
  await reading(page, false);
  const { x, y } = await richOf(page).boundingBox();
  await page.mouse.click(x + 60, y + 40);
  await act();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(file, "utf8")).toBe(saved);
  await reading(page, true);
  await drawing(page, true);
}

let app, page;
try {
  ({ app, page } = await open());
  const sheet = await richOf(page).boundingBox();
  const at = (x, y) => [sheet.x + x, sheet.y + y];
  // On the first line, in the middle of the page, and out in the left margin.
  const top = [at(60, 34), at(200, 60), at(320, 30)];
  const middle = [at(120, 260), at(200, 420), at(280, 240), at(360, 430)];
  const margin = [at(-40, 150), at(-40, 450)];

  await useTool(page, '[data-glass-tool="ink"]');
  await page.locator('[data-ink-width="4"]').click();
  await page.locator('[data-glass-magic="off"]').click();
  for (const stroke of [top, middle, margin]) await draw(page, stroke);
  await expectInk(page, [top, middle, margin].map(bounds), "each stroke stays where the pen drew it in the empty note");

  await page.locator(".glass-tray [data-glass-undo]").click();
  await expect(ink(page)).toHaveCount(2);
  await page.locator(".glass-tray [data-glass-redo]").click();
  await expectInk(page, [top, middle, margin].map(bounds), "undo and redo bring the stroke back in place");

  await useTool(page, '[data-glass-tool="eraser"]');
  await page.locator('[data-ink-eraser="bite"]').click();
  await page.mouse.click(...at(-40, 300));
  await expect(ink(page)).toHaveCount(4);
  await expect(page.locator(".glass-ink")).toHaveAttribute("data-ink-saved", "saved");
  const kept = await paths(page);
  const parts = (await listInk()).flatMap(stroke => stroke.parts);
  assert.equal(parts.length, 4);
  for (const part of parts) assert.deepEqual([part.box, part.element], [{ kind: "page" }, null], "an agent reads that this ink hangs from the page, not from a paragraph");
  assert.equal(await readFile(file, "utf8"), "", "ink never writes to the note");
  await closeElectron(app);

  ({ app, page } = await open());
  await expectInk(page, kept, "the empty note's ink is back in the same place after a restart", 1);

  const first = "The heart has four chambers.";
  await edit(page, () => page.keyboard.type(first), first);
  await expect(richOf(page)).toContainText(first);
  await expectInk(page, kept, "the ink stays put when the first line is typed", 1);

  const more = "Blood enters the right atrium, passes to the right ventricle, crosses the lungs and returns to the left side before the body receives it.";
  await edit(page, async () => {
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type(more);
  }, `${first}\n\n${more}`);
  await expectInk(page, kept, "the ink stays put as the note grows", 1);
  await closeElectron(app);

  ({ app, page } = await open());
  await expect(richOf(page)).toContainText(more);
  await expectInk(page, kept, "the ink is still there when the note with text is opened again", 1);

  await edit(page, async () => {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
  }, "");
  await expectInk(page, kept, "the ink stays when the text is deleted again", 1);
  console.log("PASS: ink drawn in an empty note is kept, undone, erased, reopened and stays put while text comes and goes");
} finally {
  if (app) await closeElectron(app);
  await rm(home, { recursive: true, force: true });
}
