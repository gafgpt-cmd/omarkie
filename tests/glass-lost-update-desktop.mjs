import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import sharp from "sharp";
import { _electron as launch, expect } from "playwright/test";
import { decode } from "@toon-format/toon";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Slow Glass replies must not erase tracing sheets added meanwhile:
// 1. an image add echo landing after sheets were added; 2. a focus reload queued between two sheet saves.
if (process.platform === "win32") process.exit(0);
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-lost-update-"));
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const heading = "Sheet notes";
const source = `# ${heading}\n\nA paragraph for the pictures to land on.\n\nA second paragraph.\n`;
const vault = path.join(home, "vault"), doc = "Sheet notes.md", file = path.join(vault, doc);
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
  content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" }] }), "utf8");
const picture = hue => sharp({ create: { width: 320, height: 220, channels: 3, background: `hsl(${hue}, 40%, 70%)` } }).png().toBuffer();

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_GLASS_HOLD: "1" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
// Replies to the app's Glass calls for one action wait in the main process until the test releases them.
const hold = action => app.evaluate((_, action) => {
  const held = globalThis.omarkieTestHeld = [];
  globalThis.omarkieTestGlassHold = request => request?.action === action ? new Promise(resolve => held.push(resolve)) : undefined;
}, action);
const heldCount = () => app.evaluate(() => globalThis.omarkieTestHeld.length);
const release = () => app.evaluate(() => globalThis.omarkieTestHeld.shift()());
const releaseAll = () => app.evaluate(() => { globalThis.omarkieTestGlassHold = undefined; for (const resolve of globalThis.omarkieTestHeld.splice(0)) resolve(); });
const stored = async id => {
  const { stdout } = await promisify(execFile)(electron, [entry, "glass", "list", "--note", doc], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 });
  const magnet = decode(stdout).magnets.find(magnet => magnet.id === id);
  return magnet ? magnet.fields.sheets?.length ?? 0 : -1;
};
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    await page.keyboard.press("Escape");
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await rich.click({ position: { x: 4, y: 4 } });
  if (!await page.locator(".glass-layer").count()) await page.keyboard.press("g");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);

  const frames = page.locator(".glass-image");
  const openSheets = async index => {
    const frame = frames.nth(index), body = frame.locator("[data-glass-image-body]");
    const box = await body.boundingBox();
    await body.click({ position: { x: Math.min(120, Math.round(box.width / 2)), y: Math.round(box.height * 0.6) } });
    await frame.locator("[data-glass-sheets-toggle]").click();
    await expect(frame.locator("[data-glass-sheets]")).toBeVisible();
    return frame;
  };
  const rows = frame => frame.locator("[data-glass-sheets] li");
  const settle = async (frame, id) => {
    await expect.poll(() => stored(id), { timeout: 20_000 }).toBe(3);
    await expect(rows(frame)).toHaveCount(3);
    // Nothing in flight: a reload from storage agrees with the screen.
    await page.waitForTimeout(600);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(1_000);
    await expect(rows(frame)).toHaveCount(3);
  };

  // Race 1: the image add reply is held while three sheets are added; its late echo must not drop them.
  await hold("add");
  await page.locator("[data-glass-file]").setInputFiles({ name: "First.png", mimeType: "image/png", buffer: await picture(200) });
  await expect(frames).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(heldCount).toBe(1);
  const first = await openSheets(0);
  const firstId = await first.getAttribute("data-magnet");
  for (let count = 0; count < 3; count += 1) await first.locator("[data-sheet-add]").click();
  await expect(rows(first)).toHaveCount(3);
  assert.equal(await stored(firstId), -1, "the add must still be held");
  await releaseAll();
  await settle(first, firstId);

  // Race 2: sheet saves are held; a focus reload queued between two adds must not win over the later save.
  await page.keyboard.press("Escape");
  await page.locator("[data-glass-file]").setInputFiles({ name: "Second.png", mimeType: "image/png", buffer: await picture(30) });
  await expect(frames).toHaveCount(2, { timeout: 20_000 });
  const second = await openSheets(1);
  const secondId = await second.getAttribute("data-magnet");
  await expect.poll(() => stored(secondId), { timeout: 20_000 }).toBe(0);
  await hold("set");
  await second.locator("[data-sheet-add]").click();
  await expect.poll(heldCount).toBe(1);
  // Past the focus guard (500 ms after the last write) while the first save is held: the reload queues behind it.
  await page.waitForTimeout(600);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await second.locator("[data-sheet-add]").click();
  await expect(rows(second)).toHaveCount(2);
  await release();
  // The second save reaches the main process only after the queued reload has answered.
  await expect.poll(heldCount).toBe(1);
  await releaseAll();
  await second.locator("[data-sheet-add]").click();
  await settle(second, secondId);
  assert.deepEqual(errors, []);
  console.log("glass lost update desktop: ok (held add echo and focus reload keep 3 sheets)");
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true });
}
